/*
 * vas-panel.js — Painel de memória VAS (Onda 0).
 * Barra e badges derivados de vas.metrics.fsx_vas_bytes e services_ram_bytes.
 * Limiares PRD: warning >= 3.4 GiB (3650722202 B), critical >= 3.6 GiB (3865470566 B), teto 4 GiB.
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

  function onVas(payload) {
    if (!payload || typeof payload.fsx_vas_bytes !== 'number') return;

    var bytes = payload.fsx_vas_bytes;
    var gib = bytes / GIB;
    var level = levelFor(bytes, payload.alert_level);
    var pct = Math.min(100, (bytes / MAX_BYTES) * 100);

    if (valueEl) valueEl.textContent = gib.toFixed(2) + ' GiB';
    if (badgeEl) {
      badgeEl.textContent = level.toUpperCase();
      badgeEl.className = 'vas-badge vas-' + level;
    }
    if (fillEl) {
      fillEl.style.width = pct.toFixed(1) + '%';
      fillEl.style.background = level === 'critical' ? '#e74c3c' : (level === 'warning' ? '#f1c40f' : '#2ecc71');
    }
    if (pctEl) pctEl.textContent = pct.toFixed(0) + '%';
    if (ramEl && typeof payload.services_ram_bytes === 'number') {
      ramEl.textContent = 'Serviços: ' + (payload.services_ram_bytes / (1024 * 1024)).toFixed(0) + ' MB';
    }
  }

  if (window.HUD_WS) window.HUD_WS.onVas(onVas);

  window.HUD_VAS = {
    getThresholds: function () {
      return { warningBytes: WARNING_BYTES, criticalBytes: CRITICAL_BYTES, maxBytes: MAX_BYTES };
    },
    levelFor: levelFor
  };
})();
