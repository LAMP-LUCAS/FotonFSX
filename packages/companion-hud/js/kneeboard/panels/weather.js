/*
 * panels/weather.js — M2.1: clima externo (METAR/Open-Meteo) no kneeboard.
 *
 * Registro por convenção: o loader injeta este arquivo sem editar
 * `index.html`. O domínio vive em `js/weather/engine.js` (puro, validado por
 * `HUD_VALIDATORS`); aqui só existe DOM: montar, pedir `presence` ao feed e
 * escrever texto — nunca `innerHTML` em laço de render.
 *
 * Regras duras:
 *  - proveniência LIVE | OFFLINE sempre visível ao lado do estado;
 *  - payload inválido ou presença ausente não renderizam números: SEM FONTE;
 *  - dado stale/degradado continua visível, porém com banner e razão nomeada.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/weather] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var DEPS = ['js/weather/engine.js'];
  var FEED_STALE_MS = 180 * 1000;

  var refs = {};
  var engine = null;
  var loading = false;

  function ensureStylesheet() {
    if (document.querySelector('link[data-layers-css="1"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'css/layers.css';
    link.setAttribute('data-layers-css', '1');
    (document.head || document.documentElement).appendChild(link);
  }

  function loadDeps(done) {
    if (loading) return;
    loading = true;
    var index = 0;
    function next() {
      if (index >= DEPS.length) { done(); return; }
      var src = DEPS[index++];
      var script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.onload = next;
      script.onerror = function () {
        console.error('[kneeboard/weather] falha ao carregar ' + src);
        next();
      };
      (document.head || document.documentElement).appendChild(script);
    }
    next();
  }

  function ensureRuntime() {
    if (engine) return true;
    if (!window.HUD_WEATHER_ENGINE || typeof window.HUD_WEATHER_ENGINE.create !== 'function') return false;
    engine = window.HUD_WEATHER_ENGINE.create({ validators: window.HUD_VALIDATORS });
    if (KB.refresh) KB.refresh();
    return true;
  }

  function fieldEl(key) {
    return refs.fields[key] || null;
  }

  function applyFields(fields) {
    var key;
    for (key in refs.fields) {
      if (Object.prototype.hasOwnProperty.call(refs.fields, key)) U.setText(refs.fields[key], '');
    }
    if (!Array.isArray(fields)) return;
    for (var i = 0; i < fields.length; i++) {
      U.setText(fieldEl(fields[i].key), fields[i].text);
    }
  }

  function setProvenance(prov) {
    var value = prov === 'LIVE' || prov === 'SIM' ? prov : 'OFFLINE';
    refs.root.setAttribute('data-wx-provenance', value);
    U.setText(refs.prov, value);
    refs.prov.className = 'kb-wx-prov kb-prov-' + value.toLowerCase();
  }

  function showWarn(text, kind) {
    refs.warn.style.display = '';
    refs.warn.className = 'kb-inline-warn is-' + kind;
    U.setText(refs.warn, text);
  }

  function hideWarn() {
    refs.warn.style.display = 'none';
    refs.warn.className = 'kb-inline-warn';
    U.setText(refs.warn, '');
  }

  function computeView(ctx) {
    if (!engine) {
      return {
        status: 'degraded',
        reason: 'módulo de clima carregando…',
        meta: 'fonte: weather.state.v1',
        data: null
      };
    }
    var presence = ctx.feed.presence('weather.state', {
      label: 'weather.state.v1',
      graceMs: 8000,
      maxAgeMs: FEED_STALE_MS
    });
    return engine.computeView({ presence: presence, now: ctx.now });
  }

  function render(view) {
    var d = view.data;
    refs.root.classList.toggle('is-empty', !d);

    if (view.status === 'absent') {
      setProvenance('OFFLINE');
      U.setText(refs.station, 'SEM FONTE');
      U.setText(refs.cat, '—');
      U.setText(refs.raw, 'Nenhum METAR exibido — weather.state.v1 ausente.');
      applyFields([]);
      U.setText(refs.source, '');
      showWarn('SEM FONTE — ' + (view.reason || 'weather.state.v1 ausente no relay') + '. Nenhum dado antigo é mostrado como fresco.', 'absent');
      return;
    }

    if (!d) {
      setProvenance('OFFLINE');
      U.setText(refs.station, 'aguardando…');
      U.setText(refs.cat, '—');
      U.setText(refs.raw, view.reason || 'aguardando weather.state.v1 no relay');
      applyFields([]);
      U.setText(refs.source, '');
      showWarn(view.reason || 'aguardando weather.state.v1 no relay', 'degraded');
      return;
    }

    setProvenance(d.provenance);
    applyFields(d.fields);
    if (!d.metar) U.setText(refs.raw, 'METAR sem texto bruto');
    if (d.legacy) U.setText(refs.source, d.source + ' · contrato legado');

    if (view.status === 'degraded') {
      showWarn('DEGRADADO — ' + (view.reason || 'fonte degradada') + '. Valores marcados como último dado conhecido.', 'degraded');
    } else {
      hideWarn();
    }
  }

  function gridRow(label, key) {
    var row = U.el('div', 'kb-wx-row');
    row.appendChild(U.el('span', 'kb-wx-label', label));
    var value = U.el('span', 'kb-wx-value', '—');
    value.setAttribute('data-wx-field', key);
    refs.fields[key] = value;
    row.appendChild(value);
    return row;
  }

  KB.registerPanel({
    id: 'weather',
    title: 'Clima externo (METAR)',
    order: 20,
    mount: function (body) {
      ensureStylesheet();

      var root = U.el('div', 'kb-wx');
      root.setAttribute('data-wx-provenance', 'OFFLINE');
      refs.root = root;

      var top = U.el('div', 'kb-wx-top');
      refs.station = U.el('span', 'kb-wx-station', '--');
      refs.station.setAttribute('data-wx-field', 'station');
      refs.fields = { station: refs.station };

      var right = U.el('div', 'kb-wx-right');
      refs.cat = U.el('span', 'kb-wx-cat', '—');
      refs.cat.setAttribute('data-wx-field', 'flight_category');
      refs.fields.flight_category = refs.cat;
      refs.prov = U.el('span', 'kb-wx-prov kb-prov-offline', 'OFFLINE');
      refs.prov.setAttribute('data-wx-prov', '');
      right.appendChild(refs.cat);
      right.appendChild(refs.prov);

      top.appendChild(refs.station);
      top.appendChild(right);

      refs.raw = U.el('pre', 'kb-wx-raw', '—');
      refs.raw.setAttribute('data-wx-field', 'metar');
      refs.fields.metar = refs.raw;

      var grid = U.el('div', 'kb-wx-grid');
      grid.appendChild(gridRow('VENTO', 'wind'));
      grid.appendChild(gridRow('QNH', 'altimeter'));

      refs.source = U.el('div', 'kb-wx-source', '');
      refs.source.setAttribute('data-wx-field', 'source');
      refs.fields.source = refs.source;

      refs.warn = U.el('div', 'kb-inline-warn');
      refs.warn.style.display = 'none';

      root.appendChild(top);
      root.appendChild(refs.raw);
      root.appendChild(grid);
      root.appendChild(refs.source);
      root.appendChild(refs.warn);
      body.appendChild(root);

      loadDeps(function () {
        ensureRuntime();
        if (KB.refresh) KB.refresh();
      });
    },
    computeView: computeView,
    render: render
  });
})();
