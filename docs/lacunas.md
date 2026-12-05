# Registro de Lacunas — Plêiades FSX (Onda 0 / Onda 1)

> Espelho de rastreamento de lacunas técnicas.
> O registro principal permanece em `lacunas.md` (raiz do repositório).

| ID | Lacuna | Impacto | Quando / Quem resolve | Status |
|---|---|---|---|---|
| **INV-001** | Incompatibilidade DLL SimConnect SDK FSX:SE | Alta | Onda 0 (spike) / Onda 1 (implementação) | 🟢 RESOLVIDO via ADR-006 |
| L-S2-1 | Cadência exata de 2Hz no P/Invoke | Média | Onda 1 (esta sessão) | 🟡 Em validacao |

### Detalhe — INV-001

**Descrição:** O transporte SimConnect entre .NET 8 e o FSX:SE não funciona. Não é "DLL errada". A causa-raiz é dupla:

1. **Estratégia de transporte:** o wrapper CLR2 mixed-mode `Microsoft.FlightSimulator.SimConnect.dll` (SDK do FSX:SE) não é hospedado pelo runtime .NET 8. Probe 1 (managed) falha com `System.IO.FileNotFoundException` — o assembly misto não carrega.
2. **Dialeto:** mesmo que o wrapper carregasse, as assinaturas do managed (`SimConnect(string, nint, uint, WaitHandle, uint)`, `AddToDataDefinition` com `System.Enum`, `dwData` como `object[]`) não batem com o uso em `SimConnectClient.cs`.

**Decisão (ADR-006):** Caminho A — P/Invoke nativo sobre `SimConnect.dll` (WinSxS side-by-side).

**Implementação (Onda 1 / esta sessão):**
- `packages/sim-bridge/SimConnectClient.cs` reescrito para P/Invoke nativo (sem wrapper managed, sem `#if SIMCONNECT_AVAILABLE`).
- `packages/sim-bridge/sim-bridge.csproj`: removida referência ao wrapper managed e `<DefineConstants>SIMCONNECT_AVAILABLE</DefineConstants>`.
- Nomes de SimVar com espaço (conforme `SimConnect.h`): "PLANE LATITUDE", "PLANE LONGITUDE", "PLANE ALTITUDE", "AIRSPEED INDICATED", "PLANE HEADING DEGREES TRUE".
- `dwID SIMOBJECT_DATA = 8` (conferido no header).
- DLL nativa resolvida do WinSxS (fallback: cópia para output dir ao lado do EXE).
- Se `SimConnect_Open` retornar `hr != 0` (FSX fechado), fallback automático para `MockSimConnectClient` (dados sintéticos).

**Evidência da sessão S0:**
- Probe 1 (`experiments/spike-s0/probe1-managed/run.log`): `System.IO.FileNotFoundException` — wrapper CLR2 não carrega em .NET 8.
- Probe 2 (`experiments/spike-s0/probe2-native/run.log`): `SimConnect_Open hr=0x00000000`, 30 amostras com 5 doubles finitos.

**Referência:** ADR-006 (`docs/01-arquitetura/adrs/ADR-006-transporte-simconnect.md`).

### Detalhe — L-S2-1 (Cadência 2Hz)

**Descrição:** O `SIMCONNECT_PERIOD_SECOND` entrega 1 Hz. Para 2 Hz exato, seria necessário um timer customizado chamando `SimConnect_RequestDataOnSimObject` com `SIMCONNECT_PERIOD_ONCE` a cada 500 ms.

**Decisão (Onda 1):** Mantido `SIMCONNECT_PERIOD_SECOND` (1 Hz) para o spike de realidade. A taxa de publicação no WebSocket é controlada pelo `Publisher` (--rate, padrão 2 Hz), que faz polling do buffer de amostras. Se houver apenas 1 amostra por segundo, o Publisher repete a última amostra conhecida no próximo tick (ou aguarda a nova). Isso é aceitável para a Onda 1; a cadência exata de 2 Hz do SimConnect fica para a Onda 2.

**Status:** 🟡 Em validação — verificar se 1 Hz de SimConnect + 2 Hz de publicação WS é suficiente para o uso pretendido.

### Lacunas detectadas na S0

| ID | Lacuna | Status |
|---|---|---|
| L-S0-1 | Caminho exato da DLL nativa no host | Resolvido: `C:\Windows\WinSxS\Fusion\x86_microsoft.flightsimulator.simconnect_67c7c14424d61b5b_none_7a98ffdea9fe1e16\10.0\10.0.61259.0\SimConnect.dll` |
| L-S0-2 | Controle negativo (FSX fechado → Open hr != 0) | Resolvido na implementação: `SimConnectClient` lança `SimConnectException` quando `hr != 0`; `Program.cs` faz fallback para `MockSimConnectClient`. |

### Correções de contrato (Onda 1)

| Item | Antes | Depois | Motivo |
|---|---|---|---|
| `alert_level` (vas.metrics) | `"ok"`, `"warn"`, `"critical"` | `"normal"`, `"warning"`, `"critical"` | Schema `vas.metrics.v1.json` enum exige esses valores |
