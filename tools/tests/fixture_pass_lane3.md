# Fixture de passagem 2 (análogo a hub/lane3/prompt.md) — deve passar no guard_lint

Promt gerado pela skill prompt-architect v2 para a lane3 (verificação/testes). Completo: 9 seções em ordem,
PREMISSAS com data+flag, MÓDULOS com entrada/saída/verificador/rollback, sem gate de forma.

PRIORIDADES
- Validar os contratos e métricas das lanes 1 e 2 antes do merge.
- Quando verificação e prazo conflitarem, a verificação vence (não entrega verde falso).

RESTRIÇÕES
- Não tocar em arquivos fora do item.
- Snapshot `git status --porcelain` antes/depois (G12).
- Todo guard nasce com receita de defeito plantado (G09/L3).

ALVO
- Repositório FotonFSX, branch main. Teto: reprodução > 95% dos testes estatísticos.
- Executa em Windows, .NET 8 x86, OpenCode instalado.

MÓDULOS
- M0.3: suíte de verificação de contrato
  entrada: exemplos de contrato JSON Schema
  saída: relatório de validação + edge cases documentados
  verificador: analista independente (reproduz do raw)
  rollback: reverter commit inteiro + registrar motivo em lacunas.md

SUBAGENTES
- A: regra (schema/quality checker independente do autor), limite de 2 iterações.
- B: percepção (analista independente, reproduz do raw, sem ver o raciocínio do autor), limite de 2 iterações.

VERIFICAÇÃO
- Verificador A: schema/quality checker, domínio dados. Verificador B: analista independente, domínio dados (G13).
- Evidência: métricas, CSV, testes estatísticos.

GATES
- M0.3: entrada=exemplos de contrato, saída=relatório + edge cases, verificador=A, rollback=reverter commit inteiro (G07/G08).
- Gate final: reprodução > 95% + edge cases documentados.

LACUNAS
- L01: schemas do hub não disponíveis localmente (gap L-M3). Status: a ratificar (05/12/2026).

AMBIENTE
- Windows, .NET 8 x86, OpenCode; modelos free (cadeia: DeepSeek V4.1 Flash → Big Pickle → Flint 40B).

PREMISSAS
- Orçamento: 1 iteração por item, rollback no fail. Data: 05/12/2026. A ratificar: Não.
- Cadeia de fallback de modelo por lane definida em docs/agent-architecture.md. Data: 05/12/2026. A ratificar: Não.
