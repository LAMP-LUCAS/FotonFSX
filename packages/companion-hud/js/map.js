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
  var center = { lat: -23.4356, lon: -46.4731 }; // fallback SPSB até chegar 1ª amostra
  var trail = [];                                 // percurso conhecido (amostras da sessão)
  var MAX_TRAIL = 2000;
  var markers = {};                               // marcadores por source (live vs replay)

  container.style.position = 'relative';
  container.style.overflow = 'hidden';

  var tileLayer = document.createElement('div');
  tileLayer.style.position = 'absolute';
  tileLayer.style.inset = '0';
  container.appendChild(tileLayer);

  var overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;');
  container.appendChild(overlay);

  var trailEl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  trailEl.setAttribute('fill', 'none');
  trailEl.setAttribute('stroke', '#e67e22');
  trailEl.setAttribute('stroke-width', '3');
  trailEl.setAttribute('stroke-linejoin', 'round');
  overlay.appendChild(trailEl);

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
        img.src = L.tileUrl(zoom, tx, ty);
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

  function render(w, h) {
    renderTiles(w, h);

    // Trilha (percurso conhecido) em coordenadas de tela.
    var pts = [];
    for (var i = 0; i < trail.length; i++) {
      var s = worldToScreen(trail[i].lat, trail[i].lon, w, h);
      pts.push(s.x.toFixed(1) + ',' + s.y.toFixed(1));
    }
    trailEl.setAttribute('points', pts.join(' '));

    // Marcador na posição exata do avião.
    if (trail.length) {
      var last = trail[trail.length - 1];
      var pos = worldToScreen(last.lat, last.lon, w, h);
      planeEl.setAttribute('transform', 'translate(' + pos.x.toFixed(1) + ',' + pos.y.toFixed(1) + ')');
      var rad = (last.hdg || 0) * Math.PI / 180;
      headingLine.setAttribute('x1', '0');
      headingLine.setAttribute('y1', '0');
      headingLine.setAttribute('x2', (Math.sin(rad) * 16).toFixed(1));
      headingLine.setAttribute('y2', (-Math.cos(rad) * 16).toFixed(1));
      planeCircle.setAttribute('fill', last.source === 'live' || last.source === 'sim-bridge' ? '#2ecc71' : '#e67e22');
    }
  }

  function onState(payload) {
    if (typeof payload.lat !== 'number' || typeof payload.lon !== 'number') return;
    trail.push({ lat: payload.lat, lon: payload.lon, hdg: payload.hdg_deg || 0, source: payload.source });
    if (trail.length > MAX_TRAIL) trail.shift();
    center = { lat: payload.lat, lon: payload.lon };
    render(container.clientWidth, container.clientHeight);
  }

  window.addEventListener('resize', function () {
    render(container.clientWidth, container.clientHeight);
  });

  if (window.HUD_WS) window.HUD_WS.onState(onState);

  window.HUD_MAP = {
    getTrail: function () { return trail.slice(); },
    clearTrail: function () { trail = []; render(container.clientWidth, container.clientHeight); },
    getCenter: function () { return { lat: center.lat, lon: center.lon }; },
    render: function () { render(container.clientWidth, container.clientHeight); }
  };

  render(container.clientWidth, container.clientHeight);
})();
