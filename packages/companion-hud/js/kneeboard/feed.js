/*
 * feed.js — Cliente do relay de contratos externos do kneeboard (FATIA 1).
 *
 * L-W7 (ratificada 05/12/2026): os services da Lane A publicam via relay no
 * WS 9001 com o path `/sim` preservado. Este módulo abre uma conexão própria
 * de leitura no mesmo relay, porque `js/ws-client.js` (Onda 0) só roteia
 * `sim.state` e `vas.metrics` e não pode ser editado por esta lane.
 *
 * Responsabilidades:
 *  - escutar `weather.state.v1`, `traffic.state.v1`, `ortho.basemap` e
 *    `sdr.monitor.v1` (nunca chamar API externa diretamente);
 *  - guardar a última entrada recebida por tópico com timestamp local;
 *  - expor o estado da conexão para os painéis decidirem degradação;
 *  - reconectar com backoff (mesmo padrão do ws-client da Onda 0).
 *
 * Não valida schema por tópico: cada painel valida o que consome e degrada
 * de forma visível quando o contrato falta, está inválido ou está obsoleto.
 */
(function () {
  'use strict';

  var KB = window.HUD_KNEEBOARD = window.HUD_KNEEBOARD || {};
  var U = KB.util;

  // Tópicos canônicos como o relay da Lane A publica (o sufixo `.v1` é nome
  // de contrato/arquivo). Aceitamos a variante com `.v1` por tolerância.
  var TOPICS = ['weather.state', 'traffic.state', 'ortho.basemap', 'sdr.monitor', 'sources.health', 'quota.event'];
  var TOPIC_ALIASES = {
    'weather.state': 'weather.state',
    'weather.state.v1': 'weather.state',
    'traffic.state': 'traffic.state',
    'traffic.state.v1': 'traffic.state',
    'sdr.monitor': 'sdr.monitor',
    'sdr.monitor.v1': 'sdr.monitor',
    'ortho.basemap': 'ortho.basemap',
    'ortho.basemap.v1': 'ortho.basemap',
    'sources.health': 'sources.health',
    'sources.health.v1': 'sources.health',
    'quota.event': 'quota.event',
    'quota.event.v1': 'quota.event'
  };
  var RECONNECT_MIN_MS = 1000;
  var RECONNECT_MAX_MS = 30000;
  // Pequeno fôlego apenas na PRIMEIRA tentativa: evita abrir o WebSocket antes
  // do DOM estar pronto e antes de o relay terminar de subir.
  var FIRST_CONNECT_DELAY_MS = 300;

  function canonicalTopic(topic) {
    return typeof topic === 'string' ? (TOPIC_ALIASES[topic] || null) : null;
  }

  /*
   * O relay da Lane A preserva `/sim` como espelho EXATO dos tópicos do
   * sim-bridge — ou seja, `/sim` NÃO carrega os contratos externos. Tópicos
   * de contrato são servidos em `/weather`, `/traffic`, `/sdr`, `/basemap` e
   * qualquer path desconhecido agrega todos. Usamos `/kneeboard` (path
   * desconhecido para o relay) para receber somente leitura de todos os
   * tópicos em uma conexão, sem editar `js/ws-client.js` (que segue no
   * `/sim` para `sim.state`). No modo degradado, o relay entrega o último
   * estado conhecido imediatamente, com degraded/stale — o painel decide.
   */
  function defaultUrl() {
    var port = window.FOTON_WS_PORT || 9001;
    return 'ws://' + (location.hostname || 'localhost') + ':' + port + '/kneeboard';
  }

  /*
   * Override de desenvolvimento para a rodada de captura (mock relay local).
   * Aceito apenas em localhost para não transformar o HUD em cliente WS
   * arbitrário quando servido em rede.
   */
  function overrideUrl() {
    try {
      var params = new URLSearchParams(location.search);
      var url = params.get('kb_ws');
      if (!url) return null;
      var host = location.hostname;
      var local = host === '' || host === 'localhost' || host === '127.0.0.1' || host === '::1';
      if (!local) return null;
      if (!/^wss?:\/\//i.test(url)) return null;
      return url;
    } catch (e) {
      return null;
    }
  }

  var url = overrideUrl() || defaultUrl();
  var usingOverride = url !== defaultUrl();

  var connection = {
    state: 'DESCONECTADO', // DESCONECTADO | CONECTANDO | CONECTADO
    url: url,
    overridden: usingOverride,
    since: Date.now(),
    openedAt: null,
    attempts: 0,
    lastError: null,
    messages: 0,
    rejected: 0
  };

  var entries = {};       // topic -> {payload, ts_utc, source, seq, receivedAt}
  var byKey = {};         // topic -> { key -> entry } (multi-entity: sources.health/quota.event)
  var listeners = [];
  var socket = null;
  var stopped = false;
  var reconnectTimer = null;
  var reconnectDelay = RECONNECT_MIN_MS;

  function notify(topic) {
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](topic, entries[topic] || null, connection);
      } catch (e) {
        console.warn('[kneeboard/feed] listener falhou:', e);
      }
    }
  }

  function setConnection(state, error) {
    connection.state = state;
    connection.since = Date.now();
    if (error !== undefined) connection.lastError = error;
    notify('connection');
  }

  function onMessage(ev) {
    var env;
    try {
      env = JSON.parse(ev.data);
    } catch (e) {
      connection.rejected++;
      console.warn('[kneeboard/feed] envelope inválido (parse error):', e);
      return;
    }

    if (!env || typeof env !== 'object' || typeof env.topic !== 'string') {
      connection.rejected++;
      console.warn('[kneeboard/feed] envelope sem topic — descartado');
      return;
    }

    var topic = canonicalTopic(env.topic);
    if (!topic) {
      // O path agregado também entrega sim.state/vas.metrics/radio.*; eles
      // pertencem ao HUD da Onda 0 e são ignorados aqui, não rejeitados.
      return;
    }

    var payload = env.payload;
    if (payload === undefined && env.data !== undefined) payload = env.data; // tolerância a relay que usa `data`
    if (!payload || typeof payload !== 'object') {
      connection.rejected++;
      console.warn('[kneeboard/feed] tópico "' + env.topic + '" sem payload objeto — descartado');
      return;
    }

        var entry = {
      topic: topic,
      wire_topic: env.topic,
      payload: payload,
      ts_utc: env.ts_utc || null,
      source: env.source || null,
      seq: typeof env.seq === 'number' ? env.seq : null,
      receivedAt: Date.now()
    };
    entries[topic] = entry;
    if ((topic === 'sources.health' || topic === 'quota.event') && payload && payload.source_id) {
      byKey[topic] = byKey[topic] || {};
      byKey[topic][String(payload.source_id)] = entry;
    }
    connection.lastMessageAt = entry.receivedAt;
    connection.messages++;
    notify(topic);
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
    if (socket && (socket.readyState === 0 || socket.readyState === 1)) return;
    var open = function () { if (!stopped) openSocket(url); };
    // Primeira conexão: só tenta após o DOM estar pronto e com um pequeno atraso,
    // para não disputar com o relay que ainda está subindo.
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
    setConnection('CONECTANDO');
    try {
      socket = new WebSocket(url);
    } catch (e) {
      connection.lastError = e && e.message ? e.message : String(e);
      console.warn('[kneeboard/feed] falha ao abrir WebSocket (' + url + '):', connection.lastError);
      setConnection('DESCONECTADO', connection.lastError);
      scheduleReconnect();
      return;
    }

    socket.onopen = function () {
      reconnectDelay = RECONNECT_MIN_MS;
      connection.attempts = 0;
      connection.openedAt = Date.now();
      connection.lastError = null;
      setConnection('CONECTADO');
    };

    socket.onmessage = onMessage;

    socket.onerror = function () {
      connection.lastError = 'erro de transporte WebSocket';
      console.warn('[kneeboard/feed] erro no WebSocket do relay (' + url + ')');
    };

    socket.onclose = function () {
      socket = null;
      connection.attempts++;
      setConnection('DESCONECTADO', connection.lastError || 'relay fechou a conexão');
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

  function stop() {
    stopped = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      try { socket.close(); } catch (e) { /* noop */ }
      socket = null;
    }
    setConnection('DESCONECTADO', 'cliente encerrado');
  }

  function get(topic) {
    return entries[canonicalTopic(topic) || topic] || null;
  }

  function getAll(topic) {
    var t = canonicalTopic(topic) || topic;
    var m = byKey[t];
    if (!m) {
      var one = entries[t];
      return one ? [one] : [];
    }
    var out = [];
    for (var k in m) { if (Object.prototype.hasOwnProperty.call(m, k)) out.push(m[k]); }
    return out;
  }

  function getConnection() {
    return {
      state: connection.state,
      url: connection.url,
      overridden: connection.overridden,
      since: connection.since,
      openedAt: connection.openedAt,
      attempts: connection.attempts,
      lastError: connection.lastError,
      messages: connection.messages,
      rejected: connection.rejected
    };
  }

  /*
   * Presença de uma fonte: decide entre ok / degradado / ausente a partir
   * da conexão e da idade da última entrada do tópico. `graceMs` é o tempo
   * tolerado após abrir a conexão antes de declarar o contrato ausente.
   */
  function presence(topic, options) {
    var opts = options || {};
    var graceMs = typeof opts.graceMs === 'number' ? opts.graceMs : 8000;
    var maxAgeMs = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : 60000;
    var label = opts.label || topic;
    var entry = get(topic);
    var conn = getConnection();
    var now = Date.now();

    if (!entry) {
      if (conn.state === 'CONECTADO') {
        var openAge = conn.openedAt ? now - conn.openedAt : 0;
        if (openAge < graceMs) {
          return { status: 'degraded', pending: true, ageMs: null, entry: null, reason: 'aguardando ' + label + ' no relay' };
        }
        return { status: 'absent', ageMs: null, entry: null, reason: label + ' não publicado no relay' };
      }
      return { status: 'absent', ageMs: null, entry: null, reason: 'relay ' + conn.state.toLowerCase() + ' — ' + label + ' indisponível' };
    }

    var ageMs = now - entry.receivedAt;
    if (conn.state !== 'CONECTADO') {
      return { status: 'absent', ageMs: ageMs, entry: entry, reason: 'relay desconectado — última ' + label + ' ' + U.fmtAge(ageMs) };
    }
    if (ageMs > maxAgeMs) {
      return { status: 'degraded', ageMs: ageMs, entry: entry, reason: 'sem atualização de ' + label + ' ' + U.fmtAge(ageMs) };
    }
    return { status: 'ok', ageMs: ageMs, entry: entry, reason: null };
  }

  KB.feed = {
    topics: TOPICS,
    connect: connect,
    stop: stop,
    get: get,
    getAll: getAll,
    getConnection: getConnection,
    presence: presence,
    subscribe: function (cb) {
      if (typeof cb === 'function') listeners.push(cb);
    }
  };

  if (window.FOTON) window.FOTON.register('feed', KB.feed);
})();
