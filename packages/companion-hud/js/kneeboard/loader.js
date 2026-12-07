/*
 * loader.js — descoberta de painéis do kneeboard (M0.4).
 *
 * Regra de integração (prompt v2 §2): as ondas 1-4 entregam apenas
 * `js/kneeboard/panels/<id>.js` com `HUD_KNEEBOARD.registerPanel(...)`. Elas
 * NÃO editam `index.html`. Este loader é o único ponto que injeta os scripts
 * que ainda não estão no HTML.
 *
 * Como a descoberta evita erro de console:
 *   - scripts já presentes no HTML são detectados e nunca duplicados;
 *   - o diretório `js/kneeboard/panels/` é lido UMA vez (listagem 200 do
 *     `python -m http.server`); não há uma requisição por painel, então um
 *     painel que ainda não existe simplesmente não aparece na listagem e
 *     não gera 404;
 *   - se a listagem não estiver disponível (servidor sem índice), nada é
 *     sondado: só carrega o que o autor declarar em `window.HUD_PANELS` ou
 *     `#kneeboard[data-panels="..."]`.
 *
 * Ordem de injeção: candidatos conhecidos (basemap, weather, traffic, sdr,
 * radio, replay, admin) primeiro, depois o restante da listagem em ordem
 * alfabética, depois declarações explícitas — sempre sem duplicatas.
 *
 * UMD: no navegador instala `HUD_KNEEBOARD.loader`; no Node devolve a factory
 * para os testes de unidade.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, options) {
  'use strict';

  var opts = options || {};
  var doc = opts.document || (root && root.document) || null;
  var KB = opts.kb || (root && root.HUD_KNEEBOARD) || null;
  var fetchFn = opts.fetch || (root && root.fetch) || null;
  var foton = opts.foton || (root && root.FOTON) || null;
  var BASE = opts.base || 'js/kneeboard/panels/';
  var DEFAULT_CANDIDATES = opts.candidates || [
    'basemap', 'weather', 'traffic', 'sdr', 'radio', 'replay', 'admin'
  ];
  var PANEL_SRC = /panels\/([a-z0-9][a-z0-9._-]*)\.js(?:[?#].*)?$/i;
  var HREF = /href\s*=\s*["']([^"']+)["']/gi;
  var SCRIPT_FILE = /([a-z0-9][a-z0-9._-]*)\.js$/i;

  var state = {
    discovered: false,
    available: null,
    existing: [],
    loaded: [],
    missing: [],
    failed: [],
    errors: []
  };

  var inflight = null;

  function normalizeId(value) {
    if (typeof value !== 'string') return null;
    var id = value.trim().toLowerCase();
    return /^[a-z0-9][a-z0-9._-]*$/.test(id) ? id : null;
  }

  function pushUnique(list, id) {
    if (list.indexOf(id) < 0) list.push(id);
  }

  function explicitIds(extra) {
    var raw = [];
    if (root && Array.isArray(root.HUD_PANELS)) raw = raw.concat(root.HUD_PANELS);
    if (doc && typeof doc.getElementById === 'function') {
      var host = doc.getElementById('kneeboard');
      var declared = host && typeof host.getAttribute === 'function'
        ? host.getAttribute('data-panels')
        : null;
      if (declared) raw = raw.concat(declared.split(','));
    }
    raw = raw.concat(extra || []);
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var id = normalizeId(raw[i]);
      if (id) pushUnique(out, id);
    }
    return out;
  }

  function candidateList(extra) {
    var raw = DEFAULT_CANDIDATES.concat(explicitIds(extra));
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var id = normalizeId(raw[i]);
      if (id) pushUnique(out, id);
    }
    return out;
  }

  function existingPanels() {
    var found = [];
    if (!doc || typeof doc.querySelectorAll !== 'function') return found;
    var nodes = doc.querySelectorAll('script[src]');
    for (var i = 0; i < nodes.length; i++) {
      var raw = typeof nodes[i].getAttribute === 'function'
        ? nodes[i].getAttribute('src')
        : nodes[i].src;
      var match = PANEL_SRC.exec(raw || '');
      if (match) {
        var id = normalizeId(match[1]);
        if (id && found.indexOf(id) < 0) found.push(id);
      }
    }
    return found;
  }

  function scriptUrl(id) { return BASE + id + '.js'; }
  function directoryUrl() { return BASE; }

  function parseListing(html) {
    var ids = [];
    var match;
    HREF.lastIndex = 0;
    while ((match = HREF.exec(html)) !== null) {
      var href = match[1].split(/[?#]/)[0];
      var name = SCRIPT_FILE.exec(href);
      var id = name ? normalizeId(name[1]) : null;
      if (id) pushUnique(ids, id);
    }
    if (!ids.length) {
      // Listagem sem <a href>: aceita nomes soltos como fallback.
      var names = html.match(/[a-z0-9][a-z0-9._-]*\.js/gi) || [];
      for (var i = 0; i < names.length; i++) {
        var bare = normalizeId(names[i].replace(/\.js$/i, ''));
        if (bare) pushUnique(ids, bare);
      }
    }
    return ids;
  }

  function listAvailable() {
    if (typeof fetchFn !== 'function') return Promise.resolve(null);
    var request;
    try {
      request = fetchFn(directoryUrl(), { cache: 'no-store' });
    } catch (e) {
      state.errors.push({ url: directoryUrl(), message: String(e && e.message ? e.message : e) });
      return Promise.resolve(null);
    }
    if (!request || typeof request.then !== 'function') return Promise.resolve(null);
    return request.then(function (response) {
      if (!response || !response.ok || typeof response.text !== 'function') return null;
      return response.text().then(parseListing);
    }).catch(function (e) {
      state.errors.push({ url: directoryUrl(), message: String(e && e.message ? e.message : e) });
      return null;
    });
  }

  /*
   * available === null significa "listagem indisponível": nunca inventamos
   * candidatos (isso geraria 404). Só entra o que o autor declarou.
   */
  function injectionOrder(available, explicit) {
    var out = [];
    if (available === null) {
      for (var e = 0; e < explicit.length; e++) pushUnique(out, explicit[e]);
      return out;
    }
    var index = {};
    for (var a = 0; a < available.length; a++) index[available[a]] = true;
    for (var c = 0; c < DEFAULT_CANDIDATES.length; c++) {
      var known = normalizeId(DEFAULT_CANDIDATES[c]);
      if (known && index[known]) pushUnique(out, known);
    }
    var sorted = available.slice().sort();
    for (var s = 0; s < sorted.length; s++) pushUnique(out, sorted[s]);
    for (var x = 0; x < explicit.length; x++) {
      // Só injeta o que a listagem confirma; o restante vira `missing`.
      if (index[explicit[x]]) pushUnique(out, explicit[x]);
    }
    return out;
  }

  function inject(id) {
    if (!doc || typeof doc.createElement !== 'function') return null;
    var script = doc.createElement('script');
    script.src = scriptUrl(id);
    script.async = true;
    script.setAttribute('data-kb-panel-src', id);
    script.onerror = function () {
      if (state.failed.indexOf(id) < 0) state.failed.push(id);
    };
    var host = doc.body || doc.head || doc.documentElement;
    if (host && typeof host.appendChild === 'function') host.appendChild(script);
    return script;
  }

  function summary() {
    return {
      discovered: state.discovered,
      available: state.available === null ? null : state.available.slice(),
      existing: state.existing.slice(),
      loaded: state.loaded.slice(),
      missing: state.missing.slice(),
      failed: state.failed.slice(),
      errors: state.errors.slice()
    };
  }

  function discover(extra) {
    if (inflight) return inflight;
    state.discovered = true;
    var existing = existingPanels();
    state.existing = existing.slice();
    for (var i = 0; i < existing.length; i++) pushUnique(state.loaded, existing[i]);

    var explicit = explicitIds(extra);

    inflight = listAvailable().then(function (available) {
      state.available = available;
      var order = injectionOrder(available, explicit);
      for (var j = 0; j < order.length; j++) {
        var id = order[j];
        if (existing.indexOf(id) >= 0 || state.loaded.indexOf(id) >= 0) continue;
        inject(id);
        pushUnique(state.loaded, id);
      }
      if (available !== null) {
        for (var k = 0; k < explicit.length; k++) {
          if (available.indexOf(explicit[k]) < 0) pushUnique(state.missing, explicit[k]);
        }
      }
      inflight = null;
      return summary();
    });
    return inflight;
  }

  function load(id) {
    var normalized = normalizeId(id);
    if (!normalized || !doc) return false;
    if (state.loaded.indexOf(normalized) >= 0) return false;
    if (existingPanels().indexOf(normalized) >= 0) {
      pushUnique(state.loaded, normalized);
      return false;
    }
    inject(normalized);
    pushUnique(state.loaded, normalized);
    return true;
  }

  var api = {
    contract: 'kneeboard-loader/v1',
    base: BASE,
    candidates: candidateList,
    discover: discover,
    load: load,
    summary: summary,
    existing: existingPanels,
    normalizeId: normalizeId,
    parseListing: parseListing
  };

  if (KB) KB.loader = api;
  if (foton && typeof foton.register === 'function') foton.register('kneeboardLoader', api);

  if (doc) {
    var boot = function () { discover(); };
    if (doc.readyState === 'loading' && typeof doc.addEventListener === 'function') {
      doc.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  return api;
});
