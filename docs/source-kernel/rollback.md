# Rollback — source-kernel

## Regra
Rollback pós-aprovação = `git revert` do commit da fase INTEIRO + registro aqui. Proibido "consertar regressão com novo commit" sem reabrir o gate.

## Registro
| data | fase | commit | sintoma | teste que pegou | decisão |
|---|---|---|---|---|---|
| 2026-12-07 | Gate 0 + A (parcial) | (workspace, não commitado) | N/A | N/A | baseline em construção |

## Procedimento
1. Identificar commit da fase.
2. `git revert <commit>` (fase inteira).
3. Rodar green-list: `just validate && just audit-check && just wave-check && just test-hud`.
4. Registrar linha acima.
5. Reabrir gate da fase antes de novo fix.
