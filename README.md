# Plêiades FSX (FotonFSX)

## Setup rápido

```powershell
# Execute a partir da raiz do repositório
.\scripts\bootstrap.ps1
just validate
```

Pré-requisitos: `just`, `git`, `git lfs`, `.NET 8 SDK x86` e Python.

Confirme o ambiente antes de implementar:

```powershell
just check-env
```

> *"Motor de 2006, cérebro de 2026, custo de comunidade."*

Ecossistema modular, open source e gratuito por padrão para modernizar o **Flight Simulator X: Steam Edition (FSX:SE)** mantendo o processo de 32-bit livre de sobrecarga: **o FSX só renderiza; todo o resto roda fora via contratos JSON Schema e WebSocket.**

---

## Arquitetura Rápida (Onda 0)

```text
FSX:SE (32-bit) ──[SimConnect]──► sim-bridge (.NET 8 x86) ──[WS :9001]──► companion-hud (:8080)
                                      │                                       │
                                      ├─ sim.state.v1 (2 Hz)                  ├─ Mapa Leaflet + OSM
                                      ├─ vas.metrics.v1 (1 Hz)                ├─ Telemetria + Latência
                                      └─ Blackbox (.jsonl)                    └─ Alertas VAS (3.4/3.6 GiB)
```

---

## Estrutura do Repositório

- [`contracts/`](contracts/) — Fonte única da verdade (JSON Schemas Draft 2020-12 + exemplos).
- [`docs/00-prompt-executavel-onda0.md`](docs/00-prompt-executavel-onda0.md) — Prompt executável da Onda 0 (`#PromptArchitect`, 14/14 guards).
- [`docs/01-arquitetura/adrs/`](docs/01-arquitetura/adrs/) — Decisões arquiteturais (`ADR-001` a `ADR-005`).
- [`docs/02-modulos/`](docs/02-modulos/) — Especificações de `sim-bridge`, `companion-hud` e `radio-svc`.
- [`docs/03-guias-didaticos/setup-fsx-se-12gb.md`](docs/03-guias-didaticos/setup-fsx-se-12gb.md) — Guia de Bootstrap e otimização em 12 GB.
- [`docs/04-desenvolvimento/`](docs/04-desenvolvimento/) — Estratégia `tdd-tiers.md` e roadmap `waves.md`.
- [`lacunas.md`](lacunas.md) e [`guards.md`](guards.md) — Rastreamento de lacunas e checklist de qualidade.

---

## Como Começar (Bootstrap)

Siga [`docs/03-guias-didaticos/setup-fsx-se-12gb.md`](docs/03-guias-didaticos/setup-fsx-se-12gb.md) para instalar `just` e `.NET 8 SDK x86`, inicializar o Git/LFS e rodar os checks da Onda 0.
