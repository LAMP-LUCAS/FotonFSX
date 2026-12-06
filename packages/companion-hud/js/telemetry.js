/*
 * telemetry.js — Aviônicos primários e contador de parse errors (F0).
 * Componente view -> render: computeView(payload) -> {status, data}; render aplica.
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

  function computeView(payload) {
    if (!payload) return FOTON.normalizeView({ status: 'absent', reason: 'sim.state ausente' });
    return FOTON.normalizeView({
      status: 'ok',
      data: {
        alt: fmt(payload.alt_ft, 0),
        ias: fmt(payload.ias_kts, 1),
        hdg: fmt(payload.hdg_deg, 1)
      }
    });
  }

  function render(view) {
    var data = view.data;
    if (!data || view.status !== 'ok') return;
    if (altEl) altEl.textContent = data.alt;
    if (iasEl) iasEl.textContent = data.ias;
    if (hdgEl) hdgEl.textContent = data.hdg;
  }

  function renderStatus(s) {
    if (errorsValue) errorsValue.textContent = String((s && s.parseErrors) || 0);
  }

  var api = FOTON.component({
    id: 'telemetry',
    computeView: computeView,
    render: render,
    renderStatus: renderStatus
  });

  FOTON.register('telemetry', api);

  FOTON.on('ws:state', function (payload) { render(computeView(payload)); });
  FOTON.on('ws:status', renderStatus);
})();
