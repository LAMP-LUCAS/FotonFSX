# Auditoria — HUD F0–F3 (fecho documental)

**Repositório (worktree):** `L:\LABORATORIO\foton-hud-f3`
**Branch:** `docs/hud-f3-fecho`
**Baseline:** `8bd810d` (`feat(hud): estabelece espinha dorsal F0 do frontend`)
**Data:** 06/12/2026
**Executor:** lane F3 (processo headless `opencode run`), sem subagente interativo
**Escopo:** reconciliação documental (`waves.md`, `lacunas.md`, `companion-hud.md`) e este relatório. Nenhum arquivo de código, contrato, `justfile` ou `scripts/**` foi alterado.
**Restrição respeitada:** nenhuma escrita em `L:\LABORATORIO\FotonFSX`; nenhum arquivo de posse de F1/F2 tocado; `STATE.md` do hub não foi alterado.

> **Aviso de honestidade:** este relatório **não** declara `T3` aprovado, crítico visual cego aprovado, nem merge das lanes F1/F2. F1 e F2 estavam em `MILESTONE` no hub no momento desta auditoria.

---

## 1. Evidência de git (executada no worktree)

```
$ git status --short --branch
## docs/hud-f3-fecho

$ git log --oneline -3
8bd810d feat(hud): estabelece espinha dorsal F0 do frontend
3d0b582 feat(stack): adiciona just up ordenado, seguro e com endpoint negociado
111dfab test(hud): adiciona testes unitarios de projecao e E2E Playwright para controles do mapa

$ git tag -l
wave-0
wave0-live

$ git show --no-patch --format="%H%n%D%n%ci%n%s" wave-0
5a717408a334ddafbca22b3d987cf0f9ce6590f2
tag: wave-0
2026-12-05 17:01:43 -0300
docs(fatia1): registra L-W10 fechado, L-W13 porteiro de portas, L-W14 idempotencia/multi-instancia

$ git ls-remote --tags origin
a2b0ac4a665f4a40ee580feee0d38b331bfcf7a1  refs/tags/wave-0
5a717408a334ddafbca22b3d987cf0f9ce6590f2  refs/tags/wave-0^{}
80aa3e1c4b89e7d1d90ada556ece45f14738ae05  refs/tags/wave0-live
64f88ff824c6a50d9c528b2c3d08f4021bbda5ef  refs/tags/wave0-live^{}

$ git ls-remote origin refs/heads/main
8bd810dace5b2444ec9fd2a48e2d67c4c00c44d2  refs/heads/main
```

**Conclusão:** `origin/main = 8bd810d`; a tag anotada `wave-0` (objeto `a2b0ac4`) resolve para `5a71740` e está publicada. A tag **não** cobre `3d0b582` (`just up`) nem `8bd810d` (F0), que vieram depois. Isso corrige o texto anterior de `waves.md`, que marcava tag/push como pendentes.

## 2. Escopo do diff da lane

Arquivos de posse exclusiva desta lane:

1. `docs/04-desenvolvimento/waves.md`
2. `lacunas.md`
3. `docs/02-modulos/companion-hud.md`
4. `docs/audits/audit-hud-f0-f3.md` (este arquivo)

A verificação final `git diff 8bd810d...HEAD --name-only` é executada após o commit da lane e reproduzida literalmente em `HANDOFF.md`. Antes do commit, `git diff --stat` estava vazio (worktree limpo, incluindo `packages/companion-hud/js/endpoint.js` restaurado pelo shutdown da stack).

## 3. Gates executados (saídas literais)

### 3.1 `just validate`

```
OK   [event.envelope.v1.json] <- event.envelope.v1.example.json
OK   [radio.adapter.v1.json] <- radio.adapter.v1.example.json
OK   [sdr.monitor.v1.json] <- sdr.monitor.v1.example.json
OK   [sim.state.v1.json] <- sim.state.v1.example.json
OK   [traffic.state.v1.json] <- traffic.state.v1.example.json
OK   [vas.metrics.v1.json] <- vas.metrics.v1.example.json
OK   [weather.state.v1.json] <- weather.state.v1.example.json

OK - 7 pares validados
```

### 3.2 `just audit-check`

```
MS-event.envelope.v1 ... PASS
MS-radio.adapter.v1 ... PASS
MS-sdr.monitor.v1 ... PASS
MS-sim.state.v1 ... PASS
MS-traffic.state.v1 ... PASS
MS-vas.metrics.v1 ... PASS
MS-weather.state.v1 ... PASS
C06 additionalProperties:false no nivel raiz (radio.adapter.v1) PASS
C07 sim.state.hdg_deg no intervalo [0,360) PASS
C09 radio.adapter adapter_type + enum 'mumble' PASS

OK - 10 item(es) validados, 0 falha(s).
```

### 3.3 `just wave-check`

```
[wave_check] OK seed seed-wave0.jsonl
[wave_check] OK contrato event.envelope.v1.json
[wave_check] OK contrato radio.adapter.v1.json
[wave_check] OK contrato sdr.monitor.v1.json
[wave_check] OK contrato sim.state.v1.json
[wave_check] OK contrato traffic.state.v1.json
[wave_check] OK contrato vas.metrics.v1.json
[wave_check] OK contrato weather.state.v1.json

[wave_check] OK - 1 seed(s) + 7 contrato(s) integro(s).
```

### 3.4 `just test-hud`

```
# tests 9
# pass 9
# fail 0
...
packages/companion-hud/tests/e2e/test_hud_map_e2e.py::test_hud_map_controls_layout_and_integration PASSED [100%]
1 passed in 6.07s
```

Os 9 testes Node cobrem o runtime FOTON (`core.test.mjs`: registro/DI, barramento com listener falho, contrato `view -> render`, `normalizeView`, `bindActions`, `ready`) e a projeção Web Mercator (`projection.test.mjs`).

## 4. Evidência de `L-W13` — `just up` e porta negociada

Comando executado no worktree em 06/12/2026 (equivalente a `just up-replay`, invocado direto para captura controlada):

```
python scripts/stack_up.py --replay recordings/seed-wave0.jsonl --keep-existing
```

Trecho literal da saída:

```
[up] STEP    1/6 PREFLIGHT - ambiente, contratos e binario
[up] OK      dependencias Python: aiohttp, jsonschema, websockets, requests
[up] OK      contratos validados (validate_contracts.py)
[up] WARN    sim-bridge.exe ausente - compilando (Release/x86)...
[up] OK      sim-bridge compilado
[up] STEP    2/6 LOCK + PORTEIRO - instancia unica e portas
[up] OK      lock adquirido; portas verificadas: sim-bridge=9002, ws-relay=9001, ingest=9003, companion-hud=8080
[up] OK      endpoint.js -> ws://<host>:9001/sim
[up] STEP    3/6 START - ordem: sim-bridge -> relay -> HUD -> servicos
[up] OK      health gate sim-bridge verde (TCP)
[up] OK      health gate ws-relay verde (HTTP /health + upstream)
[up] OK      health gate companion-hud verde (HTTP /)
[up] STEP    4/6 ENDPOINT - publicando logs/endpoint.json
[up] OK      HUD em http://127.0.0.1:8080 | WS em ws://127.0.0.1:9001/sim
[up] STEP    5/6 SUPERVISE - fail-fast; Ctrl+C encerra tudo
[up] STEP    6/6 SHUTDOWN - solicitado pelo operador
[up] OK      stack encerrada; lock, endpoint e endpoint.js restaurados.
```

`logs/stack.lock` (capturado durante a stack ativa):

```json
{
  "pid": 48020,
  "started_utc": "2026-12-06T03:38:32.649083Z",
  "owner": "stack_up.py"
}
```

`logs/endpoint.json` (capturado durante a stack ativa):

```json
{
  "pid": 48020,
  "started_utc": "2026-12-06T03:38:35.553553Z",
  "mode": "replay",
  "hud": "http://127.0.0.1:8080",
  "websocket": "ws://127.0.0.1:9001/sim",
  "bridge_ws": "ws://127.0.0.1:9002/sim",
  "ingest": "http://127.0.0.1:9003/publish",
  "health": "http://127.0.0.1:9003/health",
  "kneeboard_paths": ["/weather", "/traffic", "/sdr", "/basemap"],
  "services": {
    "sim-bridge": 23044,
    "ws-relay": 47864,
    "companion-hud": 29632,
    "weather-svc": 44504,
    "traffic-svc": 32260,
    "sdr-stub": 39428
  }
}
```

`packages/companion-hud/js/endpoint.js` (durante a stack ativa):

```js
/* Gerado por scripts/stack_up.py - nao editar; restaurado no shutdown. */
window.FOTON_WS_PORT = 9001;
```

No shutdown, `logs/stack.lock` e `logs/endpoint.json` foram removidos e `js/endpoint.js` voltou ao conteúdo versionado — confirmado por `git status --porcelain` vazio e por `Test-Path logs\stack.lock` / `logs\endpoint.json` = `False`.

**Nuance registrada:** os dois artefatos de `logs/` são efêmeros (existem só com a stack ativa). A evidência de `L-W13` é a captura acima, não um arquivo persistente.

## 5. O que o F0 entregou (`8bd810d`)

- `js/core.js`: runtime `window.FOTON` (registro/DI, barramento de eventos, contrato `view -> render`, ações `data-action`).
- `ws`, `map`, `vas`, `telemetry`, `feed` registrados; aliases legados preservados.
- `main.js` reescrito como bootstrap; `kneeboard` passa a usar `FOTON.component`.
- `js/endpoint.js` + leitura em `ws-client.js`/`feed.js` para a porta negociada.
- `tests/unit/core.test.mjs` (6 testes) somado a `projection.test.mjs` (3 testes) — `just test-hud` cobre a pasta `unit` inteira.

## 6. Pendências de decisão humana (não resolvidas aqui)

1. **`T3` humano** — pendente. O waiver de 05/12/2026 autorizou apenas o baseline da FATIA 1; nenhuma linha deste relatório o promove.
2. **Crítico visual cego de F1/F2** — não executado; depende do merge das lanes e de sessão isolada sem código/regras.
3. **Merge de F1/F2** — não realizado. Ambas estavam `MILESTONE` no hub, sem commit de gate.
4. **Tag `wave-0` x commits posteriores** — decidir se `3d0b582`/`8bd810d` exigem nova tag ou se `wave-0` permanece histórica em `5a71740`.
5. **`L-W14`** — lock resolve duplicidade de launcher, não identidade em envelopes; `instance_id` e roteamento por instância seguem sem ADR.
6. **`L-S2-1`** — cadência exata de 2 Hz no P/Invoke continua em validação (espelho `docs/lacunas.md`).

## 7. Veredito

**CONDITIONAL-APPROVE (documental).** Os quatro gates da lane estão verdes (`validate` 7/7, `audit-check` 10/10, `wave-check` 1+7, `test-hud` 9 Node + 1 E2E), o diff está restrito aos quatro arquivos de posse e `L-W13` tem evidência literal de execução. O veredito **não** é aprovação do produto: falta o crítico visual cego de F1/F2 e o `T3` humano, e as lanes F1/F2 ainda não foram mescladas.
