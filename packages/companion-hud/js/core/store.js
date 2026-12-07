/*
 * store.js — store central com validação e dirty flags (M0.2).
 *
 * Fronteira de confiança: todo quadro vindo do transporte passa por
 * `HUD_VALIDATORS.validateFrame` ANTES de tocar o estado. Quadro inválido é
 * descartado, contabilizado em `stats.rejected` e nunca dispara render.
 *
 * O store reaproveita o barramento `FOTON` (on/emit) e não conhece DOM:
 *   - `transport:frame` -> ingest(topic, payload, meta);
 *   - `store:update`    -> tópico aceito (dirty flag ligada);
 *   - `store:rejected`  -> quadro inválido descartado com motivo.
 *
 * Tetos: 60 amostras por histórico e 200 contatos de tráfego. O payload
 * guardado é sempre a última amostra válida; o histórico é metadata leve.
 *
 * UMD: no navegador instala `window.HUD_STORE` e `FOTON.get('store')`;
 * no Node devolve a factory.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var HISTORY_LIMIT = opts.historyLimit || 60;
  var TRAFFIC_LIMIT = opts.trafficLimit || 200;
  var foton = opts.foton || (root && root.FOTON) || null;
  var validators = opts.validators || (root && root.HUD_VALIDATORS) ||
    (foton && typeof foton.get === 'function' ? foton.get('validators') : null);

  var entries = Object.create(null);
  var history = Object.create(null);
  var dirty = Object.create(null);
  var dirtyOrder = [];
  var stats = {
    accepted: 0,
    rejected: 0,
    lastUpdateAt: null,
    lastReject: null,
    byTopic: Object.create(null)
  };

  function topicStats(topic) {
    if (!stats.byTopic[topic]) stats.byTopic[topic] = { accepted: 0, rejected: 0 };
    return stats.byTopic[topic];
  }

  function markDirty(topic) {
    if (!dirty[topic]) {
      dirty[topic] = true;
      dirtyOrder.push(topic);
    }
  }

  function pushHistory(topic, entry) {
    var list = history[topic] || (history[topic] = []);
    list.push({
      seq: entry.seq,
      ts_utc: entry.ts_utc,
      source: entry.source,
      provenance: entry.provenance,
      receivedAt: entry.receivedAt,
      fallback: entry.fallback,
      count: entry.count
    });
    if (list.length > HISTORY_LIMIT) list.splice(0, list.length - HISTORY_LIMIT);
  }

  function normalizePayload(topic, payload) {
    if (topic !== 'traffic.state' || !payload || !Array.isArray(payload.aircraft)) {
      return { payload: payload, truncated: false };
    }
    if (payload.aircraft.length <= TRAFFIC_LIMIT) {
      return { payload: payload, truncated: false };
    }
    var copy = {};
    for (var key in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) copy[key] = payload[key];
    }
    copy.aircraft = payload.aircraft.slice(0, TRAFFIC_LIMIT);
    copy.count = copy.aircraft.length;
    return { payload: copy, truncated: true };
  }

  function emit(name, payload) {
    if (foton && typeof foton.emit === 'function') {
      try { foton.emit(name, payload); } catch (e) { /* barramento já isola listeners */ }
    }
  }

  function rejectFrame(topic, errors, face) {
    var now = Date.now();
    var rejectedTopic = topic || (validators ? validators.canonicalTopic(face.topic) : null) || String(face.topic || '?');
    stats.rejected++;
    topicStats(rejectedTopic).rejected++;
    var reject = {
      topic: rejectedTopic,
      errors: errors || [],
      provenance: face.provenance || 'OFFLINE',
      receivedAt: now
    };
    stats.lastReject = reject;
    emit('store:rejected', reject);
    return { ok: false, topic: rejectedTopic, errors: reject.errors, entry: null };
  }

  function ingest(frame) {
    var now = Date.now();
    var face = frame && typeof frame === 'object' ? frame : {};
    var validation = validators
      ? validators.validateFrame(face)
      : { ok: false, errors: ['$: validadores ausentes'], topic: null };

    if (!validation.ok) {
      return rejectFrame(validation.topic, validation.errors, face);
    }

    var topic = validation.topic;
    var normalized = normalizePayload(topic, face.payload);
    var payload = normalized.payload;
    /*
     * Proveniência gravada: apenas SIM | LIVE | OFFLINE. `validateFrame`
     * já recusou qualquer `face.provenance` fora desse enum (o quadro foi
     * descartado em `rejectFrame` acima), então aqui só resta proveniência
     * válida ou ausente — ausente é derivada de `validators.provenanceOf`.
     */
    var provenance = face.provenance;
    if (!provenance) {
      provenance = validators && validators.provenanceOf
        ? validators.provenanceOf(face.source, { external: face.external })
        : 'OFFLINE';
    }
    var entry = {
      topic: topic,
      payload: payload,
      provenance: provenance,
      source: face.source || null,
      seq: typeof face.seq === 'number' ? face.seq : null,
      ts_utc: face.ts_utc || (payload && payload.ts_utc) || null,
      receivedAt: now,
      latencyMs: typeof face.latencyMs === 'number' ? face.latencyMs : null,
      fallback: !!face.fallback,
      truncated: normalized.truncated,
      count: payload && typeof payload.count === 'number' ? payload.count : null
    };

    entries[topic] = entry;
    pushHistory(topic, entry);
    markDirty(topic);
    stats.accepted++;
    stats.lastUpdateAt = now;
    topicStats(topic).accepted++;

    emit('store:update', { topic: topic, entry: entry, dirty: dirtyOrder.slice() });
    return { ok: true, topic: topic, errors: [], entry: entry };
  }

  function ingestEnvelope(envelope) {
    if (!validators) return ingest({ topic: envelope && envelope.topic, payload: envelope && envelope.payload });
    var result = validators.validateEnvelopeAndPayload(envelope);
    if (!result.ok) {
      return rejectFrame(result.topic, result.errors, {
        topic: envelope && envelope.topic,
        source: envelope && envelope.source,
        provenance: validators.provenanceOf(envelope && envelope.source)
      });
    }
    return ingest({
      topic: envelope.topic,
      payload: envelope.payload,
      source: envelope.source,
      seq: envelope.seq,
      ts_utc: envelope.ts_utc,
      provenance: validators.provenanceOf(envelope.source)
    });
  }

  function get(topic) {
    var canonical = validators ? validators.canonicalTopic(topic) : topic;
    return entries[canonical || topic] || null;
  }

  function getPayload(topic) {
    var entry = get(topic);
    return entry ? entry.payload : null;
  }

  function isDirty(topic) {
    var canonical = validators ? validators.canonicalTopic(topic) : topic;
    return !!dirty[canonical || topic];
  }

  function consumeDirty() {
    var list = dirtyOrder.slice();
    dirty = Object.create(null);
    dirtyOrder = [];
    return list;
  }

  function getHistory(topic) {
    var canonical = validators ? validators.canonicalTopic(topic) : topic;
    return (history[canonical || topic] || []).slice();
  }

  function getStats() {
    var byTopic = {};
    for (var key in stats.byTopic) {
      if (Object.prototype.hasOwnProperty.call(stats.byTopic, key)) {
        byTopic[key] = {
          accepted: stats.byTopic[key].accepted,
          rejected: stats.byTopic[key].rejected
        };
      }
    }
    return {
      accepted: stats.accepted,
      rejected: stats.rejected,
      lastUpdateAt: stats.lastUpdateAt,
      lastReject: stats.lastReject,
      byTopic: byTopic
    };
  }

  function getState() {
    var topics = {};
    for (var key in entries) {
      if (Object.prototype.hasOwnProperty.call(entries, key)) {
        topics[key] = {
          topic: entries[key].topic,
          provenance: entries[key].provenance,
          receivedAt: entries[key].receivedAt,
          count: entries[key].count,
          fallback: entries[key].fallback
        };
      }
    }
    return { topics: topics, dirty: dirtyOrder.slice(), stats: getStats() };
  }

  function clear() {
    entries = Object.create(null);
    history = Object.create(null);
    dirty = Object.create(null);
    dirtyOrder = [];
    stats = {
      accepted: 0,
      rejected: 0,
      lastUpdateAt: null,
      lastReject: null,
      byTopic: Object.create(null)
    };
    emit('store:cleared', { at: Date.now() });
  }

  var unsubscribe = null;
  if (foton && typeof foton.on === 'function' && opts.autoSubscribe !== false) {
    unsubscribe = foton.on('transport:frame', function (frame) { ingest(frame); });
  }

  var api = {
    contract: 'store/v1',
    limits: { history: HISTORY_LIMIT, traffic: TRAFFIC_LIMIT },
    ingest: ingest,
    ingestEnvelope: ingestEnvelope,
    get: get,
    getPayload: getPayload,
    getState: getState,
    getStats: getStats,
    getHistory: getHistory,
    isDirty: isDirty,
    consumeDirty: consumeDirty,
    clear: clear,
    stop: function () { if (typeof unsubscribe === 'function') unsubscribe(); },
    hasValidators: !!validators
  };

  if (root) {
    root.HUD_STORE = api;
    if (foton && typeof foton.register === 'function') foton.register('store', api);
  }
  return api;
});
