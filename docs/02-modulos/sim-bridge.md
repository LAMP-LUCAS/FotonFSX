# Módulo: `sim-bridge`

- **Status:** Onda 0 (Implementação obrigatória)
- **Diretório:** `packages/sim-bridge/`
- **Stack:** C# / `.NET 8 x86` (`win-x86`), usando `Microsoft.FlightSimulator.SimConnect.dll` (SDK legacy x86 do FSX:SE).
- **ADRs relacionados:** [ADR-001](../01-arquitetura/adrs/ADR-001-monorepo.md), [ADR-002](../01-arquitetura/adrs/ADR-002-bridge-x86-websocket.md), [ADR-004](../01-arquitetura/adrs/ADR-004-vas-dual.md), [ADR-005](../01-arquitetura/adrs/ADR-005-sim-mock-substitui-bridge-na-porta.md).

---

## 1. Responsabilidade Única

Atuar como a única ponte entre o processo 32-bit do FSX:SE (SimConnect) e o ecossistema 64-bit da Plêiades, expondo telemetria de voo e métricas de memória VAS em um barramento WebSocket local (`ws://localhost:9001/sim`).

## 2. Contratos (Entradas e Saídas)

- **Saídas publicadas em `ws://localhost:9001/sim`:**
  - Envelope: [`contracts/event.envelope.v1.json`](../../contracts/event.envelope.v1.json)
  - Tópico `sim.state` (**2 Hz**): [`contracts/sim.state.v1.json`](../../contracts/sim.state.v1.json) (`lat`, `lon`, `alt_ft`, `ias_kts`, `hdg_deg`, `ts_utc`).
  - Tópico `vas.metrics` (**1 Hz**): [`contracts/vas.metrics.v1.json`](../../contracts/vas.metrics.v1.json) (`fsx_vas_bytes`, `services_ram_bytes`, `ts_utc`, `alert_level`).
- **Persistência (Blackbox):**
  - Quando `--record` estiver ativo, grava cada envelope publicado como uma linha JSON em `recordings/YYYYMMDD-HHMMSS.jsonl`.

## 3. Publica também `vas.metrics` (Decisão ADR-005)

Na Onda 0, o `sim-bridge` também é responsável por coletar e publicar `vas.metrics.v1` a **1 Hz** no mesmo WebSocket `9001`:
- **`fsx_vas_bytes`:** Lê `VirtualMemorySize64` do processo `fsx` via `System.Diagnostics.Process` (Win32 Virtual Size, sem usar SimConnect e sem consumir VAS do simulador). Se o `fsx` não estiver aberto (modo `--replay`), emite o valor presente no `.jsonl`.
- **`services_ram_bytes`:** Soma `WorkingSet64` do próprio `sim-bridge` e dos processos auxiliares da sessão (ex.: `python` da `companion-hud`).
- **`alert_level`:**
  - `normal`: `< 3_650_722_202` bytes (`< 3.4 GiB`)
  - `warning`: `>= 3_650_722_202` bytes (`>= 3.4 GiB`)
  - `critical`: `>= 3_865_470_566` bytes (`>= 3.6 GiB`)

## 4. Interface CLI e Modo Replay (Onda 0)

```text
sim-bridge.exe [--rate 2] [--ws-port 9001] [--record] [--replay recordings/seed-wave0.jsonl]
```

- **Modo Live (padrão):** Conecta ao FSX:SE via SimConnect. Se o FSX ainda não estiver aberto, aguarda/reconecta graciosamente sem travar.
- **Modo `--replay <path>` (P1 — sem FSX aberto):** Lê um arquivo `.jsonl` (como `recordings/seed-wave0.jsonl`) e publica os eventos na porta `9001` respeitando a cadência, **substituindo** a conexão SimConnect (nunca rodam dois publicadores na porta `9001`, `INV05`).

## 5. Anti-objetivos (O que NÃO faz na Onda 0)

- **NÃO** escreve comandos nem altera controles/rádios no FSX (`safety-envelope` fica para a Onda 1, `R09`).
- **NÃO** executa ações de alívio de VAS (poda de tráfego AI ou *kill switch* de tiles ficam para o `vas-guardian` na Onda 1).
- **NÃO** importa código de nenhum outro diretório em `packages/` (`R05`).

## 6. Critérios de Aceite (Onda 0)

- `A01`: `sim.state.v1` publicado a `2 Hz` (±10%).
- `A02`: Latência de publicação até a HUD `< 500 ms` (p95).
- `A03-monitor`: `vas.metrics.v1` publicado a `1 Hz` com detecção correta de `3.4 GiB` / `3.6 GiB`.
- `V2-code`: `git diff` aprovado por revisor cego.
