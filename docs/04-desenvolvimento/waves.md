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

---

## FATIA 1 — Fundação do Kneeboard (Onda 2-display)

**Objetivo:** display-first com contratos fechados — 4 contratos de dados externos, 3 services read-only e HUD kneeboard com degradação visível. Sem IA/tutor e sem injeção no sim (ADR-007 fica para depois da validação dos contratos).

**Estado desta sessão:** preparação da orquestração concluída; nenhum contrato, service ou painel implementado. Worktrees e prompts das lanes A/B prontos no hub; `guard_lint` VERDE nos dois prompts.

### Transição de baseline

- `fix/wave0-gate@c93dd74` mergeado em `main` via `--no-ff` → `b4b8df0`, sob **waiver explícito do operador em 05/12/2026** para fins de baseline da fatia.
- `feat/hud-truth` não possuía commits novos; nada a mergear.
- **O waiver não é T3 humano observado.** A tabela de T3 acima permanece com resultado pendente; tag `wave-0` e push único continuam bloqueados até o spot humano e os gates.

### Checklist da fatia

- [x] M1 — 4 schemas Draft 2020-12 + exemplos e meta-validação → `just validate` 7/7; `audit-check` 10/10; 8 schemas meta-validados (inclui `ortho.basemap.json`).
- [x] M2 — `weather-svc`, `traffic-svc`, `sdr-stub` + relay publicando por contrato → 21 testes; degradação das três fontes provada com `degraded`/`stale`/`reason`.
- [x] M3 — registry + basemap/clima/tráfego/SDR → commit `1013b78`; 12 capturas cegas, crítico isolado aprovou 12/12 e distinguiu exatamente os 3 estados.
- [x] M4 — merges `--no-ff` (`Lane A` e `Lane B`), diff-intersection 0 (31 × 9 arquivos contra `b4b8df0`), `validate` / `audit-check` / `wave-check` / `dotnet build` verdes; stream equivalente na 9101 com 26 mensagens válidas (gate literal na 9001 bloqueado por reserva do SO — L-W10).
- [ ] Tag `wave-0` + push único + `STATE.md` coerente (somente após spot humano).

### Premissas ratificadas em 05/12/2026

SDR = URL + metadados sem demodulação; ADS-B dump1090-compatível (`:8080/json`); METAR nearest por lat/lon; ESRI World Imagery sem chave; read-only total; IA/tutor na Onda 3.

### Lacunas abertas

`L-W7` foi **ratificada em 05/12/2026**: relay `packages/ws-relay` no WS 9001 com `/sim` preservado, `sim-bridge` intacto em `--ws-port 9002`, services publicando via ingest 9003. Demais: `L-W6` (`ortho.basemap.json` fora do glob do validador), `L-W8` (posse de `packages/**`), `L-W9` (crítico cego e humano spot). Detalhes em `lacunas.md` §4.
