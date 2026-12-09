/*
 * overlays/clouds.js — M4: nuvens e termais.
 * Satelite real (GIBS/Earth Search) quando disponivel; caso contrario, proxy
 * derivado do modelo (cloud_cover / indice derivado) rotulado com basis
 * 'derived:...'. Nao inventa nuvem nem hotspot: so desenha o que for fornecido.
 */
(function () {
  'use strict';

  function drawClouds(ctx, data, view) {
    var points = data && data.points ? data.points : (Array.isArray(data) ? data : []);
    if (!points || !points.length) return;
    var w = view.w, h = view.h;
    var basis = data.basis || '';
    var derived = String(basis || '').indexOf('derived:') === 0;

    // escopo de nuvem: 0 = ceu limpo, 1 = total. Azul intenso -> branco.
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
      var pos = view.worldToScreen(p.lat, p.lon, w, h);
      if (pos.x < -40 || pos.y < -40 || pos.x > w + 40 || pos.y > h + 40) continue;

      var cc = Number(p.cloud_cover != null ? p.cloud_cover : p.cc || 0);
      var t = Math.max(0, Math.min(1, cc / 100));
      var r = 8 + t * 14;
      // preenchimento suave; borda mais forte quando derivado (sinaliza proxy)
      var grad = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r);
      grad.addColorStop(0, 'rgba(155,205,255,' + (0.25 + t * 0.35) + ')');
      grad.addColorStop(1, 'rgba(155,205,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = derived ? '#ffb74d' : 'rgba(94,209,255,0.55)';
      ctx.lineWidth = derived ? 1.4 : 1;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r * 0.6, 0, Math.PI * 2);
      ctx.stroke();

      if (p.thermal != null) {
        // termais: ponto central quando o indice de termal e significativo
        var th = Number(p.thermal);
        if (th > 0) {
          ctx.fillStyle = derived ? '#ffb74d' : '#4be3a3';
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, 3 + th * 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // rotina de base (proveniencia) como texto no canto inferior direito do canvas
    if (basis) {
      ctx.fillStyle = derived ? '#ffb74d' : '#5ed1ff';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText((derived ? 'proxy derivado: ' : 'satelite: ') + String(basis), 6, h - 6);
    }
  }

  window.HUD_OVERLAY_DRAWERS = window.HUD_OVERLAY_DRAWERS || {};
  window.HUD_OVERLAY_DRAWERS.clouds = drawClouds;
})();
