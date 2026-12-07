/*
 * loop.js — loop único de render e instrumentação (M0.3).
 *
 * Um só `requestAnimationFrame` para todo o HUD. Componentes registram um
 * renderer (id -> função) e o loop chama cada um uma vez por quadro. Quando a
 * aba fica oculta (`visibilitychange`), o loop cancela o rAF e para de medir;
 * ao voltar, retoma sem acumular um delta gigante.
 *
 * Métricas expostas por `getMetrics()`:
 *   - fps e p95 do intervalo entre quadros (janela móvel de 240 amostras);
 *   - droppedPct (intervalos > 1.5x o período de 60 Hz);
 *   - fcpMs (PerformanceObserver paint) e ttiMs (aproximação por navegação /
 *     primeiro quadro — Lighthouse não faz parte do toolchain, L2).
 *
 * Em dispositivo lento (`fps < 48` por pelo menos 60 amostras) o loop liga
 * `body.perf-lite`; o CSS desliga `backdrop-filter` e usa fundo sólido. É
 * medido, não subjetivo.
 *
 * UMD: no navegador instala `window.HUD_LOOP` e `FOTON.get('loop')`;
 * no Node devolve a factory.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var foton = opts.foton || (root && root.FOTON) || null;
  var doc = opts.document || (root && root.document) || null;
  var perf = opts.performance || (root && root.performance) || null;
  var raf = opts.requestAnimationFrame ||
    (root && root.requestAnimationFrame) ||
    function (fn) { return setTimeout(function () { fn(Date.now()); }, 16); };
  var caf = opts.cancelAnimationFrame ||
    (root && root.cancelAnimationFrame) ||
    function (handle) { clearTimeout(handle); };
  var setTimer = opts.setTimeout || (root && root.setTimeout) || setTimeout;
  var clearTimer = opts.clearTimeout || (root && root.clearTimeout) || clearTimeout;
  var now = opts.clock || function () { return Date.now(); };

  var WINDOW = opts.windowSize || 240;
  var SLOW_FPS = opts.slowFps || 48;
  var FAST_FPS = opts.fastFps || 55;

  var renderers = [];
  var intervals = [];
  var running = false;
  var paused = false;
  var handle = null;
  var pending = false;
  var lastTs = null;
  var firstTs = null;
  var frames = 0;
  var dropped = 0;
  var fcpMs = null;
  var ttiMs = null;
  var perfLite = false;
  var observer = null;
  var visibilityBound = false;

  function percentile(samples, p) {
    if (!samples.length) return null;
    var sorted = samples.slice().sort(function (a, b) { return a - b; });
    var index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Math.round(sorted[index] * 100) / 100;
  }

  function metrics() {
    var sample = intervals.slice(-120);
    var sum = 0;
    for (var i = 0; i < sample.length; i++) sum += sample[i];
    var avg = sample.length ? sum / sample.length : 0;
    var elapsed = firstTs !== null && lastTs !== null ? lastTs - firstTs : 0;
    return {
      fps: avg > 0 ? Math.round((1000 / avg) * 10) / 10 : 0,
      p95FrameMs: percentile(sample, 0.95),
      dropped: dropped,
      droppedPct: intervals.length ? Math.round((dropped / intervals.length) * 1000) / 10 : 0,
      samples: intervals.length,
      frames: frames,
      elapsedMs: elapsed,
      fcpMs: fcpMs,
      ttiMs: ttiMs,
      perfLite: perfLite,
      running: running,
      paused: paused
    };
  }

  function emit(name, payload) {
    if (foton && typeof foton.emit === 'function') {
      try { foton.emit(name, payload); } catch (e) { /* barramento isola listeners */ }
    }
  }

  function applyPerfLite(next) {
    if (perfLite === next) return;
    perfLite = next;
    if (doc && doc.body && doc.body.classList) {
      if (next) doc.body.classList.add('perf-lite');
      else doc.body.classList.remove('perf-lite');
    }
    emit('loop:perf', { perfLite: perfLite, metrics: metrics() });
  }

  function evaluatePerf() {
    if (intervals.length < 60) return;
    var sample = intervals.slice(-120);
    var sum = 0;
    for (var i = 0; i < sample.length; i++) sum += sample[i];
    var fps = sample.length ? 1000 / (sum / sample.length) : 0;
    if (fps < SLOW_FPS) applyPerfLite(true);
    else if (fps > FAST_FPS) applyPerfLite(false);
  }

  function schedule() {
    if (!running || paused || pending) return;
    pending = true;
    handle = raf(frame);
  }

  function processFrame(ts) {
    if (!running || paused) return null;
    var stamp = typeof ts === 'number' ? ts : now();
    var delta = lastTs === null ? 0 : stamp - lastTs;
    if (delta > 0) {
      intervals.push(delta);
      if (intervals.length > WINDOW) intervals.splice(0, intervals.length - WINDOW);
      if (delta > 25) dropped++;
    }
    if (firstTs === null) {
      firstTs = stamp;
      if (ttiMs === null) ttiMs = estimateTti();
      emit('loop:first-frame', { at: stamp, ttiMs: ttiMs, fcpMs: fcpMs });
    }
    lastTs = stamp;
    frames++;

    var ctx = {
      timestamp: stamp,
      frame: frames,
      delta: Math.round(delta * 100) / 100,
      metrics: null
    };
    for (var i = 0; i < renderers.length; i++) {
      var item = renderers[i];
      try {
        item.fn(ctx);
      } catch (e) {
        if (root && root.console && root.console.warn) {
          root.console.warn('[loop] renderer "' + item.id + '" falhou:', e);
        }
      }
    }

    if (frames % 30 === 0) evaluatePerf();
    return ctx;
  }

  function frame(ts) {
    pending = false;
    handle = null;
    processFrame(ts);
    schedule();
  }

  function estimateTti() {
    if (!perf) return null;
    try {
      if (typeof perf.getEntriesByType === 'function') {
        var nav = perf.getEntriesByType('navigation');
        if (nav && nav.length && typeof nav[0].domContentLoadedEventEnd === 'number') {
          return Math.round(nav[0].domContentLoadedEventEnd);
        }
      }
      if (typeof perf.now === 'function') return Math.round(perf.now());
    } catch (e) { /* performance indisponível */ }
    return null;
  }

  function readFcp() {
    if (!perf) return;
    try {
      if (typeof perf.getEntriesByName === 'function') {
        var entries = perf.getEntriesByName('first-contentful-paint');
        if (entries && entries.length) fcpMs = Math.round(entries[0].startTime);
      }
    } catch (e) { /* noop */ }
  }

  function observePaint() {
    if (!perf || !root || typeof root.PerformanceObserver !== 'function') return;
    try {
      observer = new root.PerformanceObserver(function (list) {
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].name === 'first-contentful-paint') {
            fcpMs = Math.round(entries[i].startTime);
            emit('loop:fcp', { fcpMs: fcpMs });
          }
        }
      });
      observer.observe({ type: 'paint', buffered: true });
    } catch (e) {
      observer = null;
    }
  }

  function onVisibility() {
    if (!doc) return;
    if (doc.hidden) {
      paused = true;
      if (handle !== null) { caf(handle); handle = null; pending = false; }
      emit('loop:paused', { at: now() });
    } else if (running) {
      paused = false;
      lastTs = null;
      emit('loop:resumed', { at: now() });
      schedule();
    }
  }

  function bindVisibility() {
    if (visibilityBound || !doc || typeof doc.addEventListener !== 'function') return;
    doc.addEventListener('visibilitychange', onVisibility);
    visibilityBound = true;
  }

  function start() {
    if (running) return false;
    running = true;
    paused = !!(doc && doc.hidden);
    readFcp();
    observePaint();
    bindVisibility();
    if (!paused) schedule();
    emit('loop:started', { at: now() });
    return true;
  }

  function stop() {
    running = false;
    paused = false;
    pending = false;
    if (handle !== null) { caf(handle); handle = null; }
    if (observer && typeof observer.disconnect === 'function') observer.disconnect();
    emit('loop:stopped', { at: now() });
  }

  function register(id, fn) {
    if (typeof fn !== 'function') return function () {};
    var entry = { id: String(id || 'renderer-' + renderers.length), fn: fn };
    renderers.push(entry);
    if (running) schedule();
    return function () {
      var index = renderers.indexOf(entry);
      if (index >= 0) renderers.splice(index, 1);
    };
  }

  var api = {
    contract: 'loop/v1',
    start: start,
    stop: stop,
    register: register,
    subscribe: function (fn) { return register('subscriber', fn); },
    getMetrics: metrics,
    isRunning: function () { return running; },
    isPaused: function () { return paused; },
    markInteractive: function (at) { ttiMs = typeof at === 'number' ? at : now(); },
    /* avanço manual determinístico para testes de unidade */
    _step: function (ts) { return processFrame(typeof ts === 'number' ? ts : now()); }
  };

  if (root) {
    root.HUD_LOOP = api;
    if (foton && typeof foton.register === 'function') foton.register('loop', api);
  }
  return api;
});
