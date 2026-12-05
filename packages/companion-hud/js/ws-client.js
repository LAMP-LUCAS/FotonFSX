(function () {
  'use strict';

  // URL hard-coded do sim-bridge (conforme ADR-005)
  var WS_URL = 'ws://localhost:9001/sim';

  // Backoff automático de reconexão: 2s, 4s, 8s, teto 30s
  var BACKOFF_STEPS = [2000, 4000, 8000];
  var BACKOFF_CAP = 30000;

  var ws = null;
  var reconnectTimer = null;
  var reconnectIndex = 0;
  var intentionalClose = false;

  // Status da conexão: 'conectado' | 'desconectado'
  window.connectionStatus = 'desconectado';

  // Callbacks preenchidos pelos demais scripts (map.js, vas-panel.js, telemetry.js)
  window.onSimState = null;
  window.onVasMetrics = null;
  window.onStatusChange = null;

  function setStatus(status) {
    if (window.connectionStatus !== status) {
      window.connectionStatus = status;
      if (typeof window.onStatusChange === 'function') {
        try {
          window.onStatusChange(status);
        } catch (err) {
          console.log('[ws-client] erro no callback onStatusChange:', err);
        }
      }
    }
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function nextBackoffDelay() {
    var delay = BACKOFF_STEPS[reconnectIndex];
    if (delay === undefined) {
      delay = BACKOFF_CAP;
    }
    // Avança o índice, mas mantém no teto após o último degrau
    if (reconnectIndex < BACKOFF_STEPS.length - 1) {
      reconnectIndex += 1;
    }
    return delay;
  }

  function resetBackoff() {
    reconnectIndex = 0;
  }

  function scheduleReconnect() {
    clearReconnectTimer();
    var delay = nextBackoffDelay();
    console.log('[ws-client] reconectando em ' + (delay / 1000) + 's...');
    reconnectTimer = setTimeout(connect, delay);
  }

  function closeSocket() {
    if (ws) {
      try {
        ws.close();
      } catch (err) {
        console.log('[ws-client] erro ao fechar WebSocket:', err);
      }
      ws = null;
    }
  }

  function isValidEnvelope(parsed) {
    if (parsed === null || typeof parsed !== 'object') {
      return false;
    }
    if (typeof parsed.version !== 'string') {
      return false;
    }
    if (typeof parsed.topic !== 'string') {
      return false;
    }
    if (typeof parsed.ts_utc !== 'string') {
      return false;
    }
    if (parsed.payload === undefined || parsed.payload === null) {
      return false;
    }
    return true;
  }

  function dispatch(parsed) {
    if (parsed.topic === 'sim.state') {
      if (typeof window.onSimState === 'function') {
        try {
          window.onSimState(parsed.payload);
        } catch (err) {
          console.log('[ws-client] erro no callback onSimState:', err);
        }
      }
    } else if (parsed.topic === 'vas.metrics') {
      if (typeof window.onVasMetrics === 'function') {
        try {
          window.onVasMetrics(parsed.payload);
        } catch (err) {
          console.log('[ws-client] erro no callback onVasMetrics:', err);
        }
      }
    }
  }

  function onMessage(event) {
    var parsed;
    try {
      parsed = JSON.parse(event.data);
    } catch (err) {
      // Erro de parse: tratado silenciosamente (apenas log no console)
      console.log('[ws-client] falha ao parsear mensagem:', err);
      return;
    }
    if (!isValidEnvelope(parsed)) {
      console.log('[ws-client] envelope inválido (campos obrigatórios ausentes):', parsed);
      return;
    }
    dispatch(parsed);
  }

  function onOpen() {
    console.log('[ws-client] conectado ao sim-bridge (' + WS_URL + ')');
    resetBackoff();
    intentionalClose = false;
    setStatus('conectado');
  }

  function onClose() {
    console.log('[ws-client] conexão fechada');
    ws = null;
    setStatus('desconectado');
    if (!intentionalClose) {
      scheduleReconnect();
    }
  }

  function onError(err) {
    console.log('[ws-client] erro no WebSocket:', err);
  }

  function connect() {
    if (ws) {
      return;
    }
    clearReconnectTimer();
    console.log('[ws-client] conectando em ' + WS_URL + '...');
    ws = new WebSocket(WS_URL);
    ws.onopen = onOpen;
    ws.onmessage = onMessage;
    ws.onclose = onClose;
    ws.onerror = onError;
  }

  // API pública exposta via variáveis globais (compatível com script tag simples)
  window.connect = connect;
  window.closeWs = function () {
    intentionalClose = true;
    clearReconnectTimer();
    closeSocket();
    setStatus('desconectado');
  };
  window.wsClient = {
    connect: connect,
    close: window.closeWs
  };
})();
