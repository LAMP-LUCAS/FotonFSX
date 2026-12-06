# Módulo: `companion-hud`

- **Status:** Onda 0 (implementação obrigatória) + F0 implantado em `8bd810d` (06/12/2026).
- **Diretório:** `packages/companion-hud/`
- **Stack:** HTML5 + CSS + JavaScript (Leaflet + OpenStreetMap gratuito) servido via Python `http.server` na porta `8080`; runtime próprio `window.FOTON` em `js/core.js`, sem framework e sem bundler.
- **ADRs relacionados:** [ADR-001](../01-arquitetura/adrs/ADR-001-monorepo.md), [ADR-005](../01-arquitetura/adrs/ADR-005-sim-mock-substitui-bridge-na-porta.md).
- **Auditoria de referência:** [`docs/audits/audit-hud-f0-f3.md`](../audits/audit-hud-f0-f3.md).

---

## 1. Responsabilidade Única

Fornecer uma interface web leve, acessível em qualquer dispositivo da rede local (`http://<host>:8080` — tablet, celular, segundo monitor ou TV), exibindo posição da aeronave em mapa, telemetria básica de voo e saúde de memória VAS em tempo real.

## 2. Contratos (Entradas)

- Conecta como cliente WebSocket em `ws://<host>:<porta>/sim` — porta **negociada**, não fixa:
  - `9001` é apenas a preferida. Quando `just up` sobe a stack, `scripts/stack_up.py` escolhe uma porta livre (fallback `9101`/`9102`) e publica:
    - `logs/endpoint.json` — URLs reais, PIDs, modo (`live`/`replay`) e `kneeboard_paths`;
    - `packages/companion-hud/js/endpoint.js` — `window.FOTON_WS_PORT = <porta>`.
  - `js/ws-client.js` lê `window.FOTON_WS_PORT` para `/sim` e `js/kneeboard/feed.js` para `/kneeboard`; sem `just up`, ambos caem no fallback `9001`.
  - O mesmo endpoint vale para modo live e replay. No shutdown, `endpoint.js` é restaurado e `logs/endpoint.json`/`logs/stack.lock` são removidos.
- Consome envelopes [`contracts/event.envelope.v1.json`](../../contracts/event.envelope.v1.json) filtrando por `topic`:
  - **`sim.state`** ([`contracts/sim.state.v1.json`](../../contracts/sim.state.v1.json)): atualiza `lat`, `lon`, `alt_ft`, `ias_kts`, `hdg_deg` e calcula latência (`Date.now() - Date.parse(payload.ts_utc)`).
  - **`vas.metrics`** ([`contracts/vas.metrics.v1.json`](../../contracts/vas.metrics.v1.json)): atualiza barra de progresso VAS (`fsx_vas_bytes` / `4 GiB`), RAM dos serviços (`services_ram_bytes`) e estado visual de alerta.
- **Limite conhecido (`L-W14`):** o envelope v1 não possui `instance_id`. O lock do `just up` resolve apenas duplicidade de launcher; identidade/roteamento por instância seguem em aberto (ver `lacunas.md` §4).

## 3. Runtime FOTON e contrato de componente (F0)

`js/core.js` define a superfície canônica do frontend:

- **Registro e injeção de dependências:** `FOTON.register(name, api)`, `FOTON.get(name)` e `FOTON.use([names], fn)`. Os módulos `ws`, `map`, `vas`, `telemetry` e `feed` registram-se no bootstrap (`js/main.js`); os aliases legados (`HUD_WS`, `HUD_MAP`, `HUD_VAS`, `HUD_KNEEBOARD`) continuam existindo por compatibilidade.
- **Barramento de eventos:** `FOTON.on/off/emit` com eventos `ws:status`, `ws:state` e `ws:vas`; um listener que lança exceção não derruba os demais. Substitui a corrente de callbacks diretos entre módulos.
- **Contrato de componente `view -> render`:** `FOTON.component({ id, computeView, render })` exige `id`, `computeView(ctx)` e `render(view, ctx)`. `computeView` é puro (sem efeito colateral) e devolve `{ status, reason, meta, data }`, com `status` sempre em `ok | degraded | absent` — o mesmo vocabulário visual do kneeboard. `FOTON.normalizeView` garante o contrato antes do render.
- **Ações declarativas:** `data-action` / `data-action-arg` no `index.html` substituem os `bindClick` de `main.js`; `FOTON.bindActions(root)` é idempotente e trata ação não registrada sem quebrar a página.

## 4. Comportamento Visual Obrigatório

1. **Mapa Leaflet + OSM com Interpolação Suave (`A01`):**
   - Como o `sim.state` chega a `2 Hz` (a cada `500 ms`), o marcador da aeronave deve interpolar posição e rotação (`hdg_deg`) suavemente via `requestAnimationFrame` para evitar saltos visuais.
2. **Painel VAS (`A03-monitor`):**
   - Exibe valor em `GiB` e percentual do teto de `4.00 GiB`.
   - **Normal (`< 3.4 GiB`):** barra verde/neutra.
   - **Atenção (`>= 3.4 GiB` / `3_650_722_202` bytes):** barra amarela + badge de alerta.
   - **Crítico (`>= 3.6 GiB` / `3_865_470_566` bytes):** barra vermelha pulsante + aviso visual claro.
3. **Resiliência (`P6`):**
   - Se o WebSocket cair ou ainda não estiver pronto, exibe indicador `Desconectado — reconectando...` e tenta reconectar automaticamente a cada `2 s` sem travar a página.

## 5. Anti-objetivos (O que NÃO faz na Onda 0)

- **NÃO** possui chat de copiloto, controles de rádio, checklists interativos ou envio de comandos ao simulador.
- **NÃO** usa frameworks pesados ou bundlers complexos (mantém orçamento de RAM `<= 512 MB` junto ao bridge).
- **NÃO** faz polling HTTP para telemetria; tudo vem do WebSocket negociado.

## 6. Critérios de Aceite (Onda 0)

- `http://localhost:8080` responde HTTP `200` em `< 2 s`.
- Consome `sim.state.v1` e `vas.metrics.v1` do mesmo WebSocket sem transformador intermediário.
- `A02`: Latência exibida `< 500 ms` (p95).
- `V2-visual`: Crítico visual cego aprova legibilidade do mapa, telemetria e barra VAS (`>= 4/5`). **Pendente** — não executado nesta sessão.
