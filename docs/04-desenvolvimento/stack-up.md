# `just up` - subida ordenada e segura da stack

Entrypoint canônico para subir a stack completa (Onda 0 + Fatia 1).

| Comando | O que faz | Observação |
|---|---|---|
| `just up` | Sobe a stack completa (6 processos, ou 5 + bridge reutilizado) | **Recomendado**: preflight, lock, health gates, endpoint e supervisão |
| `just up-replay` | Igual ao `up`, sem FSX | Usa `recordings/seed-wave0.jsonl` |
| `just up-status` | Inspeciona a stack ativa | Lê `logs/endpoint.json` e consulta `/health` |
| `just stack` / `just stack-replay` | Legado | Delegam para `just up` / `just up-replay` por segurança |
| `just bridge` | Só o sim-bridge | Sem relay/HUD/serviços |
| `just hud` | Só o servidor estático do HUD | Sem WS/relay |

## Boot rápido

```powershell
just up          # live (FSX opcional; bridge entra em mock se FSX fechado)
just up-replay   # replay determinístico, sem FSX
just up-status   # confirma PIDs/URLs/health
```

Abra o HUD no endereço mostrado no log (normalmente `http://127.0.0.1:8080`).

Para parar: `Ctrl+C` no terminal do `just up` (shutdown gracioso).

## O que o `up` faz (6 fases)

1. **PREFLIGHT** - Python, dependências (`aiohttp`, `jsonschema`, `websockets`, `requests`), validação de contratos e `sim-bridge.exe` (compila se faltar).
2. **LOCK + PORTEIRO** - `logs/stack.lock` evita duas stacks simultâneas; só reconquista portas de processos reconhecidamente deste repo.
3. **START** - ordem com health gates: `sim-bridge` (TCP) -> `ws-relay` (`/health` + `upstream_connected`) -> `companion-hud` (HTTP) -> `weather/traffic/sdr`.
4. **ENDPOINT** - grava `logs/endpoint.json` e `packages/companion-hud/js/endpoint.runtime.js` (gitignored) com a porta WS real negociada.
5. **SUPERVISE** - fail-fast se um processo gerenciado morre; serviços externos podem ficar degradados sem derrubar a stack.
6. **SHUTDOWN** - Ctrl+C/Ctrl+Break/SIGTERM -> encerramento ordenado; remove lock e `endpoint.runtime.js`.

## Por que existe `endpoint.runtime.js`

A porta preferida do relay é `9001`, mas o Windows pode reservá-la (`excludedportrange`).
Nesse caso o launcher escolhe `9101`/`9102` e publica a porta real em
`js/endpoint.runtime.js` (carregado depois do `js/endpoint.js` padrão).
Isso resolve a lacuna **L-W13** sem sujar o working tree.

## Bridge/stack já rodando

Se já houver uma stack ativa (`logs/stack.lock`) ou um `sim-bridge` vivo, o launcher pergunta:

- **Manter** (padrão): reutiliza o existente (não duplica).
- **Derrubar**: encerra e sobe novo.

Para automação, use `--keep-existing` ou `--drop-existing`.

## Logs e diagnóstico

- Logs por serviço: `logs/stack/<serviço>.{out,err}.log`
- Endpoint/health: `logs/endpoint.json` e `just up-status`
- Validação de stream: `just doctor`

## Segurança

- Onda 0 é read-only: nenhum comando é escrito no simulador.
- `NO_PROXY=127.0.0.1,localhost` é injetado para ingestão local.
- Não encerra processos desconhecidos; só reconquista portas de serviços deste repo.
- Evite `just cleanup` (ele mata processos python/dotnet do host).
