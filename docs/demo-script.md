# Roteiro da Live — Plêiades FSX (Onda 0)

**Evento:** Pré-live da Onda 0 — Consolidação antes da Onda 1  
**Formato:** Stream ao vivo, FSX real conectado via P/Invoke nativo + demonstração de fallback gracioso  
**Duração total:** ~10 minutos + Q&A  
**Tom:** Técnico mas acessível. Evitar jargão desnecessário. Explicar o "porquê" antes do "como".  
**Estado da Onda 0:** verde — INV-001 resolvido via ADR-006 (Caminho A: P/Invoke nativo sobre `SimConnect.dll`).

---

## 1. Abertura (1 min)

**Objetivo:** Apresentar o projeto, o problema e a arquitetura em alto nível.

- Boas-vindas e apresentação do Plêiades FSX: um companion HUD para FSX:SE que isola o acesso ao SDK legado do simulador.
- O problema que resolvemos: o FSX:SE é um processo 32-bit com teto de 4 GiB de espaço de endereçamento (VAS). Voos longos e add-ons pesados aproximam esse teto e causam OOM.
- A solução da Onda 0: um ponte (`sim-bridge`) separado do simulador que lê telemetria via **P/Invoke nativo** contra a `SimConnect.dll` registrada no WinSxS (sem wrapper managed CLR2) e expõe os dados por WebSocket local na porta 9001; um HUD (`companion-hud`) consome esses dados no navegador.
- Transporte: `sim-bridge` (.NET 8 x86) → WebSocket 9001 → `companion-hud` (Python, porta 8080) → navegador. Dois processos independentes.

**Dicas para o streamer:** fale devagar nos primeiros 30 s; mostre a tela do HUD assim que abrir.

---

## 2. Money Shot — Conexão nativa ao FSX em tempo real (3 min)

**Objetivo:** Provar o P/Invoke nativo (ADR-006) — o avião se movendo no FSX e o mapa respondendo em tempo real.

- Abra o FSX:SE e carregue um voo (aeronave no solo ou em voo).
- Inicie o `sim-bridge` em modo live (sem `--replay`): `dotnet run -c Release -p packages/sim-bridge/sim-bridge.csproj -- --rate 2 --ws-port 9001`.
- Confirme no terminal do `sim-bridge`: `SimConnect_Open hr=0x00000000` e as 5 SimVars registradas (`PLANE LATITUDE`, `PLANE LONGITUDE`, `PLANE ALTITUDE`, `AIRSPEED INDICATED`, `PLANE HEADING DEGREES TRUE`).
- Abra `http://localhost:8080` no navegador (companion-hud).
- Confirme o status "Conectado" no canto superior esquerdo.
- Mapa Leaflet: o marcador da aeronave acompanha a posição real do avião no FSX (lat/lon/alt/ias/hdg a 2 Hz), com interpolação suave.
- Telemetria: altitude, IAS (nós) e proa atualizam a cada amostra de `sim.state` (2 Hz).
- O que o espectador deve notar: os dados vêm do **FSX real via P/Invoke nativo**, não de um arquivo gravado. Isso é o contrato `sim.state.v1` no WebSocket 9001.

**Dicas para o streamer:** deixe o HUD rodando 1–2 minutos para o público ver a atualização contínua. Aponte o terminal do `sim-bridge` lado a lado com o mapa.

---

## 3. Caos Controlado — Resiliência do fallback gracioso (2 min)

**Objetivo:** Provar que fechar o FSX não é uma falha, mas demonstra a resiliência do sistema (isolamento + WebSocket 9001 + fallback gracioso).

- Enquanto o HUD exibe os dados ao vivo, feche o FSX:SE propositalmente (clique em X ou `Fechar`).
- Observe o terminal do `sim-bridge`: ele registra a desconexão graciosa (`SIMCONNECT_RECV_ID_QUIT` / `SimConnect_Close`), loga o aviso e dispara o evento `ConnectionLost`.
- O `sim-bridge` encerra o cliente nativo (`SimConnect_Close`) e ativa o **fallback gracioso**: alterna para um leitor seguro (replay de `.jsonl` ou mock sintético) sem travar.
- O que o espectador deve notar: **o WebSocket 9001 nunca cai**. O HUD continua exibindo dados (do fallback) e o mapa se mantém ativo. A publicação de `sim.state` (2 Hz) e `vas.metrics` (1 Hz) segue ininterrupta.
- Reabra o FSX: o `sim-bridge` tenta reconectar automaticamente com backoff exponencial (1s → 30s). Quando o FSX volta, a conexão nativa é restabelecida e o mapa volta a refletir a posição real.

**Dicas para o streamer:** apresente o fechamento do FSX como "caos controlado" planejado. Enfatize: o HUD não congela, o WS 9001 não derruba clientes, o isolamento entre sim-bridge e HUD funciona exatamente como o PRD prevê.

---

## 4. Arquitetura e isolamento (1 min)

**Objetivo:** Reforçar o isolamento entre sim-bridge, WebSocket e HUD.

- Terminal do `sim-bridge`: mostra cada `sim.state` publicado (seq crescente) e cada `vas.metrics`.
- WebSocket na porta 9001 (`ws://localhost:9001/sim`): único publicador, clientes se conectam e recebem envelopes JSON.
- Abra o DevTools do navegador (aba Network → WS) para mostrar as mensagens entrando em tempo real.
- Isolamento: se o HUD der refresh ou cair, o `sim-bridge` continua publicando; se o `sim-bridge` reiniciar, o HUD reconecta sozinho (backoff automático).
- Leitura é estritamente Read-Only: nenhum comando é escrito no FSX (safety-envelope fica para a Onda 1).

---

## 5. Roadmap e lacunas (1 min)

**Objetivo:** Mostrar o que vem depois e ser transparente sobre o que falta.

- Onda 1: `sim-mock`, `vas-guardian`, `radio-svc` (comunicações ATC).
- A lacuna INV-001 está **RESOLVIDA** via ADR-006 (Caminho A, P/Invoke nativo); consta em `docs/lacunas.md` com a evidência do probe S0.
- Transparência técnica: tudo o que está em falta está registrado em `docs/lacunas.md` com plano de mitigação, sem esconder nada da audiência.

**Dicas para o streamer:** não prometa prazos específicos; fale em "ondas".

---

## 6. Q&A (1 min)

**Objetivo:** Responder perguntas da audiência.

- "Por que o wrapper managed do SimConnect não carrega?" → Resposta: é CLR2 mixed-mode, não hospedado pelo .NET 8 (probe 1 falhou com `FileNotFoundException`); por isso adotamos o P/Invoke nativo (ADR-006).
- "E se o FSX fechar durante a demonstração?" → É o Caos Controlado: fallback gracioso, WS 9001 ininterrupto, HUD continua.
- "O HUD funciona sem internet?" → Os tiles do OpenStreetMap precisam de rede; a telemetria funciona offline localmente.
- "Qual o consumo de memória?" → Sim-bridge + HUD ficam bem abaixo do teto de 512 MB da Onda 0 (conforme PRD v2.1).

**Encerramento:** agradecer a audiência, apontar para o repositório e convidar a acompanhar o progresso nas próximas ondas.

---

**Notas de produção (para o streamer):**

- Portas utilizadas: 9001 (WebSocket do sim-bridge), 8080 (companion-hud).
- Arquivo de semente (fallback/replay): `recordings/seed-wave0.jsonl` (gerado a partir de uma execução real de 15 min, ≥ 1800 linhas).
- Modo live (Money Shot): `dotnet run -c Release -p packages/sim-bridge/sim-bridge.csproj -- --rate 2 --ws-port 9001` (sem `--replay`, com FSX aberto).
- Modo replay (sem FSX): `just demo` (sobe HUD + sim-bridge em `--replay recordings/synthetic-source.jsonl`).
- Nenhuma alteração de código após o code freeze (tag `wave0-live`).
