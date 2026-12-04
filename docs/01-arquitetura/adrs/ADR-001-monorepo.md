# ADR-001: Monorepo Modular com Fronteiras por Contrato

- **Status:** Aceita
- **Data:** 2026-12-04
- **Contexto:** O projeto Plêiades FSX (FotonFSX) é composto por múltiplos serviços independentes (`sim-bridge`, `companion-hud`, `sim-mock`, `vas-guardian`, `radio-svc`, `copilot-mcp`). Manter 10 repositórios separados desde o dia zero gera *overhead* de versionamento, duplicação de schemas e quebra constante de contratos para uma equipe enxuta.
- **Decisão:** Adotar um **Monorepo Modular** em `L:\LABORATORIO\FotonFSX` com a seguinte separação rígida:
  - `contracts/`: Fonte única da verdade (JSON Schemas Draft 2020-12 + exemplos).
  - `packages/<modulo>/`: Cada módulo vive isolado em seu diretório, com seu próprio runtime/dependências (`.NET 8 x86`, Python 3.12, HTML/JS).
  - **Regra de Ouro (`R05`):** É proibido importar código diretamente entre `packages/`. Toda comunicação ocorre exclusivamente via WebSocket/Event Bus usando os schemas de `contracts/`.
- **Consequências:**
  - *Positivas:* Refatoração atômica, `just` orquestrando tudo em um lugar, zero acoplamento de código, extração trivial para repositório próprio no futuro se algum módulo crescer.
  - *Negativas:* Exige disciplina de `git status --porcelain` (`R11`) e CI por diretório para não misturar alterações de módulos distintos.
