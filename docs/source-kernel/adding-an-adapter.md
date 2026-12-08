# Adicionando um adapter (contrato do kernel)

## Regra
Adapter = **fetch + normalize + probe**. Proibido reimplementar cota/cache/breaker/auth/backoff/coalesce/proveniência.

## Passos
1. Adicionar/ajustar fonte no `source-kernel/registry/sources.yaml` (SSOT). Nenhum endpoint/quota/TTL hardcoded no código.
2. Se quota não observável, manter `quota.source: verify` e registrar lacuna.
3. Criar `source-kernel/src/adapters/<id>.mjs` exportando:
   - `id` (igual ao registry)
   - `capability`
   - `fetchNormalize({ sourceDef, req, registry }) -> { ok, data, quality?, note? } | { ok:false, status?, error }`
   - `probe({ sourceDef }) -> { ok, status }`
4. Reusar normalizador compartilhado quando existir (ex.: readsb). Não duplicar mapeamento.
5. Criar fixture em `source-kernel/fixtures/` (captura real Gate 0 / contrato de erro sem chave).
6. Criar teste unitário/contract contra fixture (sem rede).
7. Registrar adapter no bootstrap (`src/index.mjs` / serviço).
8. Rodar: `node --test source-kernel/tests/*.test.mjs`, `node source-kernel/scripts/registry-lint.mjs`, `node source-kernel/scripts/secret-scan.mjs`.

## Checklist de aceite
- [ ] Zero segredo no código/log/fixture.
- [ ] Normalização não fabrica dado ausente (null/omitido, nunca valor inventado).
- [ ] Proveniência vem do kernel/registry (latency_class correto, inclusive `model` quando aplicável).
- [ ] 401/403/429 tratados pelo kernel (adapter só retorna status/erro).
- [ ] Teste de caos cobre 429/401/5xx/timeout/stale/parcial.
