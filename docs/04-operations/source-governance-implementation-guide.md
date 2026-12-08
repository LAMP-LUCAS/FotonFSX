# Guia de implementação — Governança de fontes (Tipo × Instância × Estado)

Base: `docs/audits/audit-fontes-externas-2026-12-07.md`.

## Objetivo
Transformar fontes em entidades governáveis e auditáveis: cada fonte visível no HUD deve ter tipo, instância, estado runtime e configuração com reset para padrão.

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

## Fases de implementação

### Fase A — Visibilidade real (HUD, baixo risco)
1. `shell.js` consome `sources.health`/`quota.event` reais do store (`getPayload`/feed) em vez de resumo hardcoded.
2. “Fontes & Saúde” vira lista de instâncias (estado, idade, razão, latência/quota quando houver).
3. Clique abre drill-down (modal/drawer detalhe) com Contexto/Evidências/Detalhes.
4. Botão “Resetar para padrão do tipo” restaura defaults locais da instância (somente config da UI/kernel local).

**Arquivos:** `packages/companion-hud/js/shell.js`, `packages/companion-hud/index.html`, `packages/companion-hud/css/style.css`, (opcional) `js/kneeboard/panels/sources.js` reutilizado.

### Fase B — Modelo Tipo/Instância no source-kernel
1. Carregar `source-types` + `source-instances` no `registry.mjs`/novo loader.
2. `publish.mjs` itera instâncias habilitadas por capability (não lista fixa).
3. Incluir `instance_id/type_id/config_hash` em health/quota.
4. Persistir instâncias em `.cache/source-instances.json` (sem segredos); segredos só no vault.

**Arquivos:** `source-kernel/src/registry.mjs`, `publish.mjs`, `kernel.mjs`, `health.mjs`, `vault.mjs`, novo `instance-store.mjs`.

### Fase C — Unificação de pipeline
1. Definir dono único: source-kernel governado OU serviços Python adaptados com health/quota padronizado.
2. Se manter Python: emitir `sources.health/quota.event` por instância e aceitar config por arquivo/env.
3. Colocar source-kernel no `stack_up` (flag) quando estável.
4. Remover duplicação de `sdr.monitor` catalog.

### Fase D — Controles avançados
1. Editor por `ui_schema` (drill-down).
2. Teste/probe por instância.
3. Ativar/desativar/prioridade.
4. BYOK via `secretRef` mascarado.
5. Reset global por tipo em Configurações.

## UX (drill-down)

### Fontes & Saúde (Evidências)
- Linha por instância: `label`, `type`, badge estado, `age_s`, `latency/quota`, `reason` curta.
- Ações rápidas: Detalhar / Ativar-desativar / Reset padrão.

### Detalhe da fonte (Detalhes)
- **Contexto:** tipo, capability, licença, proveniência.
- **Evidências:** estado, last_ok, last_error, quota, breaker, amostras.
- **Configuração:** campos do `ui_schema` + “Resetar para padrão do tipo”.
- **Segurança:** segredo nunca exibido; apenas “configurado/não configurado”.

## Validação
- Unit: parser/merge defaults, reset, FSM transitions, redaction.
- E2E: Fontes & Saúde lista instâncias, abre detalhe, reset restaura default, sem segredo na UI.
- Contratos: `sources.health.v1`/`quota.event.v1` válidos.
- Regressão: 114 unit HUD + E2E shell.

## Não objetivos (agora)
- Não enviar comandos ao simulador.
- Não unificar todos os providers externos em uma única PR.
- Não expor chaves/segredos.
