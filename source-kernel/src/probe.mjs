/**
 * probe.mjs — probe REAL read-only por instância, com timeout/budget.
 * Em modo offline NENHUMA chamada de rede é tentada. Nunca lança fatal.
 */
import { buildProbeContract } from './contracts.mjs';

export async function probeInstance({ instance, type, adapter = null, emit = null, offline = false, vault = null, budgetMs = null } = {}) {
  if (!instance || !type) throw new Error('instance e type obrigatórios');
  const budget = Number(budgetMs) || type.probe?.budget_ms || 2500;
  let result;
  try {
    if (!adapter) {
      result = { ok: false, state: 'declarado_sem_runtime', status: null, reason: 'sem adapter runtime para este tipo', declared_sem_runtime: true, latency_ms: 0 };
    } else {
      result = await adapter.probe({ instance, sourceDef: type, req: {}, offline, budgetMs: budget });
    }
  } catch (err) {
    result = { ok: false, state: 'error', status: null, reason: String(err?.message || err), latency_ms: null };
  }
  if (!result || typeof result !== 'object') result = { ok: false, state: 'error', reason: 'probe sem resultado' };
  const contract = buildProbeContract({ instance, type, result, offline, budgetMs: budget, vault });
  try { emit?.(contract); } catch { /* emissão nunca derruba o probe */ }
  return contract;
}

/** Varre todas as instâncias; orçamento total evita tempestade de rede. */
export async function probeAll({ instances = [], types = new Map(), adapters = new Map(), emit = null, offline = false, vault = null, budgetMs = null, overallBudgetMs = 30000 } = {}) {
  const results = [];
  const t0 = Date.now();
  for (const instance of instances) {
    const type = types.get(instance.type_id) || null;
    if (Date.now() - t0 > overallBudgetMs) {
      const contract = buildProbeContract({
        instance, type,
        result: { ok: false, state: 'error', reason: 'budget global esgotado; probe não executado', latency_ms: null },
        offline, budgetMs: budgetMs || 2500, vault,
      });
      try { emit?.(contract); } catch {}
      results.push(contract);
      continue;
    }
    results.push(await probeInstance({ instance, type, adapter: adapters.get(instance.type_id) || null, emit, offline, vault, budgetMs }));
  }
  return results;
}
