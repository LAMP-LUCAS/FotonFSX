# Companion HUD — Plêiades FSX (Onda 0 + Fase B/C+)

Interface web do módulo `companion-hud`. Exibe posição da aeronave em mapa (Leaflet + OpenStreetMap), telemetria básica de voo e saúde de memória VAS em tempo real. Desde a Fase B/C+, exibe também a **lista completa de fontes externas** com governança, auditoria de payload e configuração (commit base `80707af`).

## Regra de ouro para o usuário
- **Todas as fontes aparecem na HUD:** os 27 fontes declarados em `source-kernel/registry/sources.yaml` (21 ativos + 6 diferidos) têm linha em "Fontes & Saúde", são selecionáveis, abrem detalhe e expõem config/estado/payload/probe.
- **O que não está na HUD não existe:** toda `source_id` do registry tem correspondência na interface.
- Fontes sem runtime (`deferred`/sem endpoint) aparecem com estado honesto (`declarado_sem_runtime` / `auth_required` / `offline`), sem erro e sem dado inventado.

## Pré-requisitos
- Python 3 (para servir os arquivos estáticos)
- `sim-bridge` (ou `sim-mock` em modo replay/mock) rodando e publicando em `ws://localhost:9001/sim`

## Como rodar
1. Inicie o servidor de arquivos estáticos:

   ```sh
   python -m http.server 8080 --directory packages/companion-hud
   ```

2. Abra no navegador:

   ```sh
   http://localhost:8080
   ```

3. O HUD se conecta automaticamente como cliente WebSocket e consome os tópicos `sim.state` e `vas.metrics` (encapsulados em `event.envelope.v1`) sem transformador intermediário.

## Fontes & Saúde (Fase B/C+)
- Lista as **27 fontes** com estado, health/quota, payload e config.
- Clique numa fonte → drill-down:
  - **Contexto:** tipo, capability, licença, proveniência, `latency_class`.
  - **Evidências:** estado, `last_ok`, `last_error`, quota, breaker, `age_s`, `latency_ms`, amostras.
  - **Configuração:** campos do `ui_schema` com label/hint/unidade + "Resetar para padrão do tipo" (restaura defaults do tipo mantendo `instance_id` e `secretRef`).
- **Modal de auditoria de payload:** raw sanitizado + tabela por campo + botão Exportar que gera `.json` com `source_id`.

## Segredos (nunca em claro)
- Segredos são guardados no **vault criptografado** do source-kernel e referenciados por **`secretRef` mascarado**.
- Nenhum segredo aparece em claro na UI, WebSocket, blackbox, logs ou CSV. O HUD mostra apenas "configurado/não configurado".
- Config aplicável: SQLite do kernel + tópicos via relay; edição na HUD; aplicação via env/reload nos serviços; **overwrite por env** tem precedência sobre config local.

## Onda 0 — somente leitura (preservada)
- Nenhum comando ao simulador. Leitura somente.
- O chip "ONDA 0 · SOMENTE LEITURA" permanece visível.

## Estrutura
```
packages/companion-hud/
├── index.html
├── css/
│   └── style.css
├── public/
│   └── vendor/          (Leaflet vendorizado por S3 — sem CDN em runtime)
└── js/
    ├── ws-client.js
    ├── map.js
    ├── vas-panel.js
    └── telemetry.js
```

## Validação (evidência rastreável)
- `node --test packages/companion-hud/tests/unit/{contrast,core,detail,projection,radio,traffic,weather}.test.mjs` → `114/114` PASS.
- `node --check packages/companion-hud/js/shell.js` → exit 0.

## Notas
- Sem CDN externo em runtime: o Leaflet é vendorizado em `public/vendor/` (por S3).
- Divs obrigatórias presentes: `#map`, `#telemetry`, `#vas-panel`, `#status`.
