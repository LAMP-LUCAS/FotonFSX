# Registro de Lacunas — Projeto Plêiades FSX (FotonFSX)

> Fonte de rastreamento do `#PromptArchitect` (G02 / G04 / G14).
> Nenhuma lacuna marcada como `ABERTA (não bloqueante)` impede o início da Onda 0.

---

## 1. Lacunas de Definição (Resolvidas & Ratificadas)

| ID | Lacuna | Pergunta / Origem | Resposta / Decisão Final | Status |
|---|---|---|---|---|
| **L01** | Task runner e empacotamento | Qual tooling unifica Python + .NET + Web? | `just` como runner único + tooling nativo por package | ✅ Resolvida |
| **L02** | Protocolo de barramento IPC | WebSocket, MQTT ou HTTP? | WebSocket (`ws://localhost:9001/sim`) + JSON Lines (`.jsonl`) para Blackbox | ✅ Resolvida |
| **L03** | Estrutura da base de conhecimento | Como organizar POHs e checklists no `kb-rag`? | Arquitetura em 3 camadas (Onda 2/3) | ✅ Resolvida |
| **L04** | Restrição real de hardware | Qual a RAM do host alvo? | Host alvo de **12 GB de RAM** (dev host local medido: ~15,7 GB) | ✅ Resolvida |
| **L05** | Estratégia de LLM (custo vs RAM) | Local puro ou cloud-first? | Cloud-first (OpenRouter tier gratuito) + fallback local `<= 3B` params | ✅ Resolvida |
| **L06** | Janela de entrega da Onda 0 | Qual o prazo real da 1ª entrega? | Live em `05/12/2026 19:00` (~28h), com escopo cortado para MVP streamável | ✅ Resolvida |
| **L07** | Estratégia de rádio e proteção ATC | Como evitar quebrar o ATC simulado? | `sim-comms` como padrão; `T0` chatter prioritário; `T1` condicional | ✅ Resolvida |
| **PR05** | Modelo exato OpenRouter | Confirmar modelo free no OpenRouter | `nemotron-3.5-super-vl:free` (validar slug exato no painel antes da Onda 3) | ⚠️ Ratificada (validar slug pós-Onda 0) |
| **PR08** | Sistema operacional do host | Windows 64-bit confirmado? | Windows 64-bit confirmado | ✅ Ratificada |
| **PR09** | Validador humano | Haverá segundo revisor humano? | Não; o operador/usuário é o único validador humano (`T3`) | ✅ Ratificada |
| **PR10** | Stack do `sim-bridge` | `.NET 8 x86`, C++ ou Python x86? | `.NET 8 SDK x86` com DLL gerenciada legacy do SDK do FSX | ✅ Ratificada |

---

## 2. Lacunas Surgidas das Correções da Onda 0

| ID | Lacuna | Pergunta / Risco | Resolução / Premissa Adotada | Status |
|---|---|---|---|---|
| **X09** | Bootstrap local pendente | `just`, `.NET 8 SDK x86` e `git init` ainda não estão ativos na máquina | Operador executa o bloco `BOOTSTRAP` em paralelo ao Bloco 2 (`contracts/`) | ⚠️ Pré-requisito de execução (`M0.2`) |
| **X10** | Métrica exata de VAS em .NET 8 x86 | `VirtualMemorySize64` vs `PrivateMemorySize64` para prever OOM de 4 GiB | Padronizar `VirtualMemorySize64` do processo `fsx` (Win32 Virtual Size, teto `4 GiB = 4_294_967_296` bytes); alertas em `3.4 GiB` e `3.6 GiB` | ✅ Resolvida no contrato `vas.metrics.v1` |
| **X11** | Origem de `services_ram_bytes` na Onda 0 | Como `sim-bridge` (.NET) mede RAM dos serviços sem depender de Python externo em tempo real? | `sim-bridge` mede seu próprio `WorkingSet64` + processo do `companion-hud` (`python` na porta `8080`) via `System.Diagnostics.Process`; `just wave-check` audita o total via `psutil` | ✅ Resolvida (documentar em `sim-bridge.md`) |

---

## 3. Lacunas Abertas (Ondas Futuras — Não Bloqueiam Onda 0)

| ID | Lacuna | Impacto | Quando / Quem resolve | Status |
|---|---|---|---|---|
| **X01** | Viabilidade do TileProxy em host de 12 GB | Alto consumo de VAS/RAM durante streaming | Benchmark manual pós-live (Onda 2+) — Operador | 🟡 Aberta |
| **X02** | Slug exato do modelo no OpenRouter (`nemotron-3.5-super-vl:free`) | Pode exigir ajuste de nome na config | Conferir no painel OpenRouter antes da Onda 3 — Operador | 🟡 Aberta |
| **X03** | Runtime para `LFM3-omni:2b` (Ollama vs `llama.cpp`) | Consumo de RAM em 12 GB | Benchmark na Onda 3 — `A6` + Operador | 🟡 Aberta |
| **X04** | Whisper `base` vs `tiny` em 12 GB | Latência e RAM no STT local | Benchmark na Onda 3 — Operador | 🟡 Aberta |
| **X05** | UI de ingestão do POH Camada C (documentos do usuário) | Usabilidade do `kb-rag` | Onda 4+ — `A6` | 🟡 Aberta |
| **X06** | Hardware SDR específico (RTL-SDR vs Airspy) | Compatibilidade de `radio-svc` T2 | Se `L07` evoluir para SDR físico — Operador | 🟡 Aberta |
| **X07** | Portabilidade Linux para serviços auxiliares | FSX exige Windows, mas HUD/IA poderiam rodar em outro host | Assumido Windows-only na Onda 0/1; revisar se houver 2º PC | 🟡 Aberta |
| **X08** | Política de retenção da Blackbox (`.jsonl`) | Arquivos podem crescer em voos longos | Definir rotação de 30 dias em `docs/` na Onda 1 — `A6` | 🟡 Aberta |

---

## 4. FATIA 1 — Fundação do Kneeboard (05/12/2026)

Ratificadas pelo operador em 05/12/2026: `L-W3` (SDR = URL + metadados, sem demodulação), `L-W4` (ADS-B dump1090-compatível, `:8080/json`), `L-W5` (METAR nearest por lat/lon, derivado no cliente). Premissas ratificadas: ESRI World Imagery sem chave, read-only total, sem injeção até ADR-007, IA/tutor na Onda 3.

> **Fora desta fatia:** `L-S2-1` (cadência exata de 2 Hz no P/Invoke do SimConnect) segue **em validação** no espelho `docs/lacunas.md`; não foi promovida nem fechada aqui.

| ID | Lacuna | Impacto | Padrão / decisão | Status |
|---|---|---|---|---|
| **L-W6** | `ortho.basemap.json` não casa com o glob `*.v1.json` de `scripts/validate_contracts.py` | `just validate` não cobre o schema nem o exemplo | Manter o nome do ALVO e acrescentar checagem explícita com `Draft202012Validator.check_schema` no gate da Lane A; `scripts/**` não é editado | 🟡 Aberta — contornada no gate |
| **L-W7** | Como os services publicam no WS 9001 sem editar `sim-bridge/` | Bloqueava M2.4; `sim-bridge` já era o servidor da porta 9001 | Ratificada em 05/12/2026: relay de tópicos da fatia (`packages/ws-relay`, read-only) é o servidor em 9001 e preserva `/sim`; `sim-bridge` segue intacto em `--ws-port 9002`; services publicam via ingest 9003 | ✅ Ratificada — spawn liberado |
| **L-W8** | `docs/agent-architecture.md` §7 proíbe `packages/**`, mas o ALVO exige `packages/weather-svc`, `traffic-svc`, `sdr-stub` | Contradição entre camada de orquestração e módulos de produto | Interpretar a restrição §7 como válida para a camada de orquestração, não para os módulos desta fatia | 🟡 Aberta — interpretação adotada |
| **L-W9** | Quem executa o crítico visual cego e onde entra o humano spot | Define a régua do gate B | Sessão B recebe só as imagens embaralhadas, sem código e sem regras; humano faz spot no push | 🟡 Aberta — padrão adotado |
| **L-T3-WAIVER** | T3 humano ainda não observado, mas baseline pós-lane-5 exigida | Merge em `main` antes do registro humano | Operador ratificou waiver explícito em 05/12/2026 apenas para baseline (`b4b8df0`). A tag `wave-0` (`5a71740`) e o push de `main` foram publicados sob esse waiver; a tabela T3 em `docs/04-desenvolvimento/waves.md` segue **pendente** | ⚠️ Waiver registrado — não é T3 verde |

| ID | Lacuna | Impacto | Padrão / decisão | Status |
|---|---|---|---|---|
| **L-W10** | Porta TCP 9001 ocupada por processo órfão do `sim-bridge` (PID 48084, 12/05 16:45) após execução sem `just cleanup`; SO exibiu situação confusa via `excludedportrange`/winnat | Gate literal `validate_stream.py` falhou com conexão recusada; operador rodou `just cleanup` e liberou o processo | Causa identificada (processo vivo, não reserva permanente). Gate literal reexecutado com relay na 9001 + bridge em 9002: **26 mensagens válidas, exit 0**. Código mantém defaults 9001/9003 | ✅ Fechada — causa confirmada (`just cleanup`) |
| **L-W13** | Gestão de portas e descoberta: sem “porteiro/gateway reverso”, o cliente não sabe a porta real do relay/bridge e sobrevivência a órfãos depende de `just cleanup` manual | Porta 9001 pode estar ocupada por processo órfão; integração humana frágil | **Resolvida pelo `just up` (`3d0b582`).** O launcher negocia portas (`pick_free_port`, preferida 9001 → 9101/9102), publica `logs/endpoint.json` e grava `packages/companion-hud/js/endpoint.js` (`window.FOTON_WS_PORT`), lido por `ws-client.js` (`/sim`) e `kneeboard/feed.js` (`/kneeboard`). `logs/stack.lock` garante uma única stack por host; portas ocupadas só são reconquistadas se o dono for reconhecidamente um serviço deste repo — processos desconhecidos nunca são encerrados, e o launcher não usa `just cleanup`. No shutdown, `endpoint.js` é restaurado e lock/endpoint são removidos. **Evidência literal (06/12/2026, `just up-replay`):** `logs/stack.lock` = `{"pid": 48020, "started_utc": "...", "owner": "stack_up.py"}`; `logs/endpoint.json` = `{"pid": 48020, "mode": "replay", "hud": "http://127.0.0.1:8080", "websocket": "ws://127.0.0.1:9001/sim", "bridge_ws": "ws://127.0.0.1:9002/sim", "ingest": "http://127.0.0.1:9003/publish", "kneeboard_paths": ["/weather","/traffic","/sdr","/basemap"], "services": {...6 PIDs...}}`; `js/endpoint.js` = `window.FOTON_WS_PORT = 9001;`. Os dois arquivos de `logs/` são efêmeros (removidos no shutdown) — a evidência é a captura durante a stack ativa | ✅ Fechada — implementada e verificada em 06/12/2026 |
| **L-W14** | Idempotência e múltiplas instâncias: risco de mais de um `sim-bridge`/relay, filas/mensageria e conflitos (incluindo vários FSX no mesmo host) | Publicação duplicada, métricas e estado inconsistentes no WS 9001; integração não determinística | **Parcialmente mitigada, permanece aberta.** O `logs/stack.lock` + PID vivo resolve apenas duplicidade de *launcher* (duas stacks do mesmo repo); `event.envelope.v1` continua sem `instance_id`, não há roteamento por instância nem fila/mensageria, e o `sim-bridge` reutilizado é detectado por processo, não por identidade declarada. **Desdobramento futuro:** ADR para estender o envelope (ou cabeçalho de roteamento) com `instance_id`, tópicos/consumidores por instância, negociação explícita do “negociador” e fila quando houver rede local ou vários simuladores. Não alterar `contracts/**` nesta lane | 🟡 Aberta — plano registrado, sem código nesta fatia |
| **L-W11** | `event.envelope.v1` tem enum fechado; os 4 tópicos novos não são aceitos por validador estrito do envelope | Contratos publicados pelo relay, mas um consumidor estrito do envelope v1 rejeitaria os tópicos novos | Envelope preservado; compatibilidade provada no nível `payload` (M1.2). Estender o enum exige ADR fora desta fatia | 🟡 Aberta — ADR pendente |
| **L-W12** | Paths externos do relay (`/weather`, `/traffic`, `/sdr`, `/basemap`) são distintos de `/sim` | Se o HUD assumir `/sim` para tópicos externos, a integração bloqueia | Lane B abre conexão própria em `/kneeboard` (path agregado); `ws-client.js` intacto no `/sim`; verificado no gate de integração | ✅ Fechada na integração |

### Regressão pós-aprovação

Se qualquer gate da fatia falhar após aprovação: `revert -m 1` do merge correspondente e motivo registrado neste arquivo e em `STATE.md` do hub.
