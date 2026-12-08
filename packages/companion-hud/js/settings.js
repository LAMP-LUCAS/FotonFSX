// settings.js - configurações locais (persistidas) para parâmetros antes hardcoded.
(function () {
  'use strict';
  var KEY = 'fotonfsx.hud.settings.v1';
  var DEFAULTS = {
    wsUrl: (window.FOTON_WS_URL || 'ws://127.0.0.1:9001/sim'),
    trafficRadiusNm: 60,
    trafficAltMaxFt: 0,
    trafficPollSec: 15,
    trafficFollowSim: true,
    metarStation: 'SBGR',
    gpsPos: '-23.43,-46.47',
    weatherPollSec: 60,
    radioBand: 'air',
    radioFreqMhz: '118.000',
    radioMode: 'AM',
    radarPollSec: 300,
    radarEnabled: true,
    sourceMode: 'auto'
  };

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return Object.assign({}, DEFAULTS);
      var parsed = JSON.parse(raw);
      return Object.assign({}, DEFAULTS, parsed || {});
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function save(cfg) {
    try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {}
  }
  function clampNum(v, min, max, fallback) {
    var n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  var cfg = load();
  cfg.trafficRadiusNm = clampNum(cfg.trafficRadiusNm, 5, 250, DEFAULTS.trafficRadiusNm);
  cfg.trafficAltMaxFt = clampNum(cfg.trafficAltMaxFt, 0, 60000, DEFAULTS.trafficAltMaxFt);
  cfg.trafficPollSec = clampNum(cfg.trafficPollSec, 2, 120, DEFAULTS.trafficPollSec);
  cfg.weatherPollSec = clampNum(cfg.weatherPollSec, 30, 600, DEFAULTS.weatherPollSec);
  cfg.radarPollSec = clampNum(cfg.radarPollSec, 60, 3600, DEFAULTS.radarPollSec);
  cfg.metarStation = String(cfg.metarStation || DEFAULTS.metarStation).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4) || DEFAULTS.metarStation;

  window.FOTON_SETTINGS = cfg;
  function publish() {
    window.FOTON_SETTINGS = cfg;
    try { document.dispatchEvent(new CustomEvent('foton:settings', { detail: Object.assign({}, cfg) })); } catch (e) {}
  }

  function $(id){ return document.getElementById(id); }
  function bind() {
    var modal = $('settings-modal');
    var btn = $('btn-settings');
    var close = $('btn-settings-close');
    var saveBtn = $('btn-settings-save');
    var resetBtn = $('btn-settings-reset');
    if (!modal || !btn) return;

    function open() {
      syncForm();
      modal.classList.add('open');
      modal.setAttribute('aria-hidden','false');
      btn.setAttribute('aria-expanded','true');
    }
    function close() {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden','true');
      btn.setAttribute('aria-expanded','false');
    }
    function syncForm() {
      if ($('cfg-ws-url')) $('cfg-ws-url').value = cfg.wsUrl;
      if ($('cfg-source-mode')) $('cfg-source-mode').value = cfg.sourceMode || 'auto';
      if ($('cfg-traffic-radius')) $('cfg-traffic-radius').value = String(cfg.trafficRadiusNm);
      if ($('cfg-traffic-alt-max')) $('cfg-traffic-alt-max').value = cfg.trafficAltMaxFt ? String(cfg.trafficAltMaxFt) : '';
      if ($('cfg-traffic-poll')) $('cfg-traffic-poll').value = String(cfg.trafficPollSec);
      if ($('cfg-traffic-follow-sim')) $('cfg-traffic-follow-sim').checked = !!cfg.trafficFollowSim;
      if ($('cfg-metar-station')) $('cfg-metar-station').value = cfg.metarStation;
      if ($('cfg-gps-pos')) $('cfg-gps-pos').value = cfg.gpsPos;
      if ($('cfg-weather-poll')) $('cfg-weather-poll').value = String(cfg.weatherPollSec);
      if ($('cfg-radio-band')) $('cfg-radio-band').value = cfg.radioBand;
      if ($('cfg-radio-freq')) $('cfg-radio-freq').value = cfg.radioFreqMhz;
      if ($('cfg-radio-mode')) $('cfg-radio-mode').value = cfg.radioMode;
      if ($('cfg-radar-poll')) $('cfg-radar-poll').value = String(cfg.radarPollSec);
      if ($('cfg-radar-enabled')) $('cfg-radar-enabled').checked = !!cfg.radarEnabled;
    }
    function readForm() {
      cfg.wsUrl = ($('cfg-ws-url') && $('cfg-ws-url').value.trim()) || cfg.wsUrl;
      cfg.sourceMode = ($('cfg-source-mode') && $('cfg-source-mode').value) || cfg.sourceMode;
      cfg.trafficRadiusNm = clampNum($('cfg-traffic-radius') && $('cfg-traffic-radius').value, 5, 250, cfg.trafficRadiusNm);
      cfg.trafficAltMaxFt = clampNum($('cfg-traffic-alt-max') && $('cfg-traffic-alt-max').value, 0, 60000, 0);
      cfg.trafficPollSec = clampNum($('cfg-traffic-poll') && $('cfg-traffic-poll').value, 2, 120, cfg.trafficPollSec);
      cfg.trafficFollowSim = !!($('cfg-traffic-follow-sim') && $('cfg-traffic-follow-sim').checked);
      cfg.metarStation = (($('cfg-metar-station') && $('cfg-metar-station').value) || cfg.metarStation).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4) || cfg.metarStation;
      cfg.gpsPos = (($('cfg-gps-pos') && $('cfg-gps-pos').value) || cfg.gpsPos).trim();
      cfg.weatherPollSec = clampNum($('cfg-weather-poll') && $('cfg-weather-poll').value, 30, 600, cfg.weatherPollSec);
      cfg.radioBand = ($('cfg-radio-band') && $('cfg-radio-band').value) || cfg.radioBand;
      cfg.radioFreqMhz = (($('cfg-radio-freq') && $('cfg-radio-freq').value) || cfg.radioFreqMhz).trim();
      cfg.radioMode = ($('cfg-radio-mode') && $('cfg-radio-mode').value) || cfg.radioMode;
      cfg.radarPollSec = clampNum($('cfg-radar-poll') && $('cfg-radar-poll').value, 60, 3600, cfg.radarPollSec);
      cfg.radarEnabled = !!($('cfg-radar-enabled') && $('cfg-radar-enabled').checked);
    }

    btn.addEventListener('click', function () { if (modal.classList.contains('open')) close(); else open(); });
    if (close) close.addEventListener('click', close);
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modal.classList.contains('open')) close(); });
    if (saveBtn) saveBtn.addEventListener('click', function () { readForm(); save(cfg); publish(); close(); });
    if (resetBtn) resetBtn.addEventListener('click', function () { cfg = Object.assign({}, DEFAULTS); save(cfg); syncForm(); publish(); });

    syncForm();
    publish();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
