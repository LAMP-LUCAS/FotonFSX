# Runbook — Cotas / Exaustão / Degradação

## Sinais
- `quota.event.v1` com `kind=exhausted` ou `warn`: cota no limite.
- `sources.health.v1` com `state=exhausted|auth-required|degraded|stale|offline`.
- Proveniência no frame: `stale:true`, `latency_class`, `degraded:true`.

## Resposta esperada (automática)
1. Kernel tenta próxima fonte da cadeia (failover).
2. Se cache existe: serve stale + revalida async (stale-while-revalidate).
3. Se sem cache e sem fonte: `data:null` + notificação honesta (nunca dado fabricado).

## Ação do operador
- `exhausted` em fonte anon com auth disponível: cadastrar chave/OAuth (Fase B, painel Fontes).
- `auth-required`: validar chave/credencial no vault.
- `stale` persistente: verificar rede/fonte; breaker abre por 60s após 5 falhas/60s.
- `offline` (SDR local): esperado sem hardware; não é erro.

## Observabilidade
- Contadores/quota: SQLite do kernel (`quota_counters`).
- Cache: SQLite do kernel (`cache_entries`).
- Logs: sem segredos (redação obrigatória; rodar `node source-kernel/scripts/secret-scan.mjs`).

## Rollback
Ver `docs/source-kernel/rollback.md`. Rollback = `git revert` do commit da fase inteira.
