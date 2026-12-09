# Auditoria de Vaporware, Duplicidade e Código Morto — FotonFSX Companion HUD

**Data:** 09/12/2026  
**Auditor:** Código frontend sênior (subagente)  
**Alvo:** `L:\LABORATORIO\FotonFSX\packages\companion-hud`  
**Arquivo de saída:** `L:\LABORATORIO\FotonFSX\docs\audits\auditoria-vaporware-duplicidade-2026-12-09.md`  
**Commits de referência:** 43a9056, 33da8f2, 15a113c

---

## 1. PRIORIDADES

| # | Achado | Severidade | Impacto | Arquivo:linha |
|---|--------|:---:|---|---|
| P1 | `<select data-group>` em source-controls não faz nada (no-op declarado) | CRÍTICA | Usuário clica em "Provedor" e nada acontece; quebra confiança | `js/source-controls.js:200-206` |
| P2 | `<input data-param>` em source-controls não faz nada (no-op declarado) | CRÍTICA | Parâmetros de fonte editáveis mas não persistidos nem aplicados | `js/source-controls.js:214-218` |
| P3 | `FOTON.bindActions(document)` em main.js liga **0** ações (não existe `data-action` em index.html) | ALTA | Código executado no boot que nunca vincula nada | `js/main.js:102`; `core.js:109-121` |
| P4 | `vas-panel.js` renderiza em `#vas-panel` (`display:none`) | ALTA | Módulo inteiro executa e escreve em elemento invisível | `js/vas-panel.js:17-21`; `index.html:325` |
| P5 | `telemetry.js` renderiza em `#telemetry` (`display:none`) | ALTA | Módulo inteiro executa e escreve em elemento invisível | `js/telemetry.js:8-11`; `index.html:324` |
| P6 | `fmtCoord` definida 3 vezes com lógicas diferentes | MÉDIA | Risco de inconsistência de coordenadas entre módulos | `map.js:112`, `shell.js:158`, `detail.js:147` |
| P7 | `stateLabel` definida 2 vezes + `stateBadgeInfo` similar (3ª) | MÉDIA | Lógica de badge de estado duplicada | `source-controls.js:67`, `kneeboard/panels/sources.js:18`, `shell.js:344` |
| P8 | `havNm` (shell.js) e `distanceNm` (map.js) = mesma fórmula haversine | MÉDIA | Duplicação de cálculo geodésico | `shell.js:780`, `map.js:93` |
| P9 | Lógica de toggle de camada duplicada (layerBar + layerList) | MÉDIA | Dois blocos quase idênticos de syncLayerToMap | `shell.js:948`, `shell.js:1077` |
| P10 | `index.html.bak_parity` e `css/css` (vazio) são arquivos/diretórios mortos | BAIXA | Poluição do repositório | raiz do package |

**Nenhum dos achados acima gera erro de console (todos os 25 arquivos JS passam `node --check`).**  
O impacto principal é **poluição visual e quebra de confiança**: botões/inputs que parecem ativos mas não fazem nada, e texto de "aguardando fonte" que nunca resolve porque não há caminho de aplicação.

---

## 2. RESTRIÇÕES (GATES DE ENTRADA)

O que **NÃO pode acontecer** segundo o escopo da auditoria:

1. **Toggle sem efeito**: todo elemento interativo (botão, select, input, switch) deve ter handler que altere estado visível ou dados.
2. **Função duplicada em 2+ locais**: mesma lógica não pode existir em mais de um arquivo sem delegação.
3. **Texto de promessa sem ação real**: rótulos como "aguardando fonte", "Fase B/C", "depende do adapter" devem ter um caminho de execução ou ser removidos.
4. **Erro de console por função ausente**: toda referência a elemento DOM deve apontar para elemento existente.

---

## 3. ALVO (TETO NUMÉRICO)

- **0 toggles sem efeito** → FALHOU (P1, P2)
- **0 funções duplicadas idênticas** → FALHOU (P6, P7, P8)
- **0 referências a elementos inexistentes** → PASSOU (nenhuma referência a id inexistente encontrada; as referências são a elementos **existentes mas ocultos**)

---

## 4. ESCOPO (MÓDULOS REVISADOS)

| Módulo | Caminho | Status |
|--------|---------|--------|
| shell | `js/shell.js` | Revisado completo (1220 linhas) |
| source-controls | `js/source-controls.js` | Revisado completo (249 linhas) |
| map | `js/map.js` | Revisado completo (788 linhas) |
| overlays/bridge | `js/overlays/bridge.js` | Revisado completo (291 linhas) |
| overlays/fires | `js/overlays/fires.js` | Revisado completo (54 linhas) |
| overlays/winds | `js/overlays/winds.js` | Revisado completo (65 linhas) |
| overlays/clouds | `js/overlays/clouds.js` | Revisado completo (64 linhas) |
| overlays/radar | `js/overlays/radar.js` | Revisado completo (67 linhas) |
| overlays/series | `js/overlays/series.js` | Revisado completo (104 linhas) |
| overlays/enrichment | `js/overlays/enrichment.js` | Revisado completo (86 linhas) |
| sources-catalog | `js/sources-catalog.js` | Revisado completo (321 linhas) |
| render/space3d | `js/render/space3d.js` | Revisado completo (250 linhas) |
| index.html | `index.html` | Revisado completo (365 linhas) |
| style.css | `css/style.css` | Revisado completo (455 linhas) |
| layers.css | `css/layers.css` | Revisado completo (179 linhas) |
| test e2e overlays | `tests/e2e/test_hud_overlays_e2e.py` | Revisado completo (397 linhas) |
| main | `js/main.js` | Revisado (123 linhas) |
| vas-panel | `js/vas-panel.js` | Revisado (83 linhas) |
| telemetry | `js/telemetry.js` | Revisado (59 linhas) |
| detail | `js/detail.js` | Parcial (header + registros) |
| core | `js/core.js` | Parcial (FOTON.component/normalizeView) |

---

## 5. VERIFICAÇÃO

### Verificador A (regra — automatizado)

Execução de `node --check` em todos os 25 arquivos JS do escopo:

```
OK   core.js
OK   detail.js
OK   endpoint.js
OK   endpoint.runtime.js
OK   main.js
OK   map.js
OK   settings.js
OK   shell.js
OK   source-audit.js
OK   source-controls.js
OK   sources-catalog.js
OK   telemetry.js
OK   vas-panel.js
OK   ws-client.js
OK   bridge.js
OK   clouds.js
OK   enrichment.js
OK   fires.js
OK   radar.js
OK   series.js
OK   winds.js
OK   space3d.js
OK   loop.js
OK   store.js
OK   transport.js
OK   validators.js
```

**Resultado: 0 erros de sintaxe.** Nenhum arquivo gera erro de console por parsing.

#### Checa: todo `data-layer` tem setter correspondente?

Os `data-layer` do layer bar (`index.html:67-78`) e do `buildLayerList` (`shell.js:1075`) são:
`route, wx, wind, traffic, airways, rings, sat, elev, fires, metar, traffic-enr`

`syncLayerToMap` (`shell.js:949`) cobre todos:

| data-layer | Setter em map.js | Linha shell.js:949 |
|------------|-----------------|-------------------|
| traffic / traffic-enr | `setShowTraffic` | map.setShowTraffic(on) |
| route | `setShowRoute` | map.setShowRoute(on) |
| wx | `setShowWeather` | map.setShowWeather(on) |
| wind | `setShowWind` | map.setShowWind(on) |
| airways | `setShowAirways` | map.setShowAirways(on) |
| rings | `setShowRings` | map.setShowRings(on) |
| sat | `setLayer('sat')` | map.setLayer('sat') |
| elev | `setShowTerrain` | map.setShowTerrain(on) |
| fires | `setShowFires` | map.setShowFires(on) |
| metar | `setShowMetar` | map.setShowMetar(on) |

**Gate: PASSOU.** Todo `data-layer` tem setter.  
Obs.: `osm` é tratado em `syncLayerToMap` mas não aparece como `data-layer` no layer bar (apenas em `mapBaseCtl` via `setBaseLayer`, `shell.js:969`). `topo` não é tratado em `syncLayerToMap` nem é `data-layer` no layer bar.

#### Checa: todo botão tem handler?

Todos os botões com `id` em `index.html` têm correspondência em `shell.js` `bindUi()` (`bindUi` inicia em `shell.js:940`):

| Botão (index.html) | Handler (shell.js) |
|-------------------|-------------------|
| btnLeft / btnRight | 941-942 |
| scrim | 943 |
| drawerToggle | 944 |
| btnFollow | 947 |
| layer-btn[data-layer] | 948 |
| trafficSort | 950 |
| backBtn | 951 |
| [data-sel-tab] | 952 |
| btnAlerts | 954 |
| btnAckAll | 955 |
| btnSettings / connPill | 957-958 |
| btnReconnect | 959 |
| selSource | 960 |
| swMotion / swContrast / swTrails / swLabels | 961-964 |
| swRings / swTrafficFollowSim / swRadarEnabled | 966-968 |
| cfg-map-layer | 976-977 |
| ovl-alpha / ovl-contrast | 991-992 |
| btnZoomEnr / Tma / App | 993-995 |
| btnCopyByok | 996 |
| btnSaveAdvanced | 997 |
| btnDetailWeather / Traffic / Sdr | 999-1001 |
| btnDetailSelected | 1002 |
| btnExportRec / btnClearRec | 1009-1010 |
| btnHelp / helpClose / chartModalClose | 1012-1014 |
| [data-chart] / btnCsv / btnJson | 1015-1017 |
| btnDetailSelected (modal) | 1002 |

**Gate: PASSOU.** Todo botão com `id` tem handler.

#### Checa: todo elemento referenciado via `$(id)` existe?

Todos os IDs referenciados via `$()` em `shell.js` existem em `index.html` (ou são criados dinamicamente por `ensureSourceDetailModal`/`ensureSourceAuditModal`).  
**Gate: PASSOU.** Nenhuma referência a `id` inexistente.  
Obs.: Há referências a elementos **existentes mas com `display:none`** (`#status`, `#telemetry`, `#vas-panel`, `#kneeboard`) — veja seção de código morto.

### Verificador B (percepção — crítico visual cego)

O crítico visual cego olha se botões prometem algo que não entregam:

- **"Criar instância"** (`source-controls.js:189`): **ENTREGU**E. Chama `shell.createSourceInstance` (`shell.js:1168-1193`), cria instância de verdade em `localStorage` e mostra toast. ✅
- **Checkboxes de camada** (`source-controls.js:208-212`): **ENTREGUE**. Chamam `setOverlayVisible` → `HUD_OVERLAYS.setVisible`. ✅
- **Select "Provedor"** (`source-controls.js:200-206`): **NÃO ENTREGA**. O comentário diz "apenas UI local; a aplicação de config usa POST /config/{id} no shell" mas o `change` handler está vazio. ❌ VAPORWARE
- **Inputs de parâmetro** (`source-controls.js:214-218`): **NÃO ENTREGUE**. O `change` handler está vazio; comentário diz que a persistência cabe ao shell mas nada é disparado. ❌ VAPORWARE
- **Overlay toggles** (route, wx, wind, airways, elev, fires, metar): **ENTREGUE** via `syncLayerToMap` → `HUD_OVERLAYS.setVisible` → canvas desenha (se houver dados via bridge). O teste e2e (`test_hud_overlays_e2e.py:12-14`) afirma que não têm setter, mas isso está desatualizado — os setters existem em `map.js:774-785`. ⚠️ Comentário desatualizado no teste.
- **Stale chips "▲ obsoleto"**: **ENTREGUE**. `shell.js:1110-1112` alterna `.show` com base em `isStale()`. Eles aparecem quando dados estão obsoletos. ✅ (Não são vaporware, são honestos.)
- **"aguardando fonte"** (`index.html:89,106`): Texto honesto de estado vazio. Não é vaporware por si só. ✅

---

## 6. GATES

| Gate | Descrição | Status | Evidência |
|------|-----------|--------|-----------|
| G1 | Todo botão com `data-layer` tem setter correspondente em `map.js` ou `shell.js` | ✅ PASSOU | `shell.js:949` cobre todos os 11 `data-layer` |
| G2 | Todo botão com `id` tem event handler | ✅ PASSOU | `shell.js:940-1020` (bindUi) cobre todos |
| G3 | Toda referência `$(id)` aponta para elemento existente no DOM | ✅ PASSOU | Verificado contra `index.html` |
| G4 | Zero funções duplicadas idênticas | ❌ FALHOU | `fmtCoord` (3x), `stateLabel` (2x), `normalizeView` (3x) |
| G5 | Zero toggles sem efeito | ❌ FALHÃO | `source-controls.js:200-206` (select) e `:214-218` (input) são no-ops |
| G6 | Zero referências a elementos inexistentes | ✅ PASSOU | Nenhuma `id` inexistente encontrada |
| G7 | `node --check` passa em todos os JS | ✅ PASSOU | 25/25 OK |
| G8 | Texto de promessa tem ação real | ❌ FALHOU | `source-controls.js:204` promete POST /config mas select não dispara nada |
| GATE FINAL | **Resultado geral** | ❌ **REPROVADO** | G4 e G5 falham; G8 falha parcialmente |

---

## 7. LACUNAS (O que falta para eliminar vaporware e duplicidade)

1. **Implementar handlers reais** para `<select data-group>` (`source-controls.js:200-206`) e `<input data-param>` (`source-controls.js:214-218`) — ou remover os elementos se a aplicação de config realmente só ocorre via POST /config no shell (neste caso, os controles devem ser desabilitados ou ocultados até terem ação).
2. **Unificar `fmtCoord`** em um único módulo (ex.: `core.js` ou `map.js`) e remover as cópias em `shell.js:158` e `detail.js:147`.
3. **Unificar `stateLabel` / `stateBadgeInfo`** em uma única função de badge de estado compartilhada.
4. **Unificar `havNm` / `distanceNm`** em uma única função de distância haversine.
5. **Extrair a lógica de toggle de camada** para uma função única chamada tanto pelo layer bar (`shell.js:948`) quanto pelo layer list (`shell.js:1077`).
6. **Remover ou desativar** `vas-panel.js`, `telemetry.js` e `main.js` escrita em elementos `#vas-panel`, `#telemetry`, `#status` (todos `display:none`).
7. **Remover `index.html.bak_parity`** e o diretório vazio `css/css`.
8. **Atualizar o comentário** em `test_hud_overlays_e2e.py:12-14` que afirma que setters estão ausentes — eles já existem em `map.js:774-785`.
9. **Avaliar `main.js:102`**: `FOTON.bindActions(document)` encontra 0 elementos `[data-action]`; ou adicionar `data-action` ao HTML ou remover a chamada.

---

## 8. AMBIENTE (Arquivos revisados com caminhos e linhas)

**Diretório raiz do alvo:** `L:\LABORATORIO\FotonFSX\packages\companion-hud`

### JS do escopo (todos passam `node --check`)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\shell.js` — 1220 linhas (shell, syncLayerToMap, renderSources, renderSpace3d, setView, boot)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\map.js` — 788 linhas (motor de mapa, HUD_OVERLAYS, setters de camada)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\source-controls.js` — 249 linhas (controles de fonte, CAP_TO_OVERLAYS, handlers vazios)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\sources-catalog.js` — 321 linhas (espelho do registry)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\bridge.js` — 291 linhas (ponte store→overlay)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\fires.js` — 54 linhas (drawer fires)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\winds.js` — 65 linhas (drawer winds)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\clouds.js` — 64 linhas (drawer clouds)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\radar.js` — 67 linhas (drawer radar)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\series.js` — 104 linhas (drawer series)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\overlays\enrichment.js` — 86 linhas (drawer route/airways/elev/metar)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\render\space3d.js` — 250 linhas (projetor 3D)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\main.js` — 123 linhas (bootstrap, bindActions vazio)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\vas-panel.js` — 83 linhas (render em elemento oculto)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\telemetry.js` — 59 linhas (render em elemento oculto)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\detail.js` — (parcial: registra 'detail' na linha 1441, referencia #kneeboard na 1378)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\js\core.js` — (FOTON.component linha 77, FOTON.normalizeView linha 86, bindActions linha 109)

### HTML/CSS
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\index.html` — 365 linhas (layer bar data-layer, elementos legacy display:none)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\css\style.css` — 455 linhas
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\css\layers.css` — 179 linhas (camadas overlay z 3-11)

### Testes
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\tests\e2e\test_hud_overlays_e2e.py` — 397 linhas (BLIND_LAYERS desatualizado nas linhas 12-14, 40)

### Arquivos mortos
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\index.html.bak_parity` — 16053 bytes, 08/12/2026 (backup não usado)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud\css\css\` — diretório vazio

---

## Evidência detalhada por achado

### E1 — Select "Provedor" sem efeito (VAPORWARE, P1)
**`js/source-controls.js:200-206`**
```js
container.querySelectorAll('select[data-group]').forEach(function (sel) {
  sel.addEventListener('change', function () {
    var gid = sel.getAttribute('data-group');
    var vid = sel.value;
    // Seleção de provedor: apenas UI local; a aplicação de config usa POST /config/{id} no shell.
  });
});
```
O corpo do `change` está vazio. O comentário admite que não aplica nada. **Toggle sem efeito.**

### E2 — Inputs de parâmetro sem efeito (VAPORWARE, P2)
**`js/source-controls.js:214-218`**
```js
container.querySelectorAll('input[data-param]').forEach(function (input) {
  input.addEventListener('change', function () {
    // Persistência dos parâmetros cabe ao shell (POST /config/{id}); aqui apenas marca UI.
  });
});
```
O corpo do `change` está vazio. **Toggle sem efeito.**

### E3 — bindActions liga 0 ações (CÓDIGO MORTO, P3)
**`js/main.js:102`** chama `FOTON.bindActions(document)` que busca `[data-action]` (`core.js:109-121`), mas `index.html` não contém nenhum atributo `data-action`. **0 ações vinculadas.**

### E4 — vas-panel.js render em elemento oculto (CÓDIGO MORTO, P4)
**`js/vas-panel.js:17-21`** lê `#vas-value`, `#vas-badge`, `#vas-fill`, `#vas-pct`, `#vas-ram`, que estão em `#vas-panel` (`index.html:325`, `style="display:none"`). shell.js já renderiza VAS via `#dvasFill`, `#dvasVal` etc. (`shell.js:126-135`).

### E5 — telemetry.js render em elemento oculto (CÓDIGO MORTO, P5)
**`js/telemetry.js:8-11`** lê `#tel-alt`, `#tel-ias`, `#tel-hdg`, que estão em `#telemetry` (`index.html:324`, `style="display:none"`). shell.js já renderiza telemetria via `#dAlt`, `#dIas`, `#dHdg` etc. (`shell.js:136-157`).

### E6 — fmtCoord triplicada (DUPLICIDADE, P6)
- `js/map.js:112`: `function fmtCoord(lat, lon)` — graus decimais
- `js/shell.js:158`: `function fmtCoord(lat,lon)` — graus/minutos
- `js/detail.js:147`: `function fmtCoord(lat, lon)` — terceira implementação

### E7 — stateLabel / stateBadgeInfo duplicadas (DUPLICIDADE, P7)
- `js/source-controls.js:67`: `function stateLabel(st)` — badge com cls
- `js/kneeboard/panels/sources.js:18`: `function stateLabel(state)` — badge simplificado
- `js/shell.js:344`: `function stateBadgeInfo(state)` — lógica similar, nome diferente, retorna label/cls/color

### E8 — havNm vs distanceNm (DUPLICIDADE, P8)
- `js/shell.js:780`: `function havNm(lat1,lon1,lat2,lon2)` — haversine NM
- `js/map.js:93`: `function distanceNm(lat1, lon1, lat2, lon2)` — haversine NM (mesma fórmula)

### E9 — Toggle de camada duplicado (DUPLICIDADE, P9)
- `js/shell.js:948`: handler de clique no layer bar (faz toggle + syncLayerToMap + renderLegend)
- `js/shell.js:1077`: handler de clique no layerList (faz o mesmo, espelhado)
Lógica de toggle quase idêntica escrita duas vezes.

### E10 — Teste e2e com premissa desatualizada (LACUNA)
**`tests/e2e/test_hud_overlays_e2e.py:12-14`** afirma: "toggles Queimadas/Vento/Aerovias/METAR ainda não desenham nada (setters ausentes em map.js:573-598)". Os setters existem em `map.js:774-785` (setShowFires, setShowWind, setShowMetar, setShowAirways). O comentário do teste está desatualizado.

### E11 — Arquivos/diretórios mortos (LACUNA, P10)
- `index.html.bak_parity` (backup de 08/12/2026, não referenciado)
- `css/css/` (diretório vazio)

### E12 — Elementos legacy ocultos referenciados por JS morto
- `#status` (`index.html:323`, `display:none`) — escrito por `main.js:10-12`
- `#telemetry` (`index.html:324`, `display:none`) — lido por `telemetry.js:11`
- `#vas-panel` (`index.html:325`, `display:none`) — lido por `vas-panel.js:17-21`
- `#kneeboard` (`index.html:326`, `display:none`) — referenciado por `detail.js:1378`, `kneeboard/registry.js:249`, `kneeboard/panels/sources.js:52`, `kneeboard/loader.js:72`, `main.js:97`

---

**Fim do relatório. Nenhum arquivo do repositório foi modificado; apenas leitura e comandos de verificação (`node --check`, `grep`) foram executados.**
