# Companion HUD — Diretiva de UI/UX (EFB & Kneeboard Tático)

## Objetivo
Transformar o `companion-hud` em uma ferramenta de **navegação, orientação, contexto e entorno**, com baixo esforço cognitivo e linguagem familiar de aviação (inspirada em EFBs como ForeFlight/SkyVector), sem sobrecarga de dados técnicos de infraestrutura quando o sistema está saudável.

> **Escopo atual:** Rastro de voo (*flight trail*) fica fora do escopo desta etapa; o foco é posição própria, orientação (proa), entorno cartográfico e tráfego/clima/rádio.

## Arquitetura de Informação (*Drill-Down* em 3 Níveis)
1. **Nível 1 — Contexto (*Glanceable*, Topbar fixa):**
   - Status de conexão (`LIVE` / `REPLAY` / `DESCONECTADO`)
   - Aviônicos primários (`ALT`, `IAS`, `HDG`)
   - Barra de **VAS** (`GiB` + alertas em `3.4 / 3.6 GiB`)
   - Botão de toggle do Kneeboard
2. **Nível 2 — Evidências (Mapa + Cards compactos):**
   - **Mapa central (80%+ da tela):** Camadas `SAT` (ESRI), `TOPO` (OpenTopoMap) e `OSM`, controles de `Follow / Free Pan`, presets `APP / TMA / ENR`, marcador da aeronave com vetor de proa e **marcadores de tráfego ADS-B** no entorno.
   - **Kneeboard lateral:** Cards enxutos com dados operacionais (categoria VFR/IFR, vento, QNH, contagem de tráfego com filtro rápido, frequências SDR). Metadados de contrato/schema só ganham destaque em estado `DEGRADADO` ou `SEM FONTE`.
3. **Nível 3 — Detalhes (Sob demanda):**
   - Tooltips/detalhes ao inspecionar aeronaves no mapa, METAR bruto e controles manuais de rádio/SDR.

---

## F0 — Espinha dorsal do frontend (implantada)

Antes de evoluir os níveis, o frontend ganhou uma estrutura explícita em
`packages/companion-hud/js/core.js` (runtime `window.FOTON`, sem framework e sem
bundler, respeitando o orçamento de RAM da Onda 0):

- **Módulos registrados, não globais implícitos:** `ws`, `map`, `vas`,
  `telemetry` e `feed` entram no registro via `FOTON.register`; `FOTON.use`
  injeta as dependências no bootstrap (`main.js`). Os aliases legados
  (`HUD_WS`, `HUD_MAP`, `HUD_VAS`, `HUD_KNEEBOARD`) permanecem por compatibilidade.
- **Barramento de eventos:** `ws:status`, `ws:state` e `ws:vas` substituem a
  corrente de callbacks diretos entre módulos; listeners com erro não derrubam
  os demais.
- **Contrato de componente `view → render`:** `FOTON.component` exige `id`,
  `computeView(ctx)` e `render(view)`; o status é sempre `ok | degraded | absent`
  — o mesmo vocabulário do kneeboard. `computeView` não tem efeito colateral.
- **Ações declarativas:** `data-action` / `data-action-arg` no `index.html`
  substituem os 11 `bindClick` de `main.js`; `FOTON.bindActions` é idempotente.
  Os `id` dos botões foram mantidos (E2E e compatibilidade).
- **Porta do WS negociada:** `js/endpoint.js` (gravado pelo `just up`) é lido
  por `ws-client.js` e `kneeboard/feed.js`.

Gates do F0: `just test-hud` (9 testes Node + 1 E2E Playwright) e smoke do
`just up-replay` com navegador real: módulos registrados, 12 ações ligadas,
4 painéis montados e zero `pageerror`.


---

## F1 — Polimento dos Níveis 1 e 2 (entregue em 06/12/2026)

Escopo: aparência e legibilidade de N1 (topbar) e N2 (mapa + cartões), sem
tocar em comportamento funcional. Nenhum `data-action`, `id` de botão,
assinatura de `window.HUD_MAP` ou contrato FOTON foi alterado; o rastro de
voo continua fora de escopo.

### N1 — Topbar responsiva
- `#hud-topbar` virou um flex container com `flex-wrap`; a ordem
  Status > Aviônicos > VAS > Kneeboard é preservada em qualquer largura.
- Faixas de adaptação (CSS puro):
  - `<= 960px`: rótulos de unidade (`ft`, `kts`, `°`) somem; ALT/IAS/HDG
    permanecem com valores em 15px.
  - `<= 700px`: VAS e o toggle descem para a segunda linha; o contador
    interno “Erros WS” sai do caminho (não é aviônico de voo).
  - `<= 480px`: tipografia e espaçamentos compactados; Status e Aviônicos
    continuam na primeira linha.
- Medições verificadas (Playwright, com VAS e telemetria reais):
  - `1366x820` — 1 linha, altura 59px;
  - `768x700` — 1 linha, `scrollWidth == clientWidth` (sem overflow);
  - `600x800` — 2 linhas;
  - `390x844` e `360x740` — 2–3 linhas, sem overflow horizontal.
- O kneeboard passou a reservar a faixa inferior ocupada pela doca do mapa:
  `max-height: calc(100vh - 180px)` até 1150px, `calc(100vh - 222px)` até
  700px e `calc(100vh - 310px)`/`calc(100vh - 340px)` nos celulares. Assim a
  doca nunca cobre cartões.

### Vocabulário de estados (N1 + N2)
- Tokens únicos em `css/style.css`: `--state-ok`, `--state-warn`,
  `--state-bad` e variantes de texto/fundo/borda. A paleta é exatamente a
  que `js/vas-panel.js` grava inline (verde `#2ecc71`, âmbar `#f1c40f`,
  vermelho `#e74c3c`), então topbar, VAS, mapa e kneeboard falam a mesma
  língua.
- Forma + cor (não só cor, para leitores daltônicos):
  - topbar: `● LIVE` (círculo verde), `◆ REPLAY` (losango âmbar),
    `■ DESCONECTADO` (quadrado vermelho), sempre em caixa alta;
  - kneeboard: `● OK`, `▲ DEGRADADO`, `■ SEM FONTE`, com borda esquerda
    do cartão e banner inline na mesma cor.
- `css/kneeboard.css` passou a consumir os mesmos tokens (com fallback
  literal para uso isolado), incluindo `kb-strip`, badges, avisos inline e
  marcador de tráfego stale.

### N2 — Legenda do mapa
- `index.html` ganhou uma doca (`#map-dock`) que agrupa os controles
  existentes (`#map-controls`, todos os `id`/`data-action` intactos) e uma
  legenda compacta (`#map-legend`).
- A legenda descreve os dois elementos já desenhados por `js/map.js`:
  anéis de distância em NM (círculo tracejado) e tráfego ADS-B (triângulo
  laranja, mesma forma do marcador).
- Visibilidade 100% CSS (`body:has(#btn-toggle-rings.active)` e
  `body:has(#btn-toggle-traffic.active)`): o item some quando a camada é
  desligada e a legenda inteira some quando ambas estão off. Nenhum JS novo.
- Em telas estreitas os rótulos longos (“Anéis”, “Tráfego”) são ocultados e
  ficam apenas `NM` e `ADS-B`; a doca quebra linha e o readout BRG/NM e o
  inspetor de tráfego sobem para não colidir.

### Verificação
- `just test-hud`: 9 testes Node + 1 E2E Playwright verdes, `pageerror == []`.
- `packages/companion-hud/tests/e2e/test_hud_visual_f1.py` (novo):
  geometria em 1366x820/768x700/600x800/390x844, legenda ligada aos
  toggles e vocabulário LIVE/REPLAY/DESCONECTADO. Roda fora do `just
  test-hud`; comando no `HANDOFF.md`.
- Capturas dos três estados em `captures/` (`hud-ok.png`,
  `hud-degraded.png`, `hud-absent.png`), geradas com relay mockado e tiles
  1x1 determinísticos.
- `just validate` e `just audit-check` verdes; nenhum arquivo de `js/**`,
  contrato ou teste unitário tocado.

### M0 — Proveniência e descoberta (o0, 06/12/2026)
- A topbar mantém o badge de conexão e ganha um selo compacto de proveniência
  ao lado (`SIM` / `LIVE` / `OFFLINE`). O selo usa as mesmas formas e tokens de
  estado; o badge `● LIVE`, `◆ REPLAY`, `■ DESCONECTADO` não foi substituído.
- A origem granular deixou o texto visível (evita “LIVE (sim-bridge)” numa
  topbar de 390px) e permanece em `HUD_TRANSPORT.getState().source`.
- Em dispositivo lento (`fps < 48` por 60 amostras) o loop liga
  `body.perf-lite`: o topbar e os cartões perdem `backdrop-filter` e usam fundo
  sólido, preservando contraste e legibilidade.
- Layout revalidado em 1366x820, 768x700, 600x800 e 390x844; a topbar continua
  sem overflow (`scrollWidth == clientWidth`) e o kneeboard continua abaixo
  dela.
- Capturas antes/depois em `packages/companion-hud/docs/screenshots/`.
- Novos gates: `tests/bundle-size.mjs` (<= 200 KiB gzip) e
  `tests/contrast.mjs` (>= 4.5:1 texto, >= 3:1 UI).
