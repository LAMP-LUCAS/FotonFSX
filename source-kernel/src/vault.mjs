/**
 * vault.mjs — cofre BYOK CRIPTOGRAFADO (AES-256-GCM) + redaction automática.
 *
 * Nunca escreve, loga ou devolve valor de segredo em claro. O arquivo em
 * `.cache/keys.local.json` é migrado de v1 (JSON claro) para v2 (cifrado).
 * Chave: FOTON_VAULT_KEY (base64 de 32 bytes) ou `.cache/vault.key` (0600).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isSecretKeyName } from './util.mjs';

const ALG = 'aes-256-gcm';
const IV_BYTES = 12;
const MARK = '***REDACTED***';

/** Padrões usados tanto no scanner quanto na redaction de payloads. */
export const SECRET_PATTERNS = [
  { name: 'bearer-auth-header', re: /Bearer\s+[A-Za-z0-9\-._~+/]+={0,2}.{8,}/g },
  { name: 'MAP_KEY literal', re: /(?:MAP_KEY|MAPKEY)\s*[:=]\s*['"][A-Za-z0-9_\-]{8,}['"]/gi },
  { name: 'client_secret literal', re: /client_secret\s*[:=]\s*['"][^'"]{6,}['"]/gi },
  { name: 'X-API-Key literal', re: /X-API-Key\s*[:=]\s*['"][A-Za-z0-9_\-]{8,}['"]/gi },
  { name: 'api_key literal', re: /api_key\s*[:=]\s*['"][A-Za-z0-9_\-]{8,}['"]/gi },
  { name: 'OPENSKY_CLIENT_SECRET literal', re: /OPENSKY_CLIENT_SECRET\s*[:=]\s*['"][^'"]{6,}['"]/gi },
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

function loadOrCreateKey(keyFile) {
  if (process.env.FOTON_VAULT_KEY) {
    const buf = Buffer.from(String(process.env.FOTON_VAULT_KEY), 'base64');
    if (buf.length === 32) return buf;
  }
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  if (fs.existsSync(keyFile)) {
    const buf = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64');
    if (buf.length === 32) return buf;
  }
  const buf = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, buf.toString('base64'), { encoding: 'utf8', mode: 0o600 });
  return buf;
}

function encrypt(plain, key) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALG, key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), authTag: cipher.getAuthTag().toString('base64'), data: enc.toString('base64') };
}

function decrypt(record, key) {
  const decipher = crypto.createDecipheriv(ALG, key, Buffer.from(record.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(record.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export class KeyVault {
  constructor({ filePath, keyFile = null } = {}) {
    if (!filePath) throw new Error('filePath obrigatório');
    this.filePath = filePath;
    this.keyFile = keyFile || path.resolve(path.dirname(filePath), 'vault.key');
    this.key = loadOrCreateKey(this.keyFile);
    this.data = { version: 2, keys: {} };
    this._loadedFrom = 'new';
    this._load();
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (raw?.version === 2 && raw.alg === ALG && raw.data) {
        const plain = decrypt(raw, this.key);
        const parsed = JSON.parse(plain);
        if (parsed && typeof parsed.keys === 'object') {
          this.data = { version: 2, keys: parsed.keys };
          this._loadedFrom = 'encrypted';
          return;
        }
      }
      // legado v1 (texto claro): migra para v2 sem expor valores
      if (raw?.version === 1 && raw.keys && typeof raw.keys === 'object') {
        this.data = { version: 2, keys: raw.keys };
        this._loadedFrom = 'migrated-v1';
        this._save();
      }
    } catch {
      // cofre corrompido/chave trocada => começa vazio, nunca vaza conteúdo
      this.data = { version: 2, keys: {} };
      this._loadedFrom = 'reset-invalid';
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const enc = encrypt(JSON.stringify({ keys: this.data.keys }), this.key);
    const doc = { version: 2, alg: ALG, kdf: 'raw-32b-key', updated_at: new Date().toISOString(), ...enc };
    fs.writeFileSync(this.filePath, JSON.stringify(doc, null, 2), 'utf8', { mode: 0o600 });
  }

  set(name, value) {
    if (!name || typeof name !== 'string') throw new Error('name obrigatório');
    const updated_at = new Date().toISOString();
    this.data.keys[name] = { value: String(value ?? ''), updated_at };
    this._save();
    return { ok: true, name, updated_at };
  }

  get(name) {
    const entry = this.data.keys?.[name];
    if (!entry) return null;
    if (typeof entry.value === 'string') return entry.value;
    return null;
  }

  has(name) {
    const v = this.get(name);
    return typeof v === 'string' && v.length > 0;
  }

  /** Uso interno dos adapters. Nunca chamar em log/payload/WS. */
  resolveSecretRef(ref) {
    if (!ref) return null;
    if (Array.isArray(ref)) {
      for (const r of ref) { const v = this.get(r); if (v) return v; }
      return null;
    }
    return this.get(ref);
  }

  /** Pares descriptografados apenas para uso interno (ex.: exportar env do processo). */
  secretEntries() {
    return Object.entries(this.data.keys || {})
      .map(([k, v]) => [k, typeof v?.value === 'string' ? v.value : null])
      .filter(([, v]) => typeof v === 'string' && v.length > 0);
  }

  delete(name) {
    if (!name || !this.data.keys[name]) return { ok: false, found: false };
    delete this.data.keys[name];
    this._save();
    return { ok: true, found: true };
  }

  listMasked() {
    const out = {};
    for (const [k, v] of Object.entries(this.data.keys || {})) {
      const len = typeof v?.value === 'string' ? v.value.length : 0;
      out[k] = { present: len > 0, length: len, updated_at: v?.updated_at || null, masked: len ? MARK : null };
    }
    return out;
  }

  /** Refs declarados (nomes), nunca valores. */
  listRefs() { return Object.keys(this.data.keys || {}); }
}

/** Redaction profunda: remove valores conhecidos e padrões secretos de qualquer payload. */
export function sanitizeForPublish(input, { vault = null, extraSecrets = [], seen = null, depth = 0 } = {}) {
  const visited = seen || new WeakSet();
  const redacted = [];
  const secrets = [];
  for (const s of extraSecrets) if (typeof s === 'string' && s.length >= 4) secrets.push(s);
  if (vault) for (const [, v] of vault.secretEntries()) if (v.length >= 4) secrets.push(v);
  secrets.sort((a, b) => b.length - a.length);

  function scrubString(s) {
    if (typeof s !== 'string') return s;
    let out = s;
    let changed = false;
    for (const sec of secrets) {
      if (!sec || !out.includes(sec)) continue;
      out = out.split(sec).join(MARK);
      changed = true;
    }
    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      if (pat.re.test(out)) {
        pat.re.lastIndex = 0;
        out = out.replace(pat.re, MARK);
        changed = true;
      }
    }
    if (changed) redacted.push(patName(out, secrets));
    return out;
  }

  function patName(s, secs) {
    for (const sec of secs) if (s.includes(MARK) && sec && s.length < 200) return 'vault-value';
    return 'secret-pattern';
  }

  function walk(v, p, d) {
    if (d > 12 || v == null) return v;
    if (typeof v === 'string') return scrubString(v);
    if (typeof v !== 'object') return v;
    if (visited.has(v)) return '[circular]';
    visited.add(v);
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${p}[${i}]`, d + 1));
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (isSecretKeyName(k) && typeof val === 'string' && val.length > 0) {
        out[k] = MARK;
        redacted.push(p ? `${p}.${k}` : k);
      } else {
        out[k] = walk(val, p ? `${p}.${k}` : k, d + 1);
      }
    }
    return out;
  }

  const sanitized = walk(input, '', depth);
  return { value: sanitized, redacted_fields: [...new Set(redacted.filter(Boolean))] };
}

export const REDACTED_MARK = MARK;
