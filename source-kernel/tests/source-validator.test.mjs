import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../src/registry.mjs';
import { buildTypes, defaultEnabledFor, InstanceStore } from '../src/catalog.mjs';
import { SourceValidator } from '../src/source-validator.mjs';
import { SourceKernel } from '../src/kernel.mjs';
import { QuotaGovernor } from '../src/quota.mjs';
import { CacheStore } from '../src/cache.mjs';
import { Coalescer } from '../src/coalesce.mjs';
import { validateContract } from '../src/contracts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REGISTRY = path.resolve(here, '..', 'registry', 'sources.yaml');
const registry = loadRegistry(REGISTRY);

function tempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-validator-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return path.join(dir, 'kernel.sqlite');
}

function mockFetchFactory({ status = 200, remaining = '9', body = { ok: true, mocked: true } } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(String(url));
    return {
      status, ok: status >= 200 && status < 300,
      headers: {
        get: (k) => {
          const lk = String(k).toLowerCase();
          if (lk === 'content-type') return 'application/json';
          if (lk === 'x-rate-limit-remaining') return remaining;
          return null;
        },
      },
      json: async () => body,
      text: async () => JSON.stringify(body),
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('source-validator: publica source.probe.v1 para cada source ativa com metadados exigidos', async () => {
  const fetchImpl = mockFetchFactory();
  const events = [];
  const v = new SourceValidator({ registry, fetch: fetchImpl, emit: (m) => events.push(m) });
  const report = await v.validateAll();

  assert.equal(report.total, registry.sources.length);
  assert.equal(events.length, registry.sources.length);
  const REQUIRED = ['rate_limit_remaining', 'resposta', 'timestamp', 'parecer', 'latency_ms', 'status_code'];
  for (const ev of events) {
    assert.equal(ev.type, 'source.probe.v1');
    assert.equal(validateContract(ev).ok, true, `contrato inválido: ${JSON.stringify(validateContract(ev).errors)}`);
    for (const f of REQUIRED) assert.ok(f in ev, `campo ${f} ausente em ${ev.type_id}`);
    assert.ok(typeof ev.timestamp === 'string' && ev.timestamp.length > 0);
    assert.ok(typeof ev.parecer === 'string' && ev.parecer.length > 0);
  }
  // o parecer deve dizer o que a fonte respondeu, quando e o estado
  const any = events.find((e) => e.state === 'ok') || events[0];
  assert.ok(any.parecer.includes('HTTP') || any.parecer.includes('probe') || any.parecer.includes('registry'));
});

test('source-validator: parecer por fonte traz estado, resposta, rate limit e latência', async () => {
  const fetchImpl = mockFetchFactory({ status: 200, remaining: '12' });
  const v = new SourceValidator({ registry, fetch: fetchImpl });
  const report = await v.validateAll();

  const byId = new Map(report.sources.map((s) => [s.sourceId, s]));
  // adsbfi tem probe_status 200 documentado e responde HTTP 200 no mock
  const adsbfi = byId.get('adsbfi');
  assert.ok(adsbfi);
  assert.equal(adsbfi.status_code, 200);
  assert.equal(adsbfi.rate_limit_remaining, 12);
  assert.equal(adsbfi.latency_ms >= 0, true);
  assert.ok(adsbfi.parecer.includes('2026-12-07') || adsbfi.parecer.includes('histórico registry'));
  assert.ok(typeof adsbfi.resposta === 'string');

  // srtm-local é file://, sem runtime de rede: estado honesto, nenhum dado fabricado
  const srtm = byId.get('srtm-local');
  assert.ok(srtm.state === 'declarado_sem_runtime' || srtm.state === 'declared_sem_runtime', `estado inesperado: ${srtm.state}`);
  assert.equal(srtm.resposta, null);
  assert.equal(srtm.declared_sem_runtime, true);

  // checkwx sem chave no cofre -> auth_required sem tentativa de rede
  const checkwx = byId.get('checkwx');
  assert.equal(checkwx.state, 'auth_required');
  assert.equal(checkwx.status_code, null);
});

test('source-validator: orçamento de no máximo 2 chamadas por minuto por source (Q7)', async () => {
  const fetchImpl = mockFetchFactory();
  const v = new SourceValidator({ registry, fetch: fetchImpl });
  await v.validateAll();
  await v.validateAll();
  await v.validateAll(); // 3ª rodada deve ser barrada pelo orçamento
  for (const src of registry.sources) {
    const times = v._calls.get(src.id) || [];
    assert.ok(times.length <= 2, `${src.id} excedeu 2 chamadas/minuto: ${times.length}`);
  }
});

test('subset funcional: enabled padrão deriva do probe_status do registry', () => {
  const types = buildTypes(registry);
  const enabled = new Map();
  for (const src of registry.sources) {
    const type = types.get(src.id);
    enabled.set(src.id, defaultEnabledFor(src, { runtime: type ? type.runtime : 'none', deferred: false }));
  }

  // 200/ok -> habilitado
  assert.equal(enabled.get('noaa-tgftp'), true);
  assert.equal(enabled.get('openmeteo-current'), true);
  assert.equal(enabled.get('rainviewer'), true);
  assert.equal(enabled.get('firms-wms'), true);
  assert.equal(enabled.get('gibs'), true);
  assert.equal(enabled.get('aws-terrain'), true);
  assert.equal(enabled.get('celestrak'), true);
  assert.equal(enabled.get('earth-search'), true);
  assert.equal(enabled.get('adsbfi'), true);

  // 401/403/400/inconclusive/erro -> desabilitado (estado honesto)
  assert.equal(enabled.get('checkwx'), false);
  assert.equal(enabled.get('openaq'), false);
  assert.equal(enabled.get('opentopography'), false);
  assert.equal(enabled.get('firms-area'), false);
  assert.equal(enabled.get('airplanes-live'), false);
  assert.equal(enabled.get('adsb-lol'), false);
  assert.equal(enabled.get('opensky'), false);
  assert.equal(enabled.get('awc-metar'), false);

  // sem probe_status: runtime local/offline habilitado; outro runtime desabilitado
  assert.equal(enabled.get('srtm-local'), true);   // file:// cache offline
  assert.equal(enabled.get('sdr-local'), false);    // stub sem hardware

  // diferidas desabilitadas
  const deferred = types.get('space-track');
  assert.equal(deferred.deferred, true);
  assert.equal(defaultEnabledFor(deferred), false);
});

test('catalogo: seed de instâncias aplica o subset funcional por padrão', (t) => {
  const types = buildTypes(registry);
  const store = new InstanceStore({ dbPath: tempDb(t), types, seedDefaults: true });
  const byType = new Map(store.list().map((i) => [i.type_id, i]));
  const expected = new Map();
  for (const src of registry.sources) {
    const type = types.get(src.id);
    expected.set(src.id, defaultEnabledFor(src, { runtime: type.runtime, deferred: false }));
  }
  for (const src of registry.sources) {
    const inst = byType.get(src.id);
    assert.ok(inst, `instância padrão ausente: ${src.id}`);
    assert.equal(inst.enabled, expected.get(src.id), `${src.id}: enabled padrão não respeita o subset funcional`);
  }
  // diferidas também desabilitadas no seed
  for (const d of registry.deferred || []) {
    const inst = byType.get(`${d.id}@default`);
    if (inst) assert.equal(inst.enabled, false, `${d.id}: diferida deve nascer desabilitada`);
  }
});

test('kernel: esteira de fallback salta fonte desabilitada e publica fonte ativa', async (t) => {
  const types = buildTypes(registry);
  const store = new InstanceStore({ dbPath: tempDb(t), types, seedDefaults: true });
  // adsbfi é primária de traffic.vectors e nasce habilitada (probe 200); desabilita para forçar fallback
  assert.equal(store.setEnabled('adsbfi@default', false).enabled, false);
  // adsb-lol tem probe_status inconclusive → nasce desabilitado; habilita para servir de fallback no teste
  assert.equal(store.setEnabled('adsb-lol@default', true).enabled, true);

  const events = [];
  const k = new SourceKernel({
    registry, quota: new QuotaGovernor({}), cache: new CacheStore({}), coalescer: new Coalescer(900),
    store, emit: (m) => events.push(m), log: { warn() {} },
  });
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() { throw new Error('não deveria ser chamada'); } });
  k.registerAdapter({ id: 'adsb-lol', async fetchNormalize() { return { ok: true, data: { count: 3, items: [] } }; } });

  const r = await k.resolveCapability('traffic.vectors', { lat: -23.43, lon: -46.47, radius_nm: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.active, 'adsb-lol', 'fonte ativa da capability deve ser a seguinte da cadeia');
  assert.ok(r.errors.some((e) => e.sourceId === 'adsbfi' && e.reason === 'instância desabilitada'));
  assert.ok(events.some((e) => e.type === 'sources.health.v1' && e.active === 'adsb-lol' && e.state === 'ok'));
});

test('kernel: quando toda a cadeia falha, resposta honesta com active null e sem dado fabricado', async (t) => {
  const types = buildTypes(registry);
  const store = new InstanceStore({ dbPath: tempDb(t), types, seedDefaults: true });
  const events = [];
  const k = new SourceKernel({
    registry, quota: new QuotaGovernor({}), cache: new CacheStore({}), coalescer: new Coalescer(900),
    store, emit: (m) => events.push(m), log: { warn() {} },
  });
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() { return { ok: false, status: 502, error: 'down' }; } });
  k.registerAdapter({ id: 'adsb-lol', async fetchNormalize() { return { ok: false, status: 502, error: 'down' }; } });

  const r = await k.resolveCapability('traffic.vectors', { lat: -23.43, lon: -46.47, radius_nm: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.active, null);
  assert.equal(r.data, null);
  assert.equal(r.provenance.degraded, true);
});
