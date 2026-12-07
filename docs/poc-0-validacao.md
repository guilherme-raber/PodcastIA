# Validação da PoC-0

- **Data:** 2026-12-07
- **Ambiente:** Windows 11 Home (build 26300), Node 24.22.3, npm 11.19.1, sem privilégios de administrador
- **Branch:** `feat/poc-0`

Um critério só aparece como **validado** quando há evidência registrada: um teste automatizado ou uma verificação manual descrita abaixo. *Parcial* indica que parte do critério não foi verificada; a lacuna está descrita.

## Verificações automatizadas

| Verificação | Resultado |
| --- | --- |
| `npm run typecheck` (servidor sem DOM, web sem Node, testes) | sem erros |
| `npm test` | **47 testes, 5 arquivos, todos passando** |
| Clone limpo da branch → `npm ci` → `npm run check` → `npm run build` | sucesso; `npm ci` relatou 0 vulnerabilidades |
| Teste de fumaça do build de produção (`node dist/node/server/main.js`) | `/stage/` e `/control/` 200 com CSP; `/stage` → 301; `/../package.json` e `/%2e%2e/package.json` → 404; Host `evil.example` → 403 |

Os testes também foram checados contra **mutações**: remover o cancelamento da Voice ou o abort da Mind na interrupção faz o teste de interrupção falhar. Na primeira versão, essas mutações passavam despercebidas; o teste foi reforçado.

### O que os testes cobrem

- `test/core/reducer.test.ts`: ciclo de vida, rejeição de 15 transições inválidas, normalização e limites do tema, cronômetro só com tempo ativo, separação gerado/apresentado, pausa preservando a fala, interrupção (com e sem texto apresentado), eventos tardios descartados, pergunta ao apresentador, encerramento durante uma fala.
- `test/core/orchestrator.test.ts` (relógio simulado): alternância automática sem sobreposição, streaming monotônico, pausa de 3 min sem nenhuma mudança e retomada do mesmo ponto, interrupção sem temporizadores residuais e sem retomada, espera de 10 min por resposta do apresentador, encerramento sem eventos tardios, cronômetro em 10 min com pausa, e 5 sementes × 120 ações aleatórias sem violar invariantes.
- `test/core/simulated.test.ts`: Voice palavra a palavra com pausa, retomada e cancelamento; Mind com latência, destinatário e abort.
- `test/core/protocol.test.ts`: comandos válidos e 13 formas de mensagem inválida.
- `test/server/gateway.test.ts` (WebSocket real): loopback por padrão, endereços externos recusados na configuração, Host/Origin/papel/caminho inválidos recusados, comandos e transmissão para várias telas, erros sem derrubar a conexão, `/stage` somente leitura, reconexão do palco e do controle recuperando o estado.

## Teste real da interface

Feito no navegador integrado (Chromium) do app, com `/stage` em viewport emulado de 1920×1080 (escala calculada = 1) e `/control` em outra aba, primeiro em `npm run dev` e depois em `npm start`.

| Cenário | Observado |
| --- | --- |
| Definir tema e iniciar pela interface | Tema exibido no palco; "No ar"; cronômetro avançando |
| Alternância e destaque | GPT e Claude alternando; quem fala fica realçado, com a luz na cor dele e a onda animada; legenda avança palavra por palavra com "Claude → GPT" |
| Pausar | Por 4 s, legenda, cronômetro (00:45) e atividades **idênticos** |
| Retomar | A mesma frase continuou do ponto exato; cronômetro seguiu de 00:45 |
| Segurar Espaço (interromper) | Fala de Claude marcada como *interrompida*; só a primeira frase como apresentada, o resto como descartado; palco com "Apresentador · com a palavra" |
| Soltar Espaço | Claude respondeu numa **fala nova** ("Justo, eu estava me alongando…"); a fala cortada continuou *interrompida* |
| Pergunta ao apresentador | Palco: "aguardando resposta" e legenda "Claude → Apresentador" mantida; nenhuma IA falou por 10 s; ao responder, quem retomou foi Claude (que perguntou) |
| Encerrar / Novo episódio | "Encerrado"; cronômetro congelado em 00:09 por mais de 4 s; fala em curso marcada como interrompida; novo episódio voltou à preparação mantendo o tema |
| Recarregar o palco no meio do episódio | Estado completo recuperado (tema, fase, apresentador aguardando, legenda) |
| Reiniciar o servidor | O controle mostrou "reconectando" e voltou sozinho para "conectado"; o estado anterior se perdeu (limitação conhecida, em memória) |
| Console do navegador e log do servidor | Sem erros, exceto as falhas de WebSocket esperadas durante o reinício; nenhuma violação de CSP em produção |

Problemas encontrados e corrigidos durante esse teste:

1. `npm run dev` reiniciava em loop (o `node --watch` detectava o arquivo temporário do Vite). Corrigido com `--watch-path`.
2. A legenda em duas linhas encostava no rótulo do apresentador. Os participantes subiram 40 px e a legenda ficou limitada a duas linhas.

## Critérios de aceitação

| # | Critério | Situação | Evidência |
| --- | --- | --- | --- |
| 1 | Roda com `npm install` + `npm run dev` no PowerShell, sem admin e sem Docker | **Validado** | Clone limpo + execução nesta máquina sem admin |
| 2 | Tema definido no controle aparece no palco; não inicia com tema vazio | **Validado** | Teste do reducer + teste de interface |
| 3 | IAs alternam sozinhas; nunca duas falas ativas | **Validado** | Testes de orquestrador e invariantes + interface |
| 4 | Só quem fala fica realçado e com a onda ativa | **Validado** | Capturas e atributos `data-floor`/`data-activity` |
| 5 | Pausa congela; retomada continua do ponto | **Validado** | Testes + interface |
| 6 | Encerrar congela o estado final; é possível iniciar outro episódio | **Validado** | Testes + interface |
| 7 | Cronômetro com erro ≤ 1 s em 10 min | **Parcial** | Validado com relógio simulado. A extrapolação no navegador não foi medida durante 10 min reais |
| 8 | Interrupção corta a fala em até ~200 ms; o contexto registra o corte | **Parcial** | O estado muda na mesma operação (testes) e a interface já refletia o corte na leitura feita 400 ms depois. A latência visual de 200 ms **não foi medida** |
| 9 | Pergunta ao apresentador aguarda a resposta | **Validado** | Testes (10 min simulados) + interface (10 s) |
| 10 | `/stage` sem controles, 1920×1080 exatos, funcionando no OBS | **Parcial** | Sem controles e 1920×1080 validados no Chromium. **OBS não testado** (ver limitações). Desde a [ADR 0010](adr/0010-obs-opcional.md), o OBS é opcional e esta verificação não bloqueia nenhuma etapa |
| 11 | Telas sincronizadas; recarregar recupera o estado | **Validado** | Testes de reconexão + interface |
| 12 | `src/core` não importa DOM nem Node | **Validado** | `npm run typecheck` com as duas configurações |
| 13 | Testes passando e ADRs registradas | **Validado** | 47/47; ADRs 0001–0005 |

## Limitações conhecidas

- **OBS Studio não foi testado.** O OBS está instalado nesta máquina, mas a integração (Browser Source, renderização, desempenho e captura de áudio) não foi exercitada. Primeiro passo recomendado: seguir a seção *Configuração no OBS Studio* do README e conferir o palco e a fluidez das animações.
- **Fluidez das animações não medida.** O painel do navegador estava oculto durante os testes, e o Chromium limita a animação nessa condição (cerca de 2 fps). As capturas pegaram algumas transições CSS no meio. As animações foram conferidas por quadros isolados, não em movimento contínuo.
- **Teclado e mouse reais:** "segurar Espaço" foi testado com eventos de teclado sintéticos. Segurar o botão com o mouse não foi testado. A confirmação de "Encerrar" (`window.confirm`) foi substituída durante o teste automatizado.
- **Estado em memória:** reiniciar o servidor perde o episódio.
- **Palco sem indicador de desconexão:** se a conexão cair, o palco congela em silêncio (só o controle avisa). Isso é intencional para não poluir a gravação, mas o apresentador não sabe se o palco no OBS está conectado.
- **Fala do apresentador sem texto:** sem STT, ela entra no contexto como um marcador.
- **Conteúdo simulado genérico:** as frases servem só para exercitar a dinâmica e não refletem a qualidade de uma conversa real.
- **Vários controles abertos ao mesmo tempo** são aceitos, mas não coordenados (por exemplo, dois "segure para falar").
- **Fontes**: Sitka e Segoe UI Variable existem no Windows 11; em outros sistemas há fontes alternativas. Para renders reproduzíveis, a direção é usar fontes de licença aberta dentro do projeto (a definir na PoC-1a e na PoC-3).
- **Nomes fixos no código:** os participantes "Claude" e "GPT" estão em `DEFAULT_ROSTER`. Será substituído pela identidade configurável na PoC-1b ([ADR 0009](adr/0009-identidade-de-participantes.md)).
