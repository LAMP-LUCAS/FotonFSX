# Roadmap e Registro de Waves — Plêiades FSX

---

## Onda 0 — MVP Streamável (Deadline: `05/12/2026 19:00`)

**Objetivo:** Subir telemetria real do FSX:SE (e modo replay sem FSX) para uma HUD web acessível em qualquer tela, com monitoramento de VAS em tempo real.

- **Escopo incluído:**
  - `M0.1 contracts/`: 4 schemas (`event.envelope.v1`, `sim.state.v1`, `vas.metrics.v1`, `radio.adapter.v1`) + exemplos.
  - `M0.2 packages/sim-bridge/`: daemon `.NET 8 x86` (5 SimVars a 2 Hz + `vas.metrics` a 1 Hz + Blackbox `.jsonl` + `--replay`).
  - `M0.4 packages/companion-hud/`: mapa Leaflet OSM com interpolação + painel telemetria + barra VAS (`3.4 / 3.6 GiB`).
  - `M0.5-min justfile` + `recordings/seed-wave0.jsonl`.
  - `M0.6 docs/`: PRD, ADRs `001–005`, docs de módulo, spec `radio-svc.md`, guias.
- **Gate Final (`just wave-check` + `T3`):**
  - [ ] `M0.1` `contracts/` validado
  - [ ] `M0.2` `sim-bridge` aprovado (`V1` + `V2-code`)
  - [ ] `M0.4` `companion-hud` aprovado (`V1` + `V2-visual`)
  - [ ] `M0.6` `docs/` aprovado (`V1` + `V2-docs`)
  - [ ] `tests/perf/ram_report.json` `<= 512 MB`
  - [ ] `git tag wave-0` criada
  - [ ] `T3` manual validado pelo operador

---

## Onda 1 — Fundação Completa & Rádio (Pós-Live)

- `packages/sim-mock/`: servidor dedicado de replay (`--speed`, `--loop`) substituindo `sim-bridge` na porta `9001` ([ADR-005](../01-arquitetura/adrs/ADR-005-sim-mock-substitui-bridge-na-porta.md)).
- `packages/console-orchestrator/`: supervisor Python com *health checks* e restart automático.
- `packages/vas-guardian/`: recorte pré-voo de `Scenery.cfg` + ação automática em `>= 3.6 GiB` ([ADR-004](../01-arquitetura/adrs/ADR-004-vas-dual.md)).
- `packages/radio-svc/`: implementação dos 3 modos e adapter `T0 chatter` ([`radio-svc.md`](../02-modulos/radio-svc.md)).
- `demos/wave-0.mp4` / `demos/wave-1.mp4` via Git LFS + teste cego completo de 1h em `docs/`.

---

## Ondas Futuras (2–4)

- **Onda 2:** `weather-svc` (METAR NOAA/FSXWX) + `traffic-svc` (OpenSky/LLTX + poda AI).
- **Onda 3:** `kb-rag` (3 camadas) + `copilot-mcp` (OpenRouter free + fallback local `<= 3B` via [ADR-003](../01-arquitetura/adrs/ADR-003-llm-cloud-first-fallback.md), `<= 4 GB` RAM) + STT/TTS.
- **Onda 4:** `tiles` com *kill switch* de VAS + P&D gráfico (`dgVoodoo2`/`DXVK`/`RTX Remix`).

---

## Registro de Execução (`T3` Manual)

| Wave | Data | Operador | Resultado `T3` | Tag Git | Observações |
|---|---|---|---|---|---|
| Onda 0 | *Pendente* | Operador | *Pendente* | `wave-0` | Aguardando implementação e live de 05/12 |

> Referência M-T (addendum v5): checklist de T3+S4 em `hub\lane0\t3-checklist.md`. T3 é gate humano — executar e registrar nesta tabela antes de qualquer merge/tag `wave-0` (M-HALT2).
