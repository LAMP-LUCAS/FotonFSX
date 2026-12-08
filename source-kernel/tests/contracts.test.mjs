import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../src/registry.mjs';
import { buildCatalog } from '../src/catalog.mjs';
import { KeyVault } from '../src/vault.mjs';
import {
  CONTRACT_TYPES, buildTypeContract, buildInstanceContract, buildConfigContract,
  buildHealthV2, buildQuotaV2, buildPayloadContract, buildProbeContract,
  validateContract,
} from '../src/contracts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const registry = loadRegistry(path.resolve(here, '..', 'registry', 'sources.yaml'));
const catalog = buildCatalog(registry, { seedDefaults: false });
const type = catalog.types.get('adsbfi');
const instance = {
  instance_id: 'adsbfi@default', type_id: 'adsbfi', label: 'ADSB.fi', enabled: true,
  params: { lat: -23.4, lon: -46.5, radius_nm: 60 }, secretRef: null, priority: 10, config_hash: type.config_hash,
};

test('contratos: 7 tópicos comuns validam e carregam campos obrigatórios', () => {
  const contracts = [
    buildTypeContract(type),
    buildInstanceContract(instance, type),
    buildConfigContract(instance, type),
    buildHealthV2({ sourceId: 'adsbfi', state: 'ok', instance, type, latencyMs: 12 }),
    buildQuotaV2({ sourceId: 'adsbfi', kind: 'warn', instance, type, remaining: 8, limit: 10, ratio: 0.8 }),
    buildPayloadContract({ instance, type, state: 'ok', data: { count: 1, items: [{ icao24: 'abc' }] } }),
    buildProbeContract({ instance, type, result: { ok: true, status: 200, latency_ms: 12 } }),
  ];
  assert.equal(contracts.length, 7);
  for (const c of contracts) {
    assert.equal(validateContract(c).ok, true, JSON.stringify(validateContract(c).errors));
    assert.ok(CONTRACT_TYPES.has(c.type));
    assert.ok(c.ts_utc);
  }
  for (const c of contracts.filter((c) => c.type !== 'source.type.v1')) {
    assert.equal(c.instance_id, 'adsbfi@default');
    assert.equal(c.type_id, 'adsbfi');
    assert.ok(c.config_hash);
    assert.ok(c.provenance);
    assert.ok('latency_class' in c && 'age_s' in c && 'license' in c && 'quality' in c);
    assert.ok(Array.isArray(c.redacted_fields));
  }
});

test('contratos: estado declarado_sem_runtime é honesto e valida', () => {
  const deferred = catalog.types.get('space-track');
  const inst = { ...instance, instance_id: 'space-track@default', type_id: 'space-track', config_hash: deferred.config_hash };
  const h = buildHealthV2({ sourceId: 'space-track', state: 'declarado_sem_runtime', instance: inst, type: deferred, reason: 'sem runtime' });
  assert.equal(validateContract(h).ok, true);
  const p = buildPayloadContract({ instance: inst, type: deferred, state: 'declarado_sem_runtime', data: null, raw: null, error: 'sem runtime' });
  assert.equal(validateContract(p).ok, true);
  assert.equal(p.data, null);
  assert.equal(p.integrity.fabricated, false);
});

test('payload: segredo do cofre nunca aparece em claro', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-contracts-'));
  try {
    const vault = new KeyVault({ filePath: path.join(dir, 'keys.local.json') });
    const secretValue = 'supersecret' + 'token123456';
    const otherKey = 'outra' + 'chave123';
    vault.set('OPENSKY_' + 'CLIENT_SECRET', secretValue);
    const payload = buildPayloadContract({
      instance, type, vault,
      state: 'ok',
      data: { note: 'Bearer ' + secretValue, current: { temperature_2m: 25 }, api_key: otherKey },
      rawFields: ['note', 'current.temperature_2m'],
    });
    const dumped = JSON.stringify(payload);
    assert.ok(!dumped.includes(secretValue));
    assert.ok(!dumped.includes(otherKey));
    assert.ok(payload.redacted_fields.length >= 2);
    assert.equal(validateContract(payload).ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('contratos: todas as sources do registry têm type + instance auditáveis', () => {
  const full = buildCatalog(registry, { seedDefaults: true });
  const instances = full.store.list();
  const byType = new Map(instances.map((i) => [i.type_id, i]));
  for (const src of [...registry.sources, ...(registry.deferred || [])]) {
    assert.ok(full.types.has(src.id), `tipo ausente: ${src.id}`);
    assert.ok(byType.has(src.id), `instância ausente: ${src.id}`);
    const c = buildInstanceContract(byType.get(src.id), full.types.get(src.id));
    assert.equal(validateContract(c).ok, true);
    assert.ok(c.params && typeof c.params === 'object');
  }
  assert.equal(instances.length, full.types.size);
});
