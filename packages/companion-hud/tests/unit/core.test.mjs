/*
 * core.test.mjs — testes do runtime FOTON (F0), sem navegador.
 * Carrega js/core.js em um contexto vm com window/document mínimos.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(resolve(here, '../../js/core.js'), 'utf8');

function makeRuntime(readyState = 'complete') {
  const errors = [];
  const logs = [];
  const sandbox = {
    console: {
      error: (...args) => errors.push(args.map(String).join(' ')),
      warn: (...args) => logs.push(args.map(String).join(' ')),
      info: () => {},
      log: () => {}
    },
    document: {
      readyState,
      addEventListener: () => {},
      querySelectorAll: () => []
    }
  };
  sandbox.window = sandbox;
  runInNewContext(coreSource, sandbox, { filename: 'core.js' });
  return { FOTON: sandbox.FOTON, errors, logs };
}

test('registro e injeção de dependências', () => {
  const { FOTON } = makeRuntime();
  const ws = { connect() {} };
  FOTON.register('ws', ws);
  assert.equal(FOTON.get('ws'), ws);
  assert.equal(FOTON.get('inexistente'), null);

  let injected = null;
  assert.equal(FOTON.use(['ws'], (dep) => { injected = dep; }), true);
  assert.equal(injected, ws);
  assert.equal(FOTON.use(['ws', 'missing'], () => {}), false);
});

test('barramento de eventos isola listeners que falham', () => {
  const { FOTON, errors } = makeRuntime();
  let seen = null;
  FOTON.on('ws:status', () => { throw new Error('boom'); });
  const off = FOTON.on('ws:status', (p) => { seen = p; });
  FOTON.emit('ws:status', { state: 'LIVE' });
  assert.deepEqual(seen, { state: 'LIVE' });
  assert.equal(errors.some((e) => e.includes('boom')), true);

  off();
  seen = null;
  FOTON.emit('ws:status', { state: 'REPLAY' });
  assert.equal(seen, null);
});

test('componente exige id, computeView e render', () => {
  const { FOTON } = makeRuntime();
  const valid = FOTON.component({ id: 'vas', computeView() {}, render() {} });
  assert.equal(valid.contract, 'view-render/v1');
  assert.throws(() => FOTON.component({ computeView() {}, render() {} }), /exige id/);
  assert.throws(() => FOTON.component({ id: 'x', render() {} }), /exige computeView/);
  assert.throws(() => FOTON.component({ id: 'x', computeView() {} }), /exige render/);
});

test('normalizeView usa o vocabulário ok | degraded | absent', () => {
  const { FOTON } = makeRuntime();
  assert.equal(FOTON.normalizeView(null).status, 'absent');
  assert.equal(FOTON.normalizeView({ status: 'estranho' }).status, 'absent');
  assert.equal(FOTON.normalizeView({ status: 'degraded', reason: 'stale' }).status, 'degraded');
});

test('bindActions liga data-action uma vez e injeta argumento', () => {
  const { FOTON, errors } = makeRuntime();
  const calls = [];
  FOTON.action('map:zoom', (arg) => calls.push(arg));

  function fakeNode(action, arg) {
    const attrs = { 'data-action': action };
    if (arg !== undefined) attrs['data-action-arg'] = arg;
    return {
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = v; },
      addEventListener(type, handler) {
        assert.equal(type, 'click');
        this.handler = handler;
      }
    };
  }

  const nodes = [fakeNode('map:zoom', '14'), fakeNode('nao-registrada')];
  const root = { querySelectorAll: () => nodes };
  assert.equal(FOTON.bindActions(root), 2);
  assert.equal(FOTON.bindActions(root), 0, 'bindActions é idempotente');

  nodes[0].handler({});
  nodes[1].handler({});
  assert.deepEqual(calls, ['14']);
  assert.equal(errors.some((e) => e.includes('nao-registrada')), true);
});

test('ready executa imediatamente quando o DOM já está pronto', () => {
  const { FOTON } = makeRuntime('complete');
  let called = false;
  FOTON.ready(() => { called = true; });
  assert.equal(called, true);
});

/* =====================================================================
 * M0.1-M0.4 — fundação o0
 *
 * Os módulos js/core/**, js/render/space3d.js e js/kneeboard/loader.js são
 * UMD: `require` devolve a factory e o teste a invoca sem `window`. Assim o
 * `node --test --experimental-test-coverage` conta linhas/ramos de verdade
 * (o carregamento via vm de js/core.js não entra na conta).
 * =================================================================== */
const localRequire = createRequire(import.meta.url);
const makeValidators = localRequire('../../js/core/validators.js');
const makeStore = localRequire('../../js/core/store.js');
const makeTransport = localRequire('../../js/core/transport.js');
const makeLoop = localRequire('../../js/core/loop.js');
const makeSpace3d = localRequire('../../js/render/space3d.js');
const makeLoader = localRequire('../../js/kneeboard/loader.js');

const ISO = '2026-12-04T18:15:30.480Z';
const SIM_STATE = {
  lat: -16.63201,
  lon: -49.22067,
  alt_ft: 2450.5,
  ias_kts: 105.2,
  hdg_deg: 142.0,
  ts_utc: ISO
};
const VAS_METRICS = {
  fsx_vas_bytes: 2415919104,
  services_ram_bytes: 148897792,
  ts_utc: ISO,
  alert_level: 'normal'
};
const ENVELOPE = {
  version: '1.0',
  topic: 'sim.state',
  source: 'sim-bridge',
  seq: 42,
  ts_utc: ISO,
  payload: SIM_STATE
};
const TRAFFIC_STATE = {
  source: 'opensky',
  observed_at: ISO,
  degraded: false,
  reason: null,
  stale: false,
  bbox: { lat_min: -24, lat_max: -23, lon_min: -47, lon_max: -46 },
  range_nm: 40,
  count: 1,
  aircraft: [{
    icao24: 'e495a1',
    callsign: 'GLO1234',
    lat: -23.4356,
    lon: -46.4731,
    alt_ft: 12500,
    ground_speed_kt: 285,
    heading_deg: 342.5,
    on_ground: false,
    age_s: 4
  }]
};
const WEATHER_STATE = {
  source: 'aviationweather.gov',
  observed_at: ISO,
  degraded: false,
  reason: null,
  stale: false,
  station: 'SBGR',
  metar: 'SBGR 051600Z 12008KT 9999 SCT030 27/19 Q1015',
  flight_category: 'VFR',
  wind_dir_deg: 120,
  wind_kt: 8,
  visibility_sm: 6.21,
  temp_c: 27,
  dewpoint_c: 19,
  altim_hpa: 1015
};
const SDR_MONITOR = {
  source: 'catalog',
  observed_at: ISO,
  degraded: false,
  reason: null,
  stale: false,
  count: 1,
  streams: [{
    id: 'liveatc.sbgr.tower',
    provider: 'liveatc',
    label: 'SBGR Tower (LiveATC)',
    url: 'https://www.liveatc.net/hlisten.php?mount=sbgr_tower',
    format: 'mp3',
    frequency_khz: 118100,
    airport: 'SBGR',
    verified: false,
    notes: null
  }]
};
const ORTHO_BASEMAP = {
  source: 'esri-world-imagery',
  observed_at: ISO,
  degraded: false,
  reason: null,
  stale: false,
  provider: 'esri-world-imagery',
  name: 'ESRI World Imagery',
  url_template: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  scheme: 'xyz',
  tile_size: 256,
  min_zoom: 0,
  max_zoom: 19,
  attribution: 'Tiles (c) Esri',
  requires_api_key: false
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeBus() {
  const map = new Map();
  return {
    on(event, cb) {
      const list = map.get(event) || [];
      list.push(cb);
      map.set(event, list);
      return () => {
        const current = map.get(event) || [];
        const index = current.indexOf(cb);
        if (index >= 0) current.splice(index, 1);
      };
    },
    emit(event, payload) {
      (map.get(event) || []).slice().forEach((fn) => fn(payload));
    },
    count(event) { return (map.get(event) || []).length; }
  };
}

/* ---- validators.js ---------------------------------------------------- */

test('validators aceitam os exemplos canônicos dos 7 contratos', () => {
  const V = makeValidators();
  assert.equal(V.validateEnvelope(ENVELOPE).ok, true);
  assert.equal(V.validateTopic('sim.state.v1', SIM_STATE).ok, true);
  assert.equal(V.validateTopic('vas.metrics', VAS_METRICS).ok, true);
  assert.equal(V.validateTopic('traffic.state', TRAFFIC_STATE).ok, true);
  assert.equal(V.validateTopic('weather.state', WEATHER_STATE).ok, true);
  assert.equal(V.validateTopic('sdr.monitor', SDR_MONITOR).ok, true);
  assert.equal(V.validateTopic('ortho.basemap', ORTHO_BASEMAP).ok, true);
  assert.equal(V.validateRadioAdapter({
    kind: 'command', adapter_type: 'chatter', mode: 'sim-comms', action: 'tune',
    freq_mhz: 118.7, gain_db: -20, ts_utc: ISO
  }).ok, true);
  assert.equal(V.validateRadioAdapter({
    kind: 'response', adapter_type: 'chatter', mode: 'sim-comms', ok: true,
    status: 'idle', health: 'healthy', ts_utc: ISO
  }).ok, true);
});

test('validators rejeitam envelope fora do contrato', () => {
  const V = makeValidators();
  const extra = clone(ENVELOPE);
  extra.extra = true;
  assert.equal(V.validateEnvelope(extra).ok, false);

  const badSource = clone(ENVELOPE);
  badSource.source = 'desconhecida';
  assert.equal(V.validateEnvelope(badSource).ok, false);

  const badTopic = clone(ENVELOPE);
  badTopic.topic = 'outro.topico';
  assert.equal(V.validateEnvelope(badTopic).ok, false);

  const badSeq = clone(ENVELOPE);
  badSeq.seq = -1;
  assert.equal(V.validateEnvelope(badSeq).ok, false);

  const emptyPayload = clone(ENVELOPE);
  emptyPayload.payload = {};
  assert.equal(V.validateEnvelope(emptyPayload).ok, false);

  const missing = clone(ENVELOPE);
  delete missing.payload;
  assert.equal(V.validateEnvelope(missing).ok, false);
});

test('validators rejeitam envelope com tópico system.health (sem contrato de payload)', () => {
  const V = makeValidators();
  const health = clone(ENVELOPE);
  health.topic = 'system.health';
  health.payload = { ok: true };

  assert.equal(V.canonicalTopic('system.health'), null);
  assert.equal(V.validateEnvelope(health).ok, false, 'envelope não pode aceitar tópico sem esquema espelhado');
  assert.equal(V.validateEnvelopeAndPayload(health).ok, false);
  assert.equal(V.topics.includes('system.health'), false);
});

test('validators rejeitam payload inválido tópico a tópico', () => {
  const V = makeValidators();

  const extra = clone(SIM_STATE);
  extra.source = 'synthetic';
  assert.equal(V.validateTopic('sim.state', extra).ok, false);

  const range = clone(SIM_STATE);
  range.lat = 120;
  assert.equal(V.validateTopic('sim.state', range).ok, false);

  const hdg = clone(SIM_STATE);
  hdg.hdg_deg = 360;
  assert.equal(V.validateTopic('sim.state', hdg).ok, false);

  const date = clone(SIM_STATE);
  date.ts_utc = 'ontem';
  assert.equal(V.validateTopic('sim.state', date).ok, false);

  const alert = clone(VAS_METRICS);
  alert.alert_level = 'ok';
  assert.equal(V.validateTopic('vas.metrics', alert).ok, false);

  const negative = clone(VAS_METRICS);
  negative.fsx_vas_bytes = -1;
  assert.equal(V.validateTopic('vas.metrics', negative).ok, false);

  const traffic = clone(TRAFFIC_STATE);
  traffic.aircraft[0].icao24 = 'XYZ';
  assert.equal(V.validateTopic('traffic.state', traffic).ok, false);

  const weather = clone(WEATHER_STATE);
  weather.station = 'sbgr';
  assert.equal(V.validateTopic('weather.state', weather).ok, false);

  const weatherEnum = clone(WEATHER_STATE);
  weatherEnum.flight_category = 'OTIMO';
  assert.equal(V.validateTopic('weather.state', weatherEnum).ok, false);

  const sdr = clone(SDR_MONITOR);
  sdr.streams[0].provider = 'outro';
  assert.equal(V.validateTopic('sdr.monitor', sdr).ok, false);

  const sdrUrl = clone(SDR_MONITOR);
  sdrUrl.streams[0].url = 'ftp://invalido';
  assert.equal(V.validateTopic('sdr.monitor', sdrUrl).ok, false);

  const ortho = clone(ORTHO_BASEMAP);
  ortho.url_template = 'https://x/{x}/{y}/{z}';
  assert.equal(V.validateTopic('ortho.basemap', ortho).ok, false);

  const orthoKey = clone(ORTHO_BASEMAP);
  orthoKey.requires_api_key = true;
  assert.equal(V.validateTopic('ortho.basemap', orthoKey).ok, false);
});

test('validators cobrem regras condicionais do radio.adapter', () => {
  const V = makeValidators();
  const base = {
    kind: 'command', adapter_type: 'chatter', mode: 'sim-comms', ts_utc: ISO
  };
  assert.equal(V.validateRadioAdapter({ ...base, action: 'tune' }).ok, true);
  assert.equal(V.validateRadioAdapter(base).ok, false, 'command exige action');
  assert.equal(V.validateRadioAdapter({ ...base, action: 'tune', ok: true }).ok, false);
  assert.equal(V.validateRadioAdapter({
    kind: 'response', adapter_type: 'chatter', mode: 'sim-comms', ts_utc: ISO
  }).ok, false, 'response exige ok/status/health');
  assert.equal(V.validateRadioAdapter({
    kind: 'response', adapter_type: 'chatter', mode: 'sim-comms', ts_utc: ISO,
    ok: true, status: 'idle', health: 'healthy', action: 'tune'
  }).ok, false, 'response não permite action');
  assert.equal(V.validateRadioAdapter({
    ...base, action: 'tune', freq_mhz: 200
  }).ok, false, 'freq fora da faixa');
});

test('validators resolvem aliases, frame e proveniência', () => {
  const V = makeValidators();
  assert.equal(V.canonicalTopic('sim.state.v1'), 'sim.state');
  assert.equal(V.canonicalTopic('radio.state'), 'radio.adapter');
  assert.equal(V.canonicalTopic('radio.degraded'), 'radio.adapter');
  assert.equal(V.canonicalTopic('desconhecido'), null);
  assert.equal(V.canonicalTopic(42), null);

  assert.equal(V.validateTopic('desconhecido', {}).ok, false);
  assert.equal(V.validateTopic('radio.state', {
    kind: 'response', adapter_type: 'chatter', mode: 'sim-comms', ok: true,
    status: 'idle', health: 'healthy', ts_utc: ISO
  }).ok, true);

  assert.equal(V.validateFrame({ topic: 'sim.state', payload: SIM_STATE }).ok, true);
  assert.equal(V.validateFrame({ topic: 'sim.state', payload: SIM_STATE, provenance: 'SIM' }).ok, true);
  assert.equal(V.validateFrame({ topic: 'sim.state', payload: SIM_STATE, provenance: 'REPLAY' }).ok, false);
  assert.equal(V.isProvenance('LIVE'), true);
  assert.equal(V.isProvenance('REPLAY'), false);
  assert.equal(V.validateFrame(null).ok, false);
  assert.equal(V.validateFrame({ topic: 'outro', payload: SIM_STATE }).ok, false);
  assert.equal(V.validateEnvelopeAndPayload(ENVELOPE).ok, true);
  assert.equal(V.validateEnvelopeAndPayload({ ...ENVELOPE, payload: {} }).ok, false);

  assert.equal(V.provenanceOf('live'), 'SIM');
  assert.equal(V.provenanceOf('sim-bridge'), 'SIM');
  assert.equal(V.provenanceOf('synthetic'), 'SIM');
  assert.equal(V.provenanceOf('radio-svc'), 'OFFLINE');
  assert.equal(V.provenanceOf('qualquer', { external: true }), 'LIVE');
  assert.equal(V.isReplaySource('synthetic'), true);
  assert.equal(V.isReplaySource('live'), false);
  assert.equal(V.validateOrthoBasemap(ORTHO_BASEMAP).ok, true);
  assert.ok(V.schemas.envelope && V.schemas.trafficState);
});

/* ---- store.js --------------------------------------------------- */

test('store valida antes de guardar e mantém histórico limitado', () => {
  const V = makeValidators();
  const bus = makeBus();
  const store = makeStore(null, { validators: V, foton: bus, historyLimit: 2, trafficLimit: 2 });

  const accepted = store.ingest({
    topic: 'sim.state', payload: SIM_STATE, source: 'sim-bridge', seq: 1,
    ts_utc: ISO, provenance: 'SIM'
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.topic, 'sim.state');
  assert.equal(store.getPayload('sim.state.v1').lat, SIM_STATE.lat);
  assert.equal(store.get('sim.state').provenance, 'SIM');
  assert.equal(store.get('inexistente'), null);
  assert.equal(store.getPayload('inexistente'), null);

  const rejected = store.ingest({ topic: 'sim.state', payload: { ...SIM_STATE, source: 'x' } });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.errors.length > 0);
  assert.equal(store.getStats().rejected, 1);
  assert.equal(store.getStats().byTopic['sim.state'].rejected, 1);

  store.ingest({ topic: 'sim.state', payload: SIM_STATE, source: 'sim-bridge', seq: 2, ts_utc: ISO });
  store.ingest({ topic: 'sim.state', payload: SIM_STATE, source: 'sim-bridge', seq: 3, ts_utc: ISO });
  assert.equal(store.getHistory('sim.state').length, 2);
  assert.equal(store.isDirty('sim.state'), true);
  assert.deepEqual(store.consumeDirty(), ['sim.state']);
  assert.equal(store.isDirty('sim.state'), false);
  assert.deepEqual(store.consumeDirty(), []);

  const state = store.getState();
  assert.equal(state.topics['sim.state'].topic, 'sim.state');
  assert.equal(state.stats.accepted, 3);
});

test('store descarta quadro com proveniência fora de SIM|LIVE|OFFLINE', () => {
  const V = makeValidators();
  const bus = makeBus();
  const store = makeStore(null, { validators: V, foton: bus });

  const rejected = store.ingest({
    topic: 'sim.state', payload: SIM_STATE, source: 'sim-bridge', provenance: 'REPLAY'
  });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.errors.some((error) => error.includes('provenance')));
  assert.equal(store.get('sim.state'), null, 'quadro inválido não chega ao estado');
  assert.equal(store.getStats().rejected, 1);
  assert.equal(store.getHistory('sim.state').length, 0);

  const accepted = store.ingest({ topic: 'sim.state', payload: SIM_STATE, source: 'sim-bridge' });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.entry.provenance, 'SIM', 'proveniência ausente é derivada pelo validador');
  assert.equal(store.get('sim.state').provenance, 'SIM');
});

test('store trunca tráfego e aceita envelopes completos', () => {
  const V = makeValidators();
  const bus = makeBus();
  const store = makeStore(null, { validators: V, foton: bus, trafficLimit: 2 });
  const payload = clone(TRAFFIC_STATE);
  payload.aircraft = [payload.aircraft[0], clone(payload.aircraft[0]), clone(payload.aircraft[0])];
  payload.aircraft[1].icao24 = 'a1b2c3';
  payload.aircraft[2].icao24 = '0d0e0f';
  payload.count = 3;

  const result = store.ingest({ topic: 'traffic.state', payload, source: 'traffic-svc' });
  assert.equal(result.ok, true);
  assert.equal(result.entry.truncated, true);
  assert.equal(store.getPayload('traffic.state').aircraft.length, 2);
  assert.equal(store.getPayload('traffic.state').count, 2);

  const env = store.ingestEnvelope(ENVELOPE);
  assert.equal(env.ok, true);
  assert.equal(store.get('sim.state').source, 'sim-bridge');

  const bad = store.ingestEnvelope({ ...ENVELOPE, payload: { ...SIM_STATE, source: 'x' } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length > 0);
});

test('store assina transport:frame e pode parar/limpar', () => {
  const V = makeValidators();
  const bus = makeBus();
  const store = makeStore(null, { validators: V, foton: bus });
  assert.equal(bus.count('transport:frame'), 1);

  bus.emit('transport:frame', { topic: 'sim.state', payload: SIM_STATE, source: 'sim-bridge', provenance: 'SIM' });
  assert.equal(store.getStats().accepted, 1);

  store.clear();
  assert.equal(store.getStats().accepted, 0);
  assert.equal(store.get('sim.state'), null);

  store.stop();
  assert.equal(bus.count('transport:frame'), 0);
  bus.emit('transport:frame', { topic: 'sim.state', payload: SIM_STATE });
  assert.equal(store.getStats().accepted, 0);
});

test('store sem validadores rejeita tudo e informa o motivo', () => {
  const bus = makeBus();
  const store = makeStore(null, { foton: bus, validators: null });
  assert.equal(store.hasValidators, false);
  const result = store.ingest({ topic: 'sim.state', payload: SIM_STATE });
  assert.equal(result.ok, false);
  assert.ok(result.errors[0].includes('validadores'));
  assert.ok(store.getStats().lastReject.errors.length > 0);
});

/* ---- transport.js ------------------------------------------------- */

function makeClock(start) {
  let t = typeof start === 'number' ? start : 1000;
  return {
    now: () => t,
    advance: (delta) => { t += delta; },
    set: (value) => { t = value; }
  };
}

function makeTimers() {
  const timeouts = [];
  const intervals = [];
  let nextId = 0;
  return {
    setTimeout(fn, ms) {
      const handle = { id: ++nextId, fn, ms, cleared: false };
      timeouts.push(handle);
      return handle;
    },
    clearTimeout(handle) { if (handle) handle.cleared = true; },
    setInterval(fn, ms) {
      const handle = { id: ++nextId, fn, ms, cleared: false };
      intervals.push(handle);
      return handle;
    },
    clearInterval(handle) { if (handle) handle.cleared = true; },
    runTimeouts() {
      timeouts.filter((h) => !h.cleared).forEach((h) => { h.cleared = true; h.fn(); });
    },
    runIntervals() {
      intervals.filter((h) => !h.cleared).forEach((h) => h.fn());
    },
    pendingTimeouts() { return timeouts.filter((h) => !h.cleared).length; },
    pendingIntervals() { return intervals.filter((h) => !h.cleared).length; }
  };
}

function makeFakeWs() {
  const statusListeners = [];
  const stateListeners = [];
  const vasListeners = [];
  let current = { state: 'DESCONECTADO', source: null, parseErrors: 0 };
  return {
    onStatus(cb) { statusListeners.push(cb); },
    onState(cb) { stateListeners.push(cb); },
    onVas(cb) { vasListeners.push(cb); },
    getStatus() { return current; },
    pushStatus(next) {
      current = next;
      statusListeners.slice().forEach((cb) => cb(next));
    },
    pushState(payload) { stateListeners.slice().forEach((cb) => cb(payload)); },
    pushVas(payload) { vasListeners.slice().forEach((cb) => cb(payload)); }
  };
}

test('transport cai para simulação local OFFLINE e volta a SIM ao reconectar', () => {
  const V = makeValidators();
  const clock = makeClock(1000);
  const timers = makeTimers();
  const ws = makeFakeWs();
  const bus = makeBus();
  const frames = [];
  const statuses = [];

  const transport = makeTransport(null, {
    ws,
    foton: bus,
    validators: V,
    clock: clock.now,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    fallbackDelayMs: 2000,
    fallbackRateMs: 500
  });
  transport.onFrame((frame) => frames.push(frame));
  transport.onStatus((status) => statuses.push(status));

  assert.equal(transport.start(), true);
  assert.equal(transport.start(), false, 'start é idempotente');
  assert.equal(transport.getState().provenance, 'OFFLINE');
  assert.equal(timers.pendingTimeouts(), 1);

  timers.runTimeouts();
  assert.equal(transport.getState().fallback, true);
  assert.ok(frames.length >= 1);
  assert.equal(frames[0].topic, 'sim.state');
  assert.equal(frames[0].provenance, 'OFFLINE');
  assert.equal(frames[0].fallback, true);
  assert.equal(timers.pendingIntervals(), 1);

  timers.runIntervals();
  assert.ok(transport.getMetrics().fallbackTicks >= 2);

  ws.pushStatus({ state: 'LIVE', source: 'live', parseErrors: 0 });
  assert.equal(transport.getState().connected, true);
  assert.equal(transport.getState().provenance, 'SIM');
  assert.equal(transport.getState().replay, false);
  assert.equal(timers.pendingIntervals(), 0);

  clock.advance(500);
  ws.pushState({ ...SIM_STATE, ts_utc: new Date(clock.now() - 150).toISOString() });
  const liveFrame = frames[frames.length - 1];
  assert.equal(liveFrame.provenance, 'SIM');
  assert.equal(liveFrame.fallback, false);
  assert.ok(liveFrame.latencyMs >= 100);
  assert.ok(transport.getMetrics().latencyP95Ms >= 100);

  ws.pushVas(VAS_METRICS);
  assert.equal(frames[frames.length - 1].topic, 'vas.metrics');
  transport.ingestExternal('weather.state', WEATHER_STATE, 'weather-svc');
  assert.equal(frames[frames.length - 1].provenance, 'LIVE');

  ws.pushStatus({ state: 'REPLAY', source: 'synthetic', parseErrors: 0 });
  assert.equal(transport.getState().replay, true);
  assert.equal(transport.getState().provenance, 'SIM');
  assert.ok(transport.getState().reason.includes('replay'));

  ws.pushStatus({ state: 'DESCONECTADO', source: null, parseErrors: 0 });
  assert.equal(transport.getState().connected, false);
  assert.equal(transport.getState().provenance, 'OFFLINE');
  assert.equal(timers.pendingTimeouts(), 1);

  ws.pushState(SIM_STATE);
  assert.equal(frames[frames.length - 1].provenance, 'OFFLINE');

  assert.ok(statuses.length > 0);
  assert.ok(bus.count('transport:status') === 0, 'barramento sem assinantes extras');
  transport.stop();
  assert.equal(transport.getState().provenance, 'OFFLINE');
  assert.equal(timers.pendingTimeouts(), 0);
});

test('transport sem HUD_WS gera fallback determinístico e métricas', () => {
  const V = makeValidators();
  const clock = makeClock(5000);
  const timers = makeTimers();
  const bus = makeBus();
  const frames = [];
  const busFrames = [];

  const transport = makeTransport(null, {
    ws: null,
    foton: bus,
    validators: V,
    clock: clock.now,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval
  });
  bus.on('transport:frame', (frame) => busFrames.push(frame));
  const offFrame = transport.onFrame((frame) => frames.push(frame));
  const offInvalid = transport.onFrame(null);
  assert.equal(typeof offInvalid, 'function');
  offInvalid();

  transport.start();
  assert.equal(transport.getState().connected, false);
  assert.equal(transport.getState().transport, 'DESCONECTADO');
  timers.runTimeouts();
  assert.ok(transport.getState().reason.includes('simulação local'));
  assert.equal(transport.getState().fallback, true);

  const frame = transport._tickFallback(7000);
  assert.equal(frame.topic, 'sim.state');
  assert.equal(frame.provenance, 'OFFLINE');
  assert.ok(frame.payload.hdg_deg >= 0 && frame.payload.hdg_deg < 360);
  assert.ok(Number.isFinite(frame.payload.lat));
  assert.ok(Number.isFinite(frame.payload.lon));
  assert.ok(frames.length >= 2);
  assert.ok(busFrames.length >= 2);

  offFrame();
  transport._tickFallback(7500);
  assert.equal(frames.length, 2, 'unsubscribe interrompe o listener direto');
  assert.equal(busFrames.length, 3, 'barramento continua independente');

  const metrics = transport.getMetrics();
  assert.equal(metrics.latencyP95Ms, 0);
  assert.ok(metrics.frames >= 3);
  transport.stop();
});

test('transport sem validadores ainda deriva proveniência', () => {
  const clock = makeClock(1000);
  const timers = makeTimers();
  const ws = makeFakeWs();
  const transport = makeTransport(null, {
    ws,
    validators: null,
    clock: clock.now,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval
  });
  transport.start();
  ws.pushStatus({ state: 'LIVE', source: 'sim-bridge', parseErrors: 0 });
  assert.equal(transport.getState().provenance, 'SIM');
  ws.pushStatus({ state: 'REPLAY', source: 'synthetic', parseErrors: 0 });
  assert.equal(transport.getState().provenance, 'SIM', 'fallback replica validators.provenanceOf');
  ws.pushStatus({ state: 'REPLAY', source: 'sim-mock', parseErrors: 0 });
  assert.equal(transport.getState().provenance, 'SIM');
  ws.pushStatus({ state: 'LIVE', source: 'external', parseErrors: 0 });
  assert.equal(transport.getState().provenance, 'OFFLINE', 'fallback replica provenanceOf sem opções');
  ws.pushStatus({ state: 'LIVE', source: 'radio-svc', parseErrors: 0 });
  assert.equal(transport.getState().provenance, 'OFFLINE');
  transport.stop();
});

/* ---- loop.js ----------------------------------------------------- */

class FakePerformanceObserver {
  constructor(cb) {
    this.cb = cb;
    this.observed = false;
    FakePerformanceObserver.instances.push(this);
  }
  observe() { this.observed = true; }
  disconnect() { this.disconnected = true; }
}
FakePerformanceObserver.instances = [];

function makeLoopDoc(hidden) {
  const listeners = {};
  const classes = new Set();
  return {
    hidden: !!hidden,
    readyState: 'complete',
    addEventListener(event, fn) { listeners[event] = fn; },
    trigger(event) { if (listeners[event]) listeners[event](); },
    body: {
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        has: (name) => classes.has(name)
      }
    },
    classes
  };
}

function makeRaf() {
  let callback = null;
  let cancels = 0;
  return {
    request(fn) { callback = fn; return 1; },
    cancel() { cancels++; callback = null; },
    run(ts) { const fn = callback; callback = null; if (fn) fn(ts); },
    cancels: () => cancels
  };
}

test('loop mede fps, dropa, liga perf-lite e pausa em background', () => {
  FakePerformanceObserver.instances = [];
  const doc = makeLoopDoc(false);
  const raf = makeRaf();
  const warnings = [];
  const perf = {
    getEntriesByType: (type) => (type === 'navigation' ? [{ domContentLoadedEventEnd: 123 }] : []),
    getEntriesByName: (name) => (name === 'first-contentful-paint' ? [{ startTime: 45 }] : []),
    now: () => 10
  };
  const root = {
    console: { warn: (...args) => warnings.push(args.map(String).join(' ')) },
    PerformanceObserver: FakePerformanceObserver
  };

  const loop = makeLoop(root, {
    document: doc,
    performance: perf,
    requestAnimationFrame: raf.request,
    cancelAnimationFrame: raf.cancel,
    clock: () => 0
  });
  const seen = [];
  const off = loop.register('a', (ctx) => seen.push(ctx));

  assert.equal(loop.start(), true);
  assert.equal(loop.start(), false);
  assert.equal(loop.isRunning(), true);
  assert.equal(FakePerformanceObserver.instances.length, 1);
  assert.equal(FakePerformanceObserver.instances[0].observed, true);

  raf.run(1000);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].frame, 1);
  assert.equal(seen[0].delta, 0);
  assert.equal(loop.getMetrics().ttiMs, 123);
  assert.equal(loop.getMetrics().fcpMs, 45);

  FakePerformanceObserver.instances[0].cb({
    getEntries: () => [
      { name: 'first-contentful-paint', startTime: 50 },
      { name: 'outro', startTime: 1 }
    ]
  });
  assert.equal(loop.getMetrics().fcpMs, 50);

  for (let index = 1; index <= 70; index++) raf.run(1000 + index * 16);
  assert.ok(loop.getMetrics().fps >= 55);
  assert.equal(loop.getMetrics().perfLite, false);

  let t = 1000 + 70 * 16;
  for (let index = 0; index < 70; index++) { t += 40; raf.run(t); }
  assert.equal(loop.getMetrics().perfLite, true);
  assert.equal(doc.classes.has('perf-lite'), true);
  assert.ok(loop.getMetrics().droppedPct > 0);

  for (let index = 0; index < 130; index++) { t += 10; raf.run(t); }
  assert.equal(loop.getMetrics().perfLite, false);
  assert.equal(doc.classes.has('perf-lite'), false);

  const offThrow = loop.register('b', () => { throw new Error('render boom'); });
  raf.run(t + 10);
  assert.ok(warnings.some((warning) => warning.includes('render boom')));
  offThrow();

  const offInvalid = loop.register('c', null);
  assert.equal(typeof offInvalid, 'function');
  offInvalid();
  const offSub = loop.subscribe(() => {});
  offSub();
  loop.markInteractive(77);
  assert.equal(loop.getMetrics().ttiMs, 77);

  doc.hidden = true;
  doc.trigger('visibilitychange');
  assert.equal(loop.isPaused(), true);
  assert.equal(loop._step(5000), null, 'pausado não processa quadro');

  doc.hidden = false;
  doc.trigger('visibilitychange');
  assert.equal(loop.isPaused(), false);

  off();
  loop.stop();
  assert.equal(loop.isRunning(), false);
  assert.equal(FakePerformanceObserver.instances[0].disconnected, true);
});

test('loop simula 60 s a 60 Hz com menos de 2% de quadros perdidos', () => {
  const raf = makeRaf();
  const loop = makeLoop(null, {
    requestAnimationFrame: raf.request,
    cancelAnimationFrame: raf.cancel,
    clock: () => 0
  });
  loop.start();
  let t = 0;
  for (let index = 0; index < 3600; index++) {
    t += 1000 / 60;
    raf.run(t);
  }
  const metrics = loop.getMetrics();
  assert.ok(metrics.fps >= 59 && metrics.fps <= 60.5, `fps=${metrics.fps}`);
  assert.equal(metrics.dropped, 0);
  assert.ok(metrics.droppedPct <= 2, `droppedPct=${metrics.droppedPct}`);
  assert.equal(metrics.perfLite, false);
  assert.equal(metrics.samples, 240, 'janela móvel limitada a 240 amostras');
  loop.stop();
});

test('loop funciona sem performance nem document', () => {
  const raf = makeRaf();
  const loop = makeLoop(null, {
    requestAnimationFrame: raf.request,
    cancelAnimationFrame: raf.cancel,
    clock: () => 0
  });
  assert.equal(loop.start(), true);
  raf.run(10);
  assert.equal(loop.getMetrics().ttiMs, null);
  assert.equal(loop.getMetrics().fcpMs, null);
  const step = loop._step(26);
  assert.equal(step.frame, 2);
  assert.equal(step.delta, 16);
  loop.stop();
});

/* ---- space3d.js -------------------------------------------------- */

function makeCtx() {
  const calls = [];
  const record = (name) => (...args) => calls.push({ name, args });
  return {
    calls,
    clearRect: record('clearRect'),
    fillRect: record('fillRect'),
    save: record('save'),
    restore: record('restore'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    stroke: record('stroke'),
    arc: record('arc'),
    fill: record('fill'),
    fillText: record('fillText')
  };
}

test('space3d projeta, ordena e desenha cena 2D sem WebGL', () => {
  const S = makeSpace3d();
  assert.equal(S.normalizeHeading(-90), 270);
  assert.equal(S.normalizeHeading(450), 90);
  assert.equal(S.clamp(10, 0, 5), 5);
  assert.equal(Math.round(S.toDeg(Math.PI)), 180);
  assert.ok(Math.abs(S.toRad(180) - Math.PI) < 1e-9);

  const enu = S.localEnu(-16.0, -49.0, 3000, { lat: -16.0, lon: -49.0, altFt: 0 });
  assert.equal(Math.round(enu.x), 0);
  assert.equal(Math.round(enu.y), 0);
  assert.ok(Math.abs(enu.z - 914.4) < 0.1);

  const north = S.localEnu(-15.0, -49.0, 0, { lat: -16.0, lon: -49.0, altFt: 0 });
  assert.ok(north.y > 111000 && north.y < 112000);

  const camera = S.createCamera({ headingDeg: 0, pitchDeg: 0, fovDeg: 60, near: 10, far: 50000 });
  const basis = S.cameraBasis(camera);
  assert.ok(basis.forward.y > 0.99);
  assert.ok(Math.abs(basis.right.x - 1) < 1e-9);
  assert.ok(Math.abs(basis.up.z - 1) < 1e-9);

  const viewport = { width: 800, height: 600 };
  const center = S.project({ x: 0, y: 100, z: 0 }, camera, viewport);
  assert.equal(center.visible, true);
  assert.equal(center.x, 400);
  assert.equal(center.y, 300);
  assert.ok(center.scale > 0);

  const behind = S.project({ x: 0, y: -100, z: 0 }, camera, viewport);
  assert.equal(behind.visible, false);
  assert.ok(behind.reason.includes('atrás'));

  const near = S.project({ x: 0, y: 5, z: 0 }, camera, viewport);
  assert.equal(near.visible, false);
  assert.ok(near.reason.includes('near'));

  const far = S.project({ x: 0, y: 60000, z: 0 }, camera, viewport);
  assert.equal(far.visible, false);
  assert.ok(far.reason.includes('far'));

  const invalid = S.project({ x: 0 }, camera, viewport);
  assert.equal(invalid.visible, false);

  assert.equal(S.horizonY(camera, viewport), 300);
  assert.equal(S.focalLength(camera, viewport), S.focalLength(camera, viewport));

  const geo = S.projectGeo(-16.0, -49.0, 0, { lat: -16.0, lon: -49.0, altFt: 0 }, camera, viewport);
  assert.equal(geo.visible, false, 'mesma posição da câmera fica dentro do near');

  const scene = S.createScene();
  const pointA = S.addPoint(scene, { x: 0, y: 2000, z: 0, label: 'A', size: 3 });
  S.addPoint(scene, { x: 0, y: 1000, z: 0, label: 'B' });
  S.addPoint(scene, { x: 0, y: -1000, z: 0, label: 'C' });
  S.addLine(scene, { x: 0, y: 100, z: 0 }, { x: 100, y: 500, z: 0 });
  assert.equal(pointA.label, 'A');
  assert.equal(S.addPoint(null, { x: 0, y: 0, z: 0 }), null);
  assert.equal(S.addLine(null, {}, {}), null);

  const ctx = makeCtx();
  const drawn = S.drawScene(ctx, scene, camera, viewport, {
    background: '#000', labels: true, horizon: true
  });
  assert.equal(drawn, 2);
  assert.ok(ctx.calls.some((call) => call.name === 'fillRect'));
  assert.ok(ctx.calls.some((call) => call.name === 'arc'));
  assert.ok(ctx.calls.some((call) => call.name === 'fillText'));
  assert.ok(ctx.calls.some((call) => call.name === 'stroke'));

  const ctx2 = makeCtx();
  assert.equal(S.drawScene(null, scene, camera, viewport, {}), 0);
  S.drawScene(ctx2, scene, camera, viewport, { background: null, labels: false, horizon: false });
  assert.ok(!ctx2.calls.some((call) => call.name === 'fillText'));
  assert.ok(ctx2.calls.some((call) => call.name === 'clearRect'));
});

/* ---- kneeboard/loader.js ----------------------------------------- */

function makeLoaderDoc(options) {
  const settings = options || {};
  const appended = [];
  const scripts = (settings.scripts || []).map((src) => ({
    getAttribute: (name) => (name === 'src' ? src : null)
  }));
  const doc = {
    readyState: settings.readyState || 'loading',
    appended,
    addEventListener(event, fn) { doc._boot = fn; },
    querySelectorAll(selector) { return selector === 'script[src]' ? scripts : []; },
    getElementById(id) {
      if (id !== 'kneeboard' || settings.dataPanels === undefined) return null;
      return { getAttribute: (name) => (name === 'data-panels' ? settings.dataPanels : null) };
    },
    createElement(tag) {
      return {
        tag,
        attrs: {},
        setAttribute(name, value) { this.attrs[name] = value; },
        getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
        set src(value) { this.attrs.src = value; },
        get src() { return this.attrs.src; }
      };
    },
    body: { appendChild(node) { appended.push(node); } }
  };
  return doc;
}

test('loader descobre painéis pela listagem do diretório, sem sondar ausentes', async () => {
  const doc = makeLoaderDoc({ scripts: ['js/kneeboard/panels/traffic.js?v=1'], dataPanels: 'extra' });
  const requested = [];
  const registered = [];
  const listing = [
    '<a href="weather.js">weather.js</a>',
    '<a href="extra.js?x=1">extra.js</a>',
    '<a href="custom.js">custom.js</a>',
    '<a href="../">../</a>'
  ].join('\n');
  const api = makeLoader({ HUD_PANELS: ['custom'] }, {
    document: doc,
    kb: {},
    foton: { register: (name) => registered.push(name) },
    fetch: (url) => {
      requested.push(url);
      return Promise.resolve({ ok: true, text: () => Promise.resolve(listing) });
    }
  });

  assert.equal(api.normalizeId('Weather'), 'weather');
  assert.equal(api.normalizeId('../x'), null);
  assert.equal(api.normalizeId(null), null);

  const candidates = api.candidates(['radio', 'radio', 'ID INVALIDO']);
  assert.ok(candidates.includes('traffic'));
  assert.ok(candidates.includes('custom'));
  assert.ok(candidates.includes('extra'));
  assert.equal(candidates.filter((id) => id === 'radio').length, 1);

  const summary = await api.discover(['fantasma']);
  // Uma única requisição: a listagem. Nenhum HEAD por painel ausente.
  assert.deepEqual(requested, ['js/kneeboard/panels/']);
  assert.ok(summary.existing.includes('traffic'));
  assert.deepEqual(summary.available.slice().sort(), ['custom', 'extra', 'weather']);
  assert.ok(summary.loaded.includes('weather'));
  assert.ok(summary.loaded.includes('custom'));
  assert.ok(summary.loaded.includes('extra'));
  assert.ok(summary.missing.includes('fantasma'));

  const srcs = doc.appended.map((node) => node.getAttribute('src'));
  assert.ok(srcs.includes('js/kneeboard/panels/weather.js'));
  assert.ok(srcs.includes('js/kneeboard/panels/extra.js'));
  assert.equal(srcs.includes('js/kneeboard/panels/traffic.js'), false);
  assert.equal(srcs.includes('js/kneeboard/panels/fantasma.js'), false);
  // weather (candidato conhecido) entra antes dos demais.
  assert.ok(srcs.indexOf('js/kneeboard/panels/weather.js') < srcs.indexOf('js/kneeboard/panels/custom.js'));

  const again = await api.discover();
  assert.deepEqual(again, summary);
  assert.ok(registered.includes('kneeboardLoader'));

  assert.equal(api.load('radio'), true);
  assert.equal(api.load('radio'), false);
  assert.equal(api.load('ID INVALIDO'), false);

  const radio = doc.appended.find((node) => node.getAttribute('data-kb-panel-src') === 'radio');
  radio.onerror();
  assert.ok(api.summary().failed.includes('radio'));

  assert.equal(doc._boot instanceof Function, true);
});

test('loader lê listagem com href e com nomes soltos', () => {
  const api = makeLoader(null, { document: null, kb: null, fetch: null });
  assert.deepEqual(api.parseListing('<a href="a.js?v=1">A</a><a href="../">..</a>'), ['a']);
  assert.deepEqual(api.parseListing('b.js c.js'), ['b', 'c']);
  assert.deepEqual(api.parseListing(''), []);
});

test('loader não inventa candidatos quando a listagem falha', async () => {
  const docNoFetch = makeLoaderDoc({ scripts: [] });
  const noFetch = makeLoader({}, { document: docNoFetch, kb: {}, fetch: null });
  const noFetchSummary = await noFetch.discover(['apenas']);
  assert.ok(noFetchSummary.loaded.includes('apenas'));
  assert.equal(noFetchSummary.available, null);

  const docReject = makeLoaderDoc({ scripts: [] });
  const rejected = makeLoader({}, {
    document: docReject,
    kb: {},
    fetch: () => Promise.reject(new Error('offline'))
  });
  const rejectedSummary = await rejected.discover(['falha']);
  assert.ok(rejectedSummary.loaded.includes('falha'));
  assert.equal(rejectedSummary.missing.length, 0);
  assert.ok(rejectedSummary.errors.some((error) => error.message.includes('offline')));

  const docThrow = makeLoaderDoc({ scripts: [] });
  const thrower = makeLoader({}, {
    document: docThrow,
    kb: {},
    fetch: () => { throw new Error('sem rede'); }
  });
  const throwSummary = await thrower.discover(['quebrado']);
  assert.ok(throwSummary.loaded.includes('quebrado'));
  assert.ok(throwSummary.errors.some((error) => error.message.includes('sem rede')));

  const doc404 = makeLoaderDoc({ scripts: [] });
  const notFound = makeLoader({}, {
    document: doc404,
    kb: {},
    fetch: () => Promise.resolve({ ok: false })
  });
  const notFoundSummary = await notFound.discover(['nada']);
  assert.equal(notFoundSummary.available, null);
  assert.ok(notFoundSummary.loaded.includes('nada'));
  assert.deepEqual(notFoundSummary.errors, []);

  const bare = makeLoader(null, { document: null, kb: null, fetch: null });
  assert.deepEqual(bare.existing(), []);
  assert.equal(bare.load('x'), false);
});

/* ---- ramos defensivos adicionais --------------------------------- */

test('validators cobrem arrays, tetos e nulos opcionais', () => {
  const V = makeValidators();
  assert.equal(V.validateTopic('traffic.state', { ...TRAFFIC_STATE, aircraft: {} }).ok, false);
  assert.equal(V.validateTopic('traffic.state', { ...TRAFFIC_STATE, bbox: [] }).ok, false);

  const many = clone(SDR_MONITOR);
  many.streams = new Array(201).fill(null).map((_, index) => ({
    ...SDR_MONITOR.streams[0], id: 's' + index
  }));
  assert.equal(V.validateTopic('sdr.monitor', many).ok, false);

  const nulls = clone(WEATHER_STATE);
  nulls.station = null;
  nulls.metar = null;
  nulls.flight_category = null;
  nulls.wind_dir_deg = null;
  nulls.wind_kt = null;
  nulls.visibility_sm = null;
  nulls.temp_c = null;
  nulls.dewpoint_c = null;
  nulls.altim_hpa = null;
  assert.equal(V.validateTopic('weather.state', nulls).ok, true);

  const shortLabel = clone(SDR_MONITOR);
  shortLabel.streams[0].label = '';
  assert.equal(V.validateTopic('sdr.monitor', shortLabel).ok, false);

  const longNotes = clone(SDR_MONITOR);
  longNotes.streams[0].notes = 'x'.repeat(201);
  assert.equal(V.validateTopic('sdr.monitor', longNotes).ok, false);

  const longCallsign = clone(TRAFFIC_STATE);
  longCallsign.aircraft[0].callsign = 'ABC123456';
  assert.equal(V.validateTopic('traffic.state', longCallsign).ok, false);
});

test('space3d usa defaults e desenha cena vazia', () => {
  const S = makeSpace3d();
  const camera = S.createCamera();
  assert.equal(camera.headingDeg, 0);
  assert.equal(camera.fovDeg, 60);
  assert.equal(camera.near, 10);
  assert.equal(camera.far, 50000);

  const clamped = S.createCamera({ pitchDeg: 200, fovDeg: 1, headingDeg: -30 });
  assert.equal(clamped.pitchDeg, 89);
  assert.equal(clamped.fovDeg, 10);
  assert.equal(clamped.headingDeg, 330);

  assert.ok(S.horizonY(camera) > 0);
  assert.ok(S.focalLength(camera) > 0);

  const ctx = makeCtx();
  const scene = S.createScene();
  assert.equal(S.drawScene(ctx, scene, camera, { width: 100, height: 100 }, { horizon: false }), 0);
  assert.equal(S.drawScene(ctx, null, camera, { width: 100, height: 100 }, {}), 0);

  S.addPoint(scene, { x: 0, y: 1, z: 0, label: 'perto' });
  assert.equal(S.drawScene(ctx, scene, camera, { width: 100, height: 100 }, {}), 0);
});

test('loop sobrevive a performance e barramento que falham', () => {
  const raf = makeRaf();
  const perf = {
    getEntriesByType() { throw new Error('nav'); },
    getEntriesByName() { throw new Error('fcp'); },
    now() { return 5; }
  };
  const foton = { emit() { throw new Error('bus'); }, on() { return () => {}; } };
  const root = {
    console: { warn() {} },
    PerformanceObserver: function () { this.observe = () => { throw new Error('po'); }; }
  };
  const loop = makeLoop(root, {
    performance: perf,
    requestAnimationFrame: raf.request,
    cancelAnimationFrame: raf.cancel,
    foton,
    clock: () => 0
  });
  loop.start();
  raf.run(10);
  assert.equal(loop.getMetrics().frames, 1);
  assert.equal(loop.getMetrics().ttiMs, null);
  assert.equal(loop.getMetrics().fcpMs, null);
  loop.stop();
});

test('transport cancela listeners e tolera barramento que falha', () => {
  const clock = makeClock(1000);
  const timers = makeTimers();
  const ws = makeFakeWs();
  const foton = { on() { return () => {}; }, emit() { throw new Error('bus'); } };
  const transport = makeTransport(null, {
    ws,
    foton,
    validators: null,
    clock: clock.now,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval
  });
  const offStatus = transport.onStatus(() => {});
  const offInvalid = transport.onStatus(null);
  assert.equal(typeof offInvalid, 'function');
  offInvalid();

  transport.start();
  offStatus();
  ws.pushStatus({ state: 'LIVE', source: 'sim-bridge', parseErrors: 0 });
  assert.equal(transport.getState().provenance, 'SIM');
  transport.stop();
});

test('loader inicia sozinho e reconhece painel já presente', async () => {
  const doc = makeLoaderDoc({ scripts: ['/js/kneeboard/panels/traffic.js'] });
  doc.readyState = 'complete';
  const api = makeLoader({}, { document: doc, kb: {}, fetch: null });
  assert.ok(api.summary().existing.includes('traffic'));
  assert.equal(api.load('traffic'), false);
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(api.summary().loaded.includes('traffic'));
});
