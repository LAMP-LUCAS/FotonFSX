/*
 * weather.test.mjs — M2.1: engine puro do clima externo.
 *
 * Gate A: o painel reproduz o payload cru (raw) com > 95% de fidelidade e,
 * com a fonte derrubada (`source: none`, stale, presença ausente ou quadro
 * inválido), nunca inventa METAR nem mostra dado velho como fresco.
 * UMD: `require` devolve a factory; o teste a invoca sem `window`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const localRequire = createRequire(import.meta.url);
const makeEngine = localRequire('../../js/weather/engine.js');
const makeValidators = localRequire('../../js/core/validators.js');

const V = makeValidators();
const NOW = Date.parse('2026-12-06T12:00:00.000Z');
const ISO_NOW = new Date(NOW).toISOString();

function iso(offsetMs) {
  return new Date(NOW + offsetMs).toISOString();
}

function makeWeather(overrides = {}) {
  return makeEngine().create({ validators: V, clock: () => NOW, ...overrides });
}

function example(overrides = {}) {
  return {
    source: 'aviationweather.gov',
    observed_at: iso(-10 * 60 * 1000),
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
    altim_hpa: 1015,
    ...overrides
  };
}

function field(view, key) {
  return (view.fields || []).find((item) => item.key === key);
}

test('payload canônico vira view ok com proveniência LIVE e campos exatos', () => {
  const view = makeWeather().computeView({ payload: example(), now: NOW });
  assert.equal(view.status, 'ok');
  assert.equal(view.reason, null);
  assert.equal(view.provenance, 'LIVE');
  assert.equal(view.data.provenance, 'LIVE');
  assert.equal(field(view, 'station').text, 'SBGR');
  assert.equal(field(view, 'flight_category').text, 'VFR');
  assert.match(field(view, 'metar').text, /^SBGR 051600Z/);
  assert.equal(field(view, 'wind').text, '120° / 8 kt');
  assert.equal(field(view, 'visibility').text, '6.2 SM');
  assert.equal(field(view, 'temp').text, '27 °C');
  assert.equal(field(view, 'dewpoint').text, '19 °C');
  assert.equal(field(view, 'altimeter').text, '1015 hPa');
  assert.equal(field(view, 'source').text, 'aviationweather.gov');
  assert.equal(field(view, 'observed').text, '11:50Z (há 10min)');
  assert.match(view.meta, /fonte: aviationweather\.gov/);
  assert.match(view.meta, /LIVE/);
});

test('analyze reproduz o raw com 100% e aceita o texto renderizado', () => {
  const engine = makeWeather();
  const view = engine.computeView({ payload: example(), now: NOW });
  const report = engine.analyze(example(), view);
  assert.equal(report.ok, true);
  assert.equal(report.ratio, 1);
  assert.equal(report.total, 9);
  assert.equal(report.matched, 9);
  assert.deepEqual(report.mismatches, []);
});

test('analyze reprova texto adulterado e payload inválido', () => {
  const engine = makeWeather();
  const payload = example();
  const view = engine.computeView({ payload, now: NOW });
  field(view, 'temp').text = '99 °C';
  field(view, 'wind').text = '000° / 0 kt';
  const tampered = engine.analyze(payload, view);
  assert.equal(tampered.ok, false);
  assert.ok(tampered.ratio < 0.95);
  assert.equal(tampered.mismatches.length, 2);

  const invalid = engine.analyze({ ...payload, station: 'sbgr' }, view);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.ratio, 0);
});

test('quadro fora do contrato não vira dado renderizável', () => {
  const engine = makeWeather();
  const view = engine.computeView({ payload: example({ station: 'sbgr' }), now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'OFFLINE');
  assert.equal(view.data, null);
  assert.match(view.reason, /contrato weather\.state\.v1 inválido/);
});

test('propriedade extra também invalida o quadro', () => {
  const engine = makeWeather();
  const view = engine.computeView({ payload: example({ extra: 1 }), now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.data, null);
  assert.match(view.reason, /não permitida/);
});

test('source none é OFFLINE e degrada mesmo com valores presentes', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    payload: example({ source: 'none', degraded: true, stale: true, reason: 'nenhuma fonte respondeu' }),
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'OFFLINE');
  assert.equal(view.data.provenance, 'OFFLINE');
  assert.match(view.reason, /source=none/);
  assert.match(view.reason, /nenhuma fonte respondeu/);
});

test('stale explícito degrada e preserva a razão publicada', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    payload: example({ stale: true, reason: 'aviationweather.gov timeout 5s; open-meteo ok' }),
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'LIVE');
  assert.match(view.reason, /timeout 5s/);
  assert.equal(view.data.stale, true);
});

test('observação mais velha que 90 min é marcada stale', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    payload: example({ observed_at: iso(-3 * 60 * 60 * 1000) }),
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /stale/);
  assert.equal(view.data.stale, true);
  assert.notEqual(field(view, 'temp').text, '');
});

test('timestamp no futuro além da tolerância degrada', () => {
  const engine = makeWeather();
  const view = engine.computeView({ payload: example({ observed_at: iso(30 * 60 * 1000) }), now: NOW });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /futuro/);
});

test('fallback open-meteo sem estação/METAR continua ok e mostra travessões', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    payload: example({
      source: 'open-meteo',
      station: null,
      metar: null,
      flight_category: null,
      wind_dir_deg: null,
      wind_kt: null,
      visibility_sm: null
    }),
    now: NOW
  });
  assert.equal(view.status, 'ok');
  assert.equal(view.provenance, 'LIVE');
  assert.equal(field(view, 'station').text, '—');
  assert.equal(field(view, 'metar').text, '—');
  assert.equal(field(view, 'wind').text, '—');
  assert.equal(field(view, 'visibility').text, '—');
});

test('METAR primário sem estação ou texto degrada nomeando o campo', () => {
  const engine = makeWeather();
  const view = engine.computeView({ payload: example({ station: null, metar: null }), now: NOW });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /sem identificação de estação/);
  assert.match(view.reason, /sem texto bruto/);
});

test('formatação de vento cobre calmo, só direção e só velocidade', () => {
  const engine = makeWeather();
  const calm = engine.computeView({ payload: example({ wind_dir_deg: null, wind_kt: 0 }), now: NOW });
  const dirOnly = engine.computeView({ payload: example({ wind_dir_deg: 90, wind_kt: null }), now: NOW });
  const speedOnly = engine.computeView({ payload: example({ wind_dir_deg: null, wind_kt: 12 }), now: NOW });
  assert.equal(field(calm, 'wind').text, 'calmo');
  assert.equal(field(dirOnly, 'wind').text, '090°');
  assert.equal(field(speedOnly, 'wind').text, '12 kt');
});

test('presença absent não renderiza nenhum valor', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    presence: { status: 'absent', reason: 'relay desconectado — última weather.state.v1 há 2min', entry: null },
    now: NOW
  });
  assert.equal(view.status, 'absent');
  assert.equal(view.provenance, 'OFFLINE');
  assert.equal(view.data, null);
  assert.match(view.reason, /relay desconectado/);
});

test('presença degradada propaga a razão do feed mesmo com payload válido', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    presence: {
      status: 'degraded',
      reason: 'sem atualização de weather.state.v1 há 4min',
      entry: { payload: example() }
    },
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'LIVE');
  assert.match(view.reason, /sem atualização/);
});

test('presença ok usa o payload da entrada do feed', () => {
  const engine = makeWeather();
  const view = engine.computeView({
    presence: { status: 'ok', entry: { payload: example(), source: 'weather-svc' } },
    now: NOW
  });
  assert.equal(view.status, 'ok');
  assert.equal(view.data.station, 'SBGR');
});

test('sem payload com presença ok fica aguardando sem inventar data', () => {
  const engine = makeWeather();
  const view = engine.computeView({ presence: { status: 'ok', entry: null }, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.data, null);
  assert.equal(view.provenance, 'OFFLINE');
  assert.match(view.reason, /aguardando/);
});

test('sem validadores o engine recusa o quadro', () => {
  const engine = makeEngine().create({ clock: () => NOW });
  const view = engine.computeView({ payload: example(), now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.data, null);
  assert.match(view.reason, /validadores/);
});

test('payload legado da Lane A é tolerado com degradação explícita', () => {
  const engine = makeWeather();
  const legacy = {
    source: 'open-meteo',
    stations: [{
      icao: 'SBGR',
      raw: 'SBGR 061200Z 09008KT 9999 SCT030 26/18 Q1015',
      observed_at: ISO_NOW,
      temp_c: 26,
      qnh: 1015
    }]
  };
  const view = engine.computeView({ payload: legacy, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'LIVE');
  assert.equal(view.data.legacy, true);
  assert.equal(view.data.station, 'SBGR');
  assert.equal(field(view, 'temp').text, '26 °C');
  assert.match(view.reason, /payload legado/);
});

test('payload sem nada reconhecível continua inválido e sem data', () => {
  const engine = makeWeather();
  const view = engine.computeView({ payload: { source: 'open-meteo', stations: [{}] }, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.data, null);
  assert.match(view.reason, /inválido/);
});

test('computeView é determinístico para o mesmo payload e relógio', () => {
  const engine = makeWeather();
  const a = engine.computeView({ payload: example(), now: NOW });
  const b = engine.computeView({ payload: example(), now: NOW });
  assert.deepEqual(a, b);
});

test('alias weather.state.v1 valida como weather.state', () => {
  assert.equal(V.validateTopic('weather.state.v1', example()).ok, true);
  assert.equal(V.validateTopic('weather.state.v1', example()).topic, 'weather.state');
});
