# Auditoria visual — overlays de dados no Companion HUD (lane C)

**Lane:** laneC — verificação cega (E2E de overlays, capturas, manifesto cego, auditoria visual)
**Wave:** Camadas visuais de dados no Companion HUD
**Worktree/branch:** `feat/overlays-laneC` (worktree exclusivo da lane; repositório principal não tocado)
**Commit base (início da lane):** `6f1876e docs: plano da wave de camadas visuais de dados (3 lanes, gates e rollback)`
**git status --porcelain (início):** vazio
**Data:** 2026-12-09
**Modelo (R9):** openrouter/nvidia/nemotron-3.5-super-vl:file (único, sem fallback)

## 1. Método (isolamento cego)

A lane C não recebeu código, commits nem raciocínio das lanes A/B. Trabalhou apenas sobre:

- O contrato de interface publicado (M2): `window.HUD_OVERLAYS` com `register/setAlpha/setContrast/setVisible/getState/list`, faixa z 3–11, CSS custom properties por camada.
- O HUD atualmente publicado em `packages/companion-hud/index.html` (11 botões de camada em `index.html:41-55`; `shell.js:860` chama setters `map.setShow*` que não existem em `map.js:573-598` — toggles cegos, P1).
- Fixtures locais e mocks de rede/WS (nenhuma chamada a fonte externa real; leitura apenas, Onda 0 read-only).

Não houve leitura dos branches `feat/overlays-laneA` / `feat/overlays-laneB`, nem gravação em `contracts/**`, `source-kernel/**` ou `packages/ws-relay/**`.

## 2. Artefatos entregues pela lane C

| Artefato | Propósito |
|---|---|
| `packages/companion-hud/tests/e2e/test_hud_overlays_e2e.py` | Suíte de camadas NÃO silenciada (L13): contrato HUD_OVERLAYS, desenho ao alternar toggle, sliders alpha/contraste (getComputedStyle opacity/filter), degradação com chip `derivado`, 4 viewports sem erros de console |
| `tests/e2e/hud_overlays_capture.mjs` | Captura nos 4 viewports (1366×820, 768×700, 600×800, 390×844) com medições reais do DOM |
| `docs/screenshots/overlays/blind-manifest.json` | Manifesto cego (G-C1): tokens embaralhados, medidas, veredito do crítico |
| `docs/screenshots/overlays/cap-*.png` | 20 capturas (4 base + 16 por camada/viewport) |
| `tests/unit/overlays.test.mjs` | Validação do esquema do manifesto e da regra de aceitação (severidade ≤ "Menor") |
| `docs/audits/audit-visual-overlays-2026-12-09.md` | Este relatório |

## 3. Portões executados (G-C1 e G-C2) — saídas literais

### G-C1 — Julgamento cego registrado

Artefato: `docs/screenshots/overlays/blind-manifest.json` (tokens embaralhados sem código/commits/diff das lanes A/B; `critic.severity = "Maior"`).

Comando reproduzível: `node tests/e2e/hud_overlays_capture.mjs` (gera capturas + manifesto; roda HUD local com mocks de tiles e WS).

Saída da execução:
```
{"ok": true, "manifest": "...\\docs\\screenshots\\overlays\\blind-manifest.json", "screenshots": 4, "verdict": "REPROVADO", "severity": "Maior"}
```

Medidas reais do DOM (exemplo 1366×820, idêntico nos 4 viewports):
- fires: marks 0 → 0, opacidade 1 → 1, HUD_OVERLAYS ausente
- wind: marks 0 → 0, opacidade 1 → 1
- metar: marks 0 → 0, opacidade 1 → 1
- airways: marks 0 → 0, opacidade 1 → 1

Evidências do crítico cego (manifesto, `.critic.evidence`): em todos os 4 viewports, alternar o toggle de cada camada cega não alterou marcas do mapa nem opacidade computada; `window.HUD_OVERLAYS` não existe.

Veredito do crítico: **REPROVADO**, severidade **Maior**.
Regra de aceitação (GATES): severidade não acima de "Menor". → **G-C1 não atendido.**

### G-C2 — Zero erros + contraste + bundle

Comandos e saídas literais:

1) `node tests/e2e/hud_sources_navigation.mjs` → **não executável:**
```
Error: Cannot find module 'L:\LABORATORIO\foton-overlays-laneC\tests\e2e\hud_sources_navigation.mjs'
  code: 'MODULE_NOT_FOUND'
```
O script de navegação/fontes do G-C2 não existe no worktree (não é de posse da lane C; não foi entregue pelas outras lanes neste snapshot). → não há como comprovar "Erros de console/pagina: 0" por este comando.

2) `node packages/companion-hud/tests/contrast.mjs` → **FALHA (exit 1):**
```
Contraste WCAG (fundo #0f172a)
FAIL text-strong -- -- >= 4.5
FAIL text-base -- -- >= 4.5
FAIL text-muted -- -- >= 4.5
FAIL text-dim -- -- >= 4.5
FAIL state-ok-text -- -- >= 4.5
FAIL state-warn-text -- -- >= 4.5
FAIL state-bad-text -- -- >= 4.5
OK  provenance padrao (.status-provenance) #cbd5e1 12.02 >= 4.5
AVISO: --panel-bg ausente em css/style.css; usando fallback #0f172a
FALHA: 7 par(es) abaixo do contraste mínimo.
```
Observação: o tema CSS (`css/style.css:3`) define `--txt-1/2/3`, `--bg`, `--green`, etc.; não declara `--panel-bg` nem `--text-*`, que o script de contraste espera. → **contrast não atende.**

3) `node packages/companion-hud/tests/bundle-size.mjs` → **OK:**
```
TOTAL 454032 128266
{"budgetBytes":204800,"totalRawBytes":454032,"totalGzipBytes":128266,"percentOfBudget":62.6,"assets":32,"missing":0,"ok":true}
OK: 62.6% do orçamento de 200 KiB gzip.
```
→ bundle dentro do orçamento (≤ 200 KiB gzip).

### Suíte E2E de overlays (evidência G-B1 alvo, executada pela lane C)

Comando: `python -m pytest packages/companion-hud/tests/e2e/test_hud_overlays_e2e.py -v`

Resultado: **10 failed, 4 passed** (31 s).

Passed (4): `test_viewports_load_without_console_errors` nos 4 viewports — HUD carrega sem erros de página/console.

Failed (10, todos devidos a ausência do compositor das lanes A/B, não a problema de harness da lane C):
- `test_overlay_registry_contract`: `window.HUD_OVERLAYS não exposto no HUD (contrato M2 não entregue pela lane B)`
- `test_overlay_toggle_changes_drawn_marks[fires|wind|metar|airways]`: `Overlay "X" não desenhou ao alternar o toggle (toggle cego: marks 0 -> 0; HUD_OVERLAYS=ausente)`
- `test_overlay_alpha_contrast_slider[fires|wind|metar|airways]`: `Slider de alpha ausente para "X" (contrato M2)`
- `test_degradation_derivado_chip_when_satellite_unavailable`: `Camada proxy não visível em degradação (esperado chip 'derivado')`

### node --test tests/unit/overlays.test.mjs

Resultado: **5 pass, 1 fail** (exit 1). A única falha é a regra de aceitação visual: `severidade acima do aceitável: "Maior" — veredito: REPROVADO`.

## 4. Achados (não fabricados; todos observados por comando/artefato)

1. `window.HUD_OVERLAYS` não existe no HUD (contrato M2 não entregue).
2. Os toggles Queimadas/Vento/Aerovias/METAR (`index.html:41-55`) chamam `map.setShowFires/setShowWind/setShowAirways/setShowMetar`, inexistentes em `map.js:573-598` — são cegos; não desenham nada (confere P1: 8 dos 11 toggles sem desenho).
3. Não existem sliders de alpha/contraste por camada; não há como comprovar `getComputedStyle().opacity`/`filter` variando (G-B2 não executável neste estado).
4. Ausência de satélite não gera camada proxy com chip `derivado` nem `basis: 'derived:...'` (R2/G-B3 não verificáveis neste estado).
5. `contrast.mjs` falha porque o tema CSS não declara os tokens que ele audita.
6. `tests/e2e/hud_sources_navigation.mjs` não existe (G-C2 não executável na íntegra).

## 5. Veredito da lane C

**state: FAIL.** Motivo: os portões de percepção não fecham porque o compositor de overlays (lanes A/B: M2/M3/M4) ainda não foi entregue neste worktree — `window.HUD_OVERLAYS` ausente, toggles cegos, sem proxy `derivado`; além disso, `hud_sources_navigation.mjs` está ausente e `contrast.mjs` reporta 7 pares abaixo do mínimo. O bundle está dentro do orçamento e os 4 viewports carregam sem erros de console.

Critério cruzado (G-FINAL): não aplicável ainda — não houve merge; não há `basis:'derived:'` publicado para confrontar com chip na tela.

## 6. Rollback / próximos passos

- Rollback: não aplicável — a lane C apenas adicionou artefatos de verificação (testes, capturas, manifesto, auditoria); nenhuma alteração em código de runtime ou em artefatos das outras lanes.
- Não há merge a executar (state FAIL, regra: não fazer merge em caso de falha).
- Próximo passo: após as lanes A/B entregarem M2 (registro de overlays), M3 (subset queimadas/ventos/radar) e M4 (degradação com `basis: 'derived:...'` + chip `derivado`), reexecutar G-C1 e G-C2; o alvo da lane C é veredito APROVADO com severidade "Menor" e `git status --porcelain` limpo após o merge da wave (ordem A → B → C, com `diff-intersection` vazio antes de cada merge).
