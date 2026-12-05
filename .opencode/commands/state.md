# Comando `state`

Lê o `STATE.md` do hub (estado externo para resume, L6/G16) e imprime o resumo das lanes.

## Uso

```
@opencode command state --hub <caminho-do-hub>
```

ou diretamente:

```
type hub\STATE.md        # PowerShell
cat hub/STATE.md         # Bash
```

## O que faz

1. Localiza `hub/STATE.md` a partir do caminho do hub definido em `docs/agent-architecture.md`.
2. Imprime o conteúdo (última atualização, estados das lanes, próxima ação ao retomar, artefatos esperados).
3. Serve de ponto de entrada para **resume por estado externo**: ao retomar uma sessão, leia este arquivo e os `status.json` das lanes; nunca recupere estado da memória da conversa.

## Regras

- `STATE.md` é o estado externo único de resume (L6).
- Nunca armazene estado de resume na memória da conversa ou em arquivos fora do hub (G16).
- Este arquivo é apenas leitor/invocador; o protocolo de resume fica na skill global `orchestra`.

## Verificação

- `hub/STATE.md` existe e contém última atualização + estados das lanes.
- Os estados em `STATE.md` são coerentes com os `hub/laneN/status.json` correspondentes.
