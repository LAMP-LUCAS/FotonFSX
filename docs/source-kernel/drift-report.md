# Gate 0 — Drift Report (probe 2026-12-07)

Escopo: 1 rodada (máx 2 req/fonte), fontes anon + contratos de erro sem chave. Ambiente: Windows/PowerShell + Python (Python teve falha SSL; capturas finais via PowerShell onde indicado).
Data: 2026-12-07 (UTC). Nenhum segredo usado/coletado.

## Resumo

| Fonte | Probe | Status | Observação | Ação registry |
|---|---|---:|---|---|
| adsbfi | GET dist=25 (Sao Paulo) | 200 | JSON readsb (`ac`, `now`, `total`, `ctime`, `msg`). Shape compatível. | quota.source mantido `docs-2025` (quota não observável); endpoint confirmado probed-2026-12-07 |
| airplanes-live | GET point/25 | 403 | Bloqueado/Forbidden neste ambiente (possível WAF/UA/política). Não confirma shape. | manter `verify`; lacuna L1-probe (owner probe-agent) |
| adsb-lol | GET dist/25 | 400 | Bad Request no path testado; pode ser divergência de path/params. Não confirma. | manter `verify`; lacuna L1-probe |
| opensky-anon | GET states/all bbox 1deg² | 429 | Rate/limit anon atingido; contrato de erro observado (sem corpo útil). Quota/headers não confirmados. | quota.source permanece `verify` |
| awc-metar | GET metar ids=SBGR,SBSP format=json | 400 | Bad Request na forma testada (PS). 1ª tentativa Python retornou 502 transitório. Shape não confirmada nesta rodada. | manter `verify`; confirmar params (ids/format) no próximo probe |
| noaa-tgftp | GET SBGR.TXT | 200 | Texto METAR (2 linhas: data + raw METAR). Shape compatível. | endpoint confirmado probed-2026-12-07 |
| openmeteo-current | GET current temp/wind/pressure | 200 | JSON com `current`, `current_units`, `latitude/longitude`, `generationtime_ms`. Shape compatível; `wind_speed_unit=kn` respeitado. | quota.source mantido `docs-2025`; endpoint confirmado probed-2026-12-07 |
| openmeteo-pressure | GET hourly 850hPa | 200 | JSON com `hourly` + `hourly_units` + arrays de tempo. Shape compatível. | quota.source mantido `docs-2025`; endpoint confirmado probed-2026-12-07 |
| openmeteo-aq | GET current pm2_5/pm10/us_aqi/ozone | 200 | JSON `current`/`current_units` compatível. | quota.source mantido `docs-2025`; endpoint confirmado probed-2026-12-07 |
| rainviewer | GET weather-maps.json | 200 | JSON com `version/generated/host/radar{past,nowcast}/satellite{infrared}`. Shape compatível. | endpoint confirmado probed-2026-12-07; quota continua `verify` (fair-use) |
| firms-area (sem key) | GET area/csv/MISSING_KEY/... | 400 | Contrato de erro sem chave capturado (body indica chave inválida/ausente). | auth/error contract confirmado probed-2026-12-07; quota `verify` |
| firms-wms | GET GetCapabilities | 200 | XML WMS capabilities retornado. | endpoint confirmado probed-2026-12-07 |
| gibs tile | GET BlueMarble z=3/y=4/x=3.jpg | 200 | Tile JPG retornado (binário; fixture guarda metadados + body trimado). Ordem z/y/x confirmada pelo path. | endpoint confirmado probed-2026-12-07 |
| aws-terrain | GET terrarium 8/75/115.png | 200 | PNG retornado. | endpoint confirmado probed-2026-12-07 |
| celestrak-stations | GET gp.php GROUP=stations FORMAT=json | 200 | JSON array de objetos TLE (campos OBJECT_NAME/NORAD_CAT_ID/EPOCH/MEAN_MOTION...). Shape compatível. | endpoint confirmado probed-2026-12-07 |
| earth-search | GET /v1/search bbox+limit=1 | 200 | GeoJSON FeatureCollection com `features[].properties/assets`. Shape compatível (catálogo). | endpoint confirmado probed-2026-12-07 |
| opentopography (sem key) | GET globaldem sem API_Key | 401 | Contrato de erro sem chave capturado. | auth/error contract confirmado probed-2026-12-07; quota `verify` |
| checkwx (sem key) | GET metar/SBGR/decoded | 401 | Contrato de erro sem chave capturado. | auth/error contract confirmado probed-2026-12-07; quota `verify` |
| openaq (sem key) | GET v3 locations | 401 | Contrato de erro sem chave capturado. | auth/error contract confirmado probed-2026-12-07; quota `verify` |

## Divergências / lacunas (bloqueiam ou limitam)

- **L1-probe (airplanes-live/adsb-lol/awc-metar):** path/params/WAF divergente ou bloqueio de ambiente; não promover a `probed` sem nova captura. Adapters dessas fontes ficam condicionados a novo probe (Gate 0 complementar). Owner: probe-agent.
- **L1 quotas (já no registry):** FIRMS/OpenTopography/CheckWX/OpenAQ/CDSE/Space-Track/RainViewer/AWC quotas não observáveis por probe — permanecem `verify`. Owner: probe-agent.
- **OpenSky:** anon retornou 429; headers de cota não capturados com sucesso. `verify` mantido.
- **AWC 502 transitório** observado na 1ª tentativa Python; na 2ª (PS) 400 por forma de request — tratar como inconclusivo, não como indisponibilidade.
- **Ambiente Python local:** SSL CERTIFICATE_VERIFY_FAILED para alguns hosts (rainviewer/open-meteo/adsb.lol/checkwx) no Python; PowerShell conseguiu. Registrar como ruído de ambiente de probe, não drift da fonte.

## Decisão Gate 0

- Gate 0 **PARCIALMENTE VERDE para Fase A (escopo mínimo)**: fixtures reais existem para `adsbfi` (200, shape readsb) e para cadeia weather (`noaa-tgftp` 200, `openmeteo-current` 200 como referência/modelo). Contratos de erro sem chave capturados para FIRMS/OpenTopography/CheckWX/OpenAQ.
- **BLOQUEIA promoção de adapters além dos confirmados** (airplanes-live/adsb-lol/awc-metar precisam probe complementar). AWC-METAR: inconclusivo — Fase A pode implementar adapter com fixture pinada de contrato do registry + fixture de erro/forma capturada, mas deve marcar `confidence: probe-inconclusive` e manter fallback.
- Nenhum segredo capturado. Nenhuma escrita no simulador.

## Fixtures

Arquivos em `source-kernel/fixtures/probe-2026-12-07/*.json` (1 por fonte) + `_summary.json`.
