/*
 * map.js — Mapa OSM minimalista do companion-hud (Onda 0).
 * Usa apenas os utilitários de projeção do vendor leaflet-like (sem CDN de JS).
 * Mostra: tiles OSM, marcador na posição EXATA do avião (lat/lon do envelope)
 * e a trilha do percurso conhecido (linha das amostras recebidas na sessão).
 */
(function () {
  'use strict';

  var container = document.getElementById('map');
  if (!container || !window.L) return;

  var L = window.L;
  var zoom = 13;
  var follow = true;
  var layerMode = 'sat'; // 'sat' | 'topo' | 'osm'
  var center = { lat: -23.4356, lon: -46.4731 }; // fallback SBGR até chegar 1ª amostra
  var ownship = null;                             // { lat, lon, hdg, source }
  var trafficList = [];                           // aeronaves externas (traffic.state)

  container.style.overflow = 'hidden';
  container.style.cursor = 'grab';

  var tileLayer = document.createElement('div');
  tileLayer.style.position = 'absolute';
  tileLayer.style.inset = '0';
  container.appendChild(tileLayer);

  var overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;');
  container.appendChild(overlay);

  var trafficLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  overlay.appendChild(trafficLayer);

  var planeEl = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  var planeCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  planeCircle.setAttribute('r', '7');
  planeCircle.setAttribute('fill', '#3498db');
  planeCircle.setAttribute('stroke', '#fff');
  planeCircle.setAttribute('stroke-width', '2');
  planeEl.appendChild(planeCircle);
  var headingLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  headingLine.setAttribute('stroke', '#fff');
  headingLine.setAttribute('stroke-width', '2');
  planeEl.appendChild(headingLine);
  overlay.appendChild(planeEl);

  function worldToScreen(lat, lon, w, h) {
    var p = L.latLonToPixel(lat, lon, zoom);
    var c = L.latLonToPixel(center.lat, center.lon, zoom);
    return { x: p.x - c.x + w / 2, y: p.y - c.y + h / 2 };
  }

  function renderTiles(w, h) {
    tileLayer.innerHTML = '';
    var c = L.latLonToPixel(center.lat, center.lon, zoom);
    var cTile = { x: Math.floor(c.x / L.TILE_SIZE), y: Math.floor(c.y / L.TILE_SIZE) };
    var spanX = Math.ceil(w / L.TILE_SIZE / 2) + 1;
    var spanY = Math.ceil(h / L.TILE_SIZE / 2) + 1;

    for (var dy = -spanY; dy <= spanY; dy++) {
      for (var dx = -spanX; dx <= spanX; dx++) {
        var tx = cTile.x + dx;
        var ty = cTile.y + dy;
        var n = L.tileCount(zoom);
        if (ty < 0 || ty >= n) continue;
        tx = ((tx % n) + n) % n;
        var img = document.createElement('img');
        if (layerMode === 'sat') {
          img.src = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + zoom + '/' + ty + '/' + tx;
        } else if (layerMode === 'topo') {
          img.src = 'https://tile.opentopomap.org/' + zoom + '/' + tx + '/' + ty + '.png';
        } else {
          img.src = L.tileUrl(zoom, tx, ty);
        }
        img.style.position = 'absolute';
        img.style.width = L.TILE_SIZE + 'px';
        img.style.height = L.TILE_SIZE + 'px';
        img.style.left = (dx * L.TILE_SIZE + w / 2 - (c.x - cTile.x * L.TILE_SIZE)) + 'px';
        img.style.top = (dy * L.TILE_SIZE + h / 2 - (c.y - cTile.y * L.TILE_SIZE)) + 'px';
        img.onerror = function () { this.style.visibility = 'hidden'; };
        tileLayer.appendChild(img);
      }
    }
  }

  function renderTraffic(w, h) {
    trafficLayer.innerHTML = '';
    for (var i = 0; i < trafficList.length; i++) {
      var ac = trafficList[i];
      if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') continue;
      var pos = worldToScreen(ac.lat, ac.lon, w, h);
      if (pos.x < -30 || pos.y < -30 || pos.x > w + 30 || pos.y > h + 30) continue;

      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('transform', 'translate(' + pos.x.toFixed(1) + ',' + pos.y.toFixed(1) + ')');

      var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('r', '4');
      dot.setAttribute('fill', '#fbbf24');
      dot.setAttribute('stroke', '#0f172a');
      dot.setAttribute('stroke-width', '1.5');
      g.appendChild(dot);

      if (typeof ac.hdg_deg === 'number') {
        var r = ac.hdg_deg * Math.PI / 180;
        var vec = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        vec.setAttribute('x1', '0');
        vec.setAttribute('y1', '0');
        vec.setAttribute('x2', (Math.sin(r) * 12).toFixed(1));
        vec.setAttribute('y2', (-Math.cos(r) * 12).toFixed(1));
        vec.setAttribute('stroke', '#fbbf24');
        vec.setAttribute('stroke-width', '1.5');
        g.appendChild(vec);
      }

      var label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      label.setAttribute('x', '7');
      label.setAttribute('y', '3');
      label.setAttribute('fill', '#fef08a');
      label.setAttribute('font-size', '10');
      label.setAttribute('font-family', 'monospace');
      var altStr = typeof ac.alt_ft === 'number' ? ' ' + Math.round(ac.alt_ft / 100) : '';
      label.textContent = (ac.callsign || 'AC') + altStr;
      g.appendChild(label);

      trafficLayer.appendChild(g);
    }
  }

  function render(w, h) {
    renderTiles(w, h);
    renderTraffic(w, h);

    // Marcador na posição exata do avião.
    if (ownship) {
      var pos = worldToScreen(ownship.lat, ownship.lon, w, h);
      planeEl.setAttribute('transform', 'translate(' + pos.x.toFixed(1) + ',' + pos.y.toFixed(1) + ')');
      var rad = (ownship.hdg || 0) * Math.PI / 180;
      headingLine.setAttribute('x1', '0');
      headingLine.setAttribute('y1', '0');
      headingLine.setAttribute('x2', (Math.sin(rad) * 18).toFixed(1));
      headingLine.setAttribute('y2', (-Math.cos(rad) * 18).toFixed(1));
      planeCircle.setAttribute('fill', ownship.source === 'live' || ownship.source === 'sim-bridge' ? '#22c55e' : '#f59e0b');
    }
  }

  function onState(payload) {
    if (typeof payload.lat !== 'number' || typeof payload.lon !== 'number') return;
    ownship = { lat: payload.lat, lon: payload.lon, hdg: payload.hdg_deg || 0, source: payload.source };
    if (follow) {
      center = { lat: payload.lat, lon: payload.lon };
    }
    render(container.clientWidth, container.clientHeight);
  }

  // Pan com mouse (desativa follow automaticamente ao arrastar)
  var dragging = false;
  var lastMouse = null;
  container.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    dragging = true;
    lastMouse = { x: e.clientX, y: e.clientY };
    container.style.cursor = 'grabbing';
  });
  window.addEventListener('mousemove', function (e) {
    if (!dragging || !lastMouse) return;
    var dx = e.clientX - lastMouse.x;
    var dy = e.clientY - lastMouse.y;
    lastMouse = { x: e.clientX, y: e.clientY };
    if (Math.abs(dx) > 0 || Math.abs(dy) > 0) {
      setFollow(false);
      var cPx = L.latLonToPixel(center.lat, center.lon, zoom);
      var next = L.pixelToLatLon ? L.pixelToLatLon(cPx.x - dx, cPx.y - dy, zoom) : null;
      if (next) {
        center = next;
      } else {
        // Fallback aproximado caso pixelToLatLon não exista no vendor mínimo
        var scale = 360 / (L.TILE_SIZE * Math.pow(2, zoom));
        center = {
          lat: Math.max(-85, Math.min(85, center.lat + dy * scale * Math.cos(center.lat * Math.PI / 180))),
          lon: center.lon - dx * scale
        };
      }
      render(container.clientWidth, container.clientHeight);
    }
  });
  window.addEventListener('mouseup', function () {
    if (!dragging) return;
    dragging = false;
    lastMouse = null;
    container.style.cursor = 'grab';
  });

  // Zoom com scroll do mouse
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
    zoom = Math.max(3, Math.min(18, nextZoom));
    render(container.clientWidth, container.clientHeight);
  }

  function setTraffic(list) {
    trafficList = Array.isArray(list) ? list : [];
    render(container.clientWidth, container.clientHeight);
  }

  window.addEventListener('resize', function () {
    render(container.clientWidth, container.clientHeight);
  });

  if (window.HUD_WS) window.HUD_WS.onState(onState);

  function setLayer(mode) {
    layerMode = mode;
    ['sat', 'topo', 'osm'].forEach(function (m) {
      var b = document.getElementById('btn-layer-' + m);
      if (b) b.classList.toggle('active', m === mode);
    });
    render(container.clientWidth, container.clientHeight);
  }

  window.HUD_MAP = {
    getCenter: function () { return { lat: center.lat, lon: center.lon }; },
    render: function () { render(container.clientWidth, container.clientHeight); },
    setFollow: setFollow,
    getFollow: function () { return follow; },
    setZoom: setZoom,
    setLayer: setLayer,
    setTraffic: setTraffic,
    zoomIn: function () { setZoom(zoom + 1); },
    zoomOut: function () { setZoom(zoom - 1); }
  };

  render(container.clientWidth, container.clientHeight);
})();
