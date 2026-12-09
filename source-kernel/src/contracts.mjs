/**
 * contracts.mjs — contratos comuns publicados via relay (dono único: kernel).
 *
 * source.type.v1, source.instance.v1, sources.health.v1, quota.event.v1,
 * source.payload.v1, source.probe.v1, source.config.v1.
 *
 * Todo contrato carrega: instance_id, type_id, config_hash, provenance,
 * latency_class, age_s, license, quality, redacted_fields.
 */
import { isoNow } from './util.mjs';
import { buildHealthContract, buildQuotaEvent, validateHealthContract, validateQuotaEvent } from './health.mjs';
import { sanitizeForPublish } from './vault.mjs';
import { fnv1a, stableJson } from './util.mjs';

export const CONTRACT_TYPES = new Set([
  'source.type.v1',
  'source.instance.v1',
  'sources.health.v1',
  'quota.event.v1',
  'source.payload.v1',
  'source.probe.v1',
  'source.config.v1',
]);

const STATES = new Set([
  'ok', 'degraded', 'stale', 'exhausted', 'auth-required', 'auth_required',
  'offline', 'error', 'disabled', 'declared_sem_runtime', 'declarado_sem_runtime',
  'inconclusive', 'starting', 'idle',
]);
const QUOTA_KINDS = new Set(['warn', 'exhausted', 'recovered', 'auth-required', 'auth_required', 'auth-ok']);

function common({ instance = null, type = null, configHash = null, provenance = null, latencyClass = null, ageS = null, license = null, quality = null, redactedFields = [] } = {}) {
  return {
    instance_id: instance?.instance_id || null,
    type_id: instance?.type_id || type?.type_id || null,
    config_hash: configHash || instance?.config_hash || type?.config_hash || null,
    provenance: provenance || type?.provenance || {
      source: 'source-kernel', latency_class: latencyClass || null, age_s: ageS,
      license: license || null, quality: quality || null, stale: false, degraded: false, note: null,
    },
    latency_class: latencyClass ?? type?.latency_class ?? null,
    age_s: ageS ?? null,
    license: license ?? type?.license?.attribution ?? null,
    quality: quality ?? type?.quality ?? null,
    redacted_fields: Array.isArray(redactedFields) ? [...redactedFields] : [],
  };
}

function envelope(type, extra) {
  return { version: '1.0', type, ts_utc: isoNow(), ...extra };
}

export function buildTypeContract(type) {
  return envelope('source.type.v1', {
    ...common({ type }),
    type_id: type.type_id,
    label: type.label,
    capability: type.capability,
    capabilities: type.capabilities,
    contract: type.contract,
    contracts: type.contracts,
    tier: type.tier,
    state: type.state,
    runtime: type.runtime,
    declared_sem_runtime: !!type.declared_sem_runtime,
    endpoint: type.endpoint,
    catalog_endpoint: type.catalog_endpoint,
    tile_template: type.tile_template,
    response_format: type.response_format,
    normalizer: type.normalizer,
    auth_mode: type.auth_mode,
    secretRefs: type.secretRefs,
    quota: type.quota,
    cache: type.cache,
    probe: type.probe,
    license: type.license,
    confidence: type.confidence,
    defaults: type.defaults,
    ui_schema: type.ui_schema,
    config_hash: type.config_hash,
    note: type.note,
    remediation_pt: type.remediation_pt,
  });
}

export function buildInstanceContract(instance, type = null, { vault = null } = {}) {
  const sanitized = sanitizeForPublish(instance.params || {}, { vault });
  return envelope('source.instance.v1', {
    ...common({ instance, type, redactedFields: sanitized.redacted_fields }),
    instance_id: instance.instance_id,
    type_id: instance.type_id,
    label: instance.label,
    enabled: !!instance.enabled,
    params: sanitized.value,
    secretRef: instance.secretRef || null,
    priority: instance.priority,
    config_hash: instance.config_hash,
  });
}

export function buildConfigContract(instance, type = null, { vault = null, appliedTo = [] } = {}) {
  const sanitized = sanitizeForPublish(instance.params || {}, { vault });
  return envelope('source.config.v1', {
    ...common({ instance, type, redactedFields: sanitized.redacted_fields }),
    instance_id: instance.instance_id,
    type_id: instance.type_id,
    config_hash: instance.config_hash,
    params: sanitized.value,
    secretRef: instance.secretRef || null,
    applied_to: [...appliedTo],
    source: 'kernel-sqlite',
  });
}

/** Health v1 compatível + campos comuns do contrato. */
export function buildHealthV2(opts = {}) {
  const sid = opts.sourceId || opts.source_id || opts.instance?.type_id || opts.type?.type_id || opts.instance_id || null;
  const base = buildHealthContract({
    sourceId: sid,
    capability: opts.capability || opts.type?.capability || null,
    chain: opts.chain || [],
    active: opts.active || null,
    state: opts.state,
    breaker: opts.breaker || null,
    quota: opts.quota || null,
    cache: opts.cache || null,
    latencyMs: opts.latencyMs ?? null,
    reason: opts.reason || null,
  });
  return {
    ...base,
    ...common({
      instance: opts.instance,
      type: opts.type,
      configHash: opts.configHash,
      provenance: opts.provenance,
      latencyClass: opts.latencyClass,
      ageS: opts.ageS,
      license: opts.license,
      quality: opts.quality,
      redactedFields: opts.redactedFields,
    }),
    state: opts.state,
    source_id: sid,
    instance_id: opts.instance?.instance_id || opts.instance_id || null,
    type_id: opts.instance?.type_id || opts.type?.type_id || opts.source_id || sid,
  };
}

export function buildQuotaV2(opts = {}) {
  const qsid = opts.sourceId || opts.source_id || opts.instance?.type_id || opts.type?.type_id || opts.type_id || null;
  const base = buildQuotaEvent({
    sourceId: qsid,
    capability: opts.capability || opts.type?.capability || null,
    kind: opts.kind,
    remaining: opts.remaining ?? null,
    limit: opts.limit ?? null,
    ratio: opts.ratio ?? null,
    action: opts.action || null,
    detail: opts.detail || null,
  });
  return {
    ...base,
    ...common({ instance: opts.instance, type: opts.type, configHash: opts.configHash, provenance: opts.provenance, latencyClass: opts.latencyClass, ageS: opts.ageS, license: opts.license, quality: opts.quality, redactedFields: opts.redactedFields }),
    instance_id: opts.instance?.instance_id || opts.instance_id || null,
    type_id: opts.instance?.type_id || opts.type?.type_id || qsid,
    source_id: qsid,
  };
}

/**
 * Payload INTEGRAL sanitizado por instância. Nunca fabrica dado: quando a fonte
 * não tem runtime, `data` é null e `state` é declarado explicitamente.
 */
export function buildPayloadContract({ instance, type, capability = null, data = null, raw = null, state = 'ok', error = null, provenance = null, vault = null, extraSecrets = [], note = null, rawFields = null } = {}) {
  const sanitized = sanitizeForPublish(data, { vault, extraSecrets });
  const rawSanitized = raw == null ? null : sanitizeForPublish(raw, { vault, extraSecrets }).value;
  const prov = provenance || {
    source: instance?.type_id || type?.type_id || null,
    latency_class: type?.latency_class || null,
    age_s: null,
    license: type?.license?.attribution || null,
    quality: type?.quality || null,
    stale: false,
    degraded: state !== 'ok',
    note: note || error || null,
  };
  return envelope('source.payload.v1', {
    ...common({
      instance,
      type,
      provenance: prov,
      latencyClass: prov.latency_class,
      ageS: prov.age_s,
      license: prov.license,
      quality: prov.quality,
      redactedFields: sanitized.redacted_fields,
    }),
    instance_id: instance?.instance_id || null,
    type_id: instance?.type_id || type?.type_id || null,
    capability: capability || type?.capability || null,
    contract: type?.contract || null,
    state,
    ok: state === 'ok',
    error: error ? sanitizeForPublish(String(error), { vault, extraSecrets }).value : null,
    data: sanitized.value,
    raw: rawSanitized,
    raw_fields: rawFields || null,
    redacted_fields: sanitized.redacted_fields,
    integrity: { complete: true, fabricated: false, bytes: Buffer.byteLength(JSON.stringify(sanitized.value || {}), 'utf8') },
  });
}

export function buildProbeContract({ instance, type, result = {}, offline = false, budgetMs = 2500, vault = null, rateLimitRemaining = null, resposta = null, parecer = null, timestamp = null } = {}) {
  const state = result.state || (result.ok ? 'ok' : 'error');
  const status = result.status ?? null;
  const latencyMs = result.latency_ms ?? null;
  const prov = {
    source: instance?.type_id || type?.type_id || null,
    latency_class: type?.latency_class || null,
    age_s: latencyMs == null ? null : Math.round(latencyMs / 1000),
    license: type?.license?.attribution || null,
    quality: type?.quality || null,
    stale: false,
    degraded: !result.ok,
    note: result.reason || (result.declared_sem_runtime ? 'declarado_sem_runtime' : null),
  };
  const cleanReason = result.reason ? sanitizeForPublish(String(result.reason), { vault }).value : null;
  const cleanResposta = resposta == null ? null : sanitizeForPublish(String(resposta), { vault }).value;
  return envelope('source.probe.v1', {
    ...common({ instance, type, provenance: prov, latencyClass: prov.latency_class, ageS: prov.age_s, license: prov.license, quality: prov.quality }),
    instance_id: instance?.instance_id || null,
    type_id: instance?.type_id || type?.type_id || null,
    capability: type?.capability || null,
    state,
    ok: !!result.ok,
    status,
    status_code: status,
    offline: !!offline,
    budget_ms: budgetMs,
    latency_ms: latencyMs,
    age_s: prov.age_s,
    checked_at: result.checked_at || isoNow(),
    timestamp: timestamp || isoNow(),
    reason: cleanReason,
    expect: type?.probe?.expect || null,
    rate_limit_remaining: rateLimitRemaining != null ? Number(rateLimitRemaining) : null,
    resposta: cleanResposta,
    parecer: parecer == null ? null : String(parecer),
    provenance: prov,
  });
}

/** Validação comum: aceita contratos v1 legados e os novos campos. */
export function validateContract(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') return { ok: false, errors: ['objeto'] };
  if (!CONTRACT_TYPES.has(obj.type)) errors.push('type');
  if (obj.version !== '1.0' && obj.version !== 'v1') errors.push('version');
  if (!obj.ts_utc) errors.push('ts_utc');
  if (obj.type === 'sources.health.v1') {
    if (!obj.source_id && !obj.instance_id) errors.push('source_id/instance_id');
    if (!STATES.has(obj.state)) errors.push('state');
  } else if (obj.type === 'quota.event.v1') {
    if (!obj.source_id && !obj.type_id) errors.push('source_id/type_id');
    if (!QUOTA_KINDS.has(obj.kind)) errors.push('kind');
  } else {
    if (obj.type === 'source.type.v1' && !obj.type_id) errors.push('type_id');
    if (obj.type !== 'source.type.v1' && !obj.instance_id) errors.push('instance_id');
    if (obj.type !== 'source.type.v1' && obj.type !== 'source.probe.v1' && !obj.type_id) errors.push('type_id');
  }
  const requiredCommon = ['config_hash', 'provenance', 'latency_class', 'age_s', 'license', 'quality', 'redacted_fields'];
  if (obj.type === 'source.payload.v1' || obj.type === 'source.probe.v1' || obj.type === 'source.instance.v1' || obj.type === 'source.config.v1') {
    for (const k of requiredCommon) if (!(k in obj)) errors.push(k);
    if (!Array.isArray(obj.redacted_fields)) errors.push('redacted_fields:array');
  }
  return { ok: errors.length === 0, errors };
}

/** Compat: usa validação legada quando o contrato não tem os campos comuns. */
export function validateCommonOrLegacy(obj) {
  if (!obj) return { ok: false, errors: ['objeto'] };
  if (obj.type === 'sources.health.v1' && !('redacted_fields' in obj)) return validateHealthContract(obj);
  if (obj.type === 'quota.event.v1' && !('redacted_fields' in obj)) return validateQuotaEvent(obj);
  return validateContract(obj);
}

export function configHashFor(instance, type) {
  return fnv1a(stableJson({ type_hash: type?.config_hash || null, params: instance?.params || {}, secretRef: instance?.secretRef || null }));
}
