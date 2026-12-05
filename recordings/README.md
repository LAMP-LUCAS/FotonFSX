# recordings/ — Policy de tracking (Onda 0)

Este diretorio guarda os arquivos de seed/blackbox (.jsonl) usados pelo sim-bridge e pelo replay.

## Arquivos versionados (git)
- `seed-wave0.jsonl`: seed canonico da Onda 0, valido linha a linha como JSON Lines. E validado por `scripts/wave_check.py`.
- `synthetic-source.jsonl`: fonte sintetica usada em modos de replay/teste (fonte `synthetic` no envelope `source`).

## Arquivos NAO versionados (gitignored)
- `recordings/*.jsonl` exceto `seed-*.jsonl` (veja `.gitignore` linhas 26-27 + excecao `!recordings/seed-*.jsonl`): runs gravadas ao vivo (`--record`) são geradas localmente e Nao entram no repositorio.

## Politica de tracking
- Apenas `seed-wave0.jsonl` e `synthetic-source.jsonl` sao rastreados (entrada `M0.5-min` do `waves.md`).
- Qualquer outro `.jsonl` gerado em sessao ao vivo fica fora do indice (gitignored) e nao e commitado.
- Mudanca no seed exige regeneracao + `wave_check` 100% verde antes de commit.

## Como regenerar o seed
- O seed e produzido pelo modo live/replay do `sim-bridge` com `--record`.
- Validar antes de commitar: `python scripts/wave_check.py` (deve retornar 0).
