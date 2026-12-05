# Comando `gate`

Wrapper para gates parametrizados. Executa o comando de gate definido na camada de repo (`docs/agent-architecture.md`) contra um alvo (arquivo, prompt, artefato).

## Uso

```
@opencode command gate --alvo <caminho> --gate <nome-do-gate>
```

ou diretamente via shell:

```
python tools/guard_lint.py <alvo>          # guard de prompt
<comando-de-gate-definido-no-repo> <alvo>  # gate de domínio
```

## O que faz

1. Resolve o comando do gate a partir de `docs/agent-architecture.md` (tabela de comandos de gate por lane/domínio).
2. Executa o gate contra o alvo informado.
3. Retorna `passou`/`falhou` com justificativa em 1 linha e, quando aplicável, o artefato de evidência.

## Regras

- Todo gate especifica **artefato + comando reproduzível** (L1/G06). Nenhum critério é "parece bom" ou "está ok".
- O comando de gate é parametrizado pela camada de repo, não hardcoded aqui (portabilidade).
- Se o gate falhar, não prossiga com o merge; aplique o rollback definido no item (G08).

## Verificação

- `guard_lint` verde no alvo quando for um prompt: `python tools/guard_lint.py <alvo.md>`
- Gate reproduzível: executar o mesmo comando duas vezes produz o mesmo resultado.
