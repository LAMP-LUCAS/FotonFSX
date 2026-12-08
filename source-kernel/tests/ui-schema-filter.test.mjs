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

function localType(port, patch = {}) {
  const type = { ...types.get('adsbfi') };
  type.endpoint = `http://127.0.0.1:${port}/data/{lat}/{lon}/{nm}`;
  type.catalog_endpoint = type.endpoint;
  type.declared_sem_runtime = false;
  type.runtime = 'http';
  return { ...type, ...patch };
}

function fetchImplFactory() {
  return (...args) => globalThis.fetch(...args);
}

test('ui_schema expõe grupos filtro e payload com campos esperados', () => {
  const type = types.get('adsbfi');
  assert.ok(Array.isArray(type.ui_schema) && type.ui_schema.length >= 2);
  const filtro = type.ui_schema.find((g) => g && g.group === 'filtro');
  const payload = type.ui_schema.find((g) => g && g.group === 'payload');
  assert.ok(filtro, 'grupo filtro ausente');
  assert.ok(payload, 'grupo payload ausente');
  const fkeys = filtro.fields.map((f) => f.key);
  assert.ok(fkeys.includes('callsign_contains'), 'callsign_contains ausente do filtro');
  assert.ok(fkeys.includes('alt_min'), 'alt_min ausente do filtro');
  assert.ok(fkeys.includes('alt_max'), 'alt_max ausente do filtro');
  assert.ok(fkeys.includes('on_ground'), 'on_ground ausente do filtro');
  const pkeys = payload.fields.map((f) => f.key);
  assert.ok(pkeys.includes('icao24'), 'icao24 ausente do payload');
  assert.ok(pkeys.includes('callsign'), 'callsign ausente do payload');
  assert.ok(pkeys.includes('alt_ft'), 'alt_ft ausente do payload');
});

test('adapter aplica filtro callsign_contains sobre o stream (sem fabricar)', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ac: [
        { hex: 'a1', flight: 'TAM1234 ', lat: -23.4, lon: -46.5, alt_baro: 35000 },
        { hex: 'a2', flight: 'GLO0001 ', lat: -23.5, lon: -46.6, alt_baro: 10000 },
      ],
      now: 1, total: 2,
    }));
  });
  const adapter = createGenericAdapter(localType(port), { fetchImpl: fetchImplFactory() });
  const r0 = await adapter.fetchNormalize({ req: {} });
  assert.equal(r0.ok, true);
  assert.equal(r0.data.count, 2, 'sem filtro devolve todos');
  const r1 = await adapter.fetchNormalize({ req: { callsign_contains: 'TAM' } });
  assert.equal(r1.ok, true);
  assert.equal(r1.data.count, 1, 'filtro callsign_contains reduz o stream');
  assert.equal(r1.data.items[0].callsign, 'TAM1234');
  assert.equal(r1.data.filtered, true);
});

test('adapter aplica filtros alt_min e alt_max (campos ausentes null)', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ac: [
        { hex: 'a1', flight: 'TAM1234 ', lat: -23.4, lon: -46.5, alt_baro: 35000 },
        { hex: 'a2', flight: 'GLO0001 ', lat: -23.5, lon: -46.6, alt_baro: 10000 },
        { hex: 'a3', flight: 'AZU999 ', lat: -23.6, lon: -46.7 }, // sem altitude
      ],
      now: 1, total: 3,
    }));
  });
  const adapter = createGenericAdapter(localType(port), { fetchImpl: fetchImplFactory() });
  const rMin = await adapter.fetchNormalize({ req: { alt_min: 20000 } });
  assert.equal(rMin.data.count, 1, 'alt_min=20000 mantém apenas acima');
  assert.equal(rMin.data.items[0].callsign, 'TAM1234');
  const rMax = await adapter.fetchNormalize({ req: { alt_max: 20000 } });
  assert.equal(rMax.data.count, 1, 'alt_max=20000 mantém apenas abaixo');
  assert.equal(rMax.data.items[0].callsign, 'GLO0001');
  // sem altitude nunca passa um filtro de altitude ativo
  const rBoth = await adapter.fetchNormalize({ req: { alt_min: 1, alt_max: 99999 } });
  assert.equal(rBoth.data.count, 2, 'item sem altitude fica fora do filtro de altitude');
});

test('adapter projeta campos via payload_fields (CSV; ausentes null)', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ac: [{ hex: 'a1', flight: 'TAM1234 ', lat: -23.4, lon: -46.5, alt_baro: 35000, gs: 450 }],
      now: 1, total: 1,
    }));
  });
  const adapter = createGenericAdapter(localType(port), { fetchImpl: fetchImplFactory() });
  const r = await adapter.fetchNormalize({ req: { payload_fields: 'icao24,callsign,alt_ft,campo_inexistente' } });
  assert.equal(r.ok, true);
  assert.equal(r.data.count, 1);
  const item = r.data.items[0];
  assert.equal(item.icao24, 'a1');
  assert.equal(item.callsign, 'TAM1234');
  assert.equal(item.alt_ft, 35000);
  assert.equal(item.campo_inexistente, null, 'campo solicitado mas ausente fica null');
  assert.equal(item.lat, undefined, 'campo não solicitado não entra na projeção');
  assert.ok(Array.isArray(r.data.fields) && r.data.fields.includes('icao24'));
});

test('adapter sem config de filtro devolve payload cru (compatibilidade)', async (t) => {
  const { port } = await makeServer(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ac: [{ hex: 'a1', flight: 'TAM1234 ', lat: -23.4, lon: -46.5, alt_baro: 35000 }], now: 1, total: 1 }));
  });
  const adapter = createGenericAdapter(localType(port), { fetchImpl: fetchImplFactory() });
  const r = await adapter.fetchNormalize({ req: {} });
  assert.equal(r.ok, true);
  // sem filtro/payload_fields: nada projetado, todos os campos do normalizador presentes
  assert.equal(r.data.items[0].icao24, 'a1');
  assert.equal(r.data.items[0].callsign, 'TAM1234');
  assert.equal(r.data.items[0].alt_ft, 35000);
  assert.equal(r.data.filtered, undefined);
});
