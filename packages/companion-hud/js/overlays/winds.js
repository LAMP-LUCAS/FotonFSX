/*
 * overlays/winds.js — M3: setas de vento por nível (wx.winds_aloft).
 * Desenha setas nos pontos de grade fornecidos. direcao meteorologica e de onde
 * o vento VEM; a seta aponta para onde o vento VAI (direcao + 180).
 * So desenha o que for fornecido via HUD_OVERLAYS.setData('winds', {...}).
 */
(function () {
  'use strict';

  function drawWinds(ctx, data, view) {
    var points = data && data.winds ? data.winds : (Array.isArray(data) ? data : []);
    if (!points || !points.length) return;
    var w = view.w, h = view.h;

    var maxKt = 0;
    for (var i = 0; i < points.length; i++) {
      var kt = Number(points[i].wind_kt || points[i].speed || points[i].kt || 0);
      if (kt > maxKt) maxKt = kt;
    }
    maxKt = maxKt || 1;

    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
      var pos = view.worldToScreen(p.lat, p.lon, w, h);
      if (pos.x < -40 || pos.y < -40 || pos.x > w + 40 || pos.y > h + 40) continue;

      var dir = Number(p.wind_dir_deg || p.direction || p.deg || 0);
      var kt = Number(p.wind_kt || p.speed || p.kt || 0);
      var level = p.level_hpa || p.level || p.hpa;
      var t = Math.max(0, Math.min(1, kt / maxKt));
      var len = 9 + t * 18;
      // seta aponta para onde o vento vai (meteorologico + 180)
      var rad = ((dir + 180) * Math.PI / 180);
      var alpha = 0.55 + t * 0.35;
      var color = 'rgba(94,209,255,' + alpha + ')';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(pos.x + Math.sin(rad) * len, pos.y - Math.cos(rad) * len);
      ctx.stroke();

      // cabeca da seta
      var head = 5;
      ctx.beginPath();
      ctx.moveTo(pos.x + Math.sin(rad) * len, pos.y - Math.cos(rad) * len);
      ctx.lineTo(pos.x + Math.sin(rad + 0.45) * (len - head), pos.y - Math.cos(rad + 0.45) * (len - head));
      ctx.lineTo(pos.x + Math.sin(rad - 0.45) * (len - head), pos.y - Math.cos(rad - 0.45) * (len - head));
      ctx.closePath();
      ctx.fill();

      if (level != null) {
        ctx.fillStyle = '#c3d0e2';
        ctx.font = '9px ui-monospace, monospace';
        ctx.fillText(String(level), pos.x + 3, pos.y - 3);
      }
    }
  }

  window.HUD_OVERLAY_DRAWERS = window.HUD_OVERLAY_DRAWERS || {};
  window.HUD_OVERLAY_DRAWERS.winds = drawWinds;
})();
