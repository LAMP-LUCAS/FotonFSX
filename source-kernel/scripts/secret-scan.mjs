#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || path.resolve(import.meta.dirname, '..', '..'));
// Nenhum arquivo é isento: o registry declara NOMES de campos, nunca valores.
const allow = new Set();
// `.cache` contém o cofre cifrado e DBs locais (gitignored) — fora do escopo do scan.
const ignoreDirs = new Set(['.git','node_modules','.venv','__pycache__','mockups','.cache']);
const patterns = [
  { name: 'bearer-auth-header', re: /Bearer\s+[A-Za-z0-9\-._~+/]+={0,2}.{8,}/g },
  { name: 'MAP_KEY literal', re: /(?:MAP_KEY|MAPKEY)\s*[:=]\s*['"][A-Za-z0-9_\-]{8,}['"]/gi },
  { name: 'client_secret literal', re: /client_secret\s*[:=]\s*['"][^'"]{6,}['"]/gi },
  { name: 'X-API-Key literal', re: /X-API-Key\s*[:=]\s*['"][A-Za-z0-9_\-]{8,}['"]/gi },
  { name: 'api_key literal', re: /api_key\s*[:=]\s*['"][A-Za-z0-9_\-]{8,}['"]/gi },
  { name: 'OPENSKY_CLIENT_SECRET literal', re: /OPENSKY_CLIENT_SECRET\s*[:=]\s*['"][^'"]{6,}['"]/gi },
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

function walk(dir, out=[]) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignoreDirs.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(root).filter((p) => {
  const rel = path.relative(root, p).replace(/\\/g,'/');
  if (rel.startsWith('source-kernel/fixtures/probe-')) return true; // scan fixtures
  if (rel.startsWith('source-kernel/')) return true;
  if (rel.startsWith('docs/source-kernel/')) return true;
  if (rel.startsWith('contracts/')) return rel.includes('source') || rel.includes('quota');
  return false;
});

const findings = [];
for (const f of files) {
  const rel = path.relative(root, f).replace(/\\/g,'/');
  if (allow.has(path.normalize(rel))) continue;
  let text;
  try { text = fs.readFileSync(f,'utf8'); } catch { continue; }
  for (const pat of patterns) {
    pat.re.lastIndex = 0;
    let m;
    while ((m = pat.re.exec(text))) {
      const line = text.slice(0,m.index).split(/\r?\n/).length;
      findings.push({ file: rel, line, pattern: pat.name, sample: m[0].slice(0,40) + '...' });
    }
  }
}

if (findings.length) {
  console.error('SECRET-SCAN FAIL');
  for (const f of findings) console.error(`- ${f.file}:${f.line} [${f.pattern}] ${f.sample}`);
  process.exit(1);
}
console.log(`SECRET-SCAN OK (${files.length} arquivos escaneados)`);
