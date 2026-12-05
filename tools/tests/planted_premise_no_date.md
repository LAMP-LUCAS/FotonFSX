# Prompt plantado 3 — PREMISSA SEM DATA (deve FALHAR guard_lint)

Motivo: G14 — premissa registrada sem data e sem flag de ratificação.

PRIORIDADES
- Gerar o prompt da narração.

RESTRIÇÕES
- Não perguntar mais que 7 bloqueantes.

ALVO
- Áudio, 2 min ± 10 s. Fonte: resposta do usuário.

ESCOPO
- TRACKS
- Módulo T1: síntese de voz
  entrada: texto do poema
  saída: áudio MP3 44.1 kHz
  verificador: ouvinte cego
  rollback: regenerar com outra voz

SUBAGENTES
- sintetizador: limite de 1 iteração
- ouvinte cego: limite de 1 iteração

VERIFICAÇÃO
- Verificador B: ouvinte cego (domínio áudio). MOS ≥ 4/5.

GATES
- T1: entrada=texto, saída=MP3, verificador=ouvinte cego, rollback=regenerar.

LACUNAS
- L01: idioma não definido. Status: a ratificar (05/12/2026).

AMBIENTE
- OpenCode, modelo free.

PREMISSAS
- Voz feminina.                          <-- SEM DATA, SEM FLAG (G14)
- Sem música de fundo.                   <-- SEM DATA, SEM FLAG (G14)
