# Módulo: `companion-hud`

- **Status:** Onda 0 (Implementação obrigatória)
- **Diretório:** `packages/companion-hud/`
- **Stack:** HTML5 + CSS + JavaScript (Leaflet + OpenStreetMap gratuito) servido via Python `http.server` na porta `8080`.
- **ADRs relacionados:** [ADR-001](../01-arquitetura/adrs/ADR-001-monorepo.md), [ADR-005](../01-arquitetura/adrs/ADR-005-sim-mock-substitui-bridge-na-porta.md).

---

## 1. Responsabilidade Única

Fornecer uma interface web leve, acessível em qualquer dispositivo da rede local (`http://<host>:8080` — tablet, celular, segundo monitor ou TV), exibindo posição da aeronave em mapa, telemetria básica de voo e saúde de memória VAS em tempo real.

## 2. Contratos (Entradas)

- Conecta como cliente WebSocket em `ws://<host>:<porta>/sim` — porta `9001` por padrão, negociada por `js/endpoint.js` quando a stack sobe via `just up` (mesmo endpoint para modo live e modo replay).
- Consome envelopes [`contracts/event.envelope.v1.json`](../../contracts/event.envelope.v1.json) filtrando por `topic`:
  - **`sim.state`** ([`contracts/sim.state.v1.json`](../../contracts/sim.state.v1.json)): atualiza `lat`, `lon`, `alt_ft`, `ias_kts`, `hdg_deg` e calcula latência (`Date.now() - Date.parse(payload.ts_utc)`).
  - **`vas.metrics`** ([`contracts/vas.metrics.v1.json`](../../contracts/vas.metrics.v1.json)): atualiza barra de progresso VAS (`fsx_vas_bytes` / `4 GiB`), RAM dos serviços (`services_ram_bytes`) e estado visual de alerta.

## 3. Comportamento Visual Obrigatório

1. **Mapa Leaflet + OSM com Interpolação Suave (`A01`):**
   - Como o `sim.state` chega a `2 Hz` (a cada `500 ms`), o marcador da aeronave deve interpolar posição e rotação (`hdg_deg`) suavemente via `requestAnimationFrame` para evitar saltos visuais.
2. **Painel VAS (`A03-monitor`):**
   - Exibe valor em `GiB` e percentual do teto de `4.00 GiB`.
   - **Normal (`< 3.4 GiB`):** barra verde/neutra.
   - **Atenção (`>= 3.4 GiB` / `3_650_722_202` bytes):** barra amarela + badge de alerta.
   - **Crítico (`>= 3.6 GiB` / `3_865_470_566` bytes):** barra vermelha pulsante + aviso visual claro.
3. **Resiliência (`P6`):**
   - Se o WebSocket cair ou ainda não estiver pronto, exibe indicador `Desconectado — reconectando...` e tenta reconectar automaticamente a cada `2 s` sem travar a página.

## 4. Anti-objetivos (O que NÃO faz na Onda 0)

- **NÃO** possui chat de copiloto, controles de rádio, checklists interativos ou envio de comandos ao simulador.
- **NÃO** usa frameworks pesados ou bundlers complexos (mantém orçamento de RAM `<= 512 MB` junto ao bridge).
- **NÃO** faz polling HTTP para telemetria; tudo vem do WebSocket `9001`.

## 5. Critérios de Aceite (Onda 0)

- `http://localhost:8080` responde HTTP `200` em `< 2 s`.
- Consome `sim.state.v1` e `vas.metrics.v1` do mesmo WebSocket sem transformador intermediário.
- `A02`: Latência exibida `< 500 ms` (p95).
- `V2-visual`: Crítico visual cego aprova legibilidade do mapa, telemetria e barra VAS (`>= 4/5`).
