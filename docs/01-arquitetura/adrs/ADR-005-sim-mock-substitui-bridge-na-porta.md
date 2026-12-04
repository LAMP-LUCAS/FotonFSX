# ADR-005: `sim-mock` Substitui `sim-bridge` na Porta 9001 e `sim-bridge` Publica `vas.metrics`

- **Status:** Aceita
- **Data:** 2026-12-04
- **Contexto:** Na especificação inicial havia duas ambiguidades bloqueantes: (1) `sim-bridge --mock` e `sim-mock` disputando a mesma porta `ws://localhost:9001/sim`, e (2) ausência de um publicador definido para `vas.metrics.v1` na Onda 0 (já que `vas-guardian` e `console-orchestrator` foram movidos para a Onda 1).
- **Decisão:**
  1. **Exclusividade na porta `9001`:** Durante a execução em modo mock/replay, o `sim-mock` (ou o modo `--replay` na Onda 0) **substitui** o `sim-bridge` ao vivo na porta `ws://localhost:9001/sim`. **Nunca rodam dois publicadores simultâneos na porta `9001`** (`INV05`).
  2. **Publicação unificada na Onda 0:** O `sim-bridge` (e o modo replay/mock) publica **tanto** `sim.state.v1` (a `2 Hz`) **quanto** `vas.metrics.v1` (a `1 Hz`) no mesmo endpoint `ws://localhost:9001/sim`, encapsulados em `event.envelope.v1`.
  3. **Papel do `vas-guardian` (Onda 1+):** Será um **consumidor** de `vas.metrics.v1` que reage aos alertas (`>= 3.6 GiB`), e não o publicador na Onda 0.
- **Consequências:**
  - *Positivas:* Elimina colisão de portas, simplifica a `companion-hud` (conecta em um único WebSocket) e viabiliza a Onda 0 sem precisar do `console-orchestrator` completo.
  - *Negativas:* `sim-bridge` acumula a leitura leve de `VirtualMemorySize64` + `WorkingSet64` (custo desprezível em C#).
