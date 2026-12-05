# Roteiro da Live — Plêiades FSX (Onda 0)

**Evento:** Pré-live da Onda 0 — Consolidação antes da Onda 1  
**Formato:** Stream ao vivo, modo replay (sem FSX real em cena)  
**Duração total:** ~10 minutos + Q&A  
**Tom:** Técnico mas acessível. Evitar jargão desnecessário. Explicar o "porquê" antes do "como".

---

## 1. Abertura (1 min)

**Objetivo:** Apresentar o projeto, o problema e a arquitetura em alto nível.

- Boas-vindas e apresentação do Plêiades FSX: um companion HUD para FSX:SE que isola o acesso ao SDK legado do simulador.
- O problema que resolvemos: o FSX:SE é um processo 32-bit com teto de 4 GiB de espaço de endereçamento (VAS). Voos longos e add-ons pesados aproximam esse teto e causam OOM.
- A solução da Onda 0: um ponte (`sim-bridge`) separado do simulador que lê telemetria e expõe por WebSocket, e um HUD (`companion-hud`) que consome esses dados no navegador.
- Por que a live usa **modo replay**: o SDK do SimConnect ainda não está integrado (lacuna INV-001, explicada mais adiante). Tudo o que você verá é reproduzido a partir de uma gravação real anterior.

**Dicas para o streamer:** fale devagar nos primeiros 30 s; mostre a tela do HUD assim que abrir.

---

## 2. Demo do HUD (3 min)

**Objetivo:** Mostrar o mapa, a barra VAS verde e a telemetria atualizando ao vivo.

- Abra `http://localhost:8080` no navegador (companion-hud).
- Confirme o status "Conectado" no canto superior esquerdo.
- Mapa Leaflet: o marcador da aeronave aparece sobre OpenStreetMap e se move suavemente (interpolação entre amostras a 2 Hz).
- Telemetria: altitude, IAS (nós) e proa atualizam a cada amostra de `sim.state` (2 Hz).
- Painel VAS: barra verde ("ok") com percentual de uso dos 4 GiB e consumo de RAM dos serviços (sim-bridge + python do HUD).
- O que o espectador deve notar: não há FSX aberto; os dados vêm de um arquivo gravado (`recordings/seed-wave0.jsonl`) sendo replayado pelo `sim-bridge`.

**Dicas para o streamer:** deixe o HUD rodando pelo menos 1–2 minutos para o público ver a atualização contínua sem travar.

---

## 3. Arquitetura (2 min)

**Objetivo:** Explicar o isolamento entre sim-bridge, WebSocket e HUD.

- Terminal do `sim-bridge`: mostra cada `sim.state` publicado (seq crescente) e cada `vas.metrics`.
- WebSocket na porta 9001 (`ws://localhost:9001/sim`): único publicador, clientes se conectam e recebem envelopes JSON.
- Abra o DevTools do navegador (aba Network → WS) para mostrar as mensagens entrando em tempo real.
- Diagrama mental: `sim-bridge` (.NET 8) → WebSocket 9001 → `companion-hud` (Python http.server na 8080) → navegador.
- Isolamento: se o HUD der refresh ou cair, o `sim-bridge` continua publicando; se o `sim-bridge` reiniciar, o HUD reconecta sozinho (backoff automático).

**Dicas para o streamer:** aponte para o terminal e para o DevTools lado a lado; enfatize que os dois processos são independentes.

---

## 4. Roadmap (2 min)

**Objetivo:** Mostrar o que vem depois e ser transparente sobre o que falta.

- Onda 1: `sim-mock` (substitui o MockSimConnectClient por dados mais realistas), `vas-guardian` (monitora VAS e dispara alertas), `radio-svc` (comunicações ATC).
- A lacuna INV-001: a DLL `Microsoft.FlightSimulator.SimConnect.dll` do FSX:SE não bate com as assinaturas do código. Não vamos consertá-la agora — é um problema de engenharia documentado, com plano de mitigação para a Onda 1 (referência ao commit `fe50c7d`).
- Transparência técnica: tudo o que está em falta está registrado em `docs/lacunas.md` com plano de mitigação, sem esconder nada da audiência.

**Dicas para o streamer:** não prometa prazos específicos; fale em "ondas" e em "o que cada onda entrega".

---

## 5. Q&A (2 min)

**Objetivo:** Responder perguntas da audiência.

- Perguntas prováveis: "Por que não mostra o FSX rodando?" → Resposta: modo replay é a escolha da Onda 0; o SDK ainda não integra (INV-001).
- "O HUD funciona sem internet?" → Os tiles do OpenStreetMap precisam de rede; a telemetria funciona offline localmente.
- "Qual o consumo de memória?" → Sim-bridge + HUD ficam bem abaixo do teto de 512 MB da Onda 0 (conforme PRD v2.1).
- "Quando sai a Onda 1?" → Após fechar a lacuna INV-001 e validar o modo replay por 15 minutos estáveis.

**Encerramento:** agradecer a audiência, apontar para o repositório e convidir a acompanhar o progresso nas próximas ondas.

---

**Notas de produção (para o streamer):**
- Portas utilizadas: 9001 (WebSocket do sim-bridge), 8080 (companion-hud).
- Arquivo de semente: `recordings/seed-wave0.jsonl` (gerado a partir de uma execução real de 15 min, ≥ 1800 linhas).
- Nenhuma cena da live mostrará o FSX:SE executando.
