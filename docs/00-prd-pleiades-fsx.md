# PRD v2.1 — Plêiades FSX (FotonFSX)

*Motor de 2006, cérebro de 2026, custo de comunidade.* (tagline — README.md)

> Documento consolidado para onboarding (leitura em ~5 minutos). Todo fato não-óbvio cita fonte (ADR-00X, lacuna XYY, premissa PRZZ, waves.md, docs/00-prompt-executavel-onda0.md). Nenhuma métrica, data ou nome aqui foi inventado: todos vêm dos documentos fonte listados na visão restrita do subagente S2.

---

## 1. Visão do Produto

**Tagline:** "Motor de 2006, cérebro de 2026, custo de comunidade." (README.md)

Plêiades FSX é um ecossistema modular, open source e gratuito por padrão para modernizar o **Flight Simulator X: Steam Edition (FSX:SE)** mantendo o processo de 32-bit livre de sobrecarga: **o FSX só renderiza; todo o resto roda fora via contratos JSON Schema e WebSocket** (README.md).

Arquitetura rápida da Onda 0 (README.md):

```text
FSX:SE (32-bit) ──[SimConnect]──► sim-bridge (.NET 8 x86) ──[WS :9001]──► companion-hud (:8080)
                                      │                                       │
                                      ├─ sim.state.v1 (2 Hz)                  ├─ Mapa Leaflet + OSM
                                      ├─ vas.metrics.v1 (1 Hz)                ├─ Telemetria + Latência
                                      └─ Blackbox (.jsonl)                    └─ Alertas VAS (3.4/3.6 GiB)
```

Fronteiras: monorepo modular com `contracts/` como fonte única da verdade (JSON Schemas Draft 2020-12 + exemplos) e `packages/<modulo>/` isolados; é proibido importar código entre `packages/` (ADR-001, Regra de Ouro `R05`). O acesso ao SimConnect legacy 32-bit fica isolado num daemon `.NET 8 x86` (`sim-bridge`) que traduz chamadas para JSON Lines sobre WebSocket `ws://localhost:9001/sim` (ADR-002).

Prazo: live da Onda 0 em `05/12/2026 19:00` (~28h a partir de `04/12/2026 15:10`), com escopo cortado para MVP streamável (prompt P6/PR06; lacunas.md L06).

---

## 2. Objetivos e Não-Objetivos

### Objetivos
- Subir telemetria real do FSX:SE (e modo replay sem FSX) para uma HUD web acessível em qualquer tela, com monitoramento de VAS em tempo real (waves.md, Onda 0 — Objetivo).
- Sistema funciona sem FSX aberto (`seed-wave0.jsonl` / modo replay na Onda 0; `sim-mock` completo na Onda 1) (prompt P1).
- Zero dependência paga obrigatória no núcleo (freeware apenas como adapter opcional) (prompt P2).
- Degradação graciosa: falha de qualquer módulo não derruba o voo no FSX (prompt P6).
- Entrega incremental por waves com *exit criteria* binários (prompt P8).
- Host alvo de 12 GB de RAM não pode ser sobrecarregado; teto de RAM por onda (prompt P3/PR04).

### Não-Objetivos (anti-objetivos da Onda 0)
- `contracts/`: não versionar mais que os 4 schemas definidos na Onda 0 (prompt M0.1).
- `sim-bridge`: não implementa escrita/comandos no SimConnect (o `safety-envelope` fica na Onda 1) (prompt M0.2; R09).
- `companion-hud`: sem chat, sem copiloto, sem controle de rádio na Onda 0 (prompt M0.4).
- Orquestrador Python completo (`console-orchestrator` com supervisor/health-restart) fica para a Onda 1 (prompt M0.5-min).
- Fora da Onda 0 (movidos para Onda 1): `packages/sim-mock/` completo, `packages/console-orchestrator/` completo, implementação de `radio-svc`, `demos/wave-0.mp4` formal (substituído por screenshot da HUD + gravação opcional OBS na live) (prompt "Movidos para Onda 1").

---

## 3. Premissas Ratificadas (PR01–PR10, com datas)

Todas ratificadas em `04/12/2026` (prompt ## PREMISSAS; lacunas.md).

| ID | Premissa | Origem | Data | A ratificar? |
|----|----------|--------|------|--------------|
| PR01 | Tooling: `just` + nativo por package | L01 do usuário | 04/12/2026 | Não (confirmado) |
| PR02 | IPC: WebSocket + JSON Lines | L02 do usuário | 04/12/2026 | Não (confirmado) |
| PR03 | `kb-rag` em 3 camadas (Ondas futuras) | L03 do usuário | 04/12/2026 | Não (confirmado) |
| PR04 | Host alvo tem **12 GB de RAM** (dev host medido: ~15,7 GB) | L04 + medição local | 04/12/2026 | Não (confirmado) |
| PR05 | LLM: cloud-first (`nemotron-3.5-super-vl:free` no OpenRouter) + local `LFM3-omni:2b` | L05 + ratificação | 04/12/2026 | ⚠️ Confirmar ID exato no painel antes da live/Onda 3 |
| PR06 | ~28 h até live (`05/12` 19:00); escopo Onda 0 cortado | L06 + Seção 3 | 04/12/2026 | Não (confirmado) |
| PR07 | Rádio: T0 principal; T1 condicional; nunca quebrar comms simuladas | L07 do usuário | 04/12/2026 | Não (confirmado) |
| PR08 | Host Windows 64-bit | Ratificado pelo usuário | 04/12/2026 | Não (confirmado) |
| PR09 | Único validador humano: o usuário | Ratificado pelo usuário | 04/12/2026 | Não (confirmado) |
| PR10 | `sim-bridge` em `.NET 8 x86` usando DLL gerenciada legacy do SDK | Ratificado pelo usuário | 04/12/2026 | Não (confirmado) |

---

## 4. Arquitetura (referência aos 5 ADRs)

Conteúdo detalhado em `docs/01-arquitetura/adrs/ADR-001..005.md`; este PRD apenas cita as decisões (não repete conteúdo):

- **ADR-001** (2026-12-04): Monorepo Modular com Fronteiras por Contrato — `contracts/` fonte única da verdade; `packages/<modulo>/` isolados; Regra de Ouro `R05` proíbe importação entre `packages/` (ADR-001).
- **ADR-002** (2026-12-04): Ponte SimConnect Isolada em `.NET 8 x86` + WebSocket — daemon `sim-bridge` (`win-x86`) traduz SimConnect para JSON Lines sobre `ws://localhost:9001/sim` seguindo `event.envelope.v1`; demais módulos 64-bit consomem apenas o WebSocket (ADR-002).
- **ADR-003** (2026-12-04): Estratégia de IA Cloud-First (Tier Gratuito) com Fallback Local `<= 3B` — OpenRouter tier gratuito (`nemotron-3.5-super-vl:free`) primário; fallback local `<= 3B` (`LFM3-omni:2b`) em `< 10 s` (A05); `R06` bloqueia APIs pagas sem `--allow-paid-api` (ADR-003). Implementado na Onda 3.
- **ADR-004** (2026-12-04): Estratégia Dual de Gestão de VAS (Pré-voo + Runtime) — teto de 4 GiB VAS do FSX:SE; Camada 1 pré-voo (`vas-guardian`, Onda 1) ajusta `Scenery.cfg`; Camada 2 em voo `sim-bridge` mede `VirtualMemorySize64` a 1 Hz e publica `vas.metrics.v1`; alertas `>= 3.4 GiB` (HUD) e `>= 3.6 GiB` (ação Onda 1+) (ADR-004).
- **ADR-005** (2026-12-04): `sim-mock` Substitui `sim-bridge` na Porta 9001 e `sim-bridge` Publica `vas.metrics` — exclusividade na porta 9001 (nunca dois publicadores simultâneos, `INV05`); `sim-bridge` (e `--replay`/mock) publica `sim.state.v1` (2 Hz) + `vas.metrics.v1` (1 Hz) no mesmo endpoint encapsulado em `event.envelope.v1`; `vas-guardian` (Onda 1+) é consumidor, não publicador (ADR-005).

---

## 5. Escopo Onda 0 (cortado — M0.1, M0.2, M0.4, M0.6 apenas)

Escopo definido em `waves.md` (Onda 0 — Escopo incluído) e detalhado no prompt:

- **M0.1 `contracts/`** — 4 schemas (`event.envelope.v1`, `sim.state.v1`, `vas.metrics.v1`, `radio.adapter.v1`) + exemplos; `jsonschema` valida 100% dos exemplos com exit `0` (prompt M0.1; waves.md).
- **M0.2 `packages/sim-bridge/`** — daemon `.NET 8 x86`: 5 SimVars a 2 Hz (`sim.state.v1`) + `vas.metrics` a 1 Hz + Blackbox `.jsonl` + `--replay` (prompt M0.2; waves.md).
- **M0.4 `packages/companion-hud/`** — mapa Leaflet + OpenStreetMap gratuito com interpolação visual suave + painel de telemetria + barra de VAS com alertas em `3.4 GiB` e `3.6 GiB` (prompt M0.4; waves.md).
- **M0.6 `docs/`** — PRD v2.1, ADRs `001–005`, docs de módulo, spec `radio-svc.md`, guias (prompt M0.6; waves.md).

> Apenas estes quatro entregáveis entram no gate da Onda 0. `M0.5-min` (`justfile` + `seed-wave0.jsonl`) é o enabler de execução, mas não listado como entregável principal neste corte (prompt M0.5-min).

---

## 6. Alvos Onda 0 (A01, A02, A03-monitor, A04-onda0 ≤512MB, A07)

Métricas duras exigidas no `just wave-check` até `05/12/2026 19:00` (prompt ## ALVO — ONDA 0):

- **A01** (`sim-bridge` taxa de telemetria): publicar 5 SimVars (`lat`, `lon`, `alt_ft`, `ias_kts`, `hdg_deg`) em `sim.state.v1` a **2 Hz** (±10%). 2 Hz é 15× mais lento que 30 Hz de renderização visual; interpolação visual obrigatória no Leaflet para suavidade a 30–60 fps (prompt A01). Validação: `pytest tests/tier1/test_sim_bridge_rate.py`.
- **A02** (Latência `sim-bridge` → `companion-hud`): **`< 500 ms` (p95)**. Validação: diferença entre `payload.ts_utc` e timestamp de recepção na HUD (prompt A02).
- **A03-monitor** (Monitoramento VAS em tempo real): `sim-bridge` coleta `fsx_vas_bytes` e `services_ram_bytes` a **1 Hz**; HUD exibe alerta visual de atenção em **`>= 3.4 GiB`** (`3_650_722_202` bytes) e alerta crítico em **`>= 3.6 GiB`** (`3_865_470_566` bytes) (prompt A03-monitor; ADR-004 Camada 2). Validação: `pytest tests/tier1/test_vas_metrics_thresholds.py`.
- **A04-onda0** (Orçamento de RAM Onda 0): uso combinado dos serviços da Onda 0 (`sim-bridge` + `companion-hud`) **`<= 512 MB`** (sem LLM local, sem TileProxy) (prompt A04-onda0; derivado de PR04). Validação: medição via `psutil` no `just wave-check` gravando `tests/perf/ram_report.json`.
- **A07** (Entrega da Onda 0): Onda 0 fechada até **`05/12/2026 19:00** com screenshot da HUD funcional + `T3` manual registrado em `waves.md` (gravação de 30s via OBS na live é bônus não bloqueante) (prompt A07; origem L06). Validação: `git tag wave-0` + `just wave-check` exit `0` + evidência em `tests/verification/`.

---

## 7. Alvos Futuros (A03-ação, A04-onda3, A05, A06)

Registrados para coerência; fora do gate da Onda 0 (prompt ## ALVO — ONDAS FUTURAS):

- **A03-ação** (Onda 1): `vas-guardian` consome `vas.metrics.v1` e executa mitigação automática em `>= 3.6 GiB` (poda de tráfego AI distante / kill switch de tiles) (prompt A03-acao; ADR-004 Camada 2).
- **A04-onda3** (Onda 3): uso total de RAM de todos os serviços (Python + Node + LLM local fallback `<= 3B`) **`<= 4 GB`** no host de 12 GB (`4 GiB FSX` + `~3 GB Windows` + `<= 4 GB Serviços` `<= 11 GB`) (prompt A04-onda3; limite `R07`).
- **A05** (Onda 3): fallback automático LLM cloud (`nemotron-3.5-super-vl:free` via OpenRouter) → local (`LFM3-omni:2b`) em **`< 10 s`** quando a nuvem falhar (prompt A05; ADR-003).
- **A06** (Onda 1): `radio-svc` alterna entre `sim-comms` ↔ `radio-overlay` ↔ `radio-only` em **`< 2 s`** (prompt A06; spec `radio-svc.md`).

---

## 8. Riscos (R01–R08 do audit, marcados "não-bloqueantes")

Estes riscos correspondem às restrições de guarda do documento executável (prompt, seção "Restrições"), todos marcados **não-bloqueantes** — nenhum impede o início da Onda 0 (consistente com lacunas.md: "Nenhuma lacuna marcada como ABERTA (não bloqueante) impede o início da Onda 0").

- **R01**: Não tocar em `fsx.exe`, `api.dll`, arquivos de instalação ou binários do SDK em `L:\SteamLibrary\steamapps\common\FSX` (protege integridade do simulador) — não-bloqueante (prompt R01; INV01).
- **R02**: Não commitar binários de freeware (`dgVoodoo2`, `FSXWX`, `LLTX`, `TileProxy`, `FS-ATC-Chatter`) nem `*.exe`/`*.dll` de build — não-bloqueante (prompt R02).
- **R03**: Não usar LLM local `> 3B` parâmetros (risco de estourar RAM no host de 12 GB) — não-bloqueante (prompt R03; ADR-003).
- **R04**: Não executar `T3` (teste com FSX real) em loop automatizado — apenas execução manual humana ao fechar a wave — não-bloqueante (prompt R04; PR09).
- **R05**: Não importar código entre `packages/`; toda comunicação inter-módulos passa exclusivamente pelo WebSocket/Event Bus com schema versionado — não-bloqueante (prompt R05; ADR-001 Regra de Ouro).
- **R06**: Não chamar APIs pagas sem flag `--allow-paid-api` explícita — não-bloqueante (prompt R06; ADR-003).
- **R07**: Não exceder o teto de RAM dos serviços: **`<= 512 MB` na Onda 0** e **`<= 4 GB` na Onda 3** — não-bloqueante (prompt R07; A04-onda0 / A04-onda3).
- **R08**: Não substituir áudio do ATC simulado do FSX no modo `sim-comms` (default do `radio-svc`) — não-bloqueante (prompt R08; PR07).

---

## 9. Lacunas Abertas (X01–X11)

Centralizadas em `lacunas.md`. Status copiado fielmente da fonte; nenhuma lacuna aberta bloqueia o início da Onda 0 (lacunas.md).

### Lacunas abertas (Ondas futuras — não bloqueiam Onda 0) — `lacunas.md`, seção 3

- **X01**: Viabilidade do TileProxy em host de 12 GB — alto consumo de VAS/RAM durante streaming — benchmark manual pós-live (Onda 2+) — Operador — 🟡 Aberta (lacunas.md X01).
- **X02**: Slug exato do modelo no OpenRouter (`nemotron-3.5-super-vl:free`) — pode exigir ajuste de nome na config — conferir no painel OpenRouter antes da Onda 3 — Operador — 🟡 Aberta (lacunas.md X02; PR05).
- **X03**: Runtime para `LFM3-omni:2b` (Ollama vs `llama.cpp`) — consumo de RAM em 12 GB — benchmark na Onda 3 — `A6` + Operador — 🟡 Aberta (lacunas.md X03).
- **X04**: Whisper `base` vs `tiny` em 12 GB — latência e RAM no STT local — benchmark na Onda 3 — Operador — 🟡 Aberta (lacunas.md X04).
- **X05**: UI de ingestão do POH Camada C (documentos do usuário) — usabilidade do `kb-rag` — Onda 4+ — `A6` — 🟡 Aberta (lacunas.md X05).
- **X06**: Hardware SDR específico (RTL-SDR vs Airspy) — compatibilidade de `radio-svc` T2 — se `L07` evoluir para SDR físico — Operador — 🟡 Aberta (lacunas.md X06).
- **X07**: Portabilidade Linux para serviços auxiliares — FSX exige Windows, mas HUD/IA poderiam rodar em outro host — assumido Windows-only na Onda 0/1; revisar se houver 2º PC — 🟡 Aberta (lacunas.md X07).
- **X08**: Política de retenção da Blackbox (`.jsonl`) — arquivos podem crescer em voos longos — definir rotação de 30 dias em `docs/` na Onda 1 — `A6` — 🟡 Aberta (lacunas.md X08).

### Lacunas surgidas das correções da Onda 0 — `lacunas.md`, seção 2

- **X09**: Bootstrap local pendente (`just`, `.NET 8 SDK x86`, `git init` ainda não ativos) — pré-requisito de execução — operador executa o bloco `BOOTSTRAP` em paralelo ao Bloco 2 (`contracts/`) — ⚠️ Pré-requisito de execução (`M0.2`) (lacunas.md X09).
- **X10**: Métrica exata de VAS em `.NET 8 x86` (`VirtualMemorySize64` vs `PrivateMemorySize64`) — padronizar `VirtualMemorySize64` do processo `fsx` (teto `4 GiB = 4_294_967_296` bytes); alertas em `3.4 GiB` e `3.6 GiB` — ✅ Resolvida no contrato `vas.metrics.v1` (lacunas.md X10; ADR-004).
- **X11**: Origem de `services_ram_bytes` na Onda 0 — `sim-bridge` mede seu próprio `WorkingSet64` + processo do `companion-hud` (`python` na porta `8080`) via `System.Diagnostics.Process`; `just wave-check` audita o total via `psutil` — ✅ Resolvida (documentar em `sim-bridge.md`) (lacunas.md X11).

---

## 10. Invariantes (INV01–INV06)

Verde que continua verde (prompt ## INVARIANTES):

- **INV01**: `L:\SteamLibrary\steamapps\common\FSX` (incluindo `fsx.exe` e `SDK/`) permanece **100% intocado** (prompt INV01; ADR-002).
- **INV02**: `contracts/*.json` não sofrem *breaking change* após fechamento do `M0.1` sem bump de versão + ADR (prompt INV02).
- **INV03**: Todos os testes `T0/T1` de um item aprovado entram imediatamente na suíte contínua `just check` (regressão zero permitida nos itens subsequentes) (prompt INV03).
- **INV04**: `git status --porcelain` deve estar limpo antes e após a execução de cada item (prompt INV04; R11).
- **INV05**: Porta `9001` nunca é ocupada por dois processos simultâneos (validado em pre-flight) (prompt INV05; ADR-005).
- **INV06**: `recordings/seed-wave0.jsonl` pode ter `"source": "synthetic"` na Onda 0 se validado contra `sim.state.v1` e `vas.metrics.v1`, sendo substituído ou complementado por `"live"` após o primeiro `T3` (prompt INV06).

---

## 11. Governança (TDD tiers T0–T3; regra "agentes não rodam T3 em loop")

- **TDD obrigatório em tiers** (`T0/T1` automatizados); agentes **não entram em loop de teste `T3`** (prompt P9).
- **T3**: teste com FSX real — execução **manual humana** ao fechar a wave; nunca em loop automatizado (prompt R04; PR09 — único validador humano é o usuário).
- **Tiers**: `T0` (contratos, ex.: `tests/tier0/test_contracts.py` valida schemas com `jsonschema`), `T1` (testes de unidade/taxa/latência/limiares, ex.: `tests/tier1/test_sim_bridge_rate.py`), `T2` (suíte dedicada do `sim-mock`, Onda 1), `T3` (manual com FSX real) (prompt seção Verificação; "Movidos para Onda 1").
- **Comandos de gate**: `just check` / `just wave-check` validam schemas + testes `T0/T1` + verificação de porta `9001` única + relatório de RAM (prompt M0.5-min).
- **Gate Final Onda 0**: todos os itens `M0.1`, `M0.2`, `M0.4`, `M0.6` com status `✅`; consistência cruzada (mesmo endpoint `ws://localhost:9001/sim`, sem adaptador intermediário); `tests/perf/ram_report.json` `<= 512 MB`; relatórios `V1/V2-code/V2-visual/V2-docs` em `tests/verification/`; `git status --porcelain` limpo; `git tag wave-0`; `T3` manual registrado em `waves.md` (prompt Gate Final; waves.md).
- **Rollback**: reversão atômica via `git revert` do commit; registro de bloqueio/status em `waves.md`, `lacunas.md` ou status `DRAFT` (prompt Gates).

---

## 12. Links para docs/

- `docs/01-arquitetura/` — decisões arquiteturais: `ADR-001` a `ADR-005` em `docs/01-arquitetura/adrs/` (README.md; ADR-001..005).
- `docs/02-modulos/` — especificações de `sim-bridge`, `companion-hud` e `radio-svc` (incluindo spec `radio-svc.md`) (README.md; prompt M0.6).
- `docs/04-desenvolvimento/` — estratégia `tdd-tiers.md` e roadmap `waves.md` (README.md; waves.md).
- Documentos complementares do escopo de leitura do S2: `docs/00-prompt-executavel-onda0.md` (prompt executável da Onda 0, 14/14 guards aprovados — guards.md), `lacunas.md` (registro de lacunas), `guards.md` (checklist dos 14 guards), `README.md` (visão rápida e bootstrap).

---

*Fim do PRD v2.1. Nenhum fato acima foi inventado; toda métrica, data, nome e teto cita o documento fonte indicado entre parênteses.*
