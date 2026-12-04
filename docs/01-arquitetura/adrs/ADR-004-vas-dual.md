# ADR-004: Estratégia Dual de Gestão de VAS (Pré-voo + Runtime)

- **Status:** Aceita
- **Data:** 2026-12-04
- **Contexto:** O FSX:SE (32-bit) possui teto rígido de **4 GiB (`4_294_967_296` bytes) de VAS** (Virtual Address Space) e não possui *garbage collector* moderno. Além disso, o FSX **não recarrega `Scenery.cfg` dinamicamente** em voo sem pausar e recarregar toda a biblioteca de cenários.
- **Decisão:** Dividir a proteção contra OOM (Out of Memory) em duas camadas complementares:
  1. **Camada 1 — Pré-voo (Onda 1, `vas-guardian`):** Antes de abrir o FSX, analisa o plano de voo (`.pln`) e ativa no `Scenery.cfg` apenas os cenários do corredor origem→destino, economizando centenas de MB desde o início.
  2. **Camada 2 — Em Voo (Onda 0 monitor + Onda 1 ação):** O `sim-bridge` mede `VirtualMemorySize64` do processo `fsx` a `1 Hz` via Win32 (sem usar SimConnect nem gastar VAS) e publica `vas.metrics.v1`.
     - `>= 3.4 GiB` (`3_650_722_202` bytes): Alerta visual na `companion-hud` (Onda 0).
     - `>= 3.6 GiB` (`3_865_470_566` bytes): Ação automática de alívio via `vas-guardian` (Onda 1+: poda de tráfego AI distante via SimConnect e *kill switch* de streaming de tiles).
- **Consequências:**
  - *Positivas:* Combate o OOM onde ele realmente acontece sem causar telas de *loading* no meio do voo.
  - *Negativas:* Exige disciplina pré-voo para carregar planos `.pln` quando a Camada 1 estiver ativa.
