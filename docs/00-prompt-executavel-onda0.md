# PROMPT EXECUTÁVEL — PROJETO PLÊIADES FSX (FotonFSX)

- **Escopo detectado (`#PromptArchitect`):** `Misto (Código + Texto/Docs + Visual)`.
  - **Sub-escopo Código:** `contracts/` (schemas), `packages/sim-bridge/` (.NET 8 x86), `justfile` mínimo.
  - **Sub-escopo Visual:** `packages/companion-hud/` (mapa Leaflet + telemetria + painel VAS) e evidência visual (screenshot HUD).
  - **Sub-escopo Texto/Docs:** `docs/` (PRD v2.1, ADRs 001–005, docs de módulo, spec `radio-svc.md`, guias).
- **Deadline (Onda 0):** Live às **19:00 de 05/12/2026** (janela de ~28h a partir de `04/12/2026 15:10`).

---

## BOOTSTRAP (Pré-requisito obrigatório antes da Onda 0)

Comandos executados pelo operador humano no host Windows 64-bit:

```powershell
winget install casey.just
winget install Microsoft.DotNet.SDK.8 --architecture x86
cd L:\LABORATORIO\FotonFSX
git init
git lfs install
git lfs track "demos/*.mp4"
```

**Critério de pronto do Bootstrap (observável):**
- `git -C L:\LABORATORIO\FotonFSX status --porcelain` retorna vazio (após commit inicial com `.gitignore`, `docs/`, `contracts/`).
- `just --version` retorna versão `>= 1.0`.
- `dotnet --list-sdks` exibe SDK `8.x` apontando para `[C:\Program Files (x86)\dotnet\sdk]`.

---

## 1. PRIORIDADES (ordem lexicográfica — em conflito, o de cima ganha)

- **P1.** Sistema funciona sem FSX aberto (`seed-wave0.jsonl` / modo replay na Onda 0; `sim-mock` completo na Onda 1).
- **P2.** Zero dependência paga obrigatória no núcleo (freeware apenas como adapter opcional).
- **P3.** Host alvo de **12 GB de RAM** não pode ser sobrecarregado (ver teto por onda em `ALVO`).
- **P4.** Comunicação simulada jogador↔ATC/IA do FSX **NUNCA** é quebrada pelo rádio.
- **P5.** Contratos (`contracts/*.json`, JSON Schema Draft 2020-12) são a fonte única da verdade entre módulos.
- **P6.** Degradação graciosa: falha de qualquer módulo não derruba o voo no FSX.
- **P7.** IA cloud-first (tier gratuito OpenRouter) com fallback local automático (`<= 3B` params) nas Ondas futuras.
- **P8.** Entrega incremental por waves com *exit criteria* binários.
- **P9.** TDD obrigatório em tiers (`T0/T1` automatizados); agentes não entram em loop de teste `T3`.
- **P10.** Documentação executável por agente LLM sem contexto prévio (teste do leitor cego).

---

## 2. RESTRIÇÕES (proibições observáveis)

- **R01.** NÃO tocar em `fsx.exe`, `api.dll`, arquivos de instalação ou binários do SDK em `L:\SteamLibrary\steamapps\common\FSX`.
- **R02.** NÃO commitar binários de freeware (`dgVoodoo2`, `FSXWX`, `LLTX`, `TileProxy`, `FS-ATC-Chatter`) nem `*.exe`/`*.dll` de build.
- **R03.** NÃO usar LLM local `> 3B` parâmetros (risco de estourar RAM no host de 12 GB).
- **R04.** NÃO executar `T3` (teste com FSX real) em loop automatizado — apenas execução manual humana ao fechar a wave.
- **R05.** NÃO importar código entre `packages/`; toda comunicação inter-módulos passa exclusivamente pelo WebSocket/Event Bus com schema versionado.
- **R06.** NÃO chamar APIs pagas sem flag `--allow-paid-api` explícita.
- **R07.** NÃO exceder o teto de RAM dos serviços: **`<= 512 MB` na Onda 0** e **`<= 4 GB` na Onda 3** (garantindo folga em host de 12 GB com FSX até 4 GiB + Windows ~3 GB).
- **R08.** NÃO substituir áudio do ATC simulado do FSX no modo `sim-comms` (default do `radio-svc`).
- **R09.** NÃO escrever comandos no simulador sem `safety-envelope` (Onda 1+; Onda 0 é estritamente Read-Only no SimConnect).
- **R10.** NÃO avançar wave sem `just wave-check` verde + `T3` manual validado pelo humano e registrado em `docs/04-desenvolvimento/waves.md`.
- **R11.** NÃO tocar arquivo fora do item declarado (`git status --porcelain` verificado antes e depois de cada tarefa).
- **R12.** NÃO documentar payloads ou tópicos de mensageria sem contrato JSON Schema correspondente em `contracts/`.

---

## 3. ALVO (métricas duras com fonte rastreável)

### ALVO — ONDA 0 (exigido no `just wave-check` até 05/12/2026 19:00)

- **A01 (`sim-bridge` taxa de telemetria):** Publicar 5 SimVars (`lat`, `lon`, `alt_ft`, `ias_kts`, `hdg_deg`) em `sim.state.v1` a **2 Hz** (±10%).
  - *Fonte:* 2 Hz é 15× mais lento que 30 Hz de renderização visual; aceitável para HUD de mapa 2D com **interpolação visual obrigatória no Leaflet** para suavidade a 30–60 fps sem sobrecarregar o SimConnect.
  - *Validação:* `pytest tests/tier1/test_sim_bridge_rate.py`.
- **A02 (Latência `sim-bridge` → `companion-hud`):** **`< 500 ms` (p95)**.
  - *Fonte:* Percepção humana de "tempo real" em painel de mapa e instrumentos auxiliares.
  - *Validação:* Diferença entre `payload.ts_utc` e timestamp de recepção na HUD (`tests/tier1/test_hud_latency.py` + inspeção no painel).
- **A03-monitor (Monitoramento VAS em tempo real):** `sim-bridge` coleta `fsx_vas_bytes` (Win32 Virtual Size do `fsx.exe`) e `services_ram_bytes` a **1 Hz**; HUD exibe alerta visual de atenção em **`>= 3.4 GiB` (`3_650_722_202` bytes)** e alerta crítico em **`>= 3.6 GiB` (`3_865_470_566` bytes)**.
  - *Fonte:* Prática consolidada da comunidade FSX 32-bit (teto de 4 GiB = `4_294_967_296` bytes; margens de ~614 MB e ~410 MB antes de OOM).
  - *Validação:* `pytest tests/tier1/test_vas_metrics_thresholds.py`.
- **A04-onda0 (Orçamento de RAM Onda 0):** Uso combinado dos serviços da Onda 0 (`sim-bridge` + `companion-hud`) **`<= 512 MB`** (sem LLM local, sem TileProxy).
  - *Fonte:* Orçamento derivado de `PR04` (host alvo 12 GB; mantendo Onda 0 ultraleve).
  - *Validação:* Medição via `psutil` no `just wave-check` gravando `tests/perf/ram_report.json`.
- **A07 (Entrega da Onda 0):** Onda 0 fechada até **05/12/2026 19:00** com screenshot da HUD funcional + `T3` manual registrado em `docs/04-desenvolvimento/waves.md` (gravação de 30s via OBS na live é bônus não bloqueante).
  - *Fonte:* `L06` do usuário.
  - *Validação:* `git tag wave-0` + `just wave-check` exit `0` + evidência em `tests/verification/`.

### ALVO — ONDAS FUTURAS (registrados para coerência; fora do gate da Onda 0)

- **A03-acao (Onda 1):** `vas-guardian` consome `vas.metrics.v1` e executa mitigação automática em `>= 3.6 GiB` (poda de AI traffic / kill switch de tiles).
- **A04-onda3 (Onda 3):** Uso total de RAM de todos os serviços (Python + Node + LLM local fallback `<= 3B`) **`<= 4 GB`** no host de 12 GB (`4 GiB FSX + ~3 GB Windows + <= 4 GB Serviços <= 11 GB`).
- **A05 (Onda 3):** Fallback automático LLM cloud (`nemotron-3.5-super-vl:free` via OpenRouter) → local (`LFM3-omni:2b`) em **`< 10 s`** quando a nuvem falhar (`tests/tier1/test_llm_fallback.py`).
- **A06 (Onda 1):** `radio-svc` alterna entre `sim-comms` ↔ `radio-overlay` ↔ `radio-only` em **`< 2 s`** (`tests/tier1/test_radio_mode_switch.py`).

---

## 4. MÓDULOS (Escopo Onda 0 cortada + Spec `radio-svc`)

> **Decisão ADR-005 (Topologia WebSocket & Mock):** Na porta `ws://localhost:9001/sim` roda **apenas 1 publicador por vez** (`sim-bridge` ao vivo OU modo replay com `seed-wave0.jsonl` / futuro `sim-mock`). Ambos publicam os tópicos `sim.state` (2 Hz) e `vas.metrics` (1 Hz) encapsulados em `event.envelope.v1`.

### Onda 0 (Entregáveis obrigatórios)

- **M0.1 `contracts/`** (`A1: contracts-author`)
  - `event.envelope.v1.json`, `sim.state.v1.json`, `vas.metrics.v1.json`, `radio.adapter.v1.json`.
  - `contracts/examples/*.json` (1 exemplo válido por schema).
  - *Critério:* `jsonschema` valida 100% dos exemplos com exit `0`.
  - *Anti-objetivo:* Não versionar mais que os 4 schemas definidos na Onda 0.

- **M0.2 `packages/sim-bridge/`** (`A2: bridge-dev`, `.NET 8 x86`)
  - Conecta à DLL gerenciada legacy x86 do SimConnect (`L:\SteamLibrary\steamapps\common\FSX\SDK\Core Utilities Kit\SimConnect SDK\lib\managed`).
  - Lê 5 SimVars a 2 Hz (`sim.state.v1`) e coleta `fsx_vas_bytes` (`VirtualMemorySize64` do processo `fsx`) + `services_ram_bytes` a 1 Hz (`vas.metrics.v1`).
  - Publica ambos no WebSocket `ws://localhost:9001/sim` usando `event.envelope.v1`.
  - Grava Blackbox `.jsonl` em `recordings/YYYYMMDD-HHMMSS.jsonl` quando `--record` estiver ativo.
  - Suporta modo `--replay <seed-path>` (ou script mínimo equivalente) reproduzindo `recordings/seed-wave0.jsonl` na mesma porta `9001` quando o FSX estiver fechado (`P1`).
  - *Anti-objetivo:* Não implementa escrita/comandos no SimConnect (`safety-envelope` fica na Onda 1).

- **M0.4 `packages/companion-hud/`** (`A4: hud-dev`, HTML/JS + Python `http.server` na porta `8080`)
  - Conecta em `ws://localhost:9001/sim` e consome `sim.state.v1` + `vas.metrics.v1` sem transformação externa.
  - Mapa Leaflet + OpenStreetMap gratuito com marcador da aeronave e **interpolação visual suave** entre atualizações de 2 Hz.
  - Painel de telemetria (`alt_ft`, `ias_kts`, `hdg_deg`) + medidor de latência + barra de VAS com alertas em `3.4 GiB` e `3.6 GiB`.
  - Acessível via `http://<host>:8080` (tablet, celular, TV).
  - *Anti-objetivo:* Sem chat, sem copiloto, sem controle de rádio na Onda 0.

- **M0.5-min `justfile` + `recordings/seed-wave0.jsonl`** (`A2`/`A4` + operador)
  - `just stream`: sobe `sim-bridge` + `companion-hud` em `< 30 s` (com variante `just stream-mock` usando `seed-wave0.jsonl` sem FSX aberto).
  - `just check` / `just wave-check`: valida schemas + testes T0/T1 + verificação de porta `9001` única + relatório de RAM.
  - *Anti-objetivo:* Orquestrador Python completo (`console-orchestrator` com supervisor/health-restart) fica para a Onda 1.

- **M0.6 `docs/`** (`A6: docs-writer` — Blocos 3 e 4)
  - PRD v2.1 (pendente de criacao; fora do escopo de implementacao da Onda 0), `docs/01-arquitetura/adrs/ADR-001..005`, `docs/02-modulos/{sim-bridge,companion-hud,radio-svc}.md`, `docs/03-guias-didaticos/setup-fsx-se-12gb.md`, `docs/04-desenvolvimento/{tdd-tiers,waves}.md`, `README.md`.
  - *Spec `radio-svc.md` (apenas documento na Onda 0):* 3 modos (`sim-comms` default, `radio-overlay`, `radio-only`), 5 tiers de adapters (`T0 chatter`, `T1 liveatc`, `T2 sdr-local`, `T3 sdr-web`, `T4 mumble-propagation`), fallback automático para `sim-comms` em `< 5 s` e ducking coordenado com futuro copiloto.

### Movidos para Onda 1 (fora do escopo de implementação da Onda 0)
- `packages/sim-mock/` completo (CLI `--speed`, `--loop`, suíte T2 dedicada).
- `packages/console-orchestrator/` completo (supervisor Python, health checks a cada 5s, restart automático).
- Implementação de `radio-svc` (na live de 05/12 usa-se apenas documentação + FS-ATC-Chatter standalone se desejado).
- `demos/wave-0.mp4` formal (substituído por screenshot da HUD + gravação opcional OBS na live).

---

## ORDEM DE EXECUÇÃO

1. **Bloco 1 (Operador/Coordenador):** Gerar este prompt corrigido + `lacunas.md` + `guards.md` + `.gitignore`.
2. **Bloco 2 (`A1: contracts-author`):** Lendo **apenas PRD v2.1 (pendente) + este Prompt** (não lê ADRs), gera os 4 JSON Schemas e exemplos em `contracts/` e valida com `jsonschema`.
3. **Bootstrap (Operador, paralelo ao Bloco 2):** Instala `just`, `.NET 8 SDK x86`, inicializa Git + Git LFS.
4. **Bloco 3 & 4 + Implementação (em paralelo após `contracts/` fechados):**
   - `A6 (docs-writer)` gera PRD v2.1, ADR-001..005, docs de módulos (incluindo `radio-svc.md`), guias e `README.md`.
   - `A2 (bridge-dev)` implementa `packages/sim-bridge/` + testes T0/T1 + `seed-wave0.jsonl`.
   - `A4 (hud-dev)` implementa `packages/companion-hud/` + testes T1.
5. **Verificação Duplo-Cega (`V1` + `V2-code`, `V2-visual`, `V2-docs`)** e **Gate Final (`just wave-check` + `T3` manual)**.

---

## 5. SUBAGENTES (Onda 0 enxuta — visão restrita e orçamento)

| Agente | Produz | VÊ (permitido) | NÃO VÊ (proibido) | Orçamento máx. |
|---|---|---|---|---|
| **A1** `contracts-author` | `contracts/*.json` + `contracts/examples/*.json` | PRD v2.1 (pendente) + este Prompt | Código de `packages/`, ADRs | ≤ 3 arquivos, ≤ 4k tokens, máx. 2 iterações |
| **A2** `bridge-dev` | `packages/sim-bridge/` + `tests/tier1/` do bridge | `contracts/`, `docs/02-modulos/sim-bridge.md` (ou este prompt), 2 samples do SimConnect SDK | Código de `companion-hud`, PRD completo | ≤ 5 arquivos, ≤ 8k tokens, máx. 2 iterações |
| **A4** `hud-dev` | `packages/companion-hud/` + `tests/tier1/` da HUD | `contracts/`, `docs/02-modulos/companion-hud.md` (ou este prompt) | Código de `sim-bridge` | ≤ 4 arquivos, ≤ 6k tokens, máx. 2 iterações |
| **A6** `docs-writer` | `docs/**`, `README.md` | PRD v2.0, este Prompt, `contracts/` fechados | Implementação interna de `packages/` | ≤ 14 arquivos (em lotes), ≤ 15k tokens, máx. 2 iterações |
| **V1** `rule-verifier` *(por auditoria)* | `tests/verification/rule-<item>.md` | `contracts/`, doc do item, saída dos testes T0/T1 | Código-fonte de outros módulos não auditados | ≤ 4 arquivos por auditoria, ≤ 5k tokens |
| **V2-code** *(cego código)* | `tests/verification/code-review-onda0.md` | **Apenas `git diff`** de `sim-bridge` e `hud` + `contracts/` | Nome do autor, commits, raciocínio, screenshots | ≤ 6 arquivos diff, ≤ 6k tokens |
| **V2-visual** *(cego visual)* | `tests/verification/visual-hud-onda0.md` | Screenshots da HUD (embaralhados com referência/falha) | Código-fonte, logs de build | ≤ 4 imagens, ≤ 3k tokens |
| **V2-docs** *(leitor cego)* | `tests/verification/docs-blind-onda0.md` | `docs/02-modulos/*.md` + `contracts/` | Código existente em `packages/` | ≤ 4 arquivos, ≤ 5k tokens |

---

## 6. VERIFICAÇÃO (Duplo-Cega adaptada por sub-escopo — G13)

| Entregável | Sub-escopo | Evidência (artefato + comando) | V1 (Regra) | V2 (Percepção Cega) | Defeito plantado (G09 — Onda 0) |
|---|---|---|---|---|---|
| `M0.1 contracts/` | Dados/Contrato | `python -c "import jsonschema..."` (ou script `tests/tier0/test_contracts.py`) exit `0` | V1 confere JSON Schema Draft 2020-12 + campos obrigatórios | V2-docs lê exemplos e avalia clareza semântica (`>= 4/5`) | Remover `ts_utc` de 1 exemplo → `test_contracts.py` falha |
| `M0.2 sim-bridge` | Código | `pytest tests/tier1/test_sim_bridge_rate.py tests/tier1/test_vas_metrics_thresholds.py` | V1 valida taxa 2 Hz / 1 Hz e payload vs schema | **V2-code** revisa apenas o `git diff` cego (complexidade, segurança x86, aderência) | Forçar taxa `1 Hz` em `sim.state` → `test_sim_bridge_rate.py` falha |
| `M0.4 companion-hud` | Visual | Screenshot `tests/verification/hud.png` + `curl -sf http://localhost:8080` | V1 valida consumo dos 2 tópicos no mesmo WS | **V2-visual** inspeciona screenshots embaralhados (`VAS visível? Mapa? Legibilidade >= 4/5?`) | Ocultar barra VAS via CSS → V2-visual reprova |
| `M0.6 docs/` | Texto/Docs | `just check-docs` (links válidos + seções obrigatórias + schemas citados) | V1 verifica terminologia, links e presença de "Anti-objetivos" | **V2-docs** (leitor cego) valida precisão factual 100% contra `contracts/` e executabilidade sem contexto | *(Onda 1: teste completo de implementação cega em 1h)* |

---

## 7. GATES (por item + Gate Final Onda 0)

| Item | Entry Criteria | Exit Criteria | Verificador | Rollback (G08) |
|---|---|---|---|---|
| **M0.1 `contracts/`** | Bloco 1 fechado | `test_contracts.py` verde + V1 & V2-docs OK | V1 + V2-docs | `git revert` do commit; reabrir lacuna no `lacunas.md` |
| **M0.2 `sim-bridge`** | M0.1 fechado + Bootstrap OK | `A01`, `A02`, `A03-monitor` verdes + modo replay funcionando + V2-code OK | V1 + V2-code | `git revert`; registrar `wave-0-bridge-blocker` em `waves.md` |
| **M0.4 `companion-hud`** | M0.1 fechado | `http://localhost:8080` responde `200`, consome ambos os tópicos, V2-visual `>= 4/5` | V1 + V2-visual | `git revert`; HUD retorna ao estado pendente |
| **M0.6 `docs/`** | M0.1 fechado | `100%` precisão factual contra `contracts/` e zero links quebrados | V1 + V2-docs | `git revert`; marcar doc com status `DRAFT` |

**Gate Final da Onda 0 (`just wave-check`):**
- [ ] Todos os itens `M0.1`, `M0.2`, `M0.4`, `M0.6` com status `✅`.
- [ ] Consistência cruzada: `sim.state.v1` e `vas.metrics.v1` chegam pelo mesmo endpoint `ws://localhost:9001/sim` e são renderizados na HUD sem adaptador intermediário.
- [ ] `tests/perf/ram_report.json` registra serviços Onda 0 `<= 512 MB`.
- [ ] Relatórios de `V1`, `V2-code`, `V2-visual`, `V2-docs` gravados em `tests/verification/`.
- [ ] `git status --porcelain` limpo antes e depois; `git tag wave-0` criada.
- [ ] **T3 Manual (Humano):** Operador abre FSX:SE, voa 2 minutos, confirma telemetria + VAS na HUD e registra em `docs/04-desenvolvimento/waves.md`.

---

## INVARIANTES (verde que continua verde — G10)

- **INV01:** `L:\SteamLibrary\steamapps\common\FSX` (incluindo `fsx.exe` e `SDK/`) permanece **100% intocado**.
- **INV02:** `contracts/*.json` não sofrem *breaking change* após fechamento do `M0.1` sem bump de versão + ADR.
- **INV03:** Todos os testes `T0/T1` de um item aprovado entram imediatamente na suíte contínua `just check` (regressão zero permitida nos itens subsequentes).
- **INV04:** `git status --porcelain` deve estar limpo antes e após a execução de cada item.
- **INV05:** Porta `9001` nunca é ocupada por dois processos simultâneos (validado em pre-flight).
- **INV06:** `recordings/seed-wave0.jsonl` pode ter `"source": "synthetic"` na Onda 0 se validado contra `sim.state.v1` e `vas.metrics.v1`, sendo substituído ou complementado por `"live"` após o primeiro `T3`.

---

## 8. LACUNAS

Todas as lacunas resolvidas (`L01..L07`), ratificadas (`PR01..PR10`) e abertas (`X01..X11`) estão centralizadas em [`lacunas.md`](../lacunas.md). Nenhuma lacuna aberta atual bloqueia o início dos Blocos 1 e 2.

---

## 9. AMBIENTE

- **OS:** Windows 64-bit (FSX:SE + SDK em `L:\SteamLibrary\steamapps\common\FSX`).
- **Hardware de desenvolvimento (medido):** ~15,7 GB RAM, Python 3.12.7, Node v22.19.0, Git 2.56.0.4, Git LFS 3.8.1.
- **Hardware alvo de produção (`PR04`):** **12 GB RAM**, CPU `>= 4` cores, SSD `>= 20 GB` livres, GPU DX11.
- **Pré-requisitos a instalar no Bootstrap:** `just` (`casey.just`) e `.NET 8 SDK x86` (`Microsoft.DotNet.SDK.8 --architecture x86`), além de `git init` em `L:\LABORATORIO\FotonFSX`.

---

## PREMISSAS (ratificadas em 04/12/2026)

| ID | Premissa | Origem | Data | A ratificar? |
|---|---|---|---|---|
| PR01 | Tooling: `just` + nativo por package | L01 do usuário | 04/12/2026 | Não (confirmado) |
| PR02 | IPC: WebSocket + JSON Lines | L02 do usuário | 04/12/2026 | Não (confirmado) |
| PR03 | `kb-rag` em 3 camadas (Ondas futuras) | L03 do usuário | 04/12/2026 | Não (confirmado) |
| PR04 | Host alvo tem **12 GB de RAM** (dev host tem ~15,7 GB) | L04 + medição local | 04/12/2026 | Não (confirmado) |
| PR05 | LLM: cloud-first (`nemotron-3.5-super-vl:free` no OpenRouter) + local `LFM3-omni:2b` | L05 + ratificação | 04/12/2026 | ⚠️ Confirmar ID exato no painel antes da live/Onda 3 |
| PR06 | ~28 h até live (05/12 19:00); escopo Onda 0 cortado | L06 + Seção 3 | 04/12/2026 | Não (confirmado) |
| PR07 | Rádio: T0 principal; T1 condicional; nunca quebrar comms simuladas | L07 do usuário | 04/12/2026 | Não (confirmado) |
| PR08 | Host Windows 64-bit | Ratificado pelo usuário | 04/12/2026 | Não (confirmado) |
| PR09 | Único validador humano: o usuário | Ratificado pelo usuário | 04/12/2026 | Não (confirmado) |
| PR10 | `sim-bridge` em `.NET 8 x86` usando DLL gerenciada legacy do SDK | Ratificado pelo usuário | 04/12/2026 | Não (confirmado) |

---

## META (o que este ciclo ensina)

- Isolar uma API 32-bit legada (`SimConnect` x86) por trás de contratos JSON Schema + WebSocket.
- Medir VAS real do `fsx.exe` fora do processo do simulador sem onerar o espaço de 4 GiB.
- Aplicar TDD em tiers + revisão duplo-cega por sub-escopo sem travar em testes manuais do simulador.
- Manter coerência arquitetural entre documentação, contratos e código executável com zero acoplamento.
