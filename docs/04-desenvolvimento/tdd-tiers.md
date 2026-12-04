# Estratégia de TDD em Tiers (`T0`–`T3`)

Para manter velocidade de desenvolvimento sem depender do FSX aberto (`P1`) e evitar loops infinitos com o simulador real (`R04`), os testes são divididos em **4 tiers**:

---

## Tier 0 (`T0`) — Contratos e Unidade Pura
- **O que testa:** Validação de `contracts/*.json` contra `contracts/examples/*.json` via `jsonschema` Draft 2020-12 + testes unitários isolados sem I/O de rede ou SimConnect.
- **Quando roda:** A cada commit / `just check`.
- **Tempo alvo:** `< 5 s`.

## Tier 1 (`T1`) — Integração Local (WebSocket / Mock / Thresholds)
- **O que testa:** Taxa de publicação (`A01`: 2 Hz), latência bridge→HUD (`A02`: `< 500 ms`), limiares de VAS (`A03-monitor`: `3.4 / 3.6 GiB`), orçamento de RAM (`A04`), usando `seed-wave0.jsonl` ou mocks locais.
- **Quando roda:** `just wave-check` e CI local.
- **Tempo alvo:** `< 30 s`.

## Tier 2 (`T2`) — Replay Completo (`sim-mock`, Onda 1+)
- **O que testa:** Reprodução integral de voos gravados em `.jsonl` contra todos os consumidores (`companion-hud`, `vas-guardian`, `radio-svc`), validando zero regressão sem abrir o FSX.
- **Quando roda:** Sob demanda e antes de fechar waves a partir da Onda 1.

## Tier 3 (`T3`) — Voo Real no FSX:SE (Manual)
- **O que testa:** Conexão real com `fsx.exe` via SimConnect durante 2+ minutos de voo.
- **Regra rígida (`R04`):** Agentes de IA **nunca** executam `T3` em loop automatizado. Apenas o operador humano executa `T3` ao final da wave e registra o resultado em [`waves.md`](waves.md).
