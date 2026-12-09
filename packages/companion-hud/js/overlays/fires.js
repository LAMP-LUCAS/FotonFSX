/*
 * overlays/fires.js — M3: heatmap de queimadas com FRP (fires.state / fires.hotspots).
 * Desenha focos de calor sobre o mapa. Nao inventa dados: so desenha o que for
 * fornecido via HUD_OVERLAYS.setData('fires', { hotspots: [{lat,lon,frp,...}] }).
 * Cada foco e um gradiente radial cujo raio/cor escala com o FRP.
 */
(function () {
  'use strict';

  function drawFires(ctx, data, view) {
    var points = data && data.hotspots ? data.hotspots : (Array.isArray(data) ? data : []);
    if (!points || !points.length) return;
    var w = view.w, h = view.h;

    var maxFrp = 0;
    for (var i = 0; i < points.length; i++) {
      var f = Number(points[i].frp || points[i].intensity || 0);
      if (f > maxFrp) maxFrp = f;
    }
    maxFrp = maxFrp || 1;

    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
      var pos = view.worldToScreen(p.lat, p.lon, w, h);
      if (pos.x < -60 || pos.y < -60 || pos.x > w + 60 || pos.y > h + 60) continue;

      var frp = Number(p.frp || p.intensity || 0);
      var t = Math.max(0, Math.min(1, frp / maxFrp));
      var r = 5 + t * 18;
      // amarelo (baixo) -> laranja -> vermelho (alto)
      var g = Math.round(255 * (1 - t));
      var grad = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r);
      grad.addColorStop(0, 'rgba(255,' + g + ',0,0.8)');
      grad.addColorStop(0.55, 'rgba(255,' + g + ',0,0.35)');
      grad.addColorStop(1, 'rgba(255,' + g + ',0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fill();

      // marcador central nos focos intensos
      if (t > 0.6) {
        ctx.fillStyle = '#ff8a8a';
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  window.HUD_OVERLAY_DRAWERS = window.HUD_OVERLAY_DRAWERS || {};
  window.HUD_OVERLAY_DRAWERS.fires = drawFires;
})();
