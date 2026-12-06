/*
 * detail.js — Painel de detalhes unificado (Nível 3) do companion-hud.
 *
 * Alvos (N3 sob demanda, sem poluir N1/N2):
 *   - aeronave de tráfego (traffic.state.v1 + posição própria de sim.state)
 *   - estação METAR (weather.state.v1)
 *   - fluxo SDR (sdr.monitor.v1)
 *
 * Integração sem cruzar posse:
 *   - carregado dinamicamente por js/main.js (index.html pertence a outra lane);
 *   - CSS injetado por este módulo (css/detail.css);
 *   - dados somente do barramento FOTON: FOTON.on('ws:state'|'ws:vas'),
 *     FOTON.on('ws:status') e FOTON.get('feed') (relay de contratos);
 *   - delegação de clique em .kb-card e no mapa, sem editar painéis;
 *   - nenhuma chamada HTTP direta a API externa.
 *
 * Contrato FOTON: computeView(ctx) -> {status, reason, meta, data} e
 * render(view) para o drawer. status sempre ok | degraded | absent.
 */
(function () {
  'use strict';

  var FOTON = window.FOTON;
  if (!FOTON) {
    if (window.console) window.console.error('[detail] core.js precisa carregar antes');
    return;
  }

  var STATUS_LABEL = { ok: 'OK', degraded: 'DEGRADADO', absent: 'SEM FONTE' };
  var TRAFFIC_STALE_MS = 30 * 1000;
  var WEATHER_STALE_MS = 180 * 1000;
  var SDR_STALE_MS = 120 * 1000;
  var METAR_FRESH_MS = 90 * 60 * 1000;
  var M_TO_FT = 3.28084;
  var MS_TO_KTS = 1.94384;

  var state = {
    position: {
      lat: null,
      lon: null,
      altFt: null,
      hdg: null,
      source: null,
      receivedAt: null
    },
    vas: null,
    target: null,
    view: null,
    open: false
  };

  var drawer = null;
  var refs = {};
  var tick = null;
  var lastTrigger = null;
  var enhanceTimer = null;
  var mapObserver = null;
  var kbObserver = null;
  var booted = false;

  /* ---- utilidades locais (detail.js não depende do kneeboard) ----------- */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function pick(object, keys) {
    if (!object || typeof object !== 'object') return undefined;
    for (var i = 0; i < keys.length; i++) {
      var value = object[keys[i]];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return undefined;
  }

  function coerceNum(value) {
    if (typeof value === 'number') return isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      return isFinite(n) ? n : null;
    }
    return null;
  }

  function isArr(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function parseTime(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') {
      if (!isFinite(value) || value <= 0) return null;
      return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
    }
    if (typeof value !== 'string') return null;
    var s = value.trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) {
      var n = Number(s);
      if (!isFinite(n) || n <= 0) return null;
      return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
    }
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) {
      s = s.replace(' ', 'T');
      if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z';
    }
    var t = Date.parse(s);
    return isFinite(t) ? t : null;
  }

  function fmtAge(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return 'idade desconhecida';
    if (ms < 0) ms = 0;
    if (ms < 5000) return 'agora';
    if (ms < 60000) return 'há ' + Math.round(ms / 1000) + 's';
    if (ms < 3600000) return 'há ' + Math.round(ms / 60000) + 'min';
    if (ms < 86400000) return 'há ' + Math.round(ms / 3600000) + 'h';
    return 'há ' + Math.round(ms / 86400000) + 'd';
  }

  function fmtClock(ts) {
    if (ts === null || ts === undefined) return '--:--Z';
    var d = new Date(ts);
    if (!isFinite(d.getTime())) return '--:--Z';
    function pad(v) { return v < 10 ? '0' + v : String(v); }
    return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + 'Z';
  }

  function fmtNum(value, digits) {
    if (typeof value !== 'number' || !isFinite(value)) return '--';
    var d = typeof digits === 'number' ? digits : 0;
    return value.toFixed(d);
  }

  function fmtInt(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '--';
    return String(Math.round(value));
  }

  function fmtCoord(lat, lon) {
    if (typeof lat !== 'number' || typeof lon !== 'number') return '—';
    var ns = lat >= 0 ? 'N' : 'S';
    var ew = lon >= 0 ? 'E' : 'W';
    return ns + Math.abs(lat).toFixed(4) + '° ' + ew + Math.abs(lon).toFixed(4) + '°';
  }

  function haversineNm(a, b) {
    if (!a || !b) return null;
    if (typeof a.lat !== 'number' || typeof a.lon !== 'number') return null;
    if (typeof b.lat !== 'number' || typeof b.lon !== 'number') return null;
    var R_NM = 3440.065;
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLon = (b.lon - a.lon) * toRad;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * s2 * s2;
    var c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    return R_NM * c;
  }

  function bearingDeg(a, b) {
    if (!a || !b) return null;
    if (typeof a.lat !== 'number' || typeof a.lon !== 'number') return null;
    if (typeof b.lat !== 'number' || typeof b.lon !== 'number') return null;
    var toRad = Math.PI / 180;
    var f1 = a.lat * toRad;
    var f2 = b.lat * toRad;
    var dl = (b.lon - a.lon) * toRad;
    var y = Math.sin(dl) * Math.cos(f2);
    var x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function isHttpUrl(url) {
    return typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim());
  }

  function flagsDegraded(payload) {
    if (!payload || typeof payload !== 'object') return null;
    if (payload.degraded === true) return payload.reason || payload.reason_code || 'serviço marcou o contrato como degradado';
    if (payload.stale === true) return payload.reason || 'serviço marcou o contrato como obsoleto';
    if (payload.fresh === false) return payload.reason || 'serviço marcou o contrato como não-fresco';
    if (typeof payload.status === 'string') {
      var st = payload.status.toLowerCase();
      if (st === 'degraded' || st === 'stale' || st === 'error' || st === 'down' || st === 'unavailable') {
        return payload.reason || ('serviço reportou status "' + payload.status + '"');
      }
    }
    if (typeof payload.feed_status === 'string') {
      var fs = payload.feed_status.toLowerCase();
      if (fs === 'degraded' || fs === 'stale' || fs === 'down' || fs === 'error') {
        return payload.reason || ('feed reportou "' + payload.feed_status + '"');
      }
    }
    return null;
  }

  function firstString() {
    for (var i = 0; i < arguments.length; i++) {
      var value = arguments[i];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (isArr(value)) {
        for (var j = 0; j < value.length; j++) {
          if (typeof value[j] === 'string' && value[j].trim()) return value[j].trim();
        }
      }
    }
    return null;
  }

  function closest(node, selector) {
    var n = node;
    while (n && n.nodeType === 1) {
      if (typeof n.matches === 'function' && n.matches(selector)) return n;
      if (typeof n.msMatchesSelector === 'function' && n.msMatchesSelector(selector)) return n;
      n = n.parentNode;
    }
    return null;
  }

  function isInteractive(node) {
    var n = node;
    while (n && n.nodeType === 1) {
      var tag = (n.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' ||
          tag === 'button' || tag === 'a' || tag === 'audio') return true;
      if (n.getAttribute && n.getAttribute('data-detail-trigger') === '1') return true;
      n = n.parentNode;
    }
    return false;
  }

  /* ---- normalização tolerante dos contratos ----------------------------- */
  function normalizeAircraft(item) {
    if (!item) return null;

    if (isArr(item)) {
      var callsignArr = typeof item[1] === 'string' ? item[1].trim() : null;
      return {
        callsign: callsignArr || (typeof item[0] === 'string' ? item[0] : '?'),
        hex: typeof item[0] === 'string' ? item[0] : null,
        lat: coerceNum(item[6]),
        lon: coerceNum(item[5]),
        altFt: coerceNum(item[7]) !== null ? coerceNum(item[7]) * M_TO_FT : null,
        hdg: coerceNum(item[10]),
        gsKts: coerceNum(item[9]) !== null ? coerceNum(item[9]) * MS_TO_KTS : null,
        flag: null
      };
    }

    if (typeof item !== 'object') return null;
    var lat = coerceNum(pick(item, ['lat', 'latitude']));
    var lon = coerceNum(pick(item, ['lon', 'lng', 'longitude']));
    var altFt = coerceNum(pick(item, ['alt_ft', 'alt', 'altitude', 'altitude_ft']));
    if (altFt === null) {
      var baro = coerceNum(pick(item, ['baro_altitude', 'geo_altitude']));
      if (baro !== null) altFt = baro * M_TO_FT;
    }
    var gsKts = coerceNum(pick(item, ['gs_kts', 'gs', 'ground_speed_kt', 'ground_speed', 'groundspeed']));
    if (gsKts === null) {
      var velocity = coerceNum(pick(item, ['velocity', 'speed']));
      if (velocity !== null) gsKts = velocity * MS_TO_KTS;
    }
    return {
      callsign: String(pick(item, ['callsign', 'call', 'ident', 'flight', 'name']) || '').trim() || '?',
      hex: pick(item, ['hex', 'icao24', 'icao', 'id']) || null,
      lat: lat,
      lon: lon,
      altFt: altFt,
      hdg: coerceNum(pick(item, ['hdg', 'hdg_deg', 'heading_deg', 'heading', 'track', 'true_track'])),
      gsKts: gsKts,
      flag: flagsDegraded(item)
    };
  }

  function aircraftFrom(payload) {
    if (!payload || typeof payload !== 'object') return { list: [], present: false };
    var arrays = [payload.aircraft, payload.aircrafts, payload.traffic, payload.planes, payload.states];
    var list = [];
    for (var i = 0; i < arrays.length; i++) {
      if (isArr(arrays[i])) {
        for (var j = 0; j < arrays[i].length; j++) {
          var aircraft = normalizeAircraft(arrays[i][j]);
          if (aircraft) list.push(aircraft);
        }
        return { list: list, present: true };
      }
    }
    if (payload.lat !== undefined || payload.latitude !== undefined) {
      var single = normalizeAircraft(payload);
      if (single) return { list: [single], present: true };
    }
    return { list: [], present: false };
  }

  function findAircraft(list, callsign, hex) {
    var cs = callsign ? String(callsign).toUpperCase() : null;
    var hx = hex ? String(hex).toUpperCase() : null;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (cs && String(item.callsign || '').toUpperCase() === cs) return item;
      if (hx && String(item.hex || '').toUpperCase() === hx) return item;
    }
    return null;
  }

  function chooseNearestAircraft(list, position) {
    if (!list.length) return null;
    if (!position || !position.available) return list[0];
    var best = null;
    var bestDistance = Infinity;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var distance = haversineNm(position, item);
      if (distance !== null && distance < bestDistance) {
        bestDistance = distance;
        best = item;
      }
    }
    return best || list[0];
  }

  function nestedMetar(raw) {
    if (raw && typeof raw.metar === 'object' && raw.metar !== null) return raw.metar;
    return null;
  }

  function normalizeStation(raw, outer) {
    if (!raw || typeof raw !== 'object') return null;
    var metar = nestedMetar(raw);
    var icao = firstString(
      pick(raw, ['icao', 'icao_id', 'station_id', 'station', 'code', 'id']),
      metar ? pick(metar, ['icao', 'station_id', 'station']) : null
    );
    var rawText = firstString(
      pick(raw, ['raw', 'raw_text', 'raw_metar', 'metar_raw', 'text']),
      typeof raw.metar === 'string' ? raw.metar : null,
      metar ? pick(metar, ['raw', 'raw_text', 'text']) : null
    );
    var lat = coerceNum(pick(raw, ['lat', 'latitude']));
    var lon = coerceNum(pick(raw, ['lon', 'lng', 'longitude']));
    if ((lat === null || lon === null) && raw.position && typeof raw.position === 'object') {
      lat = coerceNum(raw.position.lat);
      lon = coerceNum(raw.position.lon);
    }
    var observedAt = pick(raw, ['observed_at', 'observation_time', 'obs_time', 'issued_at', 'timestamp', 'time', 'ts_utc']);
    if (observedAt === undefined && metar) {
      observedAt = pick(metar, ['observed_at', 'observation_time', 'obs_time', 'timestamp', 'time']);
    }
    var source = firstString(
      pick(raw, ['source', 'provider', 'service']),
      outer ? pick(outer, ['source', 'provider', 'service']) : null
    );
    var wind = firstString(
      pick(raw, ['wind', 'wind_str', 'wind_string']),
      metar ? pick(metar, ['wind', 'wind_str']) : null
    );
    if (!wind) {
      var windDir = coerceNum(pick(raw, ['wind_dir_deg', 'wind_dir', 'wind_degrees']));
      var windKt = coerceNum(pick(raw, ['wind_kt', 'wind_speed_kt', 'wind_kts']));
      var windBits = [];
      if (windKt !== null) windBits.push(fmtNum(windKt, 0) + ' kt');
      if (windDir !== null) windBits.push('de ' + fmtNum(windDir, 0) + '°');
      if (windBits.length) wind = windBits.join(' ');
    }
    var isFallback = raw.fallback === true || raw.primary === false || raw.is_fallback === true ||
      raw.kind === 'fallback' || (source !== null && /open-?meteo/i.test(source));

    return {
      icao: icao || null,
      name: firstString(pick(raw, ['name', 'airport', 'airport_name', 'station_name']), metar ? pick(metar, ['name', 'airport']) : null),
      lat: lat,
      lon: lon,
      raw: rawText,
      observedAt: observedAt === undefined ? null : observedAt,
      flightCategory: firstString(pick(raw, ['flight_category', 'category', 'flt_cat']), metar ? pick(metar, ['flight_category']) : null),
      temp: pick(raw, ['temp_c', 'temperature_c', 'temp', 'temperature']) !== undefined
        ? pick(raw, ['temp_c', 'temperature_c', 'temp', 'temperature'])
        : (metar ? pick(metar, ['temp_c', 'temperature_c', 'temp']) : undefined),
      dewpoint: pick(raw, ['dewpoint_c', 'dew_point_c', 'dewpoint', 'dew_point']) !== undefined
        ? pick(raw, ['dewpoint_c', 'dew_point_c', 'dewpoint', 'dew_point'])
        : (metar ? pick(metar, ['dewpoint_c', 'dew_point_c', 'dewpoint']) : undefined),
      wind: wind,
      qnh: pick(raw, ['altim_hpa', 'qnh', 'qnh_hpa', 'pressure_hpa', 'altimeter']) !== undefined
        ? pick(raw, ['altim_hpa', 'qnh', 'qnh_hpa', 'pressure_hpa', 'altimeter'])
        : (metar ? pick(metar, ['altim_hpa', 'qnh', 'qnh_hpa', 'pressure_hpa']) : undefined),
      distanceNm: coerceNum(pick(raw, ['distance_nm', 'dist_nm', 'distance'])),
      source: source || null,
      fallback: isFallback,
      flag: flagsDegraded(raw)
    };
  }

  function stationsFrom(payload) {
    var list = [];
    if (!payload || typeof payload !== 'object') return list;
    var arrays = [payload.stations, payload.metars, payload.observations, payload.airports];
    for (var i = 0; i < arrays.length; i++) {
      if (isArr(arrays[i])) {
        for (var j = 0; j < arrays[i].length; j++) {
          var station = normalizeStation(arrays[i][j], payload);
          if (station) list.push(station);
        }
      }
    }
    if (!list.length) {
      var single = normalizeStation(payload, payload);
      if (single && (single.icao || single.raw)) list.push(single);
    }
    return list;
  }

  function chooseNearestStation(list, position) {
    if (!list.length) return { station: null, distanceNm: null, ranked: false };
    var hasPosition = position && position.available;
    var scored = [];
    var anyCoords = false;
    for (var i = 0; i < list.length; i++) {
      var station = list[i];
      var distance = null;
      if (hasPosition && station.lat !== null && station.lon !== null) {
        distance = haversineNm({ lat: position.lat, lon: position.lon }, { lat: station.lat, lon: station.lon });
        if (distance !== null) anyCoords = true;
      } else if (station.distanceNm !== null && station.distanceNm !== undefined) {
        distance = station.distanceNm;
      }
      scored.push({ station: station, distanceNm: distance });
    }
    if (!anyCoords && !scored.some(function (s) { return s.distanceNm !== null; })) {
      return { station: list[0], distanceNm: null, ranked: false };
    }
    scored.sort(function (a, b) {
      var da = a.distanceNm === null || a.distanceNm === undefined ? Infinity : a.distanceNm;
      var db = b.distanceNm === null || b.distanceNm === undefined ? Infinity : b.distanceNm;
      return da - db;
    });
    return { station: scored[0].station, distanceNm: scored[0].distanceNm, ranked: true };
  }

  function normalizeStream(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var url = pick(raw, ['url', 'stream_url', 'playback_url', 'src', 'href']);
    var id = pick(raw, ['id', 'stream_id', 'key', 'slug']);
    if (id === undefined) id = url;
    if (id === undefined) return null;

    var freqMhz = null;
    var freqKhz = coerceNum(pick(raw, ['frequency_khz', 'freq_khz']));
    if (freqKhz !== null) {
      freqMhz = freqKhz / 1000;
    } else {
      freqMhz = coerceNum(pick(raw, ['frequency', 'freq_mhz', 'frequency_mhz']));
    }

    return {
      id: String(id),
      name: String(pick(raw, ['name', 'label', 'title', 'description']) || 'stream'),
      url: typeof url === 'string' ? url.trim() : null,
      type: pick(raw, ['type', 'format', 'codec', 'mime']) || null,
      provider: pick(raw, ['provider', 'service']) || null,
      airport: pick(raw, ['airport', 'icao', 'station']) || null,
      frequency: freqMhz,
      verified: typeof raw.verified === 'boolean' ? raw.verified : null,
      notes: pick(raw, ['notes', 'note', 'description']) || null,
      flag: flagsDegraded(raw)
    };
  }

  function streamsFrom(payload) {
    var list = [];
    var present = false;
    if (!payload || typeof payload !== 'object') return { list: list, present: false };
    var arrays = [payload.streams, payload.channels, payload.feeds, payload.sources];
    for (var i = 0; i < arrays.length; i++) {
      if (isArr(arrays[i])) {
        present = true;
        for (var j = 0; j < arrays[i].length; j++) {
          var stream = normalizeStream(arrays[i][j]);
          if (stream) list.push(stream);
        }
      }
    }
    if (!present && (payload.url || payload.stream_url)) {
      var single = normalizeStream(payload);
      if (single) {
        list.push(single);
        present = true;
      }
    }
    return { list: list, present: present };
  }

  function findStream(list, id) {
    if (id === null || id === undefined) return null;
    var wanted = String(id);
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === wanted) return list[i];
    }
    return null;
  }

  /* ---- alvo e contexto -------------------------------------------------- */
  function parseTarget(input) {
    if (!input) return { kind: 'none' };
    if (typeof input === 'object') {
      var objectKind = String(input.kind || input.type || '').toLowerCase();
      return {
        kind: objectKind || 'none',
        callsign: input.callsign || input.id || null,
        hex: input.hex || null,
        icao: input.icao || input.id || null,
        streamId: input.streamId || input.id || null,
        panel: input.panel || null
      };
    }
    var text = String(input).trim();
    if (!text) return { kind: 'none' };
    var index = text.indexOf(':');
    if (index === -1) {
      if (text === 'traffic' || text === 'weather' || text === 'sdr') return { kind: text };
      return { kind: 'panel', panel: text };
    }
    var kind = text.slice(0, index).toLowerCase();
    var value = text.slice(index + 1).trim() || null;
    if (kind === 'traffic' || kind === 'aircraft' || kind === 'ac') return { kind: 'traffic', callsign: value };
    if (kind === 'weather' || kind === 'metar') return { kind: 'weather', icao: value };
    if (kind === 'sdr' || kind === 'stream') return { kind: 'sdr', streamId: value };
    return { kind: 'panel', panel: value || kind };
  }

  function updatePosition(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.lat !== 'number' || typeof payload.lon !== 'number') return;
    state.position.lat = payload.lat;
    state.position.lon = payload.lon;
    state.position.altFt = coerceNum(pick(payload, ['alt_ft', 'alt', 'altitude']));
    state.position.hdg = coerceNum(pick(payload, ['hdg_deg', 'hdg', 'heading']));
    state.position.source = payload.source || null;
    state.position.receivedAt = Date.now();
  }

  function positionInfo(now) {
    var p = state.position;
    var ageMs = p.receivedAt ? now - p.receivedAt : null;
    var available = typeof p.lat === 'number' && typeof p.lon === 'number';
    var status = 'absent';
    var reason = 'posição própria ausente (sim.state não recebido)';
    if (available) {
      if (ageMs !== null && ageMs > 60000) {
        status = 'absent';
        reason = 'posição própria parada ' + fmtAge(ageMs);
      } else if (ageMs !== null && ageMs > 15000) {
        status = 'degraded';
        reason = 'posição própria atrasada ' + fmtAge(ageMs);
      } else {
        status = 'ok';
        reason = null;
      }
    }
    return {
      lat: p.lat,
      lon: p.lon,
      altFt: p.altFt,
      hdg: p.hdg,
      source: p.source,
      ageMs: ageMs,
      available: available,
      status: status,
      reason: reason
    };
  }

  function feedPresence(ctx, topic, label, maxAgeMs) {
    var feed = ctx.feed;
    if (!feed || typeof feed.presence !== 'function') {
      return { status: 'absent', reason: 'relay de contratos indisponível', entry: null, ageMs: null };
    }
    try {
      return feed.presence(topic, { label: label, graceMs: 8000, maxAgeMs: maxAgeMs });
    } catch (e) {
      return { status: 'absent', reason: 'falha ao consultar ' + label, entry: null, ageMs: null };
    }
  }

  function sourceOf(presence, payload) {
    return (payload && (payload.source || payload.provider)) ||
      (presence.entry && presence.entry.source) || 'relay';
  }

  function relativeTo(position, aircraft) {
    if (!position || !position.available) return null;
    if (!aircraft || aircraft.lat === null || aircraft.lon === null) return null;
    var nm = haversineNm(
      { lat: position.lat, lon: position.lon },
      { lat: aircraft.lat, lon: aircraft.lon }
    );
    var brg = bearingDeg(
      { lat: position.lat, lon: position.lon },
      { lat: aircraft.lat, lon: aircraft.lon }
    );
    var altDiff = null;
    if (typeof aircraft.altFt === 'number' && typeof position.altFt === 'number') {
      altDiff = aircraft.altFt - position.altFt;
    }
    return { nm: nm, brg: brg, altDiff: altDiff };
  }

  /* ---- computeView por alvo -------------------------------------------- */
  function computeTraffic(ctx) {
    var target = ctx.target;
    var presence = feedPresence(ctx, 'traffic.state', 'traffic.state.v1', TRAFFIC_STALE_MS);
    var view = { status: presence.status, reason: presence.reason, meta: '', data: null };
    var payload = presence.entry ? presence.entry.payload : null;

    if (presence.status === 'absent') {
      view.meta = 'fonte: traffic.state.v1 · sem feed';
      view.data = { kind: 'traffic', callsign: target.callsign || null, aircraft: null, contractCount: 0 };
      return view;
    }

    var parsed = aircraftFrom(payload);
    if (!parsed.present) {
      view.status = 'degraded';
      view.reason = 'traffic.state.v1 sem lista de aeronaves reconhecível';
      view.meta = 'fonte: ' + sourceOf(presence, payload);
      view.data = { kind: 'traffic', callsign: target.callsign || null, aircraft: null, contractCount: 0 };
      return view;
    }

    var selected = findAircraft(parsed.list, target.callsign, target.hex);
    if (!selected && !target.callsign && !target.hex) {
      selected = chooseNearestAircraft(parsed.list, ctx.position);
    }

    if (!selected) {
      view.status = 'absent';
      view.reason = target.callsign || target.hex
        ? 'aeronave ' + (target.callsign || target.hex) + ' não está no contrato atual'
        : 'nenhuma aeronave disponível no contrato atual';
      view.meta = 'fonte: ' + sourceOf(presence, payload) + ' · ' +
        parsed.list.length + ' aeronave' + (parsed.list.length === 1 ? '' : 's') + ' no contrato';
      view.data = {
        kind: 'traffic',
        callsign: target.callsign || null,
        aircraft: null,
        contractCount: parsed.list.length
      };
      return view;
    }

    var reasons = [];
    var contractFlag = flagsDegraded(payload) || selected.flag;
    if (contractFlag) reasons.push(contractFlag);
    if (presence.status === 'degraded' && presence.reason) reasons.push(presence.reason);

    view.status = reasons.length ? 'degraded' : 'ok';
    view.reason = reasons.length ? reasons.join(' · ') : null;
    view.data = {
      kind: 'traffic',
      callsign: selected.callsign,
      hex: selected.hex,
      aircraft: selected,
      relative: relativeTo(ctx.position, selected),
      contractCount: parsed.list.length,
      stale: view.status !== 'ok',
      source: sourceOf(presence, payload)
    };

    var meta = ['fonte: ' + view.data.source];
    if (selected.altFt !== null) meta.push(fmtInt(selected.altFt) + ' ft');
    if (view.data.relative && view.data.relative.nm !== null) {
      meta.push(fmtNum(view.data.relative.nm, 1) + ' NM');
    }
    if (presence.ageMs !== null) {
      meta.push((view.status === 'ok' ? 'atualizado ' : 'sem atualização ') + fmtAge(presence.ageMs));
    }
    view.meta = meta.join(' · ');
    return view;
  }

  function computeWeather(ctx) {
    var target = ctx.target;
    var presence = feedPresence(ctx, 'weather.state', 'weather.state.v1', WEATHER_STALE_MS);
    var view = { status: presence.status, reason: presence.reason, meta: '', data: null };
    var payload = presence.entry ? presence.entry.payload : null;

    if (presence.status === 'absent') {
      view.meta = 'fonte: weather.state.v1 · sem dado';
      view.data = { kind: 'weather', icao: target.icao || null, station: null };
      return view;
    }

    var list = stationsFrom(payload);
    if (!list.length) {
      view.status = 'degraded';
      view.reason = 'weather.state.v1 sem estação/METAR reconhecível';
      view.meta = 'fonte: weather.state.v1';
      view.data = { kind: 'weather', icao: target.icao || null, station: null };
      return view;
    }

    var chosen = null;
    var distanceNm = null;
    var ranked = false;

    if (target.icao) {
      var wanted = String(target.icao).toUpperCase();
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].icao || '').toUpperCase() === wanted) {
          chosen = list[i];
          break;
        }
      }
      if (!chosen) {
        view.status = 'absent';
        view.reason = 'estação ' + target.icao + ' não está no contrato atual';
        view.meta = 'fonte: ' + sourceOf(presence, payload) + ' · ' +
          list.length + (list.length === 1 ? ' estação' : ' estações');
        view.data = { kind: 'weather', icao: target.icao, station: null, stationCount: list.length };
        return view;
      }
    } else {
      var nearest = chooseNearestStation(list, ctx.position);
      chosen = nearest.station;
      distanceNm = nearest.distanceNm;
      ranked = nearest.ranked;
    }

    if (distanceNm === null && ctx.position && ctx.position.available &&
        chosen.lat !== null && chosen.lon !== null) {
      distanceNm = haversineNm(
        { lat: ctx.position.lat, lon: ctx.position.lon },
        { lat: chosen.lat, lon: chosen.lon }
      );
    }

    var observedMs = chosen.observedAt !== null ? parseTime(chosen.observedAt) : null;
    var observedAge = observedMs !== null ? ctx.now - observedMs : null;
    var contractFlag = flagsDegraded(payload) || chosen.flag;

    var reasons = [];
    if (!chosen.icao) reasons.push('METAR sem identificação de estação');
    if (!chosen.raw) reasons.push('METAR sem texto bruto');
    if (chosen.observedAt === null || chosen.observedAt === undefined) {
      reasons.push('METAR sem timestamp de observação');
    } else if (observedMs === null) {
      reasons.push('timestamp de observação inválido');
    } else if (observedAge > METAR_FRESH_MS) {
      reasons.push('METAR de ' + fmtClock(observedMs) + ' (' + fmtAge(observedAge) + ') — stale');
    } else if (observedAge < -10 * 60 * 1000) {
      reasons.push('timestamp de observação no futuro');
    }
    if (contractFlag) reasons.push(contractFlag);
    if (presence.status === 'degraded' && presence.reason) reasons.push(presence.reason);

    view.status = reasons.length ? 'degraded' : 'ok';
    view.reason = reasons.length ? reasons.join(' · ') : null;

    var sourceKind = chosen.fallback ? 'FALLBACK' : 'PRIMÁRIA';
    var meta = ['fonte: ' + (chosen.source || sourceOf(presence, payload)), sourceKind.toLowerCase()];
    if (observedMs !== null) meta.push('obs ' + fmtClock(observedMs) + ' (' + fmtAge(observedAge) + ')');
    view.meta = meta.join(' · ');

    view.data = {
      kind: 'weather',
      icao: chosen.icao,
      name: chosen.name,
      raw: chosen.raw,
      temp: chosen.temp,
      dewpoint: chosen.dewpoint,
      wind: chosen.wind,
      qnh: chosen.qnh,
      flightCategory: chosen.flightCategory,
      observedMs: observedMs,
      observedAge: observedAge,
      distanceNm: distanceNm,
      source: chosen.source || sourceOf(presence, payload),
      fallback: chosen.fallback,
      sourceKind: sourceKind,
      stationCount: list.length,
      ranked: ranked
    };
    return view;
  }

  function computeSdr(ctx) {
    var target = ctx.target;
    var presence = feedPresence(ctx, 'sdr.monitor', 'sdr.monitor.v1', SDR_STALE_MS);
    var view = { status: presence.status, reason: presence.reason, meta: '', data: null };
    var payload = presence.entry ? presence.entry.payload : null;

    if (presence.status === 'absent') {
      view.meta = 'fonte: sdr.monitor.v1 · sem contrato';
      view.data = { kind: 'sdr', stream: null, streams: 0 };
      return view;
    }

    var parsed = streamsFrom(payload);
    if (!parsed.present || !parsed.list.length) {
      view.status = 'absent';
      view.reason = !parsed.present
        ? 'contrato sdr.monitor.v1 sem lista de streams'
        : 'contrato sdr.monitor.v1 com lista de streams vazia';
      view.meta = 'fonte: ' + sourceOf(presence, payload) + ' · sem stream';
      view.data = { kind: 'sdr', stream: null, streams: parsed.list.length };
      return view;
    }

    var valid = parsed.list.filter(function (stream) { return isHttpUrl(stream.url); });
    if (!valid.length) {
      view.status = 'absent';
      view.reason = 'catálogo sdr.monitor.v1 sem URL http(s) acionável';
      view.meta = 'fonte: ' + sourceOf(presence, payload) + ' · ' +
        parsed.list.length + ' stream' + (parsed.list.length === 1 ? '' : 's');
      view.data = { kind: 'sdr', stream: null, streams: parsed.list.length };
      return view;
    }

    var chosen = null;
    if (target.streamId) {
      chosen = findStream(valid, target.streamId);
      if (!chosen) {
        var known = findStream(parsed.list, target.streamId);
        view.status = 'absent';
        view.reason = known
          ? 'stream ' + target.streamId + ' sem URL http(s) acionável'
          : 'stream ' + target.streamId + ' não está no catálogo atual';
        view.meta = 'fonte: ' + sourceOf(presence, payload) + ' · ' +
          valid.length + ' stream' + (valid.length === 1 ? ' acionável' : 's acionáveis');
        view.data = { kind: 'sdr', stream: null, streams: parsed.list.length };
        return view;
      }
    } else {
      var requested = pick(payload, ['selected_id', 'selected', 'default_id', 'active_id']);
      if (requested && typeof requested === 'object') {
        requested = pick(requested, ['id', 'stream_id', 'key']);
      }
      if (requested !== undefined && requested !== null) {
        chosen = findStream(valid, requested);
      }
      if (!chosen) chosen = valid[0];
    }

    var reasons = [];
    var contractFlag = flagsDegraded(payload) || chosen.flag;
    if (contractFlag) reasons.push(contractFlag);
    if (presence.status === 'degraded' && presence.reason) reasons.push(presence.reason);

    view.status = reasons.length ? 'degraded' : 'ok';
    view.reason = reasons.length ? reasons.join(' · ') : null;
    view.data = {
      kind: 'sdr',
      stream: chosen,
      streams: parsed.list.length,
      source: sourceOf(presence, payload)
    };

    var meta = ['fonte: ' + view.data.source, parsed.list.length + ' stream' + (parsed.list.length === 1 ? '' : 's')];
    if (presence.ageMs !== null) {
      meta.push((view.status === 'ok' ? 'atualizado ' : 'sem atualização ') + fmtAge(presence.ageMs));
    }
    view.meta = meta.join(' · ');
    return view;
  }

  function computeView(ctx) {
    try {
      if (!ctx || typeof ctx !== 'object') {
        return { status: 'absent', reason: 'contexto de detalhe ausente', meta: '', data: null };
      }
      var now = typeof ctx.now === 'number' ? ctx.now : Date.now();
      var target = parseTarget(ctx.target);
      var base = {
        now: now,
        target: target,
        position: ctx.position || positionInfo(now),
        feed: ctx.feed || FOTON.get('feed')
      };
      if (target.kind === 'traffic') return computeTraffic(base);
      if (target.kind === 'weather') return computeWeather(base);
      if (target.kind === 'sdr') return computeSdr(base);
      return {
        status: 'absent',
        reason: 'nenhum detalhe N3 definido para ' + (target.panel || target.kind || 'este alvo'),
        meta: '',
        data: null
      };
    } catch (e) {
      return {
        status: 'absent',
        reason: 'erro ao montar detalhe: ' + (e && e.message ? e.message : e),
        meta: '',
        data: null
      };
    }
  }

  /* ---- render ----------------------------------------------------------- */
  function normalizeView(view) {
    if (FOTON.normalizeView) return FOTON.normalizeView(view);
    if (!view || typeof view !== 'object') {
      return { status: 'absent', reason: 'componente não retornou estado', meta: '', data: null };
    }
    var status = view.status;
    if (status !== 'ok' && status !== 'degraded' && status !== 'absent') status = 'absent';
    return { status: status, reason: view.reason || null, meta: view.meta || '', data: view.data || null };
  }

  function titleFor(view) {
    var data = view.data || {};
    if (data.kind === 'traffic') return 'Aeronave ' + (data.callsign || data.hex || '—');
    if (data.kind === 'weather') return 'METAR ' + (data.icao || '—');
    if (data.kind === 'sdr') return 'SDR ' + (data.stream ? data.stream.name : '—');
    return 'Detalhes';
  }

  function buildFields(view) {
    var data = view.data || {};
    var rows = [];

    if (data.kind === 'traffic' && data.aircraft) {
      var aircraft = data.aircraft;
      rows.push(['Callsign', aircraft.callsign || '—']);
      if (aircraft.hex) rows.push(['Hex', aircraft.hex]);
      if (aircraft.lat !== null && aircraft.lon !== null) {
        rows.push(['Posição', fmtCoord(aircraft.lat, aircraft.lon)]);
      }
      rows.push(['ALT', aircraft.altFt !== null ? fmtInt(aircraft.altFt) + ' ft' : '—']);
      rows.push(['GS', aircraft.gsKts !== null ? fmtInt(aircraft.gsKts) + ' kt' : '—']);
      rows.push(['HDG', aircraft.hdg !== null ? fmtInt(aircraft.hdg) + '°' : '—']);
      if (data.relative) {
        var relative = data.relative;
        rows.push([
          'BRG / NM',
          (relative.brg !== null ? fmtInt(relative.brg) + '°' : '—') +
            ' / ' + (relative.nm !== null ? fmtNum(relative.nm, 1) : '—')
        ]);
        if (relative.altDiff !== null) {
          rows.push(['Δ ALT', (relative.altDiff >= 0 ? '+' : '') + fmtInt(relative.altDiff) + ' ft']);
        }
      }
      rows.push(['Fonte', data.source || '—']);
      rows.push(['Contrato', data.contractCount + ' aeronave' + (data.contractCount === 1 ? '' : 's')]);
      return rows;
    }

    if (data.kind === 'weather' && (data.icao || data.raw)) {
      rows.push(['Estação', data.icao || '—']);
      if (data.name) rows.push(['Nome', data.name]);
      if (data.distanceNm !== null && data.distanceNm !== undefined) {
        rows.push(['Distância', fmtNum(data.distanceNm, 1) + ' NM']);
      }
      if (data.flightCategory) rows.push(['Categoria', data.flightCategory]);
      if (data.wind) rows.push(['Vento', data.wind]);
      if (data.temp !== undefined && data.temp !== null) {
        rows.push(['Temperatura', fmtNum(coerceNum(data.temp), 0) + '°C']);
      }
      if (data.dewpoint !== undefined && data.dewpoint !== null) {
        rows.push(['Ponto de orvalho', fmtNum(coerceNum(data.dewpoint), 0) + '°C']);
      }
      if (data.qnh !== undefined && data.qnh !== null) {
        rows.push(['QNH', fmtNum(coerceNum(data.qnh), 0) + ' hPa']);
      }
      if (data.observedMs !== null) {
        rows.push(['Observado', fmtClock(data.observedMs) + ' (' + fmtAge(data.observedAge) + ')']);
      }
      rows.push(['Fonte', data.sourceKind + (data.source ? ' · ' + data.source : '')]);
      rows.push(['Estações', String(data.stationCount)]);
      return rows;
    }

    if (data.kind === 'sdr' && data.stream) {
      var stream = data.stream;
      rows.push(['Stream', stream.name]);
      if (stream.frequency !== null && stream.frequency !== undefined) {
        rows.push(['Frequência', fmtNum(stream.frequency, 3) + ' MHz']);
      }
      if (stream.airport) rows.push(['Aeroporto', stream.airport]);
      if (stream.type) rows.push(['Tipo', String(stream.type).toUpperCase()]);
      if (stream.provider) rows.push(['Provedor', stream.provider]);
      if (stream.url) rows.push(['URL', stream.url]);
      if (stream.verified !== null) rows.push(['Verificado', stream.verified ? 'sim' : 'não']);
      if (stream.notes) rows.push(['Notas', stream.notes]);
      rows.push(['Fonte', data.source || '—']);
      rows.push(['Catálogo', data.streams + ' stream' + (data.streams === 1 ? '' : 's')]);
      return rows;
    }

    return rows;
  }

  function setFields(rows) {
    if (!refs.fields) return;
    clear(refs.fields);
    for (var i = 0; i < rows.length; i++) {
      refs.fields.appendChild(el('dt', 'detail-label', rows[i][0]));
      refs.fields.appendChild(el('dd', 'detail-value', rows[i][1]));
    }
    refs.fields.hidden = rows.length === 0;
  }

  function render(view) {
    view = normalizeView(view);
    state.view = view;
    if (!drawer) return view;

    var data = view.data || {};
    refs.title.textContent = titleFor(view);
    refs.badge.textContent = STATUS_LABEL[view.status] || STATUS_LABEL.absent;
    refs.badge.className = 'detail-badge is-' + view.status;
    refs.meta.textContent = view.meta || '';
    refs.meta.hidden = !view.meta;

    refs.reason.textContent = view.reason || '';
    refs.reason.hidden = !view.reason;
    refs.reason.className = 'detail-reason is-' + view.status;

    var rows = buildFields(view);
    setFields(rows);

    var raw = data.kind === 'weather' && data.raw ? data.raw : '';
    refs.raw.textContent = raw;
    refs.raw.hidden = !raw;

    var showEmpty = view.status === 'absent' && rows.length === 0;
    refs.empty.hidden = !showEmpty;
    if (showEmpty) refs.empty.textContent = view.reason || 'Nenhum detalhe disponível para este alvo.';

    drawer.setAttribute('data-status', view.status);
    drawer.setAttribute('data-kind', data.kind || 'none');
    return view;
  }

  /* ---- drawer e foco ---------------------------------------------------- */
  function ensureStylesheet() {
    if (!document || typeof document.createElement !== 'function') return;
    if (document.querySelector && document.querySelector('link[data-detail-css="1"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'css/detail.css';
    link.setAttribute('data-detail-css', '1');
    var host = document.head || document.documentElement;
    if (host && typeof host.appendChild === 'function') host.appendChild(link);
  }

  function ensureDrawer() {
    if (drawer || !document || !document.body) return drawer;

    drawer = el('aside', 'detail-drawer');
    drawer.id = 'detail-drawer';
    drawer.hidden = true;
    drawer.tabIndex = -1;
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'false');
    drawer.setAttribute('aria-labelledby', 'detail-title');
    drawer.setAttribute('aria-describedby', 'detail-meta');

    var head = el('header', 'detail-head');
    refs.title = el('h2', 'detail-title', 'Detalhes');
    refs.title.id = 'detail-title';
    refs.badge = el('span', 'detail-badge is-absent', STATUS_LABEL.absent);
    refs.close = el('button', 'detail-close', 'Fechar');
    refs.close.type = 'button';
    refs.close.id = 'detail-close-btn';
    refs.close.setAttribute('aria-label', 'Fechar detalhes');
    refs.close.addEventListener('click', function (event) {
      if (event) event.preventDefault();
      close();
    });
    head.appendChild(refs.title);
    head.appendChild(refs.badge);
    head.appendChild(refs.close);

    refs.meta = el('div', 'detail-meta');
    refs.meta.id = 'detail-meta';

    refs.reason = el('div', 'detail-reason');
    refs.reason.id = 'detail-reason';
    refs.reason.setAttribute('role', 'note');
    refs.reason.hidden = true;

    var body = el('div', 'detail-body');
    body.id = 'detail-body';
    refs.fields = el('dl', 'detail-fields');
    refs.fields.id = 'detail-fields';
    refs.raw = el('pre', 'detail-raw');
    refs.raw.id = 'detail-raw';
    refs.raw.hidden = true;
    refs.empty = el('p', 'detail-empty');
    refs.empty.id = 'detail-empty';
    refs.empty.hidden = true;
    body.appendChild(refs.fields);
    body.appendChild(refs.raw);
    body.appendChild(refs.empty);

    drawer.appendChild(head);
    drawer.appendChild(refs.meta);
    drawer.appendChild(refs.reason);
    drawer.appendChild(body);
    document.body.appendChild(drawer);
    return drawer;
  }

  function setExpanded(trigger, expanded) {
    if (!trigger || typeof trigger.setAttribute !== 'function') return;
    trigger.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (!trigger.getAttribute('aria-controls')) {
      trigger.setAttribute('aria-controls', 'detail-drawer');
    }
    if (expanded) {
      trigger.setAttribute('data-detail-active', '1');
    } else if (typeof trigger.removeAttribute === 'function') {
      trigger.removeAttribute('data-detail-active');
    }
  }

  function focusDrawer() {
    try {
      if (refs.close && typeof refs.close.focus === 'function') {
        refs.close.focus({ preventScroll: true });
      } else if (drawer && typeof drawer.focus === 'function') {
        drawer.focus({ preventScroll: true });
      }
    } catch (e) {
      /* foco é best-effort: não vira erro de página */
    }
  }

  function restoreFocus(trigger) {
    try {
      var connected = trigger && (typeof document.contains === 'function'
        ? document.contains(trigger)
        : trigger.isConnected !== false);
      if (connected && typeof trigger.focus === 'function') {
        trigger.focus({ preventScroll: true });
        return;
      }
      if (state.target && state.target.kind === 'traffic') {
        var mapEl = document.getElementById('map');
        if (mapEl && typeof mapEl.querySelectorAll === 'function') {
          var wanted = state.target.callsign ? String(state.target.callsign).toUpperCase() : null;
          var nodes = mapEl.querySelectorAll('[data-detail-ac]');
          for (var i = 0; i < nodes.length; i++) {
            var callsign = nodes[i].getAttribute('data-detail-ac');
            if (!wanted || String(callsign || '').toUpperCase() === wanted) {
              nodes[i].focus({ preventScroll: true });
              return;
            }
          }
        }
      }
      var map = document.getElementById('map');
      if (map && typeof map.focus === 'function') map.focus({ preventScroll: true });
    } catch (e) {
      /* foco é best-effort */
    }
  }

  function startTick() {
    if (tick || typeof setInterval !== 'function') return;
    tick = setInterval(function () { refresh(); }, 1000);
  }

  function stopTick() {
    if (tick && typeof clearInterval === 'function') clearInterval(tick);
    tick = null;
  }

  function open(target, trigger) {
    ensureStylesheet();
    ensureDrawer();

    var now = Date.now();
    var parsed = parseTarget(target);
    var view = computeView({
      now: now,
      target: parsed,
      position: positionInfo(now),
      feed: FOTON.get('feed')
    });
    state.target = parsed;
    render(view);

    if (!drawer) return view;

    if (lastTrigger && lastTrigger !== trigger) setExpanded(lastTrigger, false);
    lastTrigger = trigger || null;
    if (trigger) setExpanded(trigger, true);

    drawer.hidden = false;
    drawer.classList.add('is-open');
    state.open = true;
    if (document.body && document.body.classList) document.body.classList.add('detail-open');
    focusDrawer();
    startTick();
    FOTON.emit('detail:opened', { target: parsed, view: view });
    return view;
  }

  function close() {
    var trigger = lastTrigger;
    lastTrigger = null;
    state.open = false;

    if (drawer) {
      drawer.hidden = true;
      drawer.classList.remove('is-open');
    }
    if (trigger) setExpanded(trigger, false);
    if (document.body && document.body.classList) document.body.classList.remove('detail-open');
    stopTick();
    restoreFocus(trigger);
    FOTON.emit('detail:closed', { target: state.target });
    state.target = null;
  }

  function refresh() {
    if (!state.open || !drawer) return;
    var now = Date.now();
    var view = computeView({
      now: now,
      target: state.target,
      position: positionInfo(now),
      feed: FOTON.get('feed')
    });
    render(view);
  }

  /* ---- delegação de eventos -------------------------------------------- */
  function openPanel(panel, trigger) {
    var card = trigger ? closest(trigger, '.kb-card') : null;
    if (card && trigger.getAttribute('data-detail-trigger') !== '1') {
      var button = card.querySelector('[data-detail-trigger]');
      if (button) trigger = button;
    }
    if (panel === 'traffic') return open({ kind: 'traffic' }, trigger);
    if (panel === 'weather') return open({ kind: 'weather' }, trigger);
    if (panel === 'sdr') return open({ kind: 'sdr' }, trigger);
    return null;
  }

  function onClick(event) {
    if (!drawer) return;
    var target = event.target;
    if (!target || (drawer.contains && drawer.contains(target))) return;

    var mapEl = document.getElementById('map');
    if (mapEl && mapEl.contains && mapEl.contains(target)) {
      var group = closest(target, 'g');
      if (group) {
        var callsign = group.getAttribute('data-detail-ac');
        if (!callsign && group.querySelector) {
          var label = group.querySelector('text');
          if (label) callsign = (label.textContent || '').trim().split(/\s+/)[0];
        }
        if (callsign) open({ kind: 'traffic', callsign: callsign }, group);
      }
      return;
    }

    var card = closest(target, '.kb-card');
    if (!card) return;
    var panel = card.getAttribute('data-kb-panel');
    if (!panel) return;
    // A linha de tráfego já tem o inspetor legado do mapa; o drawer é
    // aberto pelo botão "Detalhes" do cartão ou pelo marcador no mapa.
    if (closest(target, '.kb-tr-clickable')) return;
    if (isInteractive(target)) return;
    openPanel(panel, card);
  }

  function onKeydown(event) {
    if (event.key === 'Escape' || event.key === 'Esc') {
      if (state.open) {
        event.preventDefault();
        close();
      }
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
    var target = event.target;
    if (!target || typeof target.getAttribute !== 'function') return;
    if (target.tagName && String(target.tagName).toLowerCase() === 'button') return;
    var callsign = target.getAttribute('data-detail-ac');
    if (callsign) {
      event.preventDefault();
      open({ kind: 'traffic', callsign: callsign }, target);
      return;
    }
    if (target.getAttribute('data-detail-trigger') === '1') {
      event.preventDefault();
      openPanel(target.getAttribute('data-detail-panel'), target);
    }
  }

  function enhanceCards() {
    if (!document || typeof document.querySelectorAll !== 'function') return;
    var cards = document.querySelectorAll('.kb-card[data-kb-panel]');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var panel = card.getAttribute('data-kb-panel');
      if (panel !== 'traffic' && panel !== 'weather' && panel !== 'sdr') continue;
      if (card.querySelector('[data-detail-trigger]')) continue;
      var head = card.querySelector('.kb-card-head');
      if (!head) continue;

      var button = el('button', 'detail-trigger', 'Detalhes');
      button.type = 'button';
      button.setAttribute('data-detail-trigger', '1');
      button.setAttribute('data-detail-panel', panel);
      button.setAttribute('aria-controls', 'detail-drawer');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', 'Abrir detalhes: ' + (card.getAttribute('aria-label') || panel));
      (function (buttonNode, panelId) {
        buttonNode.addEventListener('click', function (event) {
          if (event) {
            event.preventDefault();
            event.stopPropagation();
          }
          openPanel(panelId, buttonNode);
        });
      })(button, panel);
      head.appendChild(button);
    }
  }

  function enhanceMapMarkers() {
    var mapEl = document.getElementById('map');
    if (!mapEl || typeof mapEl.querySelectorAll !== 'function') return;
    var groups = mapEl.querySelectorAll('svg g');
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      var polygon = group.querySelector ? group.querySelector('polygon') : null;
      var label = group.querySelector ? group.querySelector('text') : null;
      if (!polygon || !label) continue;
      var callsign = (label.textContent || '').trim().split(/\s+/)[0];
      if (!callsign) continue;

      if (group.getAttribute('data-detail-ac') !== callsign) {
        group.setAttribute('data-detail-ac', callsign);
      }
      if (group.getAttribute('tabindex') !== '0') group.setAttribute('tabindex', '0');
      if (group.getAttribute('role') !== 'button') group.setAttribute('role', 'button');
      var ariaLabel = 'Abrir detalhes da aeronave ' + callsign;
      if (group.getAttribute('aria-label') !== ariaLabel) group.setAttribute('aria-label', ariaLabel);
      if (!group.getAttribute('aria-controls')) group.setAttribute('aria-controls', 'detail-drawer');
      var expanded = state.open && state.target && state.target.kind === 'traffic' &&
        String(state.target.callsign || '').toUpperCase() === callsign.toUpperCase();
      group.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    }
  }

  function scheduleEnhance() {
    if (enhanceTimer || typeof setTimeout !== 'function') {
      if (!enhanceTimer) {
        enhanceCards();
        enhanceMapMarkers();
      }
      return;
    }
    enhanceTimer = setTimeout(function () {
      enhanceTimer = null;
      enhanceCards();
      enhanceMapMarkers();
    }, 40);
  }

  function observeKneeboard() {
    if (kbObserver || typeof window.MutationObserver !== 'function') return;
    var kb = document.getElementById('kneeboard');
    if (!kb) return;
    kbObserver = new window.MutationObserver(function () { scheduleEnhance(); });
    kbObserver.observe(kb, { childList: true, subtree: true });
  }

  function observeMap() {
    if (mapObserver || typeof window.MutationObserver !== 'function') return;
    var mapEl = document.getElementById('map');
    if (!mapEl) return;
    mapObserver = new window.MutationObserver(function () { scheduleEnhance(); });
    mapObserver.observe(mapEl, { childList: true, subtree: true });
  }

  function boot() {
    if (booted || !document || !document.body) return;
    booted = true;
    try {
      ensureStylesheet();
      ensureDrawer();
      enhanceCards();
      enhanceMapMarkers();
      observeKneeboard();
      observeMap();

      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKeydown, false);

      var feed = FOTON.get('feed');
      if (feed && typeof feed.subscribe === 'function') {
        feed.subscribe(function () { refresh(); });
      }
      FOTON.on('ws:state', function (payload) {
        updatePosition(payload);
        refresh();
      });
      FOTON.on('ws:vas', function (payload) {
        state.vas = payload || null;
        refresh();
      });
      FOTON.on('ws:status', function () { refresh(); });
      scheduleEnhance();
    } catch (e) {
      if (window.console) window.console.error('[detail] boot falhou:', e);
    }
  }

  /* ---- API pública ------------------------------------------------------ */
  var api = {
    computeView: computeView,
    render: render,
    open: open,
    close: close,
    refresh: refresh,
    parseTarget: parseTarget,
    isOpen: function () { return state.open; },
    getTarget: function () { return state.target; },
    getView: function () { return state.view; }
  };

  window.HUD_DETAIL = api;
  var component = FOTON.component({ id: 'detail', computeView: computeView, render: render });
  api.contract = component.contract;
  FOTON.register('detail', api);
  FOTON.ready(boot);
})();
