/*
 * main.js — Bootstrap do companion-hud (F0).
 * Resolve módulos via FOTON (injeção de dependências), assina o barramento de
 * eventos e registra ações declarativas. Não conhece IDs de botões: a ligação
 * DOM -> ação vive em data-action no index.html.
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

  FOTON.on('ws:status', onStatus);

  FOTON.use(['ws', 'map'], function (ws, map) {
    FOTON.action('map:follow', function () { map.setFollow(!map.getFollow()); });
    FOTON.action('map:zoom', function (arg) {
      var value = parseFloat(arg);
      if (isFinite(value)) map.setZoom(value);
    });
    FOTON.action('map:zoom-in', function () { map.zoomIn(); });
    FOTON.action('map:zoom-out', function () { map.zoomOut(); });
    FOTON.action('map:layer', function (arg) { map.setLayer(arg); });
    FOTON.action('map:rings', function () { map.setShowRings(!map.getShowRings()); });
    FOTON.action('map:traffic', function () { map.setShowTraffic(!map.getShowTraffic()); });
    FOTON.action('kb:toggle', function () {
      var kb = document.getElementById('kneeboard');
      if (kb) kb.classList.toggle('kb-hidden');
    });

    FOTON.ready(function () {
      var bound = FOTON.bindActions(document);
      console.info('[main] ações declarativas vinculadas: ' + bound);
      ws.connect();
    });
  });

  window.HUD_APP = {
    getStatus: function () {
      var ws = FOTON.get('ws');
      return ws ? ws.getStatus() : null;
    }
  };
})();
