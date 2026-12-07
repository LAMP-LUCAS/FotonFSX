# HANDOFF — lane o0 (fundação M0.1–M0.4)

- **Lane:** `o0` — Companion HUD, fundação M0.1–M0.4
- **Branch:** `feat/companion-hud-o0`
- **Worktree:** `L:\LABORATORIO\foton-companion-o0`
- **Baseline:** `fce6434`
- **Commit da lane:** `70d3d52` — `feat(hud): fundação M0 — validadores, store, transporte e loop (o0)`
- **Commit de correção (revisão cega):** `adca9fd` — `fix(hud): corrige achados do revisor cego da o0`
- **Commit de correção final (2º revisor cego):** `7558055` — `fix(hud): fecha achados finais do revisor cego da o0`
- **Data:** 06/12/2026
- **Estado:** `DONE` (implementação + gates A + correções das duas revisões cegas). Verificação B (revisor cego) e `T3` permanecem humanos e **não** foram executados.

## Iteração final da revisão cega — commit `7558055`

Segunda e última iteração permitida. Corrigidos somente os 5 itens apontados,
sem tocar em arquivos de outras ondas, sem merge e sem `T3`:

1. `js/core/validators.js` — `system.health` removido de `ENVELOPE_TOPICS`.
   O contrato `system.health.v1` não existe e o prompt-v2 (L1) proíbe
   mapeamento automático; aceitar no envelope e rejeitar no payload era
   incoerente. Teste novo em `tests/unit/core.test.mjs` prova que envelope com
   `system.health` é rejeitado (`validateEnvelope`, `validateEnvelopeAndPayload`
   e `canonicalTopic`).
2. `js/core/transport.js` — `provenanceFor` no fallback sem validadores agora
   usa exatamente o mapa de `validators.provenanceOf` sem opções
   (`live|sim-bridge|synthetic|sim-mock` → `SIM`; todo o resto → `OFFLINE`).
   Removido o atalho `source === 'external' → LIVE`, que divergia de
   `provenanceOf('external') → OFFLINE`. Teste correspondente atualizado.
   `ingestExternal` continua carimbando `LIVE` explicitamente (fonte externa
   real, não passa por `provenanceFor`).
3. `js/core/store.js` + `js/core/validators.js` — **decisão: descartar o
   quadro** (`rejectFrame`), não recalcular. `validators.validateFrame` recusa
   qualquer `frame.provenance` presente e fora de `SIM|LIVE|OFFLINE` (novo
   enum `PROVENANCES` + `isProvenance`); como o store valida antes de gravar,
   o valor inválido nunca chega a `entry.provenance` e o quadro é
   contabilizado em `stats.rejected`. Proveniência ausente continua derivada
   por `provenanceOf`. Coberto por teste de `validateFrame` e por teste de
   store que confirma `get() === null`, `rejected === 1` e histórico vazio.
4. `js/render/space3d.js` — `rollDeg` removido do contrato da câmera
   (`createCamera`). Opção mais simples: o campo era armazenado e nunca usado
   em `cameraBasis`/`project`, então não faz parte do contrato.
5. `tests/bundle-size.mjs` — campo `vendor` (calculado e nunca lido) removido
   do relatório; os assets de `public/vendor/` continuam somados no orçamento.

Gates reexecutados nesta iteração (todos exit 0):

| Gate | Comando | Resultado |
| --- | --- | --- |
| Unit | `node --test packages/companion-hud/tests/unit/*.test.mjs` | **50/50** |
| Cobertura | `node --test --experimental-test-coverage packages/companion-hud/tests/unit/*.test.mjs` | linhas **96,46%**, branches **86,18%**, funções 85,82% (≥80%) |
| HUD completo | `just test-hud` | **50/50 unit; 11 passed, 1 skipped E2E** |
| Bundle | `node packages/companion-hud/tests/bundle-size.mjs` | **66.038 B gzip = 32,2%** |
| Contraste | `node packages/companion-hud/tests/contrast.mjs` | **0 falhas** (aviso esperado: fallback `#0f172a` para `--panel-bg` `rgba(...)`) |

`tests/unit/contrast.test.mjs` foi mantido como ratificado na posse da o0 e
passa. `tests/e2e/test_hud_visual_f1.py` não foi tocado. `T3` não foi executado
e não houve merge.

## Correção da revisão cega — commit `adca9fd`

O diff contra `fce6434` foi reprovado por 4 defeitos reais; corrigidos somente
estes itens, sem refatorar nada além deles e sem tocar em arquivos de outras
ondas:

1. `js/render/space3d.js` — `cameraFromGeo` agora converte `lat/lon/altFt` para
   ENU local via `localEnu` (origem opcional, default
   `{lat:0,lon:0,altFt:0}`) antes de chamar `createCamera`; teste novo em
   `tests/unit/projection.test.mjs`.
2. `js/core/loop.js` — removidas as declarações não usadas de `setTimer` e
   `clearTimer`; nenhum ajuste em `transport.js` por este item.
3. `tests/contrast.mjs` — guarda trocada por `resolveBackground`, que detecta
   de fato a ausência de `--panel-bg`, usa `BASE_BG` como fallback e avisa
   quando dispara; caso de teste em `tests/unit/contrast.test.mjs`.
4. `js/core/transport.js` — `provenanceFor` usa `validators.provenanceOf` como
   fonte única quando disponível e, no fallback, replica exatamente o mesmo
   mapa (`live|sim-bridge|synthetic|sim-mock` → `SIM`; `external` → `LIVE`;
   resto → `OFFLINE`); teste correspondente em `tests/unit/core.test.mjs`
   atualizado.

Gates reexecutados (todos exit 0):

| Gate | Comando | Resultado |
| --- | --- | --- |
| Unit | `node --test packages/companion-hud/tests/unit/*.test.mjs` | **48/48** |
| HUD completo | `just test-hud` | **48/48 unit; 11 passed, 1 skipped E2E** |
| Bundle | `node packages/companion-hud/tests/bundle-size.mjs` | **65.553 B gzip = 32%** |
| Contraste | `node packages/companion-hud/tests/contrast.mjs` | **0 falhas** (aviso esperado: `--panel-bg` é `rgba(...)`, não hex; fallback `#0f172a`) |

`tests/e2e/test_hud_visual_f1.py` **não** foi modificado — o achado do revisor
sobre ele era falso positivo. `T3` não foi executado e não houve merge.

## Entregue

| Milestone | Arquivo | O que faz |
| --- | --- | --- |
| M0.1 | `packages/companion-hud/js/core/transport.js` | Adaptador único sobre `HUD_WS` (não abre segundo socket), proveniência `SIM/LIVE/OFFLINE` e fallback local determinístico após 2 s sem relay. |
| M0.2 | `js/core/validators.js`, `js/core/store.js` | Espelho dos 7 contratos + `ortho.basemap`; store valida antes de gravar, descarta inválidos, dirty flags, histórico 60, tráfego 200. |
| M0.3 | `js/core/loop.js`, `js/render/space3d.js` | rAF único com pausa em `visibilitychange`, fps/p95/dropped/FCP/TTI e `perf-lite`; projetor 2D próprio sem three.js. |
| M0.4 | `js/kneeboard/loader.js`, gates, docs, capturas | Descoberta de painéis pela listagem do diretório (sem 404), `bundle-size.mjs`, `contrast.mjs`, `docs/rollback.md`, screenshots antes/depois. |

Wiring: `index.html` carrega os 5 scripts M0 depois de `ws-client.js` e o
loader depois do registry; `js/main.js` inicia transporte/loop e atualiza o selo
de proveniência. `css/style.css` estiliza o selo e o `body.perf-lite`.

## Contratos respeitados

- **Read-only no simulador:** nenhum comando é enviado ao FSX; um único
  WebSocket (o `HUD_WS` existente).
- **DRY:** `window.FOTON` (registro/eventos), `HUD_WS`, `HUD_KNEEBOARD.registerPanel`.
- **Proveniência:** `SIM | LIVE | OFFLINE` sempre visível no `#status`, sem
  remover `LIVE/REPLAY/DESCONECTADO`.
- **Sem `innerHTML` em render**, sem three.js; quadro inválido é descartado
  antes do store.
- **Ondas 1–4:** criam só `js/kneeboard/panels/<id>.js` + `registerPanel`;
  não editam `index.html`, `js/main.js`, `css/style.css`, `js/core.js`,
  `js/core/**`. O loader encontra o arquivo pela listagem de
  `js/kneeboard/panels/` (200 do `python -m http.server`), sem sondar ausentes.
  Se o servidor ocultar o índice, declarar em `window.HUD_PANELS` ou
  `#kneeboard[data-panels="a,b"]` — também sem 404.

## Arquivos alterados/criados (28)

Modificados:

- `packages/companion-hud/index.html`
- `packages/companion-hud/css/style.css`
- `packages/companion-hud/js/main.js`
- `packages/companion-hud/tests/unit/core.test.mjs`
- `packages/companion-hud/tests/e2e/test_hud_visual_f1.py`
- `docs/02-modulos/companion-hud.md`
- `docs/02-modulos/companion-hud-ux.md`

Criados:

- `packages/companion-hud/js/core/{validators,store,transport,loop}.js`
- `packages/companion-hud/js/render/space3d.js`
- `packages/companion-hud/js/kneeboard/loader.js`
- `packages/companion-hud/tests/bundle-size.mjs`
- `packages/companion-hud/tests/contrast.mjs`
- `docs/rollback.md`
- `packages/companion-hud/docs/screenshots/{before,after}/hud-{ok,degraded,absent}.png`
- `packages/companion-hud/docs/screenshots/{before,after}/hud-narrow-{768x700,600x800,390x844}.png`

Fora do diff: `mockups/` (pré-existente) não foi commitado; nenhum contrato,
`justfile`, `scripts/**`, `docs/adr/**`, `README.md`, `js/endpoint*.js` foi
tocado.

## Gates executados (todos verdes)

| Gate | Comando | Resultado |
| --- | --- | --- |
| Unit | `node --test --experimental-test-coverage packages/companion-hud/tests/unit/*.test.mjs` | **46/46**, linhas **98,82%**, branches **85,13%**, funções 86,56% |
| Cobertura mínima | — | ≥80% linhas/branches ✅ |
| E2E | `just test-hud` | **11 passed, 1 skipped** (capture exige `HUD_CAPTURE_DIR`) |
| Contratos | `just validate` | **7/7** |
| Auditoria | `just audit-check` | **10/10 PASS** |
| Bundle | `node packages/companion-hud/tests/bundle-size.mjs` | **65.549 B gzip = 32%** do teto de 200 KiB, 1 ausente esperado (`endpoint.runtime.js`) |
| Contraste | `node packages/companion-hud/tests/contrast.mjs` | **0 falhas**; menor par 6,31:1 (text-dim), selos 12,02–14,73:1 |
| Console | probe Playwright (dev) | `pageerror == []`; único 404 é o `js/endpoint.runtime.js` opcional pré-existente — loader não gera erro |

Métricas de loop: teste determinístico de 60 s a 60 Hz → `fps ≈ 60`,
`dropped == 0` (≤2%). Capturas: 3 estados + 3 larguras (768/600/390), topbar sem
overflow (`scrollWidth == clientWidth`) e kneeboard abaixo dela.

Capturas antes: baseline `fce6434`; depois: commit `70d3d52`, ambos com relay
mockado e tiles 1×1. O estado `absent` isola a porta 9001 real
(`FOTON_WS_PORT=9999`) para não depender de uma sim-bridge no ar.

## Não executado (humano)

- **`T3` / crítico visual cego:** não executado e **não** declarado aprovado.
- **Verificador B (revisor cego do diff):** pendente no hub.
- **Aprovação de merge:** `merge_gate` continua com o orquestrador; a lane não
  escreve em `STATE.md`/`status.json`.

## Próxima ação

1. Orquestrador: revisar o diff de `70d3d52` e rodar o verificador B.
2. Humano: executar `T3`/crítico visual com as capturas de
   `packages/companion-hud/docs/screenshots/after/`.
3. Se aprovado, liberar a onda `o1` (rádio) para criar
   `js/kneeboard/panels/radio.js` e registrar via `registerPanel` — sem tocar
   nos arquivos da o0.
4. Rollback, se necessário: `git revert 70d3d52` (procedimento completo em
   `docs/rollback.md`).
