import { stableJson, fnv1a } from './util.mjs';
import { provenanceFromSourceDef } from './provenance.mjs';
import { buildHealthContract, buildQuotaEvent } from './health.mjs';
import { buildHealthV2, buildQuotaV2, buildPayloadContract, validateCommonOrLegacy } from './contracts.mjs';
import { sanitizeForPublish } from './vault.mjs';
import { normalizeCapability } from './catalog.mjs';
import { Breaker, Backoff } from './breaker.mjs';

/**
 * Kernel: executa cadeia de fontes para uma capability.
 * - coalesce: evita tempestade
 * - cache + stale-while-revalidate
 * - quota governor (token bucket/contador)
 * - breaker por fonte
 * - backoff + Retry-After
 * - proveniência honesta
 * - valida contrato antes de emitir
 */
export class SourceKernel {
  constructor({ registry, quota, cache, coalescer, emit = null, log = console, vault = null, types = null, store = null } = {}) {
    this.registry = registry;
    this.quota = quota;
    this.cache = cache;
    this.coalescer = coalescer;
    this.emit = emit; // (msg) => void
    this.log = log;
    this.vault = vault;
    this.types = types;
    this.store = store; // InstanceStore (catálogo de instâncias) para gravar source_series
    this.breakers = new Map();
    this.backoffs = new Map();
    this.adapters = new Map(); // sourceId -> adapter
  }

  registerAdapter(adapter) {
    if (!adapter?.id) throw new Error('adapter.id obrigatório');
    this.adapters.set(adapter.id, adapter);
  }

  _breaker(sourceId) {
    if (!this.breakers.has(sourceId)) {
      const pol = this.registry.policy?.breaker || {};
      this.breakers.set(sourceId, new Breaker(pol));
    }
    return this.breakers.get(sourceId);
  }
  _backoff(sourceId) {
    if (!this.backoffs.has(sourceId)) {
      const pol = this.registry.policy?.backoff || {};
      this.backoffs.set(sourceId, new Backoff({ base_ms: pol.base_ms, max_ms: pol.max_ms }));
    }
    return this.backoffs.get(sourceId);
  }

  _cacheKey(capabilityId, sourceId, req, instanceId = null) {
    return `${capabilityId}::${sourceId}::${fnv1a(stableJson(req || {}))}::${instanceId || ''}`;
  }

  /** Contexto comum: instance_id/type_id/config_hash/provenance/latency/age/license/quality. */
  _ctx(instance, sourceDef) {
    const fallback = sourceDef ? { ...sourceDef, type_id: sourceDef.id, capability: normalizeCapability(sourceDef.capability) } : null;
    return {
      instance: instance || null,
      type: this.types?.get(instance?.type_id || sourceDef?.id) || fallback,
      configHash: instance?.config_hash || (sourceDef ? fnv1a(stableJson(sourceDef)) : null),
    };
  }

  _emitHealth(msg, ctx = null) {
    const out = ctx ? buildHealthV2({ ...msg, ...ctx }) : msg;
    const v = validateCommonOrLegacy(out);
    if (!v.ok) { this.log.warn?.('[kernel] health contract inválido', v.errors); return; }
    this.emit?.(out);
  }
  _emitQuota(msg, ctx = null) {
    const out = ctx ? buildQuotaV2({ ...msg, ...ctx }) : msg;
    const v = validateCommonOrLegacy(out);
    if (!v.ok) { this.log.warn?.('[kernel] quota event inválido', v.errors); return; }
    this.emit?.(out);
  }

  /** Payload integral sanitizado da instância (ou da fonte da cadeia). */
  _emitPayload({ sourceDef, req, instance, result, provenance, state = 'ok', error = null }) {
    if (!this.emit) return;
    const ctx = this._ctx(instance, sourceDef);
    try {
      this.emit(buildPayloadContract({
        ...ctx,
        capability: normalizeCapability(sourceDef?.capability),
        data: result?.data ?? null,
        raw: result?.raw ?? null,
        state,
        error,
        provenance,
        vault: this.vault,
      }));
    } catch (err) {
      this.log.warn?.('[kernel] payload contract falhou', String(err?.message || err));
    }
  }

  _quotaSnapshot(sourceDef) {
    try { return this.quota?.snapshot(sourceDef.id, { credentialId: 'anon' }) || null; } catch { return null; }
  }

  async _fetchOne({ capabilityId, sourceDef, req, instance = null }) {
    const adapter = this.adapters.get(instance?.type_id || sourceDef.id);
    if (!adapter || adapter.declared_sem_runtime) {
      const reason = adapter?.declared_sem_runtime ? 'declarado_sem_runtime' : 'no-adapter';
      const prov = provenanceFromSourceDef(sourceDef, { degraded: true, note: reason });
      this._emitHealth(buildHealthContract({ sourceId: sourceDef.id, capability: capabilityId, chain: [sourceDef.id], active: null, state: 'declarado_sem_runtime', reason }), this._ctx(instance, sourceDef));
      this._emitPayload({ sourceDef, req, instance, result: { data: null }, provenance: prov, state: 'declarado_sem_runtime', error: reason });
      return { ok: false, reason, state: 'declarado_sem_runtime', sourceId: sourceDef.id };
    }
    const breaker = this._breaker(sourceDef.id);
    const now = Date.now();
    if (!breaker.canRequest(now)) {
      return { ok: false, reason: 'breaker-open', sourceId: sourceDef.id, breaker: breaker.snapshot(now) };
    }

    // quota
    const qcheck = this.quota?.canConsume(sourceDef.id, { credentialId: 'anon' }) || { ok: true, remaining: null };
    if (!qcheck.ok) {
      const snap = this._quotaSnapshot(sourceDef);
      const ctx = this._ctx(instance, sourceDef);
      this._emitHealth(buildHealthContract({ sourceId: sourceDef.id, capability: capabilityId, chain: [sourceDef.id], active: null, state: 'exhausted', breaker: breaker.snapshot(), quota: snap, reason: qcheck.reason }), ctx);
      this._emitQuota(buildQuotaEvent({ sourceId: sourceDef.id, capability: capabilityId, kind: 'exhausted', remaining: snap?.remaining ?? null, limit: snap?.limit ?? null, ratio: snap?.ratio ?? null, action: sourceDef.auth?.mode && sourceDef.auth.mode !== 'none' ? 'add-key' : null, detail: qcheck.reason }), ctx);
      this._emitPayload({ sourceDef, req, instance, result: { data: null }, provenance: provenanceFromSourceDef(sourceDef, { degraded: true, note: qcheck.reason }), state: 'exhausted', error: qcheck.reason });
      return { ok: false, reason: 'quota-exhausted', sourceId: sourceDef.id, quota: snap };
    }

    // cache
    const cacheKey = this._cacheKey(capabilityId, sourceDef.id, req, instance?.instance_id);
    const cached = this.cache?.get(cacheKey);
    if (cached?.hit && cached.state === 'fresh') {
      return { ok: true, sourceId: sourceDef.id, data: cached.entry.value, provenance: { ...(cached.entry.meta?.provenance || {}), stale: false, age_s: Math.round(cached.ageMs/1000) }, cache: { state: cached.state } };
    }

    // stale-while-revalidate: serve stale and refresh async (caller gets stale now)
    if (cached?.hit && (cached.state === 'stale' || cached.state === 'stale-while-revalidate')) {
      // trigger async refresh (best effort) but return stale immediately
      this._refreshAsync({ capabilityId, sourceDef, req, cacheKey, breaker, instance }).catch(() => {});
      const prov = { ...(cached.entry.meta?.provenance || provenanceFromSourceDef(sourceDef)), stale: true, age_s: Math.round(cached.ageMs/1000), degraded: true, note: 'stale-while-revalidate' };
      this._emitHealth(buildHealthContract({ sourceId: sourceDef.id, capability: capabilityId, chain: [sourceDef.id], active: sourceDef.id, state: 'stale', breaker: breaker.snapshot(), quota: this._quotaSnapshot(sourceDef), cache: { state: cached.state, age_s: prov.age_s }, reason: 'serving stale while revalidating' }), this._ctx(instance, sourceDef));
      this._emitPayload({ sourceDef, req, instance, result: { data: cached.entry.value }, provenance: prov, state: 'stale', error: 'stale-while-revalidate' });
      return { ok: true, sourceId: sourceDef.id, data: cached.entry.value, provenance: prov, cache: { state: cached.state } };
    }

    // fresh fetch
    return this._refreshAsync({ capabilityId, sourceDef, req, cacheKey, breaker, awaitResult: true, instance });
  }

  async _refreshAsync({ capabilityId, sourceDef, req, cacheKey, breaker, awaitResult = false, instance = null }) {
    const adapter = this.adapters.get(sourceDef.id);
    const doFetch = async () => {
      breaker.onStart();
      this.quota?.consume(sourceDef.id, { credentialId: 'anon' });
      const t0 = Date.now();
      try {
        const result = await adapter.fetchNormalize({ sourceDef, req: { ...(instance?.params || {}), ...(req || {}) }, instance, registry: this.registry });
        const latencyMs = Date.now() - t0;
        if (!result || result.ok === false) {
          this._emitPayload({ sourceDef, req, instance, result: { data: null }, provenance: provenanceFromSourceDef(sourceDef, { degraded: true, note: result?.reason || 'adapter failed' }), state: result?.state || 'error', error: result?.error || result?.reason || 'adapter failed' });
          throw Object.assign(new Error(result?.error || result?.reason || 'adapter failed'), { status: result?.status, headers: result?.headers, state: result?.state });
        }
        breaker.onSuccess();
        this._backoff(sourceDef.id).reset();
        const ttlMs = (sourceDef.cache?.ttl_s ?? 60) * 1000;
        const prov = provenanceFromSourceDef(sourceDef, { ageS: 0, stale: false, degraded: false, quality: result.quality ?? null, note: result.note ?? null });
        this.cache?.set(cacheKey, result.data, { ttlMs, swrMs: ttlMs, sourceId: sourceDef.id, meta: { provenance: prov } });
        this._emitHealth(buildHealthContract({ sourceId: sourceDef.id, capability: capabilityId, chain: [sourceDef.id], active: sourceDef.id, state: 'ok', breaker: breaker.snapshot(), quota: this._quotaSnapshot(sourceDef), cache: { state: 'fresh', age_s: 0 }, latencyMs }), this._ctx(instance, sourceDef));
        this._emitPayload({ sourceDef, req, instance, result, provenance: prov, state: 'ok' });
        // Histórico de séries: grava a coleta bem-sucedida por instância (janela configurável).
        try {
          if (instance && instance.instance_id) {
            this.store?.appendSeries(instance.instance_id, {
              type_id: sourceDef.id,
              ts_utc: new Date().toISOString(),
              payload: result.data,
              provenance: prov,
              latencyMs,
              vault: this.vault,
            });
          }
        } catch (e) {
          this.log.warn?.('[kernel] appendSeries falhou', String(e?.message || e));
        }
        return { ok: true, sourceId: sourceDef.id, data: result.data, provenance: prov, cache: { state: 'fresh' }, latencyMs };
      } catch (err) {
        breaker.onFailure();
        const latencyMs = Date.now() - t0;
        const status = err?.status;
        const reason = err?.message || String(err);
        const state = err?.state || (status === 429 ? 'exhausted' : (status === 401 || status === 403 ? 'auth-required' : 'error'));
        // quota/auth events
        const snap = this._quotaSnapshot(sourceDef);
        const ctx = this._ctx(instance, sourceDef);
        if (status === 429) {
          this._emitQuota(buildQuotaEvent({ sourceId: sourceDef.id, capability: capabilityId, kind: 'exhausted', remaining: 0, limit: snap?.limit ?? null, ratio: 0, action: sourceDef.auth?.mode && sourceDef.auth.mode !== 'none' ? 'add-key' : null, detail: 'HTTP 429' }), ctx);
        } else if (status === 401 || status === 403 || state === 'auth_required') {
          this._emitQuota(buildQuotaEvent({ sourceId: sourceDef.id, capability: capabilityId, kind: 'auth-required', remaining: snap?.remaining ?? null, limit: snap?.limit ?? null, ratio: snap?.ratio ?? null, action: 'add-key', detail: `HTTP ${status || state}` }), ctx);
        }
        this._emitHealth(buildHealthContract({ sourceId: sourceDef.id, capability: capabilityId, chain: [sourceDef.id], active: null, state, breaker: breaker.snapshot(), quota: snap, latencyMs, reason }), ctx);
        // if stale exists, serve stale
        const cached = this.cache?.get(cacheKey);
        if (cached?.hit) {
          const prov = { ...(cached.entry.meta?.provenance || provenanceFromSourceDef(sourceDef)), stale: true, age_s: Math.round(cached.ageMs/1000), degraded: true, note: `stale-fallback after error: ${reason}` };
          this._emitPayload({ sourceDef, req, instance, result: { data: cached.entry.value }, provenance: prov, state: 'stale', error: reason });
          return { ok: true, sourceId: sourceDef.id, data: cached.entry.value, provenance: prov, cache: { state: 'stale-error-fallback' }, error: reason };
        }
        return { ok: false, sourceId: sourceDef.id, error: reason, status };
      }
    };

    const key = this._cacheKey(capabilityId, sourceDef.id, req, instance?.instance_id);
    const p = this.coalescer ? this.coalescer.coalesce(key, doFetch) : doFetch();
    if (awaitResult) return p;
    return p;
  }

  async resolveCapability(capabilityId, req = {}, { instance = null } = {}) {
    const cap = (this.registry.capabilities || {})[capabilityId];
    if (!cap) throw new Error(`capability desconhecida: ${capabilityId}`);
    const chain = cap.chain || [];
    const errors = [];
    // fontes cujas instâncias estão desabilitadas (subset funcional) não entram na esteira
    const disabled = new Set((this.store ? this.store.list() : []).filter((i) => i.enabled === false).map((i) => i.type_id));
    for (const sourceId of chain) {
      const sourceDef = this.registry.sources.find((s) => s.id === sourceId);
      if (!sourceDef) { errors.push({ sourceId, reason: 'source-not-in-registry' }); continue; }
      if (disabled.has(sourceId)) { errors.push({ sourceId, reason: 'instância desabilitada' }); continue; }
      // skip stub/offline-only sources that have no adapter registered
      if (!this.adapters.has(sourceId)) { errors.push({ sourceId, reason: 'no-adapter' }); continue; }
      const r = await this._fetchOne({ capabilityId, sourceDef, req, instance });
      if (r.ok) {
        return { ok: true, capability: capabilityId, chain, active: sourceId, data: r.data, provenance: r.provenance, cache: r.cache || null, errors };
      }
      errors.push({ sourceId, reason: r.reason || r.error || 'failed' });
    }
    // no source, no cache -> honest null
    return { ok: false, capability: capabilityId, chain, active: null, data: null, provenance: { source: null, latency_class: 'cached', age_s: null, license: null, quality: null, stale: false, degraded: true, note: 'no-source-no-cache' }, errors };
  }

  /** Resolve uma única instância (tipo + params persistentes), sem cadeia. */
  async resolveInstance(instance, req = {}) {
    if (!instance) return { ok: false, reason: 'instance-ausente', state: 'error', data: null };
    if (instance.enabled === false) {
      const sourceDef = { id: instance.type_id, capability: instance.type_id };
      this._emitHealth(buildHealthContract({ sourceId: instance.type_id, capability: null, chain: [], active: null, state: 'disabled', reason: 'instância desabilitada' }), this._ctx(instance, sourceDef));
      return { ok: false, state: 'disabled', reason: 'instância desabilitada', data: null, instance_id: instance.instance_id };
    }
    const sourceDef = this.registry.sources.find((s) => s.id === instance.type_id);
    if (!sourceDef) {
      const pseudo = { id: instance.type_id, capability: null, license: null, confidence: null };
      this._emitHealth(buildHealthContract({ sourceId: instance.type_id, capability: null, chain: [], active: null, state: 'declarado_sem_runtime', reason: 'tipo não possui runtime no registry' }), this._ctx(instance, pseudo));
      return { ok: false, state: 'declarado_sem_runtime', reason: 'tipo não possui runtime no registry', data: null, instance_id: instance.instance_id };
    }
    const capabilityId = normalizeCapability(sourceDef.capability) || instance.type_id;
    const r = await this._fetchOne({ capabilityId, sourceDef, req, instance });
    return {
      ...r,
      capability: capabilityId,
      chain: [instance.type_id],
      active: r.ok ? instance.type_id : null,
      instance_id: instance.instance_id,
      type_id: instance.type_id,
    };
  }
}
