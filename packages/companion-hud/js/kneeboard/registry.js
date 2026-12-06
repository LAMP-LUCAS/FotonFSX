/*
 * registry.js — Registry declarativo de painéis do kneeboard (FATIA 1).
 *
 * M3.1: registro declarativo com ciclo mount/update/degrade.
 *
 * Como funciona:
 *  - Painéis chamam `window.HUD_KNEEBOARD.registerPanel({id, title, order,
 *    mount(bodyEl, api), computeView(ctx), render(view, ctx)})` ao carregar.
 *  - Este arquivo, carregado antes dos painéis, agenda o boot para
 *    DOMContentLoaded — quando todos os registros já existem.
 *  - A cada tick (1 Hz + eventos do feed/sim) o registry pergunta a cada
 *    painel o seu `view` (status ok|degraded|absent + razão + dados) e
 *    aplica a classe/badge/rodapé no cartão. O painel só desenha o corpo.
 *
 * O registry NÃO lê contratos externos nem chama API: só orquestra o feed
 * (relay 9001) e a posição própria (`window.HUD_WS.onState`, sem editar
 * `js/ws-client.js`).
 */
(function () {
  'use strict';

  var KB = window.HUD_KNEEBOARD = window.HUD_KNEEBOARD || {};
  var U = KB.util;

  var STATUS_LABEL = { ok: 'OK', degraded: 'DEGRADADO', absent: 'SEM FONTE' };

  var definitions = [];
  var mounted = [];
  var started = false;
  var container = null;
  var listEl = null;
  var stripFeedEl = null;
  var stripSummaryEl = null;
  var stripEl = null;
  var tickTimer = null;
  var refreshQueued = false;

  var position = {
    lat: null,
    lon: null,
    ts_utc: null,
    source: null,
    receivedAt: null
  };

  var lastContext = null;

  function ensureStylesheet() {
    if (document.querySelector('link[data-kb-css="1"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'css/kneeboard.css';
    link.setAttribute('data-kb-css', '1');
    document.head.appendChild(link);
  }

  function positionInfo(now) {
    var ageMs = position.receivedAt ? now - position.receivedAt : null;
    var hasFix = typeof position.lat === 'number' && typeof position.lon === 'number';
    var status;
    var reason = null;
    if (!hasFix) {
      status = 'absent';
      reason = 'posição própria ausente (sim.state não recebido)';
    } else if (ageMs !== null && ageMs > 60000) {
      status = 'absent';
      reason = 'posição própria parada ' + U.fmtAge(ageMs);
    } else if (ageMs !== null && ageMs > 15000) {
      status = 'degraded';
      reason = 'posição própria atrasada ' + U.fmtAge(ageMs);
    } else {
      status = 'ok';
    }
    return {
      lat: position.lat,
      lon: position.lon,
      ts_utc: position.ts_utc,
      source: position.source,
      ageMs: ageMs,
      status: status,
      available: hasFix,
      valid: status === 'ok',
      reason: reason
    };
  }

  function buildContext(now) {
    return {
      now: now,
      position: positionInfo(now),
      feed: KB.feed,
      util: U
    };
  }

  function normalizeView(view) {
    if (!view || typeof view !== 'object') {
      return { status: 'absent', reason: 'painel não retornou estado', meta: '' };
    }
    var status = view.status;
    if (status !== 'ok' && status !== 'degraded' && status !== 'absent') status = 'absent';
    return {
      status: status,
      reason: view.reason || null,
      meta: view.meta || '',
      data: view.data || null
    };
  }

  function applyView(entry, view) {
    var card = entry.card;
    card.setAttribute('data-status', view.status);
    card.classList.remove('is-ok', 'is-degraded', 'is-absent');
    card.classList.add('is-' + view.status);

    entry.badge.className = 'kb-card-badge kb-badge-' + view.status;
    U.setText(entry.badge, STATUS_LABEL[view.status]);

    var reason = view.reason || '';
    U.setText(entry.reason, reason);
    // A razão canônica já aparece no banner colorido do corpo do painel.
    // No rodapé fica só a meta (fonte/idade); a razão vai para o title do
    // cartão para não duplicar texto na tela.
    entry.reason.style.display = 'none';
    entry.reason.classList.remove('is-degraded-text', 'is-absent-text');
    if (reason) entry.card.setAttribute('title', reason);
    else entry.card.removeAttribute('title');

    U.setText(entry.meta, view.meta || '');
    entry.meta.style.display = view.meta ? '' : 'none';

    try {
      entry.def.render(view, lastContext);
    } catch (e) {
      console.error('[kneeboard] render falhou no painel "' + entry.def.id + '":', e);
    }
  }

  function updateStrip(counts, ctx) {
    if (!stripEl) return;
    var conn = ctx.feed.getConnection();
    var feedClass = 'kb-feed-desconectado';
    var feedText = 'relay desconectado';
    if (conn.state === 'CONECTADO') {
      feedClass = 'kb-feed-conectado';
      feedText = 'relay conectado';
    } else if (conn.state === 'CONECTANDO') {
      feedClass = 'kb-feed-conectando';
      feedText = 'relay conectando';
    }

    stripFeedEl.className = 'kb-strip-feed ' + feedClass;
    U.setText(stripFeedEl, feedText);

    stripEl.classList.remove('has-degraded', 'has-absent');
    if (counts.absent > 0) stripEl.classList.add('has-absent');
    else if (counts.degraded > 0) stripEl.classList.add('has-degraded');

    var total = counts.ok + counts.degraded + counts.absent;
    var parts = [counts.ok + '/' + total + ' fonte' + (total === 1 ? '' : 's') + ' ok'];
    if (counts.degraded > 0) parts.push(counts.degraded + ' degradada' + (counts.degraded === 1 ? '' : 's'));
    if (counts.absent > 0) parts.push(counts.absent + ' sem fonte' + (counts.absent === 1 ? '' : 's'));
    U.setText(stripSummaryEl, parts.join(' · '));
    stripSummaryEl.className = 'kb-strip-summary' + (counts.absent > 0 ? ' is-absent-text' : (counts.degraded > 0 ? ' is-degraded-text' : ''));
  }

  function refresh() {
    if (!started) return;
    var now = Date.now();
    lastContext = buildContext(now);
    var counts = { ok: 0, degraded: 0, absent: 0 };

    for (var i = 0; i < mounted.length; i++) {
      var entry = mounted[i];
      var view;
      try {
        view = entry.def.computeView(lastContext);
      } catch (e) {
        console.error('[kneeboard] computeView falhou no painel "' + entry.def.id + '":', e);
        view = { status: 'degraded', reason: 'erro interno do painel: ' + (e && e.message ? e.message : e), meta: '' };
      }
      view = normalizeView(view);
      counts[view.status]++;
      applyView(entry, view);
    }

    updateStrip(counts, lastContext);
  }

  function requestRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    setTimeout(function () {
      refreshQueued = false;
      refresh();
    }, 100);
  }

  function mountPanel(def) {
    if (!listEl) return null;

    var card = U.el('article', 'kb-card is-absent');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', def.title);
    card.setAttribute('data-kb-panel', def.id);
    card.setAttribute('data-status', 'absent');

    var head = U.el('header', 'kb-card-head');
    var title = U.el('h2', 'kb-card-title', def.title);
    var badge = U.el('span', 'kb-card-badge kb-badge-absent', STATUS_LABEL.absent);
    head.appendChild(title);
    head.appendChild(badge);

    var body = U.el('div', 'kb-card-body');
    var foot = U.el('footer', 'kb-card-foot');
    var reason = U.el('span', 'kb-card-reason');
    var meta = U.el('span', 'kb-card-meta');
    foot.appendChild(reason);
    foot.appendChild(meta);

    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(foot);
    listEl.appendChild(card);

    var entry = {
      def: def,
      card: card,
      badge: badge,
      body: body,
      reason: reason,
      meta: meta
    };

    if (typeof def.mount === 'function') {
      try {
        def.mount(body, { refresh: requestRefresh, card: card, feed: KB.feed, util: U });
      } catch (e) {
        console.error('[kneeboard] mount falhou no painel "' + def.id + '":', e);
        U.setText(body, 'painel não montou: ' + (e && e.message ? e.message : e));
      }
    }

    return entry;
  }

  function boot() {
    if (started) return;
    container = document.getElementById('kneeboard');
    if (!container) {
      console.error('[kneeboard] contêiner #kneeboard ausente no index.html');
      return;
    }

    ensureStylesheet();
    started = true;

    stripEl = U.el('div', 'kb-strip');
    var stripTitle = U.el('span', 'kb-strip-title', 'Kneeboard');
    stripFeedEl = U.el('span', 'kb-strip-feed kb-feed-desconectado', 'relay desconectado');
    stripSummaryEl = U.el('span', 'kb-strip-summary', '--');
    stripEl.appendChild(stripTitle);
    stripEl.appendChild(stripFeedEl);
    stripEl.appendChild(stripSummaryEl);

    listEl = U.el('div', 'kb-list');

    container.appendChild(stripEl);
    container.appendChild(listEl);

    definitions.sort(function (a, b) {
      var oa = typeof a.order === 'number' ? a.order : 100;
      var ob = typeof b.order === 'number' ? b.order : 100;
      return oa - ob;
    });

    for (var i = 0; i < definitions.length; i++) {
      var entry = mountPanel(definitions[i]);
      if (entry) mounted.push(entry);
    }

    if (KB.feed) {
      KB.feed.subscribe(function () { requestRefresh(); });
      KB.feed.connect();
    } else {
      console.error('[kneeboard] feed.js não carregado — painéis vão degradar');
    }

    function onPosition(payload) {
      if (!payload || typeof payload.lat !== 'number' || typeof payload.lon !== 'number') return;
      position.lat = payload.lat;
      position.lon = payload.lon;
      position.ts_utc = payload.ts_utc || null;
      position.source = payload.source || null;
      position.receivedAt = Date.now();
      requestRefresh();
    }

    if (window.FOTON) {
      window.FOTON.on('ws:state', onPosition);
    } else if (window.HUD_WS && typeof window.HUD_WS.onState === 'function') {
      window.HUD_WS.onState(onPosition); // compatibilidade com build sem core.js
    } else {
      console.error('[kneeboard] barramento/HUD_WS ausente — posição própria indisponível');
    }

    window.addEventListener('resize', requestRefresh);
    refresh();
    tickTimer = setInterval(refresh, 1000);
  }

  KB.registerPanel = function (def) {
    if (!def || typeof def.id !== 'string' || typeof def.computeView !== 'function') {
      console.error('[kneeboard] registerPanel inválido:', def);
      return;
    }
    // Contrato único view -> render (F0): mesma validação de N1 e N2.
    if (window.FOTON) {
      try {
        def = window.FOTON.component(def);
      } catch (e) {
        console.error('[kneeboard] painel fora do contrato:', e.message);
        return;
      }
    }
    definitions.push(def);
    if (started) {
      var entry = mountPanel(def);
      if (entry) mounted.push(entry);
      requestRefresh();
    }
  };

  KB.refresh = requestRefresh;

  KB.getState = function () {
    var ctx = lastContext || buildContext(Date.now());
    var panels = [];
    for (var i = 0; i < mounted.length; i++) {
      var entry = mounted[i];
      var view;
      try {
        view = normalizeView(entry.def.computeView(ctx));
      } catch (e) {
        view = { status: 'degraded', reason: String(e), meta: '' };
      }
      panels.push({ id: entry.def.id, title: entry.def.title, status: view.status, reason: view.reason, meta: view.meta });
    }
    return {
      started: started,
      feed: KB.feed ? KB.feed.getConnection() : null,
      position: positionInfo(Date.now()),
      panels: panels
    };
  };

  KB.stop = function () {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (KB.feed) KB.feed.stop();
    started = false;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
