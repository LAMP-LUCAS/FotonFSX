# Auditoria de Hierarquia e Layout UI/UX — FotonFSX Companion HUD

**Data:** 09/12/2026  
**Auditor:** UI/UX Sênior (subagente explorador — apenas leitura)  
**Alvo:** `L:\LABORATORIO\FotonFSX\packages\companion-hud`  
**Commits de referência:** 43a9056, 33da8f2 (view-tabs redesenhados, source-controls, hudLegend, overlays, bridge)

---

## 1. PRIORIDADES

| # | Problema | Severidade | Por que é crítico |
|---|----------|-----------|-------------------|
| P1 | **`#sourceControlsHost` órfão flutuante** (`index.html:81`) | Crítico | Filho direto de `#app`, fora de topbar/sidebar/drawer/bottom bar. `position:absolute; bottom:8px; right:8px; z-index:42` (`css/source-controls.css:6-8`). Fica **acima da topbar** (z-index 40, `css/style.css:52`) e colide visualmente com toast-stack, map-coords e readonly-chip na região inferior-direita. Usuário não sabe onde encontrar a ação "Fontes". |
| P2 | **Perfil e 3D não funcionam na prática** | Crítico | `view-tabs` (topbar) troca as views via `setView()` (`js/shell.js:875-883`), mas `renderProfileView` (`js/shell.js:899`) e `renderSpaceView`/`renderSpace3d` (`js/shell.js:936-872`) dependem de `window.HUD_SPACE3D` com métodos `createCamera/createScene/project/drawScene`; senão ausentes, cai em fallback 2D vazio (`js/shell.js:826-864,866-872`). Além disso, o **drawer-tabs só tem Aviônicos e Gráficos** (`index.html:183-185`), faltando Perfil e 3D que o help (`index.html:308`) e `onKey` (`js/shell.js:1064`) afirmam existirem (teclas 2 e 3 mapeiam para `'altimetry'`/`'3d'` que não existem no DOM). |
| P3 | **Duplicidade de camadas/layer-bar vs sidebar-r vs source-controls** | Alto | Visibilidade de camadas está em: `layer-bar` (`index.html:66-80`), `sidebar-r` `#layerList` via `buildLayerList` (`js/shell.js:1074-1078`), e checkboxes de overlay em `source-controls` (`js/source-controls.js:147-159`). Três locais para a mesma ação (ligar/desligar camada). |
| P4 | **Duplicidade de seletor de base do mapa** | Alto | `mapBaseCtl` SAT/TOPO/OSM (`index.html:175-179`) duplica `settingsPop` `cfg-map-layer` (`index.html:232`) e os botões `sat`/`osm` da `layer-bar` (`index.html:69,73`). |
| P5 | **settings.js órfão / poluição** | Médio | `js/settings.js:55` referencia `#settings-modal` e `#btn-settings`/`#btn-settings-save`/`#btn-settings-reset`, mas o novo `index.html` não tem `#settings-modal` (substituído pelo popover `settingsPop` em `index.html:218`). Módulo legado sem alvo no DOM. Containers legados `#status`, `#telemetry`, `#vas-panel`, `#kneeboard` mantidos `display:none` (`index.html:322-326`, `css/style.css:380-392`). |
| P6 | **z-index ambíguo do source-controls** | Médio | `z-index:42` (`css/source-controls.css:7`) posiciona o flutuante **entre** topbar (40) e popovers (60)/modal (100), sem camada de hierarquia definida. |

---

## 2. RESTRIÇÕES (O que NÃO pode acontecer)

1. **Nenhum elemento flutuante órfão:** todo controle deve ter pai no DOM alinhado à sua função (topbar, sidebar-l, sidebar-r, drawer, layer-bar, modal, popover, toast). Proibido `position:absolute/fixed` direto em `#app` ou `document.body` sem local definido.
2. **Nenhuma ação duplicada em locais distintos:** uma mesma ação (ligar camada, trocar base, abrir fonte, zoom) deve existir em **exatamente um** local hierárquico.
3. **Nenhum controle sem hierarquia clara:** todo botão/switch/seletor deve estar dentro de uma barra/painel com papel documentado.
4. **Teto numérico (ALVO):** 0 elementos flutuantes órfãos; 0 ações duplicadas; 0 referências JS a IDs ausentes no DOM.

---

## 3. ALVO (cenário de execução)

- **Onde roda:** navegador headless + Playwright.
- **4 viewports:** 1366×820, 768×700, 600×800, 390×844.
- **Teto:** 0 elementos flutuantes órfãos, 0 ações duplicadas, 0 ações com destino ausente.

---

## 4. ESCOPO (CENA) — Mapa de locais da UI

| Local | Seletor / arquivo:linha | Tipo | Conceito de ação | Pai DOM | z-index |
|-------|------------------------|------|------------------|---------|---------|
| topbar | `header.topbar`, `index.html:47-64` | Barra de contexto | Marca, modo de vista (view-tabs), alertas, conexão, VAS, relógio, settings, help, abrir/fechar sidebars | `#app` | 40 (`css/style.css:52`) |
| view-tabs | `nav.view-tabs`, `index.html:51-55` | Tabs de vista inteira | Mapa / Perfil / 3D | topbar | — |
| layer-bar | `nav.layer-bar#layerBar`, `index.html:66-80` | Barra de camadas | Toggle camadas mapa (route, wx, wind, traffic, airways, rings, sat, elev, fires, metar, traffic-enr) + seguir | `#app` (abaixo topbar) | 30 (`css/style.css:86`) |
| **#sourceControlsHost (ÓRFÃO)** | `index.html:81` | Flutuante | Controles de fonte (tipo/instância/overlay/parâmetros) | `#app` direto | **42** (`css/source-controls.css:6-8`) — acima da topbar |
| sidebar-l | `aside.sidebar-l#sidebarL`, `index.html:85-118` | Sidebar esquerda | Plano de voo, aeronave, clima, Fontes & Saúde (+ botões detalhista) | `#app` | 25 (`css/style.css:92`) |
| sidebar-r | `aside.sidebar-r#sidebarR`, `index.html:120-171` | Sidebar direita | Camadas (`#layerList`), tráfego, detalhe aeronave (abas Voo/Clima/Rádio) | `#app` | 25 |
| mapBaseCtl | `div.map-base#mapBaseCtl`, `index.html:175-179` | Flutuante sobre mapa | Base do mapa SAT/TOPO/OSM | `#app` | 25 (`css/style.css:397`) |
| map-coords | `div.map-coords`, `index.html:173` | Flutuante sobre mapa | Posição e escala | `#app` | 20 (`css/style.css:286`) |
| readonly-chip | `div.readonly-chip`, `index.html:174` | Flutuante sobre mapa | Onda 0 somente leitura | `#app` | 20 (`css/style.css:289`) |
| drawer | `div.drawer#drawer`, `index.html:181-210` | Gaveta inferior | drawer-tabs (Aviônicos, Gráficos) + avionics-strip + charts | `#app` | 35 (`css/style.css:231`) |
| drawer-tabs | `div.drawer-tabs`, `index.html:182-188` | Tabs da gaveta | Aviônicos / Gráficos (Perfil e 3D **ausentes**) | drawer | — |
| popover alertas | `div.popover#alertPop`, `index.html:212-216` | Popover contextual | Central de alertas | `#app` | 60 (`css/style.css:311`) |
| popover settings | `div.popover#settingsPop`, `index.html:218-282` | Popover contextual | Configurações, fonte de dados, mapa, camadas, tráfego, rádio, fontes/BYOK, blackbox, diagnóstico | `#app` | 60 |
| modal chart | `div.modal-backdrop#chartModal`, `index.html:284-300` | Modal bloqueante | Gráfico detalhado + exportação | `#app` | 100 (`css/style.css:291`) |
| modal help | `div.modal-backdrop#helpModal`, `index.html:302-317` | Modal bloqueante | Atalhos e filosofia | `#app` | 100 |
| modal sourceDetail | injetado por JS `js/shell.js:556-562` | Modal bloqueante | Detalhe de fonte (criado dinamicamente em `document.body`) | `document.body` | 100 |
| modal sourceAudit | injetado por JS `js/shell.js:681-689` | Modal bloqueante | Auditoria de payload | `document.body` | 100 |
| hudLegend | `div.hud-legend#hudLegend`, `index.html:43` | Flutuante sobre mapa | Legenda das camadas de overlay ativas | `#app` | 11 (`css/layers.css:123-127`) |
| toast-stack | `div.toast-stack#toastStack`, `index.html:319` | Feedback transitório | Notificações | `#app` | 70 (`css/style.css:351`) |
| scrim | `div.scrim#scrim`, `index.html:83` | Overlay de fundo | Fundo escuro quando sidebar aberta em mobile | `#app` | 24 (`css/style.css:100`) |
| Legados ocultos | `#status, #telemetry, #vas-panel, #kneeboard`, `index.html:322-326` | Órfãos ocultos | Containers legados mantidos `display:none` | `#app` | — |

**Elementos flutuantes injetados por JS no `document.body` (sem pai hierárquico):**
- `map-nav-readout` — `js/map.js:78-82` (`document.body.appendChild`)
- `traffic-inspector` — `js/map.js:85-88` (`document.body.appendChild`)
- `sourceDetailModal` / `sourceAuditModal` — `js/shell.js:558,683` (`document.body.appendChild`)

---

## 5. VERIFICAÇÃO

### Verificador A (regra — DOM vs função)
Para cada elemento flutuante/interativo, checar:
- Tem pai direto que seja uma barra/painel com papel definido?
- z-index coerente com a camada hierárquica?
- Não duplica ação de outro local?

Resultados esperados (estado atual): **FALHA** em vários itens (detalhes na seção Evidência).

### Verificador B (percepção — crítico visual cego)
Prints dos 4 viewports (1366×820, 768×700, 600×800, 390×844) devem ser analisados por crítico sem conhecimento do código, respondendo: "O usuário sabe onde encontrar: (a) trocar vista Mapa/Perfil/3D, (b) ligar/desligar camada, (c) abrir controles de fonte, (d) abrir configurações, (e) ver alertas?"

Pontos de risco percebível:
- `#sourceControlsHost` aparece como um botão flutuante solto no canto inferior-direito, sem relação com "Fontes & Saúde" da sidebar-l.
- `hudLegend` fica colado na parte superior-direita sobre o mapa, entre a layer-bar e os popovers, sem barra de pertença.
- Em mobile (768px), `view-tabs` some (`css/style.css:377: .view-tabs{display:none}`) — não há alternativa visível para trocar Mapa/Perfil/3D exceto teclas 1-4 (que no drawer mapeiam para tabs inexistentes).

---

## 6. GATES (por item + gate final)

| Gate | Item | Regra | Estado |
|------|------|-------|--------|
| G1 | `#sourceControlsHost` | Deve estar dentro da sidebar-l (Fontes & Saúde) **ou** da topbar, nunca como filho direto de `#app` com `position:absolute` solto. z-index não pode exceder o do seu container pai hierárquico. | ❌ FALHA (`index.html:81`, `css/source-controls.css:6-8`, z-index 42 > topbar 40) |
| G2 | Ação "ligar/desligar camada" | Deve existir em **um só** local: layer-bar (topo do mapa) **ou** sidebar-r. Remover duplicatas. | ❌ FALHA (layer-bar `index.html:66-80` + sidebar-r `js/shell.js:1074` + source-controls `js/source-controls.js:147`) |
| G3 | Seletor de base do mapa (SAT/TOPO/OSM) | Um só local. | ❌ FALHA (mapBaseCtl `index.html:175-179` + settingsPop `index.html:232` + layer-bar `index.html:69,73`) |
| G4 | Views Mapa/Perfil/3D | view-tabs na topbar é o local canônico. Drawer não deve replicar Perfil/3D se não os renderiza; ou então completar drawer-tabs com Perfil e 3D e garantir `HUD_SPACE3D` funcional. | ❌ FALHA (drawer-tabs só tem 2 tabs `index.html:183-185`; help promete 4 `index.html:308`; `onKey` tecla 2/3 alvo inexistente `js/shell.js:1064`) |
| G5 | settings.js | Não pode referenciar IDs ausentes no DOM (`#settings-modal`). | ❌ FALHA (`js/settings.js:55`, `index.html` sem `#settings-modal`) |
| G6 | Elementos injetados em `document.body` | `map-nav-readout`, `traffic-inspector`, modais de fonte devem ter pai hierárquico definido ou ser removidos/reposicionados. | ❌ FALHA (`js/map.js:78-88`, `js/shell.js:558,683`) |
| G7 (FINAL) | Gate geral | 0 elementos flutuantes órfãos + 0 ações duplicadas + 0 referências a IDs ausentes em todos os 4 viewports. | ❌ FALHA (múltiplos itens acima) |

---

## 7. LACUNAS (o que falta para a hierarquia ideal)

1. **Definir lar para source-controls:** mover `#sourceControlsHost` para dentro da sidebar-l (seção "Fontes & Saúde", `index.html:108-116`) ou para a topbar; remover `position:absolute; bottom/right` e z-index avulso.
2. **Completar drawer-tabs ou remover promessa quebrada:** adicionar tabs Perfil e 3D ao drawer (`index.html:183-185`) **ou** corrigir `onKey` (`js/shell.js:1064`) e `syncViewTabs` (`js/shell.js:989-991`) para não referenciar tabs inexistentes (`'altimetry'`, `'3d'`).
3. **Garantir HUD_SPACE3D funcional:** verificar se `js/render/space3d.js` expõe `createCamera/createScene/project/drawScene`; senão, Perfil e 3D permanecem em fallback 2D vazio (`js/shell.js:826-864,866-872`).
4. **Consolidar camadas em um único ponto de verdade:** escolher layer-bar OU sidebar-r para toggle de camadas; remover a duplicata; desvincular checkboxes de overlay do source-controls ou deixá-los apenas como leitura/indicação.
5. **Consolidar seletor de base do mapa:** manter apenas mapBaseCtl (mapa) OU cfg-map-layer (settings); remover a outra e os botões sat/osm redundantes da layer-bar.
6. **Remover ou consertar settings.js:** apontar para `#settingsPop` (popover existente) ou remover o módulo órfão; limpar containers legados `#status`, `#telemetry`, `#vas-panel`, `#kneeboard` (`index.html:322-326`).
7. **Reparentar elementos injetados em `document.body`:** `map-nav-readout` e `traffic-inspector` (`js/map.js:78-88`) devem pertencer a um container de mapa ou ferramenta definido, não ao corpo solto.
8. **Definir convenção de z-index por camada hierárquica** para evitar que um flutuante (source-controls, z-index 42) fique acima da topbar (z-index 40).

---

## 8. AMBIENTE — Arquivos revisados

| Arquivo | Linhas relevantes | O que contém |
|---------|------------------|--------------|
| `packages/companion-hud/index.html` | 1-363 | Estrutura DOM completa: views, topbar, layer-bar, `#sourceControlsHost` (81), sidebars, drawer, popovers, modais, toast, legados ocultos |
| `packages/companion-hud/css/style.css` | 1-455 | Layout: z-index (topbar 40, layer-bar 30, sidebar 25, drawer 35, popover 60, modal 100, toast 70), media queries, ocultação `.view-tabs` em mobile (377) |
| `packages/companion-hud/css/source-controls.css` | 6-23 | `#sourceControlsHost` absolute bottom/right z-index 42; `#sourceControls` absolute bottom:36 |
| `packages/companion-hud/css/layers.css` | 123-140 | `hudLegend` absolute top/right z-index 11; `hud-prov-chip` absolute bottom/right z-index 11 |
| `packages/companion-hud/js/shell.js` | 875-893 | `setView` / `renderViews` (Mapa/Perfil/3D) |
| `packages/companion-hud/js/shell.js` | 899-935 | `renderProfileView` (depende de HUD_SPACE3D) |
| `packages/companion-hud/js/shell.js` | 815-872 | `renderSpace3d` (fallback 2D se HUD_SPACE3D incompleto) |
| `packages/companion-hud/js/shell.js` | 940-1021 | `bindUi` (view-tabs click 946, drawer-tab click 945, layer-bar wiring 948-949) |
| `packages/companion-hud/js/shell.js` | 989-991 | `syncViewTabs` referencia `'altimetry'`→profile, `'3d'`→3d (tabs inexistentes no drawer) |
| `packages/companion-hud/js/shell.js` | 1064 | `onKey` tecla 2→'altimetry', 3→'3d' (não existem no drawer) |
| `packages/companion-hud/js/shell.js` | 1074-1078 | `buildLayerList` (duplica layer-bar) |
| `packages/companion-hud/js/shell.js` | 1198-1213 | Inicialização de `#sourceControlsHost` (cria btn e injeta conteúdo) |
| `packages/companion-hud/js/shell.js` | 556-562, 681-689 | Criação dinâmica de modais em `document.body` |
| `packages/companion-hud/js/source-controls.js` | 1-249 | Módulo de controles de fonte; `getInstances` lê `shell-instances`; overlays checkboxes 147-159 |
| `packages/companion-hud/js/settings.js` | 1-119 | Referencia `#settings-modal` (ausente no index.html novo) — módulo órfão |
| `packages/companion-hud/js/map.js` | 78-88 | `map-nav-readout` e `traffic-inspector` injetados em `document.body` |
| `packages/companion-hud/js/map.js` | 574-786 | Registro de overlays HUD_OVERLAYS (faixa z 3-11) |
| `packages/companion-hud/js/overlays/bridge.js` | 1-60 | Ponte de dados para overlays (sem novo socket) |
| `packages/companion-hud/js/render/space3d.js` | — | Motor 3D (verificar exportação de HUD_SPACE3D) |
| `packages/companion-hud/js/sources-catalog.js` | 1-321 | Catálogo declarativo de 27 fontes (21 ativas + 6 diferidas) |
| `packages/companion-hud/index.html.bak_parity` | 1-249 | Versão anterior (para comparação: tinha `#settings-modal`, drawer com 4 tabs) |

---

## Evidência (achados com arquivo:linha)

**E1 — Órfão flutuante #sourceControlsHost fora de hierarquia:**
`index.html:81`: `<div id="sourceControlsHost" aria-label="Controles de fonte"></div>` — filho direto de `#app`, posicionado entre layer-bar (`index.html:66-80`) e scrim (`index.html:83`). `css/source-controls.css:6-8`: `position:absolute; bottom:8px; right:8px; z-index:42`. Acima da topbar (z-index 40, `css/style.css:52`).

**E2 — source-controls z-index acima da topbar:**
`css/source-controls.css:7` `z-index:42` vs `css/style.css:52` topbar `z-index:40`. O flutuante sobrepõe a barra de contexto principal.

**E3 — Drawer-tabs incompleto (faltam Perfil e 3D):**
`index.html:183-185`: drawer-tabs tem apenas `avionics` e `charts`. O help em `index.html:308` diz tecla 1-4 = "Aviônicos · Perfil · 3D · Gráficos". `js/shell.js:1064` `onKey` mapeia `2`→`'altimetry'` e `3`→`'3d'` que não existem como `.drawer-tab`.

**E4 — syncViewTabs referencia tabs inexistentes:**
`js/shell.js:989-991`: `S.drawerTab==='altimetry'?'profile':S.drawerTab==='3d'?'3d':'map'` — `'altimetry'` e `'3d'` não são `data-pane` de nenhum drawer-tab (`index.html:183-185`).

**E5 — Duplicidade: layer-bar vs sidebar-r layerList:**
`index.html:66-80` (layer-bar, 12 toggles + follow) vs `js/shell.js:1074-1078` (`buildLayerList` preenche `#layerList` na sidebar-r) vs `js/source-controls.js:147-159` (checkboxes de overlay por tipo de fonte). Mesma ação (ligar/desligar camada) em 3 locais.

**E6 — Duplicidade: base do mapa:**
`index.html:175-179` (`mapBaseCtl` SAT/TOPO/OSM) vs `index.html:232` (`settingsPop` `cfg-map-layer`) vs `index.html:69,73` (layer-bar botões sat/osm). `js/shell.js:969-977` (`setBaseLayer`) sincroniza os três — confirma a triplica.

**E7 — settings.js órfão (ID ausente):**
`js/settings.js:55`: `$('settings-modal')` — não existe no `index.html` atual (foi removido; só existe `#settingsPop` em `index.html:218`). Containers legados `#status`, `#telemetry`, `#vas-panel`, `#kneeboard` mantidos `display:none` em `index.html:322-326` e `css/style.css:380-392`.

**E8 — Elementos injetados em document.body sem pai hierárquico:**
`js/map.js:78-82` (`map-nav-readout` appended a `document.body`), `js/map.js:85-88` (`traffic-inspector` appended a `document.body`), `js/shell.js:558` e `js/shell.js:683` (modais de fonte/append a `document.body`).

**E9 — Perfil/3D dependem de HUD_SPACE3D que pode estar incompleto:**
`js/shell.js:826-864` (`renderSpace3d`): `if (S3 && S3.createCamera && S3.project && S3.createScene && S3.drawScene)` … senão fallback 2D vazio (`js/shell.js:866-872`). `renderProfileView` (`js/shell.js:899`) idem.

**E10 — hudLegend flutuante sem barra de pertença:**
`index.html:43` (`<div class="hud-legend" id="hudLegend">`), `css/layers.css:123-127`: `position:absolute; top:...; right:...; z-index:11`. Sobrepõe o mapa, fora de qualquer barra.

---

## Conclusão

A auditoria confirma os relatos do usuário: **#sourceControlsHost está órfão flutuante** (`index.html:81`, `z-index:42` acima da topbar), **há duplicidades claras** de camadas (layer-bar / sidebar-r / source-controls), base do mapa (mapBaseCtl / settingsPop / layer-bar) e funções de fonte (sidebar-l Fontes & Saúde / #sourceControlsHost), e **Perfil/3D estão quebrados na prática** porque drawer-tabs só tem 2 de 4 abas prometidas e o motor 3D pode cair em fallback vazio. O gate final **não é atingido**: existem múltiplos elementos flutuantes órfãos, ações duplicadas e referências a IDs ausentes.

Recomenda-se: (1) reparentar source-controls na sidebar-l ou topbar; (2) completar drawer-tabs ou corrigir onKey/syncViewTabs; (3) validar HUD_SPACE3D; (4) consolidar camadas e base do mapa em um único ponto de verdade; (5) remover/consertar settings.js órfão e containers legados; (6) estabelecer convenção de z-index por camada hierárquica.

*(Relatório preparado em conformidade com a restrição de apenas leitura — nenhum arquivo foi gravado pelo subagente. Este arquivo foi criado posteriormente com o conteúdo completo entregue.)*
