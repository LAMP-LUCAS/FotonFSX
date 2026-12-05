# Comando `wave`

Invoca a skill global **prompt-architect v2** com o contexto deste repositório, gerando o brief executável de uma wave.

## Uso

```
@opencode skill prompt-architect -p "<demanda bruta da wave>" --contexto "repo=$(pwd); hub=<caminho-do-hub>; scope=<visual|audio|texto|codigo|dados|misto>"
```

## O que faz

1. Lê o contexto do repo: caminho do hub, comandos de gate, cadeia de modelos e paths do OpenCode definidos em `docs/agent-architecture.md`.
2. Passa esse contexto para a skill global `prompt-architect` (SSOT em `<dir-opencode-skills>/prompt-architect/SKILL.md`).
3. A skill gera o prompt com 9 blocos (+ ORQUESTRAÇÃO quando >1 executor), os 18 guards, `lacunas.md` e `guards.md`.
4. Retorna o prompt pronto para ser executado pelas lanes via `@opencode skill orchestra`.

## Regras

- Nunca duplique o conteúdo da skill global aqui; este arquivo é apenas ponteiro/invocador (D1 é o SSOT).
- O contexto específico do projeto (hub path, comandos de gate, cadeia de modelos) vem da camada de repo (`docs/agent-architecture.md`), nunca da skill global.
- Se a wave envolver mais de um executor, a skill deve incluir o bloco `ORQUESTRAÇÃO` (obrigatório quando >1 executor).

## Verificação

- `guard_lint` verde no prompt gerado: `python tools/guard_lint.py <prompt-gerado.md>`
- `git status --porcelain` limpo antes/depois da geração (G12).
