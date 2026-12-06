/*
 * vas-panel.js — Painel de memória VAS (Onda 0 / F0).
 * Barra e badges derivados de vas.metrics.fsx_vas_bytes e services_ram_bytes.
 * Limiares PRD: warning >= 3.4 GiB (3650722202 B), critical >= 3.6 GiB (3865470566 B), teto 4 GiB.
 *
 * Componente view -> render: computeView(payload) produz o estado; render applied
 * ao DOM. Nenhum efeito colateral dentro de computeView.
 */
(function () {
  'use strict';

  var GIB = 1024 * 1024 * 1024;
  var WARNING_BYTES = 3.4 * GIB;
  var CRITICAL_BYTES = 3.6 * GIB;
  var MAX_BYTES = 4 * GIB;

  var valueEl = document.getElementById('vas-value');
  var badgeEl = document.getElementById('vas-badge');
  var fillEl = document.getElementById('vas-fill');
  var pctEl = document.getElementById('vas-pct');
  var ramEl = document.getElementById('vas-ram');

  function levelFor(bytes, declared) {
    if (declared === 'warning' || declared === 'critical' || declared === 'normal') return declared;
    if (bytes >= CRITICAL_BYTES) return 'critical';
    if (bytes >= WARNING_BYTES) return 'warning';
    return 'normal';
  }

  function computeView(payload) {
    if (!payload || typeof payload.fsx_vas_bytes !== 'number') {
      return FOTON.normalizeView({ status: 'absent', reason: 'vas.metrics sem fsx_vas_bytes' });
    }
    var bytes = payload.fsx_vas_bytes;
    var level = levelFor(bytes, payload.alert_level);
    var ramMb = typeof payload.services_ram_bytes === 'number'
      ? (payload.services_ram_bytes / (1024 * 1024)).toFixed(0)
      : null;
    return FOTON.normalizeView({
      status: 'ok',
      reason: level === 'critical' ? 'VAS crítico' : (level === 'warning' ? 'VAS em atenção' : null),
      meta: ramMb === null ? '' : 'Serviços: ' + ramMb + ' MB',
      data: {
        gib: bytes / GIB,
        level: level,
        pct: Math.min(100, (bytes / MAX_BYTES) * 100),
        ramMb: ramMb
      }
    });
  }

  function render(view) {
    var data = view.data;
    if (!data || view.status !== 'ok') return;

    if (valueEl) valueEl.textContent = data.gib.toFixed(2) + ' GiB';
    if (badgeEl) {
      badgeEl.textContent = data.level.toUpperCase();
      badgeEl.className = 'vas-badge vas-' + data.level;
    }
    if (fillEl) {
      fillEl.style.width = data.pct.toFixed(1) + '%';
      fillEl.style.background = data.level === 'critical' ? '#e74c3c' : (data.level === 'warning' ? '#f1c40f' : '#2ecc71');
    }
    if (pctEl) pctEl.textContent = data.pct.toFixed(0) + '%';
    if (ramEl && data.ramMb !== null) ramEl.textContent = 'Serviços: ' + data.ramMb + ' MB';
  }

  var api = FOTON.component({
    id: 'vas',
    computeView: computeView,
    render: render,
    getThresholds: function () {
      return { warningBytes: WARNING_BYTES, criticalBytes: CRITICAL_BYTES, maxBytes: MAX_BYTES };
    },
    levelFor: levelFor
  });

  window.HUD_VAS = api; // compatibilidade
  FOTON.register('vas', api);

  FOTON.on('ws:vas', function (payload) { render(computeView(payload)); });
})();
