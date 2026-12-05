# Registro de Lacunas — Plêiades FSX (Onda 0)

> Espelho de rastreamento da lacuna técnica aberta na Onda 0.
> O registro principal permanece em `lacunas.md` (raiz do repositório).

| ID | Lacuna | Impacto | Quando / Quem resolve | Status |
|---|---|---|---|---|
| **INV-001** | Incompatibilidade DLL SimConnect SDK FSX:SE | Alta | Onda 0 (spike) / Onda 1 (implementação) | 🟡 Em resolução via ADR-006 |

### Detalhe — INV-001

**Descrição:** O transporte SimConnect entre .NET 8 e o FSX:SE não funciona. Não é "DLL errada". A causa-raiz é dupla:

1. **Estratégia de transporte:** o wrapper CLR2 mixed-mode `Microsoft.FlightSimulator.SimConnect.dll` (SDK do FSX:SE) não é hospedado pelo runtime .NET 8. Probe 1 (managed) falha com `System.IO.FileNotFoundException` — o assembly misto não carrega.
2. **Dialeto:** mesmo que o wrapper carregasse, as assinaturas do managed (`SimConnect(string, nint, uint, WaitHandle, uint)`, `AddToDataDefinition` com `System.Enum`, `dwData` como `object[]`) não batem com o uso em `SimConnectClient.cs`.

**Evidência da sessão S0:**

- Probe 1 (`experiments/spike-s0/probe1-managed/run.log`):
  ```
  [probe1] FALHA: System.IO.FileNotFoundException: Could not load file or assembly '...\Microsoft.FlightSimulator.SimConnect.dll'. Nao foi possivel encontrar o modulo especificado.
  ```
- Probe 2 (`experiments/spike-s0/probe2-native/run.log`):
  ```
  [probe2] SimConnect_Open hr=0x00000000 (0)
  ...
  2026-12-05T09:47:23.3136258Z lat=-16,358256 lon=-48,921156 alt=3645,7 ias=0,0 hdg=53,1 finite=True
  ...
  [probe2] amostras coletadas: 30
  ```

**Decisão (ADR-006):** Caminho A — P/Invoke nativo sobre `SimConnect.dll` (WinSxS side-by-side) para a S2.

**Plano de mitigação:**
- S2: implementar transporte P/Invoke nativo conforme `SimConnect.h` (assinações `__stdcall`, `CharSet.Ansi`, `SIMCONNECT_DATATYPE_FLOAT64=4`, `SIMCONNECT_PERIOD_SECOND=4`, `SIMCONNECT_RECV_ID_SIMOBJECT_DATA=8`).
- S2: validar com Verificador B (coordenadas acompanham o avião em movimento) e controle negativo (FSX fechado → `hr != 0`).

**Referência:** ADR-006 (`docs/01-arquitetura/adrs/ADR-006-transporte-simconnect.md`); logs dos probes em `experiments/spike-s0/probe{1,2}-native/run.log`.

### Lacunas detectadas na S0

| ID | Lacuna | Status |
|---|---|---|
| L-S0-1 | Caminho exato da DLL nativa no host | Resolvido: `C:\Windows\WinSxS\Fusion\x86_microsoft.flightsimulator.simconnect_67c7c14424d61b5b_none_7a98ffdea9fe1e16\10.0\10.0.61259.0\SimConnect.dll` |
| L-S0-2 | Controle negativo (FSX fechado → Open hr != 0) | Não executado: FSX em uso pelo operador durante a S0; pendente para a S2 |
