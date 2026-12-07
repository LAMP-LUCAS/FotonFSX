/*
 * client.js — M1.1: leitura read-only dos tópicos de rádio no relay.
 *
 * Por que existe: `js/ws-client.js` (Onda 0) só roteia `sim.state` e
 * `vas.metrics`, e `js/kneeboard/feed.js` ignora `radio.*` de propósito —
 * ambos pertencem a outras lanes e não podem ser editados pela o1. O relay,
 * porém, já publica `radio.state`/`radio.degraded` em `/sim` e no path
 * agregado `/kneeboard`. Este módulo é apenas um TAP de leitura: abre uma
 * conexão no path agregado, valida cada payload com `HUD_VALIDATORS` e
 * entrega o quadro ao engine e ao barramento `transport:frame` (store
 * canônico). Nenhum comando é escrito no simulador.
 *
 * UMD: no navegador instala `window.HUD_RADIO_CLIENT`; no Node devolve a
 * factory para os testes (`makeClient(null, { WebSocket, ... }).create(...)`).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.HUD_RADIO_CLIENT = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var RADIO_TOPICS = {
    'radio.state': true,
    'radio.state.v1': true,
    'radio.adapter': true,
    'radio.adapter.v1': true,
    'radio.degraded': true,
    'radio.degraded.v1': true
  };
  var RECONNECT_MIN_MS = 1000;
  var RECONNECT_MAX_MS = 30000;
  var FIRST_CONNECT_DELAY_MS = 200;

  function createClient(config) {
    var cfg = config || {};
    var engine = cfg.engine || null;
    var foton = cfg.foton || (root && root.FOTON) || null;
    var validators = cfg.validators || (root && root.HUD_VALIDATORS) ||
      (foton && typeof foton.get === 'function' ? foton.get('validators') : null);
    var WS = cfg.WebSocket || (root && root.WebSocket) || null;
    var loc = cfg.location || (root && root.location) || null;
    var setTimer = cfg.setTimeout || (root && root.setTimeout) || setTimeout;
    var clearTimer = cfg.clearTimeout || (root && root.clearTimeout) || clearTimeout;
    var now = cfg.clock || function () { return Date.now(); };

    var url = cfg.url || resolveUrl(loc);
    var socket = null;
    var stopped = false;
    var reconnectTimer = null;
    var reconnectDelay = RECONNECT_MIN_MS;
    var firstAttempt = true;
    var listeners = { frame: [], status: [], invalid: [] };

    var connection = {
      state: 'DESCONECTADO',
      url: url,
      attempts: 0,
      lastError: null,
      messages: 0,
      rejected: 0,
      openedAt: null
    };

    function emit(kind, payload) {
      var list = listeners[kind];
      for (var i = 0; i < list.length; i++) {
        try { list[i](payload); } catch (e) { /* listener isolado */ }
      }
    }

    function setState(state, error) {
      connection.state = state;
      if (error !== undefined) connection.lastError = error;
      if (engine && typeof engine.setLink === 'function') engine.setLink(state);
      emit('status', getStatus());
    }

    function validate(payload) {
      if (validators && typeof validators.validateRadioAdapter === 'function') {
        return validators.validateRadioAdapter(payload);
      }
      return { ok: false, errors: ['validadores de contrato ausentes'] };
    }

    function provenanceFor(payload) {
      // T0 chatter é ambiência do simulador (SIM); T1..T4 são fontes
      // externas ao vivo (LIVE). O selo OFFLINE só aparece sem link.
      return payload && payload.adapter_type === 'chatter' ? 'SIM' : 'LIVE';
    }

    function handleMessage(data) {
      var env;
      try {
        env = JSON.parse(data);
      } catch (e) {
        connection.rejected++;
        return { ok: false, errors: ['envelope inválido (parse error)'] };
      }
      if (!env || typeof env !== 'object' || typeof env.topic !== 'string') {
        connection.rejected++;
        return { ok: false, errors: ['envelope sem topic'] };
      }
      if (!RADIO_TOPICS[env.topic]) {
        // O path agregado entrega todos os tópicos; os demais pertencem a
        // outros painéis e são ignorados aqui (não rejeitados).
        return { ok: false, ignored: true, errors: [] };
      }

      var payload = env.payload !== undefined ? env.payload : env.data;
      if (!payload || typeof payload !== 'object') {
        connection.rejected++;
        var missing = { topic: env.topic, errors: ['payload objeto ausente'], receivedAt: now() };
        emit('invalid', missing);
        return { ok: false, errors: missing.errors };
      }

      var frame = {
        topic: env.topic,
        payload: payload,
        source: env.source || null,
        seq: typeof env.seq === 'number' ? env.seq : null,
        ts_utc: env.ts_utc || null,
        receivedAt: now()
      };

      // O engine é a fonte única de validação de telemetria; sem ele, o
      // cliente valida com o espelho canônico. Payload inválido nunca vira
      // quadro: incrementa `rejected`, alimenta o engine (para o painel
      // nomear a razão) e retorna erro.
      var check = { ok: true, errors: [] };
      if (engine && typeof engine.applyFrame === 'function') {
        check = engine.applyFrame(frame);
      } else {
        check = validate(payload);
      }
      if (!check.ok) {
        connection.rejected++;
        emit('invalid', {
          topic: env.topic,
          errors: check.errors || [],
          payload: payload,
          receivedAt: frame.receivedAt
        });
        return { ok: false, errors: check.errors || [] };
      }

      connection.messages++;
      emit('frame', frame);

      // Auditoria no store canônico: o store revalida antes de guardar.
      if (foton && typeof foton.emit === 'function') {
        try {
          foton.emit('transport:frame', {
            topic: 'radio.state',
            payload: payload,
            source: env.source || 'radio-svc',
            provenance: provenanceFor(payload),
            seq: typeof env.seq === 'number' ? env.seq : null,
            ts_utc: env.ts_utc || null,
            receivedAt: frame.receivedAt
          });
        } catch (e) { /* barramento isolado */ }
      }
      return { ok: true, frame: frame };
    }

    function scheduleReconnect() {
      if (stopped || reconnectTimer) return;
      reconnectTimer = setTimer(function () {
        reconnectTimer = null;
        connect();
      }, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
    }

    function openSocket() {
      if (stopped) return;
      if (!WS) {
        setState('DESCONECTADO', 'WebSocket indisponível neste ambiente');
        return;
      }
      setState('CONECTANDO');
      try {
        socket = new WS(url);
      } catch (e) {
        connection.lastError = e && e.message ? e.message : String(e);
        setState('DESCONECTADO', connection.lastError);
        scheduleReconnect();
        return;
      }

      socket.onopen = function () {
        reconnectDelay = RECONNECT_MIN_MS;
        connection.attempts = 0;
        connection.openedAt = now();
        connection.lastError = null;
        setState('CONECTADO');
      };
      socket.onmessage = function (ev) { handleMessage(ev && ev.data); };
      socket.onerror = function () {
        connection.lastError = 'erro de transporte WebSocket';
        emit('status', getStatus());
      };
      socket.onclose = function () {
        socket = null;
        connection.attempts++;
        setState('DESCONECTADO', connection.lastError || 'relay fechou a conexão');
        scheduleReconnect();
      };
    }

    function connect() {
      if (stopped) return false;
      if (socket && (socket.readyState === 0 || socket.readyState === 1)) return false;
      if (firstAttempt) {
        firstAttempt = false;
        setTimer(function () { openSocket(); }, cfg.firstDelayMs !== undefined ? cfg.firstDelayMs : FIRST_CONNECT_DELAY_MS);
        return true;
      }
      openSocket();
      return true;
    }

    function stop() {
      stopped = true;
      if (reconnectTimer) {
        clearTimer(reconnectTimer);
        reconnectTimer = null;
      }
      if (socket) {
        try { socket.close(); } catch (e) { /* noop */ }
        socket = null;
      }
      setState('DESCONECTADO', 'cliente encerrado');
    }

    function getStatus() {
      return {
        state: connection.state,
        url: connection.url,
        attempts: connection.attempts,
        lastError: connection.lastError,
        messages: connection.messages,
        rejected: connection.rejected,
        openedAt: connection.openedAt
      };
    }

    return {
      contract: 'radio-client/v1',
      topics: Object.keys(RADIO_TOPICS),
      connect: connect,
      stop: stop,
      getStatus: getStatus,
      _handleMessage: handleMessage,
      onFrame: function (cb) { if (typeof cb === 'function') listeners.frame.push(cb); },
      onStatus: function (cb) { if (typeof cb === 'function') listeners.status.push(cb); },
      onInvalid: function (cb) { if (typeof cb === 'function') listeners.invalid.push(cb); }
    };
  }

  function overrideUrl(loc) {
    try {
      if (root && typeof root.FOTON_RADIO_WS === 'string' && /^wss?:\/\//i.test(root.FOTON_RADIO_WS)) {
        return root.FOTON_RADIO_WS;
      }
      if (!loc) return null;
      var params = new URLSearchParams(loc.search || '');
      var value = params.get('radio_ws');
      if (!value) return null;
      var host = loc.hostname;
      var local = host === '' || host === 'localhost' || host === '127.0.0.1' || host === '::1';
      if (!local) return null;
      return /^wss?:\/\//i.test(value) ? value : null;
    } catch (e) {
      return null;
    }
  }

  function resolveUrl(loc) {
    var override = overrideUrl(loc);
    if (override) return override;
    var port = (root && root.FOTON_WS_PORT) || 9001;
    var host = (loc && loc.hostname) || 'localhost';
    return 'ws://' + host + ':' + port + '/kneeboard';
  }

  var api = {
    contract: 'radio-client/v1',
    topics: Object.keys(RADIO_TOPICS),
    create: createClient,
    resolveUrl: resolveUrl
  };

  if (root && root.FOTON && typeof root.FOTON.register === 'function') {
    try { root.FOTON.register('radioClient', api); } catch (e) { /* barramento isolado */ }
  }
  return api;
});
