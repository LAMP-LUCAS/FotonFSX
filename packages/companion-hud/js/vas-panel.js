/* Plêiades FSX — Companion HUD (Onda 0) — Painel VAS (fsx.exe)
 * Compatível com script tag: objeto global window.vasPanel, sem módulos ES6.
 * Contrato: contracts/vas.metrics.v1.json
 */

(function () {
  var VAS_LIMIT_BYTES = 4294967296; // 4 GiB (teto de endereçamento 32-bit)
  var GB_BYTES = 1024 * 1024 * 1024;

  var vasPanel = {
    panel: null,
    fill: null,
    badge: null,
    value: null,
    pct: null,
    ram: null,

    init: function () {
      this.panel = document.getElementById('vas-panel');
      this.fill = document.getElementById('vas-fill');
      this.badge = document.getElementById('vas-badge');
      this.value = document.getElementById('vas-value');
      this.pct = document.getElementById('vas-pct');
      this.ram = document.getElementById('vas-ram');
      this.reset();
    },

    reset: function () {
      if (this.fill) {
        this.fill.style.width = '0%';
        this.fill.style.backgroundColor = '';
        this.fill.className = 'vas-fill';
      }
      if (this.badge) this.badge.textContent = '--';
      if (this.value) this.value.textContent = '-- GiB';
      if (this.pct) this.pct.textContent = '0%';
      if (this.ram) this.ram.textContent = 'Serviços: -- MB';
    },

    _colorFor: function (alertLevel) {
      var level = (alertLevel || '').toLowerCase();
      if (level === 'critical') return '#f44336';
      if (level === 'warn' || level === 'warning') return '#ff9800';
      if (level === 'ok' || level === 'normal') return '#4caf50';
      return '#4caf50';
    },

    _classFor: function (alertLevel) {
      var level = (alertLevel || '').toLowerCase();
      if (level === 'critical') return 'critical';
      if (level === 'warn' || level === 'warning') return 'warning';
      return '';
    },

    update: function (vasMetrics) {
      if (!vasMetrics) return;
      if (!this.fill) this.init();

      var fsxVas = Number(vasMetrics.fsx_vas_bytes) || 0;
      var servicesRam = Number(vasMetrics.services_ram_bytes) || 0;
      var alertLevel = vasMetrics.alert_level || 'normal';

      // Sem FSX aberto: exibe placeholder sem barra de progresso.
      if (fsxVas === 0) {
        if (this.badge) this.badge.textContent = 'VAS: -- / 4.0 GB';
        if (this.value) this.value.textContent = '-- GiB';
        if (this.pct) this.pct.textContent = '0%';
        if (this.fill) {
          this.fill.style.width = '0%';
          this.fill.style.backgroundColor = '';
          this.fill.className = 'vas-fill';
        }
        if (this.ram) {
          this.ram.textContent = servicesRam
            ? 'Serviços: ' + Math.round(servicesRam / (1024 * 1024)) + ' MB'
            : 'Serviços: -- MB';
        }
        return;
      }

      var pct = (fsxVas / VAS_LIMIT_BYTES) * 100;
      if (pct < 0) pct = 0;
      if (pct > 100) pct = 100;

      var vasGb = fsxVas / GB_BYTES;
      var badgeText =
        'VAS: ' + vasGb.toFixed(1) + ' GB / 4.0 GB (' + Math.round(pct) + '%)';

      if (this.fill) {
        this.fill.style.width = pct.toFixed(1) + '%';
        this.fill.style.backgroundColor = this._colorFor(alertLevel);
        this.fill.className = 'vas-fill ' + this._classFor(alertLevel);
      }
      if (this.badge) this.badge.textContent = badgeText;
      if (this.value) this.value.textContent = vasGb.toFixed(2) + ' GiB';
      if (this.pct) this.pct.textContent = Math.round(pct) + '%';
      if (this.ram) {
        this.ram.textContent = servicesRam
          ? 'Serviços: ' + Math.round(servicesRam / (1024 * 1024)) + ' MB'
          : 'Serviços: -- MB';
      }
    }
  };

  window.vasPanel = vasPanel;
})();
