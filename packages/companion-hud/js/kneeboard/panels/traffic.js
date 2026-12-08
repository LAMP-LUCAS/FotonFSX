/*
 * panels/traffic.js — M2.1: tráfego externo ao redor da posição própria.
 *
 * Registro por convenção (loader injeta sem editar `index.html`). O domínio
 * vive em `js/traffic/engine.js` (puro, validado por `HUD_VALIDATORS`); aqui
 * só existe DOM e a ponte read-only com `HUD_MAP.setTraffic/setTrafficFilter`.
 *
 * Regras duras:
 *  - ZERO aeronaves com feed ok é diferente de SEM FEED; sem contrato não há
 *    lista nem marcadores;
 *  - proveniência LIVE | OFFLINE sempre visível;
 *  - data stale/degradada continua visível com banner e marcadores esmaecidos;
 *  - nada de `innerHTML` em laço de render: nós criados e texto atualizado.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/traffic] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var DEPS = ['js/traffic/engine.js'];
  var FEED_STALE_MS = 30 * 1000;
  var MAX_ROWS = 1;

  var refs = {};
  var engine = null;
  var loading = false;
  var lastListSignature = '';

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
        console.error('[kneeboard/traffic] falha ao carregar ' + src);
        next();
      };
      (document.head || document.documentElement).appendChild(script);
    }
    next();
  }

  function ensureRuntime() {
    if (engine) return true;
    if (!window.HUD_TRAFFIC_ENGINE || typeof window.HUD_TRAFFIC_ENGINE.create !== 'function') return false;
    engine = window.HUD_TRAFFIC_ENGINE.create({ validators: window.HUD_VALIDATORS });
    if (KB.refresh) KB.refresh();
    return true;
  }

  function setProvenance(prov) {
    var value = prov === 'LIVE' || prov === 'SIM' ? prov : 'OFFLINE';
    refs.root.setAttribute('data-tr-provenance', value);
    U.setText(refs.prov, value);
    refs.prov.className = 'kb-tr-prov kb-prov-' + value.toLowerCase();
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
        reason: 'módulo de tráfego carregando…',
        meta: 'fonte: traffic.state.v1',
        data: null
      };
    }
    var presence = ctx.feed.presence('traffic.state', {
      label: 'traffic.state.v1',
      graceMs: 8000,
      maxAgeMs: FEED_STALE_MS
    });
    return engine.computeView({ presence: presence, position: ctx.position, now: ctx.now });
  }

  function fieldLookup(fields) {
    var map = Object.create(null);
    if (!Array.isArray(fields)) return map;
    for (var i = 0; i < fields.length; i++) {
      if (fields[i] && typeof fields[i].key === 'string') map[fields[i].key] = fields[i].text;
    }
    return map;
  }

  function renderMarkers(view) {
    if (!window.HUD_MAP || typeof window.HUD_MAP.setTraffic !== 'function') return;
    var d = view.data;
    var list = d && Array.isArray(d.aircraft) ? d.aircraft : [];
    var stale = !!(d && (d.stale || d.legacy || view.status === 'degraded'));
    window.HUD_MAP.setTraffic(list, stale);
  }

  function renderRows(d, q) {
    var cfg = window.FOTON_SETTINGS || {};
    var maxNm = Number(cfg.trafficRadiusNm);
    var maxAlt = Number(cfg.trafficAltMaxFt);
    var base = d.aircraft;
    if (Number.isFinite(maxNm) && maxNm > 0) {
      base = base.filter(function (item) {
        return !(typeof item.distanceNm === 'number' && isFinite(item.distanceNm)) || item.distanceNm <= maxNm;
      });
    }
    if (Number.isFinite(maxAlt) && maxAlt > 0) {
      base = base.filter(function (item) {
        return !(typeof item.altFt === 'number' && isFinite(item.altFt)) || item.altFt <= maxAlt;
      });
    }
    var filtered = q
      ? base.filter(function (item) {
        return String(item.callsign || '').toUpperCase().indexOf(q) !== -1 ||
          String(item.icao24 || '').toUpperCase().indexOf(q) !== -1;
      })
      : base;
    var show = filtered.slice(0, MAX_ROWS);
    var fields = fieldLookup(d.fields);
    var sig = q + '|' + d.count + '|' + show.map(function (item) {
      return (item.icao24 || '') + ':' + (item.callsign || '') + ':' + (item.distanceNm || '') + ':' + (item.altFt || '');
    }).join(',');

    if (sig === lastListSignature) return;
    lastListSignature = sig;
    U.clear(refs.list);

    for (var i = 0; i < show.length; i++) {
      var a = show[i];
      var baseIndex = d.aircraft.indexOf(a);
      var id = a.icao24 || ('idx' + (baseIndex >= 0 ? baseIndex : i));
      var row = U.el('div', 'kb-tr-row kb-tr-clickable');
      var cs = U.el('span', 'kb-tr-callsign', fields['ac.' + id + '.callsign'] || a.callsign || (a.icao24 || 'AC'));
      var parts = [];
      var dist = fields['ac.' + id + '.distance'];
      var alt = fields['ac.' + id + '.alt'];
      var gs = fields['ac.' + id + '.gs'];
      var hdg = fields['ac.' + id + '.hdg'];
      var ground = fields['ac.' + id + '.ground'];
      if (dist && dist !== '—') parts.push(dist);
      if (alt && alt !== '—') parts.push(alt);
      if (gs && gs !== '—') parts.push(gs);
      if (hdg && hdg !== '—') parts.push('HDG ' + hdg);
      if (ground === 'SOLO') parts.push('SOLO');
      var meta = U.el('span', 'kb-tr-meta', parts.join(' · '));
      row.appendChild(cs);
      row.appendChild(meta);
      (function (item) {
        row.addEventListener('click', function () {
          if (window.HUD_MAP && typeof window.HUD_MAP.focusOn === 'function' && item.lat !== null && item.lon !== null) {
            window.HUD_MAP.focusOn(item.lat, item.lon, item.callsign);
          }
        });
      })(a);
      refs.list.appendChild(row);
    }

    if (filtered.length > show.length) {
      refs.list.appendChild(U.el('div', 'kb-tr-more', '+ ' + (filtered.length - show.length) + ' aeronaves'));
    }
    if (!show.length) {
      refs.list.appendChild(U.el('div', 'kb-tr-more', q
        ? 'Nenhuma aeronave corresponde ao filtro.'
        : 'Nenhuma aeronave no raio — feed ok, contagem zero.'));
    }
  }

  function render(view) {
    var d = view.data;
    var q = refs.filterInput ? refs.filterInput.value.trim().toUpperCase() : '';
    refs.root.classList.toggle('is-empty', !d);

    if (view.status === 'absent') {
      setProvenance('OFFLINE');
      U.setText(refs.count, 'SEM FEED');
      U.setText(refs.mode, 'ausência de feed — não é zero tráfego');
      U.clear(refs.list);
      refs.list.appendChild(U.el('div', 'kb-tr-more', 'Contagem indisponível. Nenhuma aeronave é desenhada.'));
      lastListSignature = '';
      showWarn('SEM FEED — ' + (view.reason || 'traffic.state.v1 ausente') + '. Zero aeronaves só é exibido com feed ok.', 'absent');
      renderMarkers(view);
      return;
    }

    if (!d) {
      setProvenance('OFFLINE');
      U.setText(refs.count, 'aguardando…');
      U.setText(refs.mode, 'contrato traffic.state.v1');
      U.clear(refs.list);
      refs.list.appendChild(U.el('div', 'kb-tr-more', '—'));
      lastListSignature = '';
      showWarn(view.reason || 'aguardando traffic.state.v1 no relay', 'degraded');
      renderMarkers(view);
      return;
    }

    setProvenance(d.provenance);
    U.setText(refs.count, d.count + (d.count === 1 ? ' aeronave' : ' aeronaves'));
    if (d.count === 0) {
      U.setText(refs.mode, 'feed ok · zero no raio de ' + U.fmtNum(d.rangeNm, 0) + ' NM (zero é um dado válido)');
    } else {
      U.setText(refs.mode, 'no raio de ' + U.fmtNum(d.rangeNm, 0) + ' NM' +
        (d.stale ? ' · feed parado' : (d.legacy ? ' · contrato legado' : ' · feed ok')));
    }

    renderRows(d, q);

    if (view.status === 'degraded') {
      showWarn('DEGRADADO — ' + (view.reason || 'feed degradado') + '. Marcadores esmaecidos quando o feed está parado.', 'degraded');
    } else {
      hideWarn();
    }
    renderMarkers(view);
  }

  KB.registerPanel({
    id: 'traffic',
    title: 'Tráfego externo',
    order: 30,
    mount: function (body) {
      ensureStylesheet();

      var root = U.el('div', 'kb-tr');
      root.setAttribute('data-tr-provenance', 'OFFLINE');
      refs.root = root;

      var top = U.el('div', 'kb-tr-top');
      refs.count = U.el('span', 'kb-tr-count', '--');
      refs.mode = U.el('span', 'kb-tr-mode', 'aguardando contrato');
      refs.prov = U.el('span', 'kb-tr-prov kb-prov-offline', 'OFFLINE');
      refs.prov.setAttribute('data-tr-prov', '');
      top.appendChild(refs.count);
      top.appendChild(refs.mode);
      top.appendChild(refs.prov);

      refs.filterInput = document.createElement('input');
      refs.filterInput.type = 'search';
      refs.filterInput.className = 'kb-tr-filter';
      refs.filterInput.placeholder = 'Filtrar callsign (ex: AZU, TAM)...';
      refs.filterInput.addEventListener('input', function () {
        if (window.HUD_MAP && typeof window.HUD_MAP.setTrafficFilter === 'function') {
          window.HUD_MAP.setTrafficFilter(refs.filterInput.value);
        }
        if (KB.refresh) KB.refresh();
      });

      refs.list = U.el('div', 'kb-tr-list', '');
      refs.warn = U.el('div', 'kb-inline-warn');
      refs.warn.style.display = 'none';

      root.appendChild(top);
      root.appendChild(refs.filterInput);
      root.appendChild(refs.list);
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
