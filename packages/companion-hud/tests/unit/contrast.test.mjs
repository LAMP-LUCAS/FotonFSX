import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBackground } from '../contrast.mjs';

test('guarda de contraste detecta ausência de --panel-bg e usa BASE_BG como fallback', () => {
  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.map(String).join(' '));
  try {
    const missing = resolveBackground({});
    assert.equal(missing.missing, true);
    assert.equal(missing.background, '#0f172a');
    assert.ok(errors.some((line) => line.includes('--panel-bg ausente')));

    const present = resolveBackground({ 'panel-bg': '#123456' });
    assert.equal(present.missing, false);
    assert.equal(present.background, '#123456');
    assert.equal(errors.length, 1);
  } finally {
    console.error = originalError;
  }
});
