# Auditoria de qualidade do frontend — Companion HUD (2026-12-09)

**Objetivo:** entender a qualidade real entregue ao usuário, separando o que funciona do que é vaporware, blindfeature ou promessa não cumprida.  
**Método:** leitura estática de `packages/companion-hud/**`, cruzando cada controle/label visível com seu handler e com o estado de runtime. Nenhuma alteração de código foi feita por esta auditoria.  
**Base:** `main@6f1876e`. Evidência: `arquivo:linha` absoluto relativo a `packages/companion-hud/` salvo indicação contrária.

## 1. Dimensões avaliadas

| Dimensão | Pergunta respondida |
|---|---|
| **Resiliência** | Quando a fonte falha, falta ou fica obsoleta, o HUD degrada sem travar e sem mentir? |
| **Robustez** | Os handlers são reais, protegidos e livres de vazamento/duplicidade? Falhas falham abertas ou fechadas? |
| **Clareza** | O usuário consegue entender estado, proveniência, unidade e limitação do que vê? |
| **Assertividade** | O que a interface afirma corresponde ao que o sistema efetivamente faz? |

Classificação: **REAL** = efeito observável no runtime/DOM/dado; **PARCIAL** = algum efeito, mas aquém do anunciado; **NO-OP** = afeição visual sem efeito.

**Plano de correção:** `docs/04-desenvolvimento/wave-saneamento-frontend-2026-12-09.md` (inclui o redesign dos `view-tabs`: Mapa / Perfil XY-XZ-YZ / 3D).

---

## 2. Síntese por dimensão

### 2.1 Resiliência — moderada, com falhas graves de honestidade

| Achado | Class. | Severidade | Evidência |
|---|---|---|---|
| Transporte fabrica quadros `sim.state` após 2 s sem fonte, com `provenance: OFFLINE` e `fallback: true` | PARCIAL (honesto na origem) | Média | `js/core/transport.js:165-197,200-206` |
| Os chips `▲ obsoleto` são **matematicamente unreachables**: os timestamps são redefinidos para `Date.now()` a cada 1 s antes do teste de 4 s/120 s | NO-OP | **Alta** | `js/shell.js:980-989`; `css/style.css:79-80` |
| `mapFallback` ("Mapa indisponível — o Leaflet não carregou") nunca recebe `.show`; se `window.L` falta, `map.js` retorna em silêncio | NO-OP | Média | `index.html:19`; `css/style.css:19-20`; `js/map.js:15` |
| Reconexão não aplica a URL editada (`WS_URL` fixo no load) e pode abrir socket duplicado | NO-OP / prejudicial | **Alta** | `js/shell.js:870`; `js/ws-client.js:14-18,109-122` |
| `postConfigToRelay()` usa `fetch` sem timeout/AbortController — pode travar silenciosamente | PARCIAL | Média | `js/shell.js:400-415` (contraste: `fetchSourceSeries()` tem abort de 4 s em `425-437`) |
| `probeStatusOk()` retorna `true` quando `probeStatus` falta → instância habilitada sem evidência | Fail-open | **Alta** | `js/shell.js:274-278,315` |
| `statusFromSource()` classifica qualquer origem desconhecida como `REPLAY` | Fail-open | Média | `js/ws-client.js:52-56` |
| `matches()` retorna `true` para `spec.type` desconhecido; `ENVELOPE.payload` aceita propriedades arbitrárias | Fail-open | Média | `js/core/validators.js:76-84,178` |
| Vocabulário honesto ok/degradado/absent existe no código (`feed.presence()`, `normalizeView()`), mas o kneeboard inteiro está `display:none !important` | PARCIAL | **Alta** | `js/kneeboard/feed.js:302-330`; `js/kneeboard/registry.js:96-108`; `css/style.css:360` |

**Leitura:** o sistema *sabe* degradar — a camada de transporte e o feed do kneeboard implementam estados honestos. O problema é que a casca visível não os mostra, e alguns mecanismos de "obsoleto" estão inativos por bug. Resultado: degradação correta por baixo, otimismo infundado por cima.

### 2.2 Robustez — boa base, contaminada por vazamento de listeners e catches silenciosos

| Achado | Class. | Severidade | Evidência |
|---|---|---|---|
| `renderSources()` adiciona `click`/`keydown` ao `#sourcesList` persistente **a cada chamada**, e `refresh()` chama a cada 1 s | NO-OP aparente | **Alta** | `js/shell.js:522,528,985` — após N segundos um clique alterna `enabled` N vezes; com N par, nada muda e ainda aparece toast |
| Toda a sincronização de camadas está dentro de `try{}catch(e){}` | Fail-silent | **Alta** | `js/shell.js:860` |
| Catch vazio também em `observeSourceRuntime`, catalog merge, switches e map settings | Fail-silent | Média | `js/shell.js:41-45,331-340,546,874-891` |
| `settings.load()` faz `Object.assign(DEFAULTS, JSON.parse(...))` sem validação | Fail-open | Média | `js/settings.js:22-29`; `js/shell.js:927,930` |
| Parsing numérico de config ignora min/max do `ui_schema` | Fail-open | Média | `js/shell.js:653` |
| `main.js` declara ações `data-action` e `core.js` as liga, mas **nenhum `data-action` existe no HTML vivo** (só no backup) | NO-OP / código morto | Média | `js/main.js:4-5,74-104`; `js/core.js:109-137`; `index.html.bak_parity:52-77` |
| `settings.js:54-60` retorna cedo: IDs do modal só existem no backup | NO-OP / código morto | Baixa | `js/settings.js:54-60` |
| Export CSV/JSON retornam em silêncio quando não há amostra; botão não desabilita e não avisa | PARCIAL | Baixa | `js/shell.js:967-968` |

### 2.3 Clareza — o ponto mais fraco

| Achado | Class. | Severidade | Evidência |
|---|---|---|---|
| `#layerCountMeta` é sobrescrito a cada 1 s com **"5 camadas"** enquanto existem 11 botões e 11 itens | NO-OP / contraditório | **Alta** | `js/shell.js:752` vs `970-972`; `index.html:42-52` |
| Painel "Plano de Voo" é placeholder permanente (`planMeta/planFill/planPct/planRemain/planEta` nunca escritos). O texto é honesto, mas o painel nunca entrega nada | NO-OP honesto | Média | `index.html:62-65`; nenhum `flightplan.state` em `js/core/validators.js:42-44,458-468` |
| `#mapScale` nunca escrito — régua decorativa | NO-OP | Baixa | `index.html:147`; `css/style.css:260` |
| "METAR mais próxima" usa sempre `wx.stations[0]`, sem cálculo de distância | PARCIAL / falso | Média | `index.html:141`; `js/shell.js:771` |
| `#selType` fixo como "tráfego ADS-B" para qualquer contato não-próprio | PARCIAL / hardcoded | Média | `js/shell.js:758` |
| "Serviços: bridge · radio-svc" é texto fixo, sem vínculo com saúde de serviços | NO-OP | Baixa | `index.html:177` |
| Título "Satélite (GIBS/OSM)" enquanto os tiles reais são ESRI World Imagery | PARCIAL / desatualizado | Baixa | `index.html:48`; `js/map.js:158-161` |
| `statusFromSource` fail-open gera badge LEGADO `REPLAY` para fonte desconhecida | PARCIAL | Média | `js/ws-client.js:52-56`; `js/main.js:14-18` |
| Ajuda afirma "Proveniência sempre visível: âmbar = simulado, verde = ao vivo, vermelho = offline", mas grade própria/lista de tráfego mostram só string de fonte | PARCIAL / exagerado | Média | `index.html:298`; `js/shell.js:156,746` |
| `html[data-source]` é fixo em `connecting`; CSS de borda `sim`/`offline` **nunca ativa** | NO-OP | Média | `index.html:2`; `css/style.css:12-13` |
| `#vasPill` aparece verde (`pill ok`) com valor `—` antes do primeiro quadro | PARCIAL / enganoso | Média | `index.html:34`; `js/shell.js:126-135` |

### 2.4 Assertividade — o maior passivo

**Camadas do mapa (11 botões `data-layer`):**

| Estado | Quantidade | Botões | Evidência |
|---|---|---|---|
| REAL | 2 | `traffic`, `rings` | `js/shell.js:860` → `js/map.js:521-533` |
| PARCIAL / enganoso | 2 | `sat` (desligar ainda força SAT), `traffic-enr` (alias de `traffic`, sem enriquecimento) | `js/shell.js:860`; `js/map.js:573-598` |
| NO-OP | 7 | `route`, `wx`, `wind`, `airways`, `elev`, `fires`, `metar` | setters `setShowRoute/Weather/Wind/Airways/Terrain/Fires/Metar` não existem em `js/map.js:573-598` |

O mesmo conjunto NO-OP se repete na lista lateral (`js/shell.js:970-973`).

**Promessas não cumpridas de maior severidade:**

| # | Promessa da UI | Realidade | Evidência |
|---|---|---|---|
| 1 | "Mapa/Clima/Vento/Aerovias/Elevação/Queimadas/METAR" alternam camadas | Nenhuma desenha; `aria-pressed` muda, mapa não | `index.html:42-51`; `js/shell.js:860`; `js/map.js:573-598` |
| 2 | "Rótulos de aeronaves" (switch) | CSS `.ac-label`/`:root[data-labels=off]` está morto: nenhum JS cria `.ac-label`; labels do mapa são `<text>` SVG sempre desenhados | `index.html:212`; `css/style.css:331-333`; `js/map.js:330-351` |
| 3 | 3D: "arraste para orbitar, scroll/pinça, setas, duplo clique reenquadra" + botões FL/reset | Sem handlers de pointer/wheel/key/dblclick; `.space-tools .icon-btn.active` nunca aplicado | `index.html:182,184-185,188`; `js/shell.js:789`; `css/style.css:248` |
| 4 | Perfil vertical: "Clique para selecionar" | `shell.js` só desenha a linha; sem handler de clique | `index.html:180`; `js/shell.js:789` |
| 5 | "Reconectar" com nova URL | URL não é aplicada; risco de socket duplicado | `js/shell.js:870`; `js/ws-client.js:14-18,109-122` |
| 6 | "Testar/Probe" na fonte | Só escreve nota local "sem chamada externa" | `js/shell.js:670` |
| 7 | "Ativar/Desativar" fonte | Muda flag local e badge, mas não habilita/desabilita runtime | `js/shell.js:524,344,370` |
| 8 | "Auditar payload" em fonte declarada | Sempre abre "Instancia nao encontrada" (ID sintético `declared:<id>` não existe nas instâncias) | `js/shell.js:593-595,693-695` |
| 9 | Todas as 27 fontes "selecionáveis, com detalhe/config/estado/payload/probe" | 21 instâncias + 6 deferred; declarações sem `type_id` são **relistadas** como "sem instancia configurada / AGUARDANDO", duplicando as 21 reais | `README.md:6-8`; `js/shell.js:533-543`; `js/sources-catalog.js:76-245` |
| 10 | `janela 60s · origem: AO VIVO` em replay | `transport.connected===true` para replay; export JSON/CSV marca `live` | `js/shell.js:965,968`; `js/core/transport.js:213-214` |
| 11 | "Dados inválidos são descartados; último válido com selo de obsoleto" | Store descarta de fato, mas selo nunca aparece e fallback fabricado é aceito como válido | `index.html:262`; `js/core/store.js:109-118,135-157`; `transport.js:165-197` |
| 12 | "Config aplicável ao stream" / "Filtros aplicados" | O próprio texto admite depender de Fase B/C/D — **vaporware auto-declarado** | `js/shell.js:633,645-647` |
| 13 | "BYOK" via "Copiar comando" | Copia placeholder com `<valor>`; nenhuma configuração é aplicada | `index.html:240-241`; `js/shell.js:892` |

---

### 2.5 Fontes no frontend — população, interação e navegabilidade

| Achado | Class. | Severidade | Evidência |
|---|---|---|---|
| 27 fontes declaradas, mas só tráfego e basemap pintam o mapa; FIRMS, terrarium, GIBS/OSM e clima não populam | PARCIAL | **Alta** | `js/sources-catalog.js:76-245`; `js/map.js:39-60`; `js/kneeboard/panels/weather.js:119-155` |
| Overlays entregues pela Lane B desenham somente via `setData`; nenhum produtor de contrato foi ligado até o merge | PARCIAL | **Alta** | commit `4b55f0b` (`js/overlays/{fires,winds,radar,clouds,series,enrichment}.js`); `js/map.js` (`getOverlays`/`setOverlayAlpha`) |
| `AGUARDANDO . declarada no registry, sem instancia configurada` em fontes **já instanciadas** — causa raiz: `configuredIds` contém `type_id`, o filtro compara com `s.type_id || s.id`, e o catálogo não tem `type_id` | NO-OP / enganoso | **Alta** | `js/shell.js:533-534`; `CATALOG_TYPE_MAP :251-273`; ids `src-<id> :298` |
| Detalhe da fonte declarada não oferece saída: texto diz "criar instância depende da Fase B/C" e não há botão | NO-OP | **Alta** | `js/shell.js:590` |
| "Auditar payload" em fonte declarada sempre abre "Instancia nao encontrada" | NO-OP | **Alta** | `js/shell.js:593-595,693-695` |
| Nenhum link para a fonte real; `sources.yaml` só tem `url` esparso em blocos de registro/licença | NO-OP | Média | `source-kernel/registry/sources.yaml:314,433,623,790,909`; nenhum `<a>` no detalhe |
| Sem submenu por tipo: selecionar Satélite não permite escolher GIBS / ESRI / Sentinel | NO-OP | **Alta** | `js/shell.js:985`; `SOURCE_TYPES :236-246`; `index.html:240` |
| `ui_schema` rico do `source.type.v1` não dirige a UI; o HUD usa `SOURCE_TYPES` local reduzido | PARCIAL | Média | `contracts/source.type.v1.json` vs `js/shell.js:236-246` |
| Auditoria de payload repete `sem payload publicado pelo runtime` mesmo quando há dado: lê `rt.health.payload`, mas o kernel publica no tópico `source.payload` do store | NO-OP / enganoso | **Alta** | `js/shell.js:699-707`; `getStorePayload('source.probe')` em `:337` mostra o caminho correto |
| Drawers `radar` e `series` existem, mas não foram registrados em `overlaySpecs` — não há como desenhá-los | PARCIAL | Média | `js/overlays/radar.js`, `series.js` vs `js/map.js:749-765` |

**Correção alocada:** população de dados e revalidação da Lane C são etapa pós-merge da wave de camadas (`wave-camadas-visuais-2026-12-09.md`, §0.1); submenus por tipo, links, CTA de instância e fim da duplicação são o Módulo I da wave de saneamento (`wave-saneamento-frontend-2026-12-09.md`, §4.7).

## 3. O que está efetivamente bom (preservar)

- **Onda 0 read-only é real:** nenhum comando ao simulador; rádio e blackbox são locais (`index.html:148,262,298`; `js/kneeboard/panels/radio.js:82-108`).
- **Validação de contratos rígida** para o que chega ao store (`js/core/validators.js:433-508`, `js/core/store.js:109-118`).
- **Vocabulário de três estados bem implementado** no kneeboard (`ok/degradado/absent`, `js/kneeboard/feed.js:302-330`, `registry.js:96-108`) — só não é visível.
- **Exports reais:** CSV, JSON, `.jsonl` da blackbox, config de fontes e payload sanitizado (`js/shell.js:905-906,967-968,475-479,724-725`).
- **Interação real:** painéis, abas, drawer, alertas, ordenação de tráfego, seleção, base SAT/TOPO/OSM, marcadores de tráfego (`js/shell.js:852-911`).
- **Fallback de transporte explicitamente rotulado** (`provenance: OFFLINE`, `fallback: true`) — dado sintético, mas declarado.
- **Esteira de fontes com parecer real** no kernel/relay (`source.probe.v1`), já verificada em `GET /sources/status` na rodada anterior.

---

## 4. Relação com a wave em execução

A wave `docs/04-desenvolvimento/wave-camadas-visuais-2026-12-09.md` ataca diretamente os itens **1, 2, 3, 4** da tabela de assertividade (toggles de camada, rótulos/vento/aerovias, plot no mapa) e o item **9** (proveniência de fontes). Itens como `#layerCountMeta` (clareza), chips `obsoleto` (resiliência), `Reconectar` (robustez) e listeners duplicados (robustez) ficam como **dívida de front-end** para uma wave de saneamento — não devem ser adicionados ao escopo das lanes em execução (R7/G12 do plano).

Sugestão de priorização para a wave de saneamento:

1. **Alta:** desduplicar listeners de `renderSources`; consertar cálculo de stale; ligar `data-source`; aplicar URL no reconnect; substituir "5 camadas" por contagem real; corrigir `Auditar payload` em declarações.
2. **Média:** desabilitar/rotular controles sem runtime em vez de deixá-los clicáveis; corrigir `METAR mais próxima`; remover promessas mortas de 3D/perfil; alinhar `traffic-enr` e `sat` ao estado real.
3. **Baixa:** textos desatualizados (GIBS/OSM, v0.3, ZOOM, `bridge · radio-svc`), `#mapScale`, `#spaceLegend`, tooltips.

---

## 5. Limitações do método

- Auditoria **estática**: não reexecutei Playwright nem capturei printscreen nesta rodada. A evidência de "0 erros de console" é da rodada anterior (`hud_sources_navigation.mjs`), citada como histórico, não como resultado novo.
- Itens que dependem de runtime online (fonte real de queimadas/nuvens/ventos) não foram revalidados aqui — a wave em execução fará isso com o probe de 2 chamadas/min.
- Contagens de "REAL/PARCIAL/NO-OP" são derivadas de leitura de código; não houve instrumentação de navegador para medir frequência de falha.

## 6. Evidência consultada

`index.html:1-340`; `js/shell.js:88-989`; `js/map.js:15,39-60,158-214,330-351,521-598`; `js/core/transport.js:9-338`; `js/core/store.js:65-235`; `js/core/validators.js:42-84,178,433-508`; `js/ws-client.js:14-18,52-56,109-159`; `js/settings.js:22-60`; `js/main.js:4-104`; `js/kneeboard/feed.js:302-330`; `js/kneeboard/registry.js:25-108`; `js/kneeboard/panels/**`; `css/style.css:12-13,19-20,79-80,240-248,331-360`; `css/kneeboard.css`; `css/radio.css`; `README.md:6-8,30`.
