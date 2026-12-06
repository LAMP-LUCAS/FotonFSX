/*
 * panels/basemap.js — M3.2: basemap ESRI World Imagery (tiles sem chave).
 *
 * Fonte: contrato `ortho.basemap` publicado pela Lane A.
 * Regra dura (L-W6): se o contrato não publicar um `url_template`, NÃO
 * inventamos tile nenhum — o painel degrada nomeando a fonte e o mapa OSM
 * da Onda 0 permanece visível por baixo.
 *
 * A camada é inserida dentro de #map entre os tiles OSM e a camada de
 * marcadores (SVG), então os marcadores do mapa continuam por cima.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/basemap] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var ZOOM = 13; // mesmo zoom fixo de js/map.js

  var layerEl = null;
  var activeTemplate = null;
  var activeName = null;
  var tileSize = 256;
  var tiles = {};             // key -> {img, status:'loading'|'ok'|'fail'}
  var visibleKeys = {};
  var lastCenter = null;
  var lastSize = { w: 0, h: 0 };

  var refs = {};
  var noticeEl = null;

  function ensureLayer() {
    if (layerEl) return layerEl;
    var mapEl = document.getElementById('map');
    if (!mapEl) return null;
    layerEl = U.el('div', 'kb-esri-layer');
    layerEl.style.zIndex = '2';
    layerEl.setAttribute('aria-hidden', 'true');
    var svg = mapEl.querySelector('svg');
    if (svg) mapEl.insertBefore(layerEl, svg);
    else mapEl.appendChild(layerEl);
    if (window.HUD_MAP && window.HUD_MAP.onViewChange && !layerEl._boundView) {
      layerEl._boundView = true;
      window.HUD_MAP.onViewChange(function (st) {
        if (!activeTemplate) return;
        updateLayer(st.center, { w: st.width, h: st.height });
      });
    }
    return layerEl;
  }

  function ensureNotice() {
    if (noticeEl && noticeEl.parentNode) return noticeEl;
    var mapEl = document.getElementById('map');
    if (!mapEl) return null;
    noticeEl = U.el('div', 'kb-map-notice');
    noticeEl.style.display = 'none';
    mapEl.appendChild(noticeEl);
    return noticeEl;
  }

  function setNotice(text, kind) {
    var node = ensureNotice();
    if (!node) return;
    if (!text) {
      node.style.display = 'none';
      node.className = 'kb-map-notice';
      return;
    }
    node.className = 'kb-map-notice is-' + kind;
    node.textContent = text;
    node.style.display = 'block';
  }

  function resetTiles() {
    if (layerEl) U.clear(layerEl);
    tiles = {};
    visibleKeys = {};
  }

  function setTemplate(template, size) {
    var nextSize = typeof size === 'number' && size > 0 ? size : 256;
    if (template === activeTemplate && nextSize === tileSize) return;
    activeTemplate = template;
    tileSize = nextSize;
    resetTiles();
  }

  function deactivate() {
    if (layerEl) layerEl.style.display = 'none';
  }

  function subdomainFor(template, x, y, subdomains) {
    if (template.indexOf('{s}') === -1) return template;
    var list = U.isArr(subdomains) && subdomains.length ? subdomains : ['a', 'b', 'c'];
    var s = list[(Math.abs(x) + Math.abs(y)) % list.length];
    return template.replace(/\{s\}/g, s);
  }

  function tileUrl(template, z, x, y, size, subdomains) {
    var t = subdomainFor(template, x, y, subdomains);
    return t
      .replace(/\{z\}/g, String(z))
      .replace(/\{x\}/g, String(x))
      .replace(/\{y\}/g, String(y))
      .replace(/\{size\}/g, String(size));
  }

  function createTile(key, src) {
    var img = document.createElement('img');
    img.className = 'kb-esri-tile';
    img.alt = '';
    img.decoding = 'async';
    img.loading = 'eager';
    var tile = { img: img, status: 'loading' };
    img.onload = function () {
      tile.status = 'ok';
      if (KB.refresh) KB.refresh();
    };
    img.onerror = function () {
      tile.status = 'fail';
      img.classList.add('is-failed');
      if (KB.refresh) KB.refresh();
    };
    img.src = src;
    tiles[key] = tile;
    layerEl.appendChild(img);
    return tile;
  }

  function worldPixel(lat, lon, z) {
    // Web Mercator esférico (EPSG:3857) em pixels de tile. Implementado
    // localmente porque o vendor da Onda 0 escala a projeção em metros por
    // engano; esta camada precisa alinhar tile com lat/lon de verdade.
    var size = 256 * Math.pow(2, z);
    var sin = Math.sin(lat * Math.PI / 180);
    var x = (lon + 180) / 360 * size;
    var y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size;
    return { x: x, y: y };
  }

  function updateLayer(center, size) {
    ensureLayer();
    if (!layerEl) return;
    var mode = (window.HUD_MAP && window.HUD_MAP.getLayer) ? window.HUD_MAP.getLayer() : 'sat';
    var z = (window.HUD_MAP && window.HUD_MAP.getZoom) ? window.HUD_MAP.getZoom() : ZOOM;
    if (!activeTemplate || !center || mode !== 'sat') {
      deactivate();
      if (window.HUD_MAP && window.HUD_MAP.setEsriManaged) window.HUD_MAP.setEsriManaged(false);
      return;
    }
    if (window.HUD_MAP && window.HUD_MAP.setEsriManaged) window.HUD_MAP.setEsriManaged(true);

    layerEl.style.display = 'block';
    lastCenter = { lat: center.lat, lon: center.lon };
    lastSize = { w: size.w, h: size.h };
    var w = size.w;
    var h = size.h;
    if (!w || !h) return;

    var centerPixel = worldPixel(center.lat, center.lon, z);
    var centerTile = {
      x: Math.floor(centerPixel.x / tileSize),
      y: Math.floor(centerPixel.y / tileSize)
    };
    var offsetX = centerPixel.x - centerTile.x * tileSize;
    var offsetY = centerPixel.y - centerTile.y * tileSize;
    var spanX = Math.ceil(w / tileSize / 2) + 1;
    var spanY = Math.ceil(h / tileSize / 2) + 1;
    var count = Math.pow(2, z);
    var nextVisible = {};

    for (var dy = -spanY; dy <= spanY; dy++) {
      for (var dx = -spanX; dx <= spanX; dx++) {
        var ty = centerTile.y + dy;
        if (ty < 0 || ty >= count) continue;
        var tx = ((centerTile.x + dx) % count + count) % count;
        var key = z + '/' + tx + '/' + ty;
        var tile = tiles[key];
        if (!tile) {
          tile = createTile(key, tileUrl(activeTemplate, z, tx, ty, tileSize));
        }
        tile.img.style.left = (dx * tileSize + w / 2 - offsetX) + 'px';
        tile.img.style.top = (dy * tileSize + h / 2 - offsetY) + 'px';
        tile.img.style.width = tileSize + 'px';
        tile.img.style.height = tileSize + 'px';
        tile.img.style.display = 'block';
        nextVisible[key] = true;
      }
    }

    // Esconde tiles fora do viewport atual sem apagar o cache.
    for (var existing in tiles) {
      if (!Object.prototype.hasOwnProperty.call(tiles, existing)) continue;
      if (!nextVisible[existing]) tiles[existing].img.style.display = 'none';
    }
    visibleKeys = nextVisible;
  }

  function health() {
    var requested = 0;
    var loaded = 0;
    var failed = 0;
    for (var key in visibleKeys) {
      if (!Object.prototype.hasOwnProperty.call(visibleKeys, key)) continue;
      var tile = tiles[key];
      if (!tile) continue;
      requested++;
      if (tile.status === 'ok') loaded++;
      else if (tile.status === 'fail') failed++;
    }
    return { requested: requested, loaded: loaded, failed: failed };
  }

  function pickTemplate(payload) {
    var candidates = [];
    var raw = U.pick(payload, ['url_template', 'urlTemplate', 'tile_url', 'tileUrl', 'tiles', 'url']);
    if (typeof raw === 'string') candidates.push(raw);
    if (U.isArr(raw)) {
      for (var i = 0; i < raw.length; i++) {
        if (typeof raw[i] === 'string') candidates.push(raw[i]);
      }
    }
    for (var j = 0; j < candidates.length; j++) {
      var t = candidates[j].trim();
      if (!/^https?:\/\//i.test(t)) continue;
      if (!/\{z\}/.test(t) || !/\{x\}/.test(t) || !/\{y\}/.test(t)) continue;
      return t;
    }
    return null;
  }

  function computeView(ctx) {
    var presence = ctx.feed.presence('ortho.basemap', {
      label: 'ortho.basemap',
      graceMs: 8000,
      maxAgeMs: 600000
    });

    var entry = presence.entry;
    var payload = entry ? entry.payload : null;
    var template = payload ? pickTemplate(payload) : null;
    var contractFlag = payload ? U.flagsDegraded(payload) : null;
    var h = health();
    var tileText = h.requested ? (h.loaded + '/' + h.requested + ' tiles') : 'tiles: —';
    var attribution = payload ? String(U.pick(payload, ['attribution', 'attribution_html', 'credit']) || '') : '';
    var name = payload ? String(U.pick(payload, ['name', 'layer', 'layer_name', 'source']) || 'ortho.basemap') : 'OSM (Onda 0)';
    var source = payload ? String(U.pick(payload, ['source', 'provider', 'service']) || '') : '';
    if (!source) source = entry && entry.source ? entry.source : '—';

    var view = {
      status: presence.status,
      reason: presence.reason,
      meta: 'fonte: ' + source + (attribution ? ' · ' + attribution : ''),
      data: {
        name: name,
        attribution: attribution,
        template: template,
        tileText: tileText,
        health: h,
        pending: !!presence.pending
      }
    };

    if (presence.status === 'absent') {
      view.meta = 'mapa base Onda 0 · ESRI não configurado';
      return view;
    }
    if (!payload) return view;
    if (!template) {
      view.status = 'degraded';
      view.reason = 'contrato ortho.basemap sem url_template utilizável — nenhum tile ESRI inventado';
      return view;
    }
    if (contractFlag) {
      view.status = 'degraded';
      view.reason = contractFlag;
    }
    if (presence.status === 'degraded' && !view.reason) view.reason = presence.reason;
    if (presence.status === 'ok' && view.status === 'ok') {
      if (h.requested >= 4 && h.failed >= 4 && h.loaded === 0) {
        view.status = 'degraded';
        view.reason = 'tiles ESRI não responderam (0/' + h.requested + ') — sem basemap externo';
      } else if (h.loaded > 0 && h.failed > h.loaded) {
        view.status = 'degraded';
        view.reason = 'maioria dos tiles ESRI falhou (' + h.failed + '/' + h.requested + ')';
      }
    }
    view.meta = 'fonte: ' + source + ' · ' + tileText + (attribution ? ' · ' + attribution : '');
    view.data.source = source;
    return view;
  }

  function render(view, ctx) {
    var d = view.data || {};

    if (view.status === 'absent') {
      deactivate();
      setNotice('BASEMAP SEM FONTE — ortho.basemap não publicado no relay. Nenhum tile ESRI foi inventado.', 'absent');
      U.setText(refs.layerName, 'OSM (Onda 0) — sem contrato ESRI');
      U.setText(refs.tileStats, 'ESRI: sem contrato');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-absent';
      U.setText(refs.warn, 'SEM FONTE — ortho.basemap ausente. Nenhum tile ESRI foi inventado; o mapa base da Onda 0 segue sem contrato de basemap.');
      return;
    }

    var current = ctx.feed.get('ortho.basemap');
    if (d.template && current) {
      setTemplate(d.template, U.pick(current.payload, ['tile_size', 'tileSize']));
    }

    var center = null;
    if (window.HUD_MAP && typeof window.HUD_MAP.getCenter === 'function') {
      center = window.HUD_MAP.getCenter();
    } else if (ctx.position && ctx.position.available) {
      center = { lat: ctx.position.lat, lon: ctx.position.lon };
    }
    if (center) {
      var mapEl = document.getElementById('map');
      updateLayer(center, {
        w: mapEl ? mapEl.clientWidth : window.innerWidth,
        h: mapEl ? mapEl.clientHeight : window.innerHeight
      });
    }

    U.setText(refs.layerName, d.name || 'ortho.basemap');
    U.setText(refs.tileStats, 'ESRI: ' + (d.tileText || 'tiles: —'));

    if (view.status === 'degraded') {
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, view.reason || 'basemap degradado');
      var h = d.health || { requested: 0, loaded: 0, failed: 0 };
      if (!d.template) {
        setNotice('BASEMAP DEGRADADO — contrato ortho.basemap sem url_template. Nenhum tile foi inventado.', 'degraded');
      } else if (h.requested >= 4 && h.loaded === 0 && h.failed >= 4) {
        setNotice('BASEMAP DEGRADADO — tiles ESRI não responderam (' + h.failed + '/' + h.requested + ').', 'degraded');
      } else {
        setNotice('', null);
      }
    } else {
      refs.warn.style.display = 'none';
      U.setText(refs.warn, '');
      setNotice('', null);
    }
  }

  KB.registerPanel({
    id: 'basemap',
    title: 'Basemap',
    order: 10,
    mount: function (body) {
      var root = U.el('div', 'kb-bm');
      var line = U.el('div', 'kb-bm-line');
      var label = U.el('span', 'kb-bm-label', 'Camada');
      refs.layerName = U.el('span', 'kb-bm-value', 'OSM (Onda 0)');
      line.appendChild(label);
      line.appendChild(refs.layerName);

      refs.tileStats = U.el('div', 'kb-bm-tiles', 'ESRI: —');
      refs.warn = U.el('div', 'kb-inline-warn');
      refs.warn.style.display = 'none';

      root.appendChild(line);
      root.appendChild(refs.tileStats);
      root.appendChild(refs.warn);
      body.appendChild(root);

      ensureLayer();
    },
    computeView: computeView,
    render: render
  });

  // Redesenha a camada quando a janela muda, sem depender de novo sim.state.
  window.addEventListener('resize', function () {
    if (!lastCenter || !layerEl || !activeTemplate) return;
    updateLayer(lastCenter, {
      w: lastSize.w || (document.getElementById('map') || {}).clientWidth || window.innerWidth,
      h: lastSize.h || (document.getElementById('map') || {}).clientHeight || window.innerHeight
    });
  });
})();
