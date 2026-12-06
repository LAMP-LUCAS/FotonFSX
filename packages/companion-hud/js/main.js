/*
 * main.js — Orquestração do companion-hud (Onda 0).
 * Gerencia o badge de estado (LIVE / REPLAY / DESCONECTADO) derivado do campo
 * `source` do envelope + readyState do WebSocket, e conecta os módulos.
 */
(function () {
  'use strict';

  var statusEl = document.getElementById('status');
  var textEl = statusEl ? statusEl.querySelector('span:last-child') : null;

  var labels = {
    LIVE: 'LIVE',
    REPLAY: 'REPLAY',
    DESCONECTADO: 'Desconectado'
  };

  function onStatus(s) {
    if (!statusEl) return;
    statusEl.className = 'status-badge';
    if (s.state === 'LIVE') {
      statusEl.classList.add('conectado');
    } else if (s.state === 'REPLAY') {
      statusEl.classList.add('replay');
    }
    if (textEl) {
      var suffix = s.source ? ' (' + s.source + ')' : '';
      textEl.textContent = labels[s.state] + suffix;
    }
  }

  if (window.HUD_WS) {
    window.HUD_WS.onStatus(onStatus);
    window.HUD_WS.connect();
  } else {
    console.error('[main] HUD_WS não carregado — ws-client.js ausente?');
  }

  window.HUD_APP = {
    getStatus: function () { return window.HUD_WS ? window.HUD_WS.getStatus() : null; }
  };

  // Controles de mapa (Follow, Pan, Presets de Zoom, Limpar Trilha)
  function bindClick(id, fn) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  }
  bindClick('btn-follow', function () {
    if (window.HUD_MAP) window.HUD_MAP.setFollow(!window.HUD_MAP.getFollow());
  });
  bindClick('btn-zoom-app', function () { if (window.HUD_MAP) window.HUD_MAP.setZoom(14); });
  bindClick('btn-zoom-tma', function () { if (window.HUD_MAP) window.HUD_MAP.setZoom(11); });
  bindClick('btn-zoom-enr', function () { if (window.HUD_MAP) window.HUD_MAP.setZoom(8); });
  bindClick('btn-zoom-in', function () { if (window.HUD_MAP) window.HUD_MAP.zoomIn(); });
  bindClick('btn-zoom-out', function () { if (window.HUD_MAP) window.HUD_MAP.zoomOut(); });
  bindClick('btn-layer-sat', function () { if (window.HUD_MAP) window.HUD_MAP.setLayer('sat'); });
  bindClick('btn-layer-topo', function () { if (window.HUD_MAP) window.HUD_MAP.setLayer('topo'); });
  bindClick('btn-layer-osm', function () { if (window.HUD_MAP) window.HUD_MAP.setLayer('osm'); });
  bindClick('btn-toggle-rings', function () {
    if (window.HUD_MAP) window.HUD_MAP.setShowRings(!window.HUD_MAP.getShowRings());
  });
  bindClick('btn-toggle-traffic', function () {
    if (window.HUD_MAP) window.HUD_MAP.setShowTraffic(!window.HUD_MAP.getShowTraffic());
  });

  bindClick('kb-toggle-btn', function () {
    var kb = document.getElementById('kneeboard');
    if (kb) kb.classList.toggle('kb-hidden');
  });
})();
