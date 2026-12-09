import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTRACTS = path.resolve(HERE, '..', '..', 'contracts');

const NOVOS = ['fires.state.v1', 'imagery.layer.v1', 'wx.aloft.v1', 'thermal.index.v1'];

test('M1: os 4 novos contratos de sobreposicao existem com schema + exemplo validos', () => {
  for (const nome of NOVOS) {
    const schemaPath = path.join(CONTRACTS, `${nome}.json`);
    const examplePath = path.join(CONTRACTS, 'examples', `${nome}.example.json`);
    assert.ok(fs.existsSync(schemaPath), `schema ausente: ${schemaPath}`);
    assert.ok(fs.existsSync(examplePath), `exemplo ausente: ${examplePath}`);
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    const exemplo = JSON.parse(fs.readFileSync(examplePath, 'utf8'));
    assert.ok(schema && schema.type === 'object', `${nome}: schema deve ser objeto`);
    assert.ok(Array.isArray(schema.required) && schema.required.length > 0, `${nome}: campos obrigatorios`);
    assert.ok(exemplo, `${nome}: exemplo deve carregar`);
  }
});

test('M1: thermal.index carrega basis=derived:... e nunca e medida direta', () => {
  const exemplo = JSON.parse(fs.readFileSync(path.join(CONTRACTS, 'examples', 'thermal.index.v1.example.json'), 'utf8'));
  assert.ok(typeof exemplo.basis === 'string' && exemplo.basis.startsWith('derived:'), `basis ausente/nao derivado: ${JSON.stringify(exemplo.basis)}`);
  assert.ok(exemplo.basis === 'derived:open-meteo', `basis esperado derived:open-meteo, obteve ${exemplo.basis}`);
});

test('M1: fires.state nao fabrica foco (integrity.fabricated === false)', () => {
  const exemplo = JSON.parse(fs.readFileSync(path.join(CONTRACTS, 'examples', 'fires.state.v1.example.json'), 'utf8'));
  assert.ok(exemplo.integrity && exemplo.integrity.fabricated === false, `integrity.fabricated deve ser false`);
  assert.ok(Array.isArray(exemplo.hotspots), `hotspots deve ser array`);
  assert.equal(exemplo.hotspots.length, exemplo.count, `count deve bater com hotspots.length`);
});

test('M1: exemplos carregam apenas campos declarados no schema (sem campos extras)', () => {
  for (const nome of NOVOS) {
    const schema = JSON.parse(fs.readFileSync(path.join(CONTRACTS, `${nome}.json`), 'utf8'));
    const exemplo = JSON.parse(fs.readFileSync(path.join(CONTRACTS, 'examples', `${nome}.example.json`), 'utf8'));
    const props = new Set(Object.keys(schema.properties || {}));
    for (const chave of Object.keys(exemplo)) {
      assert.ok(props.has(chave) || chave === '$schema' || chave === '$id', `${nome}: campo nao declarado no schema: ${chave}`);
    }
    for (const req of schema.required || []) {
      assert.ok(req in exemplo, `${nome}: campo obrigatorio ausente no exemplo: ${req}`);
    }
  }
});
