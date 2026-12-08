#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildTypes, assertKnownTypeIds, InstanceStore } from '../src/catalog.mjs';
import { KNOWN_NORMALIZERS } from '../src/adapters/generic.mjs';
const require = createRequire(import.meta.url);

const regPath = path.resolve(import.meta.dirname, '..', 'registry', 'sources.yaml');
const raw = fs.readFileSync(regPath,'utf8');
const yaml = require('yaml');
const doc = yaml.parse(raw);
const errors = [];
const warnings = [];
const dbArg = process.argv.indexOf('--db');
const dbPath = dbArg >= 0 ? path.resolve(process.argv[dbArg + 1]) : path.resolve(import.meta.dirname, '..', '.cache', 'kernel.sqlite');

// Catálogo de tipos derivado do registry — fonte única de type_id.
let types = new Map();
try {
  types = buildTypes(doc);
  for (const t of types.values()) {
    if (!t.config_hash) errors.push(`${t.type_id}: config_hash ausente`);
    if (!Array.isArray(t.ui_schema) || t.ui_schema.length === 0) errors.push(`${t.type_id}: ui_schema vazio`);
    if (!KNOWN_NORMALIZERS.has(t.normalizer)) warnings.push(`${t.type_id}: normalizador não mapeado (${t.normalizer})`);
    if (t.deferred && !t.declared_sem_runtime) errors.push(`${t.type_id}: deferred deve ser declarado_sem_runtime`);
  }
} catch (e) {
  errors.push(`catálogo: ${String(e?.message || e)}`);
}

// Instâncias persistidas precisam apontar para type_id existente (gate K1).
if (fs.existsSync(dbPath)) {
  try {
    const store = new InstanceStore({ dbPath, types, seedDefaults: false });
    const instances = store.list();
    if (instances.length) assertKnownTypeIds(types, instances.map((i) => i.type_id));
  } catch (e) {
    errors.push(`instâncias: ${String(e?.message || e)}`);
  }
}

if (!doc?.version) errors.push('version ausente');
if (!doc?.policy) errors.push('policy ausente');
if (!Array.isArray(doc?.sources)) errors.push('sources ausente');

for (const s of (doc.sources || [])) {
  if (!s.id) errors.push('source sem id');
  if (!s.endpoint && !s.catalog_endpoint && !s.tile_template && !s.auth) warnings.push(`${s.id}: sem endpoint/tile_template`);
  const q = s.quota || {};
  if (!q.source) errors.push(`${s.id}: quota.source ausente`);
  if (!['probed-2026-12-07','docs-2025','docs','verify','probe-inconclusive-2026-12-07'].includes(q.source) && !String(q.source).startsWith('probed-') && !String(q.source).startsWith('docs')) {
    warnings.push(`${s.id}: quota.source não padronizado (${q.source})`);
  }
  // fontes com auth sensível devem declarar remediation/registration quando aplicável
  if (s.auth?.mode && !['none'].includes(s.auth.mode)) {
    // ok
  }
}

for (const [capId, cap] of Object.entries(doc.capabilities || {})) {
  if (!cap.contract) errors.push(`capability ${capId}: contract ausente`);
  if (!Array.isArray(cap.chain) || cap.chain.length === 0) errors.push(`capability ${capId}: chain vazia`);
}

if (warnings.length) {
  console.log('REGISTRY-LINT WARNINGS:');
  for (const w of warnings) console.log(`- ${w}`);
}
if (errors.length) {
  console.error('REGISTRY-LINT FAIL:');
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`REGISTRY-LINT OK (${(doc.sources||[]).length} sources, ${Object.keys(doc.capabilities||{}).length} capabilities)`);
