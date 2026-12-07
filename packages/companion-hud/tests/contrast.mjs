/*
 * contrast.mjs — gate local de contraste do HUD (M0.4).
 *
 * Mede WCAG 2.1 para os pares texto/fundo realmente usados em css/style.css:
 *   - texto normal exige >= 4.5:1;
 *   - elementos de UI / texto grande exigem >= 3:1.
 *
 * As cores são lidas do próprio CSS (tokens de :root e selos de proveniência),
 * então uma mudança de paleta que quebre o contraste falha aqui. O fundo de
 * referência é --panel-bg (#0f172a) opaco, o pior caso do topbar/kneeboard.
 * Se --panel-bg não existir no CSS, a guarda dispara e BASE_BG é usado como
 * fallback.
 *
 * Uso: node packages/companion-hud/tests/contrast.mjs
 * Saída: tabela + JSON; exit 1 se algum par ficar abaixo do mínimo.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(here, '..');
const MIN_TEXT = 4.5;
const MIN_UI = 3.0;
const BASE_BG = '#0f172a';

function extractVars(source) {
  const vars = {};
  for (const match of source.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
    vars[match[1]] = match[2];
  }
  return vars;
}

function extractProvenance(source) {
  const colors = {};
  const regex = /\.status-provenance\[data-provenance="(SIM|LIVE|OFFLINE)"\][\s\S]*?color:\s*(#[0-9a-fA-F]{6})/g;
  for (const match of source.matchAll(regex)) colors[match[1]] = match[2];
  return colors;
}

function hexToRgb(hex) {
  const value = hex.replace('#', '');
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  };
}

function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value) => {
    const normalized = value / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : Math.pow((normalized + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

/*
 * Guarda de fundo: detecta a ausência real de --panel-bg e cai para BASE_BG.
 * Exportada para o teste unitário forçar o caso sem CSS.
 */
export function resolveBackground(vars, fallback = BASE_BG) {
  if (!vars || !vars['panel-bg']) {
    console.error(`AVISO: --panel-bg ausente em css/style.css; usando fallback ${fallback}`);
    return { background: fallback, missing: true };
  }
  return { background: vars['panel-bg'], missing: false };
}

function main() {
  const css = readFileSync(resolve(PKG, 'css/style.css'), 'utf8');
  const vars = extractVars(css);
  const provenance = extractProvenance(css);
  const { background } = resolveBackground(vars);

  const pairs = [
    { label: 'text-strong', fg: vars['text-strong'], min: MIN_TEXT },
    { label: 'text-base', fg: vars['text-base'], min: MIN_TEXT },
    { label: 'text-muted', fg: vars['text-muted'], min: MIN_TEXT },
    { label: 'text-dim', fg: vars['text-dim'], min: MIN_TEXT },
    { label: 'state-ok-text', fg: vars['state-ok-text'], min: MIN_TEXT },
    { label: 'state-warn-text', fg: vars['state-warn-text'], min: MIN_TEXT },
    { label: 'state-bad-text', fg: vars['state-bad-text'], min: MIN_TEXT },
    { label: 'provenance padrao (.status-provenance)', fg: '#cbd5e1', min: MIN_TEXT }
  ];

  if (provenance.SIM) pairs.push({ label: 'provenance SIM', fg: provenance.SIM, min: MIN_TEXT });
  if (provenance.LIVE) pairs.push({ label: 'provenance LIVE', fg: provenance.LIVE, min: MIN_TEXT });
  if (provenance.OFFLINE) pairs.push({ label: 'provenance OFFLINE', fg: provenance.OFFLINE, min: MIN_TEXT });

  const rows = [];
  let failed = 0;

  for (const pair of pairs) {
    if (!pair.fg || !/^#[0-9a-fA-F]{6}$/.test(pair.fg)) {
      rows.push({ label: pair.label, fg: pair.fg || null, ratio: null, min: pair.min, ok: false, reason: 'cor ausente' });
      failed += 1;
      continue;
    }
    const ratio = Math.round(contrast(pair.fg, background) * 100) / 100;
    const ok = ratio >= pair.min;
    if (!ok) failed += 1;
    rows.push({ label: pair.label, fg: pair.fg, bg: background, ratio, min: pair.min, ok });
  }

  console.log(`Contraste WCAG (fundo ${background})`);
  for (const row of rows) {
    const status = row.ok ? 'OK ' : 'FAIL';
    console.log(
      status,
      row.label.padEnd(38),
      String(row.fg || '--').padEnd(9),
      row.ratio === null ? '--' : row.ratio.toFixed(2),
      '>=',
      row.min
    );
  }

  console.log(JSON.stringify({
    background,
    minText: MIN_TEXT,
    minUi: MIN_UI,
    failed,
    samples: rows
  }));

  if (failed > 0) {
    console.error(`\nFALHA: ${failed} par(es) abaixo do contraste mínimo.`);
    process.exit(1);
  }
  console.log('\nOK: todos os pares de texto >= 4.5:1.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
