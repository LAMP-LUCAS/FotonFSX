# ADR-006: Transporte SimConnect — P/Invoke nativo sobre o wrapper CLR2 managed

- **Status:** Rascunho (proposta para a S2)
- **Data:** 2026-12-05
- **Sessão:** S0 — Spike de Realidade SimConnect (Onda 0, timebox 45 min)

## Contexto

INV-001: o transporte SimConnect entre .NET 8 e o FSX:SE não funciona. A hipótese inicial era "DLL errada" ou "assinatura incompatível" na DLL managed `Microsoft.FlightSimulator.SimConnect.dll`. A sessão S0 testou isso com evidência.

## Alternativas avaliadas

### Caminho A — P/Invoke nativo sobre SimConnect.dll (WinSxS side-by-side)

Projeto: `experiments/spike-s0/probe2-native/` (net8.0, win-x86, PlatformTarget x86). Nenhuma referência ao wrapper managed. P/Invoke direto contra a DLL nativa do FSX SDK registrada no WinSxS.

**Evidência — `experiments/spike-s0/probe2-native/run.log`:**

```
[probe2] DLL nativa origem: C:\Windows\WinSxS\Fusion\x86_microsoft.flightsimulator.simconnect_67c7c14424d61b5b_none_7a98ffdea9fe1e16\10.0\10.0.61259.0\SimConnect.dll
[probe2] SimConnect_Open hr=0x00000000 (0)
[probe2] AddToDataDefinition 'PLANE LATITUDE' [degrees] hr=0x00000000 (0)
[probe2] AddToDataDefinition 'PLANE LONGITUDE' [degrees] hr=0x00000000 (0)
[probe2] AddToDataDefinition 'PLANE ALTITUDE' [feet] hr=0x00000000 (0)
[probe2] AddToDataDefinition 'AIRSPEED INDICATED' [knots] hr=0x00000000 (0)
[probe2] AddToDataDefinition 'PLANE HEADING DEGREES TRUE' [degrees] hr=0x00000000 (0)
[probe2] RequestDataOnSimObject hr=0x00000000 (0)
2026-12-05T09:47:23.3136258Z lat=-16,358256 lon=-48,921156 alt=3645,7 ias=0,0 hdg=53,1 finite=True
...
[probe2] amostras coletadas: 30
[probe2] SimConnect_Close hr=0x00000000 (0)
```

- `SimConnect_Open` → `hr=0x00000000` (sucesso)
- 5 `AddToDataDefinition` → todas `hr=0`
- `RequestDataOnSimObject` → `hr=0`
- 30 amostras de `SIMCONNECT_RECV_ID_SIMOBJECT_DATA` (dwID=8), 5 doubles finitos cada
- Coordenadas reais do FSX: lat=-16.358256, lon=-48.921156, alt=3645.7 ft, ias=0.0 kt, hdg=53.1°

### Caminho C — Wrapper managed CLR2 corrigido

Projeto: `experiments/spike-s0/probe1-managed/` (net8.0, win-x86). Referência HintPath para a DLL managed do FSX SDK.

**Evidência — `experiments/spike-s0/probe1-managed/run.log`:**

```
[probe1] FALHA: System.IO.FileNotFoundException: Could not load file or assembly '...\Microsoft.FlightSimulator.SimConnect.dll'. Nao foi possivel encontrar o modulo especificado.
```

- Tipo de exceção: `System.IO.FileNotFoundException` (módulo nativo do assembly misto CLR2 não hospedado em .NET 8)
- Conclusão: o wrapper CLR2 mixed-mode **não carrega** em .NET 8 x86. Caminho managed descartado.

### Caminho B — net48

Não iniciado nesta sessão (regra S0: se ambos falharem, reporta e para; net48 não inicia automaticamente).

## Decisão recomendada

**Caminho A (P/Invoke nativo)** para a S2.

Justificativa:
1. Probe 2 verde: conecta, lê 5 SimVars reais, coordenadas finitas e não nulas.
2. Probe 1 falha: o wrapper CLR2 mixed-mode não hospeda em .NET 8.
3. A DLL nativa já está registrada no host (WinSxS side-by-side, assembly `Microsoft.FlightSimulator.SimConnect` v10.0.61259.0, x86) — não há necessidade de copiar DLL para a raiz do FSX.
4. Os nomes de Datum usam espaços (ex.: `"PLANE LATITUDE"`, `"AIRSPEED INDICATED"`) e o tipo `SIMCONNECT_DATATYPE_FLOAT64` (valor 4), conforme o header `SimConnect.h` no disco.

## Causa-raiz do INV-001 (revisada)

Não era "DLL errada". Era:
1. **Estratégia de transporte:** wrapper CLR2 mixed-mode (`Microsoft.FlightSimulator.SimConnect.dll`) não é hospedável pelo .NET 8 runtime.
2. **Dialeto:** nomes de SimVar com espaços, IDs por enum/constante, `dwData` como `object[]` no wrapper managed — o P/Invoke nativo elimina essa camada.

## Consequências

- Positivas: transporte direto, sem camada managed intermediária; funciona em .NET 8 x86; não exige instalação de SimConnect.msi (DLL já está no WinSxS).
- Negativas: P/Invoke manual requer manutenção das assinaturas; todo marshaling de structs é feito à mão (offsets de `dwData` etc.).
- Riscos: a S2 deve validar que as coordenadas impressas acompanham a posição real do avião no FSX (Verificador B) e o controle negativo (FSX fechado → `SimConnect_Open` hr != 0).

## Próximos passos (S2)

- Implementar o transporte P/Invoke nativo no `sim-bridge` (ou substituto) seguindo as assinaturas de `SimConnect.h`.
- Validar com o Verificador B: mover o avião no FSX e confirmar que lat/lon acompanham.
- Executar controle negativo: FSX fechado → `SimConnect_Open` deve retornar `hr != 0`.
