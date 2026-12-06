/*
 * core.js — espinha dorsal do companion-hud (F0).
 *
 * Runtime mínimo, sem framework e sem bundler (orçamento de RAM da Onda 0):
 *   - registro/injeção de dependências (register/get/use)
 *   - barramento de eventos (on/off/emit)
 *   - contrato de componente view -> render (component)
 *   - binding declarativo de ações (action/bindActions via data-action)
 *
 * Os módulos legados continuam expondo window.HUD_WS/HUD_MAP/HUD_KNEEBOARD por
 * compatibilidade; o FOTON é a superfície canônica a partir daqui.
 */
(function () {
  'use strict';

  var FOTON = window.FOTON = window.FOTON || {};
  var modules = Object.create(null);
  var actions = Object.create(null);
  var events = Object.create(null);

  FOTON.version = '1.0.0';

  /* ---- registro / injeção ------------------------------------------------ */
  FOTON.register = function (name, api) {
    if (typeof name !== 'string' || !name) throw new Error('[FOTON] register exige nome');
    if (!api || typeof api !== 'object') throw new Error('[FOTON] register exige API objeto: ' + name);
    if (modules[name]) console.warn('[FOTON] módulo "' + name + '" substituído');
    modules[name] = api;
    return api;
  };

  FOTON.get = function (name) {
    return modules[name] || null;
  };

  FOTON.use = function (names, fn) {
    var missing = names.filter(function (name) { return !modules[name]; });
    if (missing.length) {
      console.error('[FOTON] dependências ausentes: ' + missing.join(', '));
      return false;
    }
    fn.apply(null, names.map(function (name) { return modules[name]; }));
    return true;
  };

  /* ---- barramento de eventos -------------------------------------------- */
  FOTON.on = function (event, cb) {
    if (typeof cb !== 'function') return function () {};
    (events[event] || (events[event] = [])).push(cb);
    return function () { FOTON.off(event, cb); };
  };

  FOTON.off = function (event, cb) {
    var list = events[event];
    if (!list) return;
    var index = list.indexOf(cb);
    if (index >= 0) list.splice(index, 1);
  };

  FOTON.emit = function (event, payload) {
    var list = (events[event] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](payload);
      } catch (e) {
        console.error('[FOTON] listener falhou em "' + event + '":', e);
      }
    }
  };

  /* ---- contrato de componente ------------------------------------------- */
  /*
   * Todo componente expõe computeView(ctx) -> {status, reason, meta, data}
   * e render(view, ctx). O status é sempre ok | degraded | absent — o mesmo
   * vocabulário do kneeboard — para que N1 e N2 não falem línguas diferentes.
   */
  FOTON.component = function (spec) {
    if (!spec || typeof spec !== 'object') throw new Error('[FOTON] component exige objeto');
    if (typeof spec.id !== 'string' || !spec.id) throw new Error('[FOTON] component exige id');
    if (typeof spec.computeView !== 'function') throw new Error('[FOTON] component exige computeView: ' + spec.id);
    if (typeof spec.render !== 'function') throw new Error('[FOTON] component exige render: ' + spec.id);
    spec.contract = 'view-render/v1';
    return spec;
  };

  FOTON.normalizeView = function (view) {
    if (!view || typeof view !== 'object') {
      return { status: 'absent', reason: 'componente não retornou estado', meta: '', data: null };
    }
    var status = view.status;
    if (status !== 'ok' && status !== 'degraded' && status !== 'absent') status = 'absent';
    return {
      status: status,
      reason: view.reason || null,
      meta: view.meta || '',
      data: view.data || null
    };
  };

  /* ---- ações declarativas ----------------------------------------------- */
  FOTON.action = function (name, handler) {
    if (typeof name !== 'string' || typeof handler !== 'function') {
      throw new Error('[FOTON] action exige nome e handler');
    }
    actions[name] = handler;
    return handler;
  };

  FOTON.bindActions = function (root) {
    root = root || document;
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    var nodes = root.querySelectorAll('[data-action]');
    var count = 0;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.getAttribute('data-action-bound') === '1') continue;
      node.setAttribute('data-action-bound', '1');
      (function (target) {
        target.addEventListener('click', function (event) {
          var name = target.getAttribute('data-action');
          var arg = target.getAttribute('data-action-arg');
          var handler = actions[name];
          if (!handler) {
            console.error('[FOTON] ação "' + name + '" não registrada');
            return;
          }
          try {
            handler(arg, target, event);
          } catch (e) {
            console.error('[FOTON] ação "' + name + '" falhou:', e);
          }
        });
      })(node);
      count++;
    }
    return count;
  };

  /* ---- ciclo de vida ---------------------------------------------------- */
  FOTON.ready = function (fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  };
})();
