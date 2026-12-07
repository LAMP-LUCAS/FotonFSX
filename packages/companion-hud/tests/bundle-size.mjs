/*
 * bundle-size.mjs — gate local de orçamento do HUD (M0.4).
 *
 * Lê o index.html, resolve apenas assets locais (JS/CSS) e mede o tamanho
 * gzip de cada um. O orçamento é 200 KiB gzip no total. Vendor (Leaflet)
 * entra na conta: é servido pelo próprio HUD, não por CDN.
 *
 * Uso: node packages/companion-hud/tests/bundle-size.mjs
 * Saída: tabela legível + JSON; exit 1 se estourar o orçamento.
 */
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(here, '..');
const BUDGET_GZIP = 200 * 1024;

const html = readFileSync(resolve(PKG, 'index.html'), 'utf8');
const refs = [];

for (const match of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
  refs.push({ kind: 'js', src: match[1] });
}
for (const match of html.matchAll(/<link[^>]+href="([^"]+)"/g)) {
  if (/stylesheet/i.test(match[0])) refs.push({ kind: 'css', src: match[1] });
}

const local = refs.filter((ref) => !/^https?:\/\//i.test(ref.src) && !ref.src.startsWith('//'));

const rows = [];
let totalGzip = 0;
let totalRaw = 0;
let missing = 0;

for (const ref of local) {
  const file = resolve(PKG, ref.src);
  if (!existsSync(file)) {
    rows.push({ src: ref.src, kind: ref.kind, status: 'missing' });
    missing += 1;
    continue;
  }
  const raw = readFileSync(file);
  const gzip = gzipSync(raw, { level: 9 }).length;
  totalRaw += raw.length;
  totalGzip += gzip;
  rows.push({
    src: ref.src,
    kind: ref.kind,
    rawBytes: raw.length,
    gzipBytes: gzip,
    vendor: ref.src.startsWith('public/vendor/')
  });
}

const budgetOk = totalGzip <= BUDGET_GZIP;
const report = {
  budgetBytes: BUDGET_GZIP,
  totalRawBytes: totalRaw,
  totalGzipBytes: totalGzip,
  percentOfBudget: Math.round((totalGzip / BUDGET_GZIP) * 1000) / 10,
  assets: rows.length,
  missing,
  ok: budgetOk
};

console.log('HUD bundle (gzip, level 9)');
console.log('src'.padEnd(46), 'raw', 'gzip');
for (const row of rows) {
  if (row.status === 'missing') {
    console.log(row.src.padEnd(46), '(ausente em runtime — ignorado)');
    continue;
  }
  console.log(
    row.src.padEnd(46),
    String(row.rawBytes).padStart(7),
    String(row.gzipBytes).padStart(7)
  );
}
console.log('-'.repeat(64));
console.log('TOTAL'.padEnd(46), String(totalRaw).padStart(7), String(totalGzip).padStart(7));
console.log(JSON.stringify(report));

if (!budgetOk) {
  console.error(
    `\nFALHA: ${totalGzip} bytes gzip > orçamento de ${BUDGET_GZIP} bytes (${relative(process.cwd(), PKG)})`
  );
  process.exit(1);
}
console.log(`\nOK: ${report.percentOfBudget}% do orçamento de 200 KiB gzip.`);
