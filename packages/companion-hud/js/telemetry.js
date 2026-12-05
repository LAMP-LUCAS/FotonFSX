/*
 * telemetry.js — Atualiza altitude, IAS e proa no painel de telemetria.
 * Também expõe o contador de parse errors do WS no painel (Lane 6 M6.3).
 */
(function () {
  'use strict';

  var altEl = document.getElementById('tel-alt');
  var iasEl = document.getElementById('tel-ias');
  var hdgEl = document.getElementById('tel-hdg');
  var telemetryEl = document.getElementById('telemetry');

  var errorsEl = document.createElement('div');
  errorsEl.className = 'telemetry-item';
  errorsEl.innerHTML = '<span class="label">Erros WS</span><span class="value" id="tel-errors">0</span>';
  if (telemetryEl) telemetryEl.appendChild(errorsEl);
  var errorsValue = document.getElementById('tel-errors');

  function fmt(value, digits) {
    if (typeof value !== 'number') return '--';
    return value.toFixed(digits === undefined ? 1 : digits);
  }

  function onState(payload) {
    if (altEl) altEl.textContent = fmt(payload.alt_ft, 0);
    if (iasEl) iasEl.textContent = fmt(payload.ias_kts, 1);
    if (hdgEl) hdgEl.textContent = fmt(payload.hdg_deg, 1);
  }

  function onStatus(s) {
    if (errorsValue) errorsValue.textContent = String(s.parseErrors || 0);
  }

  if (window.HUD_WS) {
    window.HUD_WS.onState(onState);
    window.HUD_WS.onStatus(onStatus);
  }
})();
