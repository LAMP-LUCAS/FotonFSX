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
  - [x] `git tag wave-0` criada — tag anotada apontando para `5a71740`, publicada em `origin` (evidência: `git ls-remote --tags origin` em 06/12/2026)
  - [x] push de `main` — `origin/main` recebeu `5a71740`, depois `3d0b582` (`just up`) e `8bd810d` (F0 do frontend); a tag `wave-0` **não** cobre os dois commits posteriores
  - [ ] `T3` manual validado pelo operador — **pendente**; o waiver de 05/12/2026 valeu apenas para o baseline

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
| Onda 0 | *Pendente* | Operador | *Pendente* | `wave-0` → `5a71740` (publicada) | Tag criada e publicada em 05/12/2026 sob o waiver de baseline; `T3` humano **não** foi observado. `origin/main` avançou depois para `3d0b582` e `8bd810d` |

> Referência M-T (addendum v5): checklist de T3+S4 em `hub\lane0\t3-checklist.md`. T3 é gate humano.
>
> **Reconciliação de 06/12/2026:** o texto anterior afirmava que tag e push estavam bloqueados até o spot humano, mas a tag `wave-0` (`5a71740`) e o push de `main` já existiam. O registro foi corrigido para refletir o git real. Isso **não** promove o `T3`: o waiver de 05/12/2026 autorizou apenas o baseline da FATIA 1. Nenhuma tag nova de Onda 0 deve ser criada e nenhuma linha deste documento pode declarar `T3` aprovado até o spot humano.

---

## FATIA 1 — Fundação do Kneeboard (Onda 2-display)

**Objetivo:** display-first com contratos fechados — 4 contratos de dados externos, 3 services read-only e HUD kneeboard com degradação visível. Sem IA/tutor e sem injeção no sim (ADR-007 fica para depois da validação dos contratos).

**Estado:** FATIA 1 concluída e publicada — M1 (contratos), M2 (services), M3 (registry/kneeboard) e M4 (merges) executados; commit final `5a71740`, tag `wave-0` publicada. O `T3` humano segue pendente.

### Transição de baseline

- `fix/wave0-gate@c93dd74` mergeado em `main` via `--no-ff` → `b4b8df0`, sob **waiver explícito do operador em 05/12/2026** para fins de baseline da fatia.
- `feat/hud-truth` não possuía commits novos; nada a mergear.
- **O waiver não é T3 humano observado.** A tabela de T3 acima permanece com resultado pendente. A tag `wave-0` (`5a71740`) e o push de `main` já foram publicados sob esse waiver — o registro anterior que os descrevia como bloqueados foi corrigido em 06/12/2026. Nenhuma tag nova de Onda 0 deve ser criada antes do spot humano.

### Checklist da fatia

- [x] M1 — 4 schemas Draft 2020-12 + exemplos e meta-validação → `just validate` 7/7; `audit-check` 10/10; 8 schemas meta-validados (inclui `ortho.basemap.json`).
- [x] M2 — `weather-svc`, `traffic-svc`, `sdr-stub` + relay publicando por contrato → 21 testes; degradação das três fontes provada com `degraded`/`stale`/`reason`.
- [x] M3 — registry + basemap/clima/tráfego/SDR → commit `1013b78`; 12 capturas cegas, crítico isolado aprovou 12/12 e distinguiu exatamente os 3 estados.
- [x] M4 — merges `--no-ff` (`Lane A` e `Lane B`), diff-intersection 0 (31 × 9 arquivos contra `b4b8df0`), `validate` / `audit-check` / `wave-check` / `dotnet build` verdes; stream equivalente na 9101 com 26 mensagens válidas (gate literal na 9001 bloqueado por reserva do SO — L-W10).
- [x] Tag `wave-0` (`5a71740`) + push de `main` — publicados em 05/12/2026. O `T3` humano continua pendente; ver a tabela de T3 acima.
- [ ] `STATE.md` do hub coerente com o git real — o hub registra tag/push feitos; este arquivo foi corrigido em 06/12/2026. `STATE.md` é escrito apenas pelo orquestrador.

### Premissas ratificadas em 05/12/2026

SDR = URL + metadados sem demodulação; ADS-B dump1090-compatível (`:8080/json`); METAR nearest por lat/lon; ESRI World Imagery sem chave; read-only total; IA/tutor na Onda 3.

### Lacunas abertas

`L-W7` foi **ratificada em 05/12/2026**: relay `packages/ws-relay` no WS 9001 com `/sim` preservado, `sim-bridge` intacto em `--ws-port 9002`, services publicando via ingest 9003. Demais: `L-W6` (`ortho.basemap.json` fora do glob do validador), `L-W8` (posse de `packages/**`), `L-W9` (crítico cego e humano spot). `L-W13` foi fechada em 06/12/2026 pelo `just up`; `L-W14` segue aberta. Detalhes em `lacunas.md` §4.

---

## HUD F0–F3 — Espinha dorsal e polimento (06/12/2026)

**Baseline comum:** `main@8bd810d` (F0 do frontend), já publicado em `origin/main`.
**Lanes:** F1 (`feat/hud-f1-n1n2`), F2 (`feat/hud-f2-n3`) e F3 (`docs/hud-f3-fecho`) em worktrees separados, com posse de arquivos disjunta. Nenhuma lane escreve no repositório principal.

### F0 — implantado (`8bd810d`)

- `packages/companion-hud/js/core.js` cria o runtime `window.FOTON` sem framework e sem bundler (orçamento de RAM da Onda 0):
  - registro e injeção de dependências (`FOTON.register` / `get` / `use`);
  - barramento de eventos (`on` / `off` / `emit`) com isolamento de listener que falha;
  - contrato de componente **`view -> render`** (`FOTON.component` exige `id`, `computeView(ctx)` e `render(view)`; status sempre `ok | degraded | absent`);
  - ações declarativas `data-action` / `data-action-arg` (`FOTON.bindActions`, idempotente).
- Módulos `ws`, `map`, `vas`, `telemetry` e `feed` são registrados no FOTON; os aliases legados (`HUD_WS`, `HUD_MAP`, `HUD_VAS`, `HUD_KNEEBOARD`) permanecem por compatibilidade. `main.js` passa a ser apenas bootstrap.
- Porta do WebSocket negociada: `scripts/stack_up.py` grava `packages/companion-hud/js/endpoint.js` (`window.FOTON_WS_PORT`) e `logs/endpoint.json`; `ws-client.js` (`/sim`) e `kneeboard/feed.js` (`/kneeboard`) leem a porta publicada. Sem `just up`, o fallback é `9001`.
- Gates do F0: `just test-hud` (9 testes Node + 1 E2E Playwright) e `just validate` / `just audit-check` / `just wave-check` verdes. Evidência literal em [`docs/audits/audit-hud-f0-f3.md`](../audits/audit-hud-f0-f3.md).

### F1 — em execução (N1/N2)

Topbar responsiva, contraste/tipografia, vocabulário visual `ok|degraded|absent` e legenda de anéis/tráfego. Arquivos de posse: `css/style.css`, `css/kneeboard.css`, `index.html`, `docs/02-modulos/companion-hud-ux.md`, `tests/e2e/test_hud_visual_f1.py`. **Estado em 06/12/2026: MILESTONE no hub — sem commit de gate, sem merge e sem capturas aprovadas por crítico cego.**

### F2 — em execução (N3)

Drawer de detalhes sob demanda (aeronave/METAR/SDR) com teclado, foco e ARIA, integrado via `js/main.js` e FOTON. Arquivos de posse: `js/main.js`, `js/detail.js`, `css/detail.css`, `tests/unit/detail.test.mjs`, `tests/e2e/test_hud_detail_e2e.py`. **Estado em 06/12/2026: MILESTONE no hub — sem commit de gate, sem merge e sem E2E N3 declarado.**

### F3 — fecho documental (esta lane)

Reconciliação de `waves.md` com o git real, fechamento de `L-W13`, manutenção de `L-W14` aberta e registro do estado de F0/F1/F2. Arquivos de posse: `docs/04-desenvolvimento/waves.md`, `lacunas.md`, `docs/02-modulos/companion-hud.md`, `docs/audits/audit-hud-f0-f3.md`.

### Estado dos gates

| Gate | Estado em 06/12/2026 | Evidência |
|---|---|---|
| `just validate` | VERDE — 7 pares | saída literal na auditoria F0–F3 |
| `just audit-check` | VERDE — 10 itens, 0 falhas | idem |
| `just wave-check` | VERDE — 1 seed + 7 contratos | idem |
| `just test-hud` | VERDE — 9 testes Node + 1 E2E | idem |
| F1 (N1/N2) | **em execução** — sem merge | `status.json` do hub (`MILESTONE`) |
| F2 (N3) | **em execução** — sem merge | `status.json` do hub (`MILESTONE`) |
| Crítico visual cego (F1/F2) | **não executado** | aguarda merge das lanes F1/F2 |
| `T3` humano | **pendente** | waiver de 05/12/2026 valeu só para o baseline |
