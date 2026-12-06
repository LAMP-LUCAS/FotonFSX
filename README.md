# Plêiades FSX (FotonFSX)

> *"Motor de 2006, cérebro de 2026, custo de comunidade."*

Ecossistema modular, open source e gratuito por padrão para modernizar o **Flight Simulator X: Steam Edition (FSX:SE)** mantendo o processo de 32-bit livre de sobrecarga: **o FSX só renderiza; todo o resto roda fora do simulador** via contratos JSON Schema e WebSocket.

---

## O que este projeto se propõe a fazer

O FSX:SE é uma aplicação **32-bit** com teto rígido de **4 GiB de VAS (Virtual Address Space)**. Qualquer sobrecarga adicional dentro do processo do simulador aumenta o risco de *Out of Memory* e travamentos. O Plêiades FSX isola toda a inteligência fora do `fsx.exe`, deixando o simulador responsável apenas pela renderização.

### Objetivo principal

Criar uma camada externa de telemetria, monitoramento de memória e interface auxiliar que roda **fora** do processo do FSX, comunicando-se através de um **barramento WebSocket local** na porta `9001`, usando **contratos JSON Schema Draft 2020-12** como fonte única da verdade entre módulos.

### Como pretende fazer

| Pilar | Decisão | Justificativa |
|-------|---------|---------------|
| **Isolamento do legado** | `sim-bridge` em **.NET 8 x86** (`win-x86`) | A DLL gerenciada oficial do SimConnect SDK é x86; processos x64 não a carregam (`BadImageFormatException`). |
| **Comunicação** | **WebSocket `ws://localhost:9001/sim`** + **JSON Lines** | Protocolo simples, de baixo overhead, compatível com qualquer linguagem (C#, Python, JS). |
| **Contratos** | **JSON Schema Draft 2020-12** fechados (`additionalProperties: false`) | Garante que nenhum módulo envie ou receba campos inesperados; versão explícita dos dados. |
| **Orquestração** | `just` como task runner único | Unifica Python + .NET + Web em um único comando, sem acoplamento entre packages. |
| **Hardware alvo** | Host de **12 GB RAM** (dev: ~15,7 GB) | FSX consome até 4 GiB + Windows ~3 GB, sobrando ~4–5 GB para serviços; orçamento Onda 0: `<= 512 MB`. |
| **Segurança** | **Onda 0 é estritamente Read-Only** no SimConnect | Nenhum comando é escrito no simulador; *safety-envelope* fica para a Onda 1. |

---

## Arquitetura (Onda 0)

```text
FSX:SE (32-bit) ──[SimConnect]──► sim-bridge (.NET 8 x86) ──[WS :9001]──► companion-hud (:8080)
                                       │                                       │
                                       ├─ sim.state.v1  (2 Hz)                  ├─ Mapa Leaflet + OSM
                                       ├─ vas.metrics.v1 (1 Hz)                ├─ Telemetria + Latência
                                       └─ Blackbox (.jsonl)                    └─ Alertas VAS (3.4/3.6 GiB)
```

- **sim-bridge**: Lê 5 SimVars (`lat`, `lon`, `alt_ft`, `ias_kts`, `hdg_deg`) a 2 Hz e coleta `fsx_vas_bytes` + `services_ram_bytes` a 1 Hz via `System.Diagnostics.Process` (Win32, sem tocar no VAS do simulador). Publica ambos no WebSocket 9001 encapsulados em `event.envelope.v1`. Suporta modo `--replay` para funcionar sem FSX aberto.
- **companion-hud**: HTML/JS vanilla (sem framework) servido via Python `http.server` na porta `8080`. Mapa Leaflet + OpenStreetMap com interpolação visual suave (2 Hz → 30–60 fps), barra VAS com alertas em 3.4 GiB (atenção) e 3.6 GiB (crítico), painel de telemetria e latência.
- **contracts/**: Fonte única da verdade. 4 schemas + exemplos, todos validados com `jsonschema`.

---

## Roadmap (Waves)

### Onda 0 — MVP Streamável (concluída)
**Deadline:** 05/12/2026 19:00

| Item | Status | Descrição |
|------|--------|-----------|
| `contracts/` | ✅ | 4 schemas (`event.envelope.v1`, `sim.state.v1`, `vas.metrics.v1`, `radio.adapter.v1`) + exemplos, validados |
| `packages/sim-bridge/` | ✅ | Daemon .NET 8 x86: 5 SimVars a 2 Hz + VAS a 1 Hz + Blackbox `.jsonl` + modo `--replay` |
| `packages/companion-hud/` | ✅ | HUD web: mapa Leaflet + interpolação, barra VAS, telemetria, latência, porta 8080 |
| `docs/` | ✅ | PRD v2.1, ADR-001 a 005, docs de módulo, guias de setup, TDD tiers, roadmap |
| `justfile` + automação | ✅ | `just bootstrap`, `just validate`, `just wave-check`, `just hud` |

### Onda 1 — Fundação Completa & Rádio (pós-live)
- `packages/sim-mock/`: servidor dedicado de replay (`--speed`, `--loop`)
- `packages/console-orchestrator/`: supervisor Python com health checks e restart automático
- `packages/vas-guardian/`: recorte pré-voo de `Scenery.cfg` + ação automática em `>= 3.6 GiB`
- `packages/radio-svc/`: implementação dos 3 modos e adapter `T0 chatter`
- `demos/wave-0.mp4` / `demos/wave-1.mp4` via Git LFS

### Ondas Futuras (2–4)
- **Onda 2:** `weather-svc` (METAR NOAA/FSXWX) + `traffic-svc` (OpenSky/LLTX + poda AI)
- **Onda 3:** `kb-rag` (3 camadas) + `copilot-mcp` (OpenRouter free + fallback local `<= 3B`) + STT/TTS
- **Onda 4:** `tiles` com kill switch de VAS + P&D gráfico

---

## Progresso (Implementado vs Restante)

### ✅ Implementado na Onda 0

- **Contratos:** 4 JSON Schemas Draft 2020-12 fechados, exemplos validados com `jsonschema` (exit 0)
- **sim-bridge:** .NET 8 x86 compila (0 erros, 0 avisos); modo `--replay` publica `sim.state` a 2 Hz e `vas.metrics` a 1 Hz no WebSocket 9001; smoke test aprovado via WebSocket real
- **companion-hud:** HUD web funcional com mapa Leaflet, interpolação visual, barra VAS (verde/amarelo/vermelho), telemetria formatada, porta 8080
- **Documentação:** PRD v2.1, 5 ADRs, docs de 3 módulos, guias de setup, TDD tiers, roadmap de waves, lacunas, 14 guards ✅
- **Automação:** `scripts/bootstrap.ps1`, `scripts/validate_contracts.py`, `justfile` com targets `bootstrap`, `validate`, `test-t0`, `test-t1`, `wave-check`, `hud`, `stream`

### ⚠️ Restante / Conhecido

| Item | Status | Observação |
|------|--------|------------|
| Build live com FSX real | ⚠️ Parcial | O modo replay funciona; o modo live requer a DLL do SimConnect SDK compatível (atualmente bloqueada por `CS0246` na DLL referenciada) |
| `dotnet test` (xunit) | ⚠️ Parcial | Projetos de teste criados; pacotes NuGet (xunit) não restauráveis sem rede no host atual |
| T3 manual (voo real) | ⬜ Pendente | Apenas operador humano, não em loop (regra R04); registrar em `waves.md` |
| `seed-wave0.jsonl` com dados `live` | ⬜ Pendente | Atualmente sintético (`source: "synthetic"`); deve ser substituído após o primeiro T3 |

---

## Estrutura do Repositório

```
contracts/              Fonte única da verdade (JSON Schemas + exemplos)
docs/                   Documentação executável (PRD, ADRs, módulos, guias, waves)
packages/sim-bridge/    Daemon .NET 8 x86 — ponte SimConnect ↔ WebSocket
packages/companion-hud/ HUD web — HTML/JS + Leaflet + Python http.server
scripts/                Automação (bootstrap.ps1, validate_contracts.py)
justfile                Task runner único
tests/verification/     Relatórios de verificação (V1 regra, V2 cego)
recordings/             Blackbox .jsonl (seeds versionados via .gitignore)
```

---

## Como Começar (Bootstrap)

Execute a partir da raiz do repositório:

```powershell
.\scripts\bootstrap.ps1
just validate
just hud
```

O `bootstrap.ps1` instala `just`, `git`, `git lfs`, `.NET 8 SDK x86` e Python, cria o `.venv` isolado, configura o Git LFS e valida os contratos.

### Validação de ambiente (sem instalar nada)
```powershell
just check-env
```

### Comandos úteis
```powershell
just bootstrap   # instala dependências e valida contratos
just validate    # valida os 4 pares schema ↔ exemplo
just test-t0     # testes de contrato (tier 0)
just test-t1     # testes de integração (tier 1)
just wave-check  # gate completo da Onda 0
just hud         # sobe o companion-hud na porta 8080
just stream      # sobe sim-bridge + companion-hud
just up          # sobe a stack completa de forma ordenada e segura (Onda 0 + Fatia 1)
just up-replay   # o mesmo, sem FSX (replay)
just up-status   # inspeciona a stack em execução
```

O `just up` faz preflight, detecta bridge/stack já rodando (pergunta se derruba
ou reutiliza), sobe os serviços em ordem com health gates, negocia a porta do
WebSocket via `js/endpoint.js` e encerra tudo com Ctrl+C. Detalhes em
`docs/04-desenvolvimento/stack-up.md`.

---

## Regras de Ouro (R01–R12)

- **Nunca** tocar em `fsx.exe`, `api.dll` ou arquivos da instalação do FSX (`L:\SteamLibrary\steamapps\common\FSX`).
- **Nunca** commitar binários (`*.exe`, `*.dll`, `*.mp4` fora do LFS).
- **Nunca** importar código entre `packages/`; toda comunicação inter-módulos passa exclusivamente pelo WebSocket/Event Bus com schema versionado.
- **Nunca** executar `T3` (teste com FSX real) em loop automatizado — apenas execução manual humana.
- **Nunca** escrever comandos no simulador na Onda 0 (safety-envelope fica para a Onda 1).

---

## Plano C — Backup de demonstração (pré-live)

Como contingência para falha de hardware/internet na live das 19h, é mantida uma gravação de tela de um run perfeito do ciclo completo (Plano C):

- Abrir FSX → Conectar (P/Invoke nativo) → Mover avião (mapa responde em tempo real) → Fechar FSX (fallback gracioso, HUD continua) → Reconectar.
- O vídeo é gravado localmente pelo operador durante o ensaio geral (OBS ou similar).
- Se o repo usar Git LFS para `demos/`, o vídeo é commitado em `demos/wave-0-backup-run.mp4` (o `.gitignore` já designora `demos/wave-*.mp4`). Caso o arquivo seja muito grande, fica fora do repo e o caminho local é documentado neste README como "Backup de demonstração disponível localmente".
- O vídeo é um seguro, não a entrega principal: a entrega principal é a live real.

Roteiro do ensaio: `docs/demo-script.md` (seções Money Shot e Caos Controlado). Estado congelado: tag `wave0-live`.

---

## Licença

Open source e gratuito por padrão. Consulte `docs/` para decisões arquiteturais (ADR-001 a ADR-005) e `lacunas.md` para rastreamento de pendências.