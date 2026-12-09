/**
 * generic.mjs — UM adapter data-driven para TODAS as sources declaradas.
 *
 * Nada é hardcoded por fonte: endpoint/template/params/auth/quota/cache/probe
 * vêm de registry/sources.yaml via SourceType. Normalizadores por família.
 * Nunca fabrica dado: fontes deferred/sem endpoint/auth ausente/offline
 * retornam estado honesto e `data: null`, sem erro fatal e sem rede.
 */
import {
  normalizeReadsbFrame, normalizeAwcMetarArray, normalizeOpenskyStates,
  normalizeMetarText, normalizeByMap, normalizeRainviewerCatalog,
  normalizeTleCatalog, normalizeStacCatalog, decodeTerrarium, parseCsv,
  normalizeGeneric,
} from '../normalize.mjs';

export const KNOWN_NORMALIZERS = new Set([
  'readsb', 'opensky_states', 'awc-metar-array', 'by-map', 'metar-text',
  'rainviewer', 'tile-template', 'terrarium', ' geotiff-deferred'.trim(),
  'csv-rows', 'tle', 'stac', 'generic-json', 'satellite.js/sgp4',
  'metar-taf-parser', 'geotiff.js',
]);

const RAW_PARAMS = new Set(['path', 'host', 'time', 'tms', 'layer', 'ext', 'bbox', 'w', 's', 'e', 'n', 'from', 'to']);
const UA = 'FotonFSX-source-kernel/0.2 (read-only)';

function encodeValue(k, v) {
  const s = String(v);
  return RAW_PARAMS.has(k) ? s : encodeURIComponent(s);
}

function interpolate(template, params) {
  const missing = [];
  let text = String(template).split(/\s+\(/)[0];
  text = text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, key) => {
    const v = params[key];
    if (v === undefined || v === null || v === '') { missing.push(key); return whole; }
    return encodeValue(key, v);
  });
  return { url: text, missing: [...new Set(missing)] };
}

function contentType(format) {
  switch (format) {
    case 'json': case 'geojson': return 'application/json';
    case 'text': case 'csv': return 'text/plain';
    case 'xml': return 'application/xml';
    case 'tile': case 'binary': return 'image/*';
    default: return 'application/json,text/plain;q=0.9,*/*;q=0.8';
  }
}

async function readBody(res, format) {
  const ctype = String(res.headers?.get?.('content-type') || '');
  const f = format || (ctype.includes('json') ? 'json' : (/text|xml|csv/.test(ctype) ? 'text' : 'binary'));
  if (f === 'json' || f === 'geojson') return { body: await res.json(), kind: 'json' };
  if (f === 'text' || f === 'csv' || f === 'xml') return { body: await res.text(), kind: 'text' };
  const buf = await res.arrayBuffer();
  return { body: { byte_length: buf.byteLength, content_type: ctype || null, decoded: null }, kind: 'binary' };
}

function stateFromStatus(status) {
  if (status === 429) return 'exhausted';
  if (status === 401 || status === 403) return 'auth_required';
  return 'error';
}

/** Resolve credenciais sem nunca as expor. */
function authFor(type, params, { vault = null, offline = false, bearer = null } = {}) {
  const headers = { accept: contentType(type.response_format), 'user-agent': UA };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  const local = { ...params };
  const mode = String(type.auth_mode || 'none');
  if (mode === 'none' || offline) return { headers, params: local, ok: true };
  const refs = type.secretRefs || [];
  const primary = local.secretRef || refs[0] || null;
  const secret = vault?.resolveSecretRef ? vault.resolveSecretRef(primary) : null;
  if (!secret && !bearer && !type.anon_allowed && !mode.includes('none-or')) {
    return { headers, params: local, ok: false, state: 'auth_required', reason: `credencial não configurada (${primary || 'secretRef ausente'})` };
  }
  if (secret) {
    const header = type.auth_header;
    if (header) headers[header] = secret;
    // TODO placeholder do template recebe a credencial pelo nome, nunca valor em log.
    for (const m of String(type.endpoint || '').matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
      if (/^(key|map_key|api_key|apikey|token|secret|client_id|client_secret)$/i.test(m[1])) local[m[1]] = secret;
    }
  }
  return { headers, params: local, ok: true };
}

/**
 * Prepara URL + headers. Retorna estado honesto quando não há runtime,
 * quando falta segredo, quando está offline ou quando faltam parâmetros.
 */
export function prepareRequest(type, params, { vault = null, offline = false, probe = false, bearer = null } = {}) {
  const base = probe ? (type.probe_defaults || {}) : (type.defaults || {});
  const merged = { ...base, ...(params || {}) };
  // Apelidos do registry: nm/dist ↔ radius_nm; icao(s)/station; bbox a partir de centro.
  if (merged.nm == null && merged.radius_nm != null) merged.nm = merged.radius_nm;
  if (merged.dist == null && merged.radius_nm != null) merged.dist = merged.radius_nm;
  if (merged.icaos == null && merged.icao != null) merged.icaos = merged.icao;
  if (merged.icao == null && merged.station != null) merged.icao = merged.station;
  if ([merged.s, merged.w, merged.n, merged.e].some((v) => v == null) && Number.isFinite(merged.lat) && Number.isFinite(merged.lon)) {
    const r = Number(merged.radius_nm) || 60;
    const dLat = r / 60;
    const dLon = r / (60 * Math.max(0.2, Math.cos((merged.lat * Math.PI) / 180)));
    merged.s ??= +(merged.lat - dLat).toFixed(6);
    merged.n ??= +(merged.lat + dLat).toFixed(6);
    merged.w ??= +(merged.lon - dLon).toFixed(6);
    merged.e ??= +(merged.lon + dLon).toFixed(6);
  }
  if (type.declared_sem_runtime || type.runtime === 'deferred' || type.runtime === 'none' || type.runtime === 'file') {
    return {
      ok: false, state: 'declarado_sem_runtime', offline, params: merged, headers: {}, url: null,
      reason: type.deferred ? 'fonte deferred: declarada no registry, sem runtime implementado' : 'fonte declarada sem endpoint executável/runtime disponível',
    };
  }
  if (offline) return { ok: false, state: 'offline', offline: true, params: merged, headers: {}, url: null, reason: 'modo offline: nenhuma chamada de rede tentada' };
  const auth = authFor(type, merged, { vault, offline, bearer });
  if (!auth.ok) return { ok: false, state: auth.state, reason: auth.reason, params: auth.params, headers: auth.headers, url: null, offline };
  const template = probe ? (type.catalog_endpoint || type.endpoint || type.tile_template) : (type.endpoint || type.catalog_endpoint || type.tile_template);
  if (!template) return { ok: false, state: 'declarado_sem_runtime', reason: 'sem endpoint/template', params: auth.params, headers: auth.headers, url: null, offline };
  const { url, missing } = interpolate(template, auth.params);
  if (missing.length) {
    return { ok: false, state: 'error', reason: `parâmetros ausentes no template: ${missing.join(',')}`, missing, params: auth.params, headers: auth.headers, url: null, offline };
  }
  return { ok: true, url, headers: auth.headers, params: auth.params, state: 'ready', offline };
}

function normalizeResult(type, body, kind, params, sourceId) {
  const name = type.normalizer || 'generic-json';
  switch (name) {
    case 'readsb':
      return normalizeReadsbFrame(body, type.normalize || {}, { sourceId });
    case 'opensky_states':
      return normalizeOpenskyStates(body, type.normalize || {}, { sourceId });
    case 'awc-metar-array': {
      const items = normalizeAwcMetarArray(Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []), { sourceId });
      return { count: items.length, items, raw_count: Array.isArray(body) ? body.length : 0 };
    }
    case 'metar-text':
    case 'metar-taf-parser':
      return normalizeMetarText(typeof body === 'string' ? body : String(body ?? ''), { icao: params.icao || params.station || null, sourceId });
    case 'by-map': {
      const item = normalizeByMap(body, type.normalize?.map || {}, { sourceId });
      if (type.capability === 'wx.observation') return { count: item.temp_c == null && item.qnh_hpa == null ? 0 : 1, items: [item] };
      return { count: 1, items: [item] };
    }
    case 'rainviewer':
      return normalizeRainviewerCatalog(body, { tileTemplate: type.tile_template, sourceId });
    case 'tile-template':
      return { tile_template: type.tile_template, content_type: body?.content_type || null, bytes: body?.byte_length ?? null, decoded: null, note: 'metadados de tile; nenhum pixel fabricado' };
    case 'terrarium':
      return { tile_template: type.tile_template, hgt_template: type.hgt_template || null, bytes: body?.byte_length ?? null, decode: 'elev_m=(R*256+G+B/256)-32768', decodeFn: 'decodeTerrarium', _sample: null };
    case 'geotiff-deferred':
    case 'geotiff.js':
      return { bytes: body?.byte_length ?? null, note: 'GeoTIFF requer decoder na fase D; sem dado fabricado', decoded: false };
    case 'csv-rows': {
      const rows = Array.isArray(body) ? body : parseCsv(typeof body === 'string' ? body : String(body ?? ''));
      return { count: rows.length, items: rows, fields: rows[0] ? Object.keys(rows[0]) : [] };
    }
    case 'xml': case 'wms-caps':
      return { bytes: typeof body === 'string' ? Buffer.byteLength(body, 'utf8') : null, note: 'capabilities XML preservado; parsing fora do escopo', _source: sourceId };
    case 'tle':
      return normalizeTleCatalog(body, { sourceId });
    case 'stac':
      return normalizeStacCatalog(body, { sourceId });
    case 'satellite.js/sgp4':
      return { tle_count: Array.isArray(body) ? body.length : 0, propagated: false, note: 'TLE sem propagação SGP4 no kernel' };
    default:
      return normalizeGeneric(body, { sourceId });
  }
}

/**
 * Aplica o ui_schema do tipo (grupos `filtro` e `payload`) sobre o payload devolvido.
 * Nunca fabrica dado: campos ausentes na projeção ficam null. Filtros só aplicam
 * quando o respectivo parâmetro estiver ativo; sem config, o payload volta cru.
 */
function applyUiSchema(uiSchema, data, params) {
  const groups = Array.isArray(uiSchema) ? uiSchema : [];
  const filtroGroup = groups.find((g) => g && g.group === 'filtro');
  const payloadGroup = groups.find((g) => g && g.group === 'payload');

  const callsignContains = params?.callsign_contains;
  const altMin = params?.alt_min == null ? null : Number(params.alt_min);
  const altMax = params?.alt_max == null ? null : Number(params.alt_max);
  const onGroundRaw = params?.on_ground;
  const onGround =
    onGroundRaw === null || onGroundRaw === undefined || onGroundRaw === ''
      ? null
      : String(onGroundRaw) === 'true' || onGroundRaw === true;
  const hasFilter =
    filtroGroup && (callsignContains || altMin != null || altMax != null || onGround !== null);

  let fields = null;
  if (payloadGroup && Array.isArray(payloadGroup.fields) && params?.payload_fields) {
    fields = String(params.payload_fields).split(',').map((s) => s.trim()).filter(Boolean);
  }
  const hasProjection = fields && fields.length > 0;

  if (!hasFilter && !hasProjection) return data;

  let items = data && Array.isArray(data.items) ? [...data.items] : data != null ? [data] : [];

  if (hasFilter) {
    items = items.filter((item) => {
      if (callsignContains) {
        const cs = String(item?.callsign || '');
        if (!cs.includes(String(callsignContains))) return false;
      }
      // Filtros de altitude exigem altitude conhecida (não se fabrica dado ausente).
      if (altMin != null || altMax != null) {
        const altRaw = item?.alt_ft;
        const a = altRaw == null ? NaN : Number(altRaw);
        if (!Number.isFinite(a)) return false;
        if (altMin != null && a < altMin) return false;
        if (altMax != null && a > altMax) return false;
      }
      if (onGround !== null) {
        if (!!item?.on_ground !== onGround) return false;
      }
      return true;
    });
  }

  if (hasProjection) {
    items = items.map((item) => {
      const out = {};
      for (const k of fields) out[k] = k in item ? item[k] : null;
      return out;
    });
  }

  if (Array.isArray(data?.items)) {
    return { ...data, items, count: items.length, fields: hasProjection ? fields : null, filtered: true };
  }
  return data;
}

/** Cria adapter genérico para um SourceType. */
export function createGenericAdapter(type, { vault = null, fetchImpl = null, offline = false } = {}) {
  const doFetch = fetchImpl || ((u, o) => globalThis.fetch(u, o));
  const tokenCache = new Map();

  /** OAuth2 client-credentials quando o registry declara token_url e o cofre tem as refs. */
  async function resolveToken(isOffline) {
    const mode = String(type.auth_mode || 'none');
    if (isOffline || !mode.includes('oauth') || !type.token_url || !vault) return null;
    const cached = tokenCache.get(type.type_id);
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    const refs = type.secretRefs || [];
    const clientId = vault.resolveSecretRef?.(refs[0]);
    const clientSecret = vault.resolveSecretRef?.(refs[1] || refs[0]);
    if (!clientId || !clientSecret) return null;
    try {
      const res = await doFetch(type.token_url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return null;
      const json = await res.json();
      if (!json?.access_token) return null;
      const token = String(json.access_token);
      tokenCache.set(type.type_id, { token, expiresAt: Date.now() + (Number(json.expires_in) || type.token_ttl_s || 1800) * 1000 - 5000 });
      return token;
    } catch { return null; }
  }

  async function rawFetch({ url, headers, timeoutMs = 6000 }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(100, timeoutMs));
    try {
      const res = await doFetch(url, { method: 'GET', headers, signal: ctrl.signal, redirect: 'follow' });
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  const adapter = {
    id: type.type_id,
    type_id: type.type_id,
    capability: type.capability,
    runtime: type.runtime,
    declared_sem_runtime: !!type.declared_sem_runtime,

    async fetchNormalize({ req = {}, instance = null, offline: offlineOverride = null } = {}) {
      const isOffline = offlineOverride == null ? offline : !!offlineOverride;
      const params = { ...(instance?.params || {}), ...(req || {}) };
      const bearer = await resolveToken(isOffline);
      const prep = prepareRequest(type, params, { vault, offline: isOffline, probe: false, bearer });
      if (!prep.ok) return { ok: false, state: prep.state, reason: prep.reason, data: null, declared_sem_runtime: prep.state === 'declarado_sem_runtime', auth_required: prep.state === 'auth_required', offline: prep.state === 'offline' };
      try {
        const res = await rawFetch({ url: prep.url, headers: prep.headers, timeoutMs: Number(prep.params.timeout_ms) || 6000 });
        if (!res.ok) return { ok: false, status: res.status, state: stateFromStatus(res.status), reason: `http ${res.status}`, data: null };
        const { body, kind } = await readBody(res, type.response_format);
        const data = normalizeResult(type, body, kind, prep.params, type.type_id);
        const dataOut = applyUiSchema(type.ui_schema, data, prep.params);
        return {
          ok: true, status: res.status, state: 'ok', data: dataOut,
          // `raw` e objeto (ou null) por contrato: JSON fica no objeto, binario em metadados,
          // texto ja normalizado em `data` (nunca string crua em `raw`).
          raw: kind === 'binary'
            ? { byte_length: body?.byte_length ?? null, content_type: body?.content_type ?? null }
            : kind === 'json'
              ? body
              : null,
          quality: dataOut?.quality ?? data?.quality ?? null,
          note: dataOut?.note ?? data?.note ?? null,
        };
      } catch (err) {
        const aborted = err?.name === 'AbortError';
        return { ok: false, state: 'error', status: null, reason: aborted ? 'timeout' : String(err?.message || err), data: null };
      }
    },

    /** Probe real read-only, barato e com budget; nunca lança exceção. */
    async probe({ req = {}, instance = null, offline: offlineOverride = null, budgetMs = null } = {}) {
      const isOffline = offlineOverride == null ? offline : !!offlineOverride;
      const budget = Number(budgetMs) || type.probe?.budget_ms || 2500;
      const params = { ...(instance?.params || {}), ...(type.probe_defaults || {}), ...(req || {}) };
      const t0 = Date.now();
      const finish = (r) => ({ ...r, latency_ms: r.latency_ms ?? (Date.now() - t0), checked_at: new Date().toISOString() });
      const bearer = await resolveToken(isOffline);
      const prep = prepareRequest(type, params, { vault, offline: isOffline, probe: true, bearer });
      if (!prep.ok) return finish({ ok: false, state: prep.state, reason: prep.reason, status: null, declared_sem_runtime: prep.state === 'declarado_sem_runtime', auth_required: prep.state === 'auth_required', offline: prep.state === 'offline' });
      try {
        const res = await rawFetch({ url: prep.url, headers: prep.headers, timeoutMs: budget });
        return finish({ ok: res.ok, status: res.status, state: res.ok ? 'ok' : stateFromStatus(res.status), reason: res.ok ? null : `http ${res.status}` });
      } catch (err) {
        return finish({ ok: false, state: 'error', status: null, reason: err?.name === 'AbortError' ? `timeout>${budget}ms` : String(err?.message || err) });
      }
    },
  };
  adapter._tokenCache = tokenCache;
  return adapter;
}

/** Um adapter por tipo declarado (inclui deferred, com estado honesto). */
export function buildAdapters(types, opts = {}) {
  const map = new Map();
  for (const type of types.values()) map.set(type.type_id, createGenericAdapter(type, opts));
  return map;
}
