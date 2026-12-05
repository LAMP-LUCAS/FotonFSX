# Comando `lane`

Invoca a skill global **orchestra** com o contexto deste repositório, executando uma lane numa sessão headless com worktree próprio.

## Uso

```
@opencode skill orchestra -p "<prompt-da-lane>" --contexto "lane=<laneN>; hub=<caminho-do-hub>; worktree=../proj-<laneN>; gate=<comando-de-gate>; modelos=<cadeia>"
```

## O que faz

1. Lê o contexto da lane: nome da lane, caminho do hub, worktree, comando de gate e cadeia de modelos de fallback, definidos em `docs/agent-architecture.md`.
2. Faz bootstrap do hub: grava `hub/<lane>/status.json` com `{lane, state: MILESTONE, milestone, ts, note, pid}`.
3. Cria o worktree da lane: `git worktree add ../proj-<laneN> -b <laneN> main`.
4. Dispara o processo headless (PowerShell ou Bash, veja `docs/agent-architecture.md`) executando o prompt da lane dentro do worktree.
5. Ao terminar, grava `state: DONE` (sucesso) ou `state: FAIL` (falha) em `hub/<lane>/status.json`.
6. O watcher bloqueante aguarda todas as lanes reportar `DONE` (timeout + pid + kill) antes de liberar o merge.

## Regras

- Este arquivo é ponteiro/invocador; o runtime fica na skill global `orchestra` (`<dir-opencode-skills>/orchestra/SKILL.md`).
- Escrita só via worktree + processo headless; nenhum subagente escreve no repositório principal (L5/G18).
- Cada lane tem posse disjunta de arquivos; diff-intersection vazio antes do merge (L7/G18).
- Resume por estado externo: leia `STATE.md` do hub, nunca a memória da conversa (L6/G16).

## Verificação

- `cat hub/<lane>/status.json` → `state` deve ser `DONE` com `pid` correspondente a processo encerrado.
- Watcher não-vazio: planta status fake `DONE` e `RUNNING` expirado; o watcher deve acusar (G09/G16).
