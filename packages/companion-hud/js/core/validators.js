/*
 * validators.js — validação dos contratos canônicos antes do store (M0.2).
 *
 * O HUD é servido de `packages/companion-hud/` e não tem acesso ao diretório
 * `contracts/` em runtime. Este módulo espelha, em código auditável, as
 * restrições dos 7 pares `contracts/*.v1.json` + `contracts/ortho.basemap.json`.
 * Os testes unitários comparam os validadores com os exemplos canônicos e
 * com quadros corrompidos, então qualquer divergência aparece no gate.
 *
 * Vocabulário de proveniência (PRIORIDADES §2):
 *   SIM     — envelope /sim publicado por live/sim-bridge (ou replay local);
 *   LIVE    — fonte externa ao vivo;
 *   OFFLINE — WebSocket desconectado ou fonte que falhou.
 *
 * Nenhum quadro inválido deve atravessar este módulo: `validateFrame` devolve
 * `{ ok, errors }` e o store descarta o payload quando `ok === false`.
 *
 * O arquivo é UMD: no navegador instala `window.HUD_VALIDATORS` e registra em
 * `FOTON`; no Node devolve a factory para os testes de unidade.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  var URI = /^https?:\/\/[^\s]+$/i;
  var ICAO24 = /^[0-9a-f]{6}$/;
  var STATION = /^[A-Z0-9]{4}$/;
  var AIRPORT = /^[A-Z0-9]{3,4}$/;
  var SDR_ID = /^[a-z0-9][a-z0-9._-]*$/;
  var ORTHO_URL = /^https:\/\/[^ ]*\{z\}[^ ]*\{y\}[^ ]*\{x\}[^ ]*$/;

  /*
   * Só tópicos com contrato de payload espelhado aqui. `system.health` fica
   * fora: não existe `system.health.v1` e o prompt-v2 (L1) proíbe mapeamento
   * automático de tópicos. Aceitá-lo no envelope e rejeitá-lo no payload seria
   * incoerente.
   */
  var ENVELOPE_TOPICS = [
    'sim.state', 'vas.metrics', 'radio.state', 'radio.degraded'
  ];
  var ENVELOPE_SOURCES = [
    'sim-bridge', 'sim-mock', 'synthetic', 'live', 'radio-svc', 'orchestrator'
  ];
  var RADIO_ADAPTERS = [
    'chatter', 'liveatc', 'sdr-local', 'sdr-web', 'mumble', 'mumble-propagation'
  ];
  var RADIO_MODES = ['sim-comms', 'radio-overlay', 'radio-only'];
  var RADIO_ACTIONS = ['tune', 'play', 'pause', 'mute', 'status', 'health'];
  var RADIO_STATUS = ['idle', 'playing', 'paused', 'muted', 'degraded', 'error'];
  var RADIO_HEALTH = ['healthy', 'degraded', 'unavailable'];
  var ALERT_LEVELS = ['normal', 'warning', 'critical'];
  var FLIGHT_CATEGORIES = ['VFR', 'MVFR', 'IFR', 'LIFR'];
  /*
   * Enum de proveniência (PRIORIDADES §2) aplicado ao quadro de transporte.
   * `validateFrame` recusa qualquer `frame.provenance` fora destes valores, de
   * modo que o store nunca grava proveniência fora do contrato.
   */
  var PROVENANCES = ['SIM', 'LIVE', 'OFFLINE'];

  function pushError(errors, path, message) {
    if (errors.length < 20) errors.push((path || '$') + ': ' + message);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function matches(value, spec) {
    if (spec.type === 'string') return typeof value === 'string';
    if (spec.type === 'number') return isFiniteNumber(value);
    if (spec.type === 'integer') return isFiniteNumber(value) && Math.floor(value) === value;
    if (spec.type === 'boolean') return typeof value === 'boolean';
    if (spec.type === 'array') return Array.isArray(value);
    if (spec.type === 'object') return isObject(value);
    return true;
  }

  function checkScalar(value, spec, path, errors) {
    if (spec.nullable && value === null) return;
    if (!matches(value, spec)) {
      pushError(errors, path, 'esperado ' + spec.type + ', recebido ' + (value === null ? 'null' : typeof value));
      return;
    }
    if (spec.const !== undefined && value !== spec.const) {
      pushError(errors, path, 'const esperado ' + JSON.stringify(spec.const));
    }
    if (spec.enum && spec.enum.indexOf(value) < 0) {
      pushError(errors, path, 'valor fora do enum: ' + JSON.stringify(value));
    }
    if (typeof value === 'number') {
      if (spec.min !== undefined && value < spec.min) pushError(errors, path, 'menor que ' + spec.min);
      if (spec.max !== undefined && value > spec.max) pushError(errors, path, 'maior que ' + spec.max);
      if (spec.exclusiveMax !== undefined && value >= spec.exclusiveMax) {
        pushError(errors, path, 'deve ser menor que ' + spec.exclusiveMax);
      }
    }
    if (typeof value === 'string') {
      if (spec.minLength !== undefined && value.length < spec.minLength) {
        pushError(errors, path, 'menor que minLength ' + spec.minLength);
      }
      if (spec.maxLength !== undefined && value.length > spec.maxLength) {
        pushError(errors, path, 'maior que maxLength ' + spec.maxLength);
      }
      if (spec.pattern && !spec.pattern.test(value)) pushError(errors, path, 'não casa com o padrão');
      if (spec.format === 'date-time' && (!DATE_TIME.test(value) || isNaN(Date.parse(value)))) {
        pushError(errors, path, 'date-time inválido');
      }
      if (spec.format === 'uri' && !URI.test(value)) pushError(errors, path, 'URI inválida');
    }
  }

  function checkShape(value, shape, path, errors) {
    if (!isObject(value)) {
      pushError(errors, path, 'esperado objeto');
      return;
    }
    var key;
    for (var i = 0; i < shape.required.length; i++) {
      key = shape.required[i];
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        pushError(errors, path, 'campo obrigatório ausente: ' + key);
      }
    }
    if (shape.minProperties) {
      var count = Object.keys(value).length;
      if (count < shape.minProperties) pushError(errors, path, 'menos de ' + shape.minProperties + ' propriedades');
    }
    for (key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      if (shape.props[key]) {
        checkValue(value[key], shape.props[key], path + '.' + key, errors);
      } else if (shape.additional === false) {
        pushError(errors, path, 'propriedade não permitida: ' + key);
      }
    }
  }

  function checkValue(value, spec, path, errors) {
    if (spec.type === 'object') {
      checkShape(value, spec.shape, path, errors);
      return;
    }
    if (spec.type === 'array') {
      if (!Array.isArray(value)) {
        pushError(errors, path, 'esperado array');
        return;
      }
      if (spec.maxItems !== undefined && value.length > spec.maxItems) {
        pushError(errors, path, 'mais de ' + spec.maxItems + ' itens');
      }
      for (var i = 0; i < value.length; i++) {
        checkValue(value[i], spec.items, path + '[' + i + ']', errors);
      }
      return;
    }
    checkScalar(value, spec, path, errors);
  }

  /* ---- schemas (espelhos de contracts/) --------------------------------- */

  var ENVELOPE = {
    required: ['version', 'topic', 'source', 'seq', 'ts_utc', 'payload'],
    additional: false,
    props: {
      version: { type: 'string', const: '1.0' },
      topic: { type: 'string', enum: ENVELOPE_TOPICS },
      source: { type: 'string', enum: ENVELOPE_SOURCES },
      seq: { type: 'integer', min: 0 },
      ts_utc: { type: 'string', format: 'date-time' },
      payload: { type: 'object', shape: { required: [], minProperties: 1, props: {}, additional: true } }
    }
  };

  var SIM_STATE = {
    required: ['lat', 'lon', 'alt_ft', 'ias_kts', 'hdg_deg', 'ts_utc'],
    additional: false,
    props: {
      lat: { type: 'number', min: -90, max: 90 },
      lon: { type: 'number', min: -180, max: 180 },
      alt_ft: { type: 'number', min: -1500, max: 100000 },
      ias_kts: { type: 'number', min: 0, max: 1200 },
      hdg_deg: { type: 'number', min: 0, exclusiveMax: 360 },
      ts_utc: { type: 'string', format: 'date-time' }
    }
  };

  var VAS_METRICS = {
    required: ['fsx_vas_bytes', 'services_ram_bytes', 'ts_utc'],
    additional: false,
    props: {
      fsx_vas_bytes: { type: 'integer', min: 0, max: 4294967296 },
      services_ram_bytes: { type: 'integer', min: 0 },
      ts_utc: { type: 'string', format: 'date-time' },
      alert_level: { type: 'string', enum: ALERT_LEVELS }
    }
  };

  var RADIO_ADAPTER = {
    required: ['kind', 'adapter_type', 'mode', 'ts_utc'],
    additional: false,
    props: {
      kind: { type: 'string', enum: ['command', 'response'] },
      adapter_type: { type: 'string', enum: RADIO_ADAPTERS },
      mode: { type: 'string', enum: RADIO_MODES },
      ts_utc: { type: 'string', format: 'date-time' },
      action: { type: 'string', enum: RADIO_ACTIONS },
      freq_mhz: { type: 'number', min: 108, max: 137 },
      gain_db: { type: 'number', min: -60, max: 6 },
      ok: { type: 'boolean' },
      status: { type: 'string', enum: RADIO_STATUS },
      health: { type: 'string', enum: RADIO_HEALTH },
      detail: { type: 'string' }
    }
  };

  var SDR_STREAM = {
    required: ['id', 'provider', 'label', 'url', 'format', 'frequency_khz', 'airport', 'verified', 'notes'],
    additional: false,
    props: {
      id: { type: 'string', minLength: 1, maxLength: 64, pattern: SDR_ID },
      provider: { type: 'string', enum: ['liveatc', 'websdr', 'kiwisdr'] },
      label: { type: 'string', minLength: 1, maxLength: 120 },
      url: { type: 'string', format: 'uri', pattern: /^https?:\/\//, maxLength: 500 },
      format: { type: 'string', enum: ['mp3', 'aac', 'ogg', 'opus', 'html'] },
      frequency_khz: { type: 'number', nullable: true, min: 0, max: 3000000 },
      airport: { type: 'string', nullable: true, pattern: AIRPORT },
      verified: { type: 'boolean' },
      notes: { type: 'string', nullable: true, maxLength: 200 }
    }
  };

  var SDR_MONITOR = {
    required: ['source', 'observed_at', 'degraded', 'reason', 'stale', 'count', 'streams'],
    additional: false,
    props: {
      source: { type: 'string', enum: ['liveatc', 'websdr', 'kiwisdr', 'catalog', 'none'] },
      observed_at: { type: 'string', format: 'date-time' },
      degraded: { type: 'boolean' },
      reason: { type: 'string', nullable: true, maxLength: 500 },
      stale: { type: 'boolean' },
      count: { type: 'integer', min: 0, max: 200 },
      streams: { type: 'array', maxItems: 200, items: { type: 'object', shape: SDR_STREAM } }
    }
  };

  var TRAFFIC_BBOX = {
    required: ['lat_min', 'lat_max', 'lon_min', 'lon_max'],
    additional: false,
    props: {
      lat_min: { type: 'number', min: -90, max: 90 },
      lat_max: { type: 'number', min: -90, max: 90 },
      lon_min: { type: 'number', min: -180, max: 180 },
      lon_max: { type: 'number', min: -180, max: 180 }
    }
  };

  var TRAFFIC_AIRCRAFT = {
    required: ['icao24', 'callsign', 'lat', 'lon', 'alt_ft', 'ground_speed_kt', 'heading_deg', 'on_ground', 'age_s'],
    additional: false,
    props: {
      icao24: { type: 'string', pattern: ICAO24 },
      callsign: { type: 'string', nullable: true, maxLength: 8 },
      lat: { type: 'number', min: -90, max: 90 },
      lon: { type: 'number', min: -180, max: 180 },
      alt_ft: { type: 'number', nullable: true, min: -2000, max: 100000 },
      ground_speed_kt: { type: 'number', nullable: true, min: 0, max: 1200 },
      heading_deg: { type: 'number', nullable: true, min: 0, exclusiveMax: 360 },
      on_ground: { type: 'boolean' },
      age_s: { type: 'number', nullable: true, min: 0 }
    }
  };

  var TRAFFIC_STATE = {
    required: ['source', 'observed_at', 'degraded', 'reason', 'stale', 'bbox', 'range_nm', 'count', 'aircraft'],
    additional: false,
    props: {
      source: { type: 'string', enum: ['opensky', 'dump1090', 'adsbfi', 'airplanes-live', 'opensky-anon', 'none'] },
      observed_at: { type: 'string', format: 'date-time' },
      degraded: { type: 'boolean' },
      reason: { type: 'string', nullable: true, maxLength: 500 },
      stale: { type: 'boolean' },
      bbox: { type: 'object', shape: TRAFFIC_BBOX },
      range_nm: { type: 'number', min: 1, max: 500 },
      count: { type: 'integer', min: 0, max: 500 },
      aircraft: { type: 'array', maxItems: 500, items: { type: 'object', shape: TRAFFIC_AIRCRAFT } }
    }
  };

  var WEATHER_STATE = {
    required: ['source', 'observed_at', 'degraded', 'reason', 'stale', 'station', 'metar',
      'flight_category', 'wind_dir_deg', 'wind_kt', 'visibility_sm', 'temp_c', 'dewpoint_c', 'altim_hpa'],
    additional: false,
    props: {
      source: { type: 'string', enum: ['aviationweather.gov', 'open-meteo', 'awc-metar', 'openmeteo-current', 'none'] },
      observed_at: { type: 'string', format: 'date-time' },
      degraded: { type: 'boolean' },
      reason: { type: 'string', nullable: true, maxLength: 500 },
      stale: { type: 'boolean' },
      station: { type: 'string', nullable: true, pattern: STATION },
      metar: { type: 'string', nullable: true, maxLength: 512 },
      flight_category: { type: 'string', nullable: true, enum: FLIGHT_CATEGORIES },
      wind_dir_deg: { type: 'number', nullable: true, min: 0, exclusiveMax: 360 },
      wind_kt: { type: 'number', nullable: true, min: 0, max: 250 },
      visibility_sm: { type: 'number', nullable: true, min: 0, max: 100 },
      temp_c: { type: 'number', nullable: true, min: -80, max: 60 },
      dewpoint_c: { type: 'number', nullable: true, min: -90, max: 60 },
      altim_hpa: { type: 'number', nullable: true, min: 850, max: 1100 }
    }
  };

  var ORTHO_BASEMAP = {
    required: ['source', 'observed_at', 'degraded', 'reason', 'stale', 'provider', 'name',
      'url_template', 'scheme', 'tile_size', 'min_zoom', 'max_zoom', 'attribution', 'requires_api_key'],
    additional: false,
    props: {
      source: { type: 'string', const: 'esri-world-imagery' },
      observed_at: { type: 'string', format: 'date-time' },
      degraded: { type: 'boolean' },
      reason: { type: 'string', nullable: true, maxLength: 500 },
      stale: { type: 'boolean' },
      provider: { type: 'string', const: 'esri-world-imagery' },
      name: { type: 'string', minLength: 1, maxLength: 64 },
      url_template: { type: 'string', pattern: ORTHO_URL },
      scheme: { type: 'string', const: 'xyz' },
      tile_size: { type: 'integer', enum: [256, 512] },
      min_zoom: { type: 'integer', min: 0, max: 22 },
      max_zoom: { type: 'integer', min: 1, max: 23 },
      attribution: { type: 'string', minLength: 1, maxLength: 200 },
      requires_api_key: { type: 'boolean', const: false }
    }
  };

  var SOURCE_HEALTH = {
    required: ['version', 'type', 'ts_utc', 'source_id', 'state'],
    additional: true,
    props: {
      version: { type: 'string', const: 'v1' },
      type: { type: 'string', const: 'sources.health.v1' },
      ts_utc: { type: 'string', format: 'date-time' },
      source_id: { type: 'string', minLength: 1 },
      capability: { type: 'string', nullable: true },
      chain: { type: 'array', maxItems: 20, items: { type: 'string' } },
      active: { type: 'string', nullable: true },
      state: { type: 'string', enum: ['ok', 'degraded', 'stale', 'exhausted', 'auth-required', 'offline', 'error'] },
      breaker: { type: 'object', shape: { required: [], props: {}, additional: true } },
      quota: { type: 'object', shape: { required: [], props: {}, additional: true } },
      cache: { type: 'object', shape: { required: [], props: {}, additional: true } },
      latency_ms: { type: 'number', nullable: true, min: 0, max: 120000 },
      reason: { type: 'string', nullable: true, maxLength: 500 }
    }
  };

  var QUOTA_EVENT = {
    required: ['version', 'type', 'ts_utc', 'source_id', 'kind'],
    additional: true,
    props: {
      version: { type: 'string', const: 'v1' },
      type: { type: 'string', const: 'quota.event.v1' },
      ts_utc: { type: 'string', format: 'date-time' },
      source_id: { type: 'string', minLength: 1 },
      capability: { type: 'string', nullable: true },
      kind: { type: 'string', enum: ['warn', 'exhausted', 'recovered', 'auth-required', 'auth-ok'] },
      remaining: { type: 'number', nullable: true },
      limit: { type: 'number', nullable: true },
      ratio: { type: 'number', nullable: true },
      action: { type: 'string', nullable: true, maxLength: 120 },
      detail: { type: 'string', nullable: true, maxLength: 500 }
    }
  };

  var SOURCE_PROBE = {
    required: ['version', 'type', 'ts_utc', 'source_id', 'state', 'resposta', 'timestamp'],
    additional: true,
    props: {
      version: { type: 'string', const: 'v1' },
      type: { type: 'string', const: 'source.probe.v1' },
      ts_utc: { type: 'string', format: 'date-time' },
      source_id: { type: 'string', minLength: 1 },
      capability: { type: 'string', nullable: true },
      chain: { type: 'array', maxItems: 20, items: { type: 'string' } },
      active: { type: 'string', nullable: true },
      state: { type: 'string', enum: ['ok', 'degraded', 'stale', 'exhausted', 'auth-required', 'offline', 'error', 'awaiting'] },
      resposta: { type: 'string', nullable: true, maxLength: 2000 },
      timestamp: { type: 'string', format: 'date-time', nullable: true },
      rate_limit_remaining: { type: 'number', nullable: true, min: 0 },
      rate_limit_limit: { type: 'number', nullable: true, min: 0 },
      rate_limit_reset: { type: 'string', format: 'date-time', nullable: true },
      latency_ms: { type: 'number', nullable: true, min: 0, max: 120000 },
      parecer: { type: 'string', nullable: true, maxLength: 2000 },
      reason: { type: 'string', nullable: true, maxLength: 500 }
    }
  };

  var TOPIC_ALIASES = {
    'sim.state': 'sim.state',
    'sim.state.v1': 'sim.state',
    'vas.metrics': 'vas.metrics',
    'vas.metrics.v1': 'vas.metrics',
    'radio.adapter': 'radio.adapter',
    'radio.adapter.v1': 'radio.adapter',
    'radio.state': 'radio.adapter',
    'radio.state.v1': 'radio.adapter',
    'radio.degraded': 'radio.adapter',
    'sdr.monitor': 'sdr.monitor',
    'sdr.monitor.v1': 'sdr.monitor',
    'traffic.state': 'traffic.state',
    'traffic.state.v1': 'traffic.state',
    'weather.state': 'weather.state',
    'weather.state.v1': 'weather.state',
    'ortho.basemap': 'ortho.basemap',
    'ortho.basemap.v1': 'ortho.basemap',
    'sources.health': 'sources.health',
    'sources.health.v1': 'sources.health',
    'quota.event': 'quota.event',
    'quota.event.v1': 'quota.event',
    'source.probe': 'source.probe',
    'source.probe.v1': 'source.probe'
  };

  function canonicalTopic(topic) {
    if (typeof topic !== 'string') return null;
    return TOPIC_ALIASES[topic] || null;
  }

  function validateEnvelope(envelope) {
    var errors = [];
    checkShape(envelope, ENVELOPE, '$', errors);
    return { ok: errors.length === 0, errors: errors };
  }

  function validateRadioAdapter(payload) {
    var errors = [];
    checkShape(payload, RADIO_ADAPTER, '$', errors);
    if (isObject(payload)) {
      if (payload.kind === 'command') {
        if (payload.action === undefined) pushError(errors, '$', 'command exige action');
        ['ok', 'status', 'health', 'detail'].forEach(function (key) {
          if (payload[key] !== undefined) pushError(errors, '$', 'command não permite ' + key);
        });
      } else if (payload.kind === 'response') {
        ['ok', 'status', 'health'].forEach(function (key) {
          if (payload[key] === undefined) pushError(errors, '$', 'response exige ' + key);
        });
        if (payload.action !== undefined) pushError(errors, '$', 'response não permite action');
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function schemaFor(topic) {
    if (topic === 'sim.state') return SIM_STATE;
    if (topic === 'vas.metrics') return VAS_METRICS;
    if (topic === 'sdr.monitor') return SDR_MONITOR;
    if (topic === 'traffic.state') return TRAFFIC_STATE;
    if (topic === 'weather.state') return WEATHER_STATE;
    if (topic === 'ortho.basemap') return ORTHO_BASEMAP;
    if (topic === 'sources.health') return SOURCE_HEALTH;
    if (topic === 'quota.event') return QUOTA_EVENT;
    if (topic === 'source.probe') return SOURCE_PROBE;
    return null;
  }

  function validateTopic(topic, payload) {
    var canonical = canonicalTopic(topic);
    if (!canonical) return { ok: false, errors: ['$: tópico desconhecido: ' + String(topic)], topic: null };
    if (canonical === 'radio.adapter') {
      var radio = validateRadioAdapter(payload);
      return { ok: radio.ok, errors: radio.errors, topic: canonical };
    }
    var schema = schemaFor(canonical);
    var errors = [];
    checkShape(payload, schema, '$', errors);
    return { ok: errors.length === 0, errors: errors, topic: canonical };
  }

  function isProvenance(value) {
    return PROVENANCES.indexOf(value) >= 0;
  }

  function validateFrame(frame) {
    if (!isObject(frame)) return { ok: false, errors: ['$: quadro ausente'], topic: null };
    var canonical = canonicalTopic(frame.topic);
    if (!canonical) return { ok: false, errors: ['$: tópico desconhecido: ' + String(frame.topic)], topic: null };
    if (frame.provenance !== undefined && !isProvenance(frame.provenance)) {
      return {
        ok: false,
        errors: ['$.provenance: valor fora do enum SIM|LIVE|OFFLINE: ' + JSON.stringify(frame.provenance)],
        topic: canonical
      };
    }
    var result = validateTopic(canonical, frame.payload);
    return { ok: result.ok, errors: result.errors, topic: canonical };
  }

  function validateEnvelopeAndPayload(envelope) {
    var env = validateEnvelope(envelope);
    if (!env.ok) return { ok: false, errors: env.errors, topic: null };
    var payload = validateTopic(envelope.topic, envelope.payload);
    return { ok: payload.ok, errors: payload.errors, topic: payload.topic };
  }

  function provenanceOf(source, options) {
    var opts = options || {};
    if (opts.external) return 'LIVE';
    if (source === 'live' || source === 'sim-bridge' || source === 'synthetic' || source === 'sim-mock') {
      return 'SIM';
    }
    return 'OFFLINE';
  }

  function isReplaySource(source) {
    return source === 'synthetic' || source === 'sim-mock';
  }

  var api = {
    contract: 'contracts/mirror-v1',
    topics: Object.keys(TOPIC_ALIASES),
    canonicalTopic: canonicalTopic,
    validateEnvelope: validateEnvelope,
    validateEnvelopeAndPayload: validateEnvelopeAndPayload,
    validateTopic: validateTopic,
    validateFrame: validateFrame,
    validateRadioAdapter: validateRadioAdapter,
    validateOrthoBasemap: function (payload) { return validateTopic('ortho.basemap', payload); },
    isProvenance: isProvenance,
    provenanceOf: provenanceOf,
    isReplaySource: isReplaySource,
    schemas: {
      envelope: ENVELOPE,
      simState: SIM_STATE,
      vasMetrics: VAS_METRICS,
      radioAdapter: RADIO_ADAPTER,
      sdrMonitor: SDR_MONITOR,
      trafficState: TRAFFIC_STATE,
      weatherState: WEATHER_STATE,
      orthoBasemap: ORTHO_BASEMAP
    }
  };

  if (root) {
    root.HUD_VALIDATORS = api;
    if (root.FOTON && typeof root.FOTON.register === 'function') {
      root.FOTON.register('validators', api);
    }
  }
  return api;
});
