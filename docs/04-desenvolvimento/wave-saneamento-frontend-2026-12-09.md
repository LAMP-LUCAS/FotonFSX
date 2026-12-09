# Wave — Saneamento do frontend e redesign dos `view-tabs` (2026-12-09)

**Status:** em execução (3 passos). **Base:** `main@15a113c` (push feito).  
**Auditoria de referência:** `docs/audits/audit-qualidade-frontend-2026-12-09.md` (commit `299788d`).  
**Decisão do operador:** todas as lanes usam exclusivamente `openrouter/nvidia/nemotron-3.5-super-vl:free` (sem fallback).

## 0. Revisão do `hudLegend` (feita antes dos 3 passos)

O usuário apontou que um card `hudLegend` aparece "sob o menu superior" e parece ser um "status das fontes".

### Achado (revisão)
| Item | Estado atual | Problema |
|------|--------------|----------|
| Posição | `index.html:19` (logo após `#map`), CSS `layers.css:123-140`: `top:8px; left:8px; z-index:11` | Canto superior esquerdo do mapa, colide visualmente com a região do topbar/btnLeft; parece sobreposto ao menu. |
| Função | `js/shell.js:1015-1032` `renderLegend()` | É **legenda das camadas de overlay ativas** (título da camada + contrato/basis + chip `derivado`), NÃO status das fontes. O rótulo/aria-label já diz "Legenda das camadas de overlay", mas sem cabeçalho fica ambíguo. |
| Conteúdo | swatch + label + basis + chip derivado | Correto para o que é, mas sem título explicativo. |

### Decisão
- **Reposicionar** para `top: 56px; right: 8px;` (logo abaixo do topbar, alinhado à direita), fora da região do menu esquerdo (btnLeft/brand) e do centro do mapa.
- **Clarificar função:** adicionar cabeçalho "Camadas ativas" e manter o aria-label; sem pretender ser "status de fontes" (isso é do painel Fontes & Saúde).
- Não mudar a lógica de `renderLegend` além do cabeçalho; preservar contrato de dados (id/kind/basis/visible).

---

## 1. Passo 1 — Redesign dos `view-tabs` (Mapa / Perfil / 3D)

Objetivo: os `view-tabs` trocam a **vista inteira**, não apenas a aba do drawer.

| Vista | Conteúdo | Posicionamento |
|-------|----------|----------------|
| **Mapa** | Mapa em viewport cheia + barra de camadas + controle de base | `#map` ocupa o app; drawer colapsado |
| **Perfil** | Tela dividida com projeções ortográficas **XY, XZ, YZ** (câmera congelada do motor 3D `space3d.js`) | Novo painel `#profile-view`, 3 canvases, sem interação (congelada) |
| **3D** | Visualização tridimensional em viewport cheia | `#spaceCanvas` + ferramentas sai do drawer, ocupa o app |

- A aba `3D Airspace` sai do drawer (`index.html:159`).
- Premissa P-7 (`a ratificar`): a aba `Perfil Vertical` do drawer também sai, substituída pela vista Perfil — evita dois conceitos com o mesmo nome.
- Motor existente: `js/render/space3d.js` (ENU + câmera perspectiva + `drawScene` em canvas 2D, sem WebGL). `renderSpace3d()` já constrói cenário a partir de `S.own` e `S.traffic` (`shell.js:806-832`).
- Extrair `buildAirspaceScene()` pura (reaproveitar `S3.localEnu`, pontos OWN/tráfego, linhas de projeção, grade 5 NM) — consumida por vista 3D (perspectiva, câmera chase) e vista Perfil (câmeras congeladas ortográficas XY/XZ/YZ).
- Nova extensão mínima do motor: modo `projection: 'ortho'` com `axis` ∈ `xy | xz | yz` e `createCamera({frozen:true, axis, bounds})`.

### 2. Passo 2 — Módulo de interação por tipo de fonte

Problema: 27 fontes declaradas, interface plana (lista + detalhe genérico). Sem submenu por tipo, nem escolha de provedor, nem link para fonte real, nem CTA para resolver "sem instância".

| Sintoma | Causa raiz |
|---------|------------|
| `AGUARDANDO · declarada no registry, sem instancia configurada` em fontes já instanciadas | `configuredIds` (type_id) vs filtro `s.type_id \|\| s.id` (`shell.js:533-534`); catálogo sem `type_id` |
| Sem follow-up no detalhe | Texto diz "depende da Fase B/C" e para (`shell.js:590`); "Auditar payload" quebra em `declared:<id>` (`:593-595,693-695`) |
| Sem escolha de provedor no Satélite | Entrada única `sat` (`shell.js:985`); `ui_schema` reduzido a `SOURCE_TYPES` locais (`:236-246`) |
| Sem link para fonte real | `sources.yaml` tem `url` esparso (`:314,433,623,790,909`), sem `homepage`/`docs_url` consistente |

**Solução:** módulo `js/source-controls.js` + `css/source-controls.css`, montado no placeholder `#sourceControlsHost` que o shell adiciona. Para cada tipo/capability (`fires.hotspots`, `imagery.truecolor`, `radar.precip`, `terrain.elevation`, `wx.winds_aloft`, `wx.observation`, `traffic.vectors`): `<details>` colapsável com seletor de instância/provedor, checkboxes de camadas de enriquecimento (ids do `HUD_OVERLAYS`), parâmetros de `ui_schema` (min/max/pattern), badge de estado + proveniência, ações `Abrir fonte` e `Criar instância`. Exemplo SAT: base SAT → submenu GIBS/ESRI/Sentinel.

Metadados: adicionar `homepage` e `docs_url` em `source-kernel/registry/sources.yaml` apenas onde houver documentação real; ausência = `null` e UI mostra "sem link declarado".

### 3. Passo 3 — Reexecutar verificação cega

Reexecutar a Lane C (verificação cega) **após** o merge de A+B+I, sobre o `main` atual, para eliminar a race que derrubou a Lane C anterior (10 falhas por validar na base antiga). Gates S-G1…S-G13. Isolamento cego preservado: a Lane C não lê código/diffs/commits das outras lanes.

---

## Ordem de execução
1. Revisão do `hudLegend` (posição + função) — este documento.
2. Passo 1: view-tabs (código + ajuste do drawer).
3. Passo 2: módulo de interação por fonte (código + metadados no registry).
4. Passo 3: reexecutar verificação cega + G-FINAL.

Premissas P-7 a P-11 registradas na versão anterior deste documento.
