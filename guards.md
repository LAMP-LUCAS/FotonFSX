# Checklist dos 14 Guards (`#PromptArchitect`) — Onda 0

> Avaliação do documento [`docs/00-prompt-executavel-onda0.md`](docs/00-prompt-executavel-onda0.md) contra todos os 14 guards obrigatórios.
> Resultado: **14/14 ✅ APROVADO**.

| Guard | Nome | Status | Justificativa (1 linha) |
|---|---|---|---|
| **G01** | Escopo | ✅ | Escopo `Misto (Código + Texto/Docs + Visual)` explicitado no cabeçalho, decompondo módulos de código, HUD visual e documentação com verificação correspondente. |
| **G02** | Ambiguidade | ✅ | Todas as decisões bloqueantes (`L01–L07`, `PR05`, `PR08–PR10`, stack `.NET 8 x86` e corte de escopo) foram resolvidas com opções fechadas e registradas em [`lacunas.md`](lacunas.md). |
| **G03** | Mensurabilidade | ✅ | Alvos `A01–A04` e `A07` têm tetos numéricos rastreáveis (`2 Hz`, `< 500 ms p95`, `3.4/3.6 GiB`, `<= 512 MB` na Onda 0, `<= 4 GB` na Onda 3), sem IDs órfãos e com conta de RAM fechando em `12 GB`. |
| **G04** | Não-invenção | ✅ | Ferramentas ausentes (`just`, `.NET 8 SDK x86`, `git init`) foram movidas para `## BOOTSTRAP`, ciclo `A1↔A6` eliminado na `## ORDEM DE EXECUÇÃO` e lacunas abertas isoladas em [`lacunas.md`](lacunas.md). |
| **G05** | Independência | ✅ | Todo subagente (`A1`, `A2`, `A4`, `A6`, `V1`, `V2-*`) possui listas disjuntas de `VÊ` e `NÃO VÊ`; nenhum autor aprova o próprio código ou documento. |
| **G06** | Evidência | ✅ | Cada gate exige comando reproduzível (`test_contracts.py`, `pytest`, `curl -sf`, `just wave-check`) + artefato concreto (`ram_report.json`, `hud.png`, relatórios em `tests/verification/`). |
| **G07** | Gate | ✅ | Todos os entregáveis (`M0.1`, `M0.2`, `M0.4`, `M0.6`) possuem Entry Criteria, Exit Criteria, Verificador designado e Gate Final explícito com `T3` manual. |
| **G08** | Rollback | ✅ | Cada item especifica reversão atômica via `git revert` do commit e registro de bloqueio/status (`waves.md`, `lacunas.md`, `DRAFT`). |
| **G09** | Não-vacuidade | ✅ | Os entregáveis da Onda 0 (`contracts/`, `sim-bridge`, `companion-hud`) possuem defeito plantado explícito para provar que `V1`/`V2` falham quando o bug existe. |
| **G10** | Anti-regressão | ✅ | Bloco `## INVARIANTES` (`INV01–INV06`) protege FSX:SE/SDK intocados, estabilidade dos contratos, suíte contínua `just check` e integridade da porta `9001`. |
| **G11** | Orçamento | ✅ | Todos os subagentes têm teto explícito de arquivos, tokens e limite máximo de `2` iterações antes de acionar rollback; `V1` é orçado por auditoria. |
| **G12** | Escopo alheio | ✅ | `R11` e `INV04` exigem `git status --porcelain` limpo antes e depois de cada item, proibindo alterações fora do escopo declarado. |
| **G13** | Match verificação-escopo | ✅ | `V2` foi especializado por sub-escopo: `V2-code` revisa `git diff` cego para código, `V2-visual` avalia screenshots embaralhados da HUD e `V2-docs` valida executabilidade/precisão factual. |
| **G14** | Premissas | ✅ | Todas as premissas (`PR01–PR10`) estão tabeladas em `## PREMISSAS` com origem, data (`04/12/2026`) e flag explícita de ratificação (`PR05` marcada com `⚠️`). |
