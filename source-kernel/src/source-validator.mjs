/**
 * source-validator.mjs — Validador de fontes (Fase E, Lane K).
 *
 * Para cada source ATIVA do registry/sources.yaml:
 *   (a) lê o probe_status documentado (histórico no registry);
 *   (b) executa 1 probe barato real por source, com orçamento de no máximo
 *       2 chamadas por minuto por source (respeita Q7: 1 probe por fonte +
 *       limite de 2 chamadas/minuto; nunca excede rate limits de fontes
 *       externas gratuitas).
 *
 * Gera um PARECER HONESTO por fonte (o que a fonte respondeu, quando, estado,
 * rate limit restante, latência) e publica contratos `source.probe.v1` via
 * `emit`. Nunca fabrica dado: fontes sem endpoint/runtime aparecem como
 * `declarado_sem_runtime`, sem corpo de resposta inventado.
 *
 * O módulo NÃO faz rede quando `offline === true` e nunca lança erro fatal.
 */
import { isoNow } from './util.mjs';
import { buildProbeContract } from './contracts.mjs';
import { prepareRequest } from './adapters/generic.mjs';
import { buildTypes, defaultEnabledFor } from './catalog.mjs';
import { sanitizeForPublish } from './vault.mjs';

const CALL_WINDOW_MS = 60 * 1000;
const MAX_CALLS_PER_WINDOW = 2;
const DEFAULT_BUDGET_MS = 2500;

function stateFromStatus(status) {
  if (status === 429) return 'exhausted';
  if (status === 401 || status === 403) return 'auth_required';
  return 'error';
}

function headerGet(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    return headers.get(name) || headers.get(name.toLowerCase()) || null;
  }
  const lc = {};
  for (const [k, v] of Object.entries(headers || {})) lc[String(k).toLowerCase()] = v;
  return lc[String(name).toLowerCase()] ?? null;
}

async function fetchWithTimeout(fetchImpl, url, headers, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(100, timeoutMs));
  try {
    return await fetchImpl(url, { method: 'GET', headers, signal: ctrl.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

async function readResponseBody(res) {
  const ctype = String(headerGet(res.headers, 'content-type') || '');
  if (/json/.test(ctype)) return { kind: 'json', body: await res.json() };
  if (/text|xml|csv/.test(ctype)) return { kind: 'text', body: await res.text() };
  const buf = await res.arrayBuffer();
  return { kind: 'binary', body: { byte_length: buf.byteLength, content_type: ctype || null } };
}

function summarizeResponse(probeResult) {
  // O que a fonte respondeu: resumo sanitizado do corpo real, sem fabricar.
  if (probeResult.declared_sem_runtime) return null;
  if (probeResult.offline) return 'modo offline: nenhuma chamada de rede tentada';
  if (probeResult.status == null) return probeResult.reason || 'sem resposta';
  let body = '';
  try {
    const raw = probeResult.body;
    if (raw == null) body = '';
    else if (typeof raw === 'string') body = raw;
    else if (raw && typeof raw.byte_length === 'number') {
      body = `[binário ${raw.byte_length} bytes${raw.content_type ? ' ' + raw.content_type : ''}]`;
    } else body = JSON.stringify(raw);
  } catch {
    body = '[corpo não serializável]';
  }
  const clean = sanitizeForPublish(body).value;
  return `HTTP ${probeResult.status} ${clean.slice(0, 600)}${clean.length > 600 ? '...' : ''}`.trim();
}

export class SourceValidator {
  constructor({ registry, fetch = null, emit = null, offline = false, budgetMs = null, log = console } = {}) {
    if (!registry || !Array.isArray(registry.sources)) throw new Error('registry com sources é obrigatório');
    this.registry = registry;
    this.types = buildTypes(registry);
    this.fetch = fetch || globalThis.fetch;
    this.emit = emit;
    this.offline = !!offline;
    this.budgetMs = Number(budgetMs) || DEFAULT_BUDGET_MS;
    this.log = log;
    // orçamento: carimhos de chamada por source na janela de 1 minuto
    this._calls = new Map();
    this._lastReport = null;
  }

  /** Último parecer produzido para uma source. */
  parecerFor(sourceId) {
    if (!this._lastReport) return null;
    return this._lastReport.sources.find((s) => s.sourceId === sourceId) || null;
  }

  /** Mapa sourceId -> enabled padrão (subset funcional). */
  enabledDefaults() {
    const out = new Map();
    for (const src of this.registry.sources) {
      const type = this.types.get(src.id);
      out.set(src.id, defaultEnabledFor(src, { runtime: type ? type.runtime : runtimeForFallback(src), deferred: false }));
    }
    return out;
  }

  /** Executa a validação de todas as sources ativas e publica source.probe.v1. */
  async validateAll() {
    const results = [];
    const started = Date.now();
    for (const src of this.registry.sources) {
      try {
        const parecer = await this._probeOne(src);
        results.push(parecer);
      } catch (err) {
        // nunca derruba a varredura: estado honesto de erro
        results.push({
          sourceId: src.id,
          timestamp: isoNow(),
          status_code: null,
          rate_limit_remaining: null,
          resposta: null,
          latency_ms: null,
          state: 'error',
          reason: String(err?.message || err),
          parecer: `source ${src.id}: erro ao validar — ${String(err?.message || err)}`,
          offline: this.offline,
          declared_sem_runtime: false,
          documented_probe_status: src.probe_status || null,
        });
      }
    }
    const deferred = (this.registry.deferred || []).map((d) => d.id);
    const report = {
      updatedAt: isoNow(),
      probe_round: this.registry.probe_round || null,
      total: results.length,
      deferred,
      enabled: results.filter((r) => r.state === 'ok').length,
      disabled: results.filter((r) => r.state !== 'ok').length,
      sources: results,
    };
    this._lastReport = report;
    if (this.emit) {
      for (const r of results) {
        try { this.emit(this._toContract(r)); } catch (e) { this.log.warn?.('[source-validator] emit falhou', String(e?.message || e)); }
      }
    }
    this.log.info?.(`[source-validator] validadas ${results.length} sources (ok=${report.enabled}, disabled=${report.disabled}) em ${Date.now() - started}ms`);
    return report;
  }

  /** Probe barato de uma única source. Respeita o orçamento de 2 chamadas/minuto. */
  async _probeOne(src) {
    const sourceId = src.id;
    const now = Date.now();
    const times = (this._calls.get(sourceId) || []).filter((t) => now - t < CALL_WINDOW_MS);
    if (times.length >= MAX_CALLS_PER_WINDOW) {
      return this._parecer(src, {
        ok: false, state: 'exhausted', status: null, reason: 'orçamento de 2 chamadas/minuto esgotado para esta source',
        latency_ms: null, body: null, headers: {},
      });
    }
    times.push(now);
    this._calls.set(sourceId, times);

    const type = this.types.get(sourceId) || null;
    let probeResult;
    try {
      const prep = prepareRequest(type || src, {}, { vault: null, offline: this.offline, probe: true, bearer: null });
      if (!prep.ok) {
        probeResult = {
          ok: false, state: prep.state, status: null, reason: prep.reason, latency_ms: 0,
          body: null, headers: {}, url: prep.url || null,
          declared_sem_runtime: prep.state === 'declarado_sem_runtime',
          offline: prep.state === 'offline',
        };
      } else {
        const t0 = Date.now();
        const res = await fetchWithTimeout(this.fetch, prep.url, prep.headers, this.budgetMs);
        const latencyMs = Date.now() - t0;
        const { kind, body } = await readResponseBody(res);
        const headers = {};
        for (const k of ['x-rate-limit-remaining', 'x-ratelimit-remaining', 'retry-after']) {
          const v = headerGet(res.headers, k);
          if (v) headers[k] = v;
        }
        probeResult = {
          ok: res.ok, status: res.status, state: res.ok ? 'ok' : stateFromStatus(res.status),
          reason: res.ok ? null : `HTTP ${res.status}`, latency_ms: latencyMs,
          body, kind, headers, url: prep.url,
        };
      }
    } catch (err) {
      probeResult = { ok: false, state: 'error', status: null, reason: String(err?.message || err), latency_ms: null, body: null, headers: {} };
    }
    return this._parecer(src, probeResult);
  }

  _parecer(src, probeResult) {
    const ts = isoNow();
    const remainingRaw = probeResult.headers?.['x-rate-limit-remaining'] ?? probeResult.headers?.['x-ratelimit-remaining'] ?? null;
    const rateLimitRemaining = remainingRaw == null ? null : Number(remainingRaw);
    const resposta = summarizeResponse(probeResult);
    const estado = probeResult.state;
    const lat = probeResult.latency_ms ?? null;
    const documented = src.probe_status || null;
    const partes = [];
    if (documented) {
      partes.push(`histórico registry (${documented.date || 'data não informada'}): status ${documented.status} — ${documented.result || 'sem resultado'}`);
    } else {
      partes.push('histórico registry: sem probe_status documentado');
    }
    if (probeResult.declared_sem_runtime) {
      partes.push('sem runtime executável: estado honesto declarado_sem_runtime, nenhum dado fabricado');
    } else if (probeResult.offline) {
      partes.push('modo offline: nenhuma chamada de rede tentada');
    } else if (probeResult.status == null) {
      partes.push(`probe não executado: ${probeResult.reason || 'sem resposta'}`);
    } else {
      partes.push(`probe real: HTTP ${probeResult.status} em ${lat ?? '—'}ms`);
    }
    partes.push(`rate limit restante: ${rateLimitRemaining != null ? rateLimitRemaining : 'não informado pela fonte'}`);
    return {
      sourceId: src.id,
      timestamp: ts,
      status_code: probeResult.status ?? null,
      rate_limit_remaining: rateLimitRemaining,
      resposta,
      latency_ms: lat,
      state: estado,
      reason: probeResult.reason || null,
      parecer: partes.join('. ') + '.',
      offline: !!probeResult.offline,
      declared_sem_runtime: !!probeResult.declared_sem_runtime,
      documented_probe_status: documented,
      url: probeResult.url || null,
    };
  }

  _toContract(r) {
    const type = this.types.get(r.sourceId) || {};
    const instance = { instance_id: r.sourceId, type_id: r.sourceId };
    const result = {
      ok: r.state === 'ok', state: r.state, status: r.status_code, latency_ms: r.latency_ms,
      reason: r.reason, declared_sem_runtime: !!r.declared_sem_runtime, offline: !!r.offline,
    };
    return buildProbeContract({
      instance, type, result, offline: !!r.offline, budgetMs: this.budgetMs,
      rateLimitRemaining: r.rate_limit_remaining, resposta: r.resposta, parecer: r.parecer, timestamp: r.timestamp,
    });
  }
}

/** Runtime de uma source a partir da declaração crua (usa quando não há catálogo). */
export function runtimeForFallback(def) {
  const ep = def?.endpoint || def?.catalog_endpoint || def?.tile_template;
  if (!ep) return 'none';
  if (/^file:/i.test(ep)) return 'file';
  if (def?.tile_template) return 'tile';
  if (/^https?:\/\//i.test(ep)) return 'http';
  return 'none';
}
