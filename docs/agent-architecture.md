# Agent Architecture — PromptArchitect v2 + Orchestra

SSOT (single source of truth) da infraestrutura de agentes deste repositório.
Este documento é o **ponteiro de repo**: a fonte executável das skills está no diretório global de skills do OpenCode (`<dir-opencode-skills>/prompt-architect/SKILL.md` e `<dir-opencode-skills>/orchestra/SKILL.md`). Este repo apenas aponta, configura por projeto e valida.

> Consistência cruzada: o schema de `status.json` aqui deve bater com o schema usado hoje em `../foton-orchestra` (quando o hub estiver acessível — ver lacuna L-M3).

---

## 1. Paths resolvidos do OpenCode

Resolvido no build instalado (lacuna **L-M1**). As skills foram de fato descobertas pelo OpenCode após
serem colocadas no diretório global canônico `~/.config/opencode/skills` — confirmado pelas docs oficiais.

### Locais de descoberta de skills (docs: opencode.ai/docs/skills)

| Escopo | Diretório |
|---|---|
| **Global** (canônico) | `~/.config/opencode/skills` |
| Global compatibilidade | `~/.claude/skills`, `~/.agents/skills` |
| Projeto | `.opencode/skills` (relativo ao cwd), `.claude/skills`, `.agents/skills` |

> No Windows, `~` = `%USERPROFILE%` = `C:\Users\Lucas`. O ID da skill é derivado do **nome da pasta**
> (`prompt-architect/SKILL.md` → ID `prompt-architect`; `orchestra/SKILL.md` → ID `orchestra`).
> A skill só é anunciada ao modelo se tiver `description` no frontmatter.

### Paths resolvidos neste ambiente

| Item | Caminho resolvido | Observação |
|---|---|---|
| Diretório global de skills | `C:\Users\Lucas\.config\opencode\skills` | **Verificado**: OpenCode descobre as skills daqui (confirmado nesta sessão após mover de `.opencode\skills`, que **não** é varrido) |
| Skill prompt-architect v2 | `C:\Users\Lucas\.config\opencode\skills\prompt-architect\SKILL.md` | SSOT de geração de prompts (ID `prompt-architect`) |
| Skill orchestra | `C:\Users\Lucas\.config\opencode\skills\orchestra\SKILL.md` | SSOT de runtime multi-executor (ID `orchestra`) |
| CLI OpenCode | `C:\nvm4w\nodejs\opencode.ps1` (wrapper) → `node_modules/@opencode/cli/bin/opencode.exe` | Subcomandos: `run`, `session`, `service` |
| Camada de repo (este repo) | `.opencode/commands/`, `tools/`, `docs/agent-architecture.md` | Configuração por projeto |
| Hub (somente leitura para copiar fixtures) | `L:\LABORATORIO\foton-orchestra` | **Não existe neste ambiente** (gap L-M3) |

> Correção registrada: `C:\Users\Lucas\.opencode\skills` **não** é um local de descoberta. Skills criadas
> ali são invisíveis para o OpenCode. Sempre usar `~/.config/opencode/skills` (global) ou `.opencode/skills`
> dentro do projeto.

---

## 2. Schema `status.json` (por lane)

Cada lane grava `hub/<lane>/status.json` ao iniciar e ao terminar. O orquestrador agrega em `hub/status.json`.

```json
{
  "lane": "lane1",
  "state": "MILESTONE",
  "milestone": "M0.2 - contrato de telemetria",
  "ts": "2026-12-05T06:30:00Z",
  "note": "aguardando gate de entrada",
  "pid": 1234
}
```

Campos:
- `lane`: identificador da lane (ex.: `lane1`, `lane2`, `lane3`).
- `state` ∈ {`MILESTONE`, `DONE`, `FAIL`}. `MILESTONE` = em progresso; `DONE` = concluído com sucesso; `FAIL` = falhou (desencadeia rollback da lane).
- `milestone`: nome do marco atingido.
- `ts`: timestamp ISO 8601 da última atualização (evidência temporal, L4).
- `note`: observação livre com evidência (commit/log/saída de comando).
- `pid`: PID do processo headless da lane (usado pelo watcher para kill em timeout e teste de não-vacuidade).

---

## 3. Formatos de artefatos do hub

### `STATE.md` — estado externo para resume (L6/G16)

Local: `hub/STATE.md`. Lido ao retomar sessão; nunca estado na memória da conversa.

```markdown
# Estado da sessão — hub

Última atualização: 2026-12-05T06:30:00Z
Lanes: lane1=DONE, lane2=MILESTONE, lane3=FAIL
Próxima ação ao retomar: reexecutar lane3 após rollback
Artefatos esperados: hub/lane*/status.json, worktrees proj-laneN
```

### `HANDOFF.md` — entrega de lane

Local: `hub/<lane>/HANDOFF.md`. Escrito pelo comando `handoff`.

```markdown
# Handoff — lane <laneN>

Gerado em: 2026-12-05T06:30:00Z
Lane: <laneN>
Estado: DONE | FAIL | MILESTONE
Último commit: <hash>
Artefatos: <lista de arquivos>
Próxima ação: <o que fazer ao retomar>
Notas: <evidência / commit / log>
```

### `ALERTS.md` — alertas do hub

Local: `hub/ALERTS.md`. Criado quando alguma lane entra em `FAIL` ou watcher expira timeout.

```markdown
# Alertas — hub

Gerado em: 2026-12-05T06:35:00Z
lane3: FAIL — timeout excedido (pid 1234 morto), rollback acionado
lane1: DONE — merge liberado
Ação requerida: revisar logs em hub/lane3/lane.log
```

---

## 4. Template de matriz de posse

Preencher antes de qualquer sessão multi-executor. Posse deve ser disjunta; diff-intersection entre lanes deve estar vazio antes do merge (L7/G18).

| Lane | Arquivos de posse (exclusivos) | Estado | Modelo principal | Fallback 1 | Fallback 2 | Watcher timeout |
|---|---|---|---|---|---|---|
| lane1 | `contracts/telemetria.schema.json`, `packages/sim-bridge/` | MILESTONE | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | 60 min |
| lane2 | `packages/companion-hud/`, `docs/00-prompt-executavel-onda0.md` | MILESTONE | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | 60 min |
| lane3 | `tests/verification/`, `scripts/check-wave.js` | MILESTONE | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | 60 min |

Regra de ouro: nenhuma lista de "Arquivos de posse" se sobrepõe entre duas lanes.

### Matriz ativa — FATIA 1 (05/12/2026)

| Lane | Arquivos de posse (exclusivos) | Estado | Modelo principal | Fallback 1 | Fallback 2 | Watcher timeout |
|---|---|---|---|---|---|---|
| A | `contracts/weather.state.v1.json`, `contracts/traffic.state.v1.json`, `contracts/ortho.basemap.json`, `contracts/examples/*` (novos), `packages/weather-svc/`, `packages/traffic-svc/`, `packages/sdr-stub/`, `packages/ws-relay/` | MILESTONE (preparada) | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | 60 min |
| B | `packages/companion-hud/js/kneeboard/`, `packages/companion-hud/css/kneeboard.css`, `packages/companion-hud/index.html` (somente bootstrap do registry) | MILESTONE (preparada) | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | 60 min |

Worktrees: `L:\LABORATORIO\foton-fatia1-laneA` (`feat/fatia1-contracts-services`) e `L:\LABORATORIO\foton-fatia1-laneB` (`feat/fatia1-kneeboard`), ambos criados de `main@b4b8df0`. Prompts: `hub/fatia1-laneA/prompt.md` e `hub/fatia1-laneB/prompt.md` (guard_lint VERDE).

---

## 5. Protocolo de merge

1. Todas as lanes reportam `state: DONE` em `hub/<lane>/status.json` (watcher bloqueante com timeout + pid + kill).
2. Verificar diff-intersection vazio entre as lanes:
   ```
   git diff main...lane1 --name-only
   git diff main...lane2 --name-only
   # intersecção das duas listas deve estar vazia
   ```
3. Verificar posse disjunta na matriz de posse (seção 4).
4. Executar gates parametrizados (`.opencode/commands/gate.md`) contra cada artefato.
5. Apenas então fazer o merge das branches das lanes em `main`.
6. Se alguma lane for `FAIL`: rollback da lane (reverter worktree), não houve merge das outras, registrar motivo.

---

## 6. Tabela de cadeia de modelos (fallback de quota, L8)

Cada lane declara cadeia ordenada. Quando a quota do modelo principal esgota, avança para o próximo e registra a troca em `status.json.note` com timestamp (evidência, L4).

| Lane | Modelo principal | Fallback 1 | Fallback 2 | Condição de troca |
|---|---|---|---|---|
| lane1 | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | quota esgotada / erro 429 |
| lane2 | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | quota esgotada / erro 429 |
| lane3 | DeepSeek V4.1 Flash | Big Pickle | Flint 40B | quota esgotada / erro 429 |

Cadeia padrão desta sessão (exemplo, do plano): `DeepSeek V4.1 Flash → Big Pickle → Flint 40B`.

---

## 7. Ligaduras com o resto do repo

- `.opencode/commands/wave.md` — invoca skill `prompt-architect` (geração).
- `.opencode/commands/lane.md` — invoca skill `orchestra` (execução).
- `.opencode/commands/gate.md` — gates parametrizados.
- `.opencode/commands/state.md` — lê `STATE.md`.
- `.opencode/commands/handoff.md` — escreve `HANDOFF.md`.
- `.opencode/commands/freeze.md` — bloqueia merges, cria tag.
- `tools/guard_lint.py` — valida prompt gerado (9 seções, PREMISSAS com data+flag, MÓDULOS com entrada/saída/verificador/rollback, regex anti-"parece bom|está ok", matriz de posse se ORQUESTRAÇÃO).
- `tools/tests/` — 3 prompts plantados (devem falhar) + 2 fixtures de passagem.
- `PromptArchitect.md` (raiz) — ponteiro de 1 linha para a skill global (D4).

### Restrições do repositório (não tocar)

Não editar: `justfile`, `scripts/**`, `packages/**`, `contracts/**`, `docs/adr/**`, `README.md`.
Não deletar: `PromptArchitect.md` (vira ponteiro).

---

## 8. Lacunas conhecidas desta entrega

| ID | Lacuna | Status |
|---|---|---|
| L-M1 | Diretórios de skill/command no build opencode instalado | Registrado acima (paths resolvidos); fallback documentado |
| L-M2 | guard_lint sem target no justfile | Invocar via `python tools/guard_lint.py`; target entra numa wave futura |
| L-M3 | Fixtures reais = prompts do hub (fora do repo) | Hub `L:\LABORATORIO\foton-orchestra` existe agora; prompts de lane VERDE no guard_lint |
| L-M5 | env/ untracked no repo | Pendente — Lane2 resolve via .gitignore |
| L-M6 | Resolução de ambiente não persistida | FECHADO — ver seção 9 |
| L-M7 | opencode run aninhado pode ser bloqueado | E2 verde — headless disponível; serial como fallback se necessário |
| L-M8 | Quota free em janela de 5 h | Cadeia de modelos + espera documentada em STATE.md |

## 9. Resolução de ambiente (M-ENV) — persistido

Última atualização: 2026-12-05T10:00:00Z
Todos os 3 probes E1/E2/E3 resolvidos com prova (saídas literais abaixo).

### E1 — dotnet (.NET 8 SDK x86)
- `Get-Command dotnet` → `dotnet.exe 10.0.1526` em `C:\Program Files\dotnet\dotnet.exe` (exit 0)
- `dotnet --list-sdks` → saída vazia (exit 0): o `dotnet` plano aponta para x64 em `C:\Program Files\dotnet`, sem SDK listado
- `C:\Program Files (x86)\dotnet\dotnet.exe --list-sdks` → `8.0.428 [C:\Program Files (x86)\dotnet\sdk]` (exit 0)
- `<DOTNET>` = `"C:\Program Files (x86)\dotnet\dotnet.exe"` (CANONICAL — único que expõe o SDK 8.0.428; usar este caminho em todos os gates após M-P)
- Build .NET disponível para `packages/sim-bridge`.

### E2 — headless opencode run
- `opencode run --help` → OK, subcomandos `run`, `--session`, `--worktree`, `--model` disponíveis (exit 0)
- Processo headless viável para spawn das lanes.

### E3 — push origin main
- `git push --dry-run origin main` → `effdf2f..7a4a9c9 main -> main` (exit 0)
- Credenciais de push configuradas no credential manager da máquina.

Status: AMBIENTE RESOLVIDO. Nenhuma parada necessária.

---

## 10. FATIA 1 — Fundação do Kneeboard (preparação)

Sessão de preparação em 05/12/2026: prompts de lane, worktrees, matriz de posse e estado do hub escritos; nenhum contrato/service/painel implementado ainda.

### 10.1 Baseline e transição

- Operador ratificou waiver explícito do T3 para fins de baseline; `fix/wave0-gate@c93dd74` mergeado em `main` com `--no-ff` → `b4b8df0`.
- `feat/hud-truth` não tinha commits novos (ancestral de `main`); worktree `foton-lane6` preservado.
- `origin/main` permanece em `a1dd41d`: sem push e sem tag nesta preparação. T3 humano continua pendente em `docs/04-desenvolvimento/waves.md`.

### 10.2 Gates parametrizados da fatia

| Alvo | Comando reproduzível | Evidência |
|---|---|---|
| Contratos `*.v1.json` | `just validate` | pares schema/exemplo validados |
| `ortho.basemap.json` | checagem explícita com `Draft202012Validator.check_schema` + validação do exemplo | fora do glob do validador (L-W6) |
| Services no WS 9001 | `python scripts/validate_stream.py --seconds 20` | envelopes publicados por contrato |
| Auditoria | `just audit-check` | checklist executável |
| Build .NET | `C:\Program Files (x86)\dotnet\dotnet.exe build packages/sim-bridge -c Release` | exit 0 |
| HUD visual | capturas dos 3 estados (ok/degradado/ausente), embaralhadas | julgamento do Verificador B, sem código e sem regras |
| Integração | `git diff main...<laneA> --name-only` ∩ `git diff main...<laneB> --name-only` | interseção vazia |

### 10.3 Regras de posse da fatia

- Lane A não edita `companion-hud/` nem `sim-bridge/`; `contracts/` só recebe os 4 schemas novos e exemplos.
- Lane B não edita módulos HUD existentes; `index.html` só recebe o bootstrap do registry; nenhuma escrita no sim.
- Merge `revert -m 1` com motivo em `STATE.md` e `docs/lacunas.md` se qualquer gate falhar.
