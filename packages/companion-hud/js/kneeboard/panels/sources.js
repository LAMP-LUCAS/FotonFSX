/*
 * panels/sources.js - Indicador de Fontes (source-kernel), compacto.
 * Monta como faixa dentro do kneeboard (não como card separado) para não quebrar layout F1.
 * Não chama API externa; só consome contratos publicados no relay.
 */
(function () {
  'use strict';
  if (!window.HUD_KNEEBOARD) return;
  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var byId = {};
  var lastQuota = null;
  var lastSeenAt = null;
  var rootEl = null;
  var listEl = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
  function stateLabel(state) { var m = { ok:'OK', degraded:'DEG', stale:'STALE', exhausted:'COTA', 'auth-required':'AUTH', offline:'OFF', error:'ERR' }; return m[state] || '—'; }
  function stateColor(state) { if(state==='ok') return '#7ee2a8'; if(state==='degraded'||state==='stale'||state==='exhausted'||state==='auth-required') return '#f7d774'; return '#ff9b9b'; }

  function ingestFromFeed(feed) {
    if (!feed) return;
    var healthEntries = typeof feed.getAll === 'function' ? feed.getAll('sources.health') : (feed.get('sources.health') ? [feed.get('sources.health')] : []);
    for (var i=0;i<healthEntries.length;i++) {
      var p = healthEntries[i] && healthEntries[i].payload;
      if (p && p.source_id) { byId[p.source_id] = p; lastSeenAt = Date.now(); }
    }
    var q = feed.get('quota.event');
    if (q && q.payload) { lastQuota = q.payload; lastSeenAt = Date.now(); }
  }

  function render() {
    if (!listEl || !rootEl) return;
    var keys = Object.keys(byId).sort();
    if (!keys.length) {
      rootEl.style.display = 'none';
      return;
    }
    rootEl.style.display = '';
    var parts = [];
    var max = Math.min(keys.length, 8);
    for (var i=0;i<max;i++) {
      var h = byId[keys[i]];
      parts.push('<span style="color:'+stateColor(h.state)+'" title="'+esc(h.reason||h.state||'')+'">'+esc(h.source_id)+':'+stateLabel(h.state)+'</span>');
    }
    if (keys.length > max) parts.push('<span style="color:#97a9c4">+'+(keys.length-max)+'</span>');
    listEl.innerHTML = parts.join(' <span style="color:#556">·</span> ');
  }

  function ensureMounted() {
    if (rootEl) return rootEl;
    var kb = document.getElementById('kneeboard');
    if (!kb) return null;
    rootEl = document.createElement('div');
    rootEl.id = 'kb-sources-strip';
    rootEl.style.cssText = 'display:none;margin:0 0 4px 0;padding:4px 8px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);font-size:9px;line-height:1.2;font-family:ui-monospace,monospace;';
    var title = document.createElement('div');
    title.style.cssText = 'font-size:9px;color:#c3d0e2;margin-bottom:3px;font-weight:600;letter-spacing:.03em';
    title.textContent = 'FONTES (source-kernel)';
    listEl = document.createElement('div');
    rootEl.appendChild(title);
    rootEl.appendChild(listEl);
    // insert at top of kneeboard list area
    var list = kb.querySelector('.kb-list') || kb.firstChild;
    if (list && list.parentNode === kb) kb.insertBefore(rootEl, list);
    else if (list) kb.insertBefore(rootEl, list);
    else kb.appendChild(rootEl);
    render();
    return rootEl;
  }

  // hook into registry refresh via feed subscription
  function tick() {
    ensureMounted();
    var feed = KB.feed;
    ingestFromFeed(feed);
    render();
  }

  if (KB.feed && typeof KB.feed.subscribe === 'function') {
    KB.feed.subscribe(function(){ tick(); });
  }
  // also periodic tick
  setInterval(tick, 2000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick);
  else tick();
})();
