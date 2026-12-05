# Registro de Lacunas — Plêiades FSX (Onda 0)

> Espelho de rastreamento da lacuna técnica aberta na Onda 0.
> O registro principal permanece em `lacunas.md` (raiz do repositório).

| ID | Lacuna | Impacto | Quando / Quem resolve | Status |
|---|---|---|---|---|
| **INV-001** | Incompatibilidade DLL SimConnect SDK FSX:SE | Alta | Onda 1 | 🟡 Aberta |

### Detalhe — INV-001

**Descrição:** O construtor `SimConnect(string, nint, uint, WaitHandle, uint)` e o método `AddToDataDefinition` com parâmetros de tipo `System.Enum` da DLL `Microsoft.FlightSimulator.SimConnect.dll` (SDK do FSX:SE) não são compatíveis com as assinaturas usadas em `SimConnectClient.cs`. Com `SIMCONNECT_AVAILABLE` definido, o `sim-bridge` não compila.

**Por que não é corrigido nesta sessão:** regra da sessão — nenhuma correção da DLL `Microsoft.FlightSimulator.SimConnect.dll` será tentada na Onda 0; nenhuma alteração de assinatura em `SimConnectClient.cs` além de `fe50c7d`.

**Caminho da Onda 0 (fallback):** `MockSimConnectClient` via ramo `#else` de `Program.cs` (modo replay / sem FSX), totalmente funcional para a live.

**Plano de mitigação (Onda 1):**
- Assinar o construtor `SimConnect(string, nint, uint, WaitHandle, uint)` (incluindo o parâmetro `ConfigIndex`).
- Assinar `AddToDataDefinition` com `System.Enum` nos parâmetros correspondentes.
- Obter a DLL de referência do P3D v4 ou de uma instalação boxed original do FSX.
- Validar a compilação com `SIMCONNECT_AVAILABLE` antes de ativar o modo live.

**Referência:** relatório do commit `fe50c7d`.
