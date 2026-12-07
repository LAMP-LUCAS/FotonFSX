# Rollback — Companion HUD

Procedimento de reversão das mudanças do HUD. Cada onda é um commit isolado na
branch `feat/companion-hud-<onda>`; o rollback canônico é `git revert` do commit
da onda, nunca `reset --hard` no repositório compartilhado.

## 1. Escopo da onda 0 (`o0` — fundação M0.1–M0.4)

Arquivos introduzidos/alterados pela `o0`:

- `packages/companion-hud/js/core/validators.js` — espelho dos 7 contratos +
  `contracts/ortho.basemap.json`; valida envelope, tópico e proveniência.
- `packages/companion-hud/js/core/store.js` — store central com validação antes
  de gravar, dirty flags, histórico (60) e teto de tráfego (200).
- `packages/companion-hud/js/core/transport.js` — adaptador único sobre
  `HUD_WS`, proveniência `SIM | LIVE | OFFLINE` e fallback local.
- `packages/companion-hud/js/core/loop.js` — único `requestAnimationFrame`,
  pausa em `visibilitychange`, métricas fps/p95/dropped/FCP/TTI e `perf-lite`.
- `packages/companion-hud/js/render/space3d.js` — projetor 2D próprio (sem
  three.js) com câmera, cena, ordenação e `drawScene`.
- `packages/companion-hud/js/kneeboard/loader.js` — descoberta de painéis por
  listagem de `js/kneeboard/panels/`, sem exigir edição de `index.html`.
- `packages/companion-hud/index.html` — ordem dos scripts M0 + selo de
  proveniência em `#status`.
- `packages/companion-hud/js/main.js` — seleção de `.status-text`, publicação de
  proveniência e start de transporte/loop.
- `packages/companion-hud/css/style.css` — estilos do selo e do modo
  `body.perf-lite`.
- `packages/companion-hud/tests/unit/core.test.mjs` — testes dos módulos M0.
- `packages/companion-hud/tests/bundle-size.mjs` — gate de 200 KiB gzip.
- `packages/companion-hud/tests/contrast.mjs` — gate WCAG 4.5:1 / 3:1.
- `packages/companion-hud/tests/e2e/test_hud_visual_f1.py` — captura
  DESCONECTADO isolada da porta 9001 real.
- `packages/companion-hud/docs/screenshots/**` — capturas antes/depois.
- `docs/rollback.md`, `docs/02-modulos/companion-hud*.md` — documentação.

Não pertencem à `o0`: `justfile`, `scripts/**`, `docs/adr/**`, `README.md`,
`js/endpoint.js`, `js/endpoint.runtime.js`, contratos em `contracts/**` e
quaisquer arquivos de painel em `js/kneeboard/panels/**`.

## 2. Reversão canônica

```powershell
cd L:\LABORATORIO\foton-companion-o0
git status --porcelain          # deve estar limpo antes do revert
git log --oneline -1            # confirme o commit da o0 (mensagem "o0:")
git revert --no-edit <hash-o0>
```

Se a onda seguinte já tiver sido mesclada, prefira reverter apenas os arquivos
da `o0` que conflitam:

```powershell
git checkout <hash-o0>^ -- packages/companion-hud/index.html packages/companion-hud/js/main.js packages/companion-hud/css/style.css
git rm -r packages/companion-hud/js/core packages/companion-hud/js/render packages/companion-hud/js/kneeboard/loader.js
git rm packages/companion-hud/tests/bundle-size.mjs packages/companion-hud/tests/contrast.mjs
```

> Os painéis das ondas 1–4 não são removidos por esse revert: eles ficam
> registrados e simplesmente deixam de ser descobertos se `loader.js` sair.

## 3. Reversão parcial segura

- **Só o loader:** remova `<script src="js/kneeboard/loader.js">` do
  `index.html` e os arquivos novos; os painéis já listados no HTML continuam
  funcionando (basemap/weather/traffic/sdr) e os futuros deixam de ser
  descobertos. Nenhum contrato, transporte ou store é afetado.
- **Só o loop:** em `js/main.js`, remova a chamada `loop.start()`. O HUD volta
  ao render anterior, mas mantém transporte/store e o selo de proveniência.
- **Só o selo:** em `index.html`, remova `span.status-provenance` e, em
  `js/main.js`, o seletor `.status-text` volta a `span:last-child`. O badge
  legado (`LIVE`/`REPLAY`/`DESCONECTADO`) nunca foi alterado.

## 4. Verificação pós-rollback

```powershell
just test-hud
just validate
just audit-check
node packages/companion-hud/tests/bundle-size.mjs
node packages/companion-hud/tests/contrast.mjs
git status --porcelain
```

Esperado após reverter a `o0`: 22 testes unitários originais verdes, E2E verde,
`just validate` 7/7 e `just audit-check` 10/10. Se `git status` mostrar
`packages/companion-hud/docs/` como não rastreado, ele foi criado pela `o0` e
pode ser removido junto.

## 5. Motivo e registro

A `o0` é fundação sem escrita no simulador: não abre um segundo WebSocket, não
envia comandos e não altera contratos. Por isso o rollback é de apresentação e
de wiring, sem risco de corromper dados do voo. Registre o motivo em
`docs/lacunas.md` se a reversão for por falha de gate, e atualize o `STATE.md`
pelo orquestrador — lanes não escrevem no hub.
