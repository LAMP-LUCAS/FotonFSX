/*
 * ws-client.js — Cliente WebSocket do companion-hud (Onda 0).
 * Conecta em ws://<host>:9001/sim, parseia envelopes event.envelope.v1,
 * expõe fluxos de sim.state / vas.metrics e o estado derivado do campo `source`.
 *
 * Badge: LIVE (source live/sim-bridge), REPLAY (source synthetic/sim-mock),
 * DESCONECTADO (readyState != OPEN). Reconexão automática com backoff.
 */
(function () {
  'use strict';

  // Porta negociada pelo orquestrador (scripts/stack_up.py) via js/endpoint.js.
  // Sem stack_up, cai na porta canônica 9001 da Onda 0.
  var WS_PORT = window.FOTON_WS_PORT || 9001;
  // default /sim preserva compatibilidade com testes/mocks existentes.
  // Para receber também tópicos externos no mesmo socket, configure window.FOTON_WS_PATH='/hud'.
  var WS_PATH = window.FOTON_WS_PATH || '/sim';
  var WS_URL = 'ws://' + (location.hostname || 'localhost') + ':' + WS_PORT + WS_PATH;
  var RECONNECT_MIN_MS = 1000;
  var RECONNECT_MAX_MS = 30000;
  // Pequeno fôlego apenas na PRIMEIRA tentativa: evita que o HUD tente abrir o
  // WebSocket antes de o DOM estar pronto e antes de o ws-relay terminar de subir.
  var FIRST_CONNECT_DELAY_MS = 300;

  var socket = null;
  var reconnectDelay = RECONNECT_MIN_MS;
  var reconnectTimer = null;
  var stopped = false;

  var state = 'DESCONECTADO'; // LIVE | REPLAY | DESCONECTADO
  var source = null;
  var parseErrors = 0;

  var stateListeners = [];
  var vasListeners = [];
  var statusListeners = [];

  function emit(listeners, value) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](value); } catch (e) { console.warn('[ws-client] listener falhou:', e); }
    }
  }

  function setStatus(next, src) {
    state = next;
    source = src === undefined ? source : src;
    var snapshot = { state: state, source: source, parseErrors: parseErrors };
    emit(statusListeners, snapshot);
    if (window.FOTON) window.FOTON.emit('ws:status', snapshot);
  }

  function statusFromSource(src) {
    if (src === 'live' || src === 'sim-bridge') return 'LIVE';
    if (src === 'synthetic' || src === 'sim-mock') return 'REPLAY';
    return 'REPLAY'; // qualquer outra origem não-live é tratada como replay
  }

  function onMessage(ev) {
    var env;
    try {
      env = JSON.parse(ev.data);
    } catch (e) {
      parseErrors++;
      console.warn('[ws-client] envelope inválido (parse error #' + parseErrors + '):', ev.data);
      emit(statusListeners, { state: state, source: source, parseErrors: parseErrors });
      return;
    }

    if (!env || typeof env !== 'object' || typeof env.topic !== 'string') {
      parseErrors++;
      console.warn('[ws-client] envelope sem topic (parse error #' + parseErrors + ')');
      return;
    }

    // Badge deriva SOMENTE do campo source do envelope (nunca de heurística).
    if (typeof env.source === 'string') {
      setStatus(statusFromSource(env.source), env.source);
    }

    if (env.topic === 'sim.state' && env.payload) {
      emit(stateListeners, env.payload);
      if (window.FOTON) window.FOTON.emit('ws:state', env.payload);
    } else if (env.topic === 'vas.metrics' && env.payload) {
      emit(vasListeners, env.payload);
      if (window.FOTON) window.FOTON.emit('ws:vas', env.payload);
    } else if (env.topic === 'sources.health' && env.payload) {
      if (window.FOTON) window.FOTON.emit('ws:sources_health', env.payload);
    } else if (env.topic === 'quota.event' && env.payload) {
      if (window.FOTON) window.FOTON.emit('ws:quota_event', env.payload);
    }
  }

  function domReady() {
    var state = document && document.readyState;
    return !state || state === 'interactive' || state === 'complete';
  }

  function whenDomReady(fn) {
    if (domReady()) { fn(); return; }
    if (document && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  var firstAttempt = true;

  function connect() {
    if (stopped) return;
    var open = function () { if (!stopped) openSocket(WS_URL); };
    // Primeira conexão: só tenta após o DOM estar pronto e com um pequeno atraso,
    // para não disputar com o ws-relay que ainda está subindo.
    if (firstAttempt) {
      firstAttempt = false;
      whenDomReady(function () {
        setTimeout(open, FIRST_CONNECT_DELAY_MS);
      });
      return;
    }
    open();
  }

  function openSocket(url) {
    if (stopped) return;
    setStatus('DESCONECTADO');
    try {
      socket = new WebSocket(url);
    } catch (e) {
      console.warn('[ws-client] falha ao abrir WebSocket (' + url + '):', e && e.message ? e.message : String(e));
      scheduleReconnect();
      return;
    }

    socket.onopen = function () {
      reconnectDelay = RECONNECT_MIN_MS;
      // Estado permanece DESCONECTADO até chegar o primeiro envelope com `source`.
    };

    socket.onmessage = onMessage;

    socket.onerror = function (e) {
      console.warn('[ws-client] erro no WebSocket (' + url + '):', e);
    };

    socket.onclose = function () {
      setStatus('DESCONECTADO');
      scheduleReconnect();
    };
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  var api = {
    connect: connect,
    getStatus: function () { return { state: state, source: source, parseErrors: parseErrors }; },
    onState: function (cb) { stateListeners.push(cb); },
    onVas: function (cb) { vasListeners.push(cb); },
    onStatus: function (cb) { statusListeners.push(cb); },
    stop: function () {
      stopped = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (socket) { try { socket.close(); } catch (e) {} }
      setStatus('DESCONECTADO');
    }
  };

  window.HUD_WS = api; // compatibilidade com módulos legados
  if (window.FOTON) window.FOTON.register('ws', api);
})();
