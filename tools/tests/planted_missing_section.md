# Prompt plantado 1 — SEÇÃO AUSENTE (deve FALHAR guard_lint)

Motivo: falta a seção `LACUNAS` (seção 8 obrigatória).

PRIORIDADES
- Entregar o módulo X sem quebrar o que funciona.

RESTRIÇÕES
- Não tocar em arquivos fora do item.
- Não editar justfile, scripts/**, packages/**, contracts/**, docs/adr/**, README.md.

ALVO
- Repositório local, branch main. Teto: 1 iteração por item, rollback no fail.

MÓDULOS
- M0.1: contrato de telemetria
  entrada: schema v1
  saída: schema aprovado
  verificador: reviewer A
  rollback: reverter commit

SUBAGENTES
- A: regra (não vê o commit do autor)
- B: percepção (cego, não vê regras)

VERIFICAÇÃO
- Dif antes/depois, testes verdes. Verificador B do domínio de código.

GATES
- M0.1: entrada=schema rascunho, saída=schema aprovado, verificador=A, rollback=reverter commit.

AMBIENTE
- Windows, .NET 8 x86, OpenCode instalado.
