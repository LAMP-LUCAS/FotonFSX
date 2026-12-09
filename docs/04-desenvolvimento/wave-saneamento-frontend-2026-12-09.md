# Wave — Saneamento do frontend e redesign dos `view-tabs` (2026-12-09)

**Status:** planejada. **Execução:** após o `G-FINAL` da wave de camadas visuais (`docs/04-desenvolvimento/wave-camadas-visuais-2026-12-09.md`).  
**Base:** `main@299788d`. **Auditoria de referência:** `docs/audits/audit-qualidade-frontend-2026-12-09.md` (commit `299788d`).

## 1. Objetivo

Corrigir o passivo de **resiliência, robustez, clareza e assertividade** encontrado na auditoria e transformar os `view-tabs` em um seletor de vista real:

- **Mapa** → mapa em viewport cheia, com barra de camadas e controle de base.
- **Perfil** → tela dividida com as projeções cartesianas **XY, XZ e YZ**, implementada como **câmera congelada do mesmo motor 3D** (mesmo cenário, mesma proveniência).
- **3D** → visualização tridimensional em viewport cheia; o `3D Airspace` sai do drawer inferior.

Nada de novo motor, nada de nova fonte de dados, nada de dado fabricado.

## 2. Decisões do operador (2026-12-09)

| ID | Decisão |
|---|---|
| D1 | `view-tabs` passam a trocar a **vista inteira**, não apenas a aba do drawer. |
| D2 | Vista **Perfil** = três projeções ortográficas (XY, XZ, YZ) geradas por câmera congelada do 3D. |
| D3 | Vista **3D** ocupa a viewport; aba `3D Airspace` é removida do drawer. |
| D4 | Subagentes usam **apenas** `openrouter/nvidia/nemotron-3.5-super-vl:free`. **Sem fallback** de modelo; quota esgotada = `FAIL` com motivo no `status.json`. |
| D5 | Esta wave executa **depois** do merge da wave de camadas. |

## 3. Estado atual (evidência)

| Fato | Evidência |
|---|---|
| `view-tabs` só troca aba do drawer; `#map` permanece visível sempre | `index.html:26-30`; `js/shell.js:857` |
| `#spaceCanvas`, `.space-tools`, `.space-legend`, `.space-hint` vivem dentro do drawer | `index.html:180-190` |
| `#profileCanvas` também está no drawer; `renderCharts()` só desenha a linha | `index.html:180`; `js/shell.js:789-791` |
| Motor 3D próprio: ENU + câmera perspectiva + `drawScene` em canvas 2D, sem WebGL | `js/render/space3d.js:1-15,38-58,95-127,164-226` |
| `renderSpace3d()` já constrói o cenário a partir de `S.own` e `S.traffic` via `S3.localEnu` | `js/shell.js:793-849` (cenário em `806-832`) |
| Há um fallback 2D dentro do próprio `renderSpace3d()` | `js/shell.js:843-848` |
| Promessas de interação 3D/perfil sem handler | `index.html:180,182,184-185,188`; `js/shell.js:789` |
| Drawer tem 4 abas: Aviônicos, Perfil Vertical, 3D Airspace, Gráficos | `index.html:157-160` |

## 4. Desenho da solução

### 4.1 SSOT de vista

- `document.documentElement.dataset.view` ∈ `{map, profile, 3d}` — escrito por `setView(v)`, persistido em `prefs.view`, aplicado no boot.
- `.view-tab` recebe `aria-selected` e classe `active` de acordo com `data-view`.
- CSS `:root[data-view="map"] #mapView { display:block }` etc. — uma única fonte de visibilidade; sem `style.display` espalhado.
- `setDrawer()` deixa de ser chamado pelo clique em `view-tab` (`js/shell.js:857`); drawer vira ferramenta auxiliar, não seletor de vista.

### 4.2 Compartilhamento de cenário (não duplicar dados)

Extrair de `renderSpace3d()` uma função pura:

```
buildAirspaceScene({ own, traffic, space3d }) -> { scene, origin, stats }
```

- Reaproveita integralmente `S3.localEnu`, os pontos `OWN`/tráfego, as linhas de projeção ao solo e a grade 5 NM (`js/shell.js:806-832`).
- Consumida por: vista 3D (perspectiva, câmera chase) e vista Perfil (câmeras congeladas).
- Nenhuma fonte nova; se não houver posição própria, as três vistas mostram o mesmo aviso honesto (`js/shell.js:801-803`).

### 4.3 Extensão mínima do motor (`js/render/space3d.js`)

- Novo modo `projection: 'ortho'` com `axis` ∈ `xy | xz | yz`:
  - `xy` → planta: eixo horizontal = x (leste), vertical = y (norte).
  - `xz` → perfil norte→sul: horizontal = x (leste), vertical = z (altitude).
  - `yz` → perfil leste→oeste: horizontal = y (norte), vertical = z (altitude).
- `createCamera()` passa a aceitar `{ frozen: true, axis, bounds }`; câmera congelada = sem input de teclado/pointer, escala fixa derivada do `bounds` do cenário.
- `drawScene()` aceita `{ projection, axis, grid, labels }` e desenha eixos/graduação (NM ou ft) com `ctx` — reaproveitando o loop de pontos/linhas atual (`space3d.js:188-223`).
- Mantém a API atual intacta (`contract: 'space3d/v1'`) — testes de projeção existentes continuam verdes (anti-regressão).

### 4.4 Vista Perfil

- Grid 3 canvases (`#profXY`, `#profXZ`, `#profYZ`) com título e unidade por eixo, legenda compartilhada e chip `câmera congelada · proveniência`.
- Um único `buildAirspaceScene()` alimenta os três — sem recoleta, sem novo XHR.
- Sem interação por design: o selo "congelada" é literal, não metáfora.

### 4.5 Vista 3D

- `#spaceCanvas` + `.space-tools` + `.space-legend` + `.space-hint` saem do drawer e entram em `#spaceView`.
- Ligar o que hoje é promessa: drag → mudar `headingDeg`/`pitchDeg`; wheel/pinça → `fovDeg`; setas → orbitar; `+/-` → zoom; duplo clique → `btn3dReset`; `btn3dPlanes` → alternar planos FL100–400.
- `btn3dPlanes` e `btn3dReset` deixam de ser NO-OP (`index.html:184-185`).

### 4.6 Drawer

- Remove-se a aba `3D Airspace` (`index.html:159`).
- **Premissa P-7 (`a ratificar`):** a aba `Perfil Vertical` (`index.html:158`) também sai, porque a vista Perfil passa a ser a única fonte de perfil — evita dois conceitos com o mesmo nome. Drawer fica com **Aviônicos** e **Gráficos**.

## 5. Correções da auditoria (priorizadas)

### S1 — Alta (artefato + gate)

| Correção | Evidência do defeito | Gate |
|---|---|---|
| Desduplicar listeners de `renderSources()` — ligar uma vez e atualizar só o conteúdo | `js/shell.js:522,528,985` | S-G5 |
| Consertar cálculo de stale (não zerar timestamp antes do teste) | `js/shell.js:980-989` | S-G4 |
| Escrever `html[data-source]` a cada mudança de transporte | `index.html:2`; `css/style.css:12-13` | S-G6 |
| Aplicar a URL editada no `Reconectar` e impedir socket duplicado | `js/shell.js:870`; `js/ws-client.js:14-18,109-122` | S-G7 |
| Substituir "5 camadas" por contagem real de itens | `js/shell.js:752` vs `970-972` | S-G6 |
| Corrigir "Auditar payload" em fonte declarada (ID `declared:<id>` sintético) | `js/shell.js:593-595,693-695` | S-G6 |
| Eliminar `try{}catch{}` silencioso da sincronização de camadas; registrar falha | `js/shell.js:860` | S-G8 |

### S2 — Média

- Rotular ou desabilitar controles sem runtime em vez de deixá-los clicáveis (`swLabels`, `resgate` de fonts, `swRadarEnabled`, `cfg-*-poll`).
- Corrigir "METAR mais próxima" com distância real ou renomear para "METAR configurada" (`js/shell.js:771`).
- Remover promessas mortas de 3D/perfil (`index.html:180,182,188`).
- Alinhar `traffic-enr` e `sat` ao estado real (`js/shell.js:860`).
- Corrigir duplicação das 21 fontes como "sem instância" (`js/shell.js:533-543`).
- `probeStatusOk()` sem evidência deve retornar `false`, não `true` (`js/shell.js:274-278`).

### S3 — Baixa

- Textos desatualizados: "Satélite (GIBS/OSM)" vs ESRI (`index.html:48`; `js/map.js:158-161`), `v0.3`, `bridge · radio-svc`, `ZOOM=13`.
- `#mapScale`, `#spaceLegend`, `#canvas-tip` — popular ou remover.
- Tooltips de ajuda coerentes com o que existe.

## 6. Gates (artefato + comando + defeito plantado)

| Gate | Comando reproduzível | Defeito que deve ser acusado |
|---|---|---|
| **S-G1** Troca de vista real | `pytest packages/companion-hud/tests/e2e/test_hud_views_e2e.py -q` — clicar Mapa/Perfil/3D altera `data-view` e a visibilidade dos três containers | Handler só muda `aria-selected`: teste falha |
| **S-G2** Perfil 3 eixos | `node --test packages/companion-hud/tests/unit/space3d-ortho.test.mjs` — pontos ENU conhecidos projetados em xy/xz/yz | Trocar x e y no eixo xz: teste falha |
| **S-G3** Interação 3D | E2E: drag altera `headingDeg`; wheel altera `fovDeg`; duplo clique reenquadra | Remover handler de pointer: teste falha |
| **S-G4** Selo obsoleto | E2E com timestamp congelado há 10 s exige `.stale-chip.show` | Redefinir timestamp antes do teste: teste falha |
| **S-G5** Listeners | E2E: um clique no toggle de fonte alterna `enabled` exatamente uma vez | Rebinding a cada `renderSources()`: teste falha |
| **S-G6** Números honestos | E2E: `#layerCountMeta` == nº de `.layer-item`; `data-source` muda ao ir offline; auditoria de declarada abre payload | Hardcode "5 camadas": teste falha |
| **S-G7** Reconexão | E2E: editar `wsUrl`, clicar Reconectar, conferir URL efetiva do socket e nº de sockets | URL antiga reutilizada: teste falha |
| **S-G8** Regressão | `node tests/e2e/hud_sources_navigation.mjs` → 0 erros de console; `node tests/contrast.mjs`; `node tests/bundle-size.mjs`; HUD 133/133 + novos; crítico visual cego nos 4 viewports | `console.error` no toggle de vista: gate falha |

## 7. Lanes, posse e modelo

| Lane | Missão | Posse exclusiva | Não pode tocar |
|---|---|---|---|
| **S1 — Vista e código** | §4 + S1/S2/S3 | `packages/companion-hud/index.html`, `js/shell.js`, `js/render/space3d.js`, `css/style.css`, `css/layers.css`, `js/ws-client.js` | `tests/**`, `docs/**` |
| **S2 — Verificação cega** | Gates S-G1…S-G8, capturas, manifesto cego | `packages/companion-hud/tests/e2e/test_hud_views_e2e.py`, `tests/unit/space3d-ortho.test.mjs`, `docs/screenshots/views/**`, `docs/audits/audit-views-2026-12-09.md` | Código, commits e raciocínio da S1; recebe só A/B embaralhado e contrato de interface |

- **Modelo único nas duas lanes:** `openrouter/nvidia/nemotron-3.5-super-vl:free`. Sem fallback; quota esgotada = `FAIL` com motivo no `status.json`.
- Hub: `C:\Users\Lucas\AppData\Local\Temp\opencode\fotonfsx-saneamento-hub\` (`STATE.md`, `laneS1/status.json`, `laneS2/status.json`, schema `{lane,state,milestone,ts,note,pid}`).
- Worktrees: `L:\LABORATORIO\foton-saneamento-laneS1`, `...laneS2`, branches `feat/saneamento-frontend-S1/S2`, criados da `main` pós-merge da wave de camadas.
- Merge: S1 → S2, com `git diff --name-only` ∩ vazio antes de cada um; `G-FINAL` só depois dos dois.

## 8. Premissas (2026-12-09, `a ratificar`)

- **P-7:** aba `Perfil Vertical` do drawer sai; a vista Perfil a substitui.
- **P-8:** Perfil usa projeção ortográfica (não perspectiva) — "câmera congelada" é a mesma cena e o mesmo motor, com escala fixa.
- **P-9:** nenhuma dependência nova (sem three.js, sem MapLibre, sem WebGL) — `space3d.js` permanece canvas 2D.
- **P-10:** a wave não altera contratos nem relay; é puramente frontend.

## 9. Evidência consultada

`index.html:2,26-30,41-55,157-190`; `js/shell.js:522-543,637-695,752-791,793-849,850-911,967-989`; `js/render/space3d.js:1-240`; `js/ws-client.js:14-18,52-56,109-159`; `css/style.css:12-13,19-20,79-80,157-160,240-248,331-360`; `docs/audits/audit-qualidade-frontend-2026-12-09.md`.
