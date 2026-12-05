/* Plêiades FSX — Companion HUD (Onda 0) — Painel de Telemetria de Voo
 * Compatível com script tag: objeto global window.telemetry, sem módulos ES6.
 * Contrato: contracts/sim.state.v1.json
 */

(function () {
  var telemetry = {
    el: null,
    alt: null,
    ias: null,
    hdg: null,
    latency: null,

    init: function () {
      this.el = document.getElementById('telemetry');
      // Aceita os IDs do contrato (alt-ft/ias-kts/hdg-deg) e os IDs reais
      // criados pelo S1 em index.html (tel-alt/tel-ias/tel-hdg).
      this.alt = this._findById(['alt-ft', 'tel-alt']);
      this.ias = this._findById(['ias-kts', 'tel-ias']);
      this.hdg = this._findById(['hdg-deg', 'tel-hdg']);
      this.latency = document.getElementById('tel-latency');
      if (!this.latency && this.el) {
        this.latency = document.createElement('span');
        this.latency.id = 'tel-latency';
        this.latency.style.marginLeft = '8px';
        this.latency.style.fontSize = '0.75rem';
        this.latency.style.color = '#6b7280';
        this.el.appendChild(this.latency);
      }
      this.reset();
    },

    _findById: function (candidates) {
      for (var i = 0; i < candidates.length; i++) {
        var el = document.getElementById(candidates[i]);
        if (el) return el;
      }
      return null;
    },

    reset: function () {
      if (this.alt) this.alt.textContent = '--';
      if (this.ias) this.ias.textContent = '--';
      if (this.hdg) this.hdg.textContent = '--';
      if (this.latency) this.latency.textContent = '-- ms';
    },

    _thousands: function (n) {
      return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    },

    update: function (simState) {
      if (!simState) return;
      if (!this.alt) this.init();

      var alt = simState.alt_ft;
      var ias = simState.ias_kts;
      var hdg = simState.hdg_deg;

      if (this.alt && typeof alt === 'number') {
        this.alt.textContent = this._thousands(alt) + ' ft';
      }
      if (this.ias && typeof ias === 'number') {
        this.ias.textContent = ias.toFixed(1) + ' kt';
      }
      if (this.hdg && typeof hdg === 'number') {
        this.hdg.textContent = hdg.toFixed(1) + '\u00B0';
      }

      // Latência entre a coleta no simulador (ts_utc) e agora.
      if (simState.ts_utc && this.latency) {
        var tsMs = Date.parse(simState.ts_utc);
        if (!isNaN(tsMs)) {
          var latency = Date.now() - tsMs;
          this.latency.textContent = Math.max(latency, 0) + ' ms';
        }
      }
    }
  };

  window.telemetry = telemetry;
})();
