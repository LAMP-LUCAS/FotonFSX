/*
 * sources.test.mjs — testes do catalogo de fontes (sources-catalog.js) e da
 * superficie de dados por tras dos novos paineis da Fase D (historico de
 * series e filtros aplicados ao stream). Carrega sources-catalog.js como UMD,
 * sem navegador.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const localRequire = createRequire(import.meta.url);
const catalog = localRequire('../../js/sources-catalog.js');

test('catalogo expoe 27 declaracoes (21 ativas + 6 diferidas)', () => {
  assert.equal(catalog.allSources().length, 27);
  assert.equal(catalog.sources.length, 21);
  assert.equal(catalog.deferred.length, 6);
  assert.equal(catalog.ids().length, 27);
});

test('catalogo.get resolve fonte por id e devolve null para inexistente', () => {
  assert.equal(catalog.get('wx-metar-primary'), null, 'wx-metar-primary e instance_id do shell, nao id de catalogo');
  const metar = catalog.get('awc-metar');
  assert.ok(metar, 'awc-metar existe');
  assert.equal(metar.label, 'NOAA AWC METAR');
  assert.equal(catalog.get('nao-existe'), null);
});

test('contractFor mapeia capability para contrato v1', () => {
  const opensky = catalog.get('opensky');
  assert.equal(catalog.contractFor(opensky), 'traffic.state.v1');
  const aq = catalog.get('openmeteo-aq');
  assert.equal(catalog.contractFor(aq), 'airquality.state.v1');
  assert.equal(catalog.contractFor(null), null);
});

test('defaultsFor devolve todas as chaves de ui_schema com seus defaults', () => {
  const d = catalog.defaultsFor('awc-metar');
  assert.equal(d.station, 'SBGR');
  assert.equal(d.poll_s, 300);
  assert.equal(d.fields, 'raw,flight_category,wind_dir,wind_kt,visibility_sm,temp_c,dewpoint_c,qnh_hpa');
  const sd = catalog.defaultsFor('sdr-local');
  assert.equal(sd.base_url, 'http://localhost:8080/data/aircraft.json');
  assert.equal(sd.radius_nm, 60);
});

test('ui_schema agrupa campos em request/budget/payload/filtro/qualidade', () => {
  const traffic = catalog.get('traffic.opensky') || catalog.get('opensky');
  const groups = {};
  (traffic.ui || []).forEach(function(f){ const g = f.group || 'config'; (groups[g] = groups[g] || []).push(f.key); });
  assert.ok(groups.filtro.includes('callsign_filter'), 'callsign_filter eh grupo filtro');
  assert.ok(groups.filtro.includes('min_alt_ft') || groups.filtro.includes('max_alt_ft'), 'altura eh filtro');
  assert.ok(groups.payload.includes('fields'), 'fields eh grupo payload');
  assert.ok(groups.request.includes('radius_nm'), 'radius_nm eh grupo request');
});

test('secretRef aparece apenas como configurado/nao configurado, nunca valor em claro', () => {
  const opensky = catalog.get('opensky');
  const secretFields = (opensky.ui || []).filter(function(f){ return f.secret === true; });
  assert.ok(secretFields.length > 0, 'opensky tem campos secretRef');
  secretFields.forEach(function(f){
    assert.equal(f.masked, true);
    assert.equal(f.defaultValue, '');
  });
  const checkwx = catalog.get('checkwx');
  const cx = (checkwx.ui || []).filter(function(f){ return f.secret === true; });
  assert.equal(cx.length, 1);
});

test('mergePublished incorpora publicacoes sem remover fontes do registry', () => {
  const base = catalog.allSources().length;
  const merged = catalog.mergePublished([{ id: 'awc-metar', label: 'NOAA AWC METAR (atualizado)', provenance: 'relay:source.type.v1' }]);
  assert.equal(merged.length, base, 'nao duplica fontes existentes');
  const atualizado = merged.find(function(s){ return s.id === 'awc-metar'; });
  assert.equal(atualizado.label, 'NOAA AWC METAR (atualizado)');
  const nova = catalog.mergePublished([{ id: 'fonte-externa-teste', label: 'Externa', provenance: 'relay:source.type.v1' }]);
  assert.equal(nova.length, base + 1, 'adiciona fonte publicada nova');
});
