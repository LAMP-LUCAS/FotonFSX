/*
 * util.js — utilitários compartilhados do kneeboard (FATIA 1 / Lane B).
 *
 * Sem dependência de framework: só DOM, tempo e geografia.
 * Carregado antes de registry.js, feed.js e dos painéis.
 */
(function () {
  'use strict';

  var KB = window.HUD_KNEEBOARD = window.HUD_KNEEBOARD || {};

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function ns(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) node.setAttribute(k, attrs[k]);
      }
    }
    return node;
  }

  function setText(node, text) {
    if (node) node.textContent = text === undefined || text === null ? '' : String(text);
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function isArr(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function asArray(value) {
    if (!value) return [];
    return isArr(value) ? value : [value];
  }

  /*
   * parseTime aceita:
   *  - epoch em segundos (10 dígitos) ou milissegundos (13 dígitos)
   *  - string numérica (idem)
   *  - ISO-8601 com ou sem timezone (sem TZ assume UTC)
   *  - "YYYY-MM-DD HH:MM[:SS]"
   * Retorna epoch em ms ou null. Nunca inventa data.
   */
  function parseTime(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') {
      if (!isFinite(value) || value <= 0) return null;
      return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
    }
    if (typeof value !== 'string') return null;
    var s = value.trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) {
      var n = Number(s);
      if (!isFinite(n) || n <= 0) return null;
      return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
    }
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) {
      s = s.replace(' ', 'T');
      if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z';
    }
    var t = Date.parse(s);
    return isFinite(t) ? t : null;
  }

  function fmtAge(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return 'idade desconhecida';
    if (ms < 0) ms = 0;
    if (ms < 5000) return 'agora';
    if (ms < 60000) return 'há ' + Math.round(ms / 1000) + 's';
    if (ms < 3600000) return 'há ' + Math.round(ms / 60000) + 'min';
    if (ms < 86400000) return 'há ' + Math.round(ms / 3600000) + 'h';
    return 'há ' + Math.round(ms / 86400000) + 'd';
  }

  function fmtClock(ts) {
    if (ts === null || ts === undefined) return '--:--Z';
    var d = new Date(ts);
    if (!isFinite(d.getTime())) return '--:--Z';
    function pad(v) { return v < 10 ? '0' + v : String(v); }
    return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + 'Z';
  }

  function haversineNm(a, b) {
    if (!a || !b) return null;
    if (typeof a.lat !== 'number' || typeof a.lon !== 'number') return null;
    if (typeof b.lat !== 'number' || typeof b.lon !== 'number') return null;
    var R_NM = 3440.065;
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLon = (b.lon - a.lon) * toRad;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * s2 * s2;
    var c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    return R_NM * c;
  }

  function fmtNum(value, digits) {
    if (typeof value !== 'number' || !isFinite(value)) return '--';
    var d = typeof digits === 'number' ? digits : 0;
    return value.toFixed(d);
  }

  function fmtInt(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '--';
    return String(Math.round(value));
  }

  function isHttpUrl(url) {
    return typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim());
  }

  /*
   * flagsDegraded reconhece o vocabulário de degradação que Lane A pode
   * publicar. Se o contrato não disser nada, o painel decide pela idade.
   */
  function flagsDegraded(payload) {
    if (!payload || typeof payload !== 'object') return null;
    if (payload.degraded === true) return payload.reason || payload.reason_code || 'serviço marcou o contrato como degradado';
    if (payload.stale === true) return payload.reason || 'serviço marcou o contrato como obsoleto';
    if (payload.fresh === false) return payload.reason || 'serviço marcou o contrato como não-fresco';
    if (typeof payload.status === 'string') {
      var st = payload.status.toLowerCase();
      if (st === 'degraded' || st === 'stale' || st === 'error' || st === 'down' || st === 'unavailable') {
        return payload.reason || ('serviço reportou status "' + payload.status + '"');
      }
    }
    if (typeof payload.feed_status === 'string') {
      var fs = payload.feed_status.toLowerCase();
      if (fs === 'degraded' || fs === 'stale' || fs === 'down' || fs === 'error') {
        return payload.reason || ('feed reportou "' + payload.feed_status + '"');
      }
    }
    return null;
  }

  function pick(object, keys) {
    if (!object || typeof object !== 'object') return undefined;
    for (var i = 0; i < keys.length; i++) {
      var v = object[keys[i]];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  }

  function coerceNum(value) {
    if (typeof value === 'number') return isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      return isFinite(n) ? n : null;
    }
    return null;
  }

  KB.util = {
    el: el,
    ns: ns,
    setText: setText,
    clear: clear,
    isArr: isArr,
    asArray: asArray,
    parseTime: parseTime,
    fmtAge: fmtAge,
    fmtClock: fmtClock,
    haversineNm: haversineNm,
    fmtNum: fmtNum,
    fmtInt: fmtInt,
    isHttpUrl: isHttpUrl,
    flagsDegraded: flagsDegraded,
    pick: pick,
    coerceNum: coerceNum
  };
})();
