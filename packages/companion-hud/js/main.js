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
})();
