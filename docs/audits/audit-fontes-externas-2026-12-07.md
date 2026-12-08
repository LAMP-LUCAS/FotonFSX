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
