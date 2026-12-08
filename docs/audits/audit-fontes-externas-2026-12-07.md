# Auditoria — Fontes externas/internas e governança de dados (FotonFSX)

- **Data:** 2026-12-07
- **Escopo:** `source-kernel/`, `packages/weather-svc/`, `packages/traffic-svc/`, `packages/sdr-stub/`, `packages/ws-relay/`, `packages/sim-bridge/`, `packages/companion-hud/`, `contracts/`, `scripts/stack_up.py`
- **Método:** leitura de código/contratos/config (somente leitura) + exploração por subagente `ses_dad0bf078ffewiLklvvJsUj8oc`.
- **Objetivo:** mapear fontes reais vs declaradas, avaliar potencial/debilidade/controle/qualidade de integração/aproveitamento no frontend, e propor modelo Tipo × Instância × Estado runtime.

## 1. Resumo executivo

1. O runtime canônico (`just up` / `scripts/stack_up.py`) sobe `sim-bridge -> ws-relay -> companion-hud -> weather-svc -> traffic-svc -> sdr-stub`. **Não** sobe `source-kernel`.
2. Existem **dois pipelines paralelos** para clima/tráfego/SDR: serviços Python (runtime real) e `source-kernel` Node (governado, manual). Há risco de drift de contrato/semântica/config.
3. O HUD expõe dados operacionais, mas a **governança por fonte** está subexposta: `sources.health/quota.event` existem, porém “Fontes & Saúde” no shell é resumo agregado hardcoded; kneeboard de fontes existe mas fica oculto.
4. O `source-kernel` já contém a base correta (registry, normalização, cache SWR/SQLite, coalesce, breaker, quota governor, vault BYOK, proveniência, health/quota). O maior ganho é conectá-lo ao runtime real e expor Instância/Tipo/Estado no frontend.

## 2. Fontes integradas no runtime (real)

| Fonte | Origem | Caminho | Contrato/tópico | Config real | Controle no frontend | Fallback/cache/stale/quota/auth | Exposição frontend | Nível |
|---|---|---|---|---|---|---|---|---|
| Sim/telemetria + VAS | `sim-bridge` (SimConnect/Replay/Mock) | bridge `:9002/sim` → relay `/sim` → `ws-client`/store | `sim.state`, `vas.metrics` | CLI `--rate --ws-port --record --replay --mock` | endpoint WS/reconectar; blackbox local | fallback live→mock/replay; recovery 2s; JSONL; sem quota/auth | conn, VAS, aviônicos, perfil, 3D, diag, blackbox | Médio |
| Clima | `weather-svc` (AWC METAR; Open-Meteo fallback) | fetch → POST `/publish` → relay `/kneeboard` → `HUD_WEATHER` | `weather.state.v1` | CLI `--station --lat --lon --interval --timeout --primary/fallback-url --ingest` | ICAO/GPS/poll local (não aplica no serviço) | last em memória; degraded/stale/reason; sem quota/breaker/auth/cache persistente | cards, stale, detalhe, fontes resumo | Baixo |
| Tráfego | `traffic-svc` (OpenSky; dump1090 fallback) | lê posição do `/sim` → fetch → POST ingest → relay → `HUD_TRAFFIC` | `traffic.state.v1` | CLI `--lat --lon --radius-nm --interval --timeout --opensky-url --dump1090-url --sim-ws --no-follow-sim` | raio/alt/poll/follow-sim local | last em memória; 429 tratado; sem OAuth/quota governor/breaker | lista/mapa/trilhas/detalhe | Baixo/Médio |
| SDR stub | `sdr-stub/catalog.json` | valida → POST `sdr.monitor` → relay `/sdr` | `sdr.monitor.v1` | CLI `--catalog --interval --ingest` | read-only | último catálogo stale/degraded; sem quota/auth | detalhe SDR, fontes resumo | Baixo |
| Basemap metadado | `ws-relay/basemap.json` | relay publica `ortho.basemap` | `ortho.basemap.v1` | `--basemap --no-basemap --basemap-interval` | nenhum | sem fallback remoto; replay last raw | feed/contrato; mapa não consome | Baixo |
| Tiles mapa | ESRI/OTM/OSM hardcoded (`map.js`) | browser direto | sem envelope | código/UI | SAT/TOPO/OSM | cache browser; sem quota/breaker/auth/proveniência/health | mapa base | Médio/Baixo |
| Blackbox | shell + bridge `--record` | local/export JSONL | JSONL local | cap 7200; `--record` | gravar/exportar/limpar | local-only | Config/Diag | Médio |

**Manual/alternativa:** `source-kernel/publish.mjs` publica `sources.health`, `quota.event` e também `traffic.state/weather.state/sdr.monitor`.

## 3. Declarado no registry, não integrado ponta-a-ponta

`source-kernel/registry/sources.yaml` declara 20+ fontes. `publish.mjs` registra apenas `adsbfi, awc-metar, openmeteo, airplanes-live, rainviewer, sdr-online`.

- **Sem adapter/execução:** `sdr-local`, `adsb-lol`, `opensky`, `noaa-tgftp`, `checkwx`, `openmeteo-pressure`, `openmeteo-aq`, `firms-area/wms`, `gibs`, `aws-terrain/srtm-local/opentopography`, `celestrak`, `earth-search`, `openaq`.
- **Parcial:** `rainviewer` resolve mas não tem superfície de domínio no HUD.
- **Deferred:** `space-track`, `cdse`, `nomads-gfs`, `umbra-sar`, `hyperspectral`, `satdump-r2cloud`.
- **Gap de roteamento:** relay aceita só `weather.state, traffic.state, sdr.monitor, ortho.basemap, sources.health, quota.event`.

## 4. Debilidades

| Eixo | Debilidade | Evidência |
|---|---|---|
| Arquitetura | Dois pipelines para mesmos domínios (Python vs source-kernel) | `weather-svc/__main__.py`, `traffic-svc/__main__.py`, `source-kernel/src/publish.mjs` |
| Controle | UI não controla runtime dos serviços | settings locais no shell; serviços usam CLI/env |
| Modelo | Sem entidade Instância de fonte; defaults implícitos/hardcoded | sem `source-instances` config |
| Observabilidade | `sources.health/quota.event` subexpostos; shell mostra agregados fixos | `shell.js` renderSources; `kneeboard/panels/sources.js` oculto |
| Resiliência | Python services: só last-in-memory, sem breaker/quota governor/coalesce | `weather_svc/core.py`, `traffic_svc/core.py` |
| Segurança | Vault local JSON sem criptografia forte; BYOK manual; tiles sem governança | `source-kernel/src/vault.mjs`, map tiles |
| Proveniência | UI não padroniza latency_class/age/license/quality por fonte | shell/cards não exibem campos do registry |
| Acoplamento | traffic-svc depende de posição via WS com fallback silencioso | `traffic-svc/__main__.py fetch_sim_position` |

## 5. Potenciais

- Registry YAML já modela tipo/capability/auth/quota/cache/breaker/probe/licença/proveniência.
- Kernel já implementa chain + cache SWR/SQLite + breaker + quota + health.
- Contratos `sources.health.v1` / `quota.event.v1` já existem e são aceitos no relay/validators/feed/ws-client.
- `detail.js` N3 e padrão drill-down do shell já suportam evolução.

## 6. Proposta recomendada: Tipo × Instância × Estado runtime

### 6.1 Separação
- **SourceType (default, versionado):** definição estática (capability, schema de params, auth_mode, quota/cache/breaker, normalização, licença, UI schema). Origem: `sources.yaml` + catálogo interno.
- **SourceInstance (mutável pelo usuário):** `instance_id`, `type_id`, `enabled`, `label`, `params` (endpoint/station/lat/lon/radius/poll/bbox), `secretRef`, `priority`, `overrides`.
- **SourceRuntimeState (read-only):** `state`, `breaker`, `quota_remaining/reset`, `last_ok_at`, `last_error`, `latency_ms`, `age_s`, `stale`, `degraded_reason`, `active_in_chain`, `provenance`.

### 6.2 FSM por instância
`disabled → idle → starting → ok | degraded | stale | exhausted | auth_required | error | circuit_open`

Eventos: enable/disable, probe/fetch ok/fail, quota 429/remaining, cache fresh/stale, auth missing/ok, breaker open/close, timeout.

### 6.3 UX
- **Fontes & Saúde (Evidências):** lista instâncias (estado/idade/latência/fonte ativa). Clique abre drill-down.
- **Drill-down (Detalhes):** Contexto (tipo/licença/proveniência) → Evidências (health/quota/breaker/erros/amostras) → Controles (params, toggles de exposição/cálculo, testar, ativar/desativar, **Resetar para padrão do tipo**).
- **Configurações:** “Padrões por tipo de fonte” (read-mostly). Reset global por tipo. Sem segredo em claro.

### 6.4 Regra de reset
`instance.params = deepClone(type.defaults)`; mantém `instance_id` e `secretRef` conforme política. Segredo só por referência mascarada.

## 7. Critérios de aceite

- Cada item em Fontes & Saúde corresponde a instância com `instance_id/type_id`, estado e razão.
- Defaults por tipo ficam em Configurações; instância é editável em drill-down.
- Reset restaura defaults do tipo sem apagar segredo.
- Nenhum segredo em WS/blackbox/log/UI.
- Um tipo suporta múltiplas instâncias sem duplicar adapter.
- Um dono único por tópico/capability (sem drift).

---

## 8. Fase B/C+ (concluída) — fontes conectadas ao runtime real com contrato comum

**Base:** commit `80707af` (2026-12-07). **Execução:** 2026-12-08, Lane D (documentação), após K/R/H reportarem DONE.

### 8.1 O que foi entregue

| Item | Entrega |
|---|---|
| Fontes no HUD | Todos os 27 fontes declarados em `source-kernel/registry/sources.yaml` (21 ativos + 6 diferidos) aparecem em "Fontes & Saúde", são selecionáveis, abrem detalhe e expõem config/estado/payload/probe. O que não está no HUD não existe. |
| Contrato comum v1 | `source.type.v1`, `source.instance.v1`, `sources.health.v1`, `quota.event.v1`, `source.payload.v1`, `source.probe.v1`, `source.config.v1` publicados no relay com allowlist/validação. |
| Modelo Tipo × Instância × Estado | `SourceType` (estático, versionado, a partir de `sources.yaml`: capability, schema de params, auth_mode, quota/cache/breaker, normalização, licença, ui_schema); `SourceInstance` (mutável: `instance_id`, `type_id`, `enabled`, `label`, `params`, `secretRef`, `priority`, `overrides`); `SourceRuntimeState` (somente leitura: `state`, `reason`, `latency_ms`, `age_s`, `breaker_state`, `quota_remaining/reset_at`, `last_ok_at`, `last_error`, `active_in_chain`, `provenance`). |
| Adapters data-driven | Adapters genéricos HTTP/JSON/CSV/texto guiados por `sources.yaml` para todas as fontes com endpoint/template. Fontes `deferred`/sem endpoint aparecem com estado honesto (`declarado_sem_runtime`), sem erro e sem dado inventado. |
| Vault / segredos | Vault criptografado + `secretRef` mascarado. Nenhum segredo em UI/log/WS/blackbox/CSV; só referência mascarada. |
| Probe real | Probe read-only por instância, com timeout/budget; sem chamada externa real em modo `offline`. |
| HUD | 27 fontes listadas e auditáveis; cada fonte com estado, health/quota, payload e config; drill-down Contexto/Evidências/Config; modal de auditoria de payload (raw sanitizado + tabela de campos + export `.json`); reset por tipo. |
| Config aplicável | Fonte única de verdade: SQLite do kernel + tópicos via relay; edição na HUD; aplicação via env/reload nos serviços Python; overwrite por env. |

### 8.2 Contratos comuns v1 (publicados no relay)

| Contrato | Tópico | Dono | Conteúdo |
|---|---|---|---|
| `source.type.v1` | `source.type` | source-kernel | Definição estática do tipo (capability, schema, auth, quota, licença, ui_schema). |
| `source.instance.v1` | `source.instance` | source-kernel | Instância do usuário (`instance_id`, `type_id`, `enabled`, `label`, `params`, `secretRef`). |
| `sources.health.v1` | `sources.health` | source-kernel (governança) + serviços (próprio domain health/quota) | Estado runtime por instância: `state`, `reason`, `latency_ms`, `age_s`, breaker, quota. |
| `quota.event.v1` | `quota.event` | source-kernel + serviços | Eventos de cota (429, `exhausted`, `reset_at`). |
| `source.payload.v1` | `source.payload` | source-kernel | Payload integral sanitizado por instância, com proveniência/contrato/timestamp. |
| `source.probe.v1` | `source.probe` | source-kernel | Resultado real do probe read-only (latency/age/estado), sem chamada externa em `offline`. |
| `source.config.v1` | `source.config` | source-kernel (SQLite) + relay | Aplicação de config por instância via env/reload; overwrite por env. |

### 8.3 Modelo Tipo × Instância × Estado (FSM)

`disabled → idle → starting → ok | degraded | stale | exhausted | auth_required | error | circuit_open`

Regras de estado honesto:
- `deferred` / sem endpoint / sem runtime: `declarado_sem_runtime` — aparece no HUD, sem erro, sem dado fabricado.
- `auth_required`: credencial ausente (ex.: `secretRef` não configurado); ação de remediação exposta.
- `exhausted`: 429/quota esgotada (com `reset_at`).
- `stale`: dado antigo em cache — nunca fabricar dado.
- `circuit_open`: falhas repetidas (breaker).
- `offline`: modo sem rede — probe não chama endpoint externo; estado explícito.

### 8.4 UX entregue (HUD)

- **Fontes & Saúde (Evidências):** lista por instância (`label`, `type`, badge de estado, `age_s`, `latency/quota`, `reason` curta). Ações: Detalhar / Ativar-desativar / Reset padrão.
- **Drill-down (Detalhes):** Contexto (tipo/capability/licença/proveniência) → Evidências (health/quota/breaker/erros/amostras) → Configuração (campos do `ui_schema` + "Resetar para padrão do tipo"). Segredo nunca exibido; apenas "configurado/não configurado".
- **Modal de auditoria de payload:** raw sanitizado + tabela por campo + botão Exportar que gera `.json` com `source_id`. Redação aplicada (segredos mascarados).
- **Probe:** resultado real com estado explícito; reset por tipo; estados honestos para `deferred`/`auth_required`/`offline`.

### 8.5 Evidência rastreável (comandos e resultados)

Todas as asserções de status abaixo citam comando e resultado, executadas sobre o commit base `80707af`:

| Gate | Comando | Resultado |
|---|---|---|
| K1 contrato comum + testes kernel | `node --test source-kernel/tests/*.test.mjs` | `37/37` PASS |
| K1 lint de registry | `npm --prefix source-kernel run lint:registry` | exit 0 |
| K2 vault/redaction + secret scan | `node source-kernel/scripts/secret-scan.mjs` | exit 0 (nenhum segredo em claro) |
| H1/H2 todas as sources + payload audit | `node --test packages/companion-hud/tests/unit/{contrast,core,detail,projection,radio,traffic,weather}.test.mjs` | `114/114` PASS (baseline preservada) |
| R1 allowlist/contratos + serviços | `py -3 -m pytest packages/ws-relay/tests packages/weather-svc/tests packages/traffic-svc/tests packages/sdr-stub/tests -q` | `21/21` PASS |
| Shell sintaxe | `node --check packages/companion-hud/js/shell.js` | exit 0 |

**Regra de ouro aplicada:** fonte sem runtime aparece com estado honesto (`declarado_sem_runtime` / `auth_required` / `exhausted`); nenhum dado inventado; nenhum segredo exposto.
