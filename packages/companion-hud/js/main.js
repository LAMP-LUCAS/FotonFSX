/*
 * main.js — Bootstrap do companion-hud (F0).
 * Resolve módulos via FOTON (injeção de dependências), assina o barramento de
 * eventos e registra ações declarativas. Não conhece IDs de botões: a ligação
 * DOM -> ação vive em data-action no index.html.
 */
(function () {
  'use strict';

  var statusEl = document.getElementById('status');
  var textEl = statusEl ? statusEl.querySelector('.status-text') : null;
  var provenanceEl = statusEl ? statusEl.querySelector('.status-provenance') : null;

  var labels = {
    LIVE: 'LIVE',
    REPLAY: 'REPLAY',
    DESCONECTADO: 'Desconectado'
  };

  /*
   * Proveniência canônica (PRIORIDADES §2): SIM | LIVE | OFFLINE.
   * Vive ao lado do badge legado e nunca o substitui: o badge continua
   * LIVE/REPLAY/DESCONECTADO e este selo responde "de onde vem o dado".
   */
  function setProvenance(value) {
    if (!provenanceEl) return;
    var provenance = value === 'SIM' || value === 'LIVE' ? value : 'OFFLINE';
    provenanceEl.textContent = provenance;
    provenanceEl.setAttribute('data-provenance', provenance);
  }

  setProvenance('OFFLINE');

  FOTON.on('transport:status', function (status) {
    setProvenance(status && status.provenance);
  });

  function onStatus(s) {
    if (!statusEl) return;
    statusEl.className = 'status-badge';
    if (s.state === 'LIVE') {
      statusEl.classList.add('conectado');
    } else if (s.state === 'REPLAY') {
      statusEl.classList.add('replay');
    }
    if (textEl) {
      // A origem granular ("live"/"sim-bridge") saiu do texto: o selo de
      // proveniência ao lado já responde SIM/LIVE/OFFLINE sem duplicar.
      textEl.textContent = labels[s.state];
    }
  }

  FOTON.on('ws:status', onStatus);

  /*
   * Detalhes N3 (js/detail.js) são carregados dinamicamente: index.html
   * pertence à lane F1 e não pode ser editado aqui. A falha de carga é
   * silenciosa (warn, sem exceção) para não gerar pageerror.
   */
  function loadDetailModule() {
    if (!document || typeof document.createElement !== 'function') return;
    if (document.querySelector && document.querySelector('script[data-detail-module="1"]')) return;
    var script = document.createElement('script');
    script.src = 'js/detail.js';
    script.async = true;
    script.setAttribute('data-detail-module', '1');
    script.onerror = function () {
      console.warn('[main] js/detail.js indisponível — detalhes N3 desativados');
    };
    var host = document.head || document.documentElement;
    if (host && typeof host.appendChild === 'function') host.appendChild(script);
  }

  FOTON.action('detail:open', function (arg, target) {
    var detail = FOTON.get('detail');
    if (!detail || typeof detail.open !== 'function') return;
    detail.open(arg, target || null);
  });

  FOTON.action('detail:close', function () {
    var detail = FOTON.get('detail');
    if (detail && typeof detail.close === 'function') detail.close();
  });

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
      if (bound > 0) console.info('[main] ações declarativas vinculadas: ' + bound);
      loadDetailModule();

      // Transporte observa o HUD_WS existente (não abre um segundo socket) e
      // publica quadros com proveniência; o store valida antes de guardar.
      var transport = FOTON.get('transport');
      var loop = FOTON.get('loop');
      if (transport && typeof transport.start === 'function') transport.start();
      if (loop && typeof loop.start === 'function') loop.start();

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
