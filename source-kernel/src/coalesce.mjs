export class Coalescer {
  constructor(windowMs = 900) {
    this.windowMs = windowMs;
    this.inflight = new Map(); // key -> Promise
  }

  async coalesce(key, fn) {
    if (this.inflight.has(key)) return this.inflight.get(key);
    const p = (async () => {
      try { return await fn(); }
      finally { this.inflight.delete(key); }
    })();
    this.inflight.set(key, p);
    return p;
  }
}
