# Guia de implementação — Governança de fontes (Tipo × Instância × Estado)

Base: `docs/audits/audit-fontes-externas-2026-12-07.md`.
**Status:** Fase B/C+ entregue (commit base `80707af`, 2026-12-07; documentação atualizada 2026-12-08, Lane D). Todas as afirmações abaixo citam comando e resultado reais.

## Objetivo
Fontes como entidades governáveis e auditáveis: cada fonte visível no HUD tem tipo, instância, estado runtime e configuração com reset para padrão. Entregue na Fase B/C+: 27 fontes listadas no HUD (21 ativas + 6 diferidas com estado honesto), contrato comum v1, modelo Tipo × Instância × Estado, adapters data-driven, vault criptografado + `secretRef`, probe real read-only e modal de auditoria de payload com export JSON.

## Princípios
- **Read-only no simulador** (Onda 0).
- **Sem segredo** em UI/log/WS/blackbox (só `secretRef` mascarado).
- **Um dono por tópico/capability** (eliminar drift Python vs source-kernel).
- **Proveniência explícita** (`source, latency_class, age_s, license, quality`).
- **Degradação honesta** (`ok/degraded/stale/exhausted/auth_required/error/circuit_open`), nunca dado fabricado.

## Modelo de dados

### 1) SourceType (catálogo/default)
Arquivo sugerido: `source-kernel/registry/source-types.json` (gerado/derivado de `sources.yaml`).

Campos mínimos:
```json
{
  "type_id": "wx.metar.awc",
  "capability": "wx.observation",
  "label": "METAR AWC",
  "auth_mode": "none",
  "license": "NOAA AWC",
  "latency_class_default": "live",
  "defaults": { "station": "SBGR", "poll_s": 60, "timeout_s": 6 },
  "ui_schema": [
    {"key":"station","label":"Estação ICAO","type":"string","max":4},
    {"key":"poll_s","label":"Poll (s)","type":"number","min":30,"max":600}
  ]
}
```

### 2) SourceInstance (config do usuário)
Arquivo sugerido: `source-kernel/.cache/source-instances.json` (ou SQLite). Não conter segredos.

```json
{
  "instance_id": "wx-sbgr",
  "type_id": "wx.metar.awc",
  "enabled": true,
  "label": "METAR SBGR",
  "params": { "station": "SBGR", "poll_s": 60 },
  "secret_ref": null,
  "priority": 10
}
```

### 3) SourceRuntimeState (somente leitura)
Publicado por `sources.health.v1`/`quota.event.v1` (ou extensão compatível).

Campos alvo: `instance_id`, `type_id`, `config_hash`, `state`, `reason`, `latency_ms_p95`, `age_s`, `last_ok_at`, `last_error`, `quota_remaining`, `quota_reset_at`, `breaker_state`, `active_in_chain`, `provenance`.

## FSM
`disabled -> idle -> starting -> ok | degraded | stale | exhausted | auth_required | error | circuit_open`

Regras:
- 429/quota: `exhausted` (com `reset_at`).
- auth faltando: `auth_required` (ação de remediação).
- falhas repetidas: `circuit_open` (breaker).
- dado antigo em cache: `stale` (nunca fabricar).
- reset de config: não apaga runtime histórico; revalida.

## Fases de implementação (estado entregue)

### Fase A — Visibilidade real (HUD) — ENTREGUE
- `shell.js` consome `sources.health`/`quota.event` reais do store (`getPayload`/feed) em vez de resumo hardcoded.
- “Fontes & Saúde” é lista de instâncias (estado, idade, razão, latência/quota quando houver).
- Clique abre drill-down com Contexto/Evidências/Config.
- Botão “Resetar para padrão do tipo” restaura defaults locais da instância (somente config da UI/kernel local).
- **Evidência:** `node --test packages/companion-hud/tests/unit/*.test.mjs` → `114/114` PASS; `node --check packages/companion-hud/js/shell.js` → exit 0.

### Fase B — Modelo Tipo/Instância no source-kernel — ENTREGUE
- `source-types` + `source-instances` carregados no loader do kernel (`registry.mjs`).
- `publish.mjs` itera instâncias habilitadas por capability (não lista fixa).
- `instance_id`/`type_id`/`config_hash` incluídos em health/quota.
- Instâncias persistidas no SQLite do kernel (sem segredos); segredos só no vault criptografado.
- **Evidência:** `node --test source-kernel/tests/*.test.mjs` → `37/37` PASS; `npm --prefix source-kernel run lint:registry` → exit 0.

### Fase C — Unificação de pipeline (dono único por capability) — ENTREGUE
- Dono único por capability/tópico: source-kernel detém governança/payload/probe/config; serviços Python detêm domínio + health/quota próprios (sem duplicação de `sdr.monitor`).
- Contratos comuns v1 publicados no relay: `source.type.v1`, `source.instance.v1`, `sources.health.v1`, `quota.event.v1`, `source.payload.v1`, `source.probe.v1`, `source.config.v1`.
- Config em SQLite do kernel, aplicável via relay/env nos serviços Python; overwrite por env.
- Adapters data-driven para todas as fontes com endpoint/template (HTTP/JSON/CSV/texto guiados por `sources.yaml`).
- **Evidência:** `py -3 -m pytest packages/ws-relay/tests packages/weather-svc/tests packages/traffic-svc/tests packages/sdr-stub/tests -q` → `21/21` PASS.

### Fase D — Controles avançados — entregue em Fase B/C+
- Editor por `ui_schema` (drill-down Contexto/Evidências/Config).
- Teste/probe real read-only por instância (timeout/budget; sem chamada externa em `offline`).
- Ativar/desativar/prioridade por instância.
- BYOK via `secretRef` mascarado (vault criptografado; nenhum segredo em claro).
- Reset global por tipo em Configurações.
- **Evidência:** `node source-kernel/scripts/secret-scan.mjs` → exit 0 (nenhum segredo em claro).

## UX (drill-down)

### Fontes & Saúde (Evidências)
- Linha por instância: `label`, `type`, badge estado, `age_s`, `latency/quota`, `reason` curta.
- Ações rápidas: Detalhar / Ativar-desativar / Reset padrão.

### Detalhe da fonte (Detalhes)
- **Contexto:** tipo, capability, licença, proveniência.
- **Evidências:** estado, last_ok, last_error, quota, breaker, amostras.
- **Configuração:** campos do `ui_schema` + “Resetar para padrão do tipo”.
- **Segurança:** segredo nunca exibido; apenas “configurado/não configurado”.

## Governança entregue (Fase B/C+)

### Dono único por capability
- **Kernel (source-kernel):** dono de governança, payload, probe e config (SQLite). Publica contratos comuns v1 no relay.
- **Serviços Python (weather-svc, traffic-svc, sdr-stub):** dono do domínio + health/quota próprios por `instance_id`; aceitam config aplicada pelo kernel via tópicos relay/env e reload.
- Sem drift Python ↔ source-kernel: contrato único de `type/instance/health/quota/config/payload_audit/probe`.

### Config aplicável
- Fonte única de verdade: **SQLite do kernel** + tópicos via relay.
- Edição na HUD (drill-down Configuração); aplicação via env/reload nos serviços; **overwrite por env** tem precedência.
- Segredos nunca em claro: `secretRef` mascarado, guardados no vault criptografado (somente referência no HUD).

### UX da HUD (entregue)
- **27 fontes listadas** (21 ativas + 6 diferidas); o que não está no HUD não existe.
- Cada fonte com estado, health/quota, payload e config.
- **Drill-down:** Contexto (tipo/capability/licença/proveniência) → Evidências (health/quota/breaker/erros/amostras) → Configuração (campos do `ui_schema` + "Resetar para padrão do tipo").
- **Modal de auditoria de payload:** raw sanitizado + tabela por campo + botão Exportar que gera `.json` com `source_id`; reação aplicada (segredos mascarados).
- **Probe:** resultado real com estado explícito; reset por tipo.
- **Estados honestos:** `deferred`/sem runtime → `declarado_sem_runtime` (sem erro, sem dado inventado); `auth_required` (credencial ausente); `exhausted` (quota); `offline` (sem chamada externa real).

## Validação (evidência rastreável)

| Gate | Comando | Resultado |
|---|---|---|
| K1 contrato comum + testes kernel | `node --test source-kernel/tests/*.test.mjs` | `37/37` PASS |
| K1 lint de registry | `npm --prefix source-kernel run lint:registry` | exit 0 |
| K2 vault/redaction + secret scan | `node source-kernel/scripts/secret-scan.mjs` | exit 0 (nenhum segredo em claro) |
| H1/H2 todas as sources + payload audit | `node --test packages/companion-hud/tests/unit/{contrast,core,detail,projection,radio,traffic,weather}.test.mjs` | `114/114` PASS (regressão preservada) |
| R1 allowlist/contratos + serviços | `py -3 -m pytest packages/ws-relay/tests packages/weather-svc/tests packages/traffic-svc/tests packages/sdr-stub/tests -q` | `21/21` PASS |
| Shell sintaxe | `node --check packages/companion-hud/js/shell.js` | exit 0 |

Critérios de validação mantidos: parser/merge defaults, reset, transições de FSM, redaction; E2E: Fontes & Saúde lista instâncias, abre detalhe, reset restaura default, sem segredo na UI; contratos `sources.health.v1`/`quota.event.v1` válidos.

## Não objetivos (agora)
- Não enviar comandos ao simulador.
- Não unificar todos os providers externos em uma única PR.
- Não expor chaves/segredos.
