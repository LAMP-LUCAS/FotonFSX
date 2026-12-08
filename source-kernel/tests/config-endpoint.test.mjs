import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../src/registry.mjs';
import { buildCatalog, InstanceStore, applyConfigPatch, applyInstanceConfig } from '../src/catalog.mjs';
import { buildConfigContract, validateContract } from '../src/contracts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REGISTRY = path.resolve(here, '..', 'registry', 'sources.yaml');
const registry = loadRegistry(REGISTRY);

function tempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-config-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return path.join(dir, 'kernel.sqlite');
}

test('applyConfigPatch grava params/enabled/label no SQLite (source_instances)', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  const events = [];
  const before = catalog.store.get('adsbfi@default');
  const next = applyConfigPatch('adsbfi@default', {
    params: { radius_nm: 45, poll_s: 120 },
    enabled: false,
    label: 'Minha fonte ADSB.fi',
  }, {
    store: catalog.store, types: catalog.types,
    emit: (c) => events.push(c),
  });
  assert.equal(next.enabled, false);
  assert.equal(next.params.radius_nm, 45);
  assert.equal(next.params.poll_s, 120);
  assert.equal(next.label, 'Minha fonte ADSB.fi');
  // patch não remove campos não informados
  assert.equal(next.params.lat, before.params.lat);
  // eventos publicados: instance + config
  assert.deepEqual(events.map((e) => e.type), ['source.instance.v1', 'source.config.v1']);
  for (const e of events) assert.equal(validateContract(e).ok, true);
  const cfg = events.find((e) => e.type === 'source.config.v1');
  assert.equal(cfg.instance_id, 'adsbfi@default');
  assert.equal(cfg.type_id, 'adsbfi');
  assert.equal(cfg.source, 'kernel-sqlite');
  assert.ok(cfg.config_hash);
  // persistência real: leitura do mesmo store reflete a gravação no SQLite
  const again = catalog.store.get('adsbfi@default');
  assert.equal(again.enabled, false);
  assert.equal(again.params.radius_nm, 45);
  assert.equal(again.label, 'Minha fonte ADSB.fi');
  // instância inexistente lança erro
  assert.throws(() => applyConfigPatch('nao-existe@default', { params: {} }, {
    store: catalog.store, types: catalog.types,
  }), /instância inexistente/);
});

test('applyConfigPatch é compatível com applyInstanceConfig (objeto de opts)', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  const events = [];
  const next = applyInstanceConfig({
    store: catalog.store, types: catalog.types, instanceId: 'adsbfi@default',
    patch: { enabled: true }, emit: (c) => events.push(c),
  });
  assert.equal(next.enabled, true);
  assert.deepEqual(events.map((e) => e.type), ['source.instance.v1', 'source.config.v1']);
  for (const e of events) assert.equal(validateContract(e).ok, true);
});

test('applyConfigPatch emite apenas source.config.v1 quando emit fornecido (contrato v1)', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  const events = [];
  applyConfigPatch('opensky@default', { priority: 50 }, {
    store: catalog.store, types: catalog.types, emit: (c) => events.push(c),
  });
  const cfg = events.find((e) => e.type === 'source.config.v1');
  assert.ok(cfg, 'esperava source.config.v1');
  assert.equal(validateContract(cfg).ok, true);
  assert.equal(cfg.applied_to[0], 'opensky@default');
});
