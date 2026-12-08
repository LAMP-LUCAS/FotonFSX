export function makeProvenance({ source, latencyClass, ageS = null, license = null, quality = null, stale = false, degraded = false, note = null }) {
  return {
    source: source || null,
    latency_class: latencyClass || 'live',
    age_s: ageS,
    license: license || null,
    quality: quality || null,
    stale: Boolean(stale),
    degraded: Boolean(degraded),
    note: note || null,
  };
}

export function provenanceFromSourceDef(sourceDef, { ageS = null, stale = false, degraded = false, quality = null, note = null } = {}) {
  return makeProvenance({
    source: sourceDef?.id || null,
    latencyClass: sourceDef?.latency_override || sourceDef?.confidence?.latency_class || 'live',
    ageS,
    license: sourceDef?.license?.attribution || null,
    quality: quality ?? sourceDef?.confidence?.quality ?? null,
    stale,
    degraded,
    note,
  });
}
