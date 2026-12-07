/*
 * engine.js — M1.1: núcleo puro do rádio ativo (sem DOM, sem WebSocket).
 *
 * Contrato canônico: `contracts/radio.adapter.v1.json`.
 *  - cada quadro de estado é uma resposta `kind: "response"` de UM adapter;
 *  - o engine acumula a última resposta válida por `adapter_type`;
 *  - tiers T0..T4 (chatter, liveatc, sdr-local, sdr-web, mumble-propagation);
 *  - modos sim-comms (default), radio-overlay, radio-only;
 *  - fallback automático para sim-comms em < 5 s quando o tier selecionado
 *    reporta health degraded/unavailable, status degraded/error, fica velho
 *    ou o tópico `radio.degraded` é publicado.
 *
 * O engine NÃO inventa telemetria: payload inválido é rejeitado e o painel
 * degrada nomeando a razão. Nenhum comando é enviado ao simulador; os
 * comandos são construídos/validados localmente e registrados como intenção
 * do operador.
 *
 * UMD: no navegador instala `window.HUD_RADIO_ENGINE`; no Node devolve a
 * factory para os testes (`makeEngine(null, { validators, clock })`).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.HUD_RADIO_ENGINE = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var defaultClock = typeof opts.clock === 'function'
    ? opts.clock
    : function () { return Date.now(); };
  var defaultValidators = opts.validators || (root && root.HUD_VALIDATORS) || null;
  var foton = opts.foton || (root && root.FOTON) || null;

  var TIERS = [
    { tier: 0, adapter_type: 'chatter', label: 'T0 · Chatter', short: 'T0' },
    { tier: 1, adapter_type: 'liveatc', label: 'T1 · LiveATC', short: 'T1' },
    { tier: 2, adapter_type: 'sdr-local', label: 'T2 · SDR local', short: 'T2' },
    { tier: 3, adapter_type: 'sdr-web', label: 'T3 · SDR web', short: 'T3' },
    { tier: 4, adapter_type: 'mumble-propagation', label: 'T4 · Mumble', short: 'T4' }
  ];
  var TIER_BY_TYPE = {};
  for (var t = 0; t < TIERS.length; t++) TIER_BY_TYPE[TIERS[t].adapter_type] = TIERS[t];
  // `mumble` e `mumble-propagation` são o mesmo tier T4 no contrato; o alias
  // evita rejeitar telemetria válida só por causa do nome curto.
  TIER_BY_TYPE.mumble = TIERS[4];

  var MODES = ['sim-comms', 'radio-overlay', 'radio-only'];
  var ACTIONS = ['tune', 'play', 'pause', 'mute', 'status', 'health'];
  var STATUSES = ['idle', 'playing', 'paused', 'muted', 'degraded', 'error'];
  var HEALTHS = ['healthy', 'degraded', 'unavailable'];

  // O doc do radio-svc exige fallback em < 5 s. A resposta é considerada
  // velha em 4 s, então a decisão acontece antes do prazo mesmo com o tick
  // de render de 1 Hz do kneeboard.
  var FALLBACK_STALE_MS = 4000;
  var FALLBACK_DEADLINE_MS = 5000;

  function isNum(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function indexOf(list, value) {
    return list.indexOf(value);
  }

  function validTier(value) {
    return typeof value === 'number' && value >= 0 && value <= 4 && Math.floor(value) === value;
  }

  function ageText(ms) {
    if (!isNum(ms) || ms < 0) return 'idade desconhecida';
    if (ms < 5000) return 'agora';
    if (ms < 60000) return 'há ' + Math.round(ms / 1000) + 's';
    if (ms < 3600000) return 'há ' + Math.round(ms / 60000) + 'min';
    return 'há ' + Math.round(ms / 3600000) + 'h';
  }

  function createEngine(config) {
    var cfg = config || {};
    var clock = typeof cfg.clock === 'function' ? cfg.clock : defaultClock;
    var validators = cfg.validators || defaultValidators;

    var link = 'DESCONECTADO';
    var linkSince = clock();
    var selectedTier = 0;
    var mode = 'sim-comms';
    var tunedFreq = null;

    var adapters = Object.create(null);
    var degradedEvents = Object.create(null);
    var lastValidAt = null;
    var lastInvalid = null;
    var invalidCount = 0;
    var lastCommand = null;

    function validate(payload) {
      if (validators && typeof validators.validateRadioAdapter === 'function') {
        return validators.validateRadioAdapter(payload);
      }
      // Sem validadores não há como provar o contrato: nunca aceitar.
      return { ok: false, errors: ['validadores de contrato ausentes'] };
    }

    function recordInvalid(topic, errors, payload, at) {
      lastInvalid = {
        topic: topic || 'radio.state',
        errors: errors || [],
        at: isNum(at) ? at : clock(),
        payload: payload || null
      };
      invalidCount++;
      return lastInvalid;
    }

    function setLink(state) {
      if (state !== 'DESCONECTADO' && state !== 'CONECTANDO' && state !== 'CONECTADO') {
        return { ok: false, errors: ['estado de link inválido'] };
      }
      if (link !== state) linkSince = clock();
      link = state;
      return { ok: true, link: link };
    }

    function selectTier(tier) {
      if (!validTier(tier)) return { ok: false, errors: ['tier deve ser inteiro 0..4'] };
      selectedTier = tier;
      return { ok: true, tier: selectedTier };
    }

    function setMode(next) {
      if (indexOf(MODES, next) < 0) return { ok: false, errors: ['modo inválido'] };
      mode = next;
      return { ok: true, mode: mode };
    }

    function buildCommand(action, extra) {
      if (indexOf(ACTIONS, action) < 0) return { ok: false, errors: ['ação inválida: ' + String(action)] };
      var e = extra || {};
      var tierDef = validTier(selectedTier) ? TIERS[selectedTier] : TIERS[0];
      var adapterType = e.adapter_type || tierDef.adapter_type;
      if (!TIER_BY_TYPE[adapterType]) return { ok: false, errors: ['adapter_type inválido: ' + String(adapterType)] };

      var command = {
        kind: 'command',
        adapter_type: adapterType,
        mode: e.mode || mode,
        ts_utc: e.ts_utc || new Date(clock()).toISOString(),
        action: action
      };
      if (e.freq_mhz !== undefined && e.freq_mhz !== null) {
        var freq = Number(e.freq_mhz);
        if (!isNum(freq)) return { ok: false, errors: ['freq_mhz não numérica'] };
        command.freq_mhz = freq;
      }
      if (e.gain_db !== undefined && e.gain_db !== null) {
        var gain = Number(e.gain_db);
        if (!isNum(gain)) return { ok: false, errors: ['gain_db não numérica'] };
        command.gain_db = gain;
      }
      if (action === 'tune' && command.freq_mhz === undefined) {
        return { ok: false, errors: ['tune exige freq_mhz'], command: command };
      }
      var check = validate(command);
      if (!check.ok) return { ok: false, errors: check.errors, command: command };
      return { ok: true, command: command };
    }

    function applyCommand(command) {
      if (!command || typeof command !== 'object') return { ok: false, errors: ['comando ausente'] };
      var check = validate(command);
      if (!check.ok) return { ok: false, errors: check.errors };
      if (command.kind !== 'command') return { ok: false, errors: ['kind deve ser command'] };
      lastCommand = {
        action: command.action,
        adapter_type: command.adapter_type,
        mode: command.mode,
        freq_mhz: isNum(command.freq_mhz) ? command.freq_mhz : null,
        gain_db: isNum(command.gain_db) ? command.gain_db : null,
        at: clock()
      };
      if (command.action === 'tune' && isNum(command.freq_mhz)) tunedFreq = command.freq_mhz;
      return { ok: true, command: lastCommand };
    }

    function applyFrame(frame) {
      var at = frame && isNum(frame.receivedAt) ? frame.receivedAt : clock();
      var payload = frame && frame.payload;
      var check = validate(payload);
      if (!check.ok) {
        recordInvalid(frame && frame.topic, check.errors, payload, at);
        return { ok: false, errors: check.errors };
      }
      if (payload.kind !== 'response') {
        var kindErrors = ['telemetria de estado exige kind "response"'];
        recordInvalid(frame && frame.topic, kindErrors, payload, at);
        return { ok: false, errors: kindErrors };
      }
      if (!TIER_BY_TYPE[payload.adapter_type]) {
        var typeErrors = ['adapter_type fora de T0..T4: ' + String(payload.adapter_type)];
        recordInvalid(frame && frame.topic, typeErrors, payload, at);
        return { ok: false, errors: typeErrors };
      }

      // Normaliza o alias `mumble` para a chave canônica do tier T4.
      var tierDef = TIER_BY_TYPE[payload.adapter_type];
      var adapterKey = tierDef.adapter_type;

      adapters[adapterKey] = {
        payload: payload,
        receivedAt: at,
        source: (frame && frame.source) || null,
        seq: frame && isNum(frame.seq) ? frame.seq : null,
        topic: (frame && frame.topic) || 'radio.state'
      };
      lastValidAt = at;
      lastInvalid = null;

      var degradedTopic = frame && (frame.topic === 'radio.degraded' || frame.topic === 'radio.degraded.v1');
      if (degradedTopic || payload.health !== 'healthy' || payload.status === 'degraded' || payload.status === 'error') {
        degradedEvents[adapterKey] = {
          at: at,
          reason: payload.detail || ('health ' + payload.health + ' / status ' + payload.status)
        };
      }
      return { ok: true, adapter_type: adapterKey };
    }

    function stateFor(def, at) {
      var entry = adapters[def.adapter_type] || null;
      var ageMs = entry ? Math.max(0, at - entry.receivedAt) : null;
      var fresh = !!(entry && ageMs <= FALLBACK_STALE_MS);
      var health = entry ? entry.payload.health : null;
      var status = entry ? entry.payload.status : null;
      var event = degradedEvents[def.adapter_type] || null;
      var eventFresh = !!(event && (!entry || event.at >= entry.receivedAt));
      var healthy = !!(entry &&
        entry.payload.ok !== false &&
        health === 'healthy' &&
        status !== 'degraded' &&
        status !== 'error' &&
        fresh &&
        !eventFresh);
      var visual = !entry ? 'STBY' : (!healthy ? 'DEG' : (status === 'playing' ? 'ON' : 'IDLE'));
      return {
        tier: def.tier,
        short: def.short,
        adapter_type: def.adapter_type,
        label: def.label,
        present: !!entry,
        fresh: fresh,
        healthy: healthy,
        ageMs: ageMs,
        health: health,
        status: status,
        ok: entry ? entry.payload.ok : null,
        freq_mhz: entry && isNum(entry.payload.freq_mhz) ? entry.payload.freq_mhz : null,
        detail: entry ? (entry.payload.detail || null) : null,
        receivedAt: entry ? entry.receivedAt : null,
        source: entry ? entry.source : null,
        degradedReason: eventFresh ? (event.reason || null) : null,
        visual: visual
      };
    }

    function snapshot(at) {
      var nowMs = isNum(at) ? at : clock();
      var linkConnected = link === 'CONECTADO';
      var list = [];
      var presentCount = 0;
      for (var i = 0; i < TIERS.length; i++) {
        var state = stateFor(TIERS[i], nowMs);
        if (state.present) presentCount++;
        list.push(state);
      }

      var selected = list[selectedTier];
      var effective = selected;
      var fallbackActive = false;
      var fallbackReason = null;
      var pending = false;

      if (!linkConnected) {
        // Sem link não há fallback a executar: o painel mostra OFFLINE/STBY.
        effective = selected;
      } else if (!selected.present) {
        pending = true;
      } else if (!selected.healthy) {
        fallbackActive = true;
        var target = null;
        // Prioridade de segurança: T0 chatter se estiver saudável; senão o
        // primeiro tier saudável em ordem crescente (mais próximo do T0).
        for (var j = 0; j < list.length; j++) {
          if (list[j].healthy) { target = list[j]; break; }
        }
        if (!target) target = list[0];
        effective = target;
        var why;
        if (selected.status === 'degraded' || selected.status === 'error') why = 'status ' + selected.status;
        else if (selected.health && selected.health !== 'healthy') why = 'health ' + selected.health;
        else if (!selected.fresh) why = 'sem atualização ' + ageText(selected.ageMs);
        else if (selected.degradedReason) why = selected.degradedReason;
        else why = 'indisponível';
        fallbackReason = selected.short + ' ' + selected.adapter_type + ' ' + why +
          ' → fallback ' + effective.short + ' ' + effective.adapter_type + ' + sim-comms';
      }

      var effectiveMode = fallbackActive ? 'sim-comms' : mode;
      if (!linkConnected) effectiveMode = 'sim-comms';

      var visual;
      if (!linkConnected) visual = 'STBY';
      else if (!effective.present) visual = 'STBY';
      else if (fallbackActive || !effective.healthy || effective.visual === 'DEG') visual = 'DEG';
      else if (effective.visual === 'ON') visual = 'ON';
      else visual = 'IDLE';

      var provenance = 'OFFLINE';
      if (linkConnected && effective.present) provenance = effective.tier === 0 ? 'SIM' : 'LIVE';

      var status;
      if (visual === 'STBY') status = 'absent';
      else if (visual === 'DEG') status = 'degraded';
      else status = 'ok';

      var reason = null;
      if (!linkConnected) {
        reason = 'relay ' + link.toLowerCase() + ' — rádio sem fonte';
      } else if (!presentCount) {
        reason = lastInvalid
          ? 'radio.adapter.v1 inválido: ' + lastInvalid.errors.join('; ')
          : 'radio.adapter.v1 ainda não publicado no relay';
      } else if (fallbackActive) {
        reason = fallbackReason;
      } else if (visual === 'DEG') {
        reason = effective.degradedReason || effective.detail ||
          (effective.short + ' ' + (effective.health || 'degradado'));
      } else if (pending) {
        reason = 'aguardando ' + selected.short + ' no relay';
      }

      var meta = 'fonte: radio.adapter.v1 · ' + presentCount + ' adapter' + (presentCount === 1 ? '' : 's');
      if (lastValidAt !== null) {
        meta += ' · ' + (visual === 'ON' || visual === 'IDLE' ? 'atualizado ' : 'último válido ') +
          ageText(Math.max(0, nowMs - lastValidAt));
      }

      var reportedFreq = effective.freq_mhz;
      var displayFreq = tunedFreq !== null ? tunedFreq : reportedFreq;

      return {
        contract: 'radio-engine/v1',
        link: link,
        linkSince: linkSince,
        connected: linkConnected,
        selectedTier: selectedTier,
        selectedAdapterType: selected.adapter_type,
        effectiveTier: effective.tier,
        effectiveAdapterType: effective.adapter_type,
        effectiveShort: effective.short,
        mode: mode,
        effectiveMode: effectiveMode,
        fallbackActive: fallbackActive,
        fallbackReason: fallbackReason,
        fallbackDeadlineMs: FALLBACK_DEADLINE_MS,
        pending: pending,
        visual: visual,
        provenance: provenance,
        status: status,
        reason: reason,
        meta: meta,
        activeStatus: effective.status,
        activeHealth: effective.health,
        activeFreq: reportedFreq,
        tunedFreq: displayFreq,
        reportedFreq: reportedFreq,
        adapters: list,
        presentCount: presentCount,
        lastValidAt: lastValidAt,
        lastInvalid: lastInvalid,
        invalidCount: invalidCount,
        lastCommand: lastCommand
      };
    }

    function reset() {
      link = 'DESCONECTADO';
      linkSince = clock();
      selectedTier = 0;
      mode = 'sim-comms';
      tunedFreq = null;
      adapters = Object.create(null);
      degradedEvents = Object.create(null);
      lastValidAt = null;
      lastInvalid = null;
      invalidCount = 0;
      lastCommand = null;
    }

    return {
      contract: 'radio-engine/v1',
      tiers: TIERS,
      modes: MODES,
      actions: ACTIONS,
      statuses: STATUSES,
      healths: HEALTHS,
      fallbackStaleMs: FALLBACK_STALE_MS,
      fallbackDeadlineMs: FALLBACK_DEADLINE_MS,
      setLink: setLink,
      selectTier: selectTier,
      setMode: setMode,
      buildCommand: buildCommand,
      applyCommand: applyCommand,
      applyFrame: applyFrame,
      snapshot: snapshot,
      reset: reset
    };
  }

  var api = {
    contract: 'radio-engine/v1',
    create: createEngine,
    tiers: TIERS,
    modes: MODES,
    actions: ACTIONS,
    statuses: STATUSES,
    healths: HEALTHS,
    fallbackStaleMs: FALLBACK_STALE_MS,
    fallbackDeadlineMs: FALLBACK_DEADLINE_MS
  };

  if (root && foton && typeof foton.register === 'function') {
    try { foton.register('radioEngine', api); } catch (e) { /* barramento isolado */ }
  }
  return api;
});
