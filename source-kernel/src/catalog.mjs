/**
 * catalog.mjs — catálogo SEPARADO de tipos (registry) e instâncias (SQLite).
 *
 * - SourceType: derivado de registry/sources.yaml (imutável, versionado).
 * - SourceInstance: persistida em .cache/kernel.sqlite; params + secretRef,
 *   nunca valor de segredo em claro.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fnv1a, stableJson } from './util.mjs';
import { sanitizeForPublish } from './vault.mjs';
import { buildInstanceContract, buildConfigContract } from './contracts.mjs';

const require = createRequire(import.meta.url);
function safeRequire(name) { try { return require(name); } catch { return null; } }

export function normalizeCapability(cap) {
  if (Array.isArray(cap)) return cap.find((c) => typeof c === 'string' && c.trim()) || null;
  if (typeof cap === 'string' && cap.trim()) return cap.trim();
  return cap ?? null;
}

const UI_META = {
  lat: { label: 'Latitude', hint: 'Graus decimais (WGS84)', unit: '°', type: 'number' },
  lon: { label: 'Longitude', hint: 'Graus decimais (WGS84)', unit: '°', type: 'number' },
  radius_nm: { label: 'Raio', hint: 'Raio em milhas náuticas', unit: 'NM', type: 'number', min: 1, max: 250 },
  nm: { label: 'Distância', hint: 'Distância em milhas náuticas', unit: 'NM', type: 'number', min: 1, max: 250 },
  icao: { label: 'Estação ICAO', hint: 'Código ICAO de 4 letras', unit: null, type: 'text' },
  icaos: { label: 'Estações ICAO', hint: 'Códigos ICAO separados por vírgula', unit: null, type: 'text' },
  station: { label: 'Estação', hint: 'Estação meteorológica de referência', unit: null, type: 'text' },
  poll_s: { label: 'Intervalo de coleta', hint: 'Segundos entre consultas', unit: 's', type: 'number', min: 1 },
  timeout_ms: { label: 'Timeout', hint: 'Limite de tempo da requisição', unit: 'ms', type: 'number', min: 100 },
  bbox: { label: 'Área (bbox)', hint: 'oeste,sul,leste,norte', unit: null, type: 'text' },
  group: { label: 'Grupo TLE', hint: 'Grupo CelesTrak (stations, weather, noaa...)', unit: null, type: 'select' },
  p: { label: 'Nível de pressão', hint: 'hPa para ventos em altitude', unit: 'hPa', type: 'number' },
  z: { label: 'Zoom do tile', hint: 'Nível de zoom', unit: null, type: 'number' },
  x: { label: 'Tile X', hint: 'Índice X do tile', unit: null, type: 'number' },
  y: { label: 'Tile Y', hint: 'Índice Y do tile', unit: null, type: 'number' },
  days: { label: 'Dias', hint: 'Janela temporal em dias', unit: 'd', type: 'number', min: 1 },
  dem: { label: 'DEM', hint: 'Tipo de modelos digital de elevação', unit: null, type: 'select' },
  secretRef: { label: 'Segredo (referência)', hint: 'Nome da chave no cofre criptografado; valor nunca exibido', unit: null, type: 'secret' },
};

function scalarDefault(v) {
  if (Array.isArray(v)) return v.length ? scalarDefault(v[0]) : null;
  if (typeof v === 'boolean' || typeof v === 'number') return v;
  if (typeof v !== 'string') return null;
  const m = v.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function defaultParams(typeDef, registry, { probe = false } = {}) {
  const capId = normalizeCapability(typeDef?.capability);
  const req = registry?.capabilities?.[capId]?.request || {};
  const out = {
    lat: Number(process.env.FOTON_TRAFFIC_LAT) || -23.43,
    lon: Number(process.env.FOTON_TRAFFIC_LON) || -46.47,
    radius_nm: Number(process.env.FOTON_TRAFFIC_RADIUS_NM) || req.radius_nm || 60,
    poll_s: req.poll_s || 60,
    icao: process.env.FOTON_METAR_STATION || 'SBGR',
    icaos: process.env.FOTON_METAR_STATION || 'SBGR',
    station: process.env.FOTON_METAR_STATION || 'SBGR',
  };
  if (probe) {
    out.radius_nm = 1;
    out.nm = 1;
    out.limit = 1;
    out.group = 'stations';
    out.z = 3;
    out.x = 3;
    out.y = 4;
    out.days = 1;
    out.p = 850;
  }
  for (const [k, v] of Object.entries(typeDef?.params || {})) {
    const d = scalarDefault(v);
    if (d !== null) out[k] = d;
  }
  for (const k of (typeDef?.groups || typeDef?.demtypes || typeDef?.sources_available || typeDef?.levels_hpa || [])) {
    if (k === typeDef?.groups?.[0]) out.group = k;
    if (k === typeDef?.demtypes?.[0]) out.dem = k;
  }
  // Valores operacionais padrão já usados pelo publish.mjs — não são dados fabricados.
  return out;
}

function uiSchema(type) {
  const keys = Object.keys(type.defaults || {});
  const hintFromRegistry = type.note || type.remediation_pt || null;
  return keys.map((key) => {
    const meta = UI_META[key] || { label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), hint: null, unit: null, type: 'text' };
    return {
      key,
      label: meta.label,
      hint: key === 'secretRef' ? meta.hint : (hintFromRegistry || meta.hint),
      unit: meta.unit,
      input: meta.type,
      default: type.defaults[key],
      secretRef: key === 'secretRef' ? type.secretRefs?.[0] || null : null,
    };
  });
}

function normalizerName(typeDef) {
  if (typeDef?.normalize?.parser) return String(typeDef.normalize.parser);
  if (typeDef?.normalize?.propagator) return String(typeDef.normalize.propagator);
  if (String(typeDef?.response?.fingerprint || '').includes('icaoId')) return 'awc-metar-array';
  if (typeDef?.id === 'earth-search') return 'stac';
  if (typeDef?.id === 'celestrak') return 'tle';
  if (typeDef?.id === 'rainviewer') return 'rainviewer';
  if (typeDef?.normalize?.key === 'idx0' || typeDef?.normalize?.map?.icao24 === 'idx0') return 'opensky_states';
  if (typeDef?.normalize?.key === 'hex') return 'readsb';
  const fp = String(typeDef?.response?.fingerprint || '');
  if (fp.includes('ac:') || fp.includes('readsb')) return 'readsb';
  if (typeDef?.normalize && typeof typeDef.normalize === 'object') return 'by-map';
  if (typeDef?.decode) return 'terrarium';
  if (typeDef?.tile_template) return 'tile-template';
  if (typeDef?.response?.format === 'csv') return 'csv-rows';
  if (typeDef?.response?.format === 'text') return 'metar-text';
  if (typeDef?.response?.format === 'geotiff') return 'geotiff-deferred';
  return 'generic-json';
}

function secretRefsFor(typeDef) {
  const refs = [];
  for (const r of (typeDef?.byok_env || [])) refs.push(String(r));
  const mode = String(typeDef?.auth?.mode || 'none');
  if (mode !== 'none' && refs.length === 0) {
    const id = String(typeDef?.id || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    if (mode.includes('oauth')) {
      refs.push(`${id}_CLIENT_ID`, `${id}_CLIENT_SECRET`);
    } else if (mode.includes('map-key')) {
      refs.push('MAP_KEY');
    } else if (mode.includes('key')) {
      refs.push(`${id}_API_KEY`);
    }
  }
  return [...new Set(refs)];
}

function runtimeFor(typeDef, deferred) {
  if (deferred) return 'deferred';
  const ep = typeDef?.endpoint || typeDef?.catalog_endpoint || typeDef?.tile_template;
  if (!ep) return 'none';
  if (/^file:/i.test(ep)) return 'file';
  if (typeDef?.tile_template) return 'tile';
  if (/^https?:\/\//i.test(ep)) return 'http';
  return 'none';
}

/** Deriva um SourceType versionado para cada source + deferred do registry. */
export function buildTypes(registry) {
  if (!registry || !Array.isArray(registry.sources)) throw new Error('registry.sources ausente');
  const deferredIds = new Set((registry.deferred || []).map((d) => d.id));
  const all = [
    ...registry.sources.map((s) => ({ def: s, deferred: false })),
    ...(registry.deferred || []).map((s) => ({ def: s, deferred: true })),
  ];
  const seen = new Set();
  const types = new Map();
  for (const { def, deferred } of all) {
    if (seen.has(def.id)) throw new Error(`type_id duplicado no registry: ${def.id}`);
    seen.add(def.id);
    const capId = normalizeCapability(def.capability);
    const capability = capId ? registry.capabilities?.[capId] || null : null;
    const runtime = runtimeFor(def, deferred);
    const authMode = String(def.auth?.mode || (typeof def.auth === 'string' ? def.auth : 'none') || 'none');
    const declaredSemRuntime = deferred || runtime === 'none' || runtime === 'file';
    const type = {
      type_id: String(def.id),
      source_id: String(def.id),
      label: String(def.label || def.id),
      capability: capId,
      capabilities: Array.isArray(def.capability) ? def.capability : (capId ? [capId] : []),
      contract: capability?.contract || null,
      contracts: capability?.contract ? [capability.contract] : [],
      tier: def.tier ?? null,
      declared_status: def.status || null,
      runtime,
      declared_sem_runtime: declaredSemRuntime,
      state: declaredSemRuntime ? 'declarado_sem_runtime' : (authMode !== 'none' && !def.auth?.anon && !authMode.includes('none-or') ? 'auth_required' : 'declarado'),
      endpoint: def.endpoint || null,
      catalog_endpoint: def.catalog_endpoint || null,
      tile_template: def.tile_template || null,
      response_format: def.response?.format || (def.tile_template ? 'tile' : null),
      normalizer: normalizerName(def),
      normalize: def.normalize || null,
      auth_mode: authMode,
      auth_header: def.auth?.header || null,
      token_url: def.auth?.token_url || null,
      token_ttl_s: def.auth?.token_ttl_s || null,
      anon_allowed: !!def.auth?.anon || authMode.includes('none-or') || authMode === 'none',
      secretRefs: secretRefsFor(def),
      quota: def.quota ? { ...def.quota } : null,
      cache: def.cache ? { ...def.cache } : null,
      probe: def.probe ? { ...def.probe, budget_ms: 2500 } : { budget_ms: 2500 },
      probe_status: def.probe_status || null,
      license: def.license ? { ...def.license } : null,
      confidence: def.confidence ? { ...def.confidence } : null,
      latency_class: def.latency_override || def.confidence?.latency_class || (def.cache?.ttl_s ? 'cached' : null),
      quality: def.confidence?.quality || null,
      note: def.note || null,
      remediation_pt: def.remediation_pt || null,
      byok_env: def.byok_env || [],
      remediation: def.remediation_pt || null,
      provenance: {
        source: 'registry/sources.yaml',
        generated: registry.generated || null,
        contract: capability?.contract || null,
        never_fabricate: registry.policy?.never_fabricate !== false,
      },
      defaults: defaultParams(def, registry),
      probe_defaults: defaultParams(def, registry, { probe: true }),
      deferred,
    };
    type.ui_schema = uiSchema(type);
    type.config_hash = fnv1a(stableJson({
      type_id: type.type_id,
      runtime: type.runtime,
      endpoint: type.endpoint || type.catalog_endpoint || type.tile_template,
      normalizer: type.normalizer,
      defaults: type.defaults,
      auth_mode: type.auth_mode,
    }));
    types.set(type.type_id, type);
  }
  return types;
}

export function assertKnownTypeIds(types, ids) {
  const unknown = ids.filter((id) => !types.has(id));
  if (unknown.length) throw new Error(`type_id inexistente no registry: ${unknown.join(', ')}`);
  return true;
}

/** Instâncias persistidas em SQLite (fallback em memória se better-sqlite3 ausente). */
export class InstanceStore {
  constructor({ dbPath = null, types = new Map(), seedDefaults = true } = {}) {
    this.dbPath = dbPath;
    this.types = types;
    this._mem = new Map();
    this._db = null;
    this._initDb();
    if (seedDefaults) this.seedDefaults();
  }

  _initDb() {
    if (!this.dbPath) return;
    const Database = safeRequire('better-sqlite3');
    if (!Database) return;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this._db = new Database(this.dbPath);
    this._db.pragma('journal_mode = WAL');
    this._db.exec(`CREATE TABLE IF NOT EXISTS source_instances (
      instance_id TEXT PRIMARY KEY,
      type_id TEXT NOT NULL,
      label TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      params TEXT NOT NULL,
      secretRef TEXT,
      priority INTEGER NOT NULL DEFAULT 100,
      config_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`);
  }

  _row(instance) {
    return {
      instance_id: String(instance.instance_id),
      type_id: String(instance.type_id),
      label: String(instance.label || instance.instance_id),
      enabled: instance.enabled === false ? 0 : 1,
      params: JSON.stringify(instance.params || {}),
      secretRef: instance.secretRef || null,
      priority: Number.isFinite(instance.priority) ? Number(instance.priority) : 100,
      config_hash: String(instance.config_hash || ''),
      created_at: instance.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  _fromRow(row) {
    if (!row) return null;
    return {
      instance_id: row.instance_id,
      type_id: row.type_id,
      label: row.label,
      enabled: !!row.enabled,
      params: typeof row.params === 'string' ? JSON.parse(row.params) : (row.params || {}),
      secretRef: row.secretRef || null,
      priority: row.priority,
      config_hash: row.config_hash,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  list() {
    const out = [];
    if (this._db) {
      for (const row of this._db.prepare('SELECT * FROM source_instances ORDER BY priority, instance_id').all()) out.push(this._fromRow(row));
    } else {
      out.push(...[...this._mem.values()].map((r) => this._fromRow(r)).sort((a, b) => (a.priority - b.priority) || a.instance_id.localeCompare(b.instance_id)));
    }
    return out;
  }

  get(instanceId) {
    if (this._db) return this._fromRow(this._db.prepare('SELECT * FROM source_instances WHERE instance_id=?').get(instanceId));
    return this._fromRow(this._mem.get(instanceId));
  }

  upsert(instance) {
    assertKnownTypeIds(this.types, [instance.type_id]);
    // Nunca aceitar valor de segredo em params: apenas referência.
    const params = sanitizeForPublish(instance.params || {}).value;
    const row = this._row({ ...instance, params });
    const type = this.types.get(instance.type_id);
    row.config_hash = fnv1a(stableJson({ type_hash: type?.config_hash || null, params: JSON.parse(row.params), secretRef: row.secretRef }));
    if (this._db) {
      this._db.prepare(`INSERT INTO source_instances(instance_id,type_id,label,enabled,params,secretRef,priority,config_hash,created_at,updated_at)
        VALUES(@instance_id,@type_id,@label,@enabled,@params,@secretRef,@priority,@config_hash,@created_at,@updated_at)
        ON CONFLICT(instance_id) DO UPDATE SET type_id=excluded.type_id,label=excluded.label,enabled=excluded.enabled,
          params=excluded.params,secretRef=excluded.secretRef,priority=excluded.priority,config_hash=excluded.config_hash,updated_at=excluded.updated_at`)
        .run(row);
    } else {
      const prev = this._mem.get(row.instance_id);
      row.created_at = prev?.created_at || row.created_at;
      this._mem.set(row.instance_id, row);
    }
    return this._fromRow(row);
  }

  remove(instanceId) {
    if (this._db) return this._db.prepare('DELETE FROM source_instances WHERE instance_id=?').run(instanceId).changes > 0;
    return this._mem.delete(instanceId);
  }

  reset(instanceId, { preserveSecretRef = true } = {}) {
    const current = this.get(instanceId);
    if (!current) return null;
    const type = this.types.get(current.type_id);
    if (!type) throw new Error(`type_id inexistente no registry: ${current.type_id}`);
    return this.upsert({
      ...current,
      params: JSON.parse(JSON.stringify(type.defaults)),
      secretRef: preserveSecretRef ? current.secretRef : null,
    });
  }

  seedDefaults() {
    let n = 0;
    for (const type of this.types.values()) {
      const id = `${type.type_id}@default`;
      if (this.get(id)) continue;
      this.upsert({
        instance_id: id,
        type_id: type.type_id,
        label: `${type.label} (padrão)`,
        enabled: true,
        params: type.defaults,
        secretRef: type.secretRefs?.[0] || null,
        priority: type.tier == null ? 100 : 10 * Number(type.tier),
      });
      n += 1;
    }
    return n;
  }

  setEnabled(instanceId, enabled) {
    const cur = this.get(instanceId);
    return cur ? this.upsert({ ...cur, enabled: !!enabled }) : null;
  }
}

export function buildCatalog(registry, { dbPath = null, seedDefaults = true } = {}) {
  const types = buildTypes(registry);
  const store = new InstanceStore({ dbPath, types, seedDefaults });
  return { types, typeList: [...types.values()], store };
}

/** Aplica config vinda da HUD/relay; emite contratos via callback opcional. */
export function applyInstanceConfig({ store, types, instanceId, patch = {}, emit = null }) {
  const current = store.get(instanceId);
  if (!current) throw new Error(`instância inexistente: ${instanceId}`);
  const next = store.upsert({
    ...current,
    ...(patch.label != null ? { label: patch.label } : {}),
    ...(patch.enabled != null ? { enabled: !!patch.enabled } : {}),
    ...(patch.priority != null ? { priority: patch.priority } : {}),
    ...(patch.secretRef !== undefined ? { secretRef: patch.secretRef } : {}),
    params: { ...current.params, ...(patch.params || {}) },
  });
  const type = types.get(next.type_id);
  if (emit) {
    emit(buildInstanceContract(next, type));
    emit(buildConfigContract(next, type, { appliedTo: [next.instance_id] }));
  }
  return next;
}
