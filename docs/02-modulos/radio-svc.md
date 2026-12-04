# Especificação de Módulo: `radio-svc` (Spec Onda 0 — Implementação Onda 1+)

- **Status:** Especificação de Arquitetura (Documento apenas na Onda 0; implementação prevista para Onda 1+).
- **Contrato associado:** [`contracts/radio.adapter.v1.json`](../../contracts/radio.adapter.v1.json)
- **Prioridade Regente (`P4` / `R08`):** A comunicação simulada jogador↔ATC/IA do FSX **NUNCA** é quebrada pelo rádio.

---

## 1. Responsabilidade Única

Orquestrar áudio aeronáutico externo (streams de ATC real, chatter offline ou SDR local) em sincronia com a frequência sintonizada no simulador (`COM1`/`COM2`), aplicando *ducking* coordenado com o futuro copiloto e garantindo fallback imediato para o ATC nativo do FSX.

## 2. Três Modos Operacionais

| Modo | Áudio do ATC nativo do FSX | Texto do ATC na tela | Áudio externo (`radio-svc`) | Uso recomendado |
|---|---|---|---|---|
| **`sim-comms`** *(default)* | **Ativo (100%)** | Ativo | **T0 chatter** como ambiência em `-20 dB` | Padrão seguro; zero risco de perder instruções do ATC |
| **`radio-overlay`** | Mutado | **Ativo** | **T0/T1** audível em volume normal (`0 dB`) | Imersão com rádio real mantendo leitura das instruções do FSX |
| **`radio-only`** | Pausado/Mutado | Opcional | **T0–T4** exclusivo | Treino puro de escuta/fraseologia real |

- Troca de modo deve ocorrer em **`< 2 s`** (`A06`, Onda 1+).

## 3. Cinco Tiers de Adapters (Arquitetura Hexagonal)

Todos os adapters implementam a interface única definida em [`contracts/radio.adapter.v1.json`](../../contracts/radio.adapter.v1.json) (`tune`, `play`, `pause`, `mute`, `status`, `health`):

- **T0 `chatter`** *(Prioridade)*: Clipes offline (ex.: FS-ATC-Chatter). Zero dependência de internet, custo zero.
- **T1 `liveatc`** *(Condicional)*: Streams públicos LiveATC (ex.: via LiveAtcX) quando houver rede e feed disponível para o aeroporto.
- **T2 `sdr-local`** *(P&D)*: Hardware RTL-SDR local + `RTLSDR-Airband` roteado via VB-Cable.
- **T3 `sdr-web`** *(P&D)*: Receptores WebSDR públicos (`agubelu/web-sdr`).
- **T4 `mumble-propagation`** *(P&D)*: Rede de voz com propagação simulada (`FGCom-mumble`).

## 4. Fallback Automático e Segurança (`P4` / `P6`)

- Se o adapter ativo reportar `health: "degraded"` ou `"unavailable"` (ou falhar no *heartbeat*), o `radio-svc`:
  1. Reverte automaticamente para o modo **`sim-comms`** em **`< 5 s`**.
  2. Publica o evento no tópico `radio.degraded` via `event.envelope.v1`.
  3. Garante que o jogador continue ouvindo o ATC nativo do FSX sem intervenção manual.

## 5. Arbitragem e Ducking Coordenado (Stub na Onda 0, Ativo na Onda 3)

Quando o `copilot-mcp` entrar em operação:
- **PTT pressionado (usuário falando):** atenua áudio do rádio/ATC em **`-12 dB`**.
- **Copiloto TTS falando:** atenua áudio do rádio/ATC em **`-6 dB`**.
- **Emergência (`stall` / `overspeed`):** copiloto assume prioridade máxima; áudio do rádio/ATC atenuado em **`-18 dB`**.

## 6. Anti-objetivos

- **NÃO** altera arquivos de som internos do FSX (`R01`).
- **NÃO** commita pacotes de áudio/clipes proprietários no repositório (`R02`).
- **NÃO** é implementado nem iniciado na Onda 0.
