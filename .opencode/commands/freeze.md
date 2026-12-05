# Comando `freeze`

Bloqueia merges e cria uma tag de congelamento (code freeze) para um ponto seguro do repositório.

## Uso

```
@opencode command freeze --motivo "<motivo>" --tag <nome-da-tag>
```

ou diretamente:

```
git status --porcelain        # deve estar limpo (G12)
git tag <nome-da-tag>
git push origin <nome-da-tag>
```

## O que faz

1. Exige `git status --porcelain` limpo antes de prosseguir (G12 / escopo alheio).
2. Cria uma tag no commit atual (ponto seguro para rollback, G08).
3. Registra o freeze em `docs/lacunas.md` ou `lacunas.md` com motivo, data e tag.
4. Bloqueia merges até o freeze ser levantado (apenas merge de rollback permitido).

## Regras

- O freeze é um ponto de rollback atômico: reverter o commit inteiro do freeze restaura o estado anterior (G08).
- Motivo e data obrigatórios (evidência, L4/G17).
- Não editar `justfile`, `scripts/**`, `packages/**`, `contracts/**`, `docs/adr/**` nem `README.md` durante o freeze (restrições do repositório).

## Verificação

- Tag criada apontando para o commit atual.
- `git status --porcelain` limpo antes e depois do freeze.
- Motivo registrado com data em `lacunas.md`.
