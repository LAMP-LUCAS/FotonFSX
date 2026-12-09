/*
 * overlays/enrichment.js — M2/CENA: camadas de enriquecimento (rota, aerovias,
 * elevacao, METAR). Aguardam fonte real (contratos da Lane A); desenham somente
 * o que for fornecido via HUD_OVERLAYS.setData. Nao inventam traco nem ponto.
 */
(function () {
  'use strict';

  function polyline(ctx, points, view, color, width) {
    if (!points || !points.length) return;
    var w = view.w, h = view.h;
    var first = true;
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
      var pos = view.worldToScreen(p.lat, p.lon, w, h);
      if (first) { ctx.moveTo(pos.x, pos.y); first = false; }
      else ctx.lineTo(pos.x, pos.y);
    }
    if (!first) ctx.stroke();
  }

  function drawRoute(ctx, data, view) {
    polyline(ctx, data && data.points ? data.points : [], view, '#5ed1ff', 2);
    if (data && data.title) {
      ctx.fillStyle = '#5ed1ff';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText('rota: ' + String(data.title), 6, 16);
    }
  }

  function drawAirways(ctx, data, view) {
    polyline(ctx, data && data.points ? data.points : [], view, '#c3b1ff', 1.2);
    if (data && data.title) {
      ctx.fillStyle = '#c3b1ff';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText('aerovias: ' + String(data.title), 6, 30);
    }
  }

  function drawElev(ctx, data, view) {
    // elevacao: indica numerica do ponto fornecido, sem contorno inventado
    var p = data && data.point ? data.point : null;
    if (!p || typeof p.lat !== 'number' || typeof p.lon !== 'number') return;
    var w = view.w, h = view.h;
    var pos = view.worldToScreen(p.lat, p.lon, w, h);
    ctx.fillStyle = '#ffc266';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText('ELEV ' + String(p.elev_m != null ? p.elev_m + ' m' : '—'), pos.x + 4, pos.y - 6);
    ctx.fillStyle = 'rgba(255,194,102,0.35)';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawMetar(ctx, data, view) {
    var stations = data && data.stations ? data.stations : [];
    if (!stations.length) return;
    var w = view.w, h = view.h;
    for (var i = 0; i < stations.length; i++) {
      var s = stations[i];
      if (typeof s.lat !== 'number' || typeof s.lon !== 'number') continue;
      var pos = view.worldToScreen(s.lat, s.lon, w, h);
      var cat = (s.cat || '').toLowerCase();
      var color = cat === 'vmc' ? '#4be3a3' : cat === 'mvfr' ? '#5ed1ff' : cat === 'ifr' ? '#ff8a8a' : '#c3d0e2';
      ctx.fillStyle = color;
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.fillText(String(s.icao || 'METAR'), pos.x + 6, pos.y - 8);
      ctx.fillStyle = '#97a9c4';
      ctx.font = '9px ui-monospace, monospace';
      var wind = (s.wind_dir_deg != null && s.wind_kt != null) ? Math.round(s.wind_dir_deg) + '°/' + Math.round(s.wind_kt) + 'kt' : '';
      ctx.fillText(wind, pos.x + 6, pos.y + 4);
    }
  }

  window.HUD_OVERLAY_DRAWERS = window.HUD_OVERLAY_DRAWERS || {};
  window.HUD_OVERLAY_DRAWERS.route = drawRoute;
  window.HUD_OVERLAY_DRAWERS.airways = drawAirways;
  window.HUD_OVERLAY_DRAWERS.elev = drawElev;
  window.HUD_OVERLAY_DRAWERS.metar = drawMetar;
})();
