/* Plêiades FSX — Companion HUD (Onda 0) — Script principal
 * Conecta o ws-client (WebSocket) aos consumidores: map, telemetry, vas-panel.
 * Contrato: contracts/event.envelope.v1.json, sim.state.v1, vas.metrics.v1
 */

(function () {
  'use strict';

  var started = false;

  function start() {
    if (started) return;
    started = true;

    // Aguarda os módulos estarem disponíveis (carregados por script tag antes deste).
    var waitForModules = function () {
      var ws = window.wsClient;
      var map = window.map;
      var telemetry = window.telemetry;
      var vasPanel = window.vasPanel;

      if (!ws || !map || !telemetry || !vasPanel) {
        // Ainda não carregou: tenta de novo em 100 ms.
        setTimeout(waitForModules, 100);
        return;
      }

      // Conecta callbacks do WebSocket aos consumidores do HUD.
      window.onSimState = function (simState) {
        map.setPosition(simState.lat, simState.lon, simState.hdg_deg);
        telemetry.update(simState);
      };

      window.onVasMetrics = function (vasMetrics) {
        vasPanel.update(vasMetrics);
      };

      window.onStatusChange = function (status) {
        var badge = document.getElementById('status');
        var dot = badge ? badge.querySelector('.dot') : null;
        var text = badge ? badge.querySelector('span:not(.dot)') : null;
        if (status === 'conectado') {
          if (dot) dot.className = 'dot connected';
          if (text) text.textContent = 'Conectado';
        } else {
          if (dot) dot.className = 'dot disconnected';
          if (text) text.textContent = 'Desconectado';
        }
      };

      // Inicializa o mapa (ele já faz auto-init, mas garantimos).
      if (!map.initialized) {
        map.init();
      }

      // Conecta ao sim-bridge.
      ws.connect();

      console.log('[companion-hud/main] HUD conectado ao sim-bridge (ws://localhost:9001/sim)');
    };

    waitForModules();
  }

  // Auto-start quando o DOM estiver pronto.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
