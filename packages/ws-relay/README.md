# ws-relay — relay read-only de tópicos da FATIA 1 (L-W7)

O relay é o servidor WebSocket da porta **9001** ratificado em 05/12/2026. Ele
não substitui nem edita o `sim-bridge`: conecta-se ao bridge (que roda intacto em
`--ws-port 9002`) e espelha `/sim`, além de receber os tópicos externos pela
ingestão HTTP **9003** e retransmiti-los por paths dedicados.

## Topologia

```
sim-bridge --replay ... --ws-port 9002        (inalterado)
        ws://localhost:9002/sim
                    │  cliente WS (reconecta com backoff)
                    ▼
ws-relay  WS 9001                               ingest HTTP 9003
   /sim      -> sim.state, vas.metrics, radio.*   POST /publish
   /weather  -> weather.state                     GET  /health
   /traffic  -> traffic.state                     GET  /topics
   /sdr      -> sdr.monitor
   /basemap  -> ortho.basemap
   /<outro>  -> todos os tópicos (inclui /sim)
```

- `/sim` continua contendo **somente** os tópicos do sim-bridge, então
  `scripts/validate_stream.py` valida o stream original sem alteração.
- Cada cliente recebe, ao conectar, o último estado conhecido do(s) tópico(s) do
  seu path (cache do relay). Dado stale chega com `degraded: true` e
  `stale: true` — nunca como valor fresco silencioso.
- O relay é **read-only**: a ingestão rejeita (`403`) qualquer tópico de
  simulação (`sim.state`, `vas.metrics`, `radio.*`). Não existe caminho de
  escrita para o FSX, para o sim-bridge ou para qualquer sistema externo.
- Todo payload recebido é validado contra o contrato em `contracts/` **antes**
  de ser retransmitido; payload inválido vira `400` e não entra no barramento.

## Tabela de compatibilidade M1.2 (contrato novo → envelope)

| Contrato | Tópico publicado | Path WS | `payload` validado por | Envelope v1 |
|---|---|---|---|---|
| `contracts/weather.state.v1.json` | `weather.state` | `/weather` | `weather.state.v1` | `event.envelope.v1` (shape) — tópico novo exige enum estendido (ver nota) |
| `contracts/traffic.state.v1.json` | `traffic.state` | `/traffic` | `traffic.state.v1` | idem |
| `contracts/sdr.monitor.v1.json` | `sdr.monitor` | `/sdr` | `sdr.monitor.v1` | idem |
| `contracts/ortho.basemap.json` | `ortho.basemap` | `/basemap` | `ortho.basemap` | idem |

O envelope publicado tem o shape de `event.envelope.v1`
(`version`, `topic`, `source`, `seq`, `ts_utc`, `payload`). O schema
`event.envelope.v1` **não foi alterado** (restrição da fatia) e mantém o enum
fechado de tópicos/fontes; por isso o gate M1.2 prova a compatibilidade no nível
que a fatia permite: cada exemplo dos 4 contratos valida como `payload` de um
envelope v1 válido (tópico `system.health`, que o envelope aceita). A abertura
do enum de tópicos do envelope é decisão de ADR futura, fora desta fatia.

## Uso

```powershell
# bridge em 9002 (flag existente, sem edição)
dotnet run -c Release --project packages/sim-bridge/sim-bridge.csproj -- `
  --replay recordings/seed-wave0.jsonl --ws-port 9002

# relay em 9001 + ingest 9003
python packages/ws-relay/relay.py

# verificação
python packages/ws-relay/tools/lane_a_gate.py
python packages/ws-relay/tools/validate_topics.py --seconds 12
python scripts/validate_stream.py --seconds 20
```

Portas alternativas (quando 9001/9003 estiverem reservadas pelo SO):

```powershell
python packages/ws-relay/relay.py --ws-port 9101 --ingest-port 9103
python packages/ws-relay/tools/validate_topics.py --ws-port 9101 --seconds 12
```

O `basemap.json` deste pacote é a fonte estática do tópico `ortho.basemap`,
validada contra o contrato no momento da publicação.

## Testes

```powershell
python -m pytest packages/ws-relay -q
```
