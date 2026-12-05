# Comando `handoff`

Escreve `HANDOFF.md` em `hub/laneN/` para entregar o estado de uma lane à próxima sessão/executor.

## Uso

```
@opencode command handoff --lane <laneN> --hub <caminho-do-hub> --conteudo "<texto do handoff>"
```

## O que faz

1. Cria/atualiza `hub/<laneN>/HANDOFF.md` com o conteúdo informado, timestamp e identificador da lane.
2. O `HANDOFF.md` é lido pelo executador que assume a lane (resume por estado externo, L6).

## Formato de `HANDOFF.md`

```markdown
# Handoff — lane <laneN>

Gerado em: 2026-12-05T06:30:00Z
Lane: <laneN>
Estado: DONE | FAIL | MILESTONE
Último commit: <hash>
Artefatos: <lista de arquivos>
Próxima ação: <o que fazer ao retomar>
Notas: <evidência / commit / log>
```

## Regras

- Todo handoff cita evidência (commit/log/saída de comando) — nunca afirma "está pronto" sem evidência (L4/G17).
- `HANDOFF.md` vive dentro do hub da lane, nunca no repositório principal (G18).
- Este arquivo é apenas escritor/invocador; o protocolo de handoff fica na skill global `orchestra`.

## Verificação

- `hub/<laneN>/HANDOFF.md` existe e tem `Gerado em` + `Estado` + `Último commit`.
- Estado do handoff coerente com `hub/<laneN>/status.json`.
