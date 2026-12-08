function pick(obj, path) {
  if (!path) return undefined;
  const parts = String(path).split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}

function trimStr(v) { return typeof v === 'string' ? v.trim() : v; }

export function mToFt(m) { return typeof m === 'number' ? m * 3.28084 : null; }
export function msToKt(ms) { return typeof ms === 'number' ? ms * 1.943844 : null; }
export function msToFpm(ms) { return typeof ms === 'number' ? ms * 196.850394 : null; }

function applyTransform(v, transform) {
  if (v == null) return v;
  switch (transform) {
    case 'trim': return trimStr(v);
    case 'm_to_ft': return mToFt(v);
    case 'ms_to_kt': return msToKt(v);
    case 'ms_to_fpm': return msToFpm(v);
    default: return v;
  }
}

function mapField(src, spec) {
  if (spec == null) return undefined;
  if (typeof spec === 'string') return pick(src, spec);
  if (typeof spec === 'object') {
    const raw = spec.from != null ? pick(src, spec.from) : undefined;
    let v = raw;
    if ((v === undefined || v === null) && spec.fallback) v = pick(src, spec.fallback);
    if (spec.on_ground_value !== undefined && v === spec.on_ground_value) {
      // special case: alt_baro "ground" -> 0? keep 0 with flag handled by caller
      v = 0;
    }
    v = applyTransform(v, spec.transform);
    return v;
  }
  return undefined;
}

/**
 * Normalize a readsb-family aircraft record using registry normalizer spec.
 * Returns canonical traffic vector. Never fabricates: missing stays null/undefined.
 */
export function normalizeReadsbAc(ac, normalizer, { now = Date.now(), sourceId = null } = {}) {
  if (!ac || typeof ac !== 'object') return null;
  const map = normalizer?.map || {};
  const out = {
    icao24: mapField(ac, map.callsign ? { from: 'hex', transform: 'trim' } : 'hex') || trimStr(ac.hex) || null,
    callsign: mapField(ac, map.callsign || { from: 'flight', transform: 'trim' }) ?? null,
    lat: mapField(ac, map.lat || 'lat') ?? null,
    lon: mapField(ac, map.lon || 'lon') ?? null,
    alt_ft: mapField(ac, map.alt_ft || { from: 'alt_baro', on_ground_value: 'ground', fallback: 'alt_geom' }) ?? null,
    gs_kt: mapField(ac, map.gs_kt || 'gs') ?? null,
    track_deg: mapField(ac, map.track_deg || 'track') ?? null,
    vs_fpm: mapField(ac, map.vs_fpm || 'baro_rate') ?? null,
    type: mapField(ac, map.type || 't') ?? null,
    reg: mapField(ac, map.reg || 'r') ?? null,
    squawk: mapField(ac, map.squawk || 'squawk') ?? null,
    age_s: mapField(ac, map.age_s || 'seen_pos') ?? null,
    qnh: mapField(ac, map.qnh || 'nav_qnh') ?? null,
  };
  // quality flags
  const flags = [];
  if (ac.alt_baro === 'ground') flags.push('on_ground');
  for (const f of (normalizer?.quality_flags || [])) { if (ac[f] !== undefined) flags.push(`${f}:${ac[f]}`); }
  out.quality_flags = flags;
  out._source = sourceId;
  // basic validity: needs icao24
  if (!out.icao24) return null;
  return out;
}

export function normalizeReadsbFrame(json, normalizer, { sourceId = null } = {}) {
  const acList = Array.isArray(json?.ac) ? json.ac : (Array.isArray(json?.aircraft) ? json.aircraft : []);
  const items = [];
  for (const ac of acList) {
    const n = normalizeReadsbAc(ac, normalizer, { sourceId });
    if (n) items.push(n);
  }
  return {
    count: items.length,
    total: typeof json?.total === 'number' ? json.total : items.length,
    now: json?.now ?? null,
    items,
  };
}

export function normalizeAwcMetarArray(arr, { sourceId = 'awc-metar' } = {}) {
  const list = Array.isArray(arr) ? arr : [];
  return list.map((o) => {
    const out = {
      icao: o?.icaoId ?? null,
      obs_time: o?.obsTime ?? null,
      raw: o?.rawOb ?? null,
      temp_c: o?.temp ?? null,
      dew_c: o?.dewp ?? null,
      wind_dir: o?.wdir ?? null, // can be "VRB"
      wind_kt: o?.wspd ?? null,
      vis_sm: o?.visib ?? null,   // can be "10+"
      qnh_hpa: o?.altim ?? null,
      cat: o?.fltCat ?? null,
      clouds: Array.isArray(o?.clouds) ? o.clouds : [],
      lat: o?.lat ?? null,
      lon: o?.lon ?? null,
      elev_m: o?.elev ?? null,
      _source: sourceId,
    };
    return out;
  }).filter((x) => x.icao);
}

/* ------------------------------------------------------------------ *
 * Normalizadores data-driven adicionais (Fase B/C+).                   *
 * Todos preservam nulls — nenhum valor é fabricado.                    *
 * ------------------------------------------------------------------ */

/** Mapeia um objeto JSON arbitrário secondo `normalize.map` do registry. */
export function normalizeByMap(obj, map = {}, { sourceId = null } = {}) {
  const out = { _source: sourceId };
  for (const [k, spec] of Object.entries(map || {})) {
    out[k] = mapField(obj, spec) ?? null;
  }
  return out;
}

const OPENSKY_MAP = {
  icao24: 'idx0',
  callsign: { from: 'idx1', transform: 'trim' },
  lon: 'idx5',
  lat: 'idx6',
  alt_ft: { from: 'idx7', transform: 'm_to_ft' },
  on_ground: 'idx8',
  gs_kt: { from: 'idx9', transform: 'ms_to_kt' },
  track_deg: 'idx10',
  vs_fpm: { from: 'idx11', transform: 'ms_to_fpm' },
  geo_alt_ft: { from: 'idx13', transform: 'm_to_ft' },
  squawk: 'idx14',
};

/** OpenSky devolve array posicional de 17 slots; nulls são preservados. */
export function normalizeOpenskyStates(json, normalizer, { sourceId = null } = {}) {
  const states = Array.isArray(json?.states) ? json.states : [];
  const map = normalizer?.map || OPENSKY_MAP;
  const items = [];
  for (const state of states) {
    if (!Array.isArray(state)) continue;
    const proxy = {};
    for (let i = 0; i < state.length; i++) proxy[`idx${i}`] = state[i];
    const out = normalizeByMap(proxy, map, { sourceId });
    if (!out.icao24) continue;
    out.time = json?.time ?? null;
    items.push(out);
  }
  return { count: items.length, time: json?.time ?? null, items, null_policy: normalizer?.null_policy || 'skip_field_not_frame' };
}

/** METAR texto (NOAA tgftp): 2 linhas — timestamp + raw. Só extrai o que existe. */
export function normalizeMetarText(text, { icao = null, obsTime = null, sourceId = null } = {}) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const first = lines[0] || '';
  const rawLine = lines.find((l) => /^(METAR|SPECI)\b/.test(l)) || lines[1] || '';
  const parsedIcao = rawLine.match(/^(?:METAR|SPECI)\s+([A-Z]{4})\b/)?.[1] || null;
  const obs = /^\d{4}\/\d{2}\/\d{2}\s+\d{4}$/.test(first) ? first.replace(/(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:00Z') : (obsTime || null);
  const wind = rawLine.match(/\b(\d{3}|VRB)(\d{2,3})KT\b/);
  const temp = rawLine.match(/\s(M?\d{2})\/(M?\d{2})\s/);
  const qnh = rawLine.match(/\bQ(\d{4})\b/);
  const item = {
    icao: parsedIcao || icao || null,
    obs_time: obs,
    raw: rawLine || null,
    wind_dir: wind ? wind[1] : null,
    wind_kt: wind ? Number(wind[2]) : null,
    temp_c: temp ? Number(temp[1].replace('M', '-')) : null,
    dew_c: temp ? Number(temp[2].replace('M', '-')) : null,
    qnh_hpa: qnh ? Number(qnh[1]) : null,
    cat: null,
    clouds: [],
    _source: sourceId,
  };
  return { count: item.raw ? 1 : 0, items: item.raw ? [item] : [] };
}

/** RainViewer: catálogo real, sem inventar timestamps de tile. */
export function normalizeRainviewerCatalog(json, { tileTemplate = null, sourceId = null } = {}) {
  const past = Array.isArray(json?.radar?.past) ? json.radar.past : [];
  const nowcast = Array.isArray(json?.radar?.nowcast) ? json.radar.nowcast : [];
  const last = past.length ? past[past.length - 1] : null;
  const host = json?.host || null;
  return {
    generated: json?.generated ?? null,
    host,
    past_count: past.length,
    nowcast_count: nowcast.length,
    last_time: last?.time ?? null,
    last_path: last?.path ?? null,
    tile_template: last?.path && tileTemplate ? tileTemplate : null,
    past,
    nowcast,
    _source: sourceId,
  };
}

/** CelesTrak GP JSON: catálogo de TLE; NÃO propaga posição (sem satellite.js). */
export function normalizeTleCatalog(json, { sourceId = null } = {}) {
  const rows = Array.isArray(json) ? json : [];
  const items = rows.map((o) => ({
    name: o.OBJECT_NAME ?? null,
    norad_id: o.NORAD_CAT_ID ?? null,
    epoch: o.EPOCH ?? null,
    mean_motion: o.MEAN_MOTION ?? null,
    eccentricity: o.ECCENTRICITY ?? null,
    inclination: o.INCLINATION ?? null,
    raan: o.RA_OF_ASC_NODE ?? null,
    arg_pericenter: o.ARG_OF_PERICENTER ?? null,
    mean_anomaly: o.MEAN_ANOMALY ?? null,
    bstar: o.BSTAR ?? null,
    _source: sourceId,
  })).filter((o) => o.norad_id != null);
  return { count: items.length, items, propagated: false, note: 'catálogo TLE; propagação SGP4 fora do escopo do kernel' };
}

/** STAC/earth-search: catálogo-only (sem download de COG). */
export function normalizeStacCatalog(json, { sourceId = null } = {}) {
  const features = Array.isArray(json?.features) ? json.features : [];
  const items = features.map((f) => ({
    id: f.id ?? null,
    datetime: f.properties?.datetime ?? null,
    cloud_cover: f.properties?.['eo:cloud_cover'] ?? null,
    platform: f.properties?.platform ?? null,
    collection: f.collection ?? null,
    assets: Object.keys(f.assets || {}),
    _source: sourceId,
  })).filter((o) => o.id);
  return { count: items.length, items, catalog_only: true };
}

/** Terrarium: elevação em metros a partir de RGB; sem inventar tile. */
export function decodeTerrarium(r, g, b) {
  if (![r, g, b].every((v) => Number.isFinite(v))) return null;
  return r * 256 + g + b / 256 - 32768;
}

/** CSV simples com cabeçalho; aspas escaped por duplicação ('"'). */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift() || [];
  return rows.filter((r) => r.length === header.length).map((r) => {
    const o = {};
    header.forEach((h, i) => {
      const v = r[i];
      const n = Number(v);
      o[h] = v !== '' && Number.isFinite(n) ? n : v;
    });
    return o;
  });
}

export function normalizeGeneric(data, { sourceId = null } = {}) {
  if (Array.isArray(data)) return { count: data.length, items: data, _source: sourceId };
  if (data && typeof data === 'object') return { ...data, _source: sourceId };
  return { value: data ?? null, _source: sourceId };
}
