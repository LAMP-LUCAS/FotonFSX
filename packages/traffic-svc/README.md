# traffic-svc — tráfego aéreo externo read-only (M2.2)

Publica o tópico `traffic.state` (contrato `contracts/traffic.state.v1.json`)
no relay WS 9001 via ingestão HTTP 9003. Nenhuma escrita no FSX/sim.

## Fontes e degradação

| Estado | `source` | `degraded` | `stale` | `reason` |
|---|---|---|---|---|
| OpenSky ok | `opensky` | `false` | `false` | `null` |
| OpenSky falhou, dump1090 ok | `dump1090` | `true` | `false` | erro do OpenSky |
| Ambos falharam, há último dado | última fonte | `true` | `true` | erros dos dois |
| Ambos falharam, sem dado | `none` | `true` | `true` | erros dos dois |

- Primária: OpenSky Network (`/api/states/all?lamin=...`), raio padrão 40 NM em
  torno de lat/lon fornecidos na linha de comando.
- Fallback: receptor ADS-B local **dump1090-compatível** em `:8080/json` (L-W4).
- `count == 0` com `degraded: false` é um resultado válido (céu vazio); ausência
  de feed é distinguível por `source`/`degraded`/`stale`.

## Uso

```powershell
python -m traffic_svc --once --ingest http://127.0.0.1:9003/publish
python -m traffic_svc --lat -23.4356 --lon -46.4731 --radius-nm 40 --interval 15

# fallback local para demonstração (sem hardware ADS-B)
python packages/traffic-svc/tools/mock_dump1090.py --port 18080
python -m traffic_svc --opensky-url http://127.0.0.1:9/states `
  --dump1090-url http://127.0.0.1:18080/json
```

## Testes (OpenSky derrubado, stub derrubado, ambos derrubados)

```powershell
python -m pytest packages/traffic-svc -q
```
