import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const worktree = path.resolve(here, '..', '..');
const scanner = path.resolve(here, '..', 'scripts', 'secret-scan.mjs');

function run(root) {
  return spawnSync(process.execPath, [scanner, root], { encoding: 'utf8', timeout: 30000 });
}

test('secret-scan: estado limpo do worktree passa (exit 0)', () => {
  const r = run(worktree);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /SECRET-SCAN OK/);
});

test('secret-scan: token plantado em fixture de teste ACUSA (gate K2)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-secret-scan-'));
  try {
    const fixtureDir = path.join(dir, 'source-kernel', 'fixtures', 'probe-test');
    fs.mkdirSync(fixtureDir, { recursive: true });
    // Construído em runtime: o código-fonte do teste não contém o padrão literal.
    const keyName = 'MAP_' + 'KEY';
    const quote = String.fromCharCode(39);
    const value = 'x'.repeat(18);
    const planted = `${keyName}=${quote}${value}${quote}`;
    fs.writeFileSync(path.join(fixtureDir, 'planted.json'), `{"credential": ${planted}}\n`, 'utf8');
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /SECRET-SCAN FAIL/);
    assert.match(r.stderr, new RegExp(keyName));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('secret-scan: segredo de OAuth plantado também acusa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foton-secret-scan-'));
  try {
    const fixtureDir = path.join(dir, 'source-kernel', 'fixtures', 'probe-test');
    fs.mkdirSync(fixtureDir, { recursive: true });
    const name = 'OPENSKY_' + 'CLIENT_SECRET';
    const value = 'a'.repeat(20);
    fs.writeFileSync(path.join(fixtureDir, 'oauth.json'), `${name}='${value}'\n`, 'utf8');
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /SECRET-SCAN FAIL/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
