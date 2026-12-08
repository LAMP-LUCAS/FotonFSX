/* source-audit.js - auditoria de payload com redacao deterministica.
 * UMD: funciona em <script> (window.FOTON_SOURCE_AUDIT) e em node --test.
 * Nenhuma chave, token ou segredo deve sair daqui em claro.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FOTON_SOURCE_AUDIT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var REDACTED = '[REDACTED]';
  var SECRET_KEY = /(api[_-]?key|apikey|secret|token|passwd|password|pwd|authorization|credential|private[_-]?key|client[_-]?secret|map[_-]?key|access[_-]?key|session|cookie|jwt|bearer|secretref)/i;
  var URL_SECRET = /([?&](?:api[_-]?key|apikey|key|token|access[_-]?token|secret|client[_-]?secret|map[_-]?key|password|pwd)=)([^&#\s]+)/gi;
  var INLINE_SECRET = /("(?:api[_-]?key|apikey|key|token|secret|client[_-]?secret|map[_-]?key|password|authorization)"\s*:\s*")[^"]*(")/gi;
  var BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
  var JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\b/g;
  var VENDOR_TOKEN = /\b(?:sk|pk|ghp|gho|glpat|xox[baprs])[-_][A-Za-z0-9_-]{12,}\b/gi;
  var LONG_HEX = /\b[A-Fa-f0-9]{40,}\b/g;

  function isSecretKey(key) {
    var k = String(key == null ? '' : key);
    return SECRET_KEY.test(k) || k === 'key' || k === 'k';
  }

  /* Redacao dentro de strings (URLs com apikey=, Bearer..., JWT, tokens conhecidos). */
  function redactString(value) {
    if (typeof value !== 'string') return value;
    var s = value;
    s = s.replace(URL_SECRET, function (all, prefix) { return prefix + REDACTED; });
    s = s.replace(INLINE_SECRET, function (all, a, b) { return a + REDACTED + b; });
    s = s.replace(BEARER, function (all, scheme) { return scheme + ' ' + REDACTED; });
    s = s.replace(JWT, REDACTED);
    s = s.replace(VENDOR_TOKEN, REDACTED);
    s = s.replace(LONG_HEX, REDACTED);
    return s;
  }

  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array(' + v.length + ')';
    return typeof v;
  }

  /* Clonagem profunda com redacao. Preserva numeros/booleanos/null e remove
   * funcoes/objetos nao serializaveis. Nunca altera o payload original. */
  function sanitize(value, depth, seen) {
    depth = depth == null ? 0 : depth;
    seen = seen || new WeakSet();
    if (depth > 12) return '[TRUNCATED_DEPTH]';
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'string') return redactString(value);
    if (typeof value !== 'object') return String(value);
    if (seen.has(value)) return '[CIRCULAR]';
    seen.add(value);
    var out;
    if (Array.isArray(value)) {
      out = value.map(function (item) { return sanitize(item, depth + 1, seen); });
    } else {
      out = Object.create(null);
      Object.keys(value).forEach(function (k) {
        out[k] = isSecretKey(k) ? REDACTED : sanitize(value[k], depth + 1, seen);
      });
    }
    seen['delete'](value);
    return out;
  }

  function unitForKey(key, units) {
    if (units && units[key]) return units[key];
    var k = String(key || '');
    var map = [
      [/_ms$|_latency_ms$/, 'ms'], [/_s$|_age_s$/, 's'], [/_nm$/, 'NM'], [/_kt$/, 'kt'],
      [/_ft$/, 'ft'], [/_hpa$/, 'hPa'], [/_deg$|_dir$/, 'deg'], [/_c$|_temp_c$/, 'C'],
      [/_pct$/, '%'], [/_m$/, 'm'], [/_h$/, 'h']
    ];
    for (var i = 0; i < map.length; i++) if (map[i][0].test(k)) return map[i][1];
    return '';
  }

  function fmtValue(v, maxString) {
    if (v === null) return { value: 'null', truncated: false };
    if (typeof v === 'string') {
      if (v.length > maxString) return { value: v.slice(0, maxString) + ' ... [+' + (v.length - maxString) + ' chars]', truncated: true };
      return { value: v, truncated: false };
    }
    var text = JSON.stringify(v);
    if (text && text.length > maxString) return { value: text.slice(0, maxString) + ' ... [+' + (text.length - maxString) + ' chars]', truncated: true };
    return { value: text == null ? String(v) : text, truncated: false };
  }

  /* Tabela por campo: cada folha do payload vira uma linha auditavel. */
  function auditFields(payload, opts) {
    opts = opts || {};
    var maxString = opts.maxString == null ? 240 : opts.maxString;
    var maxItems = opts.maxItems == null ? 80 : opts.maxItems;
    var units = opts.units || null;
    var rows = [];
    function walk(value, path, depth, parentKey) {
      if (depth > 12) { rows.push({ path: path, type: 'truncated', value: '[TRUNCATED_DEPTH]', unit: '', truncated: true, secret: false }); return; }
      if (Array.isArray(value)) {
        value.slice(0, maxItems).forEach(function (v, i) { walk(v, path + '[' + i + ']', depth + 1, parentKey); });
        if (value.length > maxItems) rows.push({ path: path + '[...]', type: 'array', value: (value.length - maxItems) + ' itens omitidos (tabela)', unit: '', truncated: true, secret: false });
        return;
      }
      if (value && typeof value === 'object') {
        Object.keys(value).forEach(function (k) {
          var secret = isSecretKey(k);
          var next = path ? path + '.' + k : k;
          if (secret) rows.push({ path: next, type: 'string', value: REDACTED, unit: 'secretRef', truncated: false, secret: true });
          else walk(value[k], next, depth + 1, k);
        });
        return;
      }
      var f = fmtValue(value, maxString);
      rows.push({
        path: path || '$',
        type: typeOf(value),
        value: isSecretKey(parentKey) ? REDACTED : f.value,
        unit: unitForKey(parentKey, units),
        truncated: f.truncated,
        secret: isSecretKey(parentKey)
      });
    }
    walk(payload, '', 0, '');
    return rows;
  }

  function maskSecretRef(ref) {
    if (!ref) return 'nao configurado';
    var s = String(ref);
    return 'secretRef:***' + s.slice(-3).replace(/[^A-Za-z0-9_-]/g, '*');
  }

  function sanitizeJson(value) {
    try { return JSON.stringify(sanitize(value), null, 2); }
    catch (e) { return JSON.stringify({ error: 'payload nao serializavel', detail: String(e && e.message || e) }, null, 2); }
  }

  /* Export .json: payload completo sanitizado + metadados rastreaveis. */
  function buildExport(meta, payload, opts) {
    var clean = sanitize(payload);
    var fields = auditFields(clean, opts || {});
    return {
      schema: 'fotonfsx.source.payload.audit.v1',
      version: 1,
      exportedAt: new Date().toISOString(),
      source_id: String(meta.source_id || ''),
      instance_id: String(meta.instance_id || meta.source_id || ''),
      contract: meta.contract || null,
      topic: meta.topic || 'source.payload.v1',
      timestamp: meta.timestamp || null,
      provenance: meta.provenance || null,
      redaction: { policy: 'secret values and secret-bearing keys replaced by ' + REDACTED, rawComplete: true },
      fieldCount: fields.length,
      fields: fields,
      payload: clean
    };
  }

  return {
    REDACTED: REDACTED,
    isSecretKey: isSecretKey,
    redactString: redactString,
    sanitize: sanitize,
    sanitizeJson: sanitizeJson,
    auditFields: auditFields,
    maskSecretRef: maskSecretRef,
    buildExport: buildExport,
    unitForKey: unitForKey
  };
});
