/*
 * core.test.mjs — testes do runtime FOTON (F0), sem navegador.
 * Carrega js/core.js em um contexto vm com window/document mínimos.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(resolve(here, '../../js/core.js'), 'utf8');

function makeRuntime(readyState = 'complete') {
  const errors = [];
  const logs = [];
  const sandbox = {
    console: {
      error: (...args) => errors.push(args.map(String).join(' ')),
      warn: (...args) => logs.push(args.map(String).join(' ')),
      info: () => {},
      log: () => {}
    },
    document: {
      readyState,
      addEventListener: () => {},
      querySelectorAll: () => []
    }
  };
  sandbox.window = sandbox;
  runInNewContext(coreSource, sandbox, { filename: 'core.js' });
  return { FOTON: sandbox.FOTON, errors, logs };
}

test('registro e injeção de dependências', () => {
  const { FOTON } = makeRuntime();
  const ws = { connect() {} };
  FOTON.register('ws', ws);
  assert.equal(FOTON.get('ws'), ws);
  assert.equal(FOTON.get('inexistente'), null);

  let injected = null;
  assert.equal(FOTON.use(['ws'], (dep) => { injected = dep; }), true);
  assert.equal(injected, ws);
  assert.equal(FOTON.use(['ws', 'missing'], () => {}), false);
});

test('barramento de eventos isola listeners que falham', () => {
  const { FOTON, errors } = makeRuntime();
  let seen = null;
  FOTON.on('ws:status', () => { throw new Error('boom'); });
  const off = FOTON.on('ws:status', (p) => { seen = p; });
  FOTON.emit('ws:status', { state: 'LIVE' });
  assert.deepEqual(seen, { state: 'LIVE' });
  assert.equal(errors.some((e) => e.includes('boom')), true);

  off();
  seen = null;
  FOTON.emit('ws:status', { state: 'REPLAY' });
  assert.equal(seen, null);
});

test('componente exige id, computeView e render', () => {
  const { FOTON } = makeRuntime();
  const valid = FOTON.component({ id: 'vas', computeView() {}, render() {} });
  assert.equal(valid.contract, 'view-render/v1');
  assert.throws(() => FOTON.component({ computeView() {}, render() {} }), /exige id/);
  assert.throws(() => FOTON.component({ id: 'x', render() {} }), /exige computeView/);
  assert.throws(() => FOTON.component({ id: 'x', computeView() {} }), /exige render/);
});

test('normalizeView usa o vocabulário ok | degraded | absent', () => {
  const { FOTON } = makeRuntime();
  assert.equal(FOTON.normalizeView(null).status, 'absent');
  assert.equal(FOTON.normalizeView({ status: 'estranho' }).status, 'absent');
  assert.equal(FOTON.normalizeView({ status: 'degraded', reason: 'stale' }).status, 'degraded');
});

test('bindActions liga data-action uma vez e injeta argumento', () => {
  const { FOTON, errors } = makeRuntime();
  const calls = [];
  FOTON.action('map:zoom', (arg) => calls.push(arg));

  function fakeNode(action, arg) {
    const attrs = { 'data-action': action };
    if (arg !== undefined) attrs['data-action-arg'] = arg;
    return {
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = v; },
      addEventListener(type, handler) {
        assert.equal(type, 'click');
        this.handler = handler;
      }
    };
  }

  const nodes = [fakeNode('map:zoom', '14'), fakeNode('nao-registrada')];
  const root = { querySelectorAll: () => nodes };
  assert.equal(FOTON.bindActions(root), 2);
  assert.equal(FOTON.bindActions(root), 0, 'bindActions é idempotente');

  nodes[0].handler({});
  nodes[1].handler({});
  assert.deepEqual(calls, ['14']);
  assert.equal(errors.some((e) => e.includes('nao-registrada')), true);
});

test('ready executa imediatamente quando o DOM já está pronto', () => {
  const { FOTON } = makeRuntime('complete');
  let called = false;
  FOTON.ready(() => { called = true; });
  assert.equal(called, true);
});
