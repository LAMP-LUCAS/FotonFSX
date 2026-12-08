import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceKernel } from '../src/kernel.mjs';
import { QuotaGovernor } from '../src/quota.mjs';
import { CacheStore } from '../src/cache.mjs';
import { Coalescer } from '../src/coalesce.mjs';

function mkRegistry() {
  return {
    policy: { backoff: { base_ms: 10, max_ms: 100, jitter: false }, breaker: { failures: 2, window_s: 60, open_s: 60, half_open: 'probe' }, quota_warn_at: 0.8, coalesce_window_ms: 900 },
    capabilities: { 'traffic.vectors': { contract: 'traffic.state.v1', chain: ['adsbfi', 'adsb-lol'], request: {} } },
    sources: [
      { id: 'adsbfi', endpoint: 'http://x', cache: { ttl_s: 60 }, confidence: { latency_class: 'live' }, license: { attribution: 'adsb.fi' }, auth: { mode: 'none' } },
      { id: 'adsb-lol', endpoint: 'http://y', cache: { ttl_s: 60 }, confidence: { latency_class: 'live' }, license: { attribution: 'adsb.lol' }, auth: { mode: 'none' } },
    ]
  };
}

test('kernel: usa fonte primária e retorna proveniência', async () => {
  const reg = mkRegistry();
  const events = [];
  const k = new SourceKernel({ registry: reg, quota: new QuotaGovernor({}), cache: new CacheStore({}), coalescer: new Coalescer(900), emit: (m)=>events.push(m), log: {warn(){} } });
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() { return { ok: true, data: { count: 1, items: [{ icao24: 'abc' }] } }; } });
  const r = await k.resolveCapability('traffic.vectors', { lat: 1, lon: 2, radius_nm: 10 });
  assert.equal(r.ok, true);
  assert.equal(r.active, 'adsbfi');
  assert.equal(r.data.count, 1);
  assert.equal(r.provenance.source, 'adsbfi');
  assert.equal(r.provenance.stale, false);
  assert.ok(events.some(e => e.type === 'sources.health.v1' && e.state === 'ok'));
});

test('kernel: failover para segunda fonte quando primeira falha', async () => {
  const reg = mkRegistry();
  const k = new SourceKernel({ registry: reg, quota: new QuotaGovernor({}), cache: new CacheStore({}), coalescer: new Coalescer(900), emit: ()=>{}, log: {warn(){} } });
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() { return { ok: false, status: 500, error: 'boom' }; } });
  k.registerAdapter({ id: 'adsb-lol', async fetchNormalize() { return { ok: true, data: { count: 0, items: [] } }; } });
  const r = await k.resolveCapability('traffic.vectors', { lat: 1, lon: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.active, 'adsb-lol');
  assert.ok(r.errors.some(e => e.sourceId === 'adsbfi'));
});

test('kernel: quota esgotada emite evento e faz failover', async () => {
  const reg = mkRegistry();
  const events = [];
  const quota = new QuotaGovernor({});
  quota.configureWindowCounter('adsbfi', { limit: 0, windowMs: 60000, credentialId: 'anon' });
  const k = new SourceKernel({ registry: reg, quota, cache: new CacheStore({}), coalescer: new Coalescer(900), emit: (m)=>events.push(m), log: {warn(){} } });
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() { return { ok: true, data: { count: 9 } }; } });
  k.registerAdapter({ id: 'adsb-lol', async fetchNormalize() { return { ok: true, data: { count: 1 } }; } });
  const r = await k.resolveCapability('traffic.vectors', { lat: 1, lon: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.active, 'adsb-lol');
  assert.ok(events.some(e => e.type === 'quota.event.v1' && e.kind === 'exhausted' && e.source_id === 'adsbfi'));
});

test('kernel: sem fonte e sem cache -> resposta honesta null', async () => {
  const reg = mkRegistry();
  const k = new SourceKernel({ registry: reg, quota: new QuotaGovernor({}), cache: new CacheStore({}), coalescer: new Coalescer(900), emit: ()=>{}, log: {warn(){} } });
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() { return { ok: false, status: 500, error: 'down' }; } });
  k.registerAdapter({ id: 'adsb-lol', async fetchNormalize() { return { ok: false, status: 500, error: 'down' }; } });
  const r = await k.resolveCapability('traffic.vectors', { lat: 1, lon: 2 });
  assert.equal(r.ok, false);
  assert.equal(r.data, null);
  assert.equal(r.provenance.degraded, true);
});

test('kernel: serve cache stale quando refresh falha (stale-while-revalidate/fallback)', async () => {
  const reg = mkRegistry();
  const cache = new CacheStore({});
  const k = new SourceKernel({ registry: reg, quota: new QuotaGovernor({}), cache, coalescer: new Coalescer(900), emit: ()=>{}, log: {warn(){} } });
  let calls = 0;
  k.registerAdapter({ id: 'adsbfi', async fetchNormalize() {
    calls++;
    if (calls === 1) return { ok: true, data: { count: 7, items: [] } };
    return { ok: false, status: 503, error: 'temp' };
  } });
  const r1 = await k.resolveCapability('traffic.vectors', { lat: 1, lon: 2 });
  assert.equal(r1.ok, true);
  assert.equal(r1.provenance.stale, false);
  // force cache stale by manipulating entry
  const key = [...cache._mem.keys()][0];
  const e = cache._mem.get(key);
  e.staleAtMs = 0; e.expiresAtMs = Date.now() + 60000; // stale but not hard-expired
  const r2 = await k.resolveCapability('traffic.vectors', { lat: 1, lon: 2 });
  assert.equal(r2.ok, true);
  assert.equal(r2.data.count, 7);
  assert.equal(r2.provenance.stale, true);
});
