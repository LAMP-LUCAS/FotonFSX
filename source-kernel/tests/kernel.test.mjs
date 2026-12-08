import test from 'node:test';
import assert from 'node:assert/strict';
import { Breaker, Backoff } from '../src/breaker.mjs';
import { QuotaGovernor } from '../src/quota.mjs';
import { CacheStore } from '../src/cache.mjs';
import { Coalescer } from '../src/coalesce.mjs';
import { buildHealthContract, buildQuotaEvent, validateHealthContract, validateQuotaEvent } from '../src/health.mjs';

test('breaker: abre após N falhas e bloqueia, half-open após janela', () => {
  const b = new Breaker({ failures: 3, window_s: 60, open_s: 1 });
  const t0 = 1000;
  assert.equal(b.canRequest(t0), true);
  b.onStart(); b.onFailure(t0);
  b.onStart(); b.onFailure(t0);
  assert.equal(b.state, 'closed');
  b.onStart(); b.onFailure(t0);
  assert.equal(b.state, 'open');
  assert.equal(b.canRequest(t0 + 500), false);
  assert.equal(b.canRequest(t0 + 1100), true); // half-open
  assert.equal(b.state, 'half-open');
  b.onStart(); b.onSuccess(t0 + 1101);
  assert.equal(b.state, 'closed');
});

test('backoff: cresce e respeita Retry-After', () => {
  const b = new Backoff({ base_ms: 100, max_ms: 10000 });
  const d1 = b.nextMs();
  const d2 = b.nextMs();
  assert.ok(d2 >= d1);
  const ra = b.nextMs({ 'retry-after': '2' });
  assert.ok(ra <= 2000);
  b.reset();
  assert.equal(b.attempt, 0);
});

test('quota: token bucket esgota e recupera por refill', () => {
  const q = new QuotaGovernor({});
  q.configureBucket('s1', { capacity: 2, refillPerSec: 10, credentialId: 'anon' });
  assert.equal(q.consume('s1', { now: 0 }).ok, true);
  assert.equal(q.consume('s1', { now: 0 }).ok, true);
  const no = q.consume('s1', { now: 0 });
  assert.equal(no.ok, false);
  assert.equal(q.consume('s1', { now: 1000 }).ok, true); // refilled
});

test('cache: fresh -> stale-while-revalidate -> miss', () => {
  const c = new CacheStore({ maxEntries: 10 });
  c.set('k', { v: 1 }, { ttlMs: 100, swrMs: 100, now: 0 });
  assert.equal(c.get('k', 50).state, 'fresh');
  assert.equal(c.get('k', 150).state, 'stale-while-revalidate');
  assert.equal(c.get('k', 100000).state, 'miss');
});

test('coalescer: junta chamadas concorrentes', async () => {
  const c = new Coalescer(100);
  let calls = 0;
  const fn = async () => { calls++; await new Promise(r=>setTimeout(r,20)); return 42; };
  const [a,b] = await Promise.all([c.coalesce('x', fn), c.coalesce('x', fn)]);
  assert.equal(a, 42);
  assert.equal(b, 42);
  assert.equal(calls, 1);
});

test('contratos health/quota validam', () => {
  const h = buildHealthContract({ sourceId: 'adsbfi', capability: 'traffic.vectors', chain: ['adsbfi'], active: 'adsbfi', state: 'ok', breaker: null, quota: null, cache: null, latencyMs: 10 });
  assert.equal(validateHealthContract(h).ok, true);
  const q = buildQuotaEvent({ sourceId: 'opensky', capability: 'traffic.vectors', kind: 'exhausted', remaining: 0, limit: 400, ratio: 0, action: 'add-key' });
  assert.equal(validateQuotaEvent(q).ok, true);
  assert.equal(validateHealthContract({ type: 'x' }).ok, false);
});
