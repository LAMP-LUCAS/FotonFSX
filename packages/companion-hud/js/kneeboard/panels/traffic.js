/*
 * panels/traffic.js — M3.4: overlay de tráfego ao redor da posição própria.
 *
 * Fonte: contrato `traffic.state.v1` publicado pela Lane A; posição própria
 * vem de `window.HUD_WS.onState` (sem editar ws-client.js).
 *
 * Regra dura: ZERO aeronaves com feed ok é diferente de SEM FEED. O painel
 * escreve a diferença na tela e nunca apresenta a última lista como fresca
 * depois que o feed para.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/traffic] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var ZOOM = 13; // mesmo zoom fixo de js/map.js
  var FEED_STALE_MS = 30 * 1000;
  var DEFAULT_RADIUS_NM = 60;

  var M_TO_FT = 3.28084;
  var MS_TO_KTS = 1.94384;

  var refs = {};
  var overlay = null;
  var lastMarkers = 0;

  function overlaySvg() {
    if (overlay && overlay.parentNode) return overlay;
    var mapEl = document.getElementById('map');
    if (!mapEl) return null;
    overlay = U.ns('svg', { class: 'kb-traffic-overlay', 'aria-hidden': 'true' });
    overlay.setAttribute('preserveAspectRatio', 'none');
    mapEl.appendChild(overlay);
    return overlay;
  }

  function asNumber(value) {
    var n = U.coerceNum(value);
    return n === null ? null : n;
  }

  function normalizeAircraft(item, payload) {
    if (!item) return null;

    // OpenSky state vector posicional: [icao24, callsign, ..., lon, lat, baro_alt, ...]
    if (U.isArr(item)) {
      var callsignArr = typeof item[1] === 'string' ? item[1].trim() : null;
      return {
        callsign: callsignArr || (typeof item[0] === 'string' ? item[0] : '?'),
        hex: typeof item[0] === 'string' ? item[0] : null,
        lat: asNumber(item[6]),
        lon: asNumber(item[5]),
        altFt: asNumber(item[7]) !== null ? asNumber(item[7]) * M_TO_FT : null,
        hdg: asNumber(item[10]),
        gsKts: asNumber(item[9]) !== null ? asNumber(item[9]) * MS_TO_KTS : null,
        distanceNm: null,
        flag: null
      };
    }

    if (typeof item !== 'object') return null;
    var lat = asNumber(U.pick(item, ['lat', 'latitude']));
    var lon = asNumber(U.pick(item, ['lon', 'lng', 'longitude']));
    var altFt = asNumber(U.pick(item, ['alt_ft', 'alt', 'altitude', 'altitude_ft']));
    if (altFt === null) {
      var baro = asNumber(U.pick(item, ['baro_altitude', 'geo_altitude']));
      if (baro !== null) altFt = baro * M_TO_FT;
    }
    var gsKts = asNumber(U.pick(item, ['gs_kts', 'gs', 'ground_speed_kt', 'ground_speed', 'groundspeed']));
    if (gsKts === null) {
      var vel = asNumber(U.pick(item, ['velocity', 'speed']));
      if (vel !== null) gsKts = vel * MS_TO_KTS;
    }
    return {
      callsign: (U.pick(item, ['callsign', 'call', 'ident', 'flight', 'name']) || '').toString().trim() || '?',
      hex: U.pick(item, ['hex', 'icao24', 'icao', 'id']) || null,
      lat: lat,
      lon: lon,
      altFt: altFt,
      hdg: asNumber(U.pick(item, ['hdg', 'hdg_deg', 'heading_deg', 'heading', 'track', 'true_track'])),
      gsKts: gsKts,
      distanceNm: asNumber(U.pick(item, ['distance_nm', 'dist_nm'])),
      flag: U.flagsDegraded(item)
    };
  }

  function candidatesFrom(payload) {
    var arrays = [payload.aircraft, payload.aircrafts, payload.traffic, payload.planes, payload.states];
    var list = [];
    for (var i = 0; i < arrays.length; i++) {
      if (U.isArr(arrays[i])) {
        for (var j = 0; j < arrays[i].length; j++) {
          var a = normalizeAircraft(arrays[i][j], payload);
          if (a) list.push(a);
        }
        return { list: list, present: true };
      }
    }
    if (payload.lat !== undefined || payload.latitude !== undefined) {
      var single = normalizeAircraft(payload, payload);
      if (single) return { list: [single], present: true };
    }
    return { list: [], present: false };
  }

  function computeView(ctx) {
    var presence = ctx.feed.presence('traffic.state', {
      label: 'traffic.state.v1',
      graceMs: 8000,
      maxAgeMs: FEED_STALE_MS
    });

    var view = { status: presence.status, reason: presence.reason, meta: '', data: null };

    if (presence.status === 'absent') {
      view.meta = 'fonte: traffic.state.v1 · sem feed';
      return view;
    }

    var payload = presence.entry ? presence.entry.payload : null;
    if (!payload) return view;

    var parsed = candidatesFrom(payload);
    if (!parsed.present) {
      view.status = 'degraded';
      view.reason = 'traffic.state.v1 sem lista de aeronaves reconhecível';
      return view;
    }

    var radius = asNumber(U.pick(payload, ['radius_nm', 'max_distance_nm', 'range_nm'])) || DEFAULT_RADIUS_NM;
    var contractFlag = U.flagsDegraded(payload);
    var invalid = 0;
    var withPosition = [];
    var all = parsed.list;

    for (var i = 0; i < all.length; i++) {
      var aircraft = all[i];
      if (aircraft.flag) contractFlag = contractFlag || aircraft.flag;
      if (aircraft.lat === null || aircraft.lon === null) {
        invalid++;
        continue;
      }
      if (ctx.position.available) {
        var dist = U.haversineNm(
          { lat: ctx.position.lat, lon: ctx.position.lon },
          { lat: aircraft.lat, lon: aircraft.lon }
        );
        aircraft.distanceNm = dist;
        if (dist !== null && dist <= radius) withPosition.push(aircraft);
      } else {
        withPosition.push(aircraft);
      }
    }

    // Ordena por distância quando existe fix.
    if (ctx.position.available) {
      withPosition.sort(function (a, b) {
        var da = a.distanceNm === null ? Infinity : a.distanceNm;
        var db = b.distanceNm === null ? Infinity : b.distanceNm;
        return da - db;
      });
    }

    var reasons = [];
    if (contractFlag) reasons.push(contractFlag);
    if (!ctx.position.available) {
      reasons.push('posição própria ' + (ctx.position.status === 'degraded' ? 'atrasada' : 'ausente') + ' — filtro por raio e distâncias indisponíveis');
    }
    if (invalid > 0) reasons.push(invalid + ' aeronave' + (invalid === 1 ? '' : 's') + ' sem lat/lon descartada' + (invalid === 1 ? '' : 's'));
    if (presence.status === 'degraded' && presence.reason) reasons.push(presence.reason);

    if (presence.status === 'degraded' || reasons.length) {
      view.status = 'degraded';
      view.reason = reasons.join(' · ') || presence.reason;
    } else {
      view.status = 'ok';
      view.reason = null;
    }

    // Contagem 0 só é "ok" com feed fresco e lista válida — e o texto diz isso.
    view.data = {
      aircraft: withPosition,
      count: withPosition.length,
      radiusNm: radius,
      contractCount: all.length,
      invalid: invalid,
      stale: presence.status === 'degraded' || !!contractFlag,
      positionOk: ctx.position.available,
      source: (presence.entry && presence.entry.source) || null
    };

    var payloadSource = (payload && (payload.source || payload.provider)) || (presence.entry && presence.entry.source) || 'traffic.state.v1';
    var meta = ['fonte: ' + payloadSource];
    meta.push(withPosition.length + ' no raio de ' + U.fmtNum(radius, 0) + ' NM');
    var staleView = presence.status === 'degraded' || !!contractFlag;
    if (staleView) {
      // Nunca escrever "atualizado agora" quando o contrato está stale: a
      // idade relevante é a da OBSERVAÇÃO publicada, não a do recebimento.
      var observedMs = U.parseTime(U.pick(payload, ['observed_at', 'timestamp', 'time', 'ts_utc']));
      if (observedMs !== null) {
        meta.push('obs ' + U.fmtClock(observedMs) + ' (' + U.fmtAge(ctx.now - observedMs) + ')');
      } else if (presence.ageMs !== null) {
        meta.push('sem atualização ' + U.fmtAge(presence.ageMs));
      }
    } else if (presence.ageMs !== null) {
      meta.push('atualizado ' + U.fmtAge(presence.ageMs));
    }
    view.meta = meta.join(' · ');
    return view;
  }

  function worldPixel(lat, lon, z) {
    // Mesma projeção local da camada de basemap (ver basemap.js): o vendor
    // da Onda 0 não converte metros -> pixels corretamente.
    var size = 256 * Math.pow(2, z);
    var sin = Math.sin(lat * Math.PI / 180);
    return {
      x: (lon + 180) / 360 * size,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size
    };
  }

  function renderMarkers(view, ctx) {
    var svg = overlaySvg();
    if (!svg) return;
    var mapEl = document.getElementById('map');
    if (!mapEl) return;
    U.clear(svg);
    lastMarkers = 0;

    if (window.HUD_MAP && window.HUD_MAP.setTraffic) {
      window.HUD_MAP.setTraffic(view.data && view.data.aircraft ? view.data.aircraft : []);
    }

    if (view.status === 'absent' || !view.data || !ctx.position.available) return;
    var list = view.data.aircraft;
    if (!list || !list.length) return;

    var w = mapEl.clientWidth;
    var h = mapEl.clientHeight;
    var centerPixel = worldPixel(ctx.position.lat, ctx.position.lon, ZOOM);

    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (a.lat === null || a.lon === null) continue;
      var pixel = worldPixel(a.lat, a.lon, ZOOM);
      var x = pixel.x - centerPixel.x + w / 2;
      var y = pixel.y - centerPixel.y + h / 2;
      if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue;

      var g = U.ns('g', {
        class: 'kb-traffic-mark' + (view.data.stale ? ' is-stale' : ''),
        transform: 'translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ')'
      });
      var rot = typeof a.hdg === 'number' && isFinite(a.hdg) ? a.hdg : 0;
      var tri = U.ns('polygon', {
        points: '0,-7 4,6 0,3 -4,6',
        transform: 'rotate(' + rot.toFixed(0) + ')'
      });
      g.appendChild(tri);

      var label = U.ns('text', { class: 'kb-tm-label', x: '7', y: '-2' });
      label.textContent = a.callsign;
      g.appendChild(label);

      if (a.altFt !== null) {
        var alt = U.ns('text', { class: 'kb-tm-alt', x: '7', y: '9' });
        alt.textContent = U.fmtInt(a.altFt) + ' ft';
        g.appendChild(alt);
      }

      svg.appendChild(g);
      lastMarkers++;
    }
  }

  function render(view, ctx) {
    var d = view.data;

    if (view.status === 'absent') {
      U.setText(refs.count, 'SEM FEED');
      U.setText(refs.mode, 'ausência de feed — não é zero tráfego');
      U.setText(refs.list, 'Contagem indisponível. Nenhuma aeronave é desenhada.');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-absent';
      U.setText(refs.warn, 'SEM FEED — ' + (view.reason || 'traffic.state.v1 ausente') + '. Zero aeronaves só é exibido com feed ok.');
      refs.root.classList.add('is-empty');
      renderMarkers(view, ctx);
      return;
    }

    if (!d) {
      U.setText(refs.count, 'aguardando…');
      U.setText(refs.mode, 'contrato traffic.state.v1');
      U.setText(refs.list, '—');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, view.reason || 'aguardando traffic.state.v1 no relay');
      refs.root.classList.add('is-empty');
      renderMarkers(view, ctx);
      return;
    }

    refs.root.classList.remove('is-empty');
    U.setText(refs.count, d.count + (d.count === 1 ? ' aeronave' : ' aeronaves'));
    if (d.count === 0) {
      U.setText(refs.mode, 'feed ok · zero no raio de ' + U.fmtNum(d.radiusNm, 0) + ' NM (zero é um dado válido)');
    } else {
      U.setText(refs.mode, 'no raio de ' + U.fmtNum(d.radiusNm, 0) + ' NM' + (d.stale ? ' · feed parado' : ' · feed ok'));
    }

    U.clear(refs.list);
    var show = d.aircraft.slice(0, 5);
    for (var i = 0; i < show.length; i++) {
      var a = show[i];
      var row = U.el('div', 'kb-tr-row');
      var cs = U.el('span', 'kb-tr-callsign', a.callsign);
      var info = [];
      if (a.distanceNm !== null && a.distanceNm !== undefined) info.push(U.fmtNum(a.distanceNm, 1) + ' NM');
      if (a.altFt !== null) info.push(U.fmtInt(a.altFt) + ' ft');
      if (a.hdg !== null) info.push('HDG ' + U.fmtInt(a.hdg) + '°');
      var meta = U.el('span', 'kb-tr-meta', info.join(' · '));
      row.appendChild(cs);
      row.appendChild(meta);
      refs.list.appendChild(row);
    }
    if (d.count > show.length) {
      refs.list.appendChild(U.el('div', 'kb-tr-more', '+ ' + (d.count - show.length) + ' aeronaves'));
    }
    if (!show.length) {
      refs.list.appendChild(U.el('div', 'kb-tr-more', 'Nenhuma aeronave no raio — feed ok, contagem zero.'));
    }

    if (view.status === 'degraded') {
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, 'DEGRADADO — ' + (view.reason || 'feed degradado') + '. Marcadores esmaecidos quando o feed está parado.');
    } else {
      refs.warn.style.display = 'none';
      U.setText(refs.warn, '');
    }

    renderMarkers(view, ctx);
  }

  KB.registerPanel({
    id: 'traffic',
    title: 'Tráfego',
    order: 30,
    mount: function (body) {
      var root = U.el('div', 'kb-tr');
      refs.root = root;

      var top = U.el('div', 'kb-tr-top');
      refs.count = U.el('span', 'kb-tr-count', '--');
      refs.mode = U.el('span', 'kb-tr-mode', 'aguardando contrato');
      top.appendChild(refs.count);
      top.appendChild(refs.mode);

      refs.list = U.el('div', 'kb-tr-list', '');
      refs.warn = U.el('div', 'kb-inline-warn');
      refs.warn.style.display = 'none';

      root.appendChild(top);
      root.appendChild(refs.list);
      root.appendChild(refs.warn);
      body.appendChild(root);

      overlaySvg();
    },
    computeView: computeView,
    render: render
  });

  window.addEventListener('resize', function () {
    if (KB.refresh) KB.refresh();
  });
})();
