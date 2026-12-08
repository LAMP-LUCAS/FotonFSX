export function nowMs() { return Date.now(); }
export function isoNow() { return new Date().toISOString(); }

export function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export function jitter(ms) {
  const j = Math.floor(Math.random() * ms);
  return j;
}

export function backoffDelayMs(attempt, base = 500, max = 60000) {
  const exp = Math.min(max, base * Math.pow(2, Math.max(0, attempt - 1)));
  return exp + jitter(Math.min(exp, 1000));
}

export function parseRetryAfter(headers) {
  if (!headers) return null;
  const h = typeof headers.get === 'function' ? headers.get('retry-after') : (headers['retry-after'] || headers['Retry-After']);
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const date = Date.parse(h);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

export function redact(value) {
  if (value == null) return value;
  const s = String(value);
  if (s.length <= 6) return '***';
  return s.slice(0, 2) + '***' + s.slice(-2);
}

export function isSecretKeyName(name) {
  return /key|token|secret|password|authorization|bearer|map_key|api_key/i.test(String(name));
}

export function redactDeep(input) {
  if (Array.isArray(input)) return input.map(redactDeep);
  if (input && typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = isSecretKeyName(k) ? redact(v) : redactDeep(v);
    }
    return out;
  }
  if (typeof input === 'string') {
    if (/Bearer\s+[A-Za-z0-9\-._~+/]+=*/.test(input)) return input.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, 'Bearer ***');
    return input;
  }
  return input;
}

export function stableJson(obj) { return JSON.stringify(obj); }

export function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
