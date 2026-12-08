#!/usr/bin/env node
/**
 * keys.mjs - CLI local do cofre BYOK (sem vazar segredos).
 * Uso:
 *   node src/keys.mjs list
 *   node src/keys.mjs set OPENSKY_CLIENT_ID <valor>
 *   node src/keys.mjs del OPENSKY_CLIENT_ID
 */
import { KeyVault } from './vault.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VAULT = path.resolve(__dirname, '..', '.cache', 'keys.local.json');
const vault = new KeyVault({ filePath: VAULT });

const [,, cmd, name, ...rest] = process.argv;
if (cmd === 'list') {
  const m = vault.listMasked();
  const keys = Object.keys(m);
  if (!keys.length) { console.log('Nenhuma chave armazenada. (cofre local: .cache/keys.local.json)'); process.exit(0); }
  for (const k of keys) {
    const e = m[k];
    console.log(`${k}\tpresent=${e.present}\tlen=${e.length}\tupdated=${e.updated_at||'-'}\tmasked=${e.masked||'-'}`);
  }
  process.exit(0);
}
if (cmd === 'set') {
  const value = rest.join(' ');
  if (!name || !value) { console.error('uso: node src/keys.mjs set NOME valor'); process.exit(2); }
  const r = vault.set(name, value);
  console.log(`OK set ${r.name} updated_at=${r.updated_at} (valor não exibido)`);
  process.exit(0);
}
if (cmd === 'del' || cmd === 'rm') {
  if (!name) { console.error('uso: node src/keys.mjs del NOME'); process.exit(2); }
  const r = vault.delete(name);
  console.log(r.ok ? `OK removed ${name}` : `not found: ${name}`);
  process.exit(0);
}
console.log('Uso: node src/keys.mjs list | set NOME valor | del NOME');
process.exit(2);
