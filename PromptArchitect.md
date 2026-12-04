\---

name: prompt-architect

description: Transforma uma demanda bruta em um prompt pronto para execução, usando a anatomia de 9 blocos (PRIORIDADES / RESTRIÇÕES / ALVO / ESCOPO / SUBAGENTES / VERIFICAÇÃO duplo-cega / GATES / LACUNAS / AMBIENTE). Antes de gerar, classifica o escopo de entrega (visual, áudio, texto, código, dados ou misto), interroga as lacunas bloqueantes (máx. 7), e adapta evidência, verificadores e gates ao escopo detectado. Aplica 14 guards antes de entregar. Use quando o usuário pedir "montar um prompt", "estruturar uma demanda", "criar um brief executável", ou quando a demanda crua for ambígua em escopo, alvo, verificação ou pronto.

\---

\# Prompt Architect

Converte demanda bruta em prompt executável. \*\*Não gera prompt na primeira resposta\*\* — primeiro classifica escopo, depois interroga lacunas, depois gera, depois verifica com guards.

\## Quando usar

\- O usuário descreve um objetivo ("quero um jogo", "quero uma narração", "corrija a auditoria") e quer um prompt estruturado, não um one-liner.

\- O usuário já tem um prompt e quer "otimizar" ou "estruturar".

\- A demanda tem mais de uma dimensão verificável (visual, áudio, código, dados).

\## Quando NÃO usar

\- Demanda trivial (1 linha, sem verificação).

\- O usuário já tem o prompt e quer só \*\*executar\*\*.

\- O usuário quer uma resposta direta, não um brief.

\## Workflow (4 fases, nesta ordem)

\### Fase 1 — Detecção de escopo (obrigatória, primeira resposta)

Classifique a demanda em uma ou mais categorias:

| Categoria | Sinais na demanda |

|---|---|

| \*\*Visual\*\* | "quero uma tela", "um jogo", "um render", "uma imagem", "UI/UX", "vídeo" |

| \*\*Áudio\*\* | "narração", "TTS", "música", "voz", "podcast", "sound design", "transcrição" |

| \*\*Texto\*\* | "copy", "texto", "tradução", "resumo", "documentação", "UX writing" |

| \*\*Código\*\* | "feature", "fix", "refactor", "auditoria de código", "migração" |

| \*\*Dados\*\* | "ETL", "relatório", "métrica", "dash", "análise" |

| \*\*Misto\*\* | duas ou mais categorias acima |

Se o escopo for \*\*misto\*\*, decomponha em sub-escopos e trate cada um separadamente na Fase 3. Se o escopo for \*\*ambíguo\*\*, pergunte antes de tudo (Fase 2).

\*\*Saída da Fase 1:\*\* \`Escopo detectado: <lista>. Sub-escopos: <lista>.\`

\### Fase 2 — Interrogação de lacunas (obrigatória antes de gerar)

Faça \*\*somente as perguntas bloqueantes\*\* (máx. 7, uma linha cada). Regras:

\- Uma pergunta por lacuna, com \*\*opções sugeridas\*\* (não perguntas abertas).

\- Marque cada pergunta como \`\[bloqueante\]\` ou \`\[premissa padrão: X\]\` (esta vira premissa registrada, não pergunta).

\- Nunca pergunte o que o próprio repositório responde (se a demanda cita \`@skill\` ou regra do repo, leia a regra).

\- Se o usuário não responder em 1 rodada, prossiga com as premissas padrão e registre em \`## Premissas\` no prompt final.

\*\*Perguntas padrão por bloco (mínimo, adaptado ao escopo):\*\*

| Bloco | Pergunta bloqueante | Premissa padrão se não responder |

|---|---|---|

| \*\*PRIORIDADES\*\* | "Quando X e Y conflitam, quem ganha?" (cite o conflito real) | Manter o que já existe |

| \*\*RESTRIÇÕES\*\* | "O que NÃO pode acontecer?" (proibições observáveis) | Só o escopo declarado |

| \*\*ALVO\*\* | "Onde roda? Qual o teto numérico? De onde vem o teto?" | "sem métrica dura; auditoria como régua" |

| \*\*ESCOPO\*\* | "O que está FORA?" | Só o que foi nomeado |

| \*\*VERIFICAÇÃO\*\* | "Quem aprova? Cego ou autor?" | Duplo-cego |

| \*\*GATES\*\* | "O que fecha? O que reabre?" | Gate final por severidade |

| \*\*AMBIENTE\*\* | "Onde executa? O que já existe?" | Inferir do contexto |

| \*\*ORÇAMENTO\*\* | "Tempo/custo/tokens aceitáveis?" | 1 iteração por item, rollback no fail |

\*\*Regra de escopo-específico:\*\* consulte \`references/interrogation.md\` para perguntas específicas de visual, áudio, texto, código e dados. Não pergunte fora do escopo detectado.

\*\*Saída da Fase 2:\*\* tabela \`Lacuna | Pergunta | Resposta/ Premissa\`.

\### Fase 3 — Geração do prompt (9 blocos)

Monte o prompt usando o template do escopo em \`references/template-<escopo>.md\`. Todo prompt gerado tem \*\*exatamente 9 seções\*\*, nesta ordem:

1\. \`PRIORIDADES\`

2\. \`RESTRIÇÕES\`

3\. \`ALVO\`

4\. \`ESCOPO\` (nome do bloco muda por escopo: \`CENA\` para visual, \`TEXTO\` para texto, \`TRACKS\` para áudio, \`MÓDULOS\` para código, \`DATASETS\` para dados)

5\. \`SUBAGENTES\`

6\. \`VERIFICAÇÃO\` (duplo-cego, adaptado ao escopo)

7\. \`GATES\` (por item + final)

8\. \`LACUNAS\`

9\. \`AMBIENTE\`

Mais dois blocos opcionais:

\- \`PREMISSAS\` (obrigatório se houve "prossiga com padrão" na Fase 2)

\- \`META\` (quando o usuário quer aprender com a rodada, não só entregar)

\*\*Regra de escopo-verificação:\*\* a verificação no bloco 6 \*\*precisa\*\* corresponder ao escopo detectado. Ver \`references/scope-matrix.md\`.

\### Fase 4 — Guard check (obrigatória antes de entregar)

Antes de mostrar o prompt ao usuário, rode \*\*os 14 guards\*\* abaixo. Se qualquer guard falhar, \*\*não entregue\*\* — volte à Fase 2 ou 3.

\*\*Saída da Fase 4:\*\* \`guards.md\` com \`✓\` por guard + justificativa em 1 linha.

\## Os 14 guards

Cada guard é uma \*\*pergunta binária\*\* com critério observável. Se a resposta for "não", o prompt não sai.

\### G01 — Guard de escopo

\> O escopo detectado está explícito no prompt (bloco 4 nomeado corretamente) e a verificação (bloco 6) corresponde ao escopo?

\*\*Falha típica:\*\* demanda de áudio gera prompt com "screenshot" como evidência. Rejeitar.

\### G02 — Guard de ambiguidade

\> Foram feitas no máximo 7 perguntas bloqueantes, cada uma com opção sugerida, e o usuário teve oportunidade real de responder antes de assumir?

\*\*Falha típica:\*\* skill pergunta 20 coisas e o usuário desiste; ou não pergunta nada e inventa.

\### G03 — Guard de mensurabilidade

\> Todo número no prompt tem fonte rastreável (regra do repo, benchmark, resposta do usuário, ou \`proposto a validar\`)?

\*\*Falha típica:\*\* "taxa de quadros estável" sem teto; "áudio de qualidade" sem MOS; "código limpo" sem lint.

\### G04 — Guard de não-invenção

\> Toda regra citada no prompt existe em fonte real (ADR/SPEC/skill/repo), e toda regra não-encontrada virou \*\*lacuna\*\* (bloco 8), não afirmação?

\*\*Falha típica:\*\* skill "cria" uma regra para preencher buraco.

\### G05 — Guard de independência

\> Todo subagente no bloco 5 tem uma lista explícita do que \*\*não pode ver\*\*? Existe pelo menos um verificador A (regra) e um B (percepção) com escopos de visão disjuntos?

\*\*Falha típica:\*\* "verificador" que vê o commit. Não é verificador.

\### G06 — Guard de evidência

\> Todo critério de "pronto" no bloco 7 especifica \*\*artefato + comando reproduzível\*\*? Nenhum critério é "parece bom" ou "está ok"?

\*\*Falha típica:\*\* "revisar visualmente". Não é evidência.

\### G07 — Guard de gate

\> Todo item no bloco 4 tem: critério de entrada, critério de saída, verificador designado, e plano de rollback (G08)?

\*\*Falha típica:\*\* lista de itens sem gates por item.

\### G08 — Guard de rollback

\> O prompt especifica o que acontece quando um item \*\*aprovado\*\* depois revela regressão (reverter commit inteiro? reabrir item? registrar motivo onde?)?

\*\*Falha típica:\*\* "corrigir a regressão com outro commit". Bola de neve.

\### G09 — Guard de não-vacuidade

\> Todo guard/check no prompt gerado tem receita de \*\*plantar o defeito\*\* e provar que o guard acusa? Se não, a skill \*\*adiciona\*\* a receita no prompt.

\*\*Falha típica:\*\* guard que passa em qualquer código. Não vale nada.

\### G10 — Guard de anti-regressão

\> O prompt gerado preserva explicitamente o que já funciona? Existe lista de "verde que precisa continuar verde"?

\*\*Falha típica:\*\* prompt de correção que quebra o que a auditoria elogiou.

\### G11 — Guard de orçamento

\> Todo subagente no bloco 5 tem limite declarado de contexto/custo (nº de arquivos, nº de capturas, nº de iterações)?

\*\*Falha típica:\*\* "explore o repositório". Contexto explode.

\### G12 — Guard de escopo alheio

\> Se o prompt gerado mexe em repositório real, exige snapshot \`git status --porcelain\` antes/depois e proíbe tocar em arquivos fora do item?

\*\*Falha típica:\*\* correção de contraste que reformata \`package.json\`.

\### G13 — Guard de match verificação-escopo

\> O verificador cego B do bloco 6 é \*\*do domínio do escopo\*\*? (visual→crítico visual; áudio→ouvinte cego; texto→leitor cego; código→reviewer cego; dados→analista independente)

\*\*Falha típica:\*\* tarefa de áudio com "revisor de texto". Não pega o problema real.

\### G14 — Guard de premissas

\> Toda suposição feita na Fase 2 está registrada em \`## Premissas\`, com data e flag \`a ratificar\`? Nenhuma premissa está escondida?

\*\*Falha típica:\*\* skill assume "voz masculina" sem dizer; usuário recebe áudio de voz errada.

\## Scope-adapted verification

Tabela canônica (\`references/scope-matrix.md\`):

| Escopo | Evidência | Verificador A (regra) | Verificador B (percepção) | Gate |

|---|---|---|---|---|

| \*\*Visual\*\* | screenshots, frames, gravação de tela | spec/rule reviewer (regras + antes/depois, sem código) | crítico visual cego (antes/depois embaralhado, sem código, sem regras) | nada acima de "Menor" |

| \*\*Áudio\*\* | waveform, espectrograma, AB test anonimizado, transcrição | spec checker (sample rate, formato, latência, compliance) | ouvinte cego (N clipes, identifica "alvo" e avalia naturalidade) | MOS ≥ 4/5 + AB identification < 50% |

| \*\*Texto\*\* | diff antes/depois, readability, tabela de fontes | rule compliance (tom, terminologia, SSOT) | leitor cego (lê ambos sem saber qual é qual; avalia clareza + precisão + tom) | leitor prefere "depois" + precisão factual 100% |

| \*\*Código\*\* | diff, testes, coverage, perf | test checker (independente do autor) | code reviewer cego (só o diff, sem raciocínio do autor) | testes verdes + cobertura não cai + complexidade não sobe |

| \*\*Dados\*\* | métricas, CSV, testes estatísticos | schema/quality checker | analista independente (reproduz do raw) | reprodução > 95% + edge cases documentados |

| \*\*Misto\*\* | por domínio | por domínio | por domínio | todos os gates + \*\*consistência cruzada\*\* (áudio casa com texto na tela, código casa com dados) |

\## Output format

A skill entrega \*\*três artefatos\*\*:

1\. \*\*O prompt\*\* dentro de um bloco \` \`\`\`text \`\`\` \`, com as 9 seções, pronto para copiar/colar.

2\. \*\*\`lacunas.md\`\*\*: tabela \`ID | Lacuna | Pergunta feita | Resposta/Premissa | Status\`.

3\. \*\*\`guards.md\`\*\*: checklist dos 14 guards com \`✓\`/\`✗\` e justificativa em 1 linha.

Se algum guard falhar, o prompt \*\*não é entregue\*\* — a skill volta para Fase 2 ou 3 e informa qual guard falhou.

\## Exemplo de uso (o que o usuário vê)

\*\*Usuário:\*\* "quero um prompt pra gerar a narração do meu poema, uns 2 minutos"

\*\*Skill — Fase 1:\*\* \`Escopo detectado: Áudio + Texto. Sub-escopos: síntese de voz, revisão de transcrição.\`

\*\*Skill — Fase 2 (perguntas bloqueantes):\*\*

1\. \`\[bloqueante\]\` Idioma e variante (pt-BR / pt-PT / outro)?

2\. \`\[bloqueante\]\` Voz: masculina, feminina, neutra? Tem referência em arquivo?

3\. \`\[premissa padrão: sem música de fundo\]\` Música de fundo?

4\. \`\[premissa padrão: MP3 44.1 kHz\]\` Formato de entrega?

5\. \`\[premissa padrão: 2 min ± 10 s\]\` Duração alvo exata?

6\. \`\[bloqueante\]\` Onde vai tocar (podcast, reels, audiobook)?

7\. \`\[premissa padrão: sem clonagem\]\` Clonagem de voz específica ou voz genérica?

\*\*Usuário responde 3, e as outras viram premissas.\*\*

\*\*Skill — Fase 3:\*\* gera prompt com \`TRACKS\` (não \`CENA\`), \`VERIFICAÇÃO\` com \`ouvinte cego\` (não crítico visual), gate \`MOS ≥ 4/5 + AB < 50%\`, evidência \`waveform + espectrograma + 5 clipes anonimizados\`.

\*\*Skill — Fase 4:\*\* roda os 14 guards. G13 (match verificação-escopo) passa porque o verificador é ouvinte cego, não revisor de texto. G03 passa porque MOS tem fonte (ITU-T P.800 como benchmark, ou \`proposto a validar\` se o usuário não citou). Entrega.

\## Anti-padrões que a skill evita

\- Gerar prompt na primeira resposta sem perguntar nada → viola G02.

\- Copiar template visual para demanda de áudio → viola G01 e G13.

\- Inventar regra para preencher lacuna → viola G04.

\- Deixar o autor se autoaprovar → viola G05.

\- Aceitar "parece bom" como critério → viola G06.

\- Guard que sempre passa → viola G09.

\- Tocar arquivo fora do item → viola G12.

\- Assumir sem registrar → viola G14.