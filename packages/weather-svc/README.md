# weather-svc — clima externo read-only (M2.1)

Publica o tópico `weather.state` (contrato `contracts/weather.state.v1.json`)
no relay WS 9001 via ingestão HTTP 9003. Nenhuma escrita no FSX/sim.

## Fontes e degradação

| Estado | `source` | `degraded` | `stale` | `reason` |
|---|---|---|---|---|
| Primária ok | `aviationweather.gov` | `false` | `false` | `null` |
| Primária falhou, fallback ok | `open-meteo` | `true` | `false` | erro da primária |
| Ambas falharam, há último dado | última fonte | `true` | `true` | erros das duas |
| Ambas falharam, sem dado | `none` | `true` | `true` | erros das duas |

- Primária: METAR de `aviationweather.gov` (`?ids=<ICAO>&format=json`).
- Fallback: Open-Meteo por lat/lon (`current` com temperatura, orvalho, vento e
  visibilidade; pressão de superfície **não** é convertida em `altim_hpa`).
- **L-W5**: a estação METAR é uma **entrada** (`--station`, padrão `SBGR`). O
  service não deriva aeroporto por proximidade — essa derivação é do consumidor.

## Uso

```powershell
# um ciclo, imprimindo o payload publicado
python -m weather_svc --once --ingest http://127.0.0.1:9003/publish

# contínuo (padrão 60 s)
python -m weather_svc --station SBGR --lat -23.4356 --lon -46.4731 --interval 60
```

Executado a partir de `packages/weather-svc` (`python -m weather_svc`) ou pelo
caminho do script (`python packages/weather-svc/weather_svc/__main__.py`).

## Testes (fonte primária derrubada e ambas derrubadas)

```powershell
python -m pytest packages/weather-svc -q
```

Os testes sobem servidores HTTP locais falsos para os dois provedores e validam
cada estado contra o schema publicado.
