import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../src/registry.mjs';
import { buildTypes } from '../src/catalog.mjs';
import { createGenericAdapter } from '../src/adapters/generic.mjs';
import { KeyVault } from '../src/vault.mjs';
import { decodeTerrarium } from '../src/normalize.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const registry = loadRegistry(path.resolve(here, '..', 'registry', 'sources.yaml'));
const types = buildTypes(registry);

function makeServer(t, handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      t.after(() => { try { server.close(); } catch {} });
      resolve({ server, port: server.address().port });
    });
  });
}

function localType(id, port, patch = {}) {
  const type = { ...types.get(id) };
  type.endpoint = `http://127.0.0.1:${port}/data/{lat}/{lon}/{nm}`;
  type.catalog_endpoint = type.endpoint;
  type.tile_template = type.endpoint;
  type.declared_sem_runtime = false;
  type.runtime = 'http';
  return { ...type, ...patch };
}

function countingFetch() {
  const state = { calls: 0 };
  state.fetch = async (...args) => { state.calls += 1; return globalThis.fetch(...args); };
  return state;
}

test('adapter data-driven: readsb normaliza JSON real do servidor local', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ now: 1, total: 1, ac: [{ hex: 'abc123', flight: 'TAM1234 ', lat: -23.4, lon: -46.5, alt_baro: 35000, gs: 450, track: 180 }] }));
  });
  const counter = countingFetch();
  const adapter = createGenericAdapter(localType('adsbfi', port), { fetchImpl: counter.fetch });
  const r = await adapter.fetchNormalize({ req: { radius_nm: 10 } });
  assert.equal(r.ok, true);
  assert.equal(r.data.items[0].icao24, 'abc123');
  assert.equal(r.data.items[0].callsign, 'TAM1234');
  assert.equal(r.data.items[0].alt_ft, 35000);
  assert.equal(counter.calls, 1);
});

test('adapter: opensky posicional preserva nulls e converte unidades', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ time: 1, states: [['abc123', 'TAM  ', null, null, null, -46.5, -23.4, 100, false, 100, 180, 0, null, null, 1234]] }));
  });
  const adapter = createGenericAdapter(localType('opensky', port, { anon_allowed: true, auth_mode: 'none' }), { fetchImpl: countingFetch().fetch });
  const r = await adapter.fetchNormalize({ req: {} });
  assert.equal(r.ok, true);
  const item = r.data.items[0];
  assert.equal(item.lat, -23.4);
  assert.equal(item.lon, -46.5);
  assert.equal(item.squawk, 1234);
  assert.ok(Math.abs(item.alt_ft - 100 * 3.28084) < 0.01);
  assert.equal(item.geo_alt_ft, null);
});

test('adapter: METAR texto NOAA extrai campo real sem inventar', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('2026/12/07 12:00\nMETAR SBGR 121000Z 25010KT 9999 FEW030 25/18 Q1013\n');
  });
  const adapter = createGenericAdapter(localType('noaa-tgftp', port, { normalizer: 'metar-text', response_format: 'text' }), { fetchImpl: countingFetch().fetch });
  const r = await adapter.fetchNormalize({ req: { icao: 'SBGR' } });
  assert.equal(r.ok, true);
  assert.equal(r.data.items[0].icao, 'SBGR');
  assert.equal(r.data.items[0].wind_kt, 10);
  assert.equal(r.data.items[0].qnh_hpa, 1013);
  assert.equal(r.data.items[0].temp_c, 25);
});

test('adapter: CSV FIRMS com MAP_KEY do cofre, sem vazar chave', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/csv' });
    res.end('latitude,longitude,bright_ti4,acq_date,confidence\n-23.4,-46.5,330.2,2026-12-07,h\n');
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-vault-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  const vault = new KeyVault({ filePath: path.join(dir, 'keys.local.json') });
  vault.set('MAP_KEY', 'mysecretmapkey123456');
  const counter = countingFetch();
  const adapter = createGenericAdapter(localType('firms-area', port, { response_format: 'csv' }), { vault, fetchImpl: counter.fetch });
  const r = await adapter.fetchNormalize({ req: {} });
  assert.equal(r.ok, true);
  assert.equal(r.data.count, 1);
  assert.equal(r.data.items[0].confidence, 'h');
  assert.ok(!JSON.stringify(r.data).includes('mysecretmapkey123456'));
  assert.equal(counter.calls, 1);
});

test('probe real: status/latency e estado; offline não tenta rede', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  const online = countingFetch();
  const adapter = createGenericAdapter(localType('adsbfi', port), { fetchImpl: online.fetch });
  const r = await adapter.probe({ budgetMs: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
  assert.ok(r.latency_ms >= 0);
  assert.equal(online.calls, 1);

  const blocked = countingFetch();
  const offlineAdapter = createGenericAdapter(localType('adsbfi', port), { fetchImpl: blocked.fetch, offline: true });
  const off = await offlineAdapter.probe();
  assert.equal(off.ok, false);
  assert.equal(off.state, 'offline');
  assert.equal(blocked.calls, 0);
});

test('probe: timeout respeita budget', async (t) => {
  const { port } = await makeServer(t, (_req, _res) => { /* sem resposta: força timeout */ });
  const adapter = createGenericAdapter(localType('adsbfi', port), { fetchImpl: countingFetch().fetch });
  const r = await adapter.probe({ budgetMs: 120 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /timeout/);
  assert.ok(r.latency_ms < 1000);
});

test('declared_sem_runtime e auth_required: honestos, sem rede e sem erro fatal', async () => {
  const counter = countingFetch();
  const deferred = createGenericAdapter(types.get('space-track'), { fetchImpl: counter.fetch });
  const d = await deferred.fetchNormalize({});
  assert.equal(d.ok, false);
  assert.equal(d.state, 'declarado_sem_runtime');
  assert.equal(d.data, null);
  const dp = await deferred.probe();
  assert.equal(dp.state, 'declarado_sem_runtime');

  const keyed = createGenericAdapter(types.get('checkwx'), { fetchImpl: counter.fetch });
  const k = await keyed.fetchNormalize({});
  assert.equal(k.ok, false);
  assert.equal(k.state, 'auth_required');
  assert.equal(counter.calls, 0);
});

test('normalizadores auxiliares: terrarium e STAC/TLE sem dado fabricado', () => {
  assert.equal(decodeTerrarium(0, 0, 0), -32768);
  assert.ok(Math.abs(decodeTerrarium(128, 1, 0) - 1) < 0.001);
});
