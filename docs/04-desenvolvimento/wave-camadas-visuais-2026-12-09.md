# Wave — Camadas visuais de dados no Companion HUD (2026-12-09)

**Status:** planejada, pronta para execução em 3 worktrees.  
**Base:** `main@4bc532a` (`main...origin/main`, `git status --porcelain` vazio no snapshot).

## 0. Estado da execução (2026-12-09, 08:16 local)

| Lane | Estado | Commit | O que foi entregue | O que falta |
|---|---|---|---|---|
| **A — Dados/contratos** | `MILESTONE`, viva (pid 25384) | — | 15 arquivos em escrita: `contracts/fires.state.v1.json`, `imagery.layer.v1.json`, `thermal.index.v1.json`, `wx.aloft.v1.json` + exemplos; `relay.py`, `adapters/generic.mjs`, `publish.mjs`, ajustes em `weather.state`/`payload` | commit, gates G-A1/G-A2, `kernel:once` online com 0 rejeições |
| **B — Compositor visual** | `DONE` | `4b55f0b` | 11 arquivos / 772 linhas: `map.js` com registry de overlays (`getOverlays`, `setOverlayAlpha`, `setOverlayContrast`), drawers `fires/winds/radar/clouds/series/enrichment`, legenda `#hudLegend`, sliders globais de alfa/contraste | **produtores de dado não ligados**: os drawers só pintam quando recebem `setData` — hoje ninguém alimenta |
| **C — Verificação cega** | `FAIL` | `82ff7230…` | E2E, script de captura, manifesto cego e auditoria visual | 4 testes passaram (viewports sem erro de console); 10 falharam porque a lane validou na base `6f1876e`, sem ver B/A — **race de paralelismo, não defeito de código** |

### 0.1 Dependência obrigatória pós-merge (antes do `G-FINAL`)

A entrega da Lane B ainda é **desenho sem dado**. A integração abaixo é parte desta wave — não pode ser empurrada para o saneamento:

| Ação | Produtor → overlay | Gate |
|---|---|---|
| Ligar contratos publicados ao `HUD_OVERLAYS.setData` | `weather.state` → `wx`/`metar`; `traffic.state` → `traffic`; `source.series.v1` → `series`; `fires.state.v1` → `fires`; `imagery.layer.v1` → `radar`/`clouds`; `wx.aloft.v1` → `winds`; `terrain.tile` → `elev` | **I-1**: com WS mock contendo payload real, cada overlay desenha; sem payload, nenhum traço e badge honesto |
| Probe online real (2 chamadas/min) com parecer | `source.probe.v1` → `/sources/status` → HUD | **I-2**: `kernel:once` sem `FOTON_OFFLINE` → 0 rejeições e `count>0` com parecer |
| Reexecutar os gates da Lane C **após** o merge de A+B | E2E de overlays + capturas | **I-3**: 0 erros de console; pelo menos os 10 testes que falharam por race agora verde |
| Julgamento cego das capturas | manifesto A/B embaralhado | **I-4**: crítico visual sem código/regras, severidade ≤ "Menor" |

**Lição de processo:** gates que dependem de integração entre lanes não podem rodar dentro de uma lane paralela. O watcher deve liberar o merge antes de I-1…I-4.

### 0.2 Merges realizados e lanes de fechamento

- Merges em `main`: A `6212845`, B `54fcb65`, C `e8256cf` (`--no-ff`, posse disjunta confirmada: A∩B=A∩C=B∩C=0).
- Baseline pós-merge verde: contratos **19/19**, HUD **133/133**, kernel **60/60**, relay **56/56**.
- **LANE I (integração):** worktree `L:\LABORATORIO\foton-overlays-integration`, branch `feat/overlays-integration`, prompt em `C:\Users\Lucas\AppData\Local\Temp\opencode\fotonfsx-overlays-hub\integration\prompt.md`. Escopo fechado: ligar `setData` aos tópicos reais via store/barramento, registrar `radar`/`series`, corrigir a auditoria de payload e o detalhe de fonte declarada. Métricas anti-storm obrigatórias: `stats().fetches === 0` e `stats().newSockets === 0`. Modelo único `openrouter/nvidia/nemotron-3.5-super-vl:free`.
- **LANE V (verificação cega):** worktree `L:\LABORATORIO\foton-overlays-verify`, prompt em `...\hub\verify\prompt.md`. Não lê código, diffs nem commits — só comandos, manifests e capturas A/B embaralhadas. Fail imediato se `fetches`/`newSockets` diferentes de zero.

## 1. Objetivo

Fazer o mapa do HUD entregar **camadas sobrepostas com alpha e contraste** — queimadas, nuvens, ventos, termais e plot dos dados já existentes — com **degradação graciosa e sem dado fabricado**. O foco não é criar botões: é ligar os que já existem e fechar a desconexão entre contratos, relay e renderização.

## 2. Decisões do operador (2026-12-09)

| ID | Decisão |
|---|---|
| D1 | Subset funcional primeiro: **queimadas + ventos + radar**; nuvens/termais na esteira seguinte. |
| D2 | Satélite real quando o probe dispara disponível; na ausência, **proxy de modelo honesto** (`cloud_cover` / índice derivado) com selo `derivado` e proveniência. Degradação graciosa sempre entregando dados — nunca imagem inventada. |
| D3 | "Print/plot no mapa" = **heatmap + marcadores** e **séries do kernel** no mapa. Sem export PNG/PDF. |
| D4 | **Validação online real** com limite de **2 chamadas/min por fonte**, parecer visível no HUD. |
| D5 | Cadeia de modelos: **DeepSeek V4.1 Flash → Big Pickle → Flint 40B → Nemotron 3.5 Super VL Free**. |

## 3. Evidência de inventário (por que esta wave existe)

| Achado | Evidência rastreável |
|---|---|
| 11 botões de camada, **8 sem implementação** | `packages/companion-hud/index.html:41-55`; `js/shell.js:860` chama `setShowFires/Wind/...`; `js/map.js:573-598` não implementa nenhum desses setters |
| Compositor é DOM/SVG hand-rolled, sem WebGL | `js/map.js:39-60` (tiles + SVG z 12/15); `js/kneeboard/panels/basemap.js:40-45` (ESRI z 2); faixa livre **z 3–11** |
| Só tráfego e basemap são overlays reais | `panels/traffic.js:116-122` → `HUD_MAP.setTraffic`; `panels/weather.js:119-155` só escreve texto |
| Contratos de overlay não existem | `contracts/` tem 15 schemas; ausentes `fires.state`, `imagery.layer`, `wx.aloft`, `thermal.index`, `catalog.scene`, `terrain.tile` |
| Relay não aceita esses tópicos | `packages/ws-relay/relay.py:332-351` (`TOPIC_CONTRACTS`) |
| Fase D (tiles/SWR) não ligada | `docs/source-kernel/STATUS.md:49`; `docs/audits/audit-fontes-externas-2026-12-07.md:34-36` |
| Suíte de camadas está silenciosa | `packages/companion-hud/tests/e2e/test_hud_layers_e2e.py:42` — `pytestmark = pytest.mark.skip` em todo o módulo |
| Blueprint visual existe, mas é mockup | `mockups/mockup_CompanionHUD_2026-12-06_01.html:1128-1230` (`L.layerGroup`, `opacity`, `fillOpacity`, setas de vento) |

## 4. Escopo

| Item | Entrega | Verificador |
|---|---|---|
| **M1** | Contratos + exemplos + allowlist do relay para `fires.state`, `imagery.layer`, `wx.aloft`, `thermal.index`; reuso de `source.series` | A |
| **M2** | `window.HUD_OVERLAYS` (`register/setAlpha/setContrast/setVisible/getState/list`), faixa z 3–11, CSS custom properties por camada | A + reviewer cego |
| **M3** | Subset real: heatmap de queimadas com FRP, setas de vento por nível, tiles de radar RainViewer + legenda | B (crítico visual cego) |
| **M4** | Nuvens e termais com satélite → proxy `derivado` na ausência | A + B |
| **M5** | Plot de séries do kernel no mapa (canvas 2D já existente em `shell.js:774-775`) | B + analista de dados |
| **CENA** | 0 toggles cegos, legenda, chips de proveniência, contraste legível em 4 viewports, 0 erros de console | B (cego) + A |
| **DATASETS** | Probe online real 2/min com parecer; séries no SQLite; nenhum valor fabricado | A (analista de dados) |

## 5. Matriz de posse (disjunta — L7/G18)

| Lane | Missão | Posse exclusiva | Não pode tocar | Modelo principal | Fallback | Timeout |
|---|---|---|---|---|---|---|
| **A — Dados/contratos** | M1 + DATASETS | `contracts/**`, `source-kernel/registry/sources.yaml`, `source-kernel/src/adapters/**`, bloco de validação de `source-kernel/src/publish.mjs`, `packages/ws-relay/relay.py`, `packages/ws-relay/tests/**`, `source-kernel/tests/**` | `packages/companion-hud/**` | DeepSeek V4.1 Flash | Big Pickle → Flint 40B → Nemotron 3.5 Super VL Free | 60 min |
| **B — Compositor visual** | M2–M5 + CENA (código) | `packages/companion-hud/js/map.js`, `js/overlays/**`, `css/layers.css`, faixa de mapa em `css/style.css`, `index.html` (layer bar/controles), `js/shell.js` (wiring), `js/kneeboard/panels/basemap.js` | `contracts/**`, `source-kernel/**`, `packages/ws-relay/**` | DeepSeek V4.1 Flash | Big Pickle → Flint 40B → Nemotron 3.5 Super VL Free | 60 min |
| **C — Verificação cega** | E2E + capturas + manifesto cego | `packages/companion-hud/tests/e2e/test_hud_overlays_e2e.py`, `tests/e2e/hud_overlays_capture.mjs`, `tests/unit/overlays.test.mjs`, `docs/screenshots/overlays/**`, `docs/audits/audit-visual-overlays-2026-12-09.md` | Código, commits e raciocínio das Lanes A/B; recebe só A/B embaralhado + contrato de interface | Big Pickle | Flint 40B → Nemotron 3.5 Super VL Free → DeepSeek V4.1 Flash | 60 min |

Regra de ouro: interseção de `git diff main...<lane> --name-only` entre lanes deve estar **vazia** antes de cada merge.

## 6. Hub, worktrees e resume

- Hub: `C:\Users\Lucas\AppData\Local\Temp\opencode\fotonfsx-overlays-hub\` (`STATE.md`, `prompt.md`, `lacunas.md`, `guards.md`, `laneX/status.json`, `laneX/lane.log`).
- Worktrees: `L:\LABORATORIO\foton-overlays-laneA`, `...laneB`, `...laneC`, branches `feat/overlays-laneA/B/C`, criados de `main@4bc532a`.
- `status.json`: `{lane, state: MILESTONE|DONE|FAIL, milestone, ts, note, pid}` — escrito ao iniciar e ao terminar; `pid` do processo headless.
- Resume: **sempre** ler `STATE.md` do hub; nunca memória da conversa.
- Watcher: aguarda as 3 lanes, timeout 60 min/lane, kill por `pid`; não aceita `DONE` sem conferir `pid`/evidência (teste de não-vacuidade: status fake `DONE` e `MILESTONE` expirado devem ser acusados).

## 7. Gates (artefato + comando reproduzível)

| Gate | Comando | Falha plantada que deve ser acusada |
|---|---|---|
| G-A1 | `py -3 scripts/validate_contracts.py` → 19 pares; `kernel:once` online → 0 rejeições | Remover `fires.state` do `TOPIC_CONTRACTS` → `400 topico desconhecido` |
| G-A2 | `parecer`/`provenance`/`basis` + chip `derivado` no HUD; analista reproduz do probe | Fixar hotspot em lat/lon constante no adapter |
| G-B1 | `pytest .../test_hud_overlays_e2e.py -q` | Comentar corpo de `setShowFires` → contagem de marks não muda |
| G-B2 | E2E lê `getComputedStyle().opacity`/`filter` antes/depois do slider | Slider só altera `aria-pressed` |
| G-B3 | E2E com `imagery.truecolor` ausente exige proxy visível e rotulado | Proxy condicionado ao sucesso do satélite |
| G-C1 | `docs/screenshots/overlays/blind-manifest.json` com A/B embaralhado | Entregar commit/diff ao crítico cego |
| G-C2 | `node tests/e2e/hud_sources_navigation.mjs` → 0 erros; `node tests/contrast.mjs`; `node tests/bundle-size.mjs` | `console.error` no toggle |
| G-FINAL | Todos acima + HUD 133/133 + novos, kernel 56/56, relay 50/50, contratos 19/19, `git status --porcelain` limpo | `basis:'derived'` sem chip na tela |

## 8. Rollback

Qualquer item aprovado que regressar: `git revert` do **commit inteiro**, reabertura do item e motivo em `docs/audits/audit-visual-overlays-2026-12-09.md`. Nunca "corrigir com outro commit". Se uma lane falhar, rollback apenas daquela lane e merge abortado.

## 9. Ordem de merge

A → B → C. Antes de cada merge: diff-intersection vazio. Depois do merge final: G-FINAL. Nenhum push antes de G-FINAL verde.

## 10. Premissas (`a ratificar`)

P-1 DOM/SVG hand-rolled com faixa z 3–11 (não trocar por Leaflet/MapLibre); P-2 1 iteração por item; P-3 duplo-cego; P-4 worktrees + headless; P-5 resume por `STATE.md`; P-6 sem export PNG/PDF.

## 11. Artefatos do planejamento

Prompt completo, `lacunas.md` (14 lacunas), `guards.md` (18/18 aprovados com receitas de plantio de defeito) e `STATE.md` estão no hub (seção 6). A instalação local da skill `prompt-architect` não contém `references/`; a estrutura canônica de 9 blocos foi extraída do próprio `SKILL.md` (lacuna L14).
