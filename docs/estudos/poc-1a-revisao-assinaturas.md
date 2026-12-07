# PoC-1a (revisão) — Uso das assinaturas Claude Pro e ChatGPT Plus em ferramenta local pessoal

- **Data:** 2026-12-07 (todas as fontes foram consultadas nesta data)
- **Substitui** as recomendações das seções 13 e 14 do [estudo original](poc-1a-viabilidade.md). O restante dele (pesquisa de mercado, segurança, metodologia editorial) continua válido.
- **Status:** aguardando aprovação

## Requisitos considerados nesta revisão

1. Usar as assinaturas **Claude Pro** e **ChatGPT Plus** já contratadas, **sem custo adicional de API**. Orçamento adicional: **US$ 0**.
2. O PodcastIA é, nesta etapa, uma **ferramenta local de uso pessoal**, executada no computador do responsável e **não oferecida a terceiros**. O conteúdo produzido poderá ser publicado no YouTube.
3. Somente mecanismos oficiais. Nada de engenharia reversa, endpoints privados, extração de cookies, reaproveitamento indevido de tokens ou contorno de limites.
4. Voz e transcrição: soluções **locais e gratuitas**, compatíveis com o hardware disponível (Ryzen 7 5700X, 16 GB de RAM, Radeon RX 7600).
5. Viabilidade técnica e conformidade contratual analisadas **separadamente**.

## O que mudou em relação à primeira versão

A primeira versão não usou duas fontes oficiais decisivas:

- **Anthropic:** o artigo de suporte *Use the Claude Agent SDK with your Claude plan* (30 de outubro de 2026) diz que, quando o usuário está conectado com o plano Claude, **o Agent SDK e o `claude -p` consomem dos limites da assinatura**. Mudanças planejadas nesse uso foram **suspensas**. Ou seja, a Anthropic reconhece e contabiliza esse uso pelo assinante.
- **OpenAI:** o *Sign in with ChatGPT* tem a modalidade **"ChatGPT plan usage"**, documentada para **aplicativos de código aberto e executados localmente**. Ela permite chamar a Responses API com um token OAuth do usuário, com o consumo descontado do plano ChatGPT, sem chave de API.

A primeira versão também tratava "produto para terceiros" e "ferramenta pessoal" de forma indistinta. As restrições mais fortes de ambos os fornecedores se aplicam ao primeiro caso.

---

## 1. Restrições por contexto de uso

### 1.1 Produto distribuído a terceiros (fora do escopo atual)

| Fornecedor | Regras |
| --- | --- |
| Anthropic | É proibido a desenvolvedores terceiros oferecer login do Claude.ai, encaminhar requisições pelas credenciais de planos Free/Pro/Max/Ultra **em nome dos seus usuários**, e coletar, guardar ou intermediar credenciais e tokens. Produtos para outras pessoas devem usar chave de API ou *linked billing* (assinaturas não podem ser vinculadas). O Agent SDK exige aprovação prévia para oferecer login do claude.ai em produtos. Embutir o Claude Code em produtos requer os Termos Comerciais. |
| OpenAI | No *ChatGPT plan usage*, aplicativos pagos ou hospedados remotamente passam por formulário de interesse e aprovação. A autenticação pelo App Server do Codex não é permitida para serviços comerciais ou hospedados. É proibido compartilhar credenciais. |

**Consequência:** se o PodcastIA um dia for oferecido a outras pessoas, esse caminho deixa de valer e será preciso usar chaves de API ou programas aprovados. A arquitetura de adaptadores (ADR 0004) já permite essa troca.

### 1.2 Ferramenta local de uso pessoal (escopo atual)

| Fornecedor | O que as fontes dizem | Avaliação |
| --- | --- | --- |
| Anthropic | Há uma ressalva expressa para o usuário final que entra **no binário do Claude Code, sem modificação, com a própria assinatura**. `claude setup-token` é documentado "para CI e scripts" e **exige assinatura**. Os limites de Pro/Max/Ultra pressupõem **"uso comum e individual do Claude Code e do Agent SDK"**. O suporte confirma que o Agent SDK e o `claude -p` consomem os limites da assinatura. O que é proibido: aplicativos que **falseiam a própria identidade** perante os servidores ou que **encaminham tráfego de terceiros** contra os limites da assinatura. | **Permitido, com ressalvas.** Restam três riscos. (a) A expressão "uso comum" é subjetiva; um volume alto e contínuo pode extrapolá-la. (b) A Anthropic suspendeu, mas não cancelou, mudanças no uso do SDK pela assinatura. (c) A Anthropic pode aplicar as restrições sem aviso. |
| OpenAI | O *ChatGPT plan usage* é destinado a "aplicativos de código aberto e executados localmente", com registro dinâmico de cliente, sem segredo nem chave. Assinantes **Go, Plus, Pro e Business** elegíveis podem usá-lo. Há uma divergência: a página de solicitação de *client ID* fala em parceiros comerciais selecionados, mas ela trata de clientes web e nativos registrados, não do fluxo dinâmico. Para o Codex, a documentação prevê o login ChatGPT em automação para usuários que precisam dos limites ChatGPT em vez de chave de API, com o aviso de que chave é o padrão recomendado. | **Permitido, com ressalvas.** (a) O recurso está em *preview*. (b) A elegibilidade de um app pessoal privado só se confirma no fluxo oficial: se a conta não for elegível, a API responde `subscription_sharing_user_not_eligible`. (c) Os Termos de Uso proíbem extração automatizada; usar as interfaces programáticas oficiais criadas para esse fim é uma leitura razoável, mas não uma garantia escrita. |

### 1.3 Publicação no YouTube do conteúdo gerado

| Tema | Anthropic (Termos do Consumidor) | OpenAI (Termos de Uso) |
| --- | --- | --- |
| Propriedade das saídas | A Anthropic **cede ao usuário** seus direitos sobre as saídas, desde que ele cumpra os termos | O usuário **é dono** das saídas |
| Uso comercial | Nenhuma proibição de uso comercial das saídas foi encontrada. Só serviços de "avaliação" são não comerciais | Nenhuma proibição geral; é vedado usar as saídas para treinar modelos concorrentes |
| Divulgação | A Política de Uso proíbe falsear a origem do conteúdo e enviar trabalho assistido por IA sem atribuição adequada | É proibido apresentar saídas como produzidas por humanos. A política de compartilhamento e publicação (2022) pede indicar com clareza que o conteúdo é gerado por IA, atribuí-lo ao autor e revisá-lo antes de publicar |
| Personificação | Proibido personificar pessoas reais ou induzir a erro sobre a origem | Proibido usar a imagem ou a voz de alguém sem consentimento de forma que confunda |

Somam-se as regras do YouTube: marcação de conteúdo sintético realista; políticas de conteúdo inautêntico e de personas de IA em temas sensíveis (seção 8 do estudo original).

**Conclusão para publicação:** é **permitido**, desde que o episódio deixe claro que dois participantes são IAs e que as vozes são sintéticas, que o apresentador seja identificado como autor e que haja revisão humana antes de publicar.

---

## 2. Viabilidade técnica

### 2.1 Anthropic: Claude Code com a conta Claude

| Tema | Resultado |
| --- | --- |
| **Autenticação** | `claude` com login da conta (navegador). `claude setup-token` gera token de 1 ano para scripts (exige assinatura). Credenciais ficam em `~/.claude/.credentials.json` no Windows. **Atenção:** `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` ou variáveis de provedor de nuvem têm precedência sobre a assinatura e passariam a cobrar pela API. |
| **Execução não interativa** | `claude -p` (modo *print*). `--bare` **não** usa a assinatura e não deve ser usado. |
| **Comunicação com a aplicação local** | O servidor Node inicia `claude -p` como processo filho e lê eventos NDJSON da saída padrão (`--output-format stream-json --verbose`). Alternativa: o Agent SDK em TypeScript, que inicia o binário oficial e expõe eventos tipados. |
| **Streaming** | `--include-partial-messages` emite trechos parciais; no SDK, `includePartialMessages`. |
| **Interrupção** | No SDK, `interrupt()` no modo de entrada contínua. Na CLI, a documentação indica SIGINT. No Windows, o PodcastIA encerraria o processo filho daquela fala. Como o orquestrador guarda o que foi apresentado, abandonar a fala não perde nada. |
| **Sessões** | Guardadas em `~/.claude/projects/<diretório>/*.jsonl`; `--resume`, `--continue`, *fork*. **Recomendação:** não depender delas. A transcrição canônica é a do PodcastIA (ADR 0006); cada fala é uma chamada independente com `--no-session-persistence` (SDK: `persistSession: false`). |
| **Desativar ferramentas** | `--tools ""` desativa todas as embutidas (verificado). `--disallowedTools "*"` também. `--strict-mcp-config` sem `--mcp-config` evita MCP. `--setting-sources` restrito evita configurações, hooks e CLAUDE.md do usuário. `--system-prompt-file` **substitui o prompt inteiro** (verificado). Executar num diretório temporário vazio. |
| **Modelos** | Apelidos `sonnet` (Sonnet 5.5), `opus` (Opus 5.5, padrão do Pro desde a v2.1.280) e `haiku` (Haiku 5.5). **Evitar `fable` e as variantes `[1m]`:** a documentação indica que podem consumir **créditos de uso** em vez dos limites do plano. |
| **Modelo efetivo** | Disponível: o campo `model` das mensagens do assistente e as chaves de `modelUsage`. |
| **Cota e limites** | Janela de 5 horas e limite semanal, mais limites por família (Opus, Sonnet), **sem números publicados**. Ao esgotar, o Claude Code bloqueia até o horário de reinício ("You've hit your session limit · resets …"). Visibilidade: evento `rate_limit_event` com `status` (`allowed`, `allowed_warning`, `rejected`), `utilization`, `resetsAt` e `errorCode: "credits_required"`. Há novas tentativas automáticas para erro 429. |
| **Risco de cobrança** | Em `-p`, **pedidos de créditos de uso são cobrados sem confirmação**, se os créditos estiverem ativados na conta. Para garantir US$ 0, os **créditos de uso devem ficar desativados** (Settings > Usage). Isso é uma ação sua. |

### 2.2 OpenAI: "Sign in with ChatGPT" — ChatGPT plan usage (caminho principal)

| Tema | Resultado |
| --- | --- |
| **Autenticação** | OAuth 2.0 com PKCE (S256), aberto no navegador do sistema. Registro dinâmico (`client_id=dynamic_agent_client` no primeiro login), sem segredo nem chave de API. Redirecionamento por *loopback* em `127.0.0.1` (a documentação desaconselha `localhost`). Escopos `offline_access resource.invoke chatgpt.tokens.use.direct`; `ext_agent_host_id` estável e obrigatório. Token de acesso dura 1 hora e o de renovação 30 dias, renovado de forma rotativa. Revogação ao sair. |
| **Chamada** | `POST https://api.openai.com/v1/responses` com `Authorization: Bearer`, **`stream: true` e `store: false` obrigatórios**. O histórico vai inteiro em `input`. Campos não aceitos: `max_output_tokens`, `temperature`, `previous_response_id`, `prompt_cache_retention` e outros. |
| **Comunicação com a aplicação local** | HTTPS direto do servidor Node, sem processo filho. |
| **Streaming** | Eventos `response.output_text.delta`, `response.completed`, `response.failed` e `response.incomplete`. Só `response.completed` conta como sucesso. |
| **Interrupção** | Cancelar a requisição HTTP (`AbortSignal`). |
| **Sessões** | Nenhuma no servidor (`store: false`). A continuidade vem da transcrição do PodcastIA. |
| **Ferramentas** | Simplesmente não declaradas. Não há execução de comandos nem acesso a arquivos. |
| **Modelos** | `GET /v1/models` com o mesmo token, filtrando `visibility == "list"`, o que traz o `slug` e o **`display_name`**. Os exemplos oficiais usam `gpt-6.2-sol` e `gpt-6.1-sol`. |
| **Modelo efetivo** | Campo `model` da resposta. Se é um snapshot datado ainda está **a confirmar**. |
| **Cota e limites** | O consumo sai dos limites do plano; no Plus, a janela de 5 horas é **compartilhada entre todos os apps** que usam o plano. Dá para definir um **teto semanal por aplicativo** (Settings > Usage). Ao esgotar, o erro é `subscription_sharing_usage_limit_exceeded` (HTTP 429), inclusive no meio de um stream; a documentação recomenda não deduzir o horário de reinício. |
| **Risco de cobrança** | Existe a opção "permitir que outros apps usem créditos após atingir o limite". Para garantir US$ 0, ela **deve ficar desligada**. Isso é uma ação sua. |
| **Requisitos de interface** | Botão "Continue with ChatGPT", aviso "Using ChatGPT plan" e link "Manage usage". Cabem no `/control`. |
| **Limitações** | É um *preview*. Sem limite de tokens por parâmetro: o tamanho da fala é controlado por instrução e por corte no próprio PodcastIA. |

### 2.3 OpenAI: Codex CLI/SDK com a conta ChatGPT (alternativa)

| Tema | Resultado |
| --- | --- |
| Autenticação | `codex login` (navegador ou `--device-auth`). `codex exec` reaproveita o login. Credenciais em `~/.codex/auth.json` ou no cofre do sistema (`cli_auth_credentials_store = "keyring"`). |
| Execução e comunicação | `codex exec --json` gera eventos JSONL; `--ephemeral` não grava sessão; `--skip-git-repo-check`; `-m` escolhe o modelo; `-c` sobrescreve configurações. |
| Streaming | Por item (`item.*`), não por trecho de texto. O Codex SDK em TypeScript **não documenta** streaming nem cancelamento. |
| Ferramentas | Não há uma chave única: `features.shell_tool=false`, *sandbox* `read-only`, `web_search="disabled"`, sem MCP. O conjunto de instruções embutido é de agente de programação (`model_instructions_file` substitui; alcance **a confirmar**). |
| Modelo efetivo | **Não informado** no `codex exec --json`. Só o App Server notifica reencaminhamento (`model/rerouted`). Isso **conflita com a regra de nunca trocar de modelo em silêncio**. |
| Cota | Estimativas oficiais de mensagens locais por 5 horas no Plus: GPT-6.2 Sol 17–180; GPT-6.1 Terra 35–285; GPT-6 Luna 350–3.000. Créditos extras só por compra manual. |

**Conclusão:** o Codex serve **só como plano B** caso a conta não seja elegível ao *ChatGPT plan usage*. Se for usado, os eventos registram "modelo efetivo: não informado".

---

## 3. Consumo de cota por episódio

Os fornecedores não publicam quanto um pedido consome da cota; a OpenAI só dá estimativas de "mensagens" para o Codex. Assim, a única avaliação honesta é **medir**. Pelo modelo de custos do estudo original (cenário provável):

| Duração | Pedidos por IA | Prompt no fim do episódio |
| --- | --- | --- |
| 30 min | ~29 | ~11 mil tokens |
| 60 min | ~58 | ~19 mil tokens |
| 90 min | ~87 | ~28 mil tokens |

- **OpenAI (Plus):** se um pedido valer o mesmo que uma "mensagem" do Codex, 58 pedidos numa hora representariam **32% a mais de 300%** da janela de 5 horas do GPT-6.2 Sol, e 20% a 165% no GPT-6.1 Terra. É provável que episódios de 60–90 minutos **esgotem a janela**.
- **Anthropic (Pro):** sem números publicados. O Sonnet tende a render mais que o Opus. O `rate_limit_event` permite medir a utilização em tempo real.
- **As cotas são compartilhadas** com o seu uso pessoal do ChatGPT, do Claude, do Codex e do Claude Code.

### Estratégias para operar com custo zero

1. **Medir antes de gravar:** sessões curtas de 10–15 minutos na PoC-1b, registrando a utilização antes e depois de cada uma.
2. **Episódios em blocos:** quando a cota acabar, o episódio **pausa com o motivo registrado** e é retomado depois do reinício. Como o vídeo final é renderizado depois, a partir da gravação, a pausa não aparece no resultado.
3. **Modelos mais econômicos em cota:** Sonnet em vez de Opus; GPT-6.1 Terra em vez do 6.2 Sol, se a qualidade editorial se mantiver.
4. **Contexto enxuto:** prompt de sistema curto e resumo do histórico antigo em conversas longas, o que reduz o volume por pedido.
5. **Nunca trocar de modelo em silêncio.** Se uma IA ficar sem cota, ela não é substituída por outra; a pausa é explícita.
6. **Teto por aplicativo** no ChatGPT, para preservar parte da cota para o seu uso pessoal.

---

## 4. Voz e transcrição locais e gratuitas

| Função | Recomendação | Licença | Hardware | Observações |
| --- | --- | --- | --- | --- |
| TTS | **Piper** (`piper-tts`, servidor HTTP oficial) | Motor GPL-3.0, usado como **processo separado**. Vozes pt-BR: `cadu` e `jeff` (dados CC0, voz base `rdh` também CC0); `faber` (dados CC0, base `hifi_tts_92`, **licença da base a confirmar**) | CPU (pacotes oficiais para Windows) | Rápido; servidor HTTP na porta 5000 com `/synthesize` |
| TTS | **Kokoro-82M** | Apache-2.0 (código e pesos). Depende do espeak-ng (GPL-3.0) para português, instalado à parte | CPU (sem caminho oficial para GPU AMD no Windows) | Vozes `pf_dora` (feminina), `pm_alex` e `pm_santa` (masculinas). O cartão avisa que o suporte a idiomas não ingleses pode ser fraco |
| STT | **whisper.cpp** com Vulkan | MIT (código e pesos do Whisper) | **RX 7600 via Vulkan** (compilação oficial `-DGGML_VULKAN=1`); Windows suportado | Modelos multilíngues (`large-v3-turbo` e outros); `whisper-server` HTTP; timestamps por palavra experimentais |
| STT (pós-produção) | faster-whisper em CPU (int8) | MIT | CPU | Timestamps por palavra estáveis, para legendas |

Notas:
- **Duas vozes distintas** para as IAs: as combinações candidatas são Kokoro `pf_dora` + `pm_alex`, ou Piper `cadu` + `jeff`. A escolha sai de um teste cego de qualidade em pt-BR (PoC-4).
- Excluídos para uso monetizado: XTTS-v2 (licença CPML, uso comercial não confirmado) e F5-TTS (pesos não comerciais).
- **Instalações e downloads de modelos** só com a sua autorização, na etapa correspondente.

---

## 5. Segurança nesta configuração

1. **Ambiente controlado do processo filho:** o PodcastIA inicia o `claude` com uma **lista de variáveis permitidas** e **recusa iniciar** se encontrar `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_USE_*` ou `OPENAI_API_KEY`. Isso impede que alguma chave desvie a cobrança da assinatura para a API.
2. **Nenhuma ferramenta:** Claude Code com `--tools ""`, `--strict-mcp-config`, configurações restritas e diretório temporário vazio; Responses API sem ferramentas declaradas.
3. **Isolamento:** um processo ou uma requisição por fala de cada IA, com prompt de sistema próprio e nenhum estado compartilhado além da transcrição. As falas dos outros participantes entram como dados citados, conforme o estudo original.
4. **Tokens OAuth da OpenAI** guardados fora do repositório, numa pasta de dados do usuário com permissões restritas, ou no cofre do sistema, e **nunca registrados em logs**. O PodcastIA não lê nem copia as credenciais do Claude Code: quem as usa é o próprio binário.
5. **Sem engenharia reversa:** o protocolo de controle interno da CLI (stdin) não é usado, porque não é documentado publicamente. Para interromper uma fala, encerra-se o processo, ou usa-se `interrupt()` do SDK oficial.

---

## 6. Matriz revisada (ferramenta local pessoal)

| Caminho | Técnico | Contratual (uso pessoal) | Custo adicional | Modelo efetivo | Recomendação |
| --- | --- | --- | --- | --- | --- |
| **Claude Code CLI (`claude -p`) + Claude Pro** | ✅ streaming, sem ferramentas, prompt próprio | ✅ com ressalvas (binário oficial; uso reconhecido pelo suporte) | US$ 0 com créditos desativados | ✅ | **Principal (Anthropic)** |
| Agent SDK (TS) + Claude Pro | ✅ (`interrupt()` limpo) | ⚠️ uso reconhecido pelo suporte, mas a documentação do SDK direciona produtos para chave de API e diz que o SDK é regido pelos Termos Comerciais | US$ 0 com créditos desativados | ✅ | Alternativa, se a latência da CLI for ruim |
| **ChatGPT plan usage + ChatGPT Plus** | ✅ HTTP direto, streaming, sem ferramentas | ✅ com ressalvas (documentado para apps locais; *preview*) | US$ 0 com créditos para apps desligados | ✅ (snapshot a confirmar) | **Principal (OpenAI)** |
| Codex CLI/SDK + ChatGPT Plus | ⚠️ sem streaming de texto no SDK, harness de programação | ⚠️ documentado como avançado; chave de API recomendada | US$ 0 | ❌ não informado | Plano B |
| APIs pagas | ✅ | ✅ | ❌ (> US$ 0) | ✅ | Fora do orçamento; reservado para distribuição futura |

---

## 7. Pontos ainda não esclarecidos

| Ponto | Como esclarecer, sem custo |
| --- | --- |
| Uma conta Plus pessoal num app privado é elegível ao *ChatGPT plan usage*? | No primeiro login pelo fluxo oficial: elegível ou `subscription_sharing_user_not_eligible` |
| Quanto um pedido consome das cotas do Plus e do Pro | Medição na PoC-1b (`rate_limit_event`; painel de uso do ChatGPT) |
| Um podcast regular cabe em "uso comum e individual" (Anthropic)? | Pergunta por escrito ao suporte da Anthropic (opcional, gratuita) |
| `model` da Responses API traz snapshot datado? | Primeira chamada real |
| Comportamento de `claude -p` ao bater o limite: código de saída e mensagem | Observação na PoC-1b |
| Licença da voz base do Piper `faber` (`hifi_tts_92`) | Leitura do cartão da voz base antes da PoC-4 |

## 8. Riscos residuais

1. **Mudança de política:** a Anthropic suspendeu mudanças no uso do SDK pela assinatura; o *ChatGPT plan usage* é *preview*. Qualquer um pode mudar. Mitigação: adaptadores substituíveis e nenhuma dependência de detalhes internos.
2. **Cota insuficiente** para episódios longos. Mitigação: gravação em blocos, modelos econômicos, medição.
3. **Interpretação de "uso comum"**, com aplicação sem aviso. Mitigação: uso pessoal, volume moderado, nenhum compartilhamento e nenhuma automação contínua sem o apresentador.
4. **Cobrança acidental:** créditos de uso ativados ou variáveis de chave de API presentes. Mitigação: verificação obrigatória antes de cada episódio (seção 5) e confirmação sua dos ajustes de conta.

---

## 9. Plano revisado da PoC-1b (custo adicional zero)

**Pré-requisitos (ações suas, antes de qualquer execução real):**
- confirmar que os **créditos de uso** estão desativados no Claude (Settings > Usage);
- confirmar que a opção **"permitir que outros apps usem créditos"** está desligada no ChatGPT;
- opcionalmente, definir um **teto semanal** para o app no ChatGPT;
- ter o **Claude Code instalado e conectado** à sua conta.

**Etapas:**

1. **Identidade configurável** (ADR 0009): `config/studio.json`, remoção do roster fixo, nome de exibição do modelo e fornecedor no palco, marcador de simulação.
2. **Registro de adaptadores e eventos** (emenda da ADR 0004):
   - evento `meta` com o modelo efetivo, nunca inventado;
   - evento de **cota** (utilização, reinício, bloqueio);
   - **pausa automática e explícita** quando uma IA fica sem cota.
3. **Adaptador `claude-code-cli`:**
   - `claude -p` com `--output-format stream-json --verbose --include-partial-messages`, `--tools ""`, `--strict-mcp-config`, `--system-prompt-file`, `--no-session-persistence` e `--model sonnet` (configurável);
   - diretório temporário vazio e ambiente filtrado;
   - interrupção pelo encerramento do processo da fala.
4. **Adaptador `openai-chatgpt-plan`:**
   - login OAuth com PKCE pelo *loopback* do próprio servidor (`http://127.0.0.1:<porta>/auth/callback`);
   - armazenamento protegido dos tokens e renovação rotativa;
   - `/v1/models` para escolha do modelo e nome de exibição;
   - Responses em streaming com cancelamento;
   - tratamento dos erros `subscription_sharing_*`;
   - elementos de interface exigidos no `/control`.
5. **Plano B `codex-exec`**, só se a conta não for elegível: `codex exec --json --ephemeral`, ferramentas desligadas, modelo efetivo "não informado".
6. **Construtor de contexto, destinatário da fala, apresentador por texto e registro da sessão** como no plano original, acrescentando a **utilização de cota por fala**.
7. **Testes:** binário e servidor falsos locais. **Nenhuma chamada real em testes automatizados.**
8. **Execuções reais** (só com sua aprovação): sessões de 10–15 minutos para medir cota e qualidade, seguindo a metodologia editorial do estudo original.

**Critérios de aceitação:**
- US$ 0 em cobranças, conferido nas páginas de faturamento;
- utilização de cota medida por minuto de episódio;
- modelo efetivo registrado, ou "não informado";
- pausa explícita ao esgotar a cota;
- nenhuma ferramenta de agente ativa;
- nenhum segredo em logs ou no repositório.

**Dependências novas previstas:** nenhuma obrigatória. O Claude Code e o Codex são instalados por você; a chamada à Responses API usa `fetch` nativo do Node. O Agent SDK só entra se a alternativa for aprovada.

---

## Fontes adicionais desta revisão

Todas consultadas em 2026-12-07. Somam-se às 41 do estudo original.

| Fonte | Uso | Leitura |
| --- | --- | --- |
| https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan (30 out. 2026) | SDK e `-p` consomem os limites da assinatura; mudanças suspensas | Completa |
| https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account | Assinaturas e apps nativos; proibição de falsear identidade e de encaminhar tráfego de terceiros | Completa |
| https://support.claude.com/en/articles/18467148-use-your-claude-platform-account-in-a-third-party-app | *Linked billing*; assinaturas não podem ser vinculadas | Completa |
| https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans | Ativar e desativar créditos de uso | Completa |
| https://code.claude.com/docs/en/legal-and-compliance.md | Trechos literais de autenticação e uso | Completa |
| https://code.claude.com/docs/en/headless.md, /cli-reference.md, /errors.md, /model-config.md | `-p`, flags, limites, modelos | Parcial (`headless` e `cli-reference` completos) |
| https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode.md, /sessions.md, /typescript.md | Interrupção, sessões, `rate_limit_event` | Parcial |
| https://developers.openai.com/siwc e /siwc/quickstart | *Sign in with ChatGPT* | Completa |
| https://developers.openai.com/siwc/token-sharing-open-source (visão geral, /sign-in, /models-and-inference, /errors-and-recovery, /profiles-and-sessions, /token-reference, /preview-limitations, /codex-app-server) | *ChatGPT plan usage*: OAuth, inferência, erros, limites | Parcial (sign-in e models-and-inference) |
| https://developers.openai.com/siwc/request-client-id e /siwc/ui-ux-guidelines | Registro de cliente e requisitos de interface | Completa |
| https://learn.chatgpt.com/codex/sign-in-with-chatgpt | Planos elegíveis e limites compartilhados | Completa |
| https://learn.chatgpt.com/docs/auth e /codex/auth/ci-cd-auth | Login ChatGPT no Codex; automação avançada | Completa |
| https://learn.chatgpt.com/docs/non-interactive-mode, /docs/codex-sdk, /codex/app-server, /codex/use-cases, /docs/models | `codex exec`, SDK, App Server, casos de uso, reencaminhamento | Parcial |
| https://openai.com/policies/sharing-publication-policy/ (14 nov. 2022) | Publicação de conteúdo gerado | Completa |
| https://openai.com/policies/service-terms/ (13 nov. 2026) | Termos específicos (Codex, voz) | Completa |
| https://github.com/hexgrad/kokoro, https://github.com/OHF-Voice/piper1-gpl (BUILDING, API_HTTP, CLI), https://github.com/ggml-org/whisper.cpp (e releases), https://github.com/espeak-ng/espeak-ng | TTS e STT locais no Windows | Completa / parcial (releases) |
