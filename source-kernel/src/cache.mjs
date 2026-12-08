import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
function safeRequire(name) { try { return require(name); } catch { return null; } }

export class CacheStore {
  constructor(opts = {}) {
    this.maxEntries = opts.maxEntries ?? 500;
    this.dbPath = opts.dbPath || null;
    this._mem = new Map(); // key -> entry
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
    this._db.exec(`CREATE TABLE IF NOT EXISTS cache_entries (
      k TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      stale_at_ms INTEGER NOT NULL,
      created_at_ms INTEGER NOT NULL,
      source_id TEXT,
      meta TEXT
    );`);
  }

  _evictIfNeeded() {
    while (this._mem.size > this.maxEntries) {
      const oldestKey = this._mem.keys().next().value;
      this._mem.delete(oldestKey);
    }
  }

  get(key, now = Date.now()) {
    let e = this._mem.get(key);
    if (!e && this._db) {
      const row = this._db.prepare('SELECT * FROM cache_entries WHERE k=?').get(key);
      if (row) {
        e = { value: JSON.parse(row.value), expiresAtMs: row.expires_at_ms, staleAtMs: row.stale_at_ms, createdAtMs: row.created_at_ms, sourceId: row.source_id, meta: row.meta ? JSON.parse(row.meta) : null };
        this._mem.set(key, e);
      }
    }
    if (!e) return { hit: false, state: 'miss' };
    if (now > e.expiresAtMs) {
      // keep stale for SWR until a hard max (2x TTL window)
      const hardMax = e.expiresAtMs + Math.max(60000, e.expiresAtMs - e.createdAtMs);
      if (now > hardMax) { this.delete(key); return { hit: false, state: 'miss' }; }
      return { hit: true, state: 'stale', entry: e, ageMs: now - e.createdAtMs };
    }
    if (now > e.staleAtMs) return { hit: true, state: 'stale-while-revalidate', entry: e, ageMs: now - e.createdAtMs };
    return { hit: true, state: 'fresh', entry: e, ageMs: now - e.createdAtMs };
  }

  set(key, value, { ttlMs = 60000, swrMs = null, sourceId = null, meta = null, now = Date.now() } = {}) {
    // staleAtMs = soft TTL (fresh until here). expiresAtMs = hard expiry (serve stale until here).
    const staleAtMs = now + ttlMs;
    const hardGraceMs = swrMs ?? Math.max(ttlMs, 60000);
    const expiresAtMs = staleAtMs + hardGraceMs;
    const e = { value, expiresAtMs, staleAtMs, createdAtMs: now, sourceId, meta };
    this._mem.delete(key);
    this._mem.set(key, e);
    this._evictIfNeeded();
    if (this._db) {
      this._db.prepare(`INSERT INTO cache_entries(k,value,expires_at_ms,stale_at_ms,created_at_ms,source_id,meta)
        VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(k) DO UPDATE SET value=excluded.value, expires_at_ms=excluded.expires_at_ms, stale_at_ms=excluded.stale_at_ms, created_at_ms=excluded.created_at_ms, source_id=excluded.source_id, meta=excluded.meta`)
        .run(key, JSON.stringify(value), expiresAtMs, staleAtMs, now, sourceId, meta ? JSON.stringify(meta) : null);
    }
    return e;
  }

  delete(key) {
    this._mem.delete(key);
    if (this._db) this._db.prepare('DELETE FROM cache_entries WHERE k=?').run(key);
  }
}
