# Auditoria de funcionalidade frontend — Perfil e 3D (Companion HUD)

**Pacote auditado:** `packages/companion-hud`  
**Data:** 09/12/2026  
**Status:** FALHOU — Perfil e 3D não renderizam ao selecionar a aba  
**Arquivo do relatório:** `docs/audits/auditoria-funcional-perfil-3d-2026-12-09.md`  
**Escopo:** view-tabs, `#map-view`, `#profile-view`, `#space-view`, `renderProfileView()`, `renderSpaceView()`, `renderSpace3d()`, `renderViews()`, `setView()`, `refresh()`, `boot()`, `space3d.js`.

---

## 1. PRIORIDADES

### P1 (crítico) — Troca de vista não altera o DOM visível
Selecionar "Perfil" ou "3D" muda `document.documentElement.dataset.view` e ativa o tab, mas **`#profile-view` e `#space-view` continuam `display:none`**, enquanto `#map-view` permanece `display:block`. O usuário vê o mapa (ou tela branca), nunca o Perfil nem o 3D. É a causa direta do relato "a função de Perfil e 3D simplesmente não funcionam".

### P2 (crítico) — Perfil renderiza vazio mesmo que ficasse visível
O motor `space3d.js` só faz projeção **perspectiva** (`project()` divide pela profundidade `cy`; não há modo ortográfico). As três câmeras "congeladas" de Perfil (`shell.js:924-928`) apontam **ao horizonte a partir de cima**, e não para a cena/origem. A própria (0,0,0) fica `visible=false` nas três câmeras (XY: `dentro do near`, cy=0; XZ/YZ: `atrás da câmera`). Resultado: canvases `profileXY/XZ/YZ` ficam sem a própria e sem tráfego.

### P3 (médio) — 3D fica atrás do mapa
A lógica de render 3D em si está coerente (`renderSpaceView()` → `renderSpace3d()` usa câmera de perseguição atrás da própria), mas fica invisível por causa do P1 (`#space-view` nunca sai de `display:none`). O fallback 2D só aparece se `window.HUD_SPACE3D` estiver ausente (não é o caso: `space3d.js` é carregado em `index.html:337`, antes de `shell.js:361`).

---

## 2. RESTRIÇÕES (o que NÃO pode acontecer)

| Restrição | Status | Evidência |
|---|---|---|
| Selecionar "Perfil" e ver o mapa | **VIOLADA** | Após clicar Perfil: `map=block`, `profile=none` (teste ao vivo, sec. Evidência) |
| Selecionar "3D" e ver fallback 2D sem aviso | **VIOLADA** | `#space-view` nunca fica `display:block`; nenhum fallback é mostrado porque a view nem é exibida |
| Erro de console ao trocar de vista | OK (não há) | Teste ao vivo: 0 erros de console / pageerror. A falha é silenciosa (DOM não muda) |
| Perfil/3D renderizar algo visível (não vazio) | **VIOLADA** | Perfil: câmeras não enquadram a própria (prova no Node, sec. Evidência). 3D: view nunca exibida |

---

## 3. ALVO

- Quatro viewports: **1366×820, 768×700, 600×800, 390×844**. O teste ao vivo foi rodado em 1366×820; o bug de `display` é independente de viewport (é CSS/JS de controle de vista).
- **0 erros de console** ao trocar de vista: confirmado (0 erros).
- Perfil e 3D devem renderizar algo visível: **não atendido** hoje (P1 + P2).

---

## 4. ESCOPO (CENA) — itens verificados

| Item | Arquivo:linha | Situação |
|---|---|---|
| view-tabs (Mapa/Perfil/3D) | `index.html:51-55` | Existem; clique dispara `setView(t.dataset.view)` (`shell.js:946`) |
| `#map-view` | `index.html:19` | `data-view="map"`, inline `style="display:block"` (nunca removido pelo JS) |
| `#profile-view` | `index.html:22` | `data-view="profile"`, inline `style="display:none"` (nunca tornado `block`) |
| `#space-view` | `index.html:33` | `data-view="3d"`, inline `style="display:none"` (nunca tornado `block`) |
| canvases `#profileXY`, `#profileXZ`, `#profileYZ` | `index.html:28-30` | Existem no DOM (confirmado ao vivo) |
| canvas `#spaceCanvas` | `index.html:34` | Existe no DOM (confirmado ao vivo) |
| `renderProfileView()` | `shell.js:899-935` | Existe, é chamada por `renderViews()` quando view=`profile` (`shell.js:891`) |
| `renderSpaceView()` | `shell.js:936-938` | Existe, chama `renderSpace3d()` (`shell.js:937`) |
| `renderSpace3d()` | `shell.js:815-872` | Existe; render 3D com `window.HUD_SPACE3D` + fallback 2D |
| `renderViews()` | `shell.js:888-893` | Existe; despacha por `dataset.view` |
| `setView()` | `shell.js:875-883` | Muda `dataset.view` e chama `renderViews()`, **não toca `style.display` nas views** |
| `refresh()` | `shell.js:1099-1113` | Chama `renderViews()` no final (`shell.js:1108`) |
| `boot()` | `shell.js:1115-1141` | Chama `setView(prefs.view||'map')` (`shell.js:1140`) |
| `space3d.js` (`createCamera`, `createScene`, `project`, `drawScene`) | `js/render/space3d.js:47-226` | Apenas projeção **perspectiva**; sem modo ortográfico |

---

## 5. VERIFICAÇÃO

### Verificador A (regra)
- `node --check` nos JS: **OK** (`shell.js`, `space3d.js`, `main.js` sintaticamente válidos).
- `node tests/e2e/hud_sources_navigation.mjs`: **7 PASS / 2 FAIL** (os 2 FAILs são pré-existentes e não relacionados a Perfil/3D: estados de fonte e captura de download). **0 erros de console / pageerror.**
- `pytest test_hud_overlays_e2e.py`: **14 passed** em 41,58s.
- Teste ao vivo de troca de vistas (Playwright Chromium, `http://localhost:8080/index.html`, viewport 1366×820): **0 erros de console**; confirma P1/P2.
- Teste de projeção no Node (`space3d.js` com as 3 câmeras de Perfil): **própria `visible=false` em todas as três câmeras**.

### Verificador B (percepção)
Não foi possível tirar printscreen das 3 vistas porque Perfil e 3D nunca ficam visíveis (bug P1). O Mapa é a única vista exibida em qualquer aba selecionada.

---

## 6. GATES

Gate por item (cada um deve ser atendido para considerar a vista funcionando):

| Gate | Condição de aceitação | Resultado |
|---|---|---|
| G1 — dataset.view ao clicar Perfil | `document.documentElement.dataset.view === 'profile'` | ✅ PASS (`shell.js:878`) |
| G2 — tab Perfil ativa | `.view-tab[data-view="profile"]` tem classe `active` | ✅ PASS (`shell.js:886`) |
| G3 — `#profile-view` visível | `getComputedStyle(#profile-view).display === 'block'` | ❌ FALHA (stays `none`) |
| G4 — mapa oculto ao sair de Mapa | `#map-view` deixa de ser `display:block` ao selecionar Perfil/3D | ❌ FALHA (stays `block`, inline `index.html:19`) |
| G5 — dataset.view ao clicar 3D | `dataset.view === '3d'` | ✅ PASS |
| G6 — `#space-view` visível | `#space-view` fica `display:block` | ❌ FALHA (stays `none`) |
| G7 — 0 erros de console ao trocar | Nenhum `console.error` / `pageerror` | ✅ PASS |
| G8 — Perfil renderiza própria/tráfego | Canvases `profileXY/XZ/YZ` mostram pontos | ❌ FALHA (câmeras não enquadram; `project()` é perspectiva-only) |
| G9 — 3D renderiza cena (não fallback silencioso) | `#space-view` visível e `renderSpace3d` desenha | ❌ FALHA (bloqueado por G6) |

**Gate final:** ❌ NÃO ATENDIDO. Perfil e 3D não funcionam: a troca de vista não muda a visibilidade das views (P1), e as câmeras de Perfil não enquadram a cena (P2).

---

## 7. LACUNAS (o que falta para Perfil e 3D funcionarem de fato)

1. **Fazer a troca de vista realmente mostrar/esconder as views** (P1).
   - `setView()` (`shell.js:875-883`) precisa alternar `style.display` das três views (ativar a selecionada, desligar as outras) **ou** remover o inline `style="display:block"` de `#map-view` (`index.html:19`) e confiar apenas no CSS.
   - O CSS (`style.css:18-19`) só declara `.view[data-view="map"]{display:block}`. Faltam as regras equivalentes para `data-view="profile"` e `data-view="3d"`.
   - Sem isso, `dataset.view` muda e o tab ilumina, mas o DOM visível não muda.

2. **Tornar as câmeras de Perfil enxergar a cena** (P2).
   - `space3d.js` `project()` (`space3d.js:95-127`) é estritamente perspectiva (divide por `cy`). Não há modo ortográfico. Para Perfil (planta/elevacao) seria necessário projeção ortográfica por eixo (XY/XZ/YZ) — ou, no mínimo, reorientar as câmeras para apontar para a cena/origem.
   - As câmeras atuais (`shell.js:924-928`) ficam acima da origem olhando ao horizonte (`pitchDeg: 0` / `-90` clamped), então a própria (0,0,0) fica `visible=false` em todas as três (prova no Node, sec. Evidência).

3. **Pequena duplicidade potencial de `renderSpace3d`** (menor).
   - `refresh()` (`shell.js:1108`) chama `renderCharts()` e depois `renderViews()`. Quando não há própria (`!o`), `renderCharts()` (`shell.js:814`) chama `renderViews()` internamente, e `renderViews()` é chamada novamente no final de `refresh()` → `renderSpace3d()` pode ser executada **duas vezes por frame** se a view ativa for 3D e não houver própria. Não há chamada direta duplicada em `renderOwn()` (`shell.js:136-157`) nem em `renderCharts()` fora desse ramo `!o`.

---

## 8. AMBIENTE

Arquivos revisados com caminhos e linhas:

- `L:\LABORATORIO\FotonFSX\packages\companion-hud/index.html`
  - `:19` `#map-view` (`style="display:block"`)
  - `:22` `#profile-view` (`style="display:none"`)
  - `:28-30` canvases `#profileXY`, `#profileXZ`, `#profileYZ`
  - `:33` `#space-view` (`style="display:none"`)
  - `:34` canvas `#spaceCanvas`
  - `:51-55` view-tabs (Mapa/Perfil/3D)
  - `:337` carregamento de `js/render/space3d.js` (antes de `shell.js`)
  - `:361` carregamento de `js/shell.js`
- `L:\LABORATORIO\FotonFSX\packages\companion-hud/css/style.css`
  - `:18` `.view{...display:none;...}`
  - `:19` `.view[data-view="map"]{display:block}` (única regra de exibição de view)
  - `:20-22` z-index (map=1, profile=10, space=10)
- `L:\LABORATORIO\FotonFSX\packages\companion-hud/js/shell.js`
  - `:136-157` `renderOwn()` (não chama `renderSpace3d`)
  - `:814` `renderCharts()` (não chama `renderSpace3d` diretamente)
  - `:815-872` `renderSpace3d()` (render 3D + fallback 2D)
  - `:875-883` `setView()` (muda `dataset.view`, **não toca `style.display`**)
  - `:884-887` `syncViewTabs()` (apenas classe `active` nos tabs)
  - `:888-893` `renderViews()` (despacha por `dataset.view`)
  - `:899-935` `renderProfileView()` (câmeras em `:924-928`)
  - `:936-938` `renderSpaceView()` → `renderSpace3d()`
  - `:91` segunda declaração de `syncViewTabs()` (sobreposta pela de `:884`)
  - `:946` bind do clique nos `.view-tab` → `setView()`
  - `:1099-1113` `refresh()` (chama `renderViews()` em `:1108`)
  - `:1140` `boot()` → `setView(prefs.view||'map')`
- `L:\LABORATORIO\FotonFSX\packages\companion-hud/js/render/space3d.js`
  - `:47-59` `createCamera()` (pitch clamp [-89,89], perspectiva)
  - `:95-127` `project()` (apenas projeção perspectiva, divide por `cy`; sem ortográfico)
  - `:139-141` `createScene()`
  - `:164-226` `drawScene()`

**Testes/verificadores executados:**
- `node --test packages/companion-hud/tests/unit/*.test.mjs` → `# pass 133`
- `node --check` em `shell.js`, `space3d.js`, `main.js` → OK
- `node tests/e2e/hud_sources_navigation.mjs` → 7 PASS / 2 FAIL (pré-existentes, não Perfil/3D), 0 erros de console
- `pytest test_hud_overlays_e2e.py` → 14 passed (41,58s)
- Teste ao vivo de troca de vistas (Playwright headless, servidor `localhost:8080`, 1366×820): 0 erros de console; confirma P1/P2
- Teste de projeção no Node com `space3d.js` e as 3 câmeras de Perfil → própria `visible=false` em todas as três

---

## Evidência

**E1 — CSS só exibe a view Mapa** (`style.css:18-19`):
```
.view{position:absolute;inset:0;z-index:10;display:none;overflow:hidden;background:#0a1424}
.view[data-view="map"]{display:block}
```
Não há regra `.view[data-view="profile"]{display:block}` nem `.view[data-view="3d"]{display:block}`.

**E2 — `setView()` não altera `style.display` das views** (`shell.js:875-883`):
```js
function setView(v){
  if(v!=='map'&&v!=='profile'&&v!=='3d') v='map';
  prefs.view=v; savePrefs();
  document.documentElement.dataset.view=v;   // muda só o dataset
  syncViewTabs();                            // só classe active nos tabs
  if(v!=='map') setDrawer('collapsed'); else setDrawer(prefs.drawer);
  renderViews();                             // renderiza, mas a view alvo está display:none
}
```

**E3 — Teste ao vivo de troca de vistas** (Playwright, `localhost:8080/index.html`, 1366×820):
```
=== BOOT (inicial) ===
{ "view":"map", "map":"block", "profile":"none", "space":"none", ... }

=== APOS clicar PERFIL ===
{ "view":"profile", "map":"block", "profile":"none", "space":"none",
  tabs:[{view:"map",active:false},{view:"profile",active:true},{view:"3d",active:false}] }

=== APOS clicar 3D ===
{ "view":"3d", "map":"block", "profile":"none", "space":"none", ... }
```
`dataset.view` muda e o tab ilumina, mas `#map-view` continua `block` e `#profile-view`/`#space-view` continuam `none`. **0 erros de console.**

**E4 — Canvases existem no DOM**:
`[{id:"profileXY",el:true},{id:"profileXZ",el:true},{id:"profileYZ",el:true},{id:"spaceCanvas",el:true}]`

**E5 — Projeção das câmeras de Perfil (Node, `space3d.js`)**: a própria (0,0,0) é `visible=false` nas três:
- XY: `{depth:0,visible:false,reason:"dentro do near"}`
- XZ: `{depth:-11300...,visible:false,reason:"atrás da câmera"}`
- YZ: `{depth:-11300...,visible:false,reason:"atrás da câmera"}`
Prova que `project()` é estritamente perspectiva e as câmeras não enquadram a cena.

**E6 — Ausência de chamada duplicada direta**: `renderOwn()` (`shell.js:136-157`) e `renderCharts()` (`shell.js:814`) não chamam `renderSpace3d()`; única chamada direta é `renderSpaceView()` (`shell.js:937`).

---

**Conclusão:** Perfil e 3D não funcionam porque (a) a troca de vista não altera a visibilidade dos elementos no DOM (`setView()` não toggla `display` e o CSS só exibe a view Mapa) e (b) as câmeras de Perfil não enquadram a cena, pois `space3d.js` não suporta projeção ortográfica. Sem correção nessas duas camadas, selecionar as abas Perfil/3D apenas ilumina o tab enquanto o Mapa permanece visível, sem erros de console.
