/*
 * transport.js — transporte único sobre `HUD_WS` (M0.1).
 *
 * Não abre WebSocket próprio e não envia comando algum ao simulador. Ele
 * observa o `HUD_WS` existente (reconexão/backoff continuam nele), carimba
 * proveniência em cada quadro e publica `transport:frame` no barramento
 * `FOTON` para o store validar.
 *
 * Fallback local: quando o bridge/relay está ausente por `fallbackDelayMs`,
 * um gerador determinístico publica `sim.state` sintético marcado com
 * `provenance: OFFLINE` e `fallback: true`. O badge antigo
 * (LIVE/REPLAY/DESCONECTADO) nunca é reescrito; o HUD apenas acrescenta a
 * proveniência canônica (SIM | LIVE | OFFLINE).
 *
 * UMD: no navegador instala `window.HUD_TRANSPORT` e `FOTON.get('transport')`;
 * no Node devolve a factory para os testes.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var foton = opts.foton || (root && root.FOTON) || null;
  var ws = opts.ws || (root && root.HUD_WS) || null;
  var validators = opts.validators || (root && root.HUD_VALIDATORS) ||
    (foton && typeof foton.get === 'function' ? foton.get('validators') : null);

  var now = opts.clock || function () { return Date.now(); };
  var setTimer = opts.setTimeout || (root && root.setTimeout) || setTimeout;
  var clearTimer = opts.clearTimeout || (root && root.clearTimeout) || clearTimeout;
  var setRepeat = opts.setInterval || (root && root.setInterval) || setInterval;
  var clearRepeat = opts.clearInterval || (root && root.clearInterval) || clearInterval;

  var FALLBACK_DELAY_MS = typeof opts.fallbackDelayMs === 'number' ? opts.fallbackDelayMs : 2000;
  var FALLBACK_RATE_MS = typeof opts.fallbackRateMs === 'number' ? opts.fallbackRateMs : 500;
  var LATENCY_LIMIT = opts.latencyLimit || 120;
  var FALLBACK_ORIGIN = { lat: -23.4356, lon: -46.4731 };

  var started = false;
  var stopped = false;
  var unsubscribers = [];
  var fallbackTimer = null;
  var fallbackInterval = null;
  var fallbackStart = null;
  var latency = [];
  var frames = 0;
  var fallbackTicks = 0;
  var startedAt = null;
  var frameListeners = [];
  var statusListeners = [];

  var state = {
    provenance: 'OFFLINE',
    connected: false,
    transport: 'DESCONECTADO',
    source: null,
    replay: false,
    fallback: false,
    reason: 'transporte ainda não iniciado',
    lastFrameAt: null,
    lastStatusAt: null
  };

  function p95(samples) {
    if (!samples.length) return null;
    var sorted = samples.slice().sort(function (a, b) { return a - b; });
    var index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return Math.round(sorted[index] * 10) / 10;
  }

  function emitBus(name, payload) {
    if (foton && typeof foton.emit === 'function') {
      try { foton.emit(name, payload); } catch (e) { /* barramento isola listeners */ }
    }
  }

  function snapshot() {
    return {
      provenance: state.provenance,
      connected: state.connected,
      transport: state.transport,
      source: state.source,
      replay: state.replay,
      fallback: state.fallback,
      reason: state.reason,
      lastFrameAt: state.lastFrameAt,
      lastStatusAt: state.lastStatusAt,
      latencyP95Ms: p95(latency),
      frames: frames,
      fallbackTicks: fallbackTicks,
      startedAt: startedAt
    };
  }

  function emitStatus() {
    var snap = snapshot();
    for (var i = 0; i < statusListeners.length; i++) {
      try { statusListeners[i](snap); } catch (e) { /* listener isolado */ }
    }
    emitBus('transport:status', snap);
  }

  function provenanceFor(source) {
    if (validators && typeof validators.provenanceOf === 'function') {
      return validators.provenanceOf(source);
    }
    /* Fallback sem validadores: mesmo mapa de `provenanceOf` sem opções. */
    if (source === 'live' || source === 'sim-bridge' || source === 'synthetic' || source === 'sim-mock') {
      return 'SIM';
    }
    return 'OFFLINE';
  }

  function pushLatency(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0 || ms > 60000) return;
    latency.push(ms);
    if (latency.length > LATENCY_LIMIT) latency.splice(0, latency.length - LATENCY_LIMIT);
  }

  function latencyOf(payload) {
    if (!payload || typeof payload.ts_utc !== 'string') return null;
    var stamp = Date.parse(payload.ts_utc);
    if (isNaN(stamp)) return null;
    return Math.max(0, now() - stamp);
  }

  function emitFrame(topic, payload, source, meta) {
    var extra = meta || {};
    var latencyMs = typeof extra.latencyMs === 'number' ? extra.latencyMs : latencyOf(payload);
    if (latencyMs !== null) pushLatency(latencyMs);
    frames++;
    state.lastFrameAt = now();
    var frame = {
      topic: topic,
      payload: payload,
      source: source || state.source,
      provenance: extra.provenance || state.provenance,
      ts_utc: payload && payload.ts_utc ? payload.ts_utc : null,
      seq: typeof extra.seq === 'number' ? extra.seq : null,
      receivedAt: now(),
      latencyMs: latencyMs,
      fallback: !!extra.fallback,
      replay: !!extra.replay
    };
    for (var i = 0; i < frameListeners.length; i++) {
      try { frameListeners[i](frame); } catch (e) { /* listener isolado */ }
    }
    emitBus('transport:frame', frame);
    return frame;
  }

  function stopFallback() {
    if (fallbackTimer) { clearTimer(fallbackTimer); fallbackTimer = null; }
    if (fallbackInterval) { clearRepeat(fallbackInterval); fallbackInterval = null; }
    fallbackStart = null;
    if (state.fallback) {
      state.fallback = false;
      emitStatus();
    }
  }

  function fallbackPayload(at) {
    var phase = ((at - fallbackStart) / 1000) * 0.05;
    var lat = FALLBACK_ORIGIN.lat + 0.03 * Math.sin(phase);
    var lon = FALLBACK_ORIGIN.lon + 0.04 * Math.cos(phase);
    var hdg = ((phase * 180 / Math.PI) + 90) % 360;
    return {
      lat: Math.round(lat * 1e7) / 1e7,
      lon: Math.round(lon * 1e7) / 1e7,
      alt_ft: Math.round(2500 + 120 * Math.sin(phase / 3)),
      ias_kts: Math.round((110 + 8 * Math.cos(phase / 2)) * 10) / 10,
      hdg_deg: Math.round(hdg * 10) / 10,
      ts_utc: new Date(at).toISOString()
    };
  }

  function startFallback() {
    if (stopped || state.connected || fallbackInterval) return;
    state.fallback = true;
    state.provenance = 'OFFLINE';
    state.reason = 'bridge/relay ausente — simulação local (proveniência OFFLINE)';
    fallbackStart = now();
    emitStatus();
    var tick = function () {
      if (stopped || state.connected) { stopFallback(); return; }
      fallbackTicks++;
      emitFrame('sim.state', fallbackPayload(now()), 'local-sim', {
        provenance: 'OFFLINE',
        fallback: true,
        replay: false
      });
    };
    tick();
    fallbackInterval = setRepeat(tick, FALLBACK_RATE_MS);
  }

  function scheduleFallback() {
    if (stopped || state.connected || fallbackTimer || fallbackInterval) return;
    fallbackTimer = setTimer(function () {
      fallbackTimer = null;
      startFallback();
    }, FALLBACK_DELAY_MS);
  }

  function applyStatus(status) {
    if (!status || typeof status !== 'object') return;
    state.transport = status.state || 'DESCONECTADO';
    state.source = typeof status.source === 'string' ? status.source : null;
    state.lastStatusAt = now();
    state.connected = state.transport === 'LIVE' || state.transport === 'REPLAY';
    state.replay = state.connected && state.source !== 'live' && state.source !== 'sim-bridge';
    if (state.connected) {
      state.provenance = provenanceFor(state.source);
      state.reason = state.replay ? 'replay sintético em /sim' : 'envelope /sim ao vivo';
      stopFallback();
    } else {
      state.provenance = 'OFFLINE';
      state.reason = 'WebSocket desconectado — reconexão automática no HUD_WS';
      scheduleFallback();
    }
    emitStatus();
  }

  function onState(payload) {
    if (stopped || !payload) return;
    if (!state.connected && ws && typeof ws.getStatus === 'function') {
      applyStatus(ws.getStatus());
    }
    emitFrame('sim.state', payload, state.source, {
      provenance: state.connected ? provenanceFor(state.source) : 'OFFLINE',
      replay: state.replay
    });
  }

  function onVas(payload) {
    if (stopped || !payload) return;
    emitFrame('vas.metrics', payload, state.source, {
      provenance: state.connected ? provenanceFor(state.source) : 'OFFLINE',
      replay: state.replay
    });
  }

  function subscribe() {
    if (ws) {
      if (typeof ws.onStatus === 'function') {
        var offStatus = ws.onStatus(function (status) { applyStatus(status); });
        if (typeof offStatus === 'function') unsubscribers.push(offStatus);
      }
      if (typeof ws.onState === 'function') ws.onState(onState);
      if (typeof ws.onVas === 'function') ws.onVas(onVas);
      return;
    }
    if (foton && typeof foton.on === 'function') {
      unsubscribers.push(foton.on('ws:status', applyStatus));
      unsubscribers.push(foton.on('ws:state', onState));
      unsubscribers.push(foton.on('ws:vas', onVas));
      return;
    }
    state.reason = 'HUD_WS ausente — sem transporte ao vivo';
  }

  function start() {
    if (started || stopped) return false;
    started = true;
    startedAt = now();
    subscribe();
    if (ws && typeof ws.getStatus === 'function') {
      applyStatus(ws.getStatus());
    } else {
      scheduleFallback();
      emitStatus();
    }
    return true;
  }

  function stop() {
    stopped = true;
    stopFallback();
    for (var i = 0; i < unsubscribers.length; i++) {
      try { unsubscribers[i](); } catch (e) { /* noop */ }
    }
    unsubscribers = [];
    state.connected = false;
    state.provenance = 'OFFLINE';
    state.transport = 'DESCONECTADO';
    state.reason = 'transporte encerrado pelo chamador';
    emitStatus();
  }

  /* Fonte externa (weather/traffic/sdr/basemap) — proveniência LIVE. */
  function ingestExternal(topic, payload, source) {
    return emitFrame(topic, payload, source || 'external', { provenance: 'LIVE' });
  }

  var api = {
    contract: 'transport/v1',
    start: start,
    stop: stop,
    getState: snapshot,
    getMetrics: function () {
      return {
        latencyP95Ms: p95(latency),
        latencySamples: latency.length,
        frames: frames,
        fallbackTicks: fallbackTicks,
        startedAt: startedAt
      };
    },
    onFrame: function (cb) {
      if (typeof cb !== 'function') return function () {};
      frameListeners.push(cb);
      return function () {
        var index = frameListeners.indexOf(cb);
        if (index >= 0) frameListeners.splice(index, 1);
      };
    },
    onStatus: function (cb) {
      if (typeof cb !== 'function') return function () {};
      statusListeners.push(cb);
      return function () {
        var index = statusListeners.indexOf(cb);
        if (index >= 0) statusListeners.splice(index, 1);
      };
    },
    ingestExternal: ingestExternal,
    /* determinístico para testes; não é um caminho de produção */
    _tickFallback: function (at) {
      if (!state.fallback) startFallback();
      fallbackTicks++;
      return emitFrame('sim.state', fallbackPayload(typeof at === 'number' ? at : now()), 'local-sim', {
        provenance: 'OFFLINE', fallback: true
      });
    }
  };

  if (root) {
    root.HUD_TRANSPORT = api;
    if (foton && typeof foton.register === 'function') foton.register('transport', api);
  }
  return api;
});
