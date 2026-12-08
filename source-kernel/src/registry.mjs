import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function loadRegistry(registryPath) {
  const abs = path.resolve(registryPath);
  const raw = fs.readFileSync(abs, 'utf8');
  // Prefer yaml package if present; fallback to a tiny parser is not safe, so require it.
  let yaml;
  try { yaml = require('yaml'); } catch {
    // try dynamic import style location
    yaml = null;
  }
  if (!yaml) {
    throw new Error('dependency "yaml" not installed; run npm install in source-kernel/');
  }
  const doc = yaml.parse(raw);
  if (!doc || typeof doc !== 'object') throw new Error('registry YAML inválido');
  if (!Array.isArray(doc.sources)) throw new Error('registry.sources ausente');
  if (!doc.policy) throw new Error('registry.policy ausente');
  return { ...doc, _path: abs, _raw: raw };
}

export function getSource(registry, id) {
  return registry.sources.find((s) => s.id === id) || null;
}

export function getCapability(registry, capId) {
  return (registry.capabilities || {})[capId] || null;
}

export function chainFor(registry, capId) {
  const cap = getCapability(registry, capId);
  return cap?.chain || [];
}

export function sourcesForCapability(registry, capId) {
  const chain = chainFor(registry, capId);
  return chain.map((id) => getSource(registry, id)).filter(Boolean);
}

export function assertNoHardcodedSecrets(obj) {
  const s = JSON.stringify(obj);
  const patterns = [/api_key\s*[:=]\s*["'][^"']+["']/i, /Bearer\s+[A-Za-z0-9\-._~+/]+=*/i, /client_secret/i];
  for (const p of patterns) {
    if (p.test(s)) throw new Error(`possível segredo detectado no objeto (${p})`);
  }
}
