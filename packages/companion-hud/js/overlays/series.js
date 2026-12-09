/*
 * overlays/series.js — M5: plot de series do kernel no mapa.
 * Canvas acoplado ao mapa com eixo temporal e proveniencia. Desenha a serie
 * publicada em source.series (fonte source-kernel). Nao inventa valores.
 */
(function () {
  'use strict';

  function drawSeries(ctx, data, view) {
    var series = data && data.series ? data.series : [];
    if (!series || !series.length) return;
    var w = view.w, h = view.h;
    var x = data.x != null ? data.x : 8;
    var y = data.y != null ? data.y : h - 130;
    var cw = data.cw != null ? data.cw : Math.min(260, w - 16);
    var ch = data.ch != null ? data.ch : 90;

    ctx.save();
    ctx.translate(x, y);

    // fundo do plot
    ctx.fillStyle = 'rgba(10,18,32,0.72)';
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(0, 0, cw, ch, 5) : ctx.rect(0, 0, cw, ch);
    ctx.fill();
    ctx.stroke();

    // valores
    var vals = [];
    for (var i = 0; i < series.length; i++) {
      var v = Number(series[i].v != null ? series[i].v : series[i].value);
      if (isFinite(v)) vals.push(v);
    }
    if (vals.length < 2) {
      ctx.fillStyle = '#97a9c4';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText('sem dados suficientes', 8, ch / 2);
      ctx.restore();
      return;
    }
    var min = vals[0], max = vals[0];
    for (var i = 1; i < vals.length; i++) { if (vals[i] < min) min = vals[i]; if (vals[i] > max) max = vals[i]; }
    if (min === max) { max = min + 1; min = min - 1; }
    var padL = 30, padR = 6, padT = 10, padB = 20;
    var plotW = cw - padL - padR, plotH = ch - padT - padB;

    // eixo temporal (linhas de grade)
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillStyle = '#9eb2cb';
    for (var g = 0; g <= 4; g++) {
      var yy = padT + (g / 4) * plotH;
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(cw - padR, yy); ctx.stroke();
      var val = max - (g / 4) * (max - min);
      ctx.fillText(String(Math.round(val)), 4, yy + 3);
    }
    ctx.fillText('+' + String(vals.length - 1) + 's', padL, ch - 6);
    ctx.fillText('agora', cw - padR - 26, ch - 6);

    // linha + area
    ctx.beginPath();
    for (var i = 0; i < vals.length; i++) {
      var px = padL + (i / (vals.length - 1)) * plotW;
      var py = padT + (1 - ((vals[i] - min) / (max - min))) * plotH;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = data.color || '#c3b1ff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineTo(cw - padR, padT + plotH);
    ctx.lineTo(padL, padT + plotH);
    ctx.closePath();
    ctx.fillStyle = data.color || '#c3b1ff';
    ctx.globalAlpha = 0.08;
    ctx.fill();
    ctx.globalAlpha = 1;

    // ponto atual
    var lv = vals[vals.length - 1];
    var lx = padL + plotW;
    var ly = padT + (1 - ((lv - min) / (max - min))) * plotH;
    ctx.fillStyle = data.color || '#c3b1ff';
    ctx.beginPath();
    ctx.arc(lx, ly, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // titulo + proveniencia
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(data.title || 'serie', 6, 12);
    var prov = (data.basis ? 'basis: ' + String(data.basis) : '') + (data.source ? ' . ' + String(data.source) : '');
    ctx.fillStyle = '#97a9c4';
    ctx.font = '8px ui-monospace, monospace';
    ctx.fillText(prov || 'proveniencia indisponivel', 6, 24);

    ctx.restore();
  }

  window.HUD_OVERLAY_DRAWERS = window.HUD_OVERLAY_DRAWERS || {};
  window.HUD_OVERLAY_DRAWERS.series = drawSeries;
})();
