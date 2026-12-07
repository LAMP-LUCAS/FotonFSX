/*
 * engine.js — M2.1: núcleo puro do tráfego externo (sem DOM, sem WebSocket).
 *
 * Contrato canônico: `contracts/traffic.state.v1.json`, publicado no relay
 * como `traffic.state`. O engine valida o payload com `HUD_VALIDATORS` antes
 * de expor qualquer aeronave: quadro inválido nunca vira marcador no mapa.
 *
 * Regras duras:
 *  - ZERO aeronaves com feed ok é diferente de SEM FEED: `source: none`,
 *    presença `absent` ou payload inválido não renderizam lista alguma;
 *  - proveniência explícita `LIVE | OFFLINE` (fontes externas → LIVE);
 *  - distância/raio só são calculados com posição própria válida; sem fix o
 *    painel degrada e diz que o filtro espacial está indisponível;
 *  - leitor tolerante para o payload legado da Lane A (`radius_nm`,
 *    `gs_kts`, sem `observed_at`/`bbox`), sempre marcado como degradado.
 *
 * UMD: no navegador instala `window.HUD_TRAFFIC_ENGINE`; no Node devolve a
 * factory para os testes (`makeTraffic(null, { validators, clock }).create`).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.HUD_TRAFFIC_ENGINE = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var defaultValidators = opts.validators || (root && root.HUD_VALIDATORS) || null;
  var defaultClock = typeof opts.clock === 'function' ? opts.clock : function () { return Date.now(); };

  var TOPIC = 'traffic.state';
  var FEED_STALE_MS = 30 * 1000;
  var MAX_AIRCRAFT = 200;
  var DEFAULT_RANGE_NM = 60;
  var R_NM = 3440.065;

  function isNum(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function num(value) {
    return isNum(value) ? value : null;
  }

  function first(item, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (item[keys[i]] !== undefined && item[keys[i]] !== null) return item[keys[i]];
    }
    return undefined;
  }

  function textOr(value, fallback) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  function fmtNum(value, digits) {
    if (!isNum(value)) return '--';
    return value.toFixed(typeof digits === 'number' ? digits : 0);
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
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
    return 'há ' + Math.round(ms / 3600000) + 'h';
  }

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

  function haversineNm(a, b) {
    if (!a || !b || !isNum(a.lat) || !isNum(a.lon) || !isNum(b.lat) || !isNum(b.lon)) return null;
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLon = (b.lon - a.lon) * toRad;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * s2 * s2;
    return R_NM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function normalizeAircraft(item) {
    if (!item || typeof item !== 'object') return null;
    var lat = num(first(item, ['lat', 'latitude']));
    var lon = num(first(item, ['lon', 'lng', 'longitude']));
    if (lat === null || lon === null) return null;
    var icao = first(item, ['icao24', 'hex', 'icao']);
    var onGround = first(item, ['on_ground', 'onGround']);
    return {
      icao24: typeof icao === 'string' && icao.trim() ? icao.trim().toLowerCase() : null,
      callsign: textOr(first(item, ['callsign', 'call', 'ident']), null),
      lat: lat,
      lon: lon,
      altFt: num(first(item, ['alt_ft', 'altFt', 'altitude_ft', 'altitude', 'alt'])),
      gsKt: num(first(item, ['ground_speed_kt', 'gs_kts', 'gsKts', 'ground_speed', 'gs'])),
      hdg: num(first(item, ['heading_deg', 'hdg_deg', 'hdg', 'heading', 'track'])),
      onGround: typeof onGround === 'boolean' ? onGround : null,
      ageS: num(first(item, ['age_s', 'ageS'])),
      distanceNm: null
    };
  }

  function displayCallsign(ac) {
    if (ac.callsign) return ac.callsign;
    if (ac.icao24) return ac.icao24.toUpperCase();
    return 'AC';
  }

  function altText(value) { return isNum(value) ? fmtNum(value, 0) + ' ft' : '—'; }
  function gsText(value) { return isNum(value) ? fmtNum(value, 0) + ' kt' : '—'; }
  function hdgText(value) { return isNum(value) ? fmtNum(value, 0) + '°' : '—'; }
  function groundText(value) { return value === true ? 'SOLO' : (value === false ? 'AR' : '—'); }
  function distanceText(value) { return isNum(value) ? fmtNum(value, 1) + ' NM' : '—'; }
  function countText(value) { return value + ' aeronave' + (value === 1 ? '' : 's'); }

  function fieldsFor(payload, data) {
    var fields = [
      { key: 'source', text: textOr(payload.source, '—') },
      { key: 'range', text: fmtNum(data.rangeNm, 0) + ' NM' },
      { key: 'count', text: countText(data.count) }
    ];
    for (var i = 0; i < data.aircraft.length; i++) {
      var ac = data.aircraft[i];
      var id = ac.icao24 || ('idx' + i);
      fields.push({ key: 'ac.' + id + '.callsign', text: displayCallsign(ac) });
      fields.push({ key: 'ac.' + id + '.alt', text: altText(ac.altFt) });
      fields.push({ key: 'ac.' + id + '.gs', text: gsText(ac.gsKt) });
      fields.push({ key: 'ac.' + id + '.hdg', text: hdgText(ac.hdg) });
      fields.push({ key: 'ac.' + id + '.ground', text: groundText(ac.onGround) });
      fields.push({ key: 'ac.' + id + '.distance', text: distanceText(ac.distanceNm) });
    }
    return fields;
  }

  function legacyPayload(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.aircraft) || !payload.aircraft.length) return null;
    var canonicalPayload = payload.observed_at !== undefined && payload.bbox !== undefined && payload.range_nm !== undefined;
    var recognizable = false;
    var canonicalItem = false;
    for (var i = 0; i < payload.aircraft.length; i++) {
      var item = payload.aircraft[i];
      if (!item || typeof item !== 'object' || !isNum(item.lat) || !isNum(item.lon)) continue;
      recognizable = true;
      if (item.icao24 !== undefined || item.on_ground !== undefined || item.age_s !== undefined) canonicalItem = true;
    }
    if (!recognizable) return null;
    // Payload canônico apenas malformado não é "legado": é recusado inteiro.
    if (canonicalPayload && canonicalItem) return null;
    return {
      source: textOr(payload.source, null),
      observed_at: payload.observed_at || null,
      degraded: payload.degraded === true,
      reason: payload.reason || null,
      stale: payload.stale === true,
      range_nm: num(payload.range_nm) !== null ? num(payload.range_nm) : num(payload.radius_nm),
      count: isNum(payload.count) ? payload.count : payload.aircraft.length,
      aircraft: payload.aircraft,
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

    function buildView(payload, ctx, now, seed, legacy) {
      var position = ctx.position || {};
      var positionOk = position.available === true && position.status !== 'degraded' && position.status !== 'absent' && isNum(position.lat) && isNum(position.lon);
      var source = textOr(payload.source, 'none');
      var provenance = source !== 'none' ? 'LIVE' : 'OFFLINE';
      var range = num(payload.range_nm) !== null ? payload.range_nm : DEFAULT_RANGE_NM;
      var raw = Array.isArray(payload.aircraft) ? payload.aircraft : [];
      var list = [];
      var invalid = 0;

      for (var i = 0; i < raw.length; i++) {
        var ac = normalizeAircraft(raw[i]);
        if (!ac) { invalid++; continue; }
        list.push(ac);
      }

      var kept = [];
      var outside = 0;
      for (var j = 0; j < list.length; j++) {
        var item = list[j];
        if (positionOk) {
          item.distanceNm = haversineNm(position, item);
          if (item.distanceNm !== null && item.distanceNm <= range) kept.push(item);
          else outside++;
        } else {
          kept.push(item);
        }
      }
      if (positionOk) {
        kept.sort(function (a, b) {
          var da = isNum(a.distanceNm) ? a.distanceNm : Infinity;
          var db = isNum(b.distanceNm) ? b.distanceNm : Infinity;
          return da - db;
        });
      }
      var capped = false;
      if (kept.length > MAX_AIRCRAFT) {
        kept = kept.slice(0, MAX_AIRCRAFT);
        capped = true;
      }

      var reasons = (seed || []).slice();
      if (payload.degraded === true) reasons.push(payload.reason || 'fonte marcou o contrato como degradado');
      if (payload.stale === true) reasons.push(payload.reason || 'fonte marcou os valores como stale');
      if (source === 'none') reasons.push('nenhuma fonte respondeu (source=none)');
      if (legacy) reasons.push('payload legado sem contrato traffic.state.v1');
      if (isNum(payload.count) && payload.count !== list.length) {
        reasons.push('count declarado ' + payload.count + ' difere da lista (' + list.length + ')');
      }
      if (!positionOk) {
        reasons.push('posição própria ' + (position.status === 'degraded' ? 'atrasada' : 'ausente') + ' — filtro por raio e distâncias indisponíveis');
      }
      if (invalid > 0) {
        reasons.push(invalid + ' aeronave' + (invalid === 1 ? '' : 's') + ' sem lat/lon descartada' + (invalid === 1 ? '' : 's'));
      }
      if (capped) reasons.push('lista truncada em ' + MAX_AIRCRAFT + ' aeronaves');

      var reason = reasons.length ? reasons.join(' · ') : null;
      var status = reasons.length ? 'degraded' : 'ok';
      var observedMs = parseTime(payload.observed_at);
      var observedAge = observedMs !== null ? now - observedMs : null;
      var metaParts = ['fonte: ' + source, provenance, countText(kept.length) + ' no raio de ' + fmtNum(range, 0) + ' NM'];
      if (observedMs !== null) metaParts.push('obs ' + clockText(observedMs) + ' (' + ageText(observedAge) + ')');
      if (legacy) metaParts.push('contrato legado');
      if (outside > 0) metaParts.push(outside + ' fora do raio');

      var data = {
        provenance: provenance,
        source: source,
        aircraft: kept,
        count: kept.length,
        contractCount: list.length,
        invalid: invalid,
        outside: outside,
        rangeNm: range,
        positionOk: positionOk,
        degraded: payload.degraded === true,
        stale: payload.stale === true,
        legacy: !!legacy,
        observedMs: observedMs,
        observedAgeMs: observedAge,
        reason: reason
      };
      var fields = fieldsFor(payload, data);
      data.fields = fields;

      return {
        status: status,
        reason: reason,
        meta: metaParts.join(' · '),
        provenance: provenance,
        fields: fields,
        data: data
      };
    }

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
          reason: (presence && presence.reason) || 'traffic.state.v1 ausente no relay',
          meta: 'fonte: traffic.state.v1 · sem feed',
          provenance: 'OFFLINE',
          fields: null,
          data: null
        };
      }

      if (!payload) {
        return {
          status: 'degraded',
          reason: 'aguardando traffic.state.v1 no relay',
          meta: 'fonte: traffic.state.v1 · aguardando',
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
            reason: 'contrato traffic.state.v1 inválido: ' + checked.errors.slice(0, 2).join('; '),
            meta: 'fonte: traffic.state.v1 · quadro inválido',
            provenance: 'OFFLINE',
            fields: null,
            data: null
          };
        }
        return buildView(legacy, ctx, now, [], true);
      }

      var seed = presenceStatus === 'degraded' && presence.reason ? [presence.reason] : [];
      return buildView(payload, ctx, now, seed, false);
    }

    function rawFor(ac, legacyRaw) {
      if (ac.icao24) {
        for (var i = 0; i < legacyRaw.length; i++) {
          var candidate = normalizeAircraft(legacyRaw[i]);
          if (candidate && candidate.icao24 === ac.icao24) return candidate;
        }
      }
      for (var j = 0; j < legacyRaw.length; j++) {
        var other = normalizeAircraft(legacyRaw[j]);
        if (other && other.lat === ac.lat && other.lon === ac.lon && displayCallsign(other) === displayCallsign(ac)) return other;
      }
      return null;
    }

    function analyze(payload, view, options2) {
      var checked = validate(payload);
      var legacy = !checked.ok && legacyPayload(payload);
      if (!checked.ok && !legacy) {
        return { ok: false, total: 0, matched: 0, ratio: 0, reason: 'payload inválido', mismatches: [] };
      }
      var data = view && view.data;
      if (!data) {
        return { ok: false, total: 0, matched: 0, ratio: 0, reason: 'sem dado renderizado', mismatches: [] };
      }
      var opts2 = options2 || {};
      var position = opts2.position || null;
      var source = textOr(payload.source, 'none');
      var range = num(payload.range_nm) !== null ? num(payload.range_nm) : (num(payload.radius_nm) !== null ? num(payload.radius_nm) : DEFAULT_RANGE_NM);
      var raw = Array.isArray(payload.aircraft) ? payload.aircraft : [];
      var expectedCount = 0;
      for (var r = 0; r < raw.length; r++) {
        var candidate = normalizeAircraft(raw[r]);
        if (!candidate) continue;
        if (isNum(position && position.lat) && isNum(position && position.lon)) {
          var dist = haversineNm(position, candidate);
          if (dist !== null && dist <= range) expectedCount++;
        } else {
          expectedCount++;
        }
      }
      expectedCount = Math.min(expectedCount, MAX_AIRCRAFT);
      var checks = [
        { key: 'source', expected: source, actual: data.source },
        { key: 'range', expected: fmtNum(range, 0) + ' NM', actual: fmtNum(data.rangeNm, 0) + ' NM' },
        { key: 'count', expected: countText(expectedCount), actual: countText(data.count) }
      ];
      var mismatches = [];
      var matched = 0;

      for (var i = 0; i < checks.length; i++) {
        if (checks[i].expected === checks[i].actual) matched++;
        else mismatches.push({ key: checks[i].key, expected: checks[i].expected, actual: checks[i].actual });
      }

      for (var j = 0; j < data.aircraft.length; j++) {
        var ac = data.aircraft[j];
        var reference = rawFor(ac, raw);
        var id = ac.icao24 || ('idx' + j);
        if (!reference) {
          mismatches.push({ key: 'ac.' + id, expected: 'raw ausente', actual: displayCallsign(ac) });
          continue;
        }
        var expectedDistance = isNum(position && position.lat) && isNum(position && position.lon)
          ? distanceText(haversineNm(position, ac))
          : distanceText(ac.distanceNm);
        var pairs = [
          { key: 'ac.' + id + '.callsign', expected: displayCallsign(reference), actual: displayCallsign(ac) },
          { key: 'ac.' + id + '.alt', expected: altText(reference.altFt), actual: altText(ac.altFt) },
          { key: 'ac.' + id + '.gs', expected: gsText(reference.gsKt), actual: gsText(ac.gsKt) },
          { key: 'ac.' + id + '.hdg', expected: hdgText(reference.hdg), actual: hdgText(ac.hdg) },
          { key: 'ac.' + id + '.ground', expected: groundText(reference.onGround), actual: groundText(ac.onGround) },
          { key: 'ac.' + id + '.distance', expected: expectedDistance, actual: distanceText(ac.distanceNm) }
        ];
        for (var k = 0; k < pairs.length; k++) {
          if (pairs[k].expected === pairs[k].actual) matched++;
          else mismatches.push(pairs[k]);
        }
      }

      // fidelidade dos campos renderizados (detecta adulteração de texto no view)
      if (Array.isArray(view.fields)) {
        var expectedFields = fieldsFor(payload, data);
        var byKey = {};
        for (var ei = 0; ei < expectedFields.length; ei++) byKey[expectedFields[ei].key] = expectedFields[ei].text;
        for (var vi = 0; vi < view.fields.length; vi++) {
          var vf = view.fields[vi];
          if (!vf || typeof vf.key !== 'string') continue;
          if (!Object.prototype.hasOwnProperty.call(byKey, vf.key)) continue;
          if (String(vf.text) !== String(byKey[vf.key])) {
            mismatches.push({ key: 'field.' + vf.key, expected: String(byKey[vf.key]), actual: String(vf.text) });
          }
        }
      }

      var total = 3 + data.aircraft.length * 6;
      var ratio = total > 0 ? matched / total : 0;
      if (mismatches.length > 0 && ratio >= 0.95) ratio = matched / (total + mismatches.length);
      return { ok: mismatches.length === 0 && ratio >= 0.95, total: total, matched: matched, ratio: ratio, mismatches: mismatches };
    }

    return {
      contract: 'traffic-engine/v1',
      topic: TOPIC,
      constants: { FEED_STALE_MS: FEED_STALE_MS, MAX_AIRCRAFT: MAX_AIRCRAFT, DEFAULT_RANGE_NM: DEFAULT_RANGE_NM },
      validate: validate,
      computeView: computeView,
      analyze: analyze,
      normalizeAircraft: normalizeAircraft
    };
  }

  return {
    contract: 'traffic-engine/v1',
    topic: TOPIC,
    constants: { FEED_STALE_MS: FEED_STALE_MS, MAX_AIRCRAFT: MAX_AIRCRAFT, DEFAULT_RANGE_NM: DEFAULT_RANGE_NM },
    create: create
  };
});
