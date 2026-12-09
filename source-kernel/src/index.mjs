export { loadRegistry, getSource, getCapability, sourcesForCapability } from './registry.mjs';
export { SourceKernel } from './kernel.mjs';
export { QuotaGovernor } from './quota.mjs';
export { CacheStore } from './cache.mjs';
export { Coalescer } from './coalesce.mjs';
export { Breaker, Backoff } from './breaker.mjs';
export {
  normalizeReadsbAc, normalizeReadsbFrame, normalizeAwcMetarArray,
  normalizeByMap, normalizeOpenskyStates, normalizeMetarText,
  normalizeRainviewerCatalog, normalizeTleCatalog, normalizeStacCatalog,
  decodeTerrarium, parseCsv, normalizeGeneric,
} from './normalize.mjs';
export { buildHealthContract, buildQuotaEvent, validateHealthContract, validateQuotaEvent } from './health.mjs';
export {
  CONTRACT_TYPES, buildTypeContract, buildInstanceContract, buildConfigContract,
  buildHealthV2, buildQuotaV2, buildPayloadContract, buildProbeContract,
  validateContract, validateCommonOrLegacy, configHashFor,
} from './contracts.mjs';
export {
  buildTypes, assertKnownTypeIds, InstanceStore, buildCatalog, applyInstanceConfig, applyConfigPatch,
  normalizeCapability, runtimeFor, defaultEnabledFor,
} from './catalog.mjs';
export { SourceValidator } from './source-validator.mjs';
export { KeyVault, SECRET_PATTERNS, sanitizeForPublish, REDACTED_MARK } from './vault.mjs';
export { createGenericAdapter, buildAdapters, KNOWN_NORMALIZERS } from './adapters/generic.mjs';
export { probeInstance, probeAll } from './probe.mjs';
// Adapters legados (compatibilidade; o runtime usa os adapters data-driven).
export { adsbfiAdapter } from './adapters/adsbfi.mjs';
export { awcMetarAdapter } from './adapters/awc-metar.mjs';
export { openmeteoAdapter } from './adapters/openmeteo.mjs';
