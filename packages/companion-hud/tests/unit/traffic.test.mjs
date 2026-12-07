/*
 * traffic.test.mjs — M2.1: engine puro do tráfego externo.
 *
 * Gate A: cada aeronave renderizada reproduz o item cru (raw) com > 95% de
 * fidelidade; com a fonte derrubada (`source: none`, stale, presença ausente
 * ou quadro inválido) não há lista nem marcadores inventados.
 * UMD: `require` devolve a factory; o teste a invoca sem `window`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const localRequire = createRequire(import.meta.url);
const makeEngine = localRequire('../../js/traffic/engine.js');
const makeValidators = localRequire('../../js/core/validators.js');

const V = makeValidators();
const NOW = Date.parse('2026-12-06T12:00:00.000Z');
const OWNSHIP = { available: true, status: 'ok', lat: -23.4356, lon: -46.4731 };

function iso(offsetMs) {
  return new Date(NOW + offsetMs).toISOString();
}

function makeTraffic(overrides = {}) {
  return makeEngine().create({ validators: V, clock: () => NOW, ...overrides });
}

function aircraft(overrides = {}) {
  return {
    icao24: 'e495a1',
    callsign: 'GLO1234',
    lat: -23.4356,
    lon: -46.4731,
    alt_ft: 12500,
    ground_speed_kt: 285,
    heading_deg: 342.5,
    on_ground: false,
    age_s: 4,
    ...overrides
  };
}

function example(overrides = {}) {
  return {
    source: 'opensky',
    observed_at: iso(-5 * 1000),
    degraded: false,
    reason: null,
    stale: false,
    bbox: { lat_min: -24, lat_max: -23, lon_min: -47, lon_max: -46 },
    range_nm: 40,
    count: 3,
    aircraft: [
      aircraft(),
      aircraft({ icao24: 'a1b2c3', callsign: 'AZU4321', lat: -23.4570, lon: -46.4731, alt_ft: 0, ground_speed_kt: 12, heading_deg: 90, on_ground: true, age_s: 9 }),
      aircraft({ icao24: '0d0e0f', callsign: null, lat: -23.4400, lon: -46.4600, alt_ft: 3800, ground_speed_kt: 145, heading_deg: 18, on_ground: false, age_s: 2 })
    ],
    ...overrides
  };
}

function field(view, key) {
  return (view.fields || []).find((item) => item.key === key);
}

function acField(view, icao24, name) {
  return field(view, 'ac.' + icao24 + '.' + name);
}

test('payload canônico vira view ok, LIVE e ordenada por distância', () => {
  const view = makeTraffic().computeView({ payload: example(), position: OWNSHIP, now: NOW });
  assert.equal(view.status, 'ok');
  assert.equal(view.reason, null);
  assert.equal(view.provenance, 'LIVE');
  assert.equal(view.data.provenance, 'LIVE');
  assert.equal(view.data.count, 3);
  assert.equal(view.data.contractCount, 3);
  assert.equal(view.data.positionOk, true);
  assert.deepEqual(view.data.aircraft.map((a) => a.icao24), ['e495a1', '0d0e0f', 'a1b2c3']);
  assert.ok(view.data.aircraft[0].distanceNm <= view.data.aircraft[1].distanceNm);
  assert.equal(acField(view, 'e495a1', 'callsign').text, 'GLO1234');
  assert.equal(acField(view, 'e495a1', 'alt').text, '12500 ft');
  assert.equal(acField(view, 'e495a1', 'gs').text, '285 kt');
  assert.equal(acField(view, 'e495a1', 'hdg').text, '343°');
  assert.equal(acField(view, 'e495a1', 'ground').text, 'AR');
  assert.equal(acField(view, 'a1b2c3', 'ground').text, 'SOLO');
  assert.match(acField(view, 'e495a1', 'distance').text, /NM$/);
  assert.equal(field(view, 'source').text, 'opensky');
  assert.equal(field(view, 'range').text, '40 NM');
  assert.equal(field(view, 'count').text, '3 aeronaves');
});

test('analyze reproduz o raw com 100% (incluindo distância)', () => {
  const engine = makeTraffic();
  const payload = example();
  const view = engine.computeView({ payload, position: OWNSHIP, now: NOW });
  const report = engine.analyze(payload, view, { position: OWNSHIP });
  assert.equal(report.ok, true);
  assert.equal(report.ratio, 1);
  assert.equal(report.total, 21);
  assert.deepEqual(report.mismatches, []);
});

test('analyze reprova valores adulterados e payload inválido', () => {
  const engine = makeTraffic();
  const payload = example();
  const view = engine.computeView({ payload, position: OWNSHIP, now: NOW });
  acField(view, 'e495a1', 'alt').text = '1 ft';
  acField(view, 'a1b2c3', 'hdg').text = '999°';
  const tampered = engine.analyze(payload, view, { position: OWNSHIP });
  assert.equal(tampered.ok, false);
  assert.ok(tampered.ratio < 0.95);

  const invalid = engine.analyze({ ...payload, aircraft: [{ ...payload.aircraft[0], icao24: 'E495A1' }] }, view);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'payload inválido');
});

test('sem posição própria degrada, mantém a lista e zera distâncias', () => {
  const view = makeTraffic().computeView({
    payload: example(),
    position: { available: false, status: 'absent' },
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /posição própria ausente/);
  assert.equal(view.data.count, 3);
  assert.equal(view.data.positionOk, false);
  assert.equal(view.data.aircraft[0].distanceNm, null);
  assert.equal(acField(view, 'e495a1', 'distance').text, '—');
});

test('posição atrasada nomeia o estado degraded', () => {
  const view = makeTraffic().computeView({
    payload: example(),
    position: { available: true, status: 'degraded', lat: OWNSHIP.lat, lon: OWNSHIP.lon },
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /posição própria atrasada/);
});

test('filtro por raio mantém só aeronaves dentro do range', () => {
  const payload = example({
    range_nm: 1,
    count: 2,
    aircraft: [
      aircraft({ icao24: 'aaaaaa', callsign: 'NEAR', lat: OWNSHIP.lat, lon: OWNSHIP.lon }),
      aircraft({ icao24: 'bbbbbb', callsign: 'FAR', lat: OWNSHIP.lat + 0.5, lon: OWNSHIP.lon })
    ]
  });
  const view = makeTraffic().computeView({ payload, position: OWNSHIP, now: NOW });
  assert.equal(view.status, 'ok');
  assert.equal(view.data.count, 1);
  assert.equal(view.data.outside, 1);
  assert.equal(view.data.aircraft[0].callsign, 'NEAR');
  assert.match(view.meta, /fora do raio/);
});

test('count declarado diferente da lista degrada', () => {
  const view = makeTraffic().computeView({
    payload: example({ count: 5 }),
    position: OWNSHIP,
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /count declarado 5/);
  assert.equal(view.data.count, 3);
});

test('source none é OFFLINE e nunca aparece como feed ok', () => {
  const view = makeTraffic().computeView({
    payload: example({ source: 'none', degraded: true, stale: true, reason: 'opensky e dump1090 indisponíveis', count: 0, aircraft: [] }),
    position: OWNSHIP,
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'OFFLINE');
  assert.match(view.reason, /source=none/);
  assert.match(view.reason, /indisponíveis/);
  assert.equal(view.data.count, 0);
});

test('stale explícito degrada e preserva a razão do produtor', () => {
  const view = makeTraffic().computeView({
    payload: example({ stale: true, reason: 'opensky timeout; dump1090 ok (último conjunto)' }),
    position: OWNSHIP,
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'LIVE');
  assert.match(view.reason, /dump1090/);
  assert.equal(view.data.stale, true);
});

test('quadro fora do contrato não gera lista nem marcadores', () => {
  const engine = makeTraffic();
  const payload = example({ aircraft: [{ ...aircraft(), icao24: 'E495A1' }], count: 1 });
  const view = engine.computeView({ payload, position: OWNSHIP, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'OFFLINE');
  assert.equal(view.data, null);
  assert.match(view.reason, /contrato traffic\.state\.v1 inválido/);
});

test('presença absent devolve SEM FEED sem lista', () => {
  const view = makeTraffic().computeView({
    presence: { status: 'absent', reason: 'relay desconectado — última traffic.state.v1 há 2min', entry: null },
    now: NOW
  });
  assert.equal(view.status, 'absent');
  assert.equal(view.provenance, 'OFFLINE');
  assert.equal(view.data, null);
  assert.match(view.reason, /relay desconectado/);
});

test('presença degradada propaga a razão do feed', () => {
  const view = makeTraffic().computeView({
    presence: {
      status: 'degraded',
      reason: 'sem atualização de traffic.state.v1 há 45s',
      entry: { payload: example() }
    },
    position: OWNSHIP,
    now: NOW
  });
  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /sem atualização/);
});

test('sem payload com presença ok fica aguardando', () => {
  const view = makeTraffic().computeView({ presence: { status: 'ok', entry: null }, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.data, null);
  assert.equal(view.provenance, 'OFFLINE');
  assert.match(view.reason, /aguardando/);
});

test('sem validadores o engine recusa o quadro', () => {
  const engine = makeEngine().create({ clock: () => NOW });
  const view = engine.computeView({ payload: example(), position: OWNSHIP, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.data, null);
  assert.match(view.reason, /validadores/);
});

test('payload legado da Lane A é tolerado com degradação explícita', () => {
  const engine = makeTraffic();
  const legacy = {
    source: 'opensky',
    degraded: false,
    stale: false,
    radius_nm: 40,
    count: 2,
    aircraft: [
      { callsign: 'AZU4650', lat: -23.4200, lon: -46.4500, alt_ft: 6450, gs_kts: 220, hdg_deg: 211 },
      { callsign: 'TAM3562', lat: -23.4500, lon: -46.4900, alt_ft: 13750, gs_kts: 310, hdg_deg: 351 }
    ]
  };
  const view = engine.computeView({ payload: legacy, position: OWNSHIP, now: NOW });
  assert.equal(view.status, 'degraded');
  assert.equal(view.provenance, 'LIVE');
  assert.equal(view.data.legacy, true);
  assert.equal(view.data.count, 2);
  assert.match(view.reason, /payload legado/);
  const azu = (view.fields || []).find((f) => f.key.endsWith('.callsign') && f.text === 'AZU4650');
  assert.ok(azu, 'AZU4650 deve estar renderizado');
  const azuId = azu.key.split('.')[1];
  assert.equal(acField(view, azuId, 'alt').text, '6450 ft');
});

test('lista maior que o teto do HUD é truncada em 200', () => {
  const list = [];
  for (let i = 0; i < 250; i += 1) {
    list.push(aircraft({ icao24: (0x100000 + i).toString(16), callsign: 'T' + i }));
  }
  const payload = example({ count: 250, aircraft: list });
  const view = makeTraffic().computeView({ payload, position: OWNSHIP, now: NOW });
  assert.equal(view.data.aircraft.length, 200);
  assert.equal(view.data.contractCount, 250);
  assert.match(view.reason, /truncada em 200/);
});

test('zero aeronaves com feed ok é um dado válido, não ausência', () => {
  const view = makeTraffic().computeView({
    payload: example({ count: 0, aircraft: [] }),
    position: OWNSHIP,
    now: NOW
  });
  assert.equal(view.status, 'ok');
  assert.equal(view.provenance, 'LIVE');
  assert.equal(view.data.count, 0);
  assert.equal(field(view, 'count').text, '0 aeronaves');
});

test('campos nulos viram travessão sem inventar valor', () => {
  const payload = example({
    count: 1,
    aircraft: [aircraft({ icao24: 'cccccc', callsign: null, alt_ft: null, ground_speed_kt: null, heading_deg: null, on_ground: false })]
  });
  const view = makeTraffic().computeView({ payload, position: OWNSHIP, now: NOW });
  assert.equal(view.status, 'ok');
  assert.equal(acField(view, 'cccccc', 'callsign').text, 'CCCCCC');
  assert.equal(acField(view, 'cccccc', 'alt').text, '—');
  assert.equal(acField(view, 'cccccc', 'gs').text, '—');
  assert.equal(acField(view, 'cccccc', 'hdg').text, '—');
});

test('normalizeAircraft aceita aliases legados de campo', () => {
  const engine = makeTraffic();
  const ac = engine.normalizeAircraft({ hex: 'ABC123', call: ' TAM1 ', latitude: -23, longitude: -46, altFt: 1000, gsKts: 100, hdg: 45, onGround: true, ageS: 3 });
  assert.equal(ac.icao24, 'abc123');
  assert.equal(ac.callsign, 'TAM1');
  assert.equal(ac.altFt, 1000);
  assert.equal(ac.gsKt, 100);
  assert.equal(ac.hdg, 45);
  assert.equal(ac.onGround, true);
  assert.equal(ac.ageS, 3);
  assert.equal(engine.normalizeAircraft({ lat: -23 }), null);
});

test('computeView é determinístico para o mesmo payload e posição', () => {
  const engine = makeTraffic();
  const a = engine.computeView({ payload: example(), position: OWNSHIP, now: NOW });
  const b = engine.computeView({ payload: example(), position: OWNSHIP, now: NOW });
  assert.deepEqual(a, b);
});

test('alias traffic.state.v1 valida como traffic.state', () => {
  assert.equal(V.validateTopic('traffic.state.v1', example()).ok, true);
  assert.equal(V.validateTopic('traffic.state.v1', example()).topic, 'traffic.state');
});
