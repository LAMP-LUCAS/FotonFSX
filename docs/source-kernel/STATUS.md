# STATUS - source-kernel + integração HUD (2026-12-07)

## Feito (validado)

### Correção do bug real (T3: "tráfego e source-kernel")
- Causa: source-kernel não publicava payload de domínio `traffic.state`/`weather.state` (só `sources.health`); contratos/validators restringiam `source` a enums antigos; adapter Open-Meteo com interface incompatível; mapeamento METAR lia campos errados.
- Fix:
  - `source-kernel/src/publish.mjs`: publica `traffic.state` e `weather.state` (mapeados aos contratos) + `sources.health/quota.event`; emite baseline honesto de todas as fontes do registry (auth-required/offline/degraded + razão).
  - `source-kernel/src/adapters/openmeteo.mjs`: fallback wx sem chave (interface `fetchNormalize/probe`).
  - `contracts/traffic.state.v1.json` e `contracts/weather.state.v1.json`: enums de `source` estendidos (compatível, proveniência honesta).
  - `packages/companion-hud/js/core/validators.js`: enums alinhados.
  - `packages/ws-relay/relay.py`: aceita/roteia `sources.health` e `quota.event`.
- Evidência (smoke real, relay temp + `node src/publish.mjs --once`):
  - `traffic.vectors true adsbfi (37)` / `wx.observation true openmeteo-current`
  - relay `/health`: `weather.state:3, traffic.state:3, sources.health:9, quota.event:0` (aceitos).

### HUD reflete fontes
- `packages/companion-hud/js/kneeboard/feed.js`: reconhece `sources.health/quota.event`; guarda por `source_id` (`getAll`).
- `packages/companion-hud/js/kneeboard/panels/sources.js`: painel "Fontes (source-kernel)" (estado/cadeia/ativo/latência/cota/cache/razão; ordena problemas; CTA BYOK quando `auth-required`).
- `packages/companion-hud/js/ws-client.js`: mantém `/sim` por compat; handlers de `sources.health/quota.event` no bus (inofensivos). Kneeboard feed conecta em `/kneeboard` (relay agrega todos os tópicos em path desconhecido) — caminho usado pelo painel.
- `packages/companion-hud/index.html`: inclui o painel.

### Glassmorphism (conceito do mock aplicado ao HUD real)
- `packages/companion-hud/css/style.css`: tokens vidro (gradiente, blur 28px saturate 150%, borda/highlight, sombra, radius 16, fundo radial/atmosfera) alinhados ao mock.
- `packages/companion-hud/css/kneeboard.css`: cards em vidro.
- Nota: estrutura do mock não foi copiada pixel-a-pixel para evitar regressão; o sistema visual/forma-função foi aplicado.

### Source-kernel Fase A + C parcial (real)
- `source-kernel/` (Node ESM): registry SSOT, kernel (cache/quota/breaker/coalesce/SWR/proveniência/failover), normalize, adapters adsbfi/awc-metar/openmeteo, publish runner, registry-lint/secret-scan, testes.
- Contratos: `contracts/sources.health.v1.json`, `contracts/quota.event.v1.json` (+ examples).

## Verificação (executada)
- `python scripts/validate_contracts.py` -> OK (9 pares).
- `cd source-kernel && node --test tests/*.test.mjs` -> 17/17 pass.
- `node source-kernel/scripts/registry-lint.mjs` -> OK (21 fontes, 10 capabilities).
- `node source-kernel/scripts/secret-scan.mjs` -> OK.
- `python -m pytest packages/ws-relay/tests -q` -> 7 passed.
- `just test-hud` (unit) -> 114/114 pass.
- `just test-hud` (e2e, este estado): **8 passed, 9 skipped, 7 failed**. Falhas: `test_hud_radio_e2e.py` (4, visual states ON/IDLE/DEG/STBY) e `test_hud_visual_f1.py` (3, narrow viewports). `test_hud_detail_e2e.py` (incl. BRG/NM) PASSA. As falhas restantes são de layout/radio visual (pré-existentes/escopo o3), não da integração de fontes.

## Em andamento / próximo passo imediato
1. Corrigir falhas E2E de layout/radio (F1 narrow + radio visual states) no HUD principal (ou no worktree o3, conforme gate).
2. Atuar no worktree o3 (`L:\LABORATORIO\foton-companion-o3`, `feat/companion-hud-o3`, gate A vermelho 24 falhas conhecido) para zerar gate e mergear.
3. o4 após o3 (sequencial).

## Pendente (não feito / honesto)
- **Fase B (BYOK/vault)**: painel mostra `auth-required` + CTA; falta cofre local + UI salvar/testar chave (sem vazar segredo) + remediação ponta-a-ponta.
- **Fase C (cadeias completas)**: failover+openmeteo ok; faltam adapters/probes complementares (airplanes-live/opensky/dump1090/checkwx etc.) e wiring por cadeia.
- **Fase D (imagery/tiles/cache SWR)**: não ligado (rainviewer/GIBS/terrain/Earth Search).
- **Fase E (SDR)**: não implementado (depende hardware).
- **o3/o4**: o3 não mergeado; o4 não iniciado.
- **T3**: gate humano; não declarado aprovado.
- `mockups/` não commitado. Nada commitado.

## Como rodar/validar
- Stack: `just up` (HUD 8180, relay 9001/9003).
- Publicar fontes: `cd source-kernel; $env:FOTON_INGEST_URL='http://127.0.0.1:9003'; npm run kernel:once` (ou `kernel:run`).
- Saúde ingest: `Invoke-RestMethod http://127.0.0.1:9003/health`.
- Testes: `python scripts/validate_contracts.py`; `cd source-kernel && node --test tests/*.test.mjs && node scripts/registry-lint.mjs && node scripts/secret-scan.mjs`; `just test-hud`.

## Diagnóstico o3 (worktree L:\LABORATORIO\foton-companion-o3, feat/companion-hud-o3)
- Gate e2e (rodado): **19 failed, 1 passed, 10 skipped**.
- Falhas: detail (JS error `Cannot read properties of undefined (reading 'clock')`), map (1), radio visual (4), replay (5: load/seek/play-pause/compare/absent), visual F1 (7), legend (1).
- Conclusão: o3 tem regressões próprias (replay/clock + layout/map), não apenas as 7 do main. Não mergeado. Requer correção no worktree o3, gate A verde, review cega, depois merge.

## o4
- Não iniciado (bloqueado por o3).

## B-E (source-kernel)
- B: auth-required/CTA BYOK sinalizado; falta cofre local + UI salvar/testar chave.
- C: failover + adsbfi + openmeteo funcionando; faltam adapters/probes da cadeia completa.
- D: imagery/tiles não ligado.
- E: SDR não implementado.
