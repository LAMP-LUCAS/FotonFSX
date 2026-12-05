# sim-bridge

Ponte SimConnect ↔ WebSocket (Onda 0) do projeto Plêiades FSX.
Daemon dedicado em **.NET 8 x86** que isola o acesso ao SDK legado 32-bit do FSX:SE
e expõe telemetria via WebSocket local (`ws://localhost:9001/sim`).

## Pré-requisitos

- .NET 8 SDK (arquitetura x86) instalado no host.
- Variável de ambiente ou MSBuild property `$(SimConnectSdkLib)` apontando para:
  `L:\SteamLibrary\steamapps\common\FSX\SDK\Core Utilities Kit\SimConnect SDK\lib\managed`
  (a DLL `Microsoft.FlightSimulator.SimConnect.dll` **não é versionada no repo**).

## Exemplos de uso

```bash
# Live, com FSX aberto (2 Hz, porta 9001)
dotnet run -c Release -- --rate 2 --ws-port 9001

# Sem FSX: publica eventos de um .jsonl respeitando a cadência (modo replay)
dotnet run -c Release -- --replay recordings/seed-wave0.jsonl --ws-port 9001

# Live + grava blackbox em recordings/YYYYMMDD-HHMMSS.jsonl
dotnet run -c Release -- --record --rate 2 --ws-port 9001
```

## Flags

| Flag | Padrão | Descrição |
|------|--------|-----------|
| `--rate <Hz>` | 2 | Taxa de publicação de `sim.state`. |
| `--ws-port <porta>` | 9001 | Porta do WebSocket local. |
| `--record` | false | Ativa gravação blackbox (`.jsonl`). |
| `--replay <caminho>` | (nenhum) | Modo replay: publica eventos de um `.jsonl` sem FSX. |
| `--mock` | false | Reservado Onda 1 (exibe aviso apenas). |
| `--help` | — | Mostra esta ajuda. |

## Estrutura

- `sim-bridge.csproj` — Projeto .NET 8 x86 (`win-x86`), referência ao SimConnect via `$(SimConnectSdkLib)`.
- `Program.cs` — Esqueleto: parsing de CLI, loop principal, desligamento gracioso (Ctrl+C).
- `Config.cs` — `record Config` com defaults e `Config.FromArgs(string[])`.
- `.gitignore` — Ignora `bin/`, `obj/`, `*.user`, `*.pdb`, `.vs/`.
