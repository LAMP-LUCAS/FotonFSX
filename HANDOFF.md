# HANDOFF — lane o1 (Rádio ativo · M1.1)

- **Lane:** `o1` — Companion HUD v2, módulo M1.1 (Rádio ativo)
- **Branch:** `feat/companion-hud-o1`
- **Worktree:** `L:\LABORATORIO\foton-companion-o1`
- **Baseline:** `6cbb71f` (merge da o0)
- **Commit da lane:** `eb3c8b2bfd9d7dce16b5d34d48e24c78a484f4e6` —
  `feat(hud): radio ativo M1.1 - engine, tap read-only e painel T0-T4 (o1)`
- **Data:** 07/12/2026
- **Estado:** `DONE` — implementação + gates A/B locais. `T3` humano
  **não executado e não aprovado**. Sem merge.

## Arquivos da lane (6 arquivos, todos ≤ 500 linhas)

| Arquivo | Linhas | Papel |
| --- | ---: | --- |
| `packages/companion-hud/js/radio/engine.js` | 436 | Núcleo puro: tiers, modos, comandos, fallback, snapshot/proveniência |
| `packages/companion-hud/js/radio/client.js` | 301 | Tap WebSocket read-only de `radio.*` → engine + `transport:frame` |
| `packages/companion-hud/js/kneeboard/panels/radio.js` | 481 | Painel registrado via `HUD_KNEEBOARD.registerPanel` |
| `packages/companion-hud/css/radio.css` | 409 | Estilos injetados por `<link data-radio-css="1">` |
| `packages/companion-hud/tests/unit/radio.test.mjs` | 498 | 22 testes unitários (engine + client) |
| `packages/companion-hud/tests/e2e/test_hud_radio_e2e.py` | 492 | 4 E2E (ON/IDLE/DEG/STBY) + captura cega opcional |

Nenhum arquivo de outra lane foi tocado: `js/main.js`, `index.html`,
`css/style.css`, `js/core.js`, `js/core/**`, `js/kneeboard/feed.js`,
`justfile`, `scripts/**`, `docs/adr/**`, `README.md`, `js/endpoint*` e os
painéis das ondas 1–4 permanecem intactos.

## O que foi entregue

- **Botões tune/play/pause/mute** no painel, com validação local de
  `radio.adapter.v1`; nenhum comando é enviado ao simulador. A nota do
  painel deixa explícito “comando local … não enviado”.
- **Seletor T0–T4** (`chatter`, `liveatc`, `sdr-local`, `sdr-web`,
  `mumble-propagation`; `mumble` é alias de T4).
- **Seletor de modo**: `sim-comms` (default), `radio-overlay`, `radio-only`.
- **Fallback automático** para T0 chatter + `sim-comms` quando o tier
  selecionado reporta `health degraded/unavailable`, `status degraded/error`,
  fica stale (> 4 s) ou recebe `radio.degraded`. O prazo do contrato é < 5 s;
  o teste unitário prova a decisão em 4,001 s.
- **Indicador em tempo real**: chip do relay, `aria-live="polite"` no
  estado/fallback, pulso no compacto ON e idade do último quadro válido.
- **Proveniência sempre visível**: `SIM | LIVE | OFFLINE` ao lado de
  `ON | IDLE | DEG | STBY`. O badge legado da topbar
  (`LIVE/REPLAY/DESCONECTADO`) não foi alterado.
- **Degradação honesta**: payload inválido nunca vira estado; o painel
  nomeia o erro e mantém `STBY`. O formato mock `{adapters:[…]}` é rejeitado
  por não ser uma resposta `radio.adapter.v1` única.
- **Fallback visual coerente**: a borda do cartão segue
  `ON` verde / `IDLE` neutro / `DEG` âmbar / `STBY` vermelho, independente
  do status do registry.

## Decisão de integração (DRY trade-off)

`js/ws-client.js` (o0) só roteia `sim.state`/`vas.metrics`, e
`js/kneeboard/feed.js` (o0) ignora `radio.*` de propósito. Ambos pertencem a
outras lanes e não podiam ser editados. O relay, porém, já publica
`radio.state`/`radio.degraded` no path agregado `/kneeboard`.

Solução: `js/radio/client.js` é um **tap de leitura** que abre uma conexão
própria em `/kneeboard`, valida cada payload com `HUD_VALIDATORS`, alimenta o
engine e emite `transport:frame` no barramento `FOTON` (store canônico
revalida e persiste). O tap nunca escreve no relay/simulador. Quando a
radio-svc real publicar, o caminho é substituir/absorver o tap por um
roteamento de primeira classe em `ws-client.js`/`feed.js` (outra lane).

**Formato assumido:** cada envelope `radio.state`/`radio.degraded` carrega
**uma** resposta `radio.adapter.v1` (`kind:"response"`, `adapter_type`,
`mode`, `ts_utc`, `ok`, `status`, `health`). O engine acumula a última
resposta válida por `adapter_type`.

## Gates executados

| Gate | Comando | Resultado |
| --- | --- | --- |
| Unit | `node --test packages/companion-hud/tests/unit/*.test.mjs` | **72/72** (50 da o0 + 22 novos) |
| Cobertura | `node --test --experimental-test-coverage packages/companion-hud/tests/unit/radio.test.mjs` | engine **96,56%** linhas / **83,33%** branches; client **90,70%** / **68,10%**; all files **92,79%** / **75,06%** |
| HUD completo | `just test-hud` | **72/72 unit; 15 passed, 2 skipped E2E** (capturas só rodam com `HUD_CAPTURE_DIR`) |
| Contratos | `just validate` | **OK — 7 pares validados** |
| Auditoria Onda 0 | `just audit-check` | **10 itens PASS, 0 falhas** |
| Bundle inicial | `node packages/companion-hud/tests/bundle-size.mjs` | **66.136 B gzip = 32,3%** do orçamento de 200 KiB |
| Contraste | `node packages/companion-hud/tests/contrast.mjs` | **0 falhas** (aviso esperado de fallback `--panel-bg`) |
| E2E rádio | `pytest packages/companion-hud/tests/e2e/test_hud_radio_e2e.py` | **4 passed, 1 skipped** (ON/IDLE/DEG/STBY) |
| Gate A | teste `Gate A: tier superior indisponível…` + E2E DEG | fallback para T0 + `sim-comms` em **< 5 s** (assert E2E e unitário) |
| Gate B | 4 capturas embaralhadas + crítico visual cego | **4/4 estados identificados corretamente** |

### Gate B — detalhe

Capturas geradas em
`C:\Users\Lucas\AppData\Local\Temp\opencode\radio-captures-2\` (fora do
repositório; não versionadas). O manifesto `radio-capture-map.json` foi
aberto **somente depois** do julgamento. Resultado cego:

| Token | Estado julgado | Estado real |
| --- | --- | --- |
| `44d6b9a3` | IDLE | IDLE |
| `64d74214` | DEG | DEG |
| `9a0a2e4e` | ON | ON |
| `d1c04bde` | STBY | STBY |

O primeiro conjunto (`radio-captures/`) também acertou 4/4; o segundo foi
gerado após o ajuste de borda do cartão STBY.

## Assets lazy (fora do bundle inicial)

| Asset | Raw | Gzip |
| --- | ---: | ---: |
| `js/radio/engine.js` | 16.637 | 4.896 |
| `js/radio/client.js` | 10.290 | 3.249 |
| `js/kneeboard/panels/radio.js` | 18.958 | 5.055 |
| `css/radio.css` | 12.697 | 3.128 |
| **Total rádio** | **58.582** | **16.328** |

Carregados sob demanda pelo painel; o orçamento inicial de 200 KiB não muda.

## Limitações e próximos passos

1. **Sem radio-svc real nesta onda.** Em produção o painel fica `STBY`
   (compacto, `OFFLINE`) até existir publisher canônico; não há dado fake.
2. **Comandos são intenção local.** tune/play/pause/mute não têm ACK da
   radio-svc; a UI mostra “comando local … não enviado”. Quando a lane de
   execução existir, o `applyCommand` pode passar a emitir um `radio.command`
   com confirmação.
3. **Merge:** o orquestrador deve rodar `git diff --name-only` contra as
   outras lanes e fazer `--no-ff` somente com interseção vazia. A o1 não fez
   merge nem escreveu `STATE.md`/`status.json`.
4. **T3 humano:** não executado. Requer validação manual em cenário real
   (tier externo caindo, áudio, legibilidade em cockpit) antes de declarar
   aprovado.
5. **Regressão visual da F1:** o cartão de rádio é o 5º painel. Em STBY ele
   é compacto; em viewports baixos/estreitos o CSS comprime gap/padding
   **somente quando o rádio existe**, preservando o layout da o0 sem rádio.
6. **Capturas não versionadas:** `HUD_CAPTURE_DIR` deve apontar para um
   diretório temporário; o teste grava manifesto + PNGs e é `skip` por
   padrão.

## Verificação final

`git status --porcelain` deve ficar vazio após o commit deste HANDOFF.
Nenhuma escrita em hub, simulador ou arquivos de outras lanes.
