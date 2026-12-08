import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../src/registry.mjs';
import { buildTypes, InstanceStore, buildCatalog, applyInstanceConfig } from '../src/catalog.mjs';
import { buildInstanceContract, buildConfigContract, validateContract } from '../src/contracts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REGISTRY = path.resolve(here, '..', 'registry', 'sources.yaml');
const registry = loadRegistry(REGISTRY);

function tempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-catalog-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return path.join(dir, 'kernel.sqlite');
}

test('catálogo: tipo por source declarada + deferred, com estado honesto', () => {
  const types = buildTypes(registry);
  const expected = registry.sources.length + (registry.deferred || []).length;
  assert.equal(types.size, expected);
  const ids = [...types.keys()];
  assert.equal(new Set(ids).size, ids.length);
  for (const t of types.values()) {
    assert.ok(t.type_id);
    assert.ok(t.config_hash);
    assert.ok(Array.isArray(t.ui_schema) && t.ui_schema.length > 0);
    assert.ok(t.provenance && t.provenance.source === 'registry/sources.yaml');
  }
  const deferred = types.get('space-track');
  assert.equal(deferred.deferred, true);
  assert.equal(deferred.declared_sem_runtime, true);
  assert.equal(deferred.state, 'declarado_sem_runtime');
  const needsKey = types.get('checkwx');
  assert.equal(needsKey.state, 'auth_required');
  assert.ok(needsKey.secretRefs.length > 0);
  assert.equal(types.get('opensky').normalizer, 'opensky_states');
  assert.equal(types.get('awc-metar').normalizer, 'awc-metar-array');
});

test('instâncias: SQLite persiste, seed cobre 100% dos tipos e valida type_id', (t) => {
  const types = buildTypes(registry);
  const dbPath = tempDb(t);
  const store = new InstanceStore({ dbPath, types, seedDefaults: true });
  assert.equal(store.list().length, types.size);
  const first = store.list().find((i) => i.type_id === 'adsbfi');
  assert.equal(first.instance_id, 'adsbfi@default');
  assert.equal(first.enabled, true);
  // persistência real: nova conexão lê os mesmos dados
  const reopened = new InstanceStore({ dbPath, types, seedDefaults: false });
  assert.equal(reopened.get(first.instance_id).type_id, 'adsbfi');
  assert.throws(() => store.upsert({ instance_id: 'x', type_id: 'nao-existe', params: {} }), /type_id inexistente/);
});

test('instâncias: reset preserva secretRef e troca config_hash com params', (t) => {
  const types = buildTypes(registry);
  const store = new InstanceStore({ dbPath: tempDb(t), types, seedDefaults: true });
  const id = 'opensky@default';
  const baseline = store.get(id);
  const changed = store.upsert({ ...baseline, params: { ...baseline.params, radius_nm: 12 }, secretRef: 'MEU_REF' });
  assert.notEqual(changed.config_hash, baseline.config_hash);
  const reset = store.reset(id);
  assert.deepEqual(reset.params, types.get('opensky').defaults);
  assert.equal(reset.secretRef, 'MEU_REF');
});

test('instâncias: nenhum valor secreto em claro no registro/payload', (t) => {
  const types = buildTypes(registry);
  const store = new InstanceStore({ dbPath: tempDb(t), types, seedDefaults: true });
  const planted = 'supersecret' + 'value123';
  const inst = store.upsert({
    instance_id: 'adsbfi@secret-test', type_id: 'adsbfi', label: 'teste', enabled: true,
    params: { lat: 1, lon: 2, api_key: planted }, secretRef: 'ADSBF_API_KEY', priority: 1,
  });
  const dumped = JSON.stringify(inst);
  assert.ok(!dumped.includes(planted));
  const instContract = buildInstanceContract(inst, types.get('adsbfi'));
  const cfgContract = buildConfigContract(inst, types.get('adsbfi'));
  assert.equal(validateContract(instContract).ok, true);
  assert.equal(validateContract(cfgContract).ok, true);
  assert.ok(!JSON.stringify(instContract).includes(planted));
  assert.ok(instContract.redacted_fields.length > 0);
});

test('applyInstanceConfig publica source.instance.v1 e source.config.v1', (t) => {
  const catalog = buildCatalog(registry, { dbPath: tempDb(t), seedDefaults: true });
  const events = [];
  const next = applyInstanceConfig({
    store: catalog.store, types: catalog.types, instanceId: 'adsbfi@default',
    patch: { params: { radius_nm: 30 }, enabled: false }, emit: (c) => events.push(c),
  });
  assert.equal(next.enabled, false);
  assert.equal(next.params.radius_nm, 30);
  assert.deepEqual(events.map((e) => e.type), ['source.instance.v1', 'source.config.v1']);
  for (const e of events) assert.equal(validateContract(e).ok, true);
});
