/*
 * hud-e-visual.test.mjs — Fase E (Lane H-E): validação dos recursos de UI
 * do companion-hud: subset funcional por probe_status, parecer por fonte
 * (source.probe.v1), esteira de fallback visível (cap.chain/active) e
 * camadas de enriquecimento (satélite/OSM base + elevação, queimadas, METAR,
 * tráfego). Carrega sources-catalog.js (UMD) e validators.js (via vm) sem
 * navegador.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const localRequire = createRequire(import.meta.url);
const catalog = localRequire('../../js/sources-catalog.js');

// ---- validators (source.probe.v1) ----
const validatorSource = readFileSync(resolve(here, '../../js/core/validators.js'), 'utf8');
const sandbox = { console: { error() {}, warn() {}, info() {}, log() {} }, window: {} };
sandbox.window = sandbox;
runInNewContext(validatorSource, sandbox, { filename: 'validators.js' });
const V = sandbox.HUD_VALIDATORS || sandbox.api;

const PROBE_OK = {
  version: 'v1', type: 'source.probe.v1', ts_utc: '2026-12-08T12:00:00Z',
  source_id: 'src-noaa-tgftp', capability: 'weather.state',
  state: 'ok', resposta: '200 OK shape-confirmed',
  timestamp: '2026-12-08T12:00:00Z', rate_limit_remaining: 119, rate_limit_limit: 120,
  latency_ms: 85, parecer: 'fonte saudável, dentro da cota', reason: null
};
const PROBE_AUTH = {
  version: 'v1', type: 'source.probe.v1', ts_utc: '2026-12-08T12:00:00Z',
  source_id: 'src-checkwx', capability: 'weather.state',
  state: 'auth-required', resposta: '401 Unauthorized',
  timestamp: '2026-12-08T12:00:00Z', rate_limit_remaining: 0, rate_limit_limit: 50,
  latency_ms: 120, parecer: 'chave de API necessária', reason: '401 no-key contract'
};

test('validador aceita source.probe.v1 completo (parecer por fonte)', () => {
  const r = V.validateTopic('source.probe.v1', PROBE_OK);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.topic, 'source.probe');
});
test('validador aceita source.probe.v1 com estado auth-required', () => {
  const r = V.validateTopic('source.probe.v1', PROBE_AUTH);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});
test('validador rejeita source.probe.v1 sem campo obrigatório', () => {
  const bad = { ...PROBE_OK }; delete bad.resposta;
  const r = V.validateTopic('source.probe.v1', bad);
  assert.equal(r.ok, false);
});
test('canonicalTopic resolve source.probe e source.probe.v1', () => {
  assert.equal(V.canonicalTopic('source.probe'), 'source.probe');
  assert.equal(V.canonicalTopic('source.probe.v1'), 'source.probe');
  assert.equal(V.canonicalTopic('desconhecido'), null);
});

// ---- subset funcional por probe_status (catalogo) ----
function probeStatusOk(src){
  const ps = src && src.probeStatus; if(!ps) return true;
  const st = String(ps.status||'').toLowerCase();
  return st==='200' || st==='ok' || st==='';
}
const all = catalog.allSources();
const active = catalog.sources;
const deferred = catalog.deferred;

test('catalogo tem 27 fontes (21 ativas + 6 diferidas)', () => {
  assert.equal(all.length, 27);
  assert.equal(active.length, 21);
  assert.equal(deferred.length, 6);
});
test('fontes com probe_status 200/ok são habilitadas por padrão (subset funcional)', () => {
  const enabled = active.filter(probeStatusOk);
  const disabled = active.filter(function(s){ return !probeStatusOk(s); });
  // subset funcional: todas as fontes com probe_status 200/ok (ou fontes locais/sem probe remoto)
  const expected = ['adsbfi','aws-terrain','celestrak','earth-search','firms-wms',
    'gibs','noaa-tgftp','openmeteo-aq','openmeteo-current','openmeteo-pressure',
    'rainviewer','sdr-local','srtm-local'];
  const enabledIds = enabled.map(function(s){ return s.id; }).sort();
  expected.sort();
  assert.deepEqual(enabledIds, expected, 'subset funcional deve corresponder ao esperado');
  assert.ok(disabled.length > 0, 'deve haver fontes desabilitadas (estado honesto)');
  // fontes desabilitadas devem ter estado honesto (401/400/inconclusive)
  disabled.forEach(function(s){
    const st = String(s.probeStatus.status||'').toLowerCase();
    assert.ok(st==='401'||st==='400'||st==='inconclusive'||st==='',
      s.id + ' tem estado honesto: ' + st);
  });
});
test('fontes diferidas aparecem como declarado_sem_runtime', () => {
  deferred.forEach(function(s){
    assert.equal(s.deferred, true);
    assert.equal(s.status, 'deferred');
  });
});
test('todas as fontes ativas têm probeStatus declarado (sem dado fabricado)', () => {
  active.forEach(function(s){
    assert.ok(s.probeStatus, s.id + ' deve ter probeStatus declarado');
  });
});

// ---- esteira de fallback visível (cap.chain / active) ----
test('schema sources.health.v1 suporta cadeia de fallback (chain/active)', () => {
  const health = {
    version: 'v1', type: 'sources.health.v1', ts_utc: '2026-12-08T12:00:00Z',
    source_id: 'traffic', capability: 'traffic.state',
    chain: ['src-adsbfi','src-opensky','src-sdr-local'],
    active: 'src-adsbfi',
    state: 'ok', latency_ms: 45, reason: 'primaria adsbfi ao vivo'
  };
  const r = V.validateTopic('sources.health.v1', health);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(health.chain, ['src-adsbfi','src-opensky','src-sdr-local']);
  assert.equal(health.active, 'src-adsbfi');
});
test('quota.event.v1 expõe rate limit restante', () => {
  const quota = {
    version: 'v1', type: 'quota.event.v1', ts_utc: '2026-12-08T12:00:00Z',
    source_id: 'src-opensky', capability: 'traffic.state',
    kind: 'warn', remaining: 42, limit: 400, ratio: 0.105,
    action: 'reduzir poll', detail: 'cota anonima próxima do esgotamento'
  };
  const r = V.validateTopic('quota.event.v1', quota);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(quota.remaining, 42);
  assert.equal(quota.limit, 400);
});

// ---- camadas de enriquecimento (prefs/defaults) ----
test('camadas de enriquecimento incluem satélite como base e camadas graduais', () => {
  // As camadas são definidas em buildLayerList; validamos a presença esperada
  // através do módulo de prefs injetado (simulado). Aqui verificamos que o
  // catalogo provê as fontes que alimentam cada camada.
  const byCap = {};
  all.forEach(function(s){ (s.cap||[]).forEach(function(c){ (byCap[c]=byCap[c]||[]).push(s.id); }); });
  assert.ok(byCap['imagery.truecolor'].includes('gibs'), 'GIBS = satélite verdadeiro');
  assert.ok(byCap['terrain.elevation'].includes('aws-terrain'), 'AWS terrain = elevação');
  assert.ok(byCap['terrain.elevation'].includes('srtm-local'), 'SRTM local = elevação offline');
  assert.ok(byCap['fires.hotspots'].includes('firms-wms'), 'FIRMS WMS = queimadas');
  assert.ok(byCap['wx.observation'].includes('noaa-tgftp'), 'NOAA TGFTP = METAR');
  assert.ok(byCap['traffic.vectors'].includes('opensky'), 'OpenSky = tráfego');
  assert.ok(byCap['satellite.catalog'].includes('earth-search'), 'Earth Search = catálogo satélite');
});

// ---- segredo nunca em claro ----
test('secretRef aparece apenas como configurado/nao configurado, nunca valor em claro', () => {
  const opensky = catalog.get('opensky');
  const secretFields = (opensky.ui||[]).filter(function(f){ return f.secret === true; });
  secretFields.forEach(function(f){
    assert.equal(f.masked, true);
    assert.equal(f.defaultValue, '');
  });
});
