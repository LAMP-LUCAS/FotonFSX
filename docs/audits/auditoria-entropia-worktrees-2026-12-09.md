# Auditoria de Entropia — Worktrees do FotonFSX (2026-12-09)

## Objetivo

Mapear todos os worktrees git em `L:\LABORATORIO\` relacionados ao FotonFSX, identificar commits não mesclados no `main`, mudanças não commitadas e worktrees órfãos, e definir um plano de correção para eliminar entropia desnecessária.

## Metodologia

Cada worktree foi inspecionado com:
- `git branch --show-current` — branch atual
- `git log --oneline -1` — último commit
- `git log --oneline main..HEAD` — commits não mesclados no main
- `git status --porcelain` — mudanças não commitadas

---

## 1. Worktrees da wave atual (Entropia UI/UX) — JÁ MERGED

| Worktree | Branch | Último commit | Commits não mesclados | Mudanças não commitadas | Ação |
|----------|--------|---------------|----------------------|------------------------|------|
| `foton-entropia-laneA` | feat/entropia-laneA | `790752f` homepage/docs_url em openmeteo-pressure e openmeteo-aq | Nenhum | Nenhum | **REMOVER** (já mergeado) |
| `foton-entropia-laneB` | feat/entropia-laneB | `ca2db13` ilha superior, drawer base, modal de mapas | Nenhum | Nenhum | **REMOVER** (já mergeado) |
| `foton-entropia-laneC` | feat/entropia-laneC | `0745e11` sidebar/drawer + verificação cega | Nenhum | 26 itens | **REMOVER** (já mergeado, limpar mudanças) |

## 2. Worktrees da wave Overlays (anterior) — JÁ MERGED

| Worktree | Branch | Último commit | Commits não mesclados | Mudanças não commitadas | Ação |
|----------|--------|---------------|----------------------|------------------------|------|
| `foton-overlays-laneA` | feat/overlays-laneA | `a3b8722` M1 contratos de sobreposição | Nenhum | Nenhum | **REMOVER** |
| `foton-overlays-laneB` | feat/overlays-laneB | `4b55f0b` overlays desenhadas no mapa | Nenhum | Nenhum | **REMOVER** |
| `foton-overlays-laneC` | feat/overlays-laneC | `82ff723` verificação cega overlays | Nenhum | Nenhum | **REMOVER** |
| `foton-overlays-integration` | feat/overlays-integration | `aaa8133` fix(laneI): setOverlayData real | Nenhum | Nenhum | **REMOVER** |
| `foton-overlays-verify` | feat/overlays-verify | `d52c954` merge LANE I overlays | Nenhum | 27 itens | **REMOVER** |

## 3. Worktrees da Onda 0 (Companion HUD) — PARCIALMENTE MERGED

| Worktree | Branch | Último commit | Commits não mesclados | Mudanças não commitadas | Ação |
|----------|--------|---------------|----------------------|------------------------|------|
| `foton-companion-o0` | feat/companion-hud-o0 | `a8e87fb` docs(hud): registra iteração final | Nenhum | Nenhum | **REMOVER** |
| `foton-companion-o1` | feat/companion-hud-o1 | `b877cdd` fix(hud): corrige achados KISS | Nenhum | Nenhum | **REMOVER** |
| `foton-companion-o2` | feat/companion-hud-o2 | `281179f` docs(hud): HANDOFF final lane o2 | **2 commits não mesclados** (281179f, 29c2461) | Nenhum | **AVALIAR** — pode conter trabalho relevante não mesclado |
| `foton-companion-o3` | feat/companion-hud-o3 | `5b21998` fix(hud): replay panel initial state | **3 commits não mesclados** (5b21998, 04b7be5, b20082c) | 3 itens | **AVALIAR** — pode conter trabalho relevante não mesclado |
| `foton-companion-o4` | feat/companion-hud-o4 | `160ef68` feat(hud): o4 admin panel | **1 commit não mesclado** (160ef68) | Nenhum | **AVALIAR** — pode conter trabalho relevante não mesclado |

## 4. Worktrees do HUD (Fases F1-F3)

| Worktree | Branch | Último commit | Commits não mesclados | Mudanças não commitadas | Ação |
|----------|--------|---------------|----------------------|------------------------|------|
| `foton-hud-f1` | feat/hud-f1-n1n2 | `23ad138` polir N1/N2 | Nenhum | 2 itens | **AVALIAR** |
| `foton-hud-f1b` | fix/hud-f1b-narrow | `901b7bd` mantém corpos dos cartões | Nenhum | 2 itens | **AVALIAR** |
| `foton-hud-f2` | feat/hud-f2-n3 | `713a941` adiciona painel de detalhes unificado N3 | Nenhum | Nenhum | **REMOVER** |
| `foton-hud-f3` | docs/hud-f3-fecho | `740ffc4` docs(hud): reconcilia estado F0-F3 | Nenhum | 1 item | **REMOVER** |

## 5. Worktrees da Fatia 1 e Lanes antigas — JÁ MERGED

| Worktree | Branch | Último commit | Commits não mesclados | Mudanças não commitadas | Ação |
|----------|--------|---------------|----------------------|------------------------|------|
| `foton-fatia1-laneA` | feat/fatia1-contracts-services | `dde6a4e` contratos externos + services | Nenhum | Nenhum | **REMOVER** |
| `foton-fatia1-laneB` | feat/fatia1-kneeboard | `1013b78` registry de paineis + basemap | Nenhum | Nenhum | **REMOVER** |
| `foton-lane2` | fix/contract-hygiene | `2c6fe4e` remover HANDOFF.md | Nenhum | Nenhum | **REMOVER** |
| `foton-lane3` | fix/replay-real | `4e56968` remover HANDOFF.md | Nenhum | Nenhum | **REMOVER** |
| `foton-lane5` | fix/wave0-gate | `c93dd74` fix(sim-bridge): reconecta ao FSX | Nenhum | Nenhum | **REMOVER** |
| `foton-lane6` | feat/hud-truth | `a1dd41d` docs(adr-006): controlar negativo | Nenhum | Nenhum | **REMOVER** |

## 6. Não-worktrees (pastas comuns, não são worktrees git)

| Pasta | Observação |
|-------|------------|
| `foton-orchestra` | Não é worktree git — pasta de hub/orquestra externa |
| `foton-orchestra-sandbox` | Não é worktree git — sandbox de orquestra |

---

## Resumo da Entropia

| Categoria | Quantidade |
|-----------|------------|
| Worktrees totais mapeados | 25 |
| Worktrees já mergeados (pode remover) | 17 |
| Worktrees com commits NÃO mesclados (precisa avaliar) | 4 (o2, o3, o4) |
| Worktrees com mudanças não commitadas (precisa avaliar) | 7 (entropia-laneC, overlays-verify, hud-f1, hud-f1b, hud-f3, o3) |
| Pastas que não são worktree | 2 (foton-orchestra, foton-orchestra-sandbox) |

---

## Plano de Correção

### Fase 1 — Remover worktrees já mergeados e sem mudanças (17 worktrees)

```bash
# Lista de worktrees para remover (já mergeados, sem mudanças pendentes):
git worktree remove L:\LABORATORIO\foton-entropia-laneA
git worktree remove L:\LABORATORIO\foton-entropia-laneB
git worktree remove L:\LABORATORIO\foton-entropia-laneC
git worktree remove L:\LABORATORIO\foton-overlays-laneA
git worktree remove L:\LABORATORIO\foton-overlays-laneB
git worktree remove L:\LABORATORIO\foton-overlays-laneC
git worktree remove L:\LABORATORIO\foton-overlays-integration
git worktree remove L:\LABORATORIO\foton-overlays-verify
git worktree remove L:\LABORATORIO\foton-companion-o0
git worktree remove L:\LABORATORIO\foton-companion-o1
git worktree remove L:\LABORATORIO\foton-hud-f2
git worktree remove L:\LABORATORIO\foton-hud-f3
git worktree remove L:\LABORATORIO\foton-fatia1-laneA
git worktree remove L:\LABORATORIO\foton-fatia1-laneB
git worktree remove L:\LABORATORIO\foton-lane2
git worktree remove L:\LABORATORIO\foton-lane3
git worktree remove L:\LABORATORIO\foton-lane5
git worktree remove L:\LABORATORIO\foton-lane6
```

### Fase 2 — Avaliar worktrees com commits não mesclados (4 worktrees)

Antes de remover, verificar se os commits não mesclados contêm trabalho relevante:

1. **foton-companion-o2** (`281179f`, `29c2461`) — HUD F0-F2
2. **foton-companion-o3** (`5b21998`, `04b7be5`, `b20082c`) — HUD F0-F3
3. **foton-companion-o4** (`160ef68`) — HUD O4 admin panel

Ação: revisar cada commit para decidir se deve ser cherry-pickado para o main ou descartado.

### Fase 3 — Avaliar worktrees com mudanças não commitadas (7 worktrees)

1. **foton-entropia-laneC** — 26 itens (screenshots de views, captura de teste E2E)
2. **foton-overlays-verify** — 27 itens (blind-manifest, capturas de overlays)
3. **foton-hud-f1** — 2 itens
4. **foton-hud-f1b** — 2 itens
5. **foton-hud-f3** — 1 item
6. **foton-companion-o3** — 3 itens (também tem commits não mesclados)

Ação: revisar cada conjunto de mudanças para decidir se deve ser commitado ou descartado.

---

## Regras de Posse (para manter consistência futura)

- **Um worktree por lane**, nunca dois worktrees compartilham a mesma branch de destino.
- **Diff-intersection vazio** antes de qualquer merge entre lanes.
- **Resumo por estado externo**: `STATE.md` no hub, nunca memória da conversa.
- **Escrita paralela só via worktree separado + processo headless** — nenhum subagente escreve no repositório principal.

---

## Evidência

Todos os dados acima foram obtidos com comandos `git` reais executados em `L:\LABORATORIO\FotonFSX`:
- `git worktree list`
- `git -C <worktree> branch --show-current`
- `git -C <worktree> log --oneline -1`
- `git -C <worktree> log --oneline main..HEAD`
- `git -C <worktree> status --porcelain`

---

## Próximos Passos

1. Executar Fase 1 (remover 17 worktrees já mergeados)
2. Executar Fase 2 (avaliar 4 worktrees com commits não mesclados)
3. Executar Fase 3 (avaliar 7 worktrees com mudanças não commitadas)
4. Após limpeza, executar `git worktree list` para confirmar que restam apenas os worktrees ativos da wave atual
