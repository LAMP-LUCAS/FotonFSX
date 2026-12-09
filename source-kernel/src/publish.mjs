#!/usr/bin/env node
/**
 * publish.mjs - roda o source-kernel e publica health/quota + payloads de domínio no relay.
 * Uso:
 *   node src/publish.mjs --once
 *   node src/publish.mjs --interval 30
 * Sem segredos. Read-only em relação ao simulador.
 */
import { loadRegistry } from './registry.mjs';
import { SourceKernel } from './kernel.mjs';
import { QuotaGovernor } from './quota.mjs';
import { CacheStore } from './cache.mjs';
import { Coalescer } from './coalesce.mjs';
import { adsbfiAdapter } from './adapters/adsbfi.mjs';
import { awcMetarAdapter } from './adapters/awc-metar.mjs';
import { openmeteoAdapter } from './adapters/openmeteo.mjs';
import { airplanesLiveAdapter } from './adapters/airplanes-live.mjs';
import { rainviewerAdapter } from './adapters/rainviewer.mjs';
import { sdrOnlineAdapter } from './adapters/sdr-online.mjs';
import { KeyVault } from './vault.mjs';
import { buildCatalog, applyInstanceConfig, applyConfigPatch } from './catalog.mjs';
import { buildAdapters } from './adapters/generic.mjs';
import { probeAll } from './probe.mjs';
import { SourceValidator } from './source-validator.mjs';
import {
  buildTypeContract, buildInstanceContract, buildConfigContract,
  buildHealthV2, buildPayloadContract, validateContract,
} from './contracts.mjs';
import { provenanceFromSourceDef } from './provenance.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REGISTRY = path.resolve(__dirname, '..', 'registry', 'sources.yaml');
const DB = path.resolve(__dirname, '..', '.cache', 'kernel.sqlite');
const VAULT = path.resolve(__dirname, '..', '.cache', 'keys.local.json');

const args = process.argv.slice(2);
const once = args.includes('--once');
const intervalIdx = args.indexOf('--interval');
const intervalSec = intervalIdx >= 0 ? Number(args[intervalIdx + 1] || 30) : 30;
const ingestBase = process.env.FOTON_INGEST_URL || 'http://127.0.0.1:9003';
const offline = process.env.FOTON_OFFLINE === '1' || process.env.FOTON_OFFLINE === 'true';

const seq = { 'sources.health': 0, 'quota.event': 0, 'traffic.state': 0, 'weather.state': 0, 'sdr.monitor': 0 };
// Contrato -> topico para a path de publishContract (contratos source.*.v1).
// Os topicos de dominio (traffic.state, weather.state, sdr.monitor, fires.state,
// imagery.layer, wx.aloft, thermal.index) sao postados diretamente via postEnvelope
// e validados pelo relay contra TOPIC_CONTRACTS em contracts/.
const TOPIC_BY_CONTRACT = {
  'sources.health.v1': 'sources.health',
  'quota.event.v1': 'quota.event',
  'source.type.v1': 'source.type',
  'source.instance.v1': 'source.instance',
  'source.config.v1': 'source.config',
  'source.payload.v1': 'source.payload',
  'source.probe.v1': 'source.probe',
  // M1 (laneA): camadas de sobreposicao visuais — propostos a validar (L11).
  'fires.state.v1': 'fires.state',
  'imagery.layer.v1': 'imagery.layer',
  'wx.aloft.v1': 'wx.aloft',
  'thermal.index.v1': 'thermal.index',
};

function publishContract(msg) {
  if (!msg || typeof msg !== 'object') return;
  const topic = TOPIC_BY_CONTRACT[msg.type];
  if (!topic) return;
  if (!validateContract(msg).ok) return;
  postEnvelope(topic, msg).catch(() => {});
}

async function postEnvelope(topic, payload) {
  const envelope = {
    version: '1.0',
    topic,
    source: 'source-kernel',
    seq: (seq[topic] = (seq[topic] || 0) + 1),
    ts_utc: new Date().toISOString(),
    payload,
  };
  try {
    const res = await fetch(`${ingestBase}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(envelope),
    });
    if (!res.ok) {
      const t = await res.text().catch(()=>'');
      console.warn('[publish] ingest rejeitou', topic, res.status, t.slice(0,300));
    }
    return res.ok;
  } catch (e) {
    console.warn('[publish] ingest indisponível:', e.message);
    return false;
  }
}

function bboxFromCenter(lat, lon, radiusNm) {
  const dLat = radiusNm / 60;
  const dLon = radiusNm / (60 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
  return {
    lat_min: +(lat - dLat).toFixed(6),
    lat_max: +(lat + dLat).toFixed(6),
    lon_min: +(lon - dLon).toFixed(6),
    lon_max: +(lon + dLon).toFixed(6),
  };
}

function mapTrafficSource(active) {
  if (!active) return 'none';
  if (active === 'opensky-anon' || active === 'opensky-oauth') return 'opensky';
  if (['adsbfi','airplanes-live','dump1090','opensky'].includes(active)) return active;
  return 'none';
}

function toTrafficStatePayload(res, center) {
  const ac = (res?.data?.aircraft || []).map(a => ({
    icao24: String(a.hex || '').toLowerCase().slice(0,6).padEnd(6,'0'),
    callsign: a.callsign ? String(a.callsign).slice(0,16) : null,
    lat: a.lat,
    lon: a.lon,
    alt_ft: a.alt_ft ?? null,
    ground_speed_kt: a.gs_kt ?? null,
    heading_deg: a.track_deg ?? null,
    on_ground: !!a.on_ground,
    age_s: a.seen_pos_s ?? null,
  })).filter(a => Number.isFinite(a.lat) && Number.isFinite(a.lon));
  const ok = !!res?.ok && ac.length >= 0;
  const stale = !!res?.provenance?.stale;
  const degraded = !ok || stale || !!res?.provenance?.degraded_reason;
  return {
    source: ok ? mapTrafficSource(res.active) : 'none',
    observed_at: res?.provenance?.fetched_at || new Date().toISOString(),
    degraded,
    reason: degraded ? (res?.provenance?.degraded_reason || (stale ? 'stale cache' : (res?.error || 'degraded'))) : null,
    stale,
    bbox: bboxFromCenter(center.lat, center.lon, center.radius_nm),
    range_nm: center.radius_nm,
    count: ac.length,
    aircraft: ac,
  };
}

function mapWxSource(active) {
  if (!active) return 'none';
  if (active === 'awc-metar') return 'aviationweather.gov';
  if (active === 'openmeteo-current') return 'open-meteo';
  return active;
}

function normalizeCapability(cap) {
  if (Array.isArray(cap)) {
    const first = cap.find((c) => typeof c === 'string' && c.trim());
    return first ? String(first).trim() : null;
  }
  if (typeof cap === 'string' && cap.trim()) return cap.trim();
  return cap ?? null;
}

function pickFirstWx(data) {
  if (!data) return null;
  if (Array.isArray(data.items) && data.items.length) return data.items[0];
  if (Array.isArray(data) && data.length) return data[0];
  return data;
}
function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function toWeatherStatePayload(res, station) {
  const m = pickFirstWx(res?.data) || {};
  const ok = !!res?.ok;
  const stale = !!res?.provenance?.stale;
  const degraded = !ok || stale;
  const observedAt = m.observed_at || m.obs_time || res?.provenance?.fetched_at || new Date().toISOString();
  // normalize to contract shape (all required keys present)
  return {
    source: ok ? mapWxSource(res.active) : 'none',
    observed_at: observedAt,
    degraded,
    reason: degraded ? (res?.provenance?.degraded_reason || (stale ? 'stale cache' : (res?.error || 'degraded'))) : null,
    stale,
    station: m.station || m.icao || station || null,
    metar: m.raw_metar ?? m.raw ?? null,
    flight_category: m.flight_category ?? m.cat ?? null,
    wind_dir_deg: numOrNull(m.wind_dir_deg ?? m.wind_dir),
    wind_kt: numOrNull(m.wind_kt),
    visibility_sm: numOrNull(m.visibility_sm ?? m.vis_sm),
    temp_c: numOrNull(m.temp_c),
    dewpoint_c: numOrNull(m.dewpoint_c ?? m.dew_c),
    altim_hpa: numOrNull(m.altim_hpa ?? m.qnh_hpa),
  };
}

/** Converte timestamp unix (s) ou string para ISO-8601; devolve null quando ausente. */
function unixToIso(ts) {
  if (ts == null) return null;
  const n = Number(ts);
  if (!Number.isFinite(n)) return String(ts);
  return new Date(n * 1000).toISOString();
}

/** Mapeia o resultado de fires.hotspots para o contrato fires.state.v1 (sem fabricar foco). */
function toFiresStatePayload(res, center) {
  const radius = Number.isFinite(center?.radius_nm) ? center.radius_nm : 60;
  const bbox = bboxFromCenter(center?.lat ?? -23.43, center?.lon ?? -46.47, radius);
  const hotspots = Array.isArray(res?.data?.hotspots) ? res.data.hotspots : [];
  const ok = !!res?.ok;
  const stale = !!res?.provenance?.stale;
  const degraded = !ok || stale || !!res?.provenance?.degraded || !!res?.error;
  const source = ok && res?.active ? String(res.active) : 'none';
  return {
    source,
    observed_at: res?.provenance?.fetched_at || res?.data?.observed_at || new Date().toISOString(),
    degraded,
    reason: degraded ? (res?.reason || res?.provenance?.note || res?.error || 'sem fonte de focos disponivel') : null,
    stale,
    bbox,
    count: hotspots.length,
    hotspots: hotspots.map((h) => ({
      lat: Number.isFinite(h?.lat) ? h.lat : null,
      lon: Number.isFinite(h?.lon) ? h.lon : null,
      frp: h?.frp ?? null,
      brightness: h?.brightness ?? null,
      confidence: h?.confidence ?? null,
      acq_date: h?.acq_date ?? null,
      acq_time: h?.acq_time ?? null,
      satellite: h?.satellite ?? null,
      instrument: h?.instrument ?? null,
      daynight: h?.daynight ?? null,
    })),
    integrity: { fabricated: false, complete: ok },
  };
}

/** Mapeia o resultado de radar.precip para o contrato imagery.layer.v1 (sem inventar tile/pixel). */
function toImageryLayerPayload(res) {
  const ok = !!res?.ok;
  const stale = !!res?.provenance?.stale;
  const degraded = !ok || stale || !!res?.provenance?.degraded || !!res?.error;
  const data = res?.data || {};
  const source = ok && res?.active ? String(res.active) : 'none';
  return {
    source,
    observed_at: res?.provenance?.fetched_at || data?.observed_at || unixToIso(data?.generated) || new Date().toISOString(),
    degraded,
    reason: degraded ? (res?.reason || res?.provenance?.note || res?.error || 'sem camada de imagem disponivel') : null,
    stale,
    layer: data?.layer || 'radar.precip',
    tile_template: data?.tile_template ?? null,
    attribution: data?.attribution ?? (source === 'rainviewer' ? 'RainViewer' : source === 'gibs' ? 'NASA GIBS/Worldview' : null),
    timestamp: unixToIso(data?.timestamp ?? data?.last_time) ?? null,
    ...(data?.z_range ? { z_range: { min: data.z_range.min ?? 1, max: data.z_range.max ?? 10 } } : {}),
  };
}

/** Mapeia o resultado de wx.winds_aloft para o contrato wx.aloft.v1 (sem inventar vento/nivel). */
function toWxAloftPayload(res, center) {
  const ok = !!res?.ok;
  const stale = !!res?.provenance?.stale;
  const degraded = !ok || stale || !!res?.provenance?.degraded || !!res?.error;
  const data = res?.data || {};
  const levels = Array.isArray(data?.levels) ? data.levels : [];
  return {
    source: ok && res?.active ? String(res.active) : 'none',
    observed_at: res?.provenance?.fetched_at || data?.observed_at || new Date().toISOString(),
    degraded,
    reason: degraded ? (res?.reason || res?.provenance?.note || res?.error || 'sem vento em altitude disponivel') : null,
    stale,
    lat: Number.isFinite(center?.lat) ? center.lat : (Number.isFinite(data?.lat) ? data.lat : null),
    lon: Number.isFinite(center?.lon) ? center.lon : (Number.isFinite(data?.lon) ? data.lon : null),
    levels: levels.map((l) => ({
      hPa: Number.isFinite(l?.hPa) ? l.hPa : null,
      wind_dir_deg: l?.wind_dir_deg ?? null,
      wind_speed_kt: l?.wind_speed_kt ?? null,
      temperature_c: l?.temperature_c ?? null,
      geopotential_height_m: l?.geopotential_height_m ?? null,
    })),
  };
}

/** Indice termico derivado de wx.winds_aloft (nao e medida direta: carrega basis='derived:...'). */
function toThermalIndexPayload(aloft, center) {
  const ok = !!aloft?.ok && Array.isArray(aloft?.data?.levels) && aloft.data.levels.length > 0;
  const stale = !!aloft?.provenance?.stale;
  const degraded = !ok || stale || !!aloft?.error;
  const lat = Number.isFinite(center?.lat) ? center.lat : (Number.isFinite(aloft?.data?.lat) ? aloft.data.lat : null);
  const lon = Number.isFinite(center?.lon) ? center.lon : (Number.isFinite(aloft?.data?.lon) ? aloft.data.lon : null);
  let thermalIndex = null;
  let liftKt = null;
  let level = null;
  if (ok) {
    // Derivacao honesta a partir do primeiro nivel disponível: diferenca termica
    // entre o nivel mais baixo e o mais alto (proxy de estabilidade/convecção).
    const lv = aloft.data.levels;
    const baixo = lv.find((l) => Number.isFinite(l.temperature_c));
    const alto = lv.slice().reverse().find((l) => Number.isFinite(l.temperature_c));
    if (baixo && alto && Number.isFinite(baixo.temperature_c) && Number.isFinite(alto.temperature_c)) {
      const delta = baixo.temperature_c - alto.temperature_c;
      thermalIndex = +delta.toFixed(1);
      liftKt = +(Math.max(0, delta) * 0.4).toFixed(1);
      level = `${alto.hPa ?? '?'} hPa`;
    }
  }
  return {
    source: ok ? (aloft?.active ? String(aloft.active) : 'open-meteo') : 'none',
    observed_at: aloft?.provenance?.fetched_at || aloft?.data?.observed_at || new Date().toISOString(),
    degraded,
    reason: degraded ? (aloft?.reason || aloft?.provenance?.note || aloft?.error || 'indice termico nao derivado (sem dado subjacente fresco)') : null,
    stale,
    basis: 'derived:open-meteo',
    lat,
    lon,
    thermal_index: thermalIndex,
    lift_kt: liftKt,
    level,
  };
}

async function fetchSimPosition(wsUrl, timeoutMs = 3000) {
  // Read-only: observa a última posição própria do relay para centralizar o tráfego.
  const url = wsUrl || process.env.FOTON_RELAY_WS_URL || 'ws://127.0.0.1:9001/sim';
  if (typeof WebSocket !== 'function') return null;
  return await new Promise((resolve) => {
    let done = false;
    let ws;
    const finish = (v) => { if (done) return; done = true; try { ws && ws.close(); } catch {} clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      ws = new WebSocket(url);
    } catch {
      return finish(null);
    }
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
        const topic = msg && msg.topic;
        if (topic !== 'sim.state' && topic !== 'telemetry.flight_state' && topic !== 'position.state') return;
        const p = (msg && msg.payload) || {};
        const lat = Number(p.latitude_deg ?? p.lat ?? p.latitude);
        const lon = Number(p.longitude_deg ?? p.lon ?? p.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          finish({ lat, lon, source: topic });
        }
      } catch { /* ignore malformed */ }
    });
    ws.addEventListener('error', () => finish(null));
    ws.addEventListener('close', () => finish(null));
  });
}

/** Publica catálogo (tipos + instâncias) e config aplicável via relay. */
function publishCatalogContracts(catalog, vault) {
  for (const type of catalog.typeList) publishContract(buildTypeContract(type));
  for (const instance of catalog.store.list()) {
    publishContract(buildInstanceContract(instance, catalog.types.get(instance.type_id), { vault }));
    publishContract(buildConfigContract(instance, catalog.types.get(instance.type_id), { vault }));
  }
}

/** Baseline honesto: nenhuma fonte declarada fica fora de Fontes & Saúde. */
function publishBaselineHealth(catalog, vault) {
  const notNow = new Date().toISOString();
  for (const instance of catalog.store.list()) {
    const type = catalog.types.get(instance.type_id);
    const sourceDef = { id: instance.type_id, capability: type?.capability || null, license: type?.license || null, confidence: type?.confidence || null };
    const state = instance.enabled === false ? 'disabled'
      : (type?.declared_sem_runtime ? 'declarado_sem_runtime'
        : (type?.state === 'auth_required' ? 'auth_required' : 'offline'));
    const reason = state === 'disabled' ? 'instância desabilitada'
      : state === 'declarado_sem_runtime' ? 'declarada no registry, sem runtime implementado (nenhum dado fabricado)'
        : state === 'auth_required' ? `credencial necessária: ${(type?.secretRefs || []).join(', ') || 'secretRef'}`
          : 'aguardando primeira coleta (modo offline não tenta rede)';
    const msg = buildHealthV2({
      sourceId: instance.type_id,
      capability: type?.capability || null,
      chain: type?.capability && catalog.typeList.length ? [] : [],
      active: null,
      state,
      breaker: { state: 'closed', failures: 0 },
      quota: { limit: type?.quota?.limit ?? null, remaining: null, ratio: null, reset_at: null },
      cache: { present: false, age_s: null },
      latencyMs: null,
      reason,
      instance,
      type,
      provenance: provenanceFromSourceDef(sourceDef, { degraded: state !== 'ok', note: reason }),
      latencyClass: type?.latency_class || null,
      license: type?.license?.attribution || null,
      quality: type?.quality || null,
    });
    publishContract({ ...msg, ts_utc: notNow });
  }
}

/** Publica payload honesto para instâncias desabilitadas (sem rede). */
function publishDisabledPayloads(catalog, vault) {
  for (const instance of catalog.store.list()) {
    if (instance.enabled !== false) continue;
    const type = catalog.types.get(instance.type_id);
    publishContract(buildPayloadContract({
      instance, type, state: 'disabled', data: null,
      provenance: { source: instance.type_id, latency_class: type?.latency_class || null, age_s: null, license: type?.license?.attribution || null, quality: null, stale: false, degraded: true, note: 'instância desabilitada' },
      vault,
    }));
  }
}

async function main() {
  const registry = loadRegistry(REGISTRY);
  const emit = (msg) => publishContract(msg);
  const vault = new KeyVault({ filePath: VAULT });
  // BYOK: valores apenas no processo local, nunca em log/payload/WS.
  for (const [k, v] of vault.secretEntries()) if (!process.env[k]) process.env[k] = v;

  const catalog = buildCatalog(registry, { dbPath: DB, seedDefaults: true });
  const adapters = buildAdapters(catalog.types, { vault, offline });
  // Validador de fontes (Fase E): publica source.probe.v1 com parecer real por fonte.
  const validator = new SourceValidator({ registry, emit, offline, log: console });
  const kernel = new SourceKernel({
    registry,
    quota: new QuotaGovernor({ dbPath: DB }),
    cache: new CacheStore({ dbPath: DB, maxEntries: 500 }),
    coalescer: new Coalescer(registry.policy?.coalesce_window_ms ?? 900),
    emit,
    log: console,
    vault,
    types: catalog.types,
    store: catalog.store,
  });
  // Adapter genérico data-driven para TODAS as sources declaradas no registry.
  for (const [typeId, adapter] of adapters) kernel.registerAdapter(adapter);
  // Catálogo SDR manual (fora do registry) mantém contrato legado.
  kernel.registerAdapter(sdrOnlineAdapter);

  // Config aplicável por env/relay (patch JSON: {"instance_id": {...}}).
  if (process.env.FOTON_INSTANCE_CONFIG) {
    try {
      const patches = JSON.parse(process.env.FOTON_INSTANCE_CONFIG);
      for (const [instanceId, patch] of Object.entries(patches || {})) {
        try { applyConfigPatch(instanceId, patch, { store: catalog.store, types: catalog.types, emit: (c) => publishContract(c) }); }
        catch (e) { console.warn('[publish] config ignorada', instanceId, String(e?.message || e)); }
      }
    } catch { console.warn('[publish] FOTON_INSTANCE_CONFIG inválido (ignorado)'); }
  }

  publishCatalogContracts(catalog, vault);
  publishBaselineHealth(catalog, vault);
  publishDisabledPayloads(catalog, vault);

  function authNeedsKey(src) {
    if (src?.probe_status === 'needs-key') return true;
    const a = src?.auth;
    if (!a) return false;
    if (a === 'byok' || a === 'oauth2') return true;
    const mode = typeof a === 'object' ? String(a.mode || '') : String(a);
    return ['api-key', 'apikey', 'api-key-header', 'api-key-param', 'oauth2', 'oauth2-client-credentials', 'map-key', 'byok'].includes(mode);
  }

  function emitBaselineHealth() {
    const now = new Date().toISOString();
    for (const src of (registry.sources || [])) {
      const needsKey = authNeedsKey(src);
      const declaredByok = !!src?.byok_env;
      const keyReady = needsKey && declaredByok && hasByok(src);
      const state = needsKey
        ? (keyReady ? 'offline' : 'auth-required')
        : (src.probe_status === 'ok' ? 'offline' : 'degraded');
      const reason = needsKey
        ? (keyReady
          ? 'chave local presente (BYOK) — aguardando primeira coleta'
          : (declaredByok ? 'chave/credencial não configurada (BYOK local)' : 'chave/credencial não configurada (BYOK local)'))
        : (src.probe_status === 'ok' ? 'aguardando primeira coleta' : `probe: ${src.probe_status || 'unknown'}`);
      const capNorm = normalizeCapability(src.capability);
      postEnvelope('sources.health', {
        version: 'v1', type: 'sources.health.v1', ts_utc: now,
        source_id: src.id, capability: capNorm,
        chain: (capNorm && registry.capabilities?.[capNorm]?.chain) || [],
        active: null,
        state,
        breaker: { state: 'closed', failures: 0 },
        quota: { limit: src.quota?.limit ?? null, remaining: null, ratio: null, reset_at: null },
        cache: { present: false, age_s: null },
        latency_ms: null,
        reason
      }).catch(()=>{});
    }
  }

  function hasByok(src) {
    const env = src?.byok_env;
    if (!env) return false;
    if (Array.isArray(env)) return env.some(n => vault.has(n) || !!process.env[n]);
    return vault.has(env) || !!process.env[env];
  }

  async function tick() {
    const started = Date.now();
    const simPos = await fetchSimPosition(process.env.FOTON_RELAY_WS_URL);
    const center = {
      lat: Number(process.env.FOTON_TRAFFIC_LAT) || (simPos && simPos.lat) || -23.43,
      lon: Number(process.env.FOTON_TRAFFIC_LON) || (simPos && simPos.lon) || -46.47,
      radius_nm: Number(process.env.FOTON_TRAFFIC_RADIUS_NM) || 60,
    };
    if (simPos) console.log('[publish] center from sim', simPos.source, center.lat.toFixed(5), center.lon.toFixed(5));
    else console.log('[publish] center fallback (no sim position)', center.lat.toFixed(5), center.lon.toFixed(5));
    const traffic = await kernel.resolveCapability('traffic.vectors', center);
    console.log('[publish] traffic.vectors', traffic.ok, traffic.active, traffic.data?.count ?? 0, traffic.provenance?.stale ? '(stale)' : '', traffic.error || '');
    // publish domain traffic.state (contract-shaped) so the HUD traffic panel works
    const trafficPayload = toTrafficStatePayload(traffic, center);
    await postEnvelope('traffic.state', trafficPayload);

    const station = process.env.FOTON_METAR_STATION || 'SBGR';
    // SBGR default coords for fallback model (open-meteo) when only ICAO is given
    const stationCoords = { SBGR: { lat: -23.4356, lon: -46.4731 }, SBSP: { lat: -23.6267, lon: -46.6553 }, SBKP: { lat: -23.0074, lon: -47.1345 } };
    const sc = stationCoords[station] || { lat: -23.43, lon: -46.47 };
    const wx = await kernel.resolveCapability('wx.observation', { icao: station, lat: sc.lat, lon: sc.lon }).catch((e)=>({ok:false,error:e.message}));
    console.log('[publish] wx.observation', wx.ok, wx.active, wx.error || '');
    const wxPayload = toWeatherStatePayload(wx, station);
    await postEnvelope('weather.state', wxPayload);

    // M1: camadas de sobreposicao visuais (fires / radar-imagem / ventos em altitude / indice termico derivado).
    // Cada uma publica contrato próprio; falha de fonte resulta em payload degraded, nunca dado fabricado.
    const firesReq = { lat: center.lat, lon: center.lon, radius_nm: center.radius_nm };
    const fires = await kernel.resolveCapability('fires.hotspots', firesReq).catch((e) => ({
      ok: false, error: e.message, active: null, data: null,
      provenance: { source: null, latency_class: 'cached', age_s: null, license: null, quality: null, stale: false, degraded: true, note: 'no-source-no-cache' },
    }));
    console.log('[publish] fires.hotspots', fires.ok, fires.active, fires.error || '');
    await postEnvelope('fires.state', toFiresStatePayload(fires, center));

    const radar = await kernel.resolveCapability('radar.precip', {}).catch((e) => ({
      ok: false, error: e.message, active: null, data: null,
      provenance: { source: null, latency_class: 'cached', age_s: null, license: null, quality: null, stale: false, degraded: true, note: 'no-source-no-cache' },
    }));
    console.log('[publish] radar.precip', radar.ok, radar.active, radar.error || '');
    await postEnvelope('imagery.layer', toImageryLayerPayload(radar));

    const wxReq = { lat: center.lat, lon: center.lon };
    const aloft = await kernel.resolveCapability('wx.winds_aloft', wxReq).catch((e) => ({
      ok: false, error: e.message, active: null, data: null,
      provenance: { source: null, latency_class: 'cached', age_s: null, license: null, quality: null, stale: false, degraded: true, note: 'no-source-no-cache' },
    }));
    console.log('[publish] wx.winds_aloft', aloft.ok, aloft.active, aloft.error || '');
    await postEnvelope('wx.aloft', toWxAloftPayload(aloft, center));

    const thermal = toThermalIndexPayload(aloft, center);
    console.log('[publish] thermal.index', 'ok=', thermal.ok, 'basis=', thermal.basis, thermal.degraded ? '(degraded)' : '');
    await postEnvelope('thermal.index', thermal);

    // E: SDR online (sem hardware) - catálogo/streams online (honesto, sem áudio inventado)
    const sdrStreams = [
      { id: 'liveatc-sbgr-twr', provider: 'liveatc', label: 'SBGR Tower/ATC (LiveATC)', url: 'https://www.liveatc.net/search/?icao=SBGR', format: 'html', frequency_khz: 0, airport: 'SBGR', verified: false, notes: 'Catálogo online (sem hardware). Abrir fonte externa.' },
      { id: 'liveatc-sbsp-app', provider: 'liveatc', label: 'SBSP Approach/ATC (LiveATC)', url: 'https://www.liveatc.net/search/?icao=SBSP', format: 'html', frequency_khz: 0, airport: 'SBSP', verified: false, notes: 'Catálogo online (sem hardware). Abrir fonte externa.' },
      { id: 'kiwisdr-directory', provider: 'kiwisdr', label: 'KiwiSDR Network (diretório online)', url: 'http://rx.linkfanel.net/', format: 'html', frequency_khz: null, airport: null, verified: false, notes: 'Diretório online SDR (sem hardware local).' },
      { id: 'openwebrx-directory', provider: 'websdr', label: 'OpenWebRX/ReceiverBook (diretório online)', url: 'https://www.receiverbook.de/', format: 'html', frequency_khz: null, airport: null, verified: false, notes: 'Diretório online SDR (sem hardware local).' }
    ];
    const sdrPayload = {
      source: 'catalog',
      observed_at: new Date().toISOString(),
      degraded: false,
      reason: null,
      stale: false,
      count: sdrStreams.length,
      streams: sdrStreams,
    };
    await postEnvelope('sdr.monitor', sdrPayload);
    // também emite health para visibilidade no painel de fontes
    await postEnvelope('sources.health', {
      version: 'v1', type: 'sources.health.v1', ts_utc: new Date().toISOString(),
      source_id: 'sdr-online-catalog', capability: 'sdr.audio', chain: ['sdr-online-catalog'],
      active: 'sdr-online-catalog', state: 'ok',
      breaker: { state: 'closed', failures: 0 },
      quota: { limit: null, remaining: null, ratio: null, reset_at: null },
      cache: { present: false, age_s: null }, latency_ms: 0,
      reason: 'catálogo online publicado (sem hardware SDR local)'
    });
    console.log('[publish] sdr.online catalog', sdrStreams.length);

    // Payload integral sanitizado por instância (todas as sources declaradas).
    try { await instancePass(); } catch (e) { console.warn('[publish] instancePass', String(e?.message || e)); }

    console.log('[publish] tick done in', Date.now()-started, 'ms');
  }

  /** Probe real + payload integral por instância; nunca derruba o processo. */
  async function instancePass({ withProbe = false } = {}) {
    const instances = catalog.store.list();
    if (withProbe) {
      try {
        // Validador da Fase E: probe + parecer + rate limit por fonte, publicado
        // como source.probe.v1 (mesmo contrato consumido pelo relay e pelo HUD).
        const report = await validator.validateAll();
        console.log(`[publish] validacao=${report.total} ok=${report.enabled} disabled=${report.disabled} offline=${offline}`);
      } catch (e) { console.warn('[publish] validacao falhou', String(e?.message || e)); }
    }
    for (const inst of instances) {
      if (inst.enabled === false) continue;
      try { await kernel.resolveInstance(inst, {}); }
      catch (e) { console.warn('[publish] instância', inst.instance_id, String(e?.message || e)); }
    }
  }

  try { emitBaselineHealth(); } catch (e) { console.warn('[publish] baseline legado ignorado', String(e?.message || e)); }
  await instancePass({ withProbe: true });
  await tick();
  if (once) return;
  setInterval(() => { tick().catch((e)=>console.error('[publish] tick error', e.message)); }, Math.max(10, intervalSec) * 1000);
}

main().catch((e) => { console.error(e); process.exit(1); });
