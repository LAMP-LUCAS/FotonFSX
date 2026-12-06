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
