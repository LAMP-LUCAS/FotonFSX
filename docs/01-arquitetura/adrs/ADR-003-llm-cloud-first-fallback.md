# ADR-003: Estratégia de IA Cloud-First (Tier Gratuito) com Fallback Local <= 3B

- **Status:** Aceita
- **Data:** 2026-12-04
- **Contexto:** O host alvo de produção possui **12 GB de RAM** (`PR04`). O FSX:SE consome até `4 GiB` e o Windows ~`3 GB`, deixando no máximo `~4–5 GB` livres. Rodar modelos locais grandes (`>= 7B`) causaria *swap* severo e travamentos no simulador. Ao mesmo tempo, o projeto exige custo zero obrigatório (`P2`).
- **Decisão:** Adotar arquitetura **Cloud-First com Fallback Local Automático** (a ser implementada na Onda 3):
  - **Primário (Cloud Free):** OpenRouter utilizando tier gratuito (ex.: `nemotron-3.5-super-vl:free`, `PR05`), sem custo de API e com consumo mínimo de RAM local.
  - **Fallback (Local <= 3B):** Se a rede falhar ou o tier gratuito sofrer *rate limit*, o roteador chaveia em `< 10 s` (`A05`) para um modelo local compacto `<= 3B` parâmetros (ex.: `LFM3-omni:2b` via Ollama/`llama.cpp`), respeitando o teto de `<= 4 GB` de RAM total dos serviços (`R07`).
  - **Proteção de Custo (`R06`):** Chamadas a APIs pagas são bloqueadas por padrão, exigindo a flag explícita `--allow-paid-api`.
- **Consequências:**
  - *Positivas:* Melhor inteligência quando há internet, resiliência offline garantida, respeito estrito ao orçamento de 12 GB.
  - *Negativas:* Qualidade do modo fallback local é mais limitada que modelos de fronteira (mitigado pelo `kb-rag` com checklists objetivos).
