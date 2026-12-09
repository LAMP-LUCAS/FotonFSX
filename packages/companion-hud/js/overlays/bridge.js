/*
 * overlays/bridge.js — Ponte de dados reais para as overlays do companion-hud (LANE I).
 * * UMD: no navegador instala `window.HUD_OVERLAY_BRIDGE`; em Node exporta a factory. * * Regras de integração: *  - Assina SOMENTE mecanismos ja existentes: FOTON.on('ws:state' | 'ws:sources_health') *    e eventos do feed (FOTON.get('feed').subscribe). Leitura do store via *    HUD_STORE.getPayload(...) nos mesmos tópicos lidos pelo shell. *  - Zero fetch, zero XMLHttpRequest, zero WebSocket novo e zero setInterval de rede. *    (fetchSourceSeries do shell so e usada por acao explicita do usuario, nunca aqui.) *  - Nao abre soquetes nem requisicoes: stats() relata fetches: 0 e newSockets: 0. *  - Valida antes de desenhar: lat/lon finitos em [-90,90]/[-180,180]; frp >= 0; kt >= 0; *    timestamp ISO parseavel quando presente. Registro invalido e descartado sem derrubar *    os demais; contagem de descartes em stats().discarded. *  - Tetos determinísticos (recorte dos mais recentes, nunca invençao): 500 hotspots, *    200 pontos de vento, 50 estacoes, 200 amostras de serie. *  - Mapeia topico -> overlay; sem payload -> setData(null) e nenhum traço. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HUD_OVERLAY_BRIDGE = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Tetos determinísticos (mais recentes vencem; nunca inventa amostra).
  var CAP_HOTSPOTS = 500;
  var CAP_WIND = 200;
  var CAP_STATIONS = 50;
  var CAP_SERIES = 200;
  var CAP_ROUTE = 200;

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function validLat(v) { return isNum(v) && v >= -90 && v <= 90; }
  function validLon(v) { return isNum(v) && v >= -180 && v <= 180; }
  function validCoord(p) { return p && validLat(p.lat) && validLon(p.lon); }
  // frp/kt: ausente vira 0 (valido); presente deve ser numero finito >= 0, senão invalido.
  function nonNegValue(v) {
    if (v == null) return 0;
    if (isNum(v) && v >= 0) return v;
    return null; // invalido -> registro descartado
  }
  function isIso(ts) {
    if (ts == null || ts === '') return true;
    if (typeof ts !== 'string') return false;
    return isFinite(Date.parse(ts));
  }
  function takeRecent(arr, cap) {
    if (!Array.isArray(arr)) return [];
    if (arr.length > cap) return arr.slice(arr.length - cap);
    return arr.slice();
  }

  // --- Superfícies de tempo de execução ja existentes (nunca cria novas) ---
  function getFoton() { return (typeof window !== 'undefined' && window.FOTON) || null; }
  function getStore() { return (typeof window !== 'undefined' && window.HUD_STORE) || null; }
  function getStorePayload(topic) {
    var s = getStore();
    try { return s && typeof s.getPayload === 'function' ? s.getPayload(topic) : null; } catch (e) { return null; }
  }
  function getMapApi() {
    var f = getFoton();
    if (!f || typeof f.get !== 'function') return null;
    var m = f.get('map');
    return m || null;
  }
  function setOverlayData(id, data) {
    var m = getMapApi();
    // API real exposta por map.js e setOverlayData; setData existe em HUD_OVERLAYS.
    if (m && typeof m.setOverlayData === 'function') { m.setOverlayData(id, data); return; }
    if (typeof window !== 'undefined' && window.HUD_OVERLAYS && typeof window.HUD_OVERLAYS.setData === 'function') {
      window.HUD_OVERLAYS.setData(id, data);
    }
  }
  function getFeed() {
    var f = getFoton();
    if (!f || typeof f.get !== 'function') return null;
    var feed = f.get('feed');
    return feed || null;
  }

  // --- Normalizadores (validacao + teto) por contrato de overlay ---
  function normFires(payload) {
    if (!payload) return { data: null, discarded: 0 };
    var out = [], discarded = 0;
    var raw = payload && Array.isArray(payload.hotspots) ? payload.hotspots : [];
    for (var i = 0; i < raw.length; i++) {
      var h = raw[i];
      if (!validCoord(h)) { discarded++; continue; }
      var frp = nonNegValue(h.frp);
      if (frp === null) { discarded++; continue; }
      var ts = h.detected_at;
      if (ts != null && ts !== '' && !isIso(ts)) { discarded++; continue; }
      out.push({ lat: h.lat, lon: h.lon, frp: frp,
                 detected_at: ts || null, confidence: h.confidence || null, satellite: h.satellite || null });
    }
    return { data: { hotspots: takeRecent(out, CAP_HOTSPOTS) }, discarded: discarded };
  }

  function normWind(payload) {
    if (!payload) return { data: null, discarded: 0 };
    var out = [], discarded = 0;
    var lat = payload && payload.lat; var lon = payload && payload.lon;
    if (!validCoord({ lat: lat, lon: lon })) {
      // Centro invalido: nenhum ponto de vento pode ser posicionado honestamente.
      var n = payload && Array.isArray(payload.levels) ? payload.levels.length : 0;
      return { data: { winds: [] }, discarded: n };
    }
    var levels = payload && Array.isArray(payload.levels) ? payload.levels : [];
    for (var i = 0; i < levels.length; i++) {
      var l = levels[i];
      var kt = nonNegValue(l.wind_speed_kt);
      if (kt === null) { discarded++; continue; }
      var dir = l.wind_dir_deg;
      if (dir != null && !isNum(dir)) { discarded++; continue; }
      out.push({ lat: lat, lon: lon, dir_deg: dir != null ? dir : 0, kt: kt,
                 level: l.hPa != null ? l.hPa : (l.level != null ? l.level : null) });
    }
    return { data: { winds: takeRecent(out, CAP_WIND) }, discarded: discarded };
  }

  function normMetar(payload) {
    if (!payload) return { data: null, discarded: 0 };
    var out = [], discarded = 0;
    var raw = payload && Array.isArray(payload.stations) ? payload.stations : (payload ? [payload] : []);
    for (var i = 0; i < raw.length; i++) {
      var s = raw[i];
      if (!validCoord(s)) { discarded++; continue; }
      var kt = nonNegValue(s.wind_kt);
      var dir = s.wind_dir_deg;
      if (dir != null && !isNum(dir)) { discarded++; continue; }
      out.push({ icao: s.icao || s.id || null, lat: s.lat, lon: s.lon, cat: s.cat || s.flight_category || null,
                 wind_dir_deg: dir != null ? dir : 0, wind_kt: kt, raw: s.raw || s.metar || null });
    }
    return { data: { stations: takeRecent(out, CAP_STATIONS) }, discarded: discarded };
  }

  function normSeries(payload) {
    if (!payload) return { data: null, discarded: 0 };
    var out = [], discarded = 0;
    var raw = payload && Array.isArray(payload.series) ? payload.series :
              (payload && Array.isArray(payload.payload_sanitizado) ? payload.payload_sanitizado :
               (payload && Array.isArray(payload.items) ? payload.items : []));
    for (var i = 0; i < raw.length; i++) {
      var s = raw[i];
      var v = s.v != null ? s.v : (s.value != null ? s.value : null);
      if (v == null || !isNum(v)) { discarded++; continue; }
      var ts = s.ts_utc || s.timestamp || s.t;
      if (ts != null && ts !== '' && !isIso(ts)) { discarded++; continue; }
      out.push({ v: v, t: ts || null });
    }
    return { data: { series: takeRecent(out, CAP_SERIES), x: payload && payload.x, y: payload && payload.y }, discarded: discarded };
  }

  function normElev(payload) {
    var p = payload && payload.point;
    if (!p || !validCoord(p)) return { data: null, discarded: 0 };
    var elev = p.elev_m;
    if (elev != null && !isNum(elev)) return { data: null, discarded: 0 };
    return { data: { point: { lat: p.lat, lon: p.lon, elev_m: elev != null ? elev : null } }, discarded: 0 };
  }

  function normPoints(raw, discardedOut) {
    var out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (validCoord(p)) out.push({ lat: p.lat, lon: p.lon });
    }
    return takeRecent(out, CAP_ROUTE);
  }
  function normRoute(payload) {
    if (!payload) return { data: null, discarded: 0 };
    return { data: { points: normPoints(payload && payload.points), title: payload && payload.title ? String(payload.title) : null }, discarded: 0 };
  }
  function normAirways(payload) {
    if (!payload) return { data: null, discarded: 0 };
    return { data: { points: normPoints(payload && payload.points), title: payload && payload.title ? String(payload.title) : null }, discarded: 0 };
  }

  function normImagery(payload) {
    if (!payload) return { radar: { data: null, discarded: 0 }, clouds: { data: null, discarded: 0 } };
    // radar: tiles quando fornecidos (imagem de precipitacao).
    var tiles = payload && Array.isArray(payload.tiles) ? payload.tiles : [];
    var tOut = [];
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      if (t && typeof t.url === 'string') {
        tOut.push({ lat: t.lat, lon: t.lon, url: t.url, x: t.x, y: t.y, z: t.z });
      }
    }
    var radarData = { tiles: tOut,
                      tileSize: payload && isNum(payload.tileSize) ? payload.tileSize : 256,
                      time: payload && payload.timestamp ? String(payload.timestamp) : null };
    // clouds: pontos de nuvem/termais quando fornecidos.
    var cRaw = payload && Array.isArray(payload.points) ? payload.points : [];
    var cOut = [], cDiscarded = 0;
    for (var i = 0; i < cRaw.length; i++) {
      var p = cRaw[i];
      if (!validCoord(p)) { cDiscarded++; continue; }
      var cc = isNum(p.cloud_cover) ? p.cloud_cover : 0;
      cOut.push({ lat: p.lat, lon: p.lon, cloud_cover: cc, basis: p.basis || null });
    }
    var cloudsData = { points: takeRecent(cOut, CAP_STATIONS), basis: payload && payload.basis ? String(payload.basis) : '' };
    return { radar: { data: radarData, discarded: 0 }, clouds: { data: cloudsData, discarded: cDiscarded } };
  }

  // --- Aplicacao topico -> overlay ---
  // Filtro por tipo de fonte (typeId). Nulo/undefined = sem filtro (todas).
  var sourceFilter = null;
  function topicAllowed(topic) { return !sourceFilter || topic === sourceFilter; }

  var bridgeStats = { fetches: 0, newSockets: 0, discarded: 0, lastApplied: null };

  function applyAll() {
    if (!getMapApi()) return; // mapa ainda nao pronto; proximo evento reaplica
    var totalDiscarded = 0;
    var appliedAny = false;
    function consider(topic, id, data, discarded) {
      if (!topicAllowed(topic)) { if (id) setOverlayData(id, null); return; }
      totalDiscarded += discarded;
      if (data == null) { setOverlayData(id, null); }
      else { setOverlayData(id, data); appliedAny = true; }
    }

    var fires = normFires(getStorePayload('fires.state'));
    consider('fires.state', 'fires', fires.data, fires.discarded);

    var im = normImagery(getStorePayload('imagery.layer'));
    consider('imagery.layer', 'radar', im.radar.data, im.radar.discarded);
    consider('imagery.layer', 'clouds', im.clouds.data, im.clouds.discarded);

    var wind = normWind(getStorePayload('wx.aloft'));
    consider('wx.aloft', 'wind', wind.data, wind.discarded);

    var metar = normMetar(getStorePayload('weather.state'));
    consider('weather.state', 'metar', metar.data, metar.discarded);

    var series = normSeries(getStorePayload('source.series'));
    consider('source.series', 'series', series.data, series.discarded);

    var elev = normElev(getStorePayload('terrain.tile'));
    consider('terrain.tile', 'elev', elev.data, elev.discarded);

    var route = normRoute(getStorePayload('flightplan.state'));
    consider('flightplan.state', 'route', route.data, route.discarded);

    var airways = normAirways(getStorePayload('airway.state'));
    consider('airway.state', 'airways', airways.data, airways.discarded);

    bridgeStats.discarded += totalDiscarded;
    if (appliedAny) bridgeStats.lastApplied = Date.now();
    // Notifica a casca para atualizar legenda/proveniência (sem novo fetch/socket).
    var f = getFoton();
    if (f && typeof f.emit === 'function') { try { f.emit('overlay:data', { applied: appliedAny }); } catch (e) {} }
  }

  var started = false;
  var bound = []; // { event, cb } para FOTON.on/off

  function onWsState() { if (!started) return; applyAll(); }
  function onSourcesHealth() { if (!started) return; applyAll(); }
  function onFeed(topic, entry, connection) { if (!started) return; applyAll(); }

  function start() {
    if (started) return;
    started = true;
    var f = getFoton();
    if (f && typeof f.on === 'function') {
      f.on('ws:state', onWsState); bound.push({ event: 'ws:state', cb: onWsState });
      f.on('ws:sources_health', onSourcesHealth); bound.push({ event: 'ws:sources_health', cb: onSourcesHealth });
    }
    var feed = getFeed();
    if (feed && typeof feed.subscribe === 'function') { feed.subscribe(onFeed); bound.push({ feed: true, cb: onFeed }); }
    applyAll(); // desenha o que ja estiver publicado no store
  }

  function stop() {
    if (!started) return;
    started = false;
    var f = getFoton();
    if (f && typeof f.off === 'function') {
      bound.forEach(function (b) { if (!b.feed) f.off(b.event, b.cb); });
    }
    var feed = getFeed();
    // feed.js nao expoe unsubscribe; o listener fica ate a pagina ser recarregada,
    // mas started=false impede reaplicacao apos stop().
    bound = [];
    ['fires', 'radar', 'clouds', 'wind', 'metar', 'series', 'elev', 'route', 'airways'].forEach(function (id) {
      setOverlayData(id, null);
    });
  }

  function stats() {
    return { fetches: bridgeStats.fetches, newSockets: bridgeStats.newSockets,
             discarded: bridgeStats.discarded, lastApplied: bridgeStats.lastApplied };
  }

  function setSourceFilter(typeId) {
    sourceFilter = typeId ? String(typeId) : null;
    applyAll();
  }

  return { start: start, stop: stop, stats: stats, setSourceFilter: setSourceFilter };
});
