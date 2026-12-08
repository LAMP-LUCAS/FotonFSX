# source-kernel — Arquitetura (Fase A)

## Papel
O `source-kernel` é o **único** lugar que faz: cota, cache, breaker, backoff, Retry-After, coalescing, proveniência e seleção de cadeia. Adapters só fazem `fetch + normalize + probe`.

## Fluxo
1. `resolveCapability(capabilityId, req)` consulta a cadeia no `registry/sources.yaml` (SSOT).
2. Para cada fonte (em ordem): breaker permite? cota permite? cache fresh? stale-while-revalidate? senão fetch.
3. Adapter retorna dado normalizado ou erro. Kernel aplica breaker/backoff/quota/cache/proveniência.
4. Em falha: tenta próxima fonte da cadeia. Se houver cache stale, serve stale com `stale:true`.
5. Sem fonte e sem cache: retorna `ok:false, data:null` + proveniência degradada (honesto, sem fabricar).
6. Emite `sources.health.v1` e `quota.event.v1` (validados antes de publicar).

## Módulos (Fase A)
- `src/registry.mjs` — carrega SSOT YAML.
- `src/quota.mjs` — token bucket / contador por fonte+credencial (SQLite quando disponível; fallback memória).
- `src/breaker.mjs` — breaker (5 falhas/60s, open 60s, half-open probe) + backoff com jitter/Retry-After.
- `src/cache.mjs` — cache LRU + SQLite TTL + stale-while-revalidate.
- `src/coalesce.mjs` — coalescing por chave (janela lógica).
- `src/provenance.mjs` — proveniência (`source, latency_class, age_s, license, quality, stale`).
- `src/normalize.mjs` — normalizadores puros (readsb compartilhado, AWC METAR).
- `src/health.mjs` — contratos `sources.health.v1` / `quota.event.v1` + validação.
- `src/kernel.mjs` — orquestrador de cadeia.
- `src/adapters/*.mjs` — adapters (somente fetch/normalize/probe).

## Contratos
- `contracts/sources.health.v1.json` (+ example)
- `contracts/quota.event.v1.json` (+ example)

## Estado / premissas
- P1 (kernel como serviço próprio): implementado como módulo Node ESM em `source-kernel/` (processo próprio a integrar no stack). 
- P2 (SQLite + keychain fallback cifrado): SQLite usado quando `better-sqlite3` disponível; fallback memória. Vault/keychain = Fase B.
- Gate 0 parcial: ver `docs/source-kernel/drift-report.md`.

## Fora do escopo da Fase A
Auth/vault, UI painel Fontes, adapters B/C/D/E, publicação WS no relay (hook `emit` pronto), validação JSON Schema completa em runtime via Ajv.
