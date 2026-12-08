# Módulo: `companion-hud`

- **Status:** Onda 0 (implementação obrigatória) + F0 implantado em `8bd810d` (06/12/2026); fundação M0.1–M0.4 entregue pela lane `o0` (06/12/2026).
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

## 7. Fundação M0 (onda `o0`)

A `o0` não adiciona painel novo: prepara o terreno para as ondas 1–4 sem tocar
em `justfile`, `scripts/**`, contratos ou `js/endpoint.js`. Todos os módulos são
UMD (`module.exports` no Node, `window.*` + `FOTON.register` no navegador), de
modo que os testes cobrem o mesmo código que roda no navegador.

| Módulo | Papel |
| --- | --- |
| `js/core/validators.js` | Espelha os 7 `contracts/*.v1.json` + `contracts/ortho.basemap.json`. Valida envelope (`version/topic/source/seq/ts_utc/payload`), payload por tópico e proveniência. |
| `js/core/store.js` | `transport:frame` → validação → store. Quadro inválido é descartado antes de gravar, com `store:rejected`; dirty flags, histórico de 60 amostras e teto de 200 contatos. |
| `js/core/transport.js` | Adaptador único sobre `HUD_WS` (não abre segundo socket). Carimba `SIM | LIVE | OFFLINE`; após 2 s sem relay publica `sim.state` determinístico local marcado `OFFLINE`/`fallback: true`. |
| `js/core/loop.js` | Um único `requestAnimationFrame`; pausa em `visibilitychange`; mede fps, p95, dropped, FCP e TTI; liga `body.perf-lite` quando fps < 48 por 60 amostras. |
| `js/render/space3d.js` | Projetor perspectiva 2D próprio (sem three.js): câmera, `localEnu`, `project`, `projectGeo`, ordenação por profundidade e `drawScene` em canvas 2D. |
| `js/kneeboard/loader.js` | Descobre `js/kneeboard/panels/*.js` lendo a listagem do diretório UMA vez (200 do `python -m http.server`). Não sonda arquivo ausente, então não gera 404/console error. Injeta só o que existe e o que o autor declarar em `window.HUD_PANELS`/`#kneeboard[data-panels]`. |

### Proveniência visível

`#status` mantém o badge legado (`● LIVE` / `◆ REPLAY` / `■ DESCONECTADO`) e
ganha um selo pequeno com `SIM`, `LIVE` ou `OFFLINE`. Os dois vocabulários são
independentes: o badge responde pela conexão; o selo responde pela origem do
dado. A origem granular (`live`, `sim-bridge`) saiu do texto e continua
disponível em `HUD_TRANSPORT.getState()` para diagnóstico.

### Descoberta de painéis (ondas 1–4)

1. A onda cria apenas `js/kneeboard/panels/<id>.js` e chama
   `HUD_KNEEBOARD.registerPanel(...)`.
2. `loader.js` lê a listagem do diretório no `DOMContentLoaded`, injeta o
   script e o registry monta o painel (suporta registro tardio).
3. Nenhuma onda edita `index.html`, `js/main.js`, `css/style.css`,
   `js/core.js` ou `js/core/**`.

Limitação conhecida: se o HUD for servido por um servidor que oculta o índice
do diretório, a descoberta automática não encontra arquivos novos; nesse caso,
declare-os em `window.HUD_PANELS` ou em `#kneeboard[data-panels="a,b"]`. Não há
sondagem por arquivo, portanto nenhum dos dois caminhos produz 404.

### Gates locais

```powershell
node packages/companion-hud/tests/bundle-size.mjs   # <= 200 KiB gzip
node packages/companion-hud/tests/contrast.mjs      # >= 4.5:1 texto / >= 3:1 UI
node --test --experimental-test-coverage packages/companion-hud/tests/unit/*.test.mjs
just test-hud
```

Capturas antes/depois: `packages/companion-hud/docs/screenshots/{before,after}/`
(`hud-ok`, `hud-degraded`, `hud-absent`, `hud-narrow-{768x700,600x800,390x844}`),
geradas com `HUD_CAPTURE_DIR=... pytest ...::test_capture_three_states`. O estado
`absent` isola a porta 9001 real (`FOTON_WS_PORT=9999`) para a captura ficar
determinística mesmo com uma sim-bridge no ar.

Rollback: [`docs/rollback.md`](../rollback.md).


## 8. Shell Onda 0 — Paridade Mockup + Drill-down (atualização 2026-12-07)

**Referência visual:** mockups/mockup_CompanionHUD_2026-12-06_01.html (FotonFSX Companion HUD v0.3 · Onda 0).

### Layout (paridade estrutural)
- **Topbar (Contexto):** marca FotonFSX/Onda 0, toggles de painéis L/R, tabs Mapa/Perfil/3D, central de alertas (badge), pílula de conexão (modo+latência), pílula VAS, relógio UTC, Configurações/Diagnóstico, Ajuda.
- **Layer bar:** Rota / Clima / Vento / Tráfego / Aerovias / Seguir.
- **Sidebar esquerda (Evidências):** Plano de Voo (slot; aguarda lightplan.state — sem dado fabricado), Aeronave (peso/combustível/CG/trim/endurance), Clima (cards METAR/weather.state).
- **Sidebar direita (Evidências/Detalhes):** Camadas + lista de tráfego (ordenação dist/alt/callsign) e modo Selecionado (abas Voo/Clima/Rádio) com drill-down da aeronave.
- **Drawer analítico (Evidências):** Aviônicos / Perfil Vertical / 3D Airspace / Gráficos; colapsável com mini-resumo ALT/IAS/VAS.
- **Overlays:** coordenadas/escala, chip "ONDA 0 · SOMENTE LEITURA", toasts, popovers (alertas/config), modais (gráfico/help).

### Drill-down obrigatório (Contexto > Evidências > Detalhes)
| Nível | Superfície | Blind features / estados expostos |
|---|---|---|
| Contexto | Topbar/pills/chips | conexão (modo/proveniência/latência), VAS nível, alertas não reconhecidos, UTC, readonly Onda 0, follow/camadas |
| Evidências | Sidebars + drawer + lista/cards | sim.state (ALT/IAS/HDG/VS/GS/pos), VAS/serviços, weather cards, traffic lista/contagem/tendência, perfil/gráficos, estado de camadas, stale por fatia |
| Detalhes | Popovers/modais/selecionado | diagnóstico (transport/store/loop fps-drop/fcp/tti, frames válidos/inválidos, latência p95, stale, sessão), blackbox export .jsonl, alert ACK/histerese VAS, detalhe aeronave (Voo/Clima/Rádio), export CSV/JSON gráfico, help/atalhos, config (movimento/contraste/trilhas/rótulos/fonte/reconectar) |

### Mapeamento de blind features (expostas)
- **HUD_LOOP.getMetrics()**: fps, p95FrameMs, droppedPct, fcpMs, ttiMs, perfLite/paused → Diagnóstico.
- **HUD_STORE.getStats()**: accepted/rejected/lastReject/byTopic → Diagnóstico.
- **HUD_TRANSPORT.getState()/getMetrics()**: mode/provenance/fallback/reason/latencyP95Ms/frames/fallbackTicks → pílula conexão + Diagnóstico.
- **VAS**: gib/bytes/serviços/alert_level/histerese 3.4/3.6 → pílula VAS + Aviônicos + Alertas.
- **Weather/Traffic/Radio engines**: stale/degraded/reason/source/count/campos → cards/listas/detalhe selecionado.
- **Config local**: persistida (prefs) → popover Configurações.
- **Blackbox**: gravação/export .jsonl/limpeza → Configurações/Diagnóstico.

### Limitações declaradas
- lightplan.state não existe no backend atual: UI mostra slot "ausente/aguardando fonte" (sem dado fabricado).
- Vento/Aerovias: camadas/slots preparados; exibem indisponível até haver fonte real.
- Onda 0 permanece somente leitura (rádio com cadeado).

### Evidência de validação (2026-12-07)
- 
ode --test packages/companion-hud/tests/unit/{contrast,core,detail,projection,radio,traffic,weather}.test.mjs → PASS 114/114 (baseline e pós-mudança).
- git status --porcelain registrado antes/depois no hub da execução.

---

## 9. Governança de fontes (Fase B/C+) — integração no HUD

**Status:** entregue na Fase B/C+ (commit base `80707af`, 2026-12-07; documentação atualizada 2026-12-08, Lane D). Paridade Onda 0 preservada: o HUD permanece **somente leitura em relação ao simulador** (nenhum comando ao simulador; rádio com cadeado).

### 9.1 Todas as fontes aparecem no HUD
- Os **27 fontes** declarados em `source-kernel/registry/sources.yaml` (21 ativos + 6 diferidos) aparecem em "Fontes & Saúde".
- O que não está no HUD não existe: toda `source_id` do registry tem linha, é selecionável, abre detalhe e expõe config/estado/payload/probe.
- Fontes `deferred`/sem runtime aparecem com estado honesto (`declarado_sem_runtime`), sem erro e sem dado inventado.

### 9.2 Drill-down (Contexto > Evidências > Config)
- **Contexto:** tipo, capability, licença, proveniência, `latency_class`.
- **Evidências:** estado (`ok | degraded | stale | exhausted | auth_required | error | circuit_open | declarado_sem_runtime | offline`), `last_ok`, `last_error`, quota, breaker, `age_s`, `latency_ms`, amostras.
- **Configuração:** campos do `ui_schema` com label/hint/unidade; "Resetar para padrão do tipo" restaura `instance.params = deepClone(type.defaults)` mantendo `instance_id` e `secretRef`; segredo nunca exibido (apenas "configurado/não configurado").

### 9.3 Config local vs aplicação runtime (Fase B/C)
- **Config local (HUD):** edição dos params da instância via drill-down; persistida no SQLite do kernel.
- **Aplicação runtime:** config aplicada via tópicos relay/env nos serviços Python; **overwrite por env** tem precedência sobre config local.
- Reset por tipo não apaga runtime histórico; revalida.

### 9.4 Modal de auditoria de payload
- Raw sanitizado + tabela por campo + botão Exportar que gera `.json` com `source_id`.
- Proveniência explícita (`source, latency_class, age_s, license, quality`).
- Segredos via `secretRef` mascarado; nunca em claro na UI/WS/blackbox/CSV.

### 9.5 Probe com estado explícito
- Probe real read-only por instância (timeout/budget); resultado com estado explícito; **sem chamada externa real em modo `offline`**.
- Reset por tipo disponível.

### 9.6 Estados honestos (sem dado inventado)
- `declarado_sem_runtime`: fonte sem runtime/endpoint — aparece no HUD, sem erro, sem dado fabricado.
- `auth_required`: credencial ausente (`secretRef` não configurado).
- `exhausted`: quota esgotada (com `reset_at`).
- `stale`: dado antigo em cache — nunca fabricar dado.
- `offline`: modo sem rede — probe não chama endpoint externo.

### 9.7 Paridade Onda 0 preservada
- Nenhum comando ao simulador; leitura somente.
- `sim.state`/`vas.metrics` via WebSocket negociado (mesma porta publicada por `scripts/stack_up.py`).
- Chip "ONDA 0 · SOMENTE LEITURA" mantido.
- Regressão: 114/114 testes unitários HUD preservados.
