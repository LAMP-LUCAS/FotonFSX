import { backoffDelayMs, parseRetryAfter } from './util.mjs';

export class Breaker {
  constructor(opts = {}) {
    this.failures = opts.failures ?? 5;
    this.windowMs = (opts.window_s ?? 60) * 1000;
    this.openMs = (opts.open_s ?? 60) * 1000;
    this.state = 'closed'; // closed | open | half-open
    this.events = [];
    this.openUntil = 0;
    this.halfOpenInFlight = false;
  }

  _prune(now) {
    const cut = now - this.windowMs;
    this.events = this.events.filter((t) => t >= cut);
  }

  canRequest(now = Date.now()) {
    this._prune(now);
    if (this.state === 'open') {
      if (now >= this.openUntil) {
        this.state = 'half-open';
        this.halfOpenInFlight = false;
        return true; // allow probe
      }
      return false;
    }
    if (this.state === 'half-open') {
      if (this.halfOpenInFlight) return false;
      return true;
    }
    return true;
  }

  onStart() {
    if (this.state === 'half-open') this.halfOpenInFlight = true;
  }

  onSuccess(now = Date.now()) {
    this._prune(now);
    this.state = 'closed';
    this.halfOpenInFlight = false;
    this.events = [];
  }

  onFailure(now = Date.now()) {
    this._prune(now);
    this.events.push(now);
    this.halfOpenInFlight = false;
    if (this.state === 'half-open' || this.events.length >= this.failures) {
      this.state = 'open';
      this.openUntil = now + this.openMs;
    }
  }

  snapshot(now = Date.now()) {
    this._prune(now);
    return { state: this.state, failuresInWindow: this.events.length, openUntil: this.openUntil || null };
  }
}

export class Backoff {
  constructor(opts = {}) {
    this.base = opts.base_ms ?? 500;
    this.max = opts.max_ms ?? 60000;
    this.attempt = 0;
  }
  nextMs(retryAfterHeaders) {
    this.attempt += 1;
    const ra = parseRetryAfter(retryAfterHeaders);
    if (ra != null) return Math.min(this.max, ra);
    return backoffDelayMs(this.attempt, this.base, this.max);
  }
  reset() { this.attempt = 0; }
}
