# Prompt plantado 2 — GATE DE FORMA "≥2766 linhas" (deve FALHAR guard_lint)

Motivo: G15/L1 — critério mede forma (contagem de linhas) em vez de comportamento
artefato+comando. Não há métrica dura rastreável.

PRIORIDADES
- Entregar o módulo X preservando o verde existente.

RESTRIÇÕES
- Não tocar em arquivos fora do item.
- Snapshot git status --porcelain antes/depois.

ALVO
- Código, branch main. Teto de complexidade não sobe.

MÓDULOS
- M0.1: gerador de relatório
  entrada: dados brutos
  saída: relatório gerado
  verificador: reviewer A
  rollback: reverter commit inteiro

SUBAGENTES
- A: regra (não vê o commit do autor), limite de 2 iterações
- B: percepção (code reviewer cego, só o diff), limite de 2 iterações

VERIFICAÇÃO
- Verificador A: testes independentes do autor. Verificador B: só o diff.

GATES
- M0.1: o módulo deve ter ≥2766 linhas.                          <-- GATE DE FORMA (G15)
- M0.1: testes verdes e cobertura não cai.                       <-- comportamento OK

LACUNAS
- L01: teto de linhas não tem fonte rastreável. Status: a ratificar (05/12/2026).

AMBIENTE
- Windows, .NET 8 x86.
