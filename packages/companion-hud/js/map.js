/*
 * map.js — Motor único de mapa aeronáutico do companion-hud.
 *
 * Responsabilidades:
 * - Fonte única de verdade do viewport (center, zoom, follow, layerMode).
 * - Projeção Web Mercator alinhada ao vendor leaflet.min.js corrigido.
 * - Anéis de distância geodésicos (Range Rings em NM) + vetor de proa.
 * - Tráfego ADS-B plotado no mesmo viewport (com seleção/inspeção clicável).
 * - Cursor tático: Lat/Lon + BRG/Distância (NM) da aeronave própria até o cursor.
 */
(function () {
  'use strict';

  var container = document.getElementById('map');
  if (!container || !window.L) return;

  var L = window.L;
  var NM_TO_METERS = 1852;
  var zoom = 12;
  var follow = true;
    var showRings = true;
  var showTraffic = true;
  var showTrails = true;
  var layerMode = 'sat'; // 'sat' | 'topo' | 'osm'
  var center = { lat: -23.4356, lon: -46.4731 }; // fallback SBGR ate chegar 1a amostra
  var ownship = null;                             // { lat, lon, hdg, ias, alt, source }
  var trafficList = [];                           // aeronaves normalizadas
  var ownTrail = [];
  var trafficTrails = {};  var trafficStale = false;
  var trafficFilter = '';
  var selectedCallsign = null;
  var esriManaged = false; // true quando basemap.js está provendo a camada ESRI
  var viewListeners = [];

  container.style.overflow = 'hidden';
  container.style.cursor = 'grab';

  // Camada base de tiles (usada para TOPO, OSM e fallback SAT quando basemap.js está ausente)
  var tileLayer = document.createElement('div');
  tileLayer.className = 'hud-tile-layer';
  tileLayer.style.position = 'absolute';
  tileLayer.style.inset = '0';
  tileLayer.style.pointerEvents = 'none';
  container.appendChild(tileLayer);

  // Cache de tiles para evitar piscar ao fazer pan/zoom
  var tileCache = {};

  // Camada SVG principal (Range rings, vetor de proa, aeronave própria)
  var overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:12;');
  container.appendChild(overlay);

  var ringsLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  overlay.appendChild(ringsLayer);

  // Camada de tráfego interativa (pointer-events apenas nos marcadores)
  var trafficSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  trafficSvg.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:15;');
  container.appendChild(trafficSvg);

  var planeEl = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  var headingLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  headingLine.setAttribute('stroke', '#38bdf8');
  headingLine.setAttribute('stroke-width', '2');
  headingLine.setAttribute('stroke-dasharray', '4 3');
  planeEl.appendChild(headingLine);

  var planeIcon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  planeIcon.setAttribute('points', '0,-11 8,8 0,4 -8,8');
  planeIcon.setAttribute('fill', '#22c55e');
  planeIcon.setAttribute('stroke', '#ffffff');
  planeIcon.setAttribute('stroke-width', '1.8');
  planeEl.appendChild(planeIcon);
  overlay.appendChild(planeEl);

  // Widget de cursor / escala no canto inferior direito (ou esquerdo acima dos controles)
  var navReadout = document.createElement('div');
  navReadout.id = 'map-nav-readout';
  navReadout.className = 'map-nav-readout';
  navReadout.textContent = 'Z12 · mova o cursor para medir BRG / NM';
  document.body.appendChild(navReadout);

  // Card de inspeção de tráfego (Nível 3 Drill-Down)
  var trafficInspector = document.createElement('div');
  trafficInspector.id = 'traffic-inspector';
  trafficInspector.className = 'traffic-inspector hidden';
  document.body.appendChild(trafficInspector);

  function toRad(deg) { return deg * Math.PI / 180; }
  function toDeg(rad) { return rad * 180 / Math.PI; }

  function distanceNm(lat1, lon1, lat2, lon2) {
    var R = 3440.065; // raio da Terra em NM
    var dLat = toRad(lat2 - lat1);
    var dLon = toRad(lon2 - lon1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    var f1 = toRad(lat1);
    var f2 = toRad(lat2);
    var dl = toRad(lon2 - lon1);
    var y = Math.sin(dl) * Math.cos(f2);
    var x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function fmtCoord(lat, lon) {
    var ns = lat >= 0 ? 'N' : 'S';
    var ew = lon >= 0 ? 'E' : 'W';
    return ns + Math.abs(lat).toFixed(4) + '° ' + ew + Math.abs(lon).toFixed(4) + '°';
  }

  function worldToScreen(lat, lon, w, h) {
    w = w || container.clientWidth;
    h = h || container.clientHeight;
    var p = L.latLonToPixel(lat, lon, zoom);
    var c = L.latLonToPixel(center.lat, center.lon, zoom);
    return { x: p.x - c.x + w / 2, y: p.y - c.y + h / 2 };
  }

  function screenToLatLon(sx, sy, w, h) {
    w = w || container.clientWidth;
    h = h || container.clientHeight;
    var c = L.latLonToPixel(center.lat, center.lon, zoom);
    var wx = c.x + (sx - w / 2);
    var wy = c.y + (sy - h / 2);
    return L.pixelToLatLon(wx, wy, zoom);
  }

  function pixelsPerNm(lat) {
    var worldSize = L.worldWidth(zoom);
    var metersPerPixel = (2 * Math.PI * L.EARTH_RADIUS * Math.cos(toRad(lat))) / worldSize;
    return NM_TO_METERS / Math.max(0.01, metersPerPixel);
  }

  function notifyViewChange() {
    for (var i = 0; i < viewListeners.length; i++) {
      try { viewListeners[i](getViewState()); } catch (e) { /* noop */ }
    }
  }

  function getViewState() {
    return {
      center: { lat: center.lat, lon: center.lon },
      zoom: zoom,
      follow: follow,
      layerMode: layerMode,
      width: container.clientWidth,
      height: container.clientHeight
    };
  }

  function tileSrc(mode, z, tx, ty) {
    if (mode === 'sat') {
      return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + ty + '/' + tx;
    }
    if (mode === 'topo') {
      return 'https://tile.opentopomap.org/' + z + '/' + tx + '/' + ty + '.png';
    }
    return L.tileUrl(z, tx, ty);
  }

  function renderTiles(w, h) {
    // Quando layerMode === 'sat' e o basemap.js já está gerenciando a camada ESRI, não duplicamos tiles.
    if (layerMode === 'sat' && esriManaged) {
      tileLayer.style.display = 'none';
      return;
    }
    tileLayer.style.display = 'block';
    if (!w || !h) return;

    var c = L.latLonToPixel(center.lat, center.lon, zoom);
    var cTile = { x: Math.floor(c.x / L.TILE_SIZE), y: Math.floor(c.y / L.TILE_SIZE) };
    var spanX = Math.ceil(w / L.TILE_SIZE / 2) + 1;
    var spanY = Math.ceil(h / L.TILE_SIZE / 2) + 1;
    var n = L.tileCount(zoom);
    var visible = {};

    for (var dy = -spanY; dy <= spanY; dy++) {
      for (var dx = -spanX; dx <= spanX; dx++) {
        var ty = cTile.y + dy;
        if (ty < 0 || ty >= n) continue;
        var tx = ((cTile.x + dx) % n + n) % n;
        var key = layerMode + ':' + zoom + '/' + tx + '/' + ty;
        visible[key] = true;
        var img = tileCache[key];
        if (!img) {
          img = document.createElement('img');
          img.src = tileSrc(layerMode, zoom, tx, ty);
          img.alt = '';
          img.style.position = 'absolute';
          img.style.width = L.TILE_SIZE + 'px';
          img.style.height = L.TILE_SIZE + 'px';
          img.onerror = function () { this.style.visibility = 'hidden'; };
          tileCache[key] = img;
          tileLayer.appendChild(img);
        }
        img.style.display = 'block';
        img.style.left = (dx * L.TILE_SIZE + w / 2 - (c.x - cTile.x * L.TILE_SIZE)) + 'px';
        img.style.top = (dy * L.TILE_SIZE + h / 2 - (c.y - cTile.y * L.TILE_SIZE)) + 'px';
      }
    }

    for (var k in tileCache) {
      if (Object.prototype.hasOwnProperty.call(tileCache, k) && !visible[k]) {
        tileCache[k].style.display = 'none';
      }
    }
  }

  function renderRings(w, h) {
    ringsLayer.innerHTML = '';
    if (!showRings) return;
    var ref = ownship || center;
    var pos = worldToScreen(ref.lat, ref.lon, w, h);
    var pxPerNm = pixelsPerNm(ref.lat);
    var radii = zoom >= 13 ? [2, 5, 10] : zoom >= 10 ? [5, 10, 20, 40] : [20, 40, 80];

    for (var i = 0; i < radii.length; i++) {
      var nm = radii[i];
      var rPx = nm * pxPerNm;
      if (rPx < 18 || rPx > Math.max(w, h) * 1.4) continue;

      var circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', pos.x.toFixed(1));
      circle.setAttribute('cy', pos.y.toFixed(1));
      circle.setAttribute('r', rPx.toFixed(1));
      circle.setAttribute('fill', 'none');
      circle.setAttribute('stroke', 'rgba(56, 189, 248, 0.35)');
      circle.setAttribute('stroke-width', '1');
      circle.setAttribute('stroke-dasharray', '4 4');
      ringsLayer.appendChild(circle);

      var lbl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      lbl.setAttribute('x', pos.x.toFixed(1));
      lbl.setAttribute('y', (pos.y - rPx + 11).toFixed(1));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('fill', 'rgba(125, 211, 252, 0.85)');
      lbl.setAttribute('font-size', '10');
      lbl.setAttribute('font-family', 'ui-monospace, monospace');
      lbl.textContent = nm + ' NM';
      ringsLayer.appendChild(lbl);
    }
  }

  function renderInspector(ac) {
    if (!ac) {
      trafficInspector.classList.add('hidden');
      return;
    }
    var relText = '';
    if (ownship) {
      var dNm = distanceNm(ownship.lat, ownship.lon, ac.lat, ac.lon);
      var brg = bearingDeg(ownship.lat, ownship.lon, ac.lat, ac.lon);
      var altDiff = (typeof ac.altFt === 'number' && typeof ownship.alt === 'number')
        ? Math.round(ac.altFt - ownship.alt)
        : null;
      relText = 'BRG ' + Math.round(brg) + '° · ' + dNm.toFixed(1) + ' NM' +
        (altDiff !== null ? (' · Δ ' + (altDiff >= 0 ? '+' : '') + altDiff + ' ft') : '');
    }

    trafficInspector.classList.remove('hidden');
    trafficInspector.innerHTML =
      '<div class="ti-head">' +
        '<strong>' + (ac.callsign || 'TRÁFEGO') + '</strong>' +
        '<button type="button" class="ti-close" id="ti-close-btn">×</button>' +
      '</div>' +
      '<div class="ti-grid">' +
        '<span>ALT: ' + (typeof ac.altFt === 'number' ? Math.round(ac.altFt) + ' ft' : '—') + '</span>' +
        '<span>GS: ' + (typeof ac.gsKts === 'number' ? Math.round(ac.gsKts) + ' kt' : '—') + '</span>' +
        '<span>HDG: ' + (typeof ac.hdg === 'number' ? Math.round(ac.hdg) + '°' : '—') + '</span>' +
      '</div>' +
      (relText ? '<div class="ti-rel">' + relText + '</div>' : '') +
      '<div class="ti-actions">' +
        '<button type="button" class="map-btn" id="ti-focus-btn">Centralizar</button>' +
      '</div>';

    var closeBtn = document.getElementById('ti-close-btn');
    if (closeBtn) closeBtn.onclick = function () {
      selectedCallsign = null;
      renderInspector(null);
      renderTraffic(container.clientWidth, container.clientHeight);
    };
    var focusBtn = document.getElementById('ti-focus-btn');
    if (focusBtn) focusBtn.onclick = function () {
      setFollow(false);
      center = { lat: ac.lat, lon: ac.lon };
      render(container.clientWidth, container.clientHeight);
    };
  }

  function renderTraffic(w, h) {
    trafficSvg.innerHTML = '';
    if (!showTraffic) return;

    var selectedObj = null;
    var q = trafficFilter.trim().toUpperCase();

    for (var i = 0; i < trafficList.length; i++) {
      var ac = trafficList[i];
      if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') continue;
      var cs = String(ac.callsign || 'AC');
      if (q && cs.toUpperCase().indexOf(q) === -1) continue;

      if (selectedCallsign && cs === selectedCallsign) selectedObj = ac;
      var pos = worldToScreen(ac.lat, ac.lon, w, h);
      if (pos.x < -40 || pos.y < -40 || pos.x > w + 40 || pos.y > h + 40) continue;

      var isSel = selectedCallsign === cs;
      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('transform', 'translate(' + pos.x.toFixed(1) + ',' + pos.y.toFixed(1) + ')');
      g.style.pointerEvents = 'auto';
      g.style.cursor = 'pointer';
      if (trafficStale) g.style.opacity = '0.45';

      var tri = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      tri.setAttribute('points', '0,-7 4.5,6 0,3 -4.5,6');
      tri.setAttribute('fill', isSel ? '#38bdf8' : '#f59e0b');
      tri.setAttribute('stroke', '#ffffff');
      tri.setAttribute('stroke-width', isSel ? '1.8' : '1.1');
      var hdg = typeof ac.hdg === 'number' && isFinite(ac.hdg) ? ac.hdg : 0;
      tri.setAttribute('transform', 'rotate(' + hdg.toFixed(0) + ')');
      g.appendChild(tri);

      var label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      label.setAttribute('x', '8');
      label.setAttribute('y', '-1');
      label.setAttribute('fill', isSel ? '#7dd3fc' : '#ffffff');
      label.setAttribute('font-size', '10');
      label.setAttribute('font-weight', '700');
      label.setAttribute('font-family', 'ui-monospace, monospace');
      label.setAttribute('style', 'paint-order:stroke;stroke:#0b1120;stroke-width:3px;');
      label.textContent = cs;
      g.appendChild(label);

      if (typeof ac.altFt === 'number') {
        var alt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        alt.setAttribute('x', '8');
        alt.setAttribute('y', '9');
        alt.setAttribute('fill', '#cbd5e1');
        alt.setAttribute('font-size', '9');
        alt.setAttribute('font-family', 'ui-monospace, monospace');
        alt.setAttribute('style', 'paint-order:stroke;stroke:#0b1120;stroke-width:3px;');
        alt.textContent = 'FL' + String(Math.round(ac.altFt / 100)).padStart(3, '0');
        g.appendChild(alt);
      }

      (function (item, call) {
        g.addEventListener('click', function (ev) {
          ev.stopPropagation();
          selectedCallsign = call;
          renderInspector(item);
          renderTraffic(container.clientWidth, container.clientHeight);
        });
      })(ac, cs);

      trafficSvg.appendChild(g);
    }

    if (selectedCallsign) {
      if (selectedObj) renderInspector(selectedObj);
    }
  }

  function pushTrail(arr, lat, lon, maxPts) {
    if (typeof lat !== 'number' || typeof lon !== 'number') return arr;
    var last = arr[arr.length - 1];
    if (last && Math.abs(last.lat-lat) < 0.00005 && Math.abs(last.lon-lon) < 0.00005) return arr;
    arr.push({lat:lat, lon:lon});
    if (arr.length > (maxPts||60)) arr.splice(0, arr.length - (maxPts||60));
    return arr;
  }
  function renderTrails(w, h) {
    if (!showTrails) return;
    function drawTrail(points, color) {
      if (!points || points.length < 2) return;
      var d = '';
      for (var i=0;i<points.length;i++) {
        var p = worldToScreen(points[i].lat, points[i].lon, w, h);
        d += (i===0?'M':'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1);
      }
      var path = document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('d', d);
      path.setAttribute('fill','none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width','2');
      path.setAttribute('stroke-opacity','0.55');
      path.setAttribute('stroke-linecap','round');
      ringsLayer.appendChild(path);
    }
    drawTrail(ownTrail, '#5ed1ff');
    for (var k in trafficTrails) { if (Object.prototype.hasOwnProperty.call(trafficTrails,k)) drawTrail(trafficTrails[k], '#4be3a3'); }
  }
  function render(w, h) {
    w = w || container.clientWidth;
    h = h || container.clientHeight;
    renderTiles(w, h);
    renderRings(w, h);
    renderTrails(w, h);
    renderTraffic(w, h);

    if (ownship) {
      planeEl.style.display = '';
      var pos = worldToScreen(ownship.lat, ownship.lon, w, h);
      planeEl.setAttribute('transform', 'translate(' + pos.x.toFixed(1) + ',' + pos.y.toFixed(1) + ')');
      var hdg = ownship.hdg || 0;
      planeIcon.setAttribute('transform', 'rotate(' + hdg.toFixed(1) + ')');
      planeIcon.setAttribute('fill', ownship.source === 'live' || ownship.source === 'sim-bridge' ? '#22c55e' : '#f59e0b');
      var rad = toRad(hdg);
      var projLen = Math.min(220, 10 * pixelsPerNm(ownship.lat));
      headingLine.setAttribute('x1', '0');
      headingLine.setAttribute('y1', '0');
      headingLine.setAttribute('x2', (Math.sin(rad) * projLen).toFixed(1));
      headingLine.setAttribute('y2', (-Math.cos(rad) * projLen).toFixed(1));
    } else {
      planeEl.style.display = 'none';
    }

    drawAllOverlays(w, h);
    notifyViewChange();
  }

  function onState(payload) {
    if (typeof payload.lat !== 'number' || typeof payload.lon !== 'number') return;
    ownship = {
      lat: payload.lat,
      lon: payload.lon,
      hdg: payload.hdg_deg || 0,
      alt: payload.alt_ft,
      ias: payload.ias_kts,
      source: payload.source
    };
    pushTrail(ownTrail, ownship.lat, ownship.lon, 120);
    if (follow) {
      center = { lat: payload.lat, lon: payload.lon };
    }
    render(container.clientWidth, container.clientHeight);
  }

  // Pan com mouse
  var dragging = false;
  var lastMouse = null;
  container.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    dragging = true;
    lastMouse = { x: e.clientX, y: e.clientY };
    container.style.cursor = 'grabbing';
  });

  window.addEventListener('mousemove', function (e) {
    // Atualiza readout de navegação do cursor mesmo sem arrastar
    var rect = container.getBoundingClientRect();
    if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
      var cur = screenToLatLon(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
      var msg = 'Z' + zoom + ' · ' + fmtCoord(cur.lat, cur.lon);
      if (ownship) {
        var d = distanceNm(ownship.lat, ownship.lon, cur.lat, cur.lon);
        var b = bearingDeg(ownship.lat, ownship.lon, cur.lat, cur.lon);
        msg += ' · BRG ' + String(Math.round(b)).padStart(3, '0') + '° · ' + d.toFixed(1) + ' NM';
      }
      navReadout.textContent = msg;
    }

    if (!dragging || !lastMouse) return;
    var dx = e.clientX - lastMouse.x;
    var dy = e.clientY - lastMouse.y;
    lastMouse = { x: e.clientX, y: e.clientY };
    if (dx !== 0 || dy !== 0) {
      setFollow(false);
      var cPx = L.latLonToPixel(center.lat, center.lon, zoom);
      center = L.pixelToLatLon(cPx.x - dx, cPx.y - dy, zoom);
      render(container.clientWidth, container.clientHeight);
    }
  });

  window.addEventListener('mouseup', function () {
    if (!dragging) return;
    dragging = false;
    lastMouse = null;
    container.style.cursor = 'grab';
  });

  container.addEventListener('wheel', function (e) {
    e.preventDefault();
    setZoom(zoom + (e.deltaY < 0 ? 1 : -1));
  }, { passive: false });

  function setFollow(next) {
    follow = !!next;
    var btn = document.getElementById('btn-follow');
    if (btn) btn.classList.toggle('active', follow);
    if (follow && ownship) {
      center = { lat: ownship.lat, lon: ownship.lon };
      render(container.clientWidth, container.clientHeight);
    }
  }

  function setZoom(nextZoom) {
    zoom = Math.max(4, Math.min(18, nextZoom));
    render(container.clientWidth, container.clientHeight);
  }

  function setLayer(mode) {
    layerMode = mode;
    ['sat', 'topo', 'osm'].forEach(function (m) {
      var b = document.getElementById('btn-layer-' + m);
      if (b) b.classList.toggle('active', m === mode);
    });
    render(container.clientWidth, container.clientHeight);
  }

  function setShowTrails(next) {
    showTrails = !!next;
    render(container.clientWidth, container.clientHeight);
  }
  function getShowTrails() { return showTrails; }
  function setShowRings(next) {
    showRings = !!next;
    var b = document.getElementById('btn-toggle-rings');
    if (b) b.classList.toggle('active', showRings);
    render(container.clientWidth, container.clientHeight);
  }

  function setShowTraffic(next) {
    showTraffic = !!next;
    var b = document.getElementById('btn-toggle-traffic');
    if (b) b.classList.toggle('active', showTraffic);
    render(container.clientWidth, container.clientHeight);
  }

  function setTraffic(list, stale) {
    trafficList = Array.isArray(list) ? list : [];
    trafficStale = !!stale;
    try {
      trafficList.forEach(function(ac){ var id = ac.callsign || ac.icao24; if(!id) return; if(!trafficTrails[id]) trafficTrails[id]=[]; pushTrail(trafficTrails[id], ac.lat, ac.lon, 40); });
      var seen={}; trafficList.forEach(function(ac){ seen[ac.callsign||ac.icao24]=true; });
      Object.keys(trafficTrails).forEach(function(k){ if(!seen[k]) delete trafficTrails[k]; });
    } catch(e) {}
    renderTraffic(container.clientWidth, container.clientHeight);
  }

  function setTrafficFilter(q) {
    trafficFilter = String(q || '');
    renderTraffic(container.clientWidth, container.clientHeight);
  }

  window.addEventListener('resize', function () {
    render(container.clientWidth, container.clientHeight);
  });

  if (window.HUD_WS) window.HUD_WS.onState(onState);

  function focusOn(lat, lon, callsign) {
    if (typeof lat !== 'number' || typeof lon !== 'number') return;
    setFollow(false);
    center = { lat: lat, lon: lon };
    if (callsign) {
      selectedCallsign = String(callsign);
      for (var i = 0; i < trafficList.length; i++) {
        if (String(trafficList[i].callsign || '') === selectedCallsign) {
          renderInspector(trafficList[i]);
          break;
        }
      }
    }
    render(container.clientWidth, container.clientHeight);
  }

  // ===== M2: registro de overlays (HUD_OVERLAYS) =====
  // Faixa z 3-11, entre o basemap gerenciado (z2) e o SVG principal (z12) / trafego (z15).
  // Cada overlay e um <div class="hud-overlay"> contendo um <canvas>, posicionado
  // sobre #map e redesenhado a cada mudanca de viewport.
  var overlayLayers = {};
  var overlayOrder = [];

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  function ensureOverlayRoot() {
    var root = document.getElementById('hud-overlays-root');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'hud-overlays-root';
    root.style.position = 'absolute';
    root.style.inset = '0';
    root.style.pointerEvents = 'none';
    var svg = container.querySelector('svg');
    if (svg) container.insertBefore(root, svg);
    else container.appendChild(root);
    return root;
  }

  function resizeOverlayCanvas(canvas) {
    var r = container.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr; canvas.height = h * dpr;
    }
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    return { w: w, h: h, dpr: dpr };
  }

  function registerOverlay(spec) {
    if (!spec || !spec.id) return null;
    var id = String(spec.id);
    if (overlayLayers[id]) return overlayLayers[id].api;
    ensureOverlayRoot();
    var zIndex = typeof spec.zIndex === 'number' ? spec.zIndex : (overlayOrder.length % 9) + 3;
    zIndex = Math.max(3, Math.min(11, zIndex));
    var alpha = clamp01(typeof spec.alpha === 'number' ? spec.alpha : 1);
    var contrast = clamp01(typeof spec.contrast === 'number' ? spec.contrast : 1);
    var visible = spec.visible !== false;
    var el = document.createElement('div');
    el.id = 'hud-overlay-' + id;
    el.setAttribute('data-overlay-layer', id);
    el.className = 'hud-overlay';
    el.style.zIndex = String(zIndex);
    el.style.opacity = String(alpha);
    el.style.setProperty('--hud-overlay-' + id + '-alpha', String(alpha));
    el.style.setProperty('--hud-overlay-' + id + '-contrast', String(contrast));
    if (!visible) el.setAttribute('aria-hidden', 'true');
    var canvas = document.createElement('canvas');
    canvas.className = 'hud-overlay-canvas';
    el.appendChild(canvas);
    document.getElementById('hud-overlays-root').appendChild(el);
    resizeOverlayCanvas(canvas);
    window.addEventListener('resize', function () { resizeOverlayCanvas(canvas); drawOverlay(id); });

    var state = {
      id: id, kind: spec.kind || '', zIndex: zIndex, alpha: alpha, contrast: contrast,
      visible: visible, sourceContract: spec.sourceContract || '', presenceTopic: spec.presenceTopic || '',
      title: spec.title || '', legend: spec.legend || '', data: null,
      el: el, canvas: canvas,
      setData: function (data) { state.data = data; drawOverlay(id); }
    };
    state.api = {
      setAlpha: function (v) {
        alpha = clamp01(v);
        el.style.opacity = String(alpha);
        el.style.setProperty('--hud-overlay-' + id + '-alpha', String(alpha));
        drawOverlay(id);
      },
      setContrast: function (v) {
        contrast = clamp01(v);
        el.style.setProperty('--hud-overlay-' + id + '-contrast', String(contrast));
        el.style.filter = 'contrast(' + String(contrast) + ')';
        drawOverlay(id);
      },
      setVisible: function (v) {
        visible = !!v;
        if (visible) el.removeAttribute('aria-hidden'); else el.setAttribute('aria-hidden', 'true');
        drawOverlay(id);
      },
      getState: function () {
        return { id: id, kind: state.kind, zIndex: zIndex, alpha: alpha, contrast: contrast,
          visible: visible, sourceContract: state.sourceContract, presenceTopic: state.presenceTopic,
          title: state.title, legend: state.legend,
          basis: (state.data && typeof state.data.basis === 'string') ? state.data.basis : null };
      },
      setData: state.setData
    };
    overlayLayers[id] = state;
    overlayOrder.push(id);
    drawOverlay(id);
    return state.api;
  }

  function drawOverlay(id, w, h) {
    var st = overlayLayers[id]; if (!st) return;
    var geo = resizeOverlayCanvas(st.canvas);
    w = w || geo.w; h = h || geo.h;
    var ctx = st.canvas.getContext('2d');
    var dpr = geo.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!st.visible || !st.data) return;
    var drawer = (window.HUD_OVERLAY_DRAWERS && window.HUD_OVERLAY_DRAWERS[st.kind]) || null;
    if (typeof drawer === 'function') {
      try {
        drawer(ctx, st.data, {
          w: w, h: h, dpr: dpr,
          worldToScreen: worldToScreen,
          screenToLatLon: screenToLatLon,
          center: { lat: center.lat, lon: center.lon },
          zoom: zoom
        });
      } catch (e) {
        console.error('[overlay ' + id + '] draw error', String(e && e.message ? e.message : e));
      }
    }
  }

  function drawAllOverlays(w, h) {
    for (var i = 0; i < overlayOrder.length; i++) drawOverlay(overlayOrder[i], w, h);
  }

  window.HUD_OVERLAYS = {
    register: registerOverlay,
    setAlpha: function (id, v) { var st = overlayLayers[id]; if (st) st.api.setAlpha(v); },
    setContrast: function (id, v) { var st = overlayLayers[id]; if (st) st.api.setContrast(v); },
    setVisible: function (id, v) { var st = overlayLayers[id]; if (st) st.api.setVisible(v); },
    getState: function (id) { var st = overlayLayers[id]; return st ? st.api.getState() : null; },
    list: function () {
      var out = [];
      for (var i = 0; i < overlayOrder.length; i++) out.push(overlayLayers[overlayOrder[i]].api.getState());
      return out;
    },
    setData: function (id, data) { var st = overlayLayers[id]; if (st) st.setData(data); },
    drawAll: function (w, h) { drawAllOverlays(w, h); }
  };
  if (window.FOTON) window.FOTON.register('overlays', window.HUD_OVERLAYS);

  var api = {
    getCenter: function () { return { lat: center.lat, lon: center.lon }; },
    getZoom: function () { return zoom; },
    getLayer: function () { return layerMode; },
    getViewState: getViewState,
    worldToScreen: worldToScreen,
    screenToLatLon: screenToLatLon,
    onViewChange: function (cb) { if (typeof cb === 'function') viewListeners.push(cb); },
    setEsriManaged: function (v) { esriManaged = !!v; },
    render: function () { render(container.clientWidth, container.clientHeight); },
    setFollow: setFollow,
    getFollow: function () { return follow; },
    setZoom: setZoom,
    setLayer: setLayer,
    setShowRings: setShowRings,
    getShowRings: function () { return showRings; },
    setShowTrails: setShowTrails,
    getShowTrails: getShowTrails,
    setShowTraffic: setShowTraffic,
    getShowTraffic: function () { return showTraffic; },
    setTraffic: setTraffic,
    setTrafficFilter: setTrafficFilter,
    focusOn: focusOn,
    zoomIn: function () { setZoom(zoom + 1); },
    zoomOut: function () { setZoom(zoom - 1); }
  };

  window.HUD_MAP = api; // compatibilidade
  if (window.FOTON) window.FOTON.register('map', api);

  // ===== M2 + CENA: registra overlays da faixa z 3-11 e expõe setters =====
  // Cada toggle do layer bar (index.html:41-55) agora mapeia para um overlay
  // de verdade. Sem dado publicado, a camada desenha vazia (nada fabricado).
  var overlaySpecs = [
    { id: 'route', kind: 'route', zIndex: 3, alpha: 0.85, contrast: 1,
      sourceContract: 'flightplan.v1', presenceTopic: 'flightplan.state', title: 'Rota ativa', legend: 'linha da rota de voo' },
    { id: 'clouds', kind: 'clouds', zIndex: 4, alpha: 0.7, contrast: 1,
      sourceContract: 'imagery.layer.v1', presenceTopic: 'imagery.layer', title: 'Nuvens / termais', legend: 'satelite ou proxy derivado' },
    { id: 'wind', kind: 'winds', zIndex: 5, alpha: 0.85, contrast: 1,
      sourceContract: 'weather.state.v1', presenceTopic: 'wx.winds_aloft', title: 'Vento em altitude', legend: 'setas por nivel (wx.winds_aloft)' },
    { id: 'airways', kind: 'airways', zIndex: 6, alpha: 0.7, contrast: 1,
      sourceContract: 'airway.v1', presenceTopic: 'airway.state', title: 'Aerovias', legend: 'fixos e rotas ATS' },
    { id: 'elev', kind: 'elev', zIndex: 7, alpha: 0.8, contrast: 1,
      sourceContract: 'terrain.tile.v1', presenceTopic: 'terrain.elevation', title: 'Elevação', legend: 'relevo (SRTM/terrarium)' },
    { id: 'fires', kind: 'fires', zIndex: 8, alpha: 0.85, contrast: 1,
      sourceContract: 'fires.state.v1', presenceTopic: 'fires.state', title: 'Queimadas (FIRMS)', legend: 'heatmap por FRP' },
    { id: 'metar', kind: 'metar', zIndex: 9, alpha: 0.9, contrast: 1,
      sourceContract: 'weather.state.v1', presenceTopic: 'weather.state', title: 'METAR (superfície)', legend: 'observacoes de aerodromos' },
    { id: 'radar', kind: 'radar', zIndex: 10, alpha: 0.75, contrast: 1,
      sourceContract: 'imagery.layer.v1', presenceTopic: 'imagery.layer', title: 'Radar de precipitacao', legend: 'tiles via imagery.layer.v1' },
    { id: 'series', kind: 'series', zIndex: 11, alpha: 0.85, contrast: 1,
      sourceContract: 'source.series.v1', presenceTopic: 'source.series', title: 'Serie temporal', legend: 'amostras via source.series.v1' }
  ];
  overlaySpecs.forEach(function (s) { registerOverlay(s); });

  // Setters reutilizados pelo wiring de camadas em shell.js (syncLayerToMap).
  api.setShowFires = function (on) { HUD_OVERLAYS.setVisible('fires', !!on); };
  api.setShowWind = function (on) { HUD_OVERLAYS.setVisible('wind', !!on); };
  api.setShowWeather = function (on) { HUD_OVERLAYS.setVisible('clouds', !!on); };
  api.setShowMetar = function (on) { HUD_OVERLAYS.setVisible('metar', !!on); };
  api.setShowRoute = function (on) { HUD_OVERLAYS.setVisible('route', !!on); };
  api.setShowAirways = function (on) { HUD_OVERLAYS.setVisible('airways', !!on); };
  api.setShowTerrain = function (on) { HUD_OVERLAYS.setVisible('elev', !!on); };
  api.getOverlays = function () { return HUD_OVERLAYS.list(); };
  api.getOverlay = function (id) { return HUD_OVERLAYS.getState(id); };
  api.setOverlayData = function (id, data) { HUD_OVERLAYS.setData(id, data); };
  api.setOverlayAlpha = function (id, v) { HUD_OVERLAYS.setAlpha(id, v); };
  api.setOverlayContrast = function (id, v) { HUD_OVERLAYS.setContrast(id, v); };

  render(container.clientWidth, container.clientHeight);
})();
