import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../src/registry.mjs';
import { buildCatalog } from '../src/catalog.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REGISTRY = path.resolve(here, '..', 'registry', 'sources.yaml');
const registry = loadRegistry(REGISTRY);

function tempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-series-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return path.join(dir, 'kernel.sqlite');
}

test('appendSeries grava e consulta histórico por instance_id (SQLite)', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  const inst = 'adsbfi@default';
  const r = catalog.store.appendSeries(inst, {
    type_id: 'adsbfi', ts_utc: '2026-12-08T10:00:00Z',
    payload: { count: 3, items: [{ icao24: 'abc123', callsign: 'TAM123' }] },
    provenance: { source: 'adsbfi', latency_class: 'live', age_s: 0, quality: null },
    latency_ms: 120,
  });
  assert.equal(r.ok, true);
  assert.equal(r.instance_id, inst);
  assert.equal(r.type_id, 'adsbfi');
  const series = catalog.store.listSeries(inst);
  assert.equal(series.length, 1);
  assert.equal(series[0].ts_utc, '2026-12-08T10:00:00Z');
  assert.deepEqual(series[0].payload_sanitizado, { count: 3, items: [{ icao24: 'abc123', callsign: 'TAM123' }] });
  assert.equal(series[0].latency_ms, 120);
  assert.equal(series[0].provenance.source, 'adsbfi');
  assert.equal(series[0].provenance.latency_class, 'live');
});

test('appendSeries mantém janela configurável (últimas N por instância)', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true, maxSeries: 3 });
  const inst = 'adsbfi@default';
  for (let i = 1; i <= 5; i++) {
    catalog.store.appendSeries(inst, {
      type_id: 'adsbfi', ts_utc: `2026-12-08T10:0${i}:00Z`,
      payload: { n: i }, latency_ms: i * 10,
    });
  }
  const series = catalog.store.listSeries(inst);
  assert.equal(series.length, 3, 'deve manter apenas as 3 mais recentes');
  assert.deepEqual(series.map((s) => s.payload_sanitizado.n), [5, 4, 3], 'mais recente primeiro');
  const removed = catalog.store.pruneSeries(inst, 1);
  assert.equal(removed, 2, 'remove excedentes');
  assert.equal(catalog.store.listSeries(inst).length, 1);
  assert.deepEqual(catalog.store.listSeries(inst)[0].payload_sanitizado, { n: 5 });
});

test('appendSeries sanitiza segredo do cofre no payload armazenado', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-series-vault-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  const { KeyVault } = await import('../src/vault.mjs');
  const vault = new KeyVault({ filePath: path.join(dir, 'keys.local.json') });
  // O valor é montado em tempo de execução para não deixar literal no fonte (secret-scan).
  const segredo = 'supersecreta' + '123456';
  vault.set('MY_API_KEY', segredo);
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  catalog.store.appendSeries('adsbfi@default', {
    type_id: 'adsbfi',
    payload: { items: [{ icao24: 'abc', api_key: segredo }] },
    vault,
  });
  const series = catalog.store.listSeries('adsbfi@default');
  const dumped = JSON.stringify(series);
  assert.ok(!dumped.includes(segredo), 'segredo não pode aparecer em claro');
  assert.equal(series[0].payload_sanitizado.items[0].api_key, '***REDACTED***');
});

test('appendSeries instância inexistente lança erro', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  assert.throws(() => catalog.store.appendSeries('nao-existe@default', { payload: {} }), /instância inexistente/);
});
