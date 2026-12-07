/*
 * engine.js — M2.1: núcleo puro do clima externo (sem DOM, sem WebSocket).
 *
 * Contrato canônico: `contracts/weather.state.v1.json`, publicado no relay
 * como `weather.state`. O engine valida cada payload com `HUD_VALIDATORS`
 * antes de qualquer coisa: quadro inválido nunca vira dado renderizável.
 *
 * Regras duras:
 *  - proveniência sempre explícita: `LIVE` para fonte externa reconhecida,
 *    `OFFLINE` quando `source: none` ou quando não há payload;
 *  - observação > 90 min, stale, degraded ou timestamp no futuro degradam o
 *    painel e nomeiam a razão — dado velho nunca aparece como fresco;
 *  - `source: none` ou presença `absent` não inventam números: `data` fica
 *    nulo e o painel mostra SEM FONTE;
 *  - leitor tolerante para o formato legado da Lane A (`stations[]`), que
 *    continua marcado como degradado e nunca é confundido com contrato ok.
 *
 * UMD: no navegador instala `window.HUD_WEATHER_ENGINE`; no Node devolve a
 * factory para os testes (`makeWeather(null, { validators, clock }).create`).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.HUD_WEATHER_ENGINE = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var defaultValidators = opts.validators || (root && root.HUD_VALIDATORS) || null;
  var defaultClock = typeof opts.clock === 'function' ? opts.clock : function () { return Date.now(); };

  var TOPIC = 'weather.state';
  var METAR_FRESH_MS = 90 * 60 * 1000;
  var FEED_STALE_MS = 180 * 1000;
  var FUTURE_TOLERANCE_MS = 10 * 60 * 1000;

  function isNum(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function num(value) {
    return isNum(value) ? value : null;
  }

  function textOr(value, fallback) {
    return typeof value === 'string' && value.length ? value : fallback;
  }

  function fmtNum(value, digits) {
    if (!isNum(value)) return '--';
    return value.toFixed(typeof digits === 'number' ? digits : 0);
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function pad3(value) {
    var v = Math.round(value) % 360;
    if (v < 0) v += 360;
    if (v < 10) return '00' + v;
    if (v < 100) return '0' + v;
    return String(v);
  }

  function clockText(ts) {
    if (!isNum(ts)) return '--:--Z';
    var d = new Date(ts);
    if (!isFinite(d.getTime())) return '--:--Z';
    return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + 'Z';
  }

  function ageText(ms) {
    if (!isNum(ms)) return 'idade desconhecida';
    if (ms < 0) ms = 0;
    if (ms < 5000) return 'agora';
    if (ms < 60000) return 'há ' + Math.round(ms / 1000) + 's';
    if (ms < 3600000) return 'há ' + Math.round(ms / 60000) + 'min';
    if (ms < 86400000) return 'há ' + Math.round(ms / 3600000) + 'h';
    return 'há ' + Math.round(ms / 86400000) + 'd';
  }

  /* parseTime local: mesma semântica de kneeboard/util.js (ISO ou epoch). */
  function parseTime(value) {
    if (value === null || value === undefined || value === '') return null;
    if (isNum(value)) return value <= 0 ? null : (value < 1e12 ? Math.round(value * 1000) : Math.round(value));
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

  function windText(dir, kt) {
    if (dir === null && kt === null) return '—';
    if (kt === 0) return 'calmo';
    var parts = [];
    if (dir !== null) parts.push(pad3(dir) + '°');
    if (kt !== null) parts.push(fmtNum(kt, 0) + ' kt');
    return parts.join(' / ');
  }

  function numText(value, digits, unit) {
    if (!isNum(value)) return '—';
    return fmtNum(value, digits) + ' ' + unit;
  }

  function fieldsFor(payload) {
    return [
      { key: 'station', text: textOr(payload.station, '—') },
      { key: 'flight_category', text: textOr(payload.flight_category, '—') },
      { key: 'metar', text: textOr(payload.metar, '—') },
      { key: 'wind', text: windText(num(payload.wind_dir_deg), num(payload.wind_kt)) },
      { key: 'visibility', text: numText(payload.visibility_sm, 1, 'SM') },
      { key: 'temp', text: numText(payload.temp_c, 0, '°C') },
      { key: 'dewpoint', text: numText(payload.dewpoint_c, 0, '°C') },
      { key: 'altimeter', text: numText(payload.altim_hpa, 0, 'hPa') },
      { key: 'source', text: textOr(payload.source, '—') }
    ];
  }

  function provenanceOf(payload) {
    return payload && payload.source && payload.source !== 'none' ? 'LIVE' : 'OFFLINE';
  }

  function legacyPayload(payload) {
    if (!payload || typeof payload !== 'object') return null;
    var arrays = [payload.stations, payload.metars, payload.observations, payload.airports];
    var first = null;
    for (var i = 0; i < arrays.length; i++) {
      if (Array.isArray(arrays[i]) && arrays[i].length) { first = arrays[i][0]; break; }
    }
    if (!first || typeof first !== 'object') return null;
    if (first.lat === undefined && first.lon === undefined && !first.icao && !first.raw) return null;
    var source = payload.source || first.source || null;
    return {
      source: source,
      observed_at: first.observed_at || first.timestamp || first.obs_time || null,
      degraded: payload.degraded === true,
      reason: payload.reason || null,
      stale: payload.stale === true,
      station: first.icao || first.station || first.station_id || null,
      metar: typeof first.raw === 'string' ? first.raw : (typeof first.metar === 'string' ? first.metar : null),
      flight_category: first.flight_category || null,
      wind_dir_deg: num(first.wind_dir_deg),
      wind_kt: num(first.wind_kt),
      visibility_sm: num(first.visibility_sm),
      temp_c: num(first.temp_c),
      dewpoint_c: num(first.dewpoint_c),
      altim_hpa: num(first.altim_hpa !== undefined ? first.altim_hpa : first.qnh),
      legacy: true
    };
  }

  function create(config) {
    var cfg = config || {};
    var clock = typeof cfg.clock === 'function' ? cfg.clock : defaultClock;
    var validators = cfg.validators || defaultValidators;

    function validate(payload) {
      if (validators && typeof validators.validateTopic === 'function') {
        return validators.validateTopic(TOPIC, payload);
      }
      return { ok: false, errors: ['validadores de contrato ausentes'], topic: TOPIC };
    }

    function buildView(payload, now, seed, legacy) {
      var source = textOr(payload.source, 'none');
      var provenance = provenanceOf(payload);
      var observedMs = parseTime(payload.observed_at);
      var observedAge = observedMs !== null ? now - observedMs : null;
      var reasons = (seed || []).slice();

      if (payload.degraded === true) reasons.push(payload.reason || 'fonte marcou o contrato como degradado');
      if (payload.stale === true) reasons.push(payload.reason || 'fonte marcou os valores como stale');
      if (source === 'none') reasons.push('nenhuma fonte respondeu (source=none)');

      if (legacy) {
        reasons.push('payload legado sem contrato weather.state.v1');
        if (observedMs === null) reasons.push('payload legado sem timestamp de observação');
      } else {
        if (observedMs === null) {
          reasons.push('timestamp de observação ausente ou inválido');
        } else if (observedAge > METAR_FRESH_MS) {
          reasons.push('observação de ' + clockText(observedMs) + ' (' + ageText(observedAge) + ') — stale');
        } else if (observedAge < -FUTURE_TOLERANCE_MS) {
          reasons.push('timestamp de observação no futuro');
        }
        if (source === 'aviationweather.gov') {
          if (!textOr(payload.station, null)) reasons.push('METAR sem identificação de estação');
          if (!textOr(payload.metar, null)) reasons.push('METAR sem texto bruto');
        }
      }

      var fields = fieldsFor(payload);
      fields.push({ key: 'observed', text: observedMs !== null ? clockText(observedMs) + ' (' + ageText(observedAge) + ')' : '—' });

      var reason = reasons.length ? reasons.join(' · ') : null;
      var status = reasons.length ? 'degraded' : 'ok';
      var metaParts = ['fonte: ' + source, provenance];
      if (observedMs !== null) metaParts.push('obs ' + clockText(observedMs) + ' (' + ageText(observedAge) + ')');
      if (legacy) metaParts.push('contrato legado');

      return {
        status: status,
        reason: reason,
        meta: metaParts.join(' · '),
        provenance: provenance,
        fields: fields,
        data: {
          provenance: provenance,
          source: source,
          station: textOr(payload.station, null),
          metar: textOr(payload.metar, null),
          flightCategory: textOr(payload.flight_category, null),
          windDirDeg: num(payload.wind_dir_deg),
          windKt: num(payload.wind_kt),
          visibilitySm: num(payload.visibility_sm),
          tempC: num(payload.temp_c),
          dewpointC: num(payload.dewpoint_c),
          altimHpa: num(payload.altim_hpa),
          observedMs: observedMs,
          observedAgeMs: observedAge,
          degraded: payload.degraded === true,
          stale: payload.stale === true || (observedAge !== null && observedAge > METAR_FRESH_MS),
          legacy: !!legacy,
          reason: reason,
          fields: fields
        }
      };
    }

    /*
     * computeView aceita `{ presence, payload, now }`. `presence` é o retorno
     * de `feed.presence('weather.state')`; `payload` direto serve aos testes
     * unitários. Sem payload válido não há `data`: nada é inventado.
     */
    function computeView(input) {
      var ctx = input || {};
      var now = isNum(ctx.now) ? ctx.now : clock();
      var presence = ctx.presence || null;
      var entry = presence && presence.entry ? presence.entry : null;
      var payload = ctx.payload !== undefined ? ctx.payload : (entry ? entry.payload : null);
      var presenceStatus = presence ? presence.status : (payload ? 'ok' : 'absent');

      if (presenceStatus === 'absent') {
        return {
          status: 'absent',
          reason: (presence && presence.reason) || 'weather.state.v1 ausente no relay',
          meta: 'fonte: weather.state.v1 · sem dado',
          provenance: 'OFFLINE',
          fields: null,
          data: null
        };
      }

      if (!payload) {
        return {
          status: 'degraded',
          reason: 'aguardando weather.state.v1 no relay',
          meta: 'fonte: weather.state.v1 · aguardando',
          provenance: 'OFFLINE',
          fields: null,
          data: null
        };
      }

      var checked = validate(payload);
      if (!checked.ok) {
        var legacy = legacyPayload(payload);
        if (!legacy) {
          return {
            status: 'degraded',
            reason: 'contrato weather.state.v1 inválido: ' + checked.errors.slice(0, 2).join('; '),
            meta: 'fonte: weather.state.v1 · quadro inválido',
            provenance: 'OFFLINE',
            fields: null,
            data: null
          };
        }
        return buildView(legacy, now, [presence && presence.status === 'degraded' ? presence.reason : null], true);
      }

      var seed = presenceStatus === 'degraded' && presence.reason ? [presence.reason] : [];
      return buildView(payload, now, seed, false);
    }

    /*
     * analyze reproduz o payload cru de forma independente e compara com o
     * texto entregue ao render. Gate M2.1: reprodução > 95%.
     */
    function analyze(payload, view) {
      var checked = validate(payload);
      var usable = checked.ok || legacyPayload(payload);
      if (!usable) {
        return { ok: false, total: 0, matched: 0, ratio: 0, reason: 'payload inválido', mismatches: [] };
      }
      var expected = fieldsFor(payload);
      expected.push({ key: 'observed', text: '—' });
      var fields = (view && view.fields) || (view && view.data && view.data.fields) || [];
      var actual = Object.create(null);
      for (var i = 0; i < fields.length; i++) {
        if (fields[i] && typeof fields[i].key === 'string') actual[fields[i].key] = fields[i].text;
      }
      var matched = 0;
      var mismatches = [];
      for (var j = 0; j < expected.length; j++) {
        var item = expected[j];
        if (item.key === 'observed') continue;
        if (actual[item.key] === item.text) matched++;
        else mismatches.push({ key: item.key, expected: item.text, actual: actual[item.key] });
      }
      var total = expected.length - 1;
      var ratio = total > 0 ? matched / total : 0;
      return { ok: ratio >= 0.95, total: total, matched: matched, ratio: ratio, mismatches: mismatches };
    }

    return {
      contract: 'weather-engine/v1',
      topic: TOPIC,
      constants: { METAR_FRESH_MS: METAR_FRESH_MS, FEED_STALE_MS: FEED_STALE_MS },
      validate: validate,
      computeView: computeView,
      analyze: analyze
    };
  }

  return {
    contract: 'weather-engine/v1',
    topic: TOPIC,
    constants: { METAR_FRESH_MS: METAR_FRESH_MS, FEED_STALE_MS: FEED_STALE_MS },
    create: create
  };
});
