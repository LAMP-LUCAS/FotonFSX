# `just up` — subida ordenada e segura da stack

Entrypoint canônico para subir a stack completa (Onda 0 + Fatia 1).
Comandos legados continuam disponíveis, mas são parciais:

| Comando | Processos | Observação |
|---|---|---|
| `just bridge` | `sim-bridge` | sobe só a ponte (live, WS 9001); não sobe relay/HUD/serviços |
| `just hud` | `http.server` | serve arquivos estáticos; depende de um WS externo |
| `just demo` | HUD + bridge `--replay` | topologia Onda 0, 2 processos |
| `just stack` | 6 processos | sobe tudo, mas sem preflight/health gates e com fallback cego de porta |
| **`just up`** | 6 processos (ou 5 + bridge reutilizado) | preflight, lock, health gates, endpoint e supervisão |

## Topologia (ratificada em 05/12/2026 — L-W7)

```
FSX:SE ─[SimConnect P/Invoke]─ sim-bridge (:9002)
                                   │ ws://localhost:9002/sim (upstream)
                                   ▼
weather/traffic/sdr ─HTTP POST /publish─ ws-relay (:9003 ingest)
                                   │ ws://<host>:<porta>/sim  ├── /kneeboard ├── /weather ...
                                   ▼
                             companion-hud (:8080)  ← window.FOTON_WS_PORT
```

A porta preferida do relay é `9001`, mas o Windows pode reservá-la
(`excludedportrange`, socketowned por PID 4). Nesse caso o launcher escolhe
`9101`/`9102` e publica a porta real em `packages/companion-hud/js/endpoint.js`,
que é lida por `js/ws-client.js` (`/sim`) e `js/kneeboard/feed.js`
(`/kneeboard`). Isso resolve a lacuna **L-W13** sem exigir privilégios de
administrador nem mexer em reservas do sistema.

## Seis fases

1. **PREFLIGHT** — versão do Python, dependências (`aiohttp`, `jsonschema`,
   `websockets`, `requests`), validação dos contratos e presença do
   `sim-bridge.exe` (compila automaticamente se faltar).
2. **LOCK + PORTEIRO** — `logs/stack.lock` impede duas stacks simultâneas;
   portas ocupadas só são reconquistadas se o dono for reconhecidamente um
   serviço deste repo. Processos desconhecidos **nunca** são encerrados.
3. **START** — ordem de dependência e health gates:
   `sim-bridge` (TCP) → `ws-relay` (`/health` com `upstream_connected`) →
   `companion-hud` (TCP) → `weather-svc`, `traffic-svc`, `sdr-stub`.
4. **ENDPOINT** — `logs/endpoint.json` com URLs/PIDs reais e
   `js/endpoint.js` com a porta negociada.
5. **SUPERVISE** — fail-fast: se qualquer processo morre, todos são
   encerrados; o primeiro envelope de cada serviço externo é aguardado com
   timeout não-fatal (estados degrad/offline são esperados sem internet).
6. **SHUTDOWN** — Ctrl+C/Ctrl+Break/SIGTERM → Ctrl+Break nos filhos →
   terminate → kill, em ordem reversa; restaura `endpoint.js` e remove lock
   e endpoint.

## Bridge já rodando

Antes de subir, o launcher procura um `sim-bridge` vivo (por processo, não por
porta — o `HttpListener` faz o socket aparecer como PID 4) e pergunta:

```
[up ASK] sim-bridge já rodando (PID 12345 na porta 9002) [D]errubar / [M]anter? (padrão: manter)
```

- **Manter** (`m`, Enter): o bridge existente é reutilizado como upstream;
  nenhum segundo bridge é iniciado e ele **não** é encerrado no shutdown.
- **Derrubar** (`d`): o bridge é encerrado e um novo é iniciado na porta
  escolhida.

O mesmo fluxo vale para uma stack ativa detectada via `logs/stack.lock`: o
pedido de encerramento é cooperativo (`logs/stack.stop`) antes de qualquer
força. Para automação, use `--keep-existing` ou `--drop-existing` (sem prompt).

## Uso

```powershell
just up                 # live (FSX opcional; mock gracioso se fechado)
just up-replay          # sem FSX: recordings/seed-wave0.jsonl
just up-status          # inspeciona PIDs, URLs e health da stack ativa
```

Flags úteis: `--replay <arquivo>`, `--bridge-port`, `--ws-port`,
`--ingest-port`, `--hud-port`, `--station`, `--lat`, `--lon`,
`--keep-existing`, `--drop-existing`, `--no-reclaim`.

Logs individuais ficam em `logs/stack/<serviço>.{out,err}.log`.

## Segurança

- Nenhum comando é escrito no simulador (Onda 0 é read-only); o launcher
  apenas passa `--ws-port`, `--rate` e `--replay` ao bridge.
- `NO_PROXY=127.0.0.1,localhost` é injetado nos filhos para evitar
  interceptação de proxy na ingestão local.
- Nunca usa `just cleanup` (que mata todo `python`/`dotnet` da máquina).
- Não altera reservas de porta do Windows; usa negociação de endpoint.
