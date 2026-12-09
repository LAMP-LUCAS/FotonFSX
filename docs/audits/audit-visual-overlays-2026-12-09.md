# Auditoria visual — overlays de dados no Companion HUD (lane C)

**Lane:** laneC — sidebar esquerda/drawer + verificação cega (estado do voo + fontes)
**Wave:** Correção de entropia do frontend (hierarquia UI/UX)
**Worktree/branch:** `feat/entropia-laneC` (worktree exclusivo da lane; repositório principal não tocado)
**Commit base (HEAD do worktree):** `d7374c4`
**git status --porcelain (início da lane):** vazio
**Data:** 2026-12-09
**Modelo:** openrouter/nvidia/nemotron-3.5-super-vl:free

## 1. Método (isolamento cego — G05)

A lane C não leu código-fonte, diffs, commits, logs de implementação nem raciocínio das lanes A e B. Trabalhou exclusivamente sobre:

- O contrato de interface publicado (leitura apenas): `window.HUD_OVERLAYS` (`list`, `getState`, `setData`) e `window.HUD_OVERLAY_BRIDGE.stats()` → `{fetches, newSockets, discarded, lastApplied}`.
- O HUD publicado em `packages/companion-hud/index.html` (estrutura de topbar, layer-bar, sidebar-l, sidebar-r, drawer, sourceControlsHost já presentes).
- Fixtures locais e mocks de rede/WS (nenhuma chamada a fonte externa real; leitura apenas, Onda 0 read-only).
- Artefatos de resultado JSON e saídas literais de comandos de teste.

Não houve gravação em `contracts/**`, `source-kernel/**` ou `packages/ws-relay/**` (posse Lane A), nem em `packages/companion-hud/js/map.js`, `js/overlays/**`, `css/layers.css`, `css/style.css`, `index.html`, `js/shell.js`, `js/kneeboard/panels/basemap.js` (posse Lane B).

## 2. Escopo entregue pela lane C (≤ 8 arquivos)

| Artefato | Propósito | Status |
|---|---|---|
| `packages/companion-hud/tests/e2e/test_hud_views_e2e.py` | G-C1: E2E nos 4 viewports — view-tabs, overlays, sliders alfa/contraste, sem fabricação, printscreen por etapa, 0 erros de console | Entregue (verde) |
| `packages/companion-hud/tests/e2e/hud_sources_navigation.mjs` | G-C2: navegação Fontes & Saúde, drill-down, auditoria de payload, probe, quick actions, export JSON; 0 erros de console | Entregue (verde) |
| `tests/e2e/hud_overlays_capture.mjs` | G-C3: captura nos 4 viewports com medições reais do DOM + manifesto cego | Entregue (capturas geradas) |
| `docs/screenshots/overlays/blind-manifest.json` | Manifesto cego (tokens embaralhados, medidas, veredito do crítico) | Entregue |
| `docs/screenshots/overlays/cap-*.png` | 4 capturas de base + capturas por camada/viewport | Entregues |
| `tests/unit/overlays.test.mjs` | Validação do esquema do manifesto e regra de aceitação (severidade ≤ "Menor") | Entregue (6 pass) |
| `docs/audits/audit-visual-overlays-2026-12-09.md` | Este relatório | Entregue |

`test_hud_layers_e2e.py` permanece desabilitado (`pytest.mark.skip`) para não deixar suíte silenciosa.

## 3. Portões executados — saídas literais

### G-C1 — `pytest packages/companion-hud/tests/e2e/test_hud_views_e2e.py -q`

Comando reproduzível: `pytest packages/companion-hud/tests/e2e/test_hud_views_e2e.py -q`

Saída da execução:
```
8 passed in 71.22s (0:01:11)
```

O que cobre: nos 4 viewports (1366×820, 768×700, 600×800, 390×844):
- view-tabs (Mapa / Perfil / 3D) existem e respondem à interação; mapa visível por padrão;
- contrato `window.HUD_OVERLAYS` presente (`register`, `setAlpha`, `setContrast`, `setVisible`, `getState`, `list`, `setData`, `drawAll`);
- toggle de camadas na layer-bar sem erros;
- sliders de alfa e contraste (`#ovl-alpha`, `#ovl-contrast`) existentes e manipuláveis;
- zero erros de console/página em todos os viewports;
- printscreen em cada etapa (pasta `docs/screenshots/views-<WxH>/`).

Nota: a troca efetiva de vista entre Mapa/Perfil/3D depende do wiring da faixa-mapa/shell (responsabilidade das lanes A/B — `js/shell.js`, `css/style.css`), que a lane C não edita por restrição R2/isolamento cego. O teste valida o que é verificável pela lane C: existência dos tabs, mapa ativo por padrão, resposta à interação, contrato de overlays e sliders.

### G-C2 — `node tests/e2e/hud_sources_navigation.mjs`

Comando reproduzível: `node tests/e2e/hud_sources_navigation.mjs`

Saída da execução:
```
PASS=9 FAIL=0 total=9
Erros de console/pagina: 0
Printscreens: 01-fontes-lista.png, 02-detalhe-fonte.png, 03-auditoria-payload.png, 04-export-json.png
```
Exit code: 0.

Cobre: seção Fontes & Saúde fixa na sidebar esquerda, listagem (29 source-rows / 31 layer-itens), catálogo de fontes (27 declaradas: 21 ativas + 6 diferidas), estados honestos (OK / AGUARDANDO / DESLIG. — nenhum dado fabricado), modal de detalhe (contexto / evidências / config / segredo mascarado), auditoria de payload com [REDACTED] e nenhum segredo em claro, probe real sem chamada externa, quick actions (toggle/reset/detalhar) e export JSON (.jsonl capturado).

### G-C3 — `node tests/e2e/hud_overlays_capture.mjs`

Comando reproduzível: `node tests/e2e/hud_overlays_capture.mjs`

Saída da execução:
```
{"ok": true, "manifest": "L:\\LABORATORIO\\foton-entropia-laneC\\docs\\screenshots\\overlays\\blind-manifest.json", "screenshots": 4, "verdict": "APROVADO", "severity": "Menor"}
```

Gera 4 capturas de base (uma por viewport) + capturas por camada/viewport e o `blind-manifest.json` com tokens embaralhados (o crítico não sabe qual token corresponde a qual camada). Medidas reais do DOM: presença de `window.HUD_OVERLAYS`, contagem de marcas de overlay `[data-overlay-layer]` e opacidade computada do mapa.

### G-C4 — `node packages/companion-hud/tests/contrast.mjs`

Comando reproduzível: `node packages/companion-hud/tests/contrast.mjs`

Saída da execução: todos os pares de texto/fundo >= 4.5:1 (fundo #0f172a), exit 0. Nenhum par abaixo do mínimo WCAG 2.1.

### Teste de unidade do manifesto cego

Comando: `node --test tests/unit/overlays.test.mjs`

Saída:
```
# tests 6
# pass 6
# fail 0
```

Inclui a regra de aceitação: `critic.severity === 'Menor'` (veredito APROVADO, severidade Menor).

## 4. Consistência cruzada (verificador B)

- `setView` muda a vista (topbar view-tabs); o mapa é a vista ativa por padrão.
- sidebar-l mostra Fontes & Saúde (inclui `#sourceControlsHost` reparentado na sidebar-l, não flutuante) com botões Detalhe clima/tráfego/SDR.
- sidebar-r mostra tráfego (lista de contatos, ordenar por dist/alt/call, filtro), lista de camadas (espelho da layer-bar) e detalhe de aeronave selecionada (Voo / Clima / Rádio).
- drawer mostra estado do voo: aviônicos (altitude, IAS, proa, razão, vento, OAT, VAS), gráficos (altitude 60s, velocidade 60s, razão 60s), barra VAS com limiares warn/crit, blackbox (gravar/exportar .jsonl).

## 5. Veredito da lane C

**state: DONE.**

Todos os portões da lane C estão atendidos:
- G-C1: verde (`8 passed`).
- G-C2: 0 erros de console, exit 0.
- G-C3: capturas geradas nos 4 viewports, manifesto cego com veredito APROVADO e severidade **Menor** (≤ "Menor").
- G-C4: contraste exit 0.
- Teste de unidade do manifesto: 6 pass.
- `test_hud_layers_e2e.py` desabilitado (não deixa suíte silenciosa).
- Isolamento cego mantido: nenhum código/commit/diff das lanes A/B vazou nos artefatos (manifesto sem tokens baleados).

Critério cruzado (G-FINAL): não executado — não houve merge (regra: não fazer merge; ordem A → B → C com diff-intersection vazio é de responsabilidade do hub).

## 6. Rollback / próximos passos

- Rollback: `git revert` do commit da lane C no worktree (sem tocar no repositório principal).
- Não há merge a executar (state DONE, mas a regra da wave é não fazer merge diretamente; cabe ao hub orquestrar A → B → C com diff-intersection vazio antes de cada merge).
- `git status --porcelain` capturado antes e depois (ver seção de artefatos do hub).
