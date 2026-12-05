# ADR-002: Ponte SimConnect Isolada em .NET 8 x86 + WebSocket

- **Status:** Superseded-by-ADR-006 (decisao de transporte P/Invoke nativo consolidada em ADR-006; ponte .NET 8 x86 mantida como implementacao)
- **Data:** 2026-12-04
- **Sessão:** S0 — Spike de Realidade SimConnect (Onda 0, timebox 45 min)
- **Última execução S0:** 2026-12-05T14:03:43Z (avião em movimento — Verificador B confirmado)
- **Commit de validação:** a1dd41d — `docs(adr-006): controlar negativo concluído (FSX fechado → hr=0x80004005); S0 completa`

## Contexto

O FSX:SE é uma aplicação **32-bit (x86)** e a DLL gerenciada oficial do SDK (`Microsoft.FlightSimulator.SimConnect.dll` em `SDK\Core Utilities Kit\SimConnect SDK\lib\managed`) é compilada para **x86**. Processos 64-bit (.NET x64 ou Python 3.12 x64) falham ao tentar carregar essa DLL diretamente (`BadImageFormatException`).

## Decisão

Isolar todo o acesso ao SimConnect dentro de um daemon dedicado em **`.NET 8 x86`** (`packages/sim-bridge/`), compilado especificamente para `win-x86`.
- O `sim-bridge` traduz chamadas SimConnect para mensagens **JSON Lines** sobre **WebSocket** (`ws://localhost:9001/sim`) seguindo `contracts/event.envelope.v1.json`.
- Todos os demais módulos (`companion-hud`, futuros serviços Python/Node) rodam em **64-bit** e consomem apenas o WebSocket, sem jamais tocar na API do SimConnect.

## Consequências

- *Positivas:* Isolamento total da dependência legada 32-bit; alta produtividade em C#; zero impacto no espaço VAS de 4 GiB do `fsx.exe`.
- *Negativas:* Exige o `.NET 8 SDK --architecture x86` instalado no host de desenvolvimento/execução.
