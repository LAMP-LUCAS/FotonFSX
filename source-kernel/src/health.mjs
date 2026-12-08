import { isoNow } from './util.mjs';

export function buildHealthContract({ sourceId, capability, chain, active, state, breaker, quota, cache, latencyMs = null, reason = null }) {
  return {
    version: 'v1',
    type: 'sources.health.v1',
    ts_utc: isoNow(),
    source_id: sourceId,
    capability,
    chain: chain || [],
    active: active || null,
    state, // ok | degraded | stale | exhausted | auth-required | offline | error
    breaker: breaker || null,
    quota: quota || null,
    cache: cache || null,
    latency_ms: latencyMs,
    reason: reason || null,
  };
}

export function buildQuotaEvent({ sourceId, capability, kind, remaining = null, limit = null, ratio = null, action = null, detail = null }) {
  return {
    version: 'v1',
    type: 'quota.event.v1',
    ts_utc: isoNow(),
    source_id: sourceId,
    capability: capability || null,
    kind, // warn | exhausted | recovered | auth-required | auth-ok
    remaining,
    limit,
    ratio,
    action: action || null, // e.g. "add-key"
    detail: detail || null,
  };
}

const HEALTH_STATES = new Set(['ok','degraded','stale','exhausted','auth-required','offline','error']);
const QUOTA_KINDS = new Set(['warn','exhausted','recovered','auth-required','auth-ok']);

export function validateHealthContract(obj) {
  const errors = [];
  if (!obj || obj.type !== 'sources.health.v1') errors.push('type');
  if (obj?.version !== 'v1') errors.push('version');
  if (!obj?.source_id) errors.push('source_id');
  if (!HEALTH_STATES.has(obj?.state)) errors.push('state');
  if (!obj?.ts_utc) errors.push('ts_utc');
  return { ok: errors.length === 0, errors };
}

export function validateQuotaEvent(obj) {
  const errors = [];
  if (!obj || obj.type !== 'quota.event.v1') errors.push('type');
  if (obj?.version !== 'v1') errors.push('version');
  if (!obj?.source_id) errors.push('source_id');
  if (!QUOTA_KINDS.has(obj?.kind)) errors.push('kind');
  if (!obj?.ts_utc) errors.push('ts_utc');
  return { ok: errors.length === 0, errors };
}
