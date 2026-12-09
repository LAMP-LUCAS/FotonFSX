/*
 * overlays.test.mjs — gate de unidade dos artefatos de verificação cega
 * da lane C (G-C1). Valida o esquema do manifesto cego, a existência das
 * capturas nos 4 viewports e a regra de aceitação visual:
 * severidade do crítico cego não acima de "Menor".
 *
 * Uso: node --test tests/unit/overlays.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(process.cwd(), 'docs/screenshots/overlays');
const MANIFEST = join(ROOT, 'blind-manifest.json');
const EXPECTED_VIEWPORTS = [
  { w: 1366, h: 820 },
  { w: 768, h: 700 },
  { w: 600, h: 800 },
  { w: 390, h: 844 },
];
const LAYERS = ['fires', 'wind', 'metar', 'airways'];

// Identificadores de implementação das lanes A/B que nunca podem vazar no
// manifesto cego (isolamento: só artefatos + medidas, nenhum código/diff).
const BALEADOS = ['setShowFires', 'setShowWind', 'setShowMetar', 'setShowAirways',
  'window.HUD_OVERLAYS', 'index.html:41', 'map.js', 'shell.js', 'git '];

function loadManifest() {
  assert.ok(existsSync(MANIFEST), `blind-manifest.json não encontrado: ${MANIFEST}`);
  return JSON.parse(readFileSync(MANIFEST, 'utf8'));
}

test('blind-manifest.json segue o esquema do G-C1 (lane C)', () => {
  const m = loadManifest();
  assert.equal(m.lane, 'laneC');
  assert.equal(m.gate, 'G-C1');
  assert.ok(m.ts, 'ts ISO 8601 obrigatório');
  assert.ok(Array.isArray(m.viewports) && m.viewports.length === 4);
  for (const vp of m.viewports) {
    assert.ok(vp.w && vp.h, 'viewport com dimensões');
  }
  assert.ok(Array.isArray(m.layers) && m.layers.length > 0);
  assert.ok(m.critic && typeof m.critic.verdict === 'string');
  assert.ok(m.critic.severity, 'critic.severity obrigatório');
  assert.ok(Array.isArray(m.critic.evidence));
  assert.ok(typeof m.note === 'string' && m.note.includes('não abrir antes de julgar'));
});

test('manifesto não vaza implementação das lanes A/B (isolamento cego)', () => {
  const m = loadManifest();
  const text = JSON.stringify(m);
  for (const banned of BALEADOS) {
    assert.ok(!text.includes(banned), `manifesto vazou conteúdo cego: ${banned}`);
  }
});

test('quatro viewports capturados com arquivo de base', () => {
  const m = loadManifest();
  const sizes = new Set(m.viewports.map((v) => `${v.w}x${v.h}`));
  for (const vp of EXPECTED_VIEWPORTS) {
    assert.ok(sizes.has(`${vp.w}x${vp.h}`), `viewport faltante: ${vp.w}x${vp.h}`);
  }
  for (const entry of m.screenshots) {
    assert.ok(entry.base && entry.base.endsWith('.png'));
    const path = join(ROOT, entry.base);
    assert.ok(existsSync(path), `captura em falta: ${entry.base}`);
  }
});

test('tokens de embaralhamento formam bijeção com as camadas', () => {
  const m = loadManifest();
  const tokens = Object.keys(m.shuffle);
  assert.ok(tokens.length > 0);
  const layersSeen = new Set(Object.values(m.shuffle).map((v) => v.layer));
  for (const layer of LAYERS) {
    assert.ok(layersSeen.has(layer), `camada sem token: ${layer}`);
  }
  const uniq = new Set(tokens);
  assert.equal(uniq.size, tokens.length, 'tokens devem ser únicos');
});

test('medições registradas para cada camada em cada viewport', () => {
  const m = loadManifest();
  for (const entry of m.screenshots) {
    const size = entry.size;
    assert.ok(m.measurements[size], `medições ausentes para ${size}`);
    for (const layer of LAYERS) {
      assert.ok(m.measurements[size].layers[layer], `medição ausente: ${size}/${layer}`);
      const lm = m.measurements[size].layers[layer];
      assert.ok(typeof lm.token === 'string');
      assert.ok(typeof lm.marks_before === 'number');
      assert.ok(typeof lm.marks_after === 'number');
      assert.ok(lm.file.endsWith('.png'));
    }
  }
});

test('veredito do crítico cego está dentro da severidade aceitável (Menor)', () => {
  const m = loadManifest();
  assert.equal(
    m.critic.severity,
    'Menor',
    `severidade acima do aceitável: "${m.critic.severity}" — veredito: ${m.critic.verdict}. ` +
      'Evidências: ' + m.critic.evidence.join('; '),
  );
});
