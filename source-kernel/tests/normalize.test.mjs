import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReadsbFrame, normalizeReadsbAc, normalizeAwcMetarArray, mToFt, msToKt, msToFpm } from '../src/normalize.mjs';

test('readsb: normaliza aeronave com campos básicos e trim', () => {
  const ac = { hex: 'abc123', flight: 'TAM1234 ', lat: -23.4, lon: -46.5, alt_baro: 35000, gs: 450, track: 180, baro_rate: -64, seen_pos: 1.2 };
  const n = normalizeReadsbAc(ac, {}, { sourceId: 'adsbfi' });
  assert.equal(n.icao24, 'abc123');
  assert.equal(n.callsign, 'TAM1234');
  assert.equal(n.alt_ft, 35000);
  assert.equal(n.gs_kt, 450);
  assert.equal(n.track_deg, 180);
  assert.equal(n.vs_fpm, -64);
  assert.equal(n._source, 'adsbfi');
});

test('readsb: alt_baro "ground" vira 0 e marca flag on_ground', () => {
  const ac = { hex: 'aaa', flight: 'GLO0001', alt_baro: 'ground', lat: 1, lon: 2 };
  const n = normalizeReadsbAc(ac, {}, { sourceId: 'adsbfi' });
  assert.equal(n.alt_ft, 0);
  assert.ok(n.quality_flags.includes('on_ground'));
});

test('readsb: frame normaliza lista ac e ignora item sem hex', () => {
  const frame = { now: 1000, total: 2, ac: [{ hex: 'a1', lat: 1, lon: 2 }, { flight: 'NOHEX' }] };
  const out = normalizeReadsbFrame(frame, {}, { sourceId: 'adsbfi' });
  assert.equal(out.count, 1);
  assert.equal(out.total, 2);
  assert.equal(out.items[0].icao24, 'a1');
});

test('readsb: preserva nulls (não fabrica)', () => {
  const ac = { hex: 'abc', lat: null, lon: undefined, gs: null };
  const n = normalizeReadsbAc(ac, {}, { sourceId: 'adsbfi' });
  assert.equal(n.lat, null);
  assert.equal(n.lon, null);
  assert.equal(n.gs_kt, null);
});

test('conversões de unidade', () => {
  assert.ok(Math.abs(mToFt(1000) - 3280.84) < 0.1);
  assert.ok(Math.abs(msToKt(100) - 194.3844) < 0.1);
  assert.ok(Math.abs(msToFpm(10) - 1968.5039) < 0.1);
});

test('awc metar: normaliza campos e preserva VRB/10+', () => {
  const arr = [{ icaoId: 'SBGR', obsTime: '2026-12-07T12:00:00Z', rawOb: 'METAR SBGR ...', temp: 25, dewp: 18, wdir: 'VRB', wspd: 5, visib: '10+', altim: 1013, fltCat: 'VFR', clouds: [{cover:'FEW',base:3000}] }];
  const out = normalizeAwcMetarArray(arr, { sourceId: 'awc-metar' });
  assert.equal(out.length, 1);
  assert.equal(out[0].icao, 'SBGR');
  assert.equal(out[0].wind_dir, 'VRB');
  assert.equal(out[0].vis_sm, '10+');
  assert.equal(out[0].qnh_hpa, 1013);
  assert.equal(out[0].cat, 'VFR');
});
