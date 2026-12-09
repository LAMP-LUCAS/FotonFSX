/*
 * overlays/radar.js — M3: radar de precipitacao (RainViewer, radar.precip).
 * Desenha tiles de radar sobre o mapa. Recebe tiles via
 * HUD_OVERLAYS.setData('radar', { tiles: [{lat,lon,url} | {z,x,y,url}], tileSize, time }).
 * So desenha o que for fornecido; nao inventa ecos de precipitacao.
 */
(function () {
  'use strict';

  function worldPixel(lat, lon, z) {
    var size = 256 * Math.pow(2, z);
    var sin = Math.sin(lat * Math.PI / 180);
    var sinClamped = Math.max(-0.9999, Math.min(0.9999, sin));
    var x = (lon + 180) / 360 * size;
    var y = (0.5 - Math.log((1 + sinClamped) / (1 - sinClamped)) / (4 * Math.PI)) * size;
    return { x: x, y: y };
  }

  function drawRadar(ctx, data, view) {
    var tiles = data && data.tiles ? data.tiles : [];
    if (!tiles || !tiles.length) return;
    var w = view.w, h = view.h;
    var size = data.tileSize || 256;
    var z = view.zoom != null ? view.zoom : (data.z || 8);
    var center = view.center || { lat: 0, lon: 0 };
    var c = worldPixel(center.lat, center.lon, z);

    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      if (!t.url) continue;
      var sx, sy;
      if (typeof t.lat === 'number' && typeof t.lon === 'number') {
        var p = view.worldToScreen(t.lat, t.lon, w, h);
        sx = p.x; sy = p.y;
      } else if (typeof t.x === 'number' && typeof t.y === 'number') {
        var tz = typeof t.z === 'number' ? t.z : z;
        var wp = worldPixel(0, 0, tz); // nao usado diretamente
        var px = t.x * 256 * Math.pow(2, tz - z); // escala para o zoom da vista
        var py = t.y * 256 * Math.pow(2, tz - z);
        // reposiciona em relacao ao centro da vista (aproximacao de tile)
        sx = px - c.x + w / 2;
        sy = py - c.y + h / 2;
      } else {
        continue;
      }
      if (sx < -size || sy < -size || sx > w + size || sy > h + size) continue;

      var img = new Image();
      img.src = t.url;
      (function (img, sx, sy, size) {
        img.onload = function () {
          try { ctx.drawImage(img, sx, sy, size, size); } catch (e) {}
        };
        img.onerror = function () { /* tile falhou silenciosamente; nao inventa radar */ };
      })(img, sx, sy, size);
    }
    // carimbo de tempo do radar, quando disponível
    if (data.time) {
      ctx.fillStyle = 'rgba(94,209,255,0.85)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText('radar ' + String(data.time), 6, h - 6);
    }
  }

  window.HUD_OVERLAY_DRAWERS = window.HUD_OVERLAY_DRAWERS || {};
  window.HUD_OVERLAY_DRAWERS.radar = drawRadar;
})();
