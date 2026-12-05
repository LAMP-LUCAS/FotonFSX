# Fixture de passagem 1 (análogo a hub/lane2/prompt.md) — deve passar no guard_lint

Promt gerado pela skill prompt-architect v2 para a lane2 (HUD/visual). Completo: 9 seções em ordem,
PREMISSAS com data+flag, MÓDULOS com entrada/saída/verificador/rollback, sem gate de forma.

PRIORIDADES
- Entregar a HUD de telemetria preservando o verde existente (testes de contrato contínuos).
- Quando HUD e contrato conflitarem, o contrato vence (fonte única).

RESTRIÇÕES
- Não tocar em FSX:SE/SDK nem em arquivos fora do item.
- Snapshot `git status --porcelain` antes/depois de cada item (G12).
- Não editar justfile, scripts/**, packages/**, contracts/**, docs/adr/**, README.md.

ALVO
- Repositório FotonFSX, branch main. Teto: RAM por onda <= 4 GB (Onda 3) — fonte: PRD A07.
- Executa em Windows, .NET 8 x86, OpenCode instalado.

MÓDULOS
- M0.2: componente HUD (Leaflet + OSM)
  entrada: schema vas.metrics.v1 (JSON)
  saída: componente HUD renderizado + screenshot
  verificador: reviewer A (rule compliance, sem código)
  rollback: reverter commit inteiro + registrar motivo em lacunas.md

SUBAGENTES
- A: regra (test checker independente do autor), limite de 2 iterações, não vê o commit do autor.
- B: percepção (crítico visual cego, antes/depois embaralhado, sem código), limite de 2 iterações.

VERIFICAÇÃO
- Verificador A: testes + coverage, domínio código. Verificador B: crítico visual cego, domínio visual (G13).
- Evidência: diff antes/depois + screenshot da HUD.

GATES
- M0.2: entrada=schema aprovado, saída=HUD + screenshot, verificador=A, rollback=reverter commit inteiro (G07/G08).
- Gate final: testes verdes + cobertura não cai + complexidade não sobe.

LACUNAS
- L01: caminho exato da DLL nativa no host não confirmado. Status: a ratificar (05/12/2026).
- L02: cadência exata de 2 Hz no P/Invoke ainda em validação. Status: a ratificar (05/12/2026).

AMBIENTE
- Windows, .NET 8 x86, OpenCode; modelos free (cadeia: DeepSeek V4.1 Flash → Big Pickle → Flint 40B).

PREMISSAS
- Host alvo tem 12 GB de RAM. Origem: PRD PR04. Data: 05/12/2026. A ratificar: Não.
- LLM cloud-first nemotron-3.5-super-vl:free no OpenRouter. Data: 05/12/2026. A ratificar: ⚠️ Confirmar ID exato no painel antes da Onda 3.
