/*
 * source-controls.js — Módulo de interação por tipo de fonte (Passo 2 do saneamento).
 * Renderiza <details> colapsáveis por tipo/capability com:
 *   - seletor de provedor/instância ativa,
 *   - checkboxes das camadas de enriquecimento (HUD_OVERLAYS),
 *   - parâmetros do ui_schema (respeita min/max/pattern),
 *   - badge de estado + proveniência,
 *   - ação "Abrir fonte" (homepage/docs_url do registry) e "Criar instância".
 * Nunca fabrica dado: sem runtime, mostra estado honesto e nenhum traço é desenhado.
 * UMD: instala window.FOTON_SOURCE_CONTROLS; em Node exporta a factory.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FOTON_SOURCE_CONTROLS = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ESC = function (s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  // Mapeia capability → ids de overlay do HUD_OVERLAYS (camadas de enriquecimento).
  var CAP_TO_OVERLAYS = {
    'fires.hotspots': ['fires'],
    'imagery.truecolor': ['clouds', 'radar'],
    'radar.precip': ['radar'],
    'terrain.elevation': ['elev'],
    'wx.winds_aloft': ['wind'],
    'wx.observation': ['metar'],
    'traffic.vectors': ['traffic'],
    'space.tle': [],
    'airquality': [],
    'satellite.catalog': []
  };

  function getCatalog() {
    return (typeof window !== 'undefined' && window.FOTON_SOURCES_CATALOG) || null;
  }
  function getOverlays() {
    var o = (typeof window !== 'undefined' && window.HUD_OVERLAYS) || null;
    return o && typeof o.list === 'function' ? o.list() : [];
  }
  function getOverlayVisible(id) {
    var o = (typeof window !== 'undefined' && window.HUD_OVERLAYS) || null;
    if (!o || typeof o.getState !== 'function') return false;
    var s = o.getState(id);
    return s ? !!s.visible : false;
  }
  function setOverlayVisible(id, on) {
    var o = (typeof window !== 'undefined' && window.HUD_OVERLAYS) || null;
    if (o && typeof o.setVisible === 'function') o.setVisible(id, !!on);
  }
  function getInstances() {
    // Tenta ler instâncias do shell (getSourceInstances) se exposto.
    var g = (typeof window !== 'undefined' && window.FOTON && typeof window.FOTON.get === 'function')
      ? window.FOTON.get('shell-instances') : null;
    if (!g) return [];
    if (typeof g.get === 'function') return g.get();
    if (typeof g === 'function') return g();
    return [];
  }

  function stateLabel(st) {
    var s = String(st || 'awaiting').toLowerCase();
    if (s === 'ok' || s === 'healthy') return { label: 'OK', cls: 'ok' };
    if (s === 'degraded' || s === 'stale') return { label: 'DEGRADADO', cls: 'warn' };
    if (s === 'exhausted' || s === 'auth-required' || s === 'auth_required') return { label: 'AUTH', cls: 'crit' };
    if (s === 'circuit_open' || s === 'circuit-open') return { label: 'CIRCUITO', cls: 'crit' };
    if (s === 'offline' || s === 'error' || s === 'unavailable') return { label: 'OFFLINE', cls: 'crit' };
    if (s === 'disabled') return { label: 'DESLIG.', cls: 'off' };
    if (s === 'declarado_sem_runtime') return { label: 'SEM INSTÂNCIA', cls: 'off' };
    if (s === 'deferida') return { label: 'DEFERIDA', cls: 'off' };
    return { label: 'AGUARDANDO', cls: 'off' };
  }

  // Agrupa fontes do catálogo por type_id (ou id quando não há type_id).
  function groupByType(sources) {
    var map = {};
    (sources || []).forEach(function (src) {
      var key = src.type_id || src.id;
      if (!map[key]) map[key] = [];
      map[key].push(src);
    });
    return map;
  }

  function renderSourceControls(container) {
    if (!container) return;
    var cat = getCatalog();
    var sources = cat && cat.sources ? cat.sources : [];
    var groups = groupByType(sources);
    var overlays = getOverlays();
    var overlayById = {};
    overlays.forEach(function (o) { overlayById[o.id] = o; });

    var html = '<div class="sc-title">Fontes por tipo</div>' +
      '<button class="sc-close" id="scClose" aria-label="Fechar controles de fonte">×</button>';

    var keys = Object.keys(groups).sort();
    if (keys.length === 0) {
      html += '<div class="sc-hint">Nenhuma fonte declarada no catálogo.</div>';
    } else {
      keys.forEach(function (key) {
        var items = groups[key];
        var first = items[0];
        var cap = first.capability || key;
        var label = first.label || key;
        var contract = first.contract || '-';
        var overlayIds = CAP_TO_OVERLAYS[cap] || [];
        var anyVisible = overlayIds.some(function (oid) { return getOverlayVisible(oid); });

        // Estado agregado do grupo: pior estado entre as instâncias/fonts do grupo.
        var worst = 'ok';
        var rank = { ok: 0, awaiting: 1, degradado: 2, auth_required: 3, offline: 3, disabled: 3, 'declarado_sem_runtime': 3, deferida: 1 };
        items.forEach(function (it) {
          var st = it.state || 'awaiting';
          var r = rank[st] !== undefined ? rank[st] : 1;
          var wr = rank[worst] !== undefined ? rank[worst] : 1;
          if (r > wr) worst = st;
        });
        var badge = stateLabel(worst);

        html += '<div class="sc-group">' +
          '<summary>' +
          '<span class="sc-group-title">' + ESC(label) + '</span>' +
          '<span class="sc-group-sub">' + ESC(cap) + ' · contrato ' + ESC(contract) + '</span>' +
          '<span class="sc-state ' + badge.cls + '">' + badge.label + '</span>' +
          '</summary>' +
          '<div class="sc-body">';

        // Provedor / instância ativa (seletor simples entre as fontes do grupo).
        html += '<div class="sc-row">' +
          '<label>Provedor</label>' +
          '<select class="sc-select" data-group="' + ESC(key) + '">' +
          items.map(function (it) {
            var sel = (it.instance_id || it.id) === (first.instance_id || first.id) ? 'selected' : '';
            return '<option value="' + ESC(it.id) + '" ' + sel + '>' + ESC(it.label || it.id) + '</option>';
          }).join('') +
          '</select>' +
          '</div>';

        // Camadas de enriquecimento associadas a este tipo.
        if (overlayIds.length) {
          html += '<div class="sc-row" style="flex-wrap:wrap">' +
            '<label style="flex:none">Camadas</label>' +
            overlayIds.map(function (oid) {
              var ov = overlayById[oid] || {};
              var checked = getOverlayVisible(oid) ? 'checked' : '';
              return '<label style="display:flex;align-items:center;gap:4px;font-size:9px;color:var(--txt-2);cursor:pointer;margin:0">' +
                '<input type="checkbox" data-overlay="' + ESC(oid) + '" data-group="' + ESC(key) + '" ' + checked + ' style="accent-color:var(--cyan)">' +
                '<span>' + ESC(ov.title || oid) + '</span>' +
                '</label>';
            }).join('') +
            '</div>';
        }

        // Parâmetros do ui_schema (da primeira fonte do grupo).
        var ui = first.ui_schema || [];
        if (ui.length) {
          html += '<div class="sc-row" style="flex-wrap:wrap"><label style="flex:none">Parâmetros</label></div>';
          ui.forEach(function (f) {
            if (!f || !f.key) return;
            var dv = f.defaultValue !== undefined ? f.defaultValue : '';
            var attrs = '';
            if (f.min !== undefined) attrs += ' min="' + ESC(f.min) + '"';
            if (f.max !== undefined) attrs += ' max="' + ESC(f.max) + '"';
            if (f.pattern) attrs += ' pattern="' + ESC(f.pattern) + '"';
            html += '<div class="sc-row">' +
              '<label title="' + ESC(f.hint || '') + '">' + ESC(f.label || f.key) + '</label>' +
              '<input class="sc-field" type="' + (f.type === 'number' ? 'number' : 'text') + '" ' +
              'data-param="' + ESC(f.key) + '" data-group="' + ESC(key) + '" ' +
              'value="' + ESC(dv) + '" ' + attrs + '>' +
              '</div>';
          });
        }

        // Link para a fonte real + CTA de instância.
        var homepage = first.homepage || first.docs_url || null;
        html += '<div class="sc-actions">';
        if (homepage) {
          html += '<a class="sc-link" href="' + ESC(homepage) + '" target="_blank" rel="noopener">Abrir fonte · ' + ESC(first.label || key) + '</a>';
        } else {
          html += '<span class="sc-link none">Sem link declarado</span>';
        }
        html += '<button class="sc-btn primary" data-create="' + ESC(key) + '">Criar instância</button>' +
          '</div>' +
          '<div class="sc-hint">' + (first.deferred ? 'Fonte diferida — sem runtime implementado.' :
            (badge.cls === 'off' ? 'Sem instância configurada. Crie uma para ativar a camada.' : 'Instância ativa.')) + '</div>' +
          '</div></div>';
      });
    }

    container.innerHTML = html;

    // Wiring de eventos.
    container.querySelectorAll('select[data-group]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var gid = sel.getAttribute('data-group');
        var vid = sel.value;
        // Seleção de provedor: apenas UI local; a aplicação de config usa POST /config/{id} no shell.
      });
    });

    container.querySelectorAll('input[data-overlay]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        setOverlayVisible(cb.getAttribute('data-overlay'), cb.checked);
      });
    });

    container.querySelectorAll('input[data-param]').forEach(function (input) {
      input.addEventListener('change', function () {
        // Persistência dos parâmetros cabe ao shell (POST /config/{id}); aqui apenas marca UI.
      });
    });

    container.querySelectorAll('button[data-create]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-create');
        var shell = (typeof window !== 'undefined' && window.FOTON && typeof window.FOTON.get === 'function')
          ? window.FOTON.get('shell') : null;
        if (shell && typeof shell.createSourceInstance === 'function') {
          shell.createSourceInstance(key);
        } else {
          // Fallback: instrução para o usuário configurar via source-kernel.
          alert('Criação de instância: configure via source-kernel (POST /config/{id}) ou painel Fontes & Saúde.');
        }
      });
    });

    container.querySelector('#scClose')?.addEventListener('click', function () {
      container.parentElement.classList.remove('open');
    });
  }

  return {
    render: renderSourceControls,
    toggle: function (host) {
      if (!host) return;
      var open = host.classList.toggle('open');
      return open;
    },
    getOverlayVisible: getOverlayVisible,
    setOverlayVisible: setOverlayVisible
  };
});
