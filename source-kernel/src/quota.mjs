/**
 * Token bucket por source+credential. Contadores persistidos em SQLite.
 * Fallback em memória se better-sqlite3 indisponível.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function safeRequire(name) { try { return require(name); } catch { return null; } }

export class QuotaGovernor {
  constructor(opts = {}) {
    this.dbPath = opts.dbPath || null;
    this.buckets = new Map(); // key -> {tokens, capacity, refillPerMs, lastMs}
    this.counters = new Map(); // key -> {count, windowStartMs, windowMs}
    this._db = null;
    this._initDb();
  }

  _initDb() {
    if (!this.dbPath) return;
    const Database = safeRequire('better-sqlite3');
    if (!Database) return;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this._db = new Database(this.dbPath);
    this._db.pragma('journal_mode = WAL');
    this._db.exec(`
      CREATE TABLE IF NOT EXISTS quota_counters (
        k TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        window_start_ms INTEGER NOT NULL,
        window_ms INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cache_entries (
        k TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        stale_at_ms INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        source_id TEXT,
        meta TEXT
      );
    `);
  }

  _key(sourceId, credentialId = 'anon') { return `${sourceId}::${credentialId}`; }

  configureBucket(sourceId, { capacity = 60, refillPerSec = 1, credentialId = 'anon' } = {}) {
    const k = this._key(sourceId, credentialId);
    this.buckets.set(k, { tokens: capacity, capacity, refillPerMs: refillPerSec / 1000, lastMs: Date.now() });
  }

  configureWindowCounter(sourceId, { limit = 1000, windowMs = 86400000, credentialId = 'anon' } = {}) {
    const k = this._key(sourceId, credentialId);
    const now = Date.now();
    const existing = this._loadCounter(k);
    this.counters.set(k, existing || { count: 0, windowStartMs: now, windowMs, limit });
    if (!this.counters.get(k).limit) this.counters.get(k).limit = limit;
  }

  _loadCounter(k) {
    if (!this._db) return null;
    const row = this._db.prepare('SELECT count, window_start_ms, window_ms FROM quota_counters WHERE k=?').get(k);
    if (!row) return null;
    return { count: row.count, windowStartMs: row.window_start_ms, windowMs: row.window_ms };
  }

  _persistCounter(k, c) {
    if (!this._db) return;
    this._db.prepare(`INSERT INTO quota_counters(k,count,window_start_ms,window_ms,updated_at)
      VALUES(?,?,?,?,?)
      ON CONFLICT(k) DO UPDATE SET count=excluded.count, window_start_ms=excluded.window_start_ms, window_ms=excluded.window_ms, updated_at=excluded.updated_at`)
      .run(k, c.count, c.windowStartMs, c.windowMs, new Date().toISOString());
  }

  _refill(b, now) {
    const elapsed = Math.max(0, now - b.lastMs);
    b.tokens = Math.min(b.capacity, b.tokens + elapsed * b.refillPerMs);
    b.lastMs = now;
  }

  canConsume(sourceId, { credentialId = 'anon', cost = 1, now = Date.now() } = {}) {
    const k = this._key(sourceId, credentialId);
    const b = this.buckets.get(k);
    if (b) {
      this._refill(b, now);
      if (b.tokens < cost) return { ok: false, reason: 'token-bucket-empty', remaining: Math.floor(b.tokens) };
    }
    const c = this.counters.get(k);
    if (c) {
      if (now - c.windowStartMs >= c.windowMs) { c.count = 0; c.windowStartMs = now; }
      const limit = c.limit ?? Infinity;
      if (c.count + cost > limit) return { ok: false, reason: 'window-quota-exhausted', remaining: Math.max(0, limit - c.count) };
      return { ok: true, remaining: Math.max(0, limit - c.count) };
    }
    if (b) return { ok: true, remaining: Math.floor(b.tokens) };
    return { ok: true, remaining: null }; // no quota configured = no limit known
  }

  consume(sourceId, { credentialId = 'anon', cost = 1, now = Date.now() } = {}) {
    const check = this.canConsume(sourceId, { credentialId, cost, now });
    if (!check.ok) return check;
    const k = this._key(sourceId, credentialId);
    const b = this.buckets.get(k);
    if (b) { this._refill(b, now); b.tokens -= cost; }
    const c = this.counters.get(k);
    if (c) {
      if (now - c.windowStartMs >= c.windowMs) { c.count = 0; c.windowStartMs = now; }
      c.count += cost;
      this._persistCounter(k, c);
      return { ok: true, remaining: Math.max(0, (c.limit ?? Infinity) - c.count) };
    }
    return { ok: true, remaining: b ? Math.floor(b.tokens) : null };
  }

  snapshot(sourceId, { credentialId = 'anon', now = Date.now() } = {}) {
    const k = this._key(sourceId, credentialId);
    const b = this.buckets.get(k);
    const c = this.counters.get(k);
    if (b) this._refill(b, now);
    const window = c ? { count: c.count, limit: c.limit ?? null, windowMs: c.windowMs, windowStartMs: c.windowStartMs } : null;
    const bucket = b ? { tokens: Math.floor(b.tokens), capacity: b.capacity } : null;
    const remaining = c ? Math.max(0, (c.limit ?? Infinity) - c.count) : (b ? Math.floor(b.tokens) : null);
    const limit = c?.limit ?? b?.capacity ?? null;
    const ratio = (limit && remaining != null) ? remaining / limit : null;
    return { sourceId, credentialId, remaining, limit, ratio, bucket, window };
  }
}
