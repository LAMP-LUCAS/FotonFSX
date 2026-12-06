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
