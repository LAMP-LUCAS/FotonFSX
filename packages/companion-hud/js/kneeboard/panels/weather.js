/*
 * panels/weather.js — M3.3: painel de clima com METAR do aeroporto mais próximo.
 *
 * Fonte: contrato `weather.state.v1` publicado pela Lane A.
 * L-W5 (ratificada): o aeroporto base é o mais próximo por lat/lon, derivado
 * no CLIENTE a partir de `sim.state` — sem cálculo no service.
 *
 * O parser é tolerante a variações de nome de campo do contrato, mas nunca
 * inventa METAR: sem texto bruto, sem estação ou com observação velha o
 * painel degrada e nomeia a razão. Dado stale nunca aparece como fresco.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/weather] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;

  var METAR_FRESH_MS = 90 * 60 * 1000; // METAR horário: > 90 min é stale
  var FEED_STALE_MS = 180 * 1000;

  var refs = {};

  function nestedMetar(raw) {
    if (raw && typeof raw.metar === 'object' && raw.metar !== null) return raw.metar;
    return null;
  }

  function firstString() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (U.isArr(v)) {
        for (var j = 0; j < v.length; j++) {
          if (typeof v[j] === 'string' && v[j].trim()) return v[j].trim();
        }
      }
    }
    return null;
  }

  function normalizeStation(raw, outer) {
    if (!raw || typeof raw !== 'object') return null;
    var metar = nestedMetar(raw);
    var icao = firstString(
      U.pick(raw, ['icao', 'icao_id', 'station_id', 'station', 'code', 'id']),
      metar ? U.pick(metar, ['icao', 'station_id', 'station']) : null
    );
    var rawText = firstString(
      U.pick(raw, ['raw', 'raw_text', 'raw_metar', 'metar_raw', 'text']),
      typeof raw.metar === 'string' ? raw.metar : null,
      metar ? U.pick(metar, ['raw', 'raw_text', 'text']) : null
    );
    var lat = U.coerceNum(U.pick(raw, ['lat', 'latitude']));
    var lon = U.coerceNum(U.pick(raw, ['lon', 'lng', 'longitude']));
    if ((lat === null || lon === null) && raw.position && typeof raw.position === 'object') {
      lat = U.coerceNum(raw.position.lat);
      lon = U.coerceNum(raw.position.lon);
    }
    var observedAt = U.pick(raw, ['observed_at', 'observation_time', 'obs_time', 'issued_at', 'timestamp', 'time', 'ts_utc']);
    if (observedAt === undefined && metar) {
      observedAt = U.pick(metar, ['observed_at', 'observation_time', 'obs_time', 'timestamp', 'time']);
    }
    var source = firstString(U.pick(raw, ['source', 'provider', 'service']), outer ? U.pick(outer, ['source', 'provider', 'service']) : null);

    var wind = firstString(U.pick(raw, ['wind', 'wind_str', 'wind_string']), metar ? U.pick(metar, ['wind', 'wind_str']) : null);
    if (!wind) {
      var windDir = U.coerceNum(U.pick(raw, ['wind_dir_deg', 'wind_dir', 'wind_degrees']));
      var windKt = U.coerceNum(U.pick(raw, ['wind_kt', 'wind_speed_kt', 'wind_kts']));
      var windBits = [];
      if (windKt !== null) windBits.push(U.fmtNum(windKt, 0) + ' kt');
      if (windDir !== null) windBits.push('de ' + U.fmtNum(windDir, 0) + '°');
      if (windBits.length) wind = windBits.join(' ');
    }

    // O contrato ratificado (L-W5) usa `source: open-meteo` como fallback e
    // não publica flags primária/fallback. Derivamos o rótulo da origem.
    var isFallback = raw.fallback === true || raw.primary === false || raw.is_fallback === true || raw.kind === 'fallback' ||
      (source !== null && /open-?meteo/i.test(source));

    return {
      icao: icao || null,
      name: firstString(U.pick(raw, ['name', 'airport', 'airport_name', 'station_name']), metar ? U.pick(metar, ['name', 'airport']) : null),
      lat: lat,
      lon: lon,
      raw: rawText,
      observedAt: observedAt === undefined ? null : observedAt,
      flightCategory: firstString(U.pick(raw, ['flight_category', 'category', 'flt_cat']), metar ? U.pick(metar, ['flight_category']) : null),
      temp: U.pick(raw, ['temp_c', 'temperature_c', 'temp', 'temperature']) !== undefined
        ? U.pick(raw, ['temp_c', 'temperature_c', 'temp', 'temperature'])
        : (metar ? U.pick(metar, ['temp_c', 'temperature_c', 'temp']) : undefined),
      dewpoint: U.pick(raw, ['dewpoint_c', 'dew_point_c', 'dewpoint', 'dew_point']) !== undefined
        ? U.pick(raw, ['dewpoint_c', 'dew_point_c', 'dewpoint', 'dew_point'])
        : (metar ? U.pick(metar, ['dewpoint_c', 'dew_point_c', 'dewpoint']) : undefined),
      wind: wind,
      qnh: U.pick(raw, ['altim_hpa', 'qnh', 'qnh_hpa', 'pressure_hpa', 'altimeter']) !== undefined
        ? U.pick(raw, ['altim_hpa', 'qnh', 'qnh_hpa', 'pressure_hpa', 'altimeter'])
        : (metar ? U.pick(metar, ['altim_hpa', 'qnh', 'qnh_hpa', 'pressure_hpa']) : undefined),
      distanceNm: U.coerceNum(U.pick(raw, ['distance_nm', 'dist_nm', 'distance'])),
      source: source || null,
      fallback: isFallback,
      flag: U.flagsDegraded(raw)
    };
  }

  function candidatesFrom(payload) {
    var list = [];
    var arrays = [payload.stations, payload.metars, payload.observations, payload.airports];
    for (var i = 0; i < arrays.length; i++) {
      if (U.isArr(arrays[i])) {
        for (var j = 0; j < arrays[i].length; j++) {
          var c = normalizeStation(arrays[i][j], payload);
          if (c) list.push(c);
        }
      }
    }
    if (!list.length) {
      var single = normalizeStation(payload, payload);
      if (single && (single.icao || single.raw)) list.push(single);
    }
    return list;
  }

  function chooseNearest(list, position) {
    if (!list.length) return { station: null, distanceNm: null, ranked: false, anyStationCoords: false };

    var hasPosition = position && position.available;
    var scored = [];
    var anyCoords = false;
    var anyStationCoords = false;
    for (var i = 0; i < list.length; i++) {
      var station = list[i];
      var dist = null;
      if (station.lat !== null && station.lon !== null) anyStationCoords = true;
      if (hasPosition && station.lat !== null && station.lon !== null) {
        dist = U.haversineNm({ lat: position.lat, lon: position.lon }, { lat: station.lat, lon: station.lon });
        anyCoords = true;
      } else if (station.distanceNm !== null && station.distanceNm !== undefined) {
        dist = station.distanceNm;
      }
      scored.push({ station: station, distanceNm: dist });
    }

    if (!anyCoords && !scored.some(function (s) { return s.distanceNm !== null; })) {
      return { station: list[0], distanceNm: null, ranked: false, anyStationCoords: anyStationCoords };
    }

    scored.sort(function (a, b) {
      var da = a.distanceNm === null || a.distanceNm === undefined ? Infinity : a.distanceNm;
      var db = b.distanceNm === null || b.distanceNm === undefined ? Infinity : b.distanceNm;
      return da - db;
    });
    return { station: scored[0].station, distanceNm: scored[0].distanceNm, ranked: true, anyStationCoords: anyStationCoords };
  }

  function computeView(ctx) {
    var presence = ctx.feed.presence('weather.state', {
      label: 'weather.state.v1',
      graceMs: 8000,
      maxAgeMs: FEED_STALE_MS
    });

    var view = {
      status: presence.status,
      reason: presence.reason,
      meta: '',
      data: null
    };

    if (presence.status === 'absent') {
      view.meta = 'fonte: weather.state.v1 · sem dado';
      return view;
    }

    var payload = presence.entry ? presence.entry.payload : null;
    if (!payload) return view;

    var list = candidatesFrom(payload);
    if (!list.length) {
      view.status = 'degraded';
      view.reason = 'weather.state.v1 sem estação/METAR reconhecível';
      return view;
    }

    var chosen = chooseNearest(list, ctx.position);
    var station = chosen.station;
    var now = ctx.now;
    var observedMs = station.observedAt !== null ? U.parseTime(station.observedAt) : null;
    var observedAge = observedMs !== null ? now - observedMs : null;
    var contractFlag = U.flagsDegraded(payload) || station.flag;

    var reasons = [];
    if (!station.icao) reasons.push('METAR sem identificação de estação');
    if (!station.raw) reasons.push('METAR sem texto bruto');
    if (station.observedAt === null || station.observedAt === undefined) {
      reasons.push('METAR sem timestamp de observação');
    } else if (observedMs === null) {
      reasons.push('timestamp de observação inválido');
    } else if (observedAge > METAR_FRESH_MS) {
      reasons.push('METAR de ' + U.fmtClock(observedMs) + ' (' + U.fmtAge(observedAge) + ') — stale');
    } else if (observedAge < -10 * 60 * 1000) {
      reasons.push('timestamp de observação no futuro');
    }
    if (contractFlag) reasons.push(contractFlag);

    if (!chosen.ranked && chosen.anyStationCoords && ctx.position.status !== 'ok') {
      reasons.push('posição própria ' + (ctx.position.available ? 'atrasada' : 'ausente') + ' — aeroporto mais próximo não derivado');
    }
    if (!chosen.ranked && !chosen.anyStationCoords && list.length > 1) {
      reasons.push('estações sem lat/lon — exibindo a primeira do contrato');
    }

    if (presence.status === 'degraded' && presence.reason) reasons.push(presence.reason);

    if (reasons.length) {
      view.status = 'degraded';
      view.reason = reasons.join(' · ');
    } else {
      view.status = 'ok';
      view.reason = null;
    }

    var sourceKind = station.fallback ? 'FALLBACK' : 'PRIMÁRIA';
    var metaParts = [];
    metaParts.push('fonte: ' + (station.source || (presence.entry && presence.entry.source) || 'weather.state.v1'));
    metaParts.push(sourceKind.toLowerCase());
    if (observedMs !== null) metaParts.push('obs ' + U.fmtClock(observedMs) + ' (' + U.fmtAge(observedAge) + ')');
    view.meta = metaParts.join(' · ');

    view.data = {
      icao: station.icao,
      name: station.name,
      raw: station.raw,
      distanceNm: chosen.distanceNm,
      observedMs: observedMs,
      observedAge: observedAge,
      temp: station.temp,
      dewpoint: station.dewpoint,
      wind: station.wind,
      qnh: station.qnh,
      flightCategory: station.flightCategory,
      sourceKind: sourceKind,
      source: station.source || (presence.entry && presence.entry.source) || null,
      stationCount: list.length,
      ranked: chosen.ranked
    };
    return view;
  }

  function render(view, ctx) {
    var d = view.data;

    if (view.status === 'absent') {
      U.setText(refs.station, 'SEM FONTE');
      U.setText(refs.distance, '');
      U.setText(refs.raw, 'Nenhum METAR exibido — weather.state.v1 ausente.');
      U.setText(refs.detail, '');
      U.setText(refs.source, '');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-absent';
      U.setText(refs.warn, 'SEM FONTE — ' + (view.reason || 'weather.state.v1 ausente no relay') + '. Nenhum dado antigo é mostrado como fresco.');
      refs.root.classList.add('is-empty');
      return;
    }

    if (!d) {
      U.setText(refs.station, 'aguardando…');
      U.setText(refs.distance, '');
      U.setText(refs.raw, '—');
      U.setText(refs.detail, '');
      U.setText(refs.source, '');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, view.reason || 'aguardando weather.state.v1 no relay');
      refs.root.classList.add('is-empty');
      return;
    }

    refs.root.classList.remove('is-empty');
    U.setText(refs.station, d.icao || '???');
    U.setText(refs.distance, d.distanceNm !== null && d.distanceNm !== undefined
      ? U.fmtNum(d.distanceNm, 1) + ' NM'
      : '');
    U.setText(refs.raw, d.raw || 'METAR sem texto bruto');
    U.setText(refs.source, d.sourceKind + (d.source ? ' · ' + d.source : ''));

    var detail = [];
    if (d.flightCategory) detail.push(d.flightCategory);
    if (d.temp !== undefined && d.temp !== null) detail.push('T ' + U.fmtNum(U.coerceNum(d.temp), 0) + '°C');
    if (d.dewpoint !== undefined && d.dewpoint !== null) detail.push('DP ' + U.fmtNum(U.coerceNum(d.dewpoint), 0) + '°C');
    if (d.wind) detail.push('vento ' + d.wind);
    if (d.qnh !== undefined && d.qnh !== null) detail.push('QNH ' + U.fmtNum(U.coerceNum(d.qnh), 0));
    if (d.observedMs !== null) detail.push('obs ' + U.fmtClock(d.observedMs) + ' (' + U.fmtAge(d.observedAge) + ')');
    if (d.name) detail.push(d.name);
    U.setText(refs.detail, detail.join(' · '));

    if (view.status === 'degraded') {
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, 'DEGRADADO — ' + (view.reason || 'fonte degradada'));
    } else {
      refs.warn.style.display = 'none';
      U.setText(refs.warn, '');
    }
  }

  KB.registerPanel({
    id: 'weather',
    title: 'Clima (METAR nearest)',
    order: 20,
    mount: function (body) {
      var root = U.el('div', 'kb-wx');
      refs.root = root;

      var top = U.el('div', 'kb-wx-top');
      refs.station = U.el('span', 'kb-wx-station', '--');
      var right = U.el('div', 'kb-wx-right');
      refs.distance = U.el('span', 'kb-wx-distance', '');
      refs.source = U.el('span', 'kb-wx-source', '');
      right.appendChild(refs.distance);
      right.appendChild(refs.source);
      top.appendChild(refs.station);
      top.appendChild(right);

      refs.raw = U.el('pre', 'kb-wx-raw', '—');
      refs.detail = U.el('div', 'kb-wx-detail', '');
      refs.warn = U.el('div', 'kb-inline-warn');
      refs.warn.style.display = 'none';

      root.appendChild(top);
      root.appendChild(refs.raw);
      root.appendChild(refs.detail);
      root.appendChild(refs.warn);
      body.appendChild(root);
    },
    computeView: computeView,
    render: render
  });
})();
