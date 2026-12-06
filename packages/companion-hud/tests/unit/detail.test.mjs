/*
 * detail.test.mjs — testes do painel de detalhes unificado (N3).
 * Carrega core.js, detail.js e main.js em contexto vm, sem navegador,
 * seguindo o padrão de core.test.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(resolve(here, '../../js/core.js'), 'utf8');
const detailSource = readFileSync(resolve(here, '../../js/detail.js'), 'utf8');
const mainSource = readFileSync(resolve(here, '../../js/main.js'), 'utf8');

function makeDocument(readyState = 'loading') {
  const scripts = [];
  return {
    readyState,
    listeners: {},
    scripts,
    addEventListener(type, handler) {
      (this.listeners[type] || (this.listeners[type] = [])).push(handler);
    },
    removeEventListener() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
    getElementById() { return null; },
    createElement(tag) {
      const node = {
        tagName: String(tag).toUpperCase(),
        attrs: {},
        src: '',
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        appendChild() {},
        addEventListener() {},
        removeAttribute(k) { delete this.attrs[k]; }
      };
      if (String(tag).toLowerCase() === 'script') scripts.push(node);
      return node;
    },
    head: { appendChild() {} },
    body: null
  };
}

function makeDetailRuntime(readyState = 'loading') {
  const errors = [];
  const logs = [];
  const sandbox = {
    console: {
      error: (...args) => errors.push(args.map(String).join(' ')),
      warn: (...args) => logs.push(args.map(String).join(' ')),
      info: () => {},
      log: () => {}
    },
    document: makeDocument(readyState),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  sandbox.window = sandbox;
  runInNewContext(coreSource, sandbox, { filename: 'core.js' });
  runInNewContext(detailSource, sandbox, { filename: 'detail.js' });
  return { sandbox, FOTON: sandbox.FOTON, errors, logs };
}

function feedWith(topic, payload, options = {}) {
  return {
    presence(name) {
      if (name !== topic) {
        return { status: 'absent', reason: 'tópico não publicado', entry: null, ageMs: null };
      }
      if (options.absent) {
        return { status: 'absent', reason: 'sem feed', entry: null, ageMs: null };
      }
      return {
        status: options.status || 'ok',
        reason: options.reason || null,
        ageMs: options.ageMs === undefined ? 1000 : options.ageMs,
        entry: { payload, source: options.source || 'test-svc', receivedAt: Date.now() }
      };
    },
    get() { return null; }
  };
}

const POSITION = {
  available: true,
  status: 'ok',
  reason: null,
  lat: -23.4356,
  lon: -46.4731,
  altFt: 3500,
  hdg: 95,
  ageMs: 100
};

const TRAFFIC_PAYLOAD = {
  source: 'opensky',
  radius_nm: 40,
  aircraft: [
    { callsign: 'AZU4650', lat: -23.42, lon: -46.45, alt_ft: 6450, gs_kts: 220, hdg_deg: 211 },
    { callsign: 'TAM3562', lat: -23.45, lon: -46.49, alt_ft: 13750, gs_kts: 310, hdg_deg: 351 }
  ]
};

function weatherPayload(observedAt) {
  return {
    source: 'aviationweather',
    stations: [
      {
        icao: 'SBGR',
        name: 'Guarulhos',
        lat: -23.4356,
        lon: -46.4731,
        raw: 'SBGR 052100Z 09008KT 9999 SCT030 24/18 Q1015',
        observed_at: observedAt,
        temp_c: 24,
        dewpoint_c: 18,
        wind: '09008KT',
        qnh: 1015,
        flight_category: 'VFR'
      }
    ]
  };
}

const SDR_PAYLOAD = {
  source: 'sdr-svc',
  streams: [
    {
      id: 'sbgr-twr',
      name: 'SBGR Tower',
      airport: 'SBGR',
      frequency_khz: 118100,
      url: 'https://example.test/sbgr-tower.mp3',
      type: 'mp3',
      verified: true
    }
  ]
};

test('registra o componente detail no contrato view-render/v1', () => {
  const { FOTON } = makeDetailRuntime();
  const detail = FOTON.get('detail');
  assert.ok(detail, 'módulo detail registrado');
  assert.equal(detail.contract, 'view-render/v1');
  assert.equal(typeof detail.computeView, 'function');
  assert.equal(typeof detail.render, 'function');
  assert.equal(detail.isOpen(), false);
});

test('computeView de tráfego deriva aeronave, relativo e status ok', () => {
  const { FOTON } = makeDetailRuntime();
  const now = Date.now();
  const view = FOTON.get('detail').computeView({
    now,
    target: { kind: 'traffic', callsign: 'azu4650' },
    position: POSITION,
    feed: feedWith('traffic.state', TRAFFIC_PAYLOAD)
  });

  assert.equal(view.status, 'ok');
  assert.equal(view.data.kind, 'traffic');
  assert.equal(view.data.callsign, 'AZU4650');
  assert.equal(view.data.aircraft.altFt, 6450);
  assert.ok(view.data.relative.nm > 0);
  assert.ok(view.data.relative.brg >= 0 && view.data.relative.brg <= 360);
  assert.equal(view.data.relative.altDiff, 2950);
  assert.match(view.meta, /opensky/);
});

test('computeView de tráfego sem feed retorna absent com razão', () => {
  const { FOTON } = makeDetailRuntime();
  const view = FOTON.get('detail').computeView({
    target: { kind: 'traffic', callsign: 'AZU4650' },
    position: POSITION,
    feed: feedWith('traffic.state', TRAFFIC_PAYLOAD, { absent: true })
  });
  assert.equal(view.status, 'absent');
  assert.match(view.reason, /sem feed/);
  assert.equal(view.data.aircraft, null);
});

test('computeView de tráfego com aeronave fora do contrato retorna absent', () => {
  const { FOTON } = makeDetailRuntime();
  const view = FOTON.get('detail').computeView({
    target: { kind: 'traffic', callsign: 'GLO9999' },
    position: POSITION,
    feed: feedWith('traffic.state', TRAFFIC_PAYLOAD)
  });
  assert.equal(view.status, 'absent');
  assert.match(view.reason, /GLO9999/);
});

test('computeView de METAR expõe texto bruto e campos quando fresco', () => {
  const { FOTON } = makeDetailRuntime();
  const now = Date.now();
  const view = FOTON.get('detail').computeView({
    now,
    target: { kind: 'weather', icao: 'SBGR' },
    position: POSITION,
    feed: feedWith('weather.state', weatherPayload(new Date(now - 60 * 1000).toISOString()))
  });

  assert.equal(view.status, 'ok');
  assert.equal(view.data.icao, 'SBGR');
  assert.match(view.data.raw, /SBGR 052100Z/);
  assert.equal(view.data.temp, 24);
  assert.match(view.meta, /primária/);
});

test('computeView de METAR stale degrada e nomeia a razão', () => {
  const { FOTON } = makeDetailRuntime();
  const now = Date.now();
  const view = FOTON.get('detail').computeView({
    now,
    target: { kind: 'weather', icao: 'SBGR' },
    position: POSITION,
    feed: feedWith('weather.state', weatherPayload(new Date(now - 3 * 60 * 60 * 1000).toISOString()))
  });

  assert.equal(view.status, 'degraded');
  assert.match(view.reason, /stale/);
});

test('computeView de SDR expõe catálogo acionável sem inventar controles', () => {
  const { FOTON } = makeDetailRuntime();
  const view = FOTON.get('detail').computeView({
    target: { kind: 'sdr' },
    position: POSITION,
    feed: feedWith('sdr.monitor', SDR_PAYLOAD)
  });

  assert.equal(view.status, 'ok');
  assert.equal(view.data.stream.name, 'SBGR Tower');
  assert.equal(view.data.stream.frequency, 118.1);
  assert.equal(view.data.streams, 1);
});

test('computeView de SDR sem URL acionável retorna absent com razão', () => {
  const { FOTON } = makeDetailRuntime();
  const view = FOTON.get('detail').computeView({
    target: { kind: 'sdr' },
    position: POSITION,
    feed: feedWith('sdr.monitor', {
      source: 'sdr-svc',
      streams: [{ id: 'html-only', name: 'Provedor HTML', url: 'javascript:alert(1)', type: 'html' }]
    })
  });

  assert.equal(view.status, 'absent');
  assert.match(view.reason, /sem URL http/);
});

test('computeView de alvo desconhecido e contexto inválido não lançam', () => {
  const { FOTON } = makeDetailRuntime();
  const detail = FOTON.get('detail');
  const unknown = detail.computeView({ target: { kind: 'basemap' }, feed: null });
  assert.equal(unknown.status, 'absent');
  assert.match(unknown.reason, /nenhum detalhe N3/);

  const empty = detail.computeView(null);
  assert.equal(empty.status, 'absent');
  assert.equal(typeof detail.render, 'function');
  assert.doesNotThrow(() => detail.render({ status: 'absent', reason: 'x', meta: '', data: null }));
});

test('parseTarget aceita os formatos usados por detail:open', () => {
  const { FOTON } = makeDetailRuntime();
  const parse = FOTON.get('detail').parseTarget;
  assert.equal(parse('traffic:AZU4650').kind, 'traffic');
  assert.equal(parse('traffic:AZU4650').callsign, 'AZU4650');
  assert.equal(parse('weather:SBGR').kind, 'weather');
  assert.equal(parse('weather:SBGR').icao, 'SBGR');
  assert.equal(parse('sdr:sbgr-twr').streamId, 'sbgr-twr');
  assert.equal(parse('weather').kind, 'weather');
  assert.equal(parse('basemap').kind, 'panel');
  assert.equal(parse(null).kind, 'none');
});

test('render aceita view normalizada sem drawer montado', () => {
  const { FOTON } = makeDetailRuntime();
  const detail = FOTON.get('detail');
  const returned = detail.render({ status: 'ok', reason: null, meta: 'meta', data: { kind: 'traffic' } });
  assert.equal(returned.status, 'ok');
});

function makeMainRuntime(readyState = 'loading') {
  const errors = [];
  const logs = [];
  const infos = [];
  const calls = [];
  const appended = [];
  const document = makeDocument(readyState);
  document.head.appendChild = (node) => appended.push(node);

  const sandbox = {
    console: {
      error: (...args) => errors.push(args.map(String).join(' ')),
      warn: (...args) => logs.push(args.map(String).join(' ')),
      info: (...args) => infos.push(args.map(String).join(' ')),
      log: () => {}
    },
    document,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  sandbox.window = sandbox;
  runInNewContext(coreSource, sandbox, { filename: 'core.js' });

  sandbox.FOTON.register('ws', {
    connect() { calls.push('connect'); },
    getStatus() { return { state: 'DESCONECTADO' }; }
  });
  sandbox.FOTON.register('map', {
    setFollow() {},
    getFollow() { return false; },
    setZoom(value) { calls.push(['zoom', value]); },
    zoomIn() {},
    zoomOut() {},
    setLayer() {},
    setShowRings() {},
    getShowRings() { return false; },
    setShowTraffic() {},
    getShowTraffic() { return false; }
  });

  runInNewContext(mainSource, sandbox, { filename: 'main.js' });
  return { sandbox, FOTON: sandbox.FOTON, errors, logs, infos, calls, appended, document };
}

function fakeNode(action, arg) {
  const attrs = { 'data-action': action };
  if (arg !== undefined) attrs['data-action-arg'] = arg;
  return {
    getAttribute(key) { return Object.prototype.hasOwnProperty.call(attrs, key) ? attrs[key] : null; },
    setAttribute(key, value) { attrs[key] = value; },
    removeAttribute(key) { delete attrs[key]; },
    addEventListener(type, handler) {
      assert.equal(type, 'click');
      this.handler = handler;
    }
  };
}

test('main.js registra detail:open e detail:close sem alterar map:zoom', () => {
  const { FOTON, calls } = makeMainRuntime('loading');
  const opened = [];
  const closed = [];
  FOTON.register('detail', {
    open(target, trigger) { opened.push([target, trigger]); },
    close() { closed.push(true); }
  });

  const openNode = fakeNode('detail:open', 'weather:SBGR');
  FOTON.bindActions({ querySelectorAll: () => [openNode] });
  openNode.handler({});
  assert.deepEqual(opened[0][0], 'weather:SBGR');
  assert.equal(opened[0][1], openNode);

  const closeNode = fakeNode('detail:close');
  FOTON.bindActions({ querySelectorAll: () => [closeNode] });
  closeNode.handler({});
  assert.equal(closed.length, 1);

  const zoomNode = fakeNode('map:zoom', '14');
  FOTON.bindActions({ querySelectorAll: () => [zoomNode] });
  zoomNode.handler({});
  assert.deepEqual(calls.find((call) => Array.isArray(call)), ['zoom', 14]);
});

test('main.js carrega js/detail.js dinamicamente quando o DOM está pronto', () => {
  const { appended, calls, document } = makeMainRuntime('complete');
  assert.equal(calls.includes('connect'), true);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, 'js/detail.js');
  assert.equal(appended[0].getAttribute('data-detail-module'), '1');
  assert.equal(document.scripts.length, 1);
});
