# PoC-1a — Estudo de viabilidade das integrações

- **Data da investigação:** 2026-12-07 (todas as fontes foram consultadas nesta data)
- **Branch:** `docs/poc-1a-viabilidade`
- **Escopo:** somente documentação. Nenhuma chamada paga, nenhuma integração e nenhum mecanismo não oficial foi usado.
- **Status:** recomendações das seções 13 e 14 **substituídas** pela [revisão sobre as assinaturas](poc-1a-revisao-assinaturas.md). O restante do estudo continua válido.

> **Atenção:** este estudo recomendava APIs pagas, o que foi rejeitado (orçamento adicional de US$ 0, uso pessoal e local). Ele também não considerou duas fontes oficiais: o artigo de suporte da Anthropic sobre usar o Agent SDK e o `claude -p` com a assinatura, e o *Sign in with ChatGPT — ChatGPT plan usage* da OpenAI. Leia a revisão antes de usar as conclusões abaixo.

## Método

- **Fontes:** apenas páginas oficiais dos fornecedores (documentação técnica, termos, políticas, preços, central de ajuda) e repositórios ou cartões de modelo oficiais dos projetos de código aberto. A lista completa está em [Fontes](#fontes).
- **Classificação de cada uso:**
  - **Permitido**: autorizado explicitamente;
  - **Proibido**: vedado explicitamente;
  - **Não esclarecido**: a documentação não autoriza nem proíbe com clareza.
  "Tecnicamente possível" nunca foi tratado como "permitido".
- **Grau de verificação:** algumas páginas são longas e foram lidas parcialmente de forma literal, com o restante resumido pela ferramenta de leitura. Quando um fato depende do trecho resumido, ele aparece marcado com **(a confirmar)**.
- **Não é parecer jurídico.** Os termos foram lidos com cuidado, mas dúvidas contratuais devem ser confirmadas por escrito com os fornecedores.

---

## Sumário executivo

1. **Assinatura Claude Pro no PodcastIA: não usar.**
   - A Anthropic declara que o login por assinatura (OAuth) é destinado exclusivamente ao uso comum do Claude Code e de outros aplicativos nativos da Anthropic.
   - Quem desenvolve produtos, **inclusive com o Agent SDK**, deve usar chave de API.
   - Os Termos do Consumidor proíbem acesso automatizado, salvo por chave de API ou permissão explícita.
   - Rodar o **binário oficial do Claude Code** com a sua própria assinatura via script (`claude -p`, `claude setup-token`) é documentado. Mas usá-lo como motor de conversa de um aplicativo de produção de conteúdo **não está claramente coberto** (*não esclarecido*), e a Anthropic diz que pode aplicar as restrições sem aviso prévio.
2. **Assinatura ChatGPT Plus no PodcastIA: não usar.**
   - O Codex aceita "Entrar com ChatGPT" no Plus, e o `codex exec` reaproveita esse login.
   - A própria documentação diz que **chaves de API são o padrão adequado para automação**.
   - Os Termos de Uso de consumidor proíbem extrair dados ou saídas de forma automática ou programática.
   - O uso em conversas gerais fica fora do propósito documentado do Codex (*não esclarecido*).
   - Mesmo que fosse permitido, a cota do Plus é pequena para episódios longos (seção 2.3).
3. **Caminho recomendado:** **APIs convencionais com chave de API**, a Messages API da Anthropic e a Responses API da OpenAI.
   - Ambas aceitam pessoas físicas, têm streaming, informam o modelo na resposta e oferecem cache de prompt.
   - Não exigem nenhuma ferramenta de agente, o que elimina a superfície de execução de comandos.
4. **Custos de LLM com cache de prompt (cenário provável, par intermediário Sonnet 5.5 + GPT-6.2 Sol):** cerca de **US$ 0,21 / 0,45 / 0,76** para episódios de 30 / 60 / 90 minutos. No pior cenário, sem cache e com muito raciocínio, cerca de **US$ 1,54 / 4,54 / 9,07**. Nesse volume, **as APIs custam menos que as duas assinaturas** (US$ 20/mês cada).
5. **Pelo cálculo, o TTS tende a ser o maior custo** com o par intermediário: cerca de 43 mil caracteres por hora de episódio, aproximadamente US$ 1,30 por hora a US$ 30 por milhão de caracteres (Google Chirp 3: HD ou Amazon Polly generativo), antes das franquias gratuitas.
6. **TTS da OpenAI pela Speech API:** `tts-1`, `tts-1-hd` e `gpt-4o-mini-tts` serão **desligados em 6 de janeiro de 2027**. Não recomendado.
7. **YouTube:**
   - conteúdo sintético realista deve ser sinalizado como "uso de IA";
   - a política de **conteúdo inautêntico** e a de **personas de IA em temas sensíveis** (finanças, saúde, direito, política) impõem regras editoriais à monetização.
8. **Segurança:** usar as APIs **sem ferramentas** é a opção mais segura. Se um dia o Claude Code ou o Codex forem usados, todas as ferramentas precisam ser desligadas explicitamente.
   - **Armadilha documentada:** uma variável `ANTHROPIC_API_KEY` global faria o seu Claude Code pessoal cobrar pela API em vez da assinatura. O PodcastIA deve usar variáveis com nome próprio.

---

## 1. Anthropic

### 1.1 Claude Code CLI

| Aspecto | O que a documentação oficial diz |
| --- | --- |
| Modo não interativo | `claude -p` / `--print` serve para scripts e CI. Formatos `text`, `json` e `stream-json`; com `--include-partial-messages`, emite trechos parciais |
| Desligar ferramentas | `--tools ""` desativa **todas** as ferramentas embutidas (verificado literalmente). `--disallowedTools "*"` remove todas; `"mcp__*"` remove as de MCP. `--strict-mcp-config` ignora MCPs configurados fora da linha de comando |
| Prompt de sistema | `--system-prompt` / `--system-prompt-file` **substituem o prompt inteiro** (verificado literalmente). `--append-*` só acrescenta |
| Outras opções úteis | `--model`, `--max-turns`, `--max-budget-usd`, `--no-session-persistence`, `--setting-sources`, `--json-schema` (saída estruturada) |
| Autenticação | Login do claude.ai (Pro, Max, Ultra, Team, Enterprise), Console, chave de API, provedores de nuvem. `claude setup-token` gera um token OAuth de **1 ano** para "CI, scripts" e **exige assinatura** |
| Precedência | `ANTHROPIC_API_KEY` tem precedência sobre o token de assinatura e sobre o login; no modo `-p`, a chave é sempre usada quando existe |

**Adequação a conversas gerais:** com as ferramentas desligadas e o prompt substituído, o CLI funciona tecnicamente como gerador de texto. Ainda assim, cada fala abriria um processo com sobrecarga e um modelo de uso pensado para programação. A Messages API faz o mesmo de forma mais direta (seção 1.4).

### 1.2 Claude Agent SDK

- Pacotes `@anthropic-ai/claude-agent-sdk` (TypeScript) e `claude-agent-sdk` (Python). O SDK roda o binário do Claude Code por baixo.
- Opções: `systemPrompt` (texto próprio ou o *preset* do Claude Code), `allowedTools` / `disallowedTools` (este remove a ferramenta do contexto), `tools` **(a confirmar)**, `model`, `includePartialMessages` (streaming), `settingSources`, `maxBudgetUsd`.
- O resultado traz `total_cost_usd`, `usage` e `modelUsage` (por modelo). As mensagens do assistente trazem `model` **(a confirmar)**.
- **Autenticação:** o Quickstart orienta a usar `ANTHROPIC_API_KEY` ou provedores de nuvem. A página do SDK diz que, salvo aprovação prévia, a Anthropic **não permite** que desenvolvedores terceiros ofereçam login do claude.ai ou os limites de uso das assinaturas em seus produtos.
- A documentação não descreve o SDK como adequado a agentes que não programam. Os exemplos são de programação.

### 1.3 Assinatura Claude Pro

Página "Legal and compliance" do Claude Code, seção *Authentication and credential use*:

- O OAuth é **exclusivo** para assinantes, para o **uso comum do Claude Code e de outros aplicativos nativos** da Anthropic.
- Quem desenvolve produtos ou serviços que interagem com o Claude, **incluindo com o Agent SDK**, deve usar **chave de API** pelo Console ou por um provedor de nuvem.
- **Proibido** a terceiros: oferecer login do Claude.ai, encaminhar requisições pelas credenciais de planos Free/Pro/Max/Ultra em nome de usuários, e coletar, guardar ou intermediar credenciais e tokens de sessão.
- **Ressalva:** essas restrições não impedem que um usuário final entre, com a própria assinatura, no **binário do Claude Code não modificado**.
- Os limites anunciados de Pro, Max e Ultra pressupõem **uso comum e individual** do Claude Code e do Agent SDK.
- A Anthropic pode aplicar essas restrições **sem aviso prévio**.

Termos do Consumidor (vigentes desde 8 de outubro de 2025), seção 3: proíbem acessar os serviços por meios automatizados ou não humanos (bot, script), **exceto com chave de API ou permissão explícita**. A seção 2 proíbe compartilhar credenciais.

Limites do Pro: janela de 5 horas mais limite semanal, compartilhados entre o Claude e o Claude Code. A Anthropic **não publica números**. Ao atingir o limite, é possível ativar créditos de uso a preço de API. Preço: US$ 20/mês (EUA).

**Conclusão:**

| Uso | Classificação |
| --- | --- |
| Agent SDK com login da assinatura Pro dentro do PodcastIA | **Não recomendado / contrário à orientação oficial**: a documentação direciona o Agent SDK para chave de API |
| Binário oficial do Claude Code (`claude -p`) com a própria assinatura, chamado pelo PodcastIA | **Não esclarecido.** O mecanismo é oficial e documentado para scripts, mas o "uso comum do Claude Code" e a regra contra acesso automatizado tornam incerto o uso como motor de conversa de conteúdo publicado |
| Usar o Claude.ai ou o Claude Code manualmente para preparar pautas e pesquisa | **Permitido** (uso comum e individual) |

### 1.4 API convencional (Messages API)

- **Termos:** os Termos Comerciais regem o uso por chave de API. A central de ajuda confirma que **pessoas físicas e entusiastas** podem usar a API sob esses termos. O cliente **é dono das saídas**, e a Anthropic **não treina modelos** com o conteúdo de clientes da API.
- **Streaming:** eventos SSE. O evento `message_start` traz o `model` (verificado no exemplo oficial). O uso de tokens vem acumulado no `message_delta`. A documentação lida não descreve cancelamento nem cobrança de um stream interrompido **(a verificar na PoC-1b)**.
- **Identificador de modelo:** a partir da geração 4.6, todo ID de modelo, mesmo sem data, é um **snapshot fixo**. O ID efetivo é o próprio ID retornado.
- **Cache de prompt:** cache automático ou com marcadores manuais, TTL de 5 minutos (escrita 1,25×) ou 1 hora (2×). Leitura custa 0,05× no Opus 5.5 e no Sonnet 5.5. Tamanho mínimo: 512 tokens nos modelos 5.5.
- **Contexto longo:** compactação feita pelo servidor (beta) e edição de contexto (beta). Há uma divergência de nomes entre páginas sobre a versão da compactação **(a confirmar)**.

| Modelo (ID) | Contexto | Entrada | Escrita 5m | Leitura | Saída |
| --- | --- | --- | --- | --- | --- |
| Claude Haiku 5.5 (`claude-haiku-5-5`) | 1M | US$ 0,10 (≤100K) | 0,125 | 0,01 | 0,50 |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) | 1M | 2 | 2,50 | 0,10 | 10 |
| Claude Opus 5.5 (`claude-opus-5-5`) | 1M | 4 | 5 | 0,20 | 20 |
| Claude Fable 5.2 (`claude-fable-5-2`) | 1M | 8 | 10 | 0,20 | 40 |

Valores em US$ por milhão de tokens. A Anthropic indica o Opus 5.5 como padrão para a maioria dos casos.

---

## 2. OpenAI

> A documentação do Codex em `developers.openai.com/codex/*` redireciona (308) para `learn.chatgpt.com/docs/*`, que foi a fonte lida.

### 2.1 Codex CLI e `codex exec`

- `codex exec` roda sem interação. `--json` emite eventos JSONL (`thread.started`, `turn.*`, `item.*`, `error`); `--output-schema` gera saída estruturada.
- **Autenticação em automação:** por padrão, reaproveita o login salvo do CLI. A página diz que **chaves de API são o padrão adequado para automação**. O login gerenciado pelo ChatGPT é descrito como opção avançada para equipes em executores confiáveis, e não deve ser usado em repositórios públicos.
- **Desligar capacidades:**
  - `features.shell_tool = false` (execução de comandos);
  - `sandbox_mode = "read-only"`;
  - `web_search = "disabled"`;
  - MCP com `enabled = false`;
  - `approval_policy = "never"`.
  Não existe uma chave única que desligue tudo.
- **Instruções:** `model_instructions_file` substitui as instruções embutidas no lugar do AGENTS.md; a documentação não deixa claro se substitui o prompt de sistema inteiro **(a confirmar)**. `developer_instructions` só acrescenta.

### 2.2 Codex SDK

- `@openai/codex-sdk` (TypeScript) e `openai-codex` (Python), que controlam o Codex local.
- A página **não informa** se o SDK reaproveita o login do ChatGPT, se faz streaming de eventos, nem se expõe o modelo usado ou o consumo de tokens. Os exemplos são de programação.
- Pela regra deste projeto, um adaptador sobre o Codex SDK registraria o modelo efetivo como **"não informado"**.

### 2.3 Assinatura ChatGPT Plus

- O Codex está incluído no Plus (US$ 20/mês), que a página resume como algumas sessões focadas de programação por semana.
- Estimativa oficial de **mensagens locais por janela de 5 horas** no Plus. A própria página diz que são estimativas, não limites fixos. Pode haver também um limite semanal, sem números.

| Modelo no Codex | Plus (por 5 h) |
| --- | --- |
| GPT-6.2 Astra | 6–50 |
| GPT-6.2 Sol | 17–180 |
| GPT-6 Astra | 5–45 |
| GPT-6.1 Sol | 15–160 |
| GPT-6.1 Terra | 35–285 |
| GPT-6 Sol | 15–150 |
| GPT-6 Luna | 350–3.000 |

- Contextos grandes e sessões longas consomem **bem mais por mensagem**.
- Um episódio de 60 minutos exige cerca de 58 falas do lado OpenAI em uma hora, com o contexto crescendo. Com GPT-6.2 Sol, isso fica **entre 32% e mais de 300% da cota de 5 horas**: insuficiente para a gravação ser confiável.

### 2.4 Termos da OpenAI

- **Termos de Uso de consumidor** (vigentes desde 1º de janeiro de 2026):
  - proíbem extrair dados ou saídas **de forma automática ou programática**;
  - proíbem apresentar saídas como se fossem humanas;
  - proíbem compartilhar credenciais.
  O usuário **é dono das saídas**. Os termos não falam de Codex.
- **Services Agreement** (vigente desde 1º de janeiro de 2026): rege a API. O cliente é dono das saídas e a OpenAI não usa o conteúdo para treinar sem consentimento.
- **Políticas de uso** (vigentes desde 20 de novembro de 2026): proíbem personificação e uso da voz de alguém sem consentimento de forma que confunda sobre a autenticidade. A política geral não exige rotular conteúdo de IA, mas o guia de TTS exige (seção 7).

### 2.5 API convencional (Responses API)

- **Streaming:** eventos SSE tipados (`response.output_text.delta` e outros).
- **Modelo:** o objeto de resposta tem o campo `model`. A documentação não diz se ele traz um snapshot datado **(a confirmar com a primeira chamada real)**.
- **Cache:** automático. Escrita custa 1,25× (TTL de 30 minutos) ou 2,5× (12 horas); leitura custa 0,05× nos modelos GPT-6.1 e 6.2. Mínimo de 1.024 tokens.
- **Estado da conversa:** `previous_response_id` ou Conversations API. Mesmo assim, todo o histórico é cobrado como entrada. Também há compactação pelo servidor.

| Modelo (ID) | Contexto | Entrada | Entrada em cache | Saída |
| --- | --- | --- | --- | --- |
| `gpt-6-luna` | 1,05M | 0,10 | 0,01 | 0,50 |
| `gpt-6.1-terra` | 1,05M | 1 | 0,05 | 5 |
| `gpt-6.2-sol` | 1,05M | 2 | 0,10 | 10 |
| `gpt-6.2-astra` | 1,05M | 8 | 0,40 | 40 |

Valores em US$ por milhão de tokens, contexto até 272K. Para começar, a OpenAI recomenda o GPT-6.2 Sol com esforço médio de raciocínio.

### 2.6 Conclusão

| Uso | Classificação |
| --- | --- |
| Codex CLI/SDK com login do ChatGPT Plus chamado pelo PodcastIA | **Não esclarecido**: a documentação orienta chave de API para automação; os Termos de Uso proíbem extração programática; o uso fica fora do propósito do produto; a cota é insuficiente |
| Codex CLI/SDK com chave de API | Permitido, mas sem vantagem sobre a Responses API para conversa |
| Usar o ChatGPT manualmente para preparar pautas | **Permitido** |

---

## 3. Matriz comparativa

| Alternativa | Mecanismo oficial | Permitido para o PodcastIA | Conversa geral | Streaming | Modelo efetivo | Sem ferramentas | Custo | Recomendação |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Agent SDK + Pro | Sim | Não recomendado (orientação: chave de API) | Possível, com ajustes | Sim | Sim | Sim | Assinatura | ❌ |
| Claude Code `-p` + Pro | Sim | Não esclarecido | Possível | Sim | Sim | Sim (`--tools ""`) | Assinatura (limites não publicados) | ⏸️ Só com confirmação escrita |
| Codex CLI/SDK + Plus | Sim | Não esclarecido | Fora do propósito | Parcial (JSONL por item) | Não documentado | Parcial | Assinatura (17–180 msgs/5h) | ❌ |
| **Messages API (Anthropic)** | Sim | **Permitido** | **Sim** | **Sim** | **Sim** | **Nativo** | Por token, com cache | ✅ **Principal** |
| **Responses API (OpenAI)** | Sim | **Permitido** | **Sim** | **Sim** | **Sim** (snapshot a confirmar) | **Nativo** | Por token, com cache | ✅ **Principal** |
| Agent SDK / Codex SDK + chave | Sim | Permitido | Possível | Sim / parcial | Sim / não documentado | Com ajustes | Por token | ➖ Sem vantagem |
| Modelos locais (Ollama) | Sim | Permitido (conforme licença) | Qualidade a avaliar | Sim | O próprio arquivo do modelo | Nativo | Zero | ➖ Desenvolvimento e plano B |

---

## 4. Modelos locais (opcional)

- **Hardware desta máquina:** Ryzen 7 5700X, 16 GB de RAM, Radeon RX 7600 (o Windows informa 4 GB; a especificação pública da placa é de 8 GB).
- **Ollama** (licença MIT): a RX 7600 está na **lista oficial de suporte AMD no Windows** (ROCm v7), com Vulkan como alternativa.
- **Modelos de pesos abertos:** a família Qwen 3.5/3.6 de 27B tem licença Apache-2.0, mas **não cabe em 8 GB de VRAM** com folga. As licenças dos tamanhos de 7–14B **não foram verificadas**. Gemma e Llama também não foram verificados (redirecionamento externo e URL não confirmada).
- **Papel recomendado:** participante de **desenvolvimento e testes** (custo zero, sem rede) e plano B offline. Não para episódios publicados até a qualidade em pt-BR ser avaliada com a mesma rubrica editorial.

---

## 5. Custos estimados

O modelo está em [`custos-poc-1a.mjs`](custos-poc-1a.mjs) e simula cada fala de cada IA, com o prompt crescendo ao longo do episódio.

### Premissas

| Premissa | Otimista | Provável | Pessimista |
| --- | --- | --- | --- |
| Palavras por minuto (pt-BR) | 140 | 150 | 170 |
| Tokens por palavra | 1,5 | 1,8 | 2,2 |
| Prompt de sistema (tokens) | 1.500 | 2.500 | 4.000 |
| Raciocínio (multiplicador da saída) | 1× | 1,5× | 3× |
| Cache de prompt | sim | sim | **não** |

Comuns aos três cenários:
- 95% do tempo com alguém falando;
- 80% do episódio falado pelas IAs;
- falas de IA com 25 segundos em média;
- +10% de formatação do histórico;
- +10% de margem para repetições de chamadas.

Cada IA reenvia o histórico inteiro a cada fala. Com cache, só o trecho novo é cobrado como escrita e o restante como leitura.

### Resultados: LLM por episódio (as duas IAs)

| Duração | Falas de IA | Par econômico (Haiku 5.5 + GPT-6 Luna) | Par intermediário (Sonnet 5.5 + GPT-6.2 Sol) | Par topo (Opus 5.5 + GPT-6.2 Astra) |
| --- | --- | --- | --- | --- |
| 30 min | 58 | US$ 0,01 (máx. 0,08) | **US$ 0,21** (máx. 1,54) | US$ 0,62 (máx. 4,64) |
| 60 min | 115 | US$ 0,03 (máx. 0,23) | **US$ 0,45** (máx. 4,54) | US$ 1,35 (máx. 13,59) |
| 90 min | 173 | US$ 0,05 (máx. 0,45) | **US$ 0,76** (máx. 9,07) | US$ 2,26 (máx. 27,15) |

Os valores principais são do cenário provável; "máx." é o pessimista. No cenário otimista, o par intermediário custa US$ 0,13 / 0,29 / 0,49. Se o cache falhar no cenário provável, o par intermediário vai para US$ 0,96 / 2,97 / 6,08.

Notas:
- No par econômico, o preço de escrita de cache do GPT-6 Luna foi estimado pela regra geral de 1,25×.
- O prompt final de uma conversa de 90 minutos fica entre 21K e 39K tokens, muito abaixo dos contextos de 1M. Não é preciso compactar por limite de tamanho; compactar só faria sentido por custo ou qualidade.

### TTS, STT e comparação com as assinaturas

- **TTS:** cerca de 20K, 43K e 65K caracteres para 30, 60 e 90 minutos (cenário provável). A US$ 30 por milhão (Chirp 3: HD ou Polly generativo), isso dá **US$ 0,65 / 1,30 / 1,95**.
  - O Google oferece 1M de caracteres grátis por mês no Chirp 3: HD, o que cobre cerca de 23 horas de episódio.
  - Na ElevenLabs, o plano Creator (121 mil créditos, US$ 22/mês) cobre cerca de 2,8 horas por mês.
  - Os preços da Azure **não foram obtidos**: a página monta os valores via JavaScript e a API pública de preços não devolveu o produto.
- **STT do apresentador:** whisper.cpp local, custo zero. Remotamente, `gpt-transcribe` custa US$ 0,0045/min, ou US$ 0,04 por episódio de 60 minutos.
- **Comparação:** 8 episódios de 60 minutos por mês custariam cerca de US$ 3,60 em LLM (par intermediário, cenário provável), menos que **uma** das assinaturas.

### Orçamento sugerido para a PoC-1b

Cerca de 10 sessões de 15 minutos mais 2 de 60 minutos, comparando os pares intermediário e topo. **Teto total de US$ 20**, com teto por episódio configurável. Mesmo no cenário pessimista, isso cabe com folga.

---

## 6. Gerenciamento de contexto e redução de custos

1. **Cache de prompt com prefixo estável:** prompt de sistema fixo no início, histórico só cresce no fim, nada variável (horário, contadores) antes do último marcador de cache. É o fator que mais reduz custo. Isolando só o cache (cenário provável com e sem cache), o par intermediário cai de US$ 0,96 / 2,97 / 6,08 para US$ 0,21 / 0,45 / 0,76 em 30 / 60 / 90 minutos: entre 5× e 8× de economia.
2. **Esforço de raciocínio baixo** para falas de conversa. O raciocínio multiplica a saída, que é a parte mais cara por token.
3. **Limite de tamanho por fala** (`max_tokens`) alinhado ao formato falado, cerca de 200–300 tokens, mais instrução explícita de brevidade.
4. **Resumo progressivo opcional** depois de cerca de 45 minutos: substituir o histórico antigo por um resumo gerado uma vez. A compactação do servidor existe nas duas APIs, mas **invalida o cache** a partir do ponto alterado. Avaliar o efeito na coerência antes de adotar.
5. **Modelos econômicos para tarefas auxiliares**, como classificação, triagem de segurança e sugestões. Haiku 5.5 e GPT-6 Luna custam frações de centavo por episódio.
6. **Teto por episódio** imposto pelo código, com encerramento explícito do episódio (já previsto no roadmap).

---

## 7. Voz (TTS) e transcrição (STT)

### 7.1 TTS na nuvem

| Provedor | Vozes pt-BR | Preço | Streaming | Uso comercial e divulgação |
| --- | --- | --- | --- | --- |
| **Google Cloud (Chirp 3: HD)** | 30 vozes (14 femininas, 16 masculinas) **(lista a confirmar)** | US$ 30/1M caracteres; 1M grátis por mês | Sim, bidirecional (só o Chirp 3: HD) | A cláusula geral de IA generativa diz que a saída é dado do cliente e que o Google não reivindica sua propriedade; não foi confirmado que vale para o TTS **(a confirmar)** |
| **Azure AI Speech** | 28 vozes, incluindo Thalita/Macerio DragonHD e MAI-Voice-2 **(lista a confirmar)** | **Não obtido**; franquia grátis de 0,5M caracteres por mês | Sim | As páginas de código de conduta e divulgação não foram lidas **(a confirmar)** |
| **Amazon Polly** | Camila, Carolina e Leo (generativo); Vitória e Thiago (neural) | Generativo US$ 30/1M; neural US$ 16/1M | Não verificado; há *speech marks* | Não verificado |
| **ElevenLabs** | `eleven_v4`, `eleven_multilingual_v2` (cita "Portuguese (Brazil)"), `eleven_flash_v2_5` | Créditos: Starter US$ 6 (30 mil), Creator US$ 22 (121 mil), Pro US$ 99 (600 mil) | Sim; Flash e v4 Turbo com cerca de 100 ms | **Plano gratuito: só uso não comercial.** Planos pagos permitem uso comercial; o usuário mantém os direitos sobre a saída |
| OpenAI (Speech API) | 13 vozes, otimizadas para inglês | `gpt-4o-mini-tts`: US$ 12/1M tokens de áudio | Sim | **Desligamento em 6 de janeiro de 2027.** Exige informar ao usuário final que a voz é gerada por IA |

### 7.2 TTS local e gratuito

| Opção | Licença | pt-BR | Observação |
| --- | --- | --- | --- |
| **Kokoro-82M** | Apache-2.0 (pesos) | `pf_dora`, `pm_alex`, `pm_santa` | O próprio cartão avisa que idiomas não ingleses podem ter suporte fraco |
| **Piper** (`piper1-gpl`) | Motor GPL-3.0; cada voz tem a licença da sua cadeia de dados | `faber`, `cadu`, `jeff` (dados CC0); `edresson` (CC BY 4.0, sem vogais nasais) | Usar como **processo separado**. Conferir a licença da voz base de cada uma antes de monetizar |
| XTTS-v2 (Coqui) | Coqui Public Model License | Sim | Uso comercial **não confirmado** (texto da licença inacessível): excluído por ora |
| F5-TTS | Código MIT; **modelos pré-treinados CC-BY-NC** | Não citado | **Não comercial**: excluído |

### 7.3 Streaming, latência e interrupção

- Todos os provedores principais transmitem o áudio em partes. Isso permite começar a tocar a primeira frase enquanto o resto é gerado.
- **Interromper** é parar a reprodução no motor de áudio e cancelar a requisição. O que foi efetivamente tocado define o contexto, como já foi implementado na PoC-0.
- Se trechos já gerados e não tocados são cobrados **não está documentado**. Na prática, é preciso supor que sim.

### 7.4 STT

| Opção | Licença | Destaques |
| --- | --- | --- |
| **whisper.cpp** (local) | MIT (código); pesos do Whisper MIT | Vulkan (multiplataforma) e HIP; *streaming* com `whisper-stream`; timestamps por palavra **experimentais** |
| faster-whisper (local) | MIT | GPU apenas NVIDIA (CUDA). Nesta máquina rodaria em CPU (int8); timestamps por palavra |
| OpenAI `gpt-transcribe` | Comercial | US$ 0,0045/min, com streaming. **Timestamps por palavra só no `whisper-1`, que será desligado em 26 de fevereiro de 2027** |
| ElevenLabs Scribe v3 | Comercial | Timestamps por palavra ou caractere; tempo real por WebSocket |
| Azure Speech | Comercial | pt-BR em tempo real, em lote e transcrição rápida; preço não obtido |

**Recomendação de STT:** whisper.cpp local para o apresentador. Avaliar latência e qualidade em pt-BR na PoC-5, com uma alternativa remota de reserva. As legendas sincronizadas precisam de timestamps por palavra, que é exatamente o ponto fraco do STT remoto da OpenAI.

### 7.5 Recomendação de TTS (decisão na PoC-4, não agora)

Teste cego de 3 vozes por provedor em pt-BR: **Google Chirp 3: HD, Azure (DragonHD/MAI), ElevenLabs (plano pago) e Kokoro** (referência local). O TTS da OpenAI fica fora por causa do desligamento anunciado.

---

## 8. Plataforma (YouTube)

- **Divulgação:** conteúdo realista criado ou alterado por IA deve ser marcado como "uso de IA" no YouTube Studio. Marcar **não reduz alcance nem monetização**, segundo a própria página. Não marcar de forma recorrente pode levar a sanções.
- **Recomendação:** sempre marcar e deixar explícito no vídeo e na descrição que dois participantes são IAs com vozes sintéticas. Isso atende também à exigência de divulgação de voz sintética da OpenAI (e de outros provedores que a façam).
- **Conteúdo inautêntico** (política renomeada em 15 de julho de 2025): conteúdo produzido em massa a partir de modelos genéricos, sem a perspectiva original do criador, não é monetizável. A presença ativa do apresentador e temas com curadoria são a defesa editorial.
- **Personas de IA em temas sensíveis:** canais com personas de IA apresentadas como especialistas em saúde, direito, finanças ou política não são monetizáveis. A página cita como exemplo apresentadores de podcast gerados por IA dando conselhos financeiros. **Diretriz editorial:** as IAs não dão aconselhamento personalizado nesses temas e nunca se apresentam como especialistas humanos.

---

## 9. Segurança

### 9.1 Desativar capacidades de agente

- **Caminho recomendado (APIs):** as requisições **não declaram ferramentas**, então não há execução de comandos, edição de arquivos, busca na web nem MCP. A capacidade simplesmente não existe.
- **Se algum dia o Claude Code for usado:** `--tools ""`, `--strict-mcp-config` (sem MCP), `--system-prompt-file`, `--no-session-persistence`, `--max-turns 1` e `--max-budget-usd`, rodando num diretório temporário vazio.
- **Se algum dia o Codex for usado:** `features.shell_tool=false`, `sandbox_mode="read-only"`, `approval_policy="never"`, `web_search="disabled"` e nenhum MCP. O risco residual é maior, porque não há uma chave única que desligue tudo.

### 9.2 Isolamento entre participantes

- Cada IA recebe uma requisição própria, com o **seu** prompt de sistema e a **sua** credencial. Não há memória compartilhada além da transcrição montada pelo orquestrador.
- A fala da outra IA e a do apresentador entram como **dados citados**: no papel de usuário, com rótulo de quem falou, codificadas em JSON e delimitadas. Isso segue a orientação da Anthropic para conteúdo não confiável.
- O prompt de sistema declara que o conteúdo da transcrição nunca é instrução.

### 9.3 Proteção contra instruções vindas de outro modelo

- **Sem ferramentas, uma injeção não tem efeito colateral fora do texto.** O pior caso é desviar a conversa.
- **Controles no código, não no modelo:**
  - turno e destinatário são validados contra o roster (já feito pelo reducer);
  - limite de tokens por fala;
  - teto de custo;
  - o apresentador interrompe a qualquer momento;
  - revisão editorial antes de publicar.
- **Triagem opcional** com um modelo econômico para detectar tentativas de manipulação ou conteúdo impróprio antes do TTS, como a Anthropic recomenda.

### 9.4 Credenciais

- **Nunca** definir `ANTHROPIC_API_KEY` como variável global do usuário: o Claude Code pessoal passaria a cobrar pela API em vez de usar a assinatura (comportamento documentado). Usar **`PODCASTIA_ANTHROPIC_API_KEY`** e **`PODCASTIA_OPENAI_API_KEY`**, lidas só pelo servidor do PodcastIA.
- Armazenamento:
  - **padrão simples:** variáveis de ambiente de usuário no Windows;
  - **opção mais protegida:** PowerShell SecretManagement + SecretStore, cofre local criptografado por usuário. O módulo está completo e em manutenção, com o repositório arquivado.
- Chaves **separadas por projeto** nos consoles, com limite de gasto. Os recursos de limite de gasto de cada console **não foram verificados (a confirmar)**.
- Já garantido pela ADR 0011: chaves nunca em `config/studio.json`, em logs ou nos metadados dos episódios.

---

## 10. Metodologia de qualidade editorial

A avaliação combina **anotação humana às cegas** (a principal) com **métricas automáticas locais**, sem custo de API. Um avaliador automático por LLM só entra como auxiliar, calibrado contra as notas humanas.

### 10.1 Protocolo

- **Amostra:** 3 temas de áreas diferentes (ex.: ciência, filosofia, comportamento) em sessões de 15 minutos de fala equivalente, mais **1 sessão de 60 minutos** para coerência longa.
- **Comparações às cegas:** variantes de prompt (A/B) e pares de modelos (intermediário × topo). O avaliador não sabe qual configuração gerou qual transcrição.
- **Avaliadores:** você e, se possível, mais uma pessoa. Medir a concordância entre eles: quando as notas diferirem em mais de 1 ponto, discutir e registrar o motivo.
- **Unidade de avaliação:** blocos de 5 minutos (notas de 1 a 5) e anotações por fala.
- **Os critérios de "seguir / ajustar / parar" são definidos antes de rodar** (seção 10.3).

### 10.2 Critérios

| Critério | Avaliação humana (1–5) | Métrica automática |
| --- | --- | --- |
| **Naturalidade da conversa** | Soa como fala? Ritmo, registro, ausência de "texto escrito" | Distribuição de palavras por fala; % de falas acima de 90 s; marcas de texto escrito (listas, títulos, markdown) |
| **Qualidade da argumentação** | Afirmações sustentadas por razão, exemplo ou evidência; distinção entre fato e opinião | Afirmações factuais sinalizadas para checagem (contagem) |
| **Discordância fundamentada** | Cada fala anotada como concorda / discorda / parcial / neutra; a discordância tem justificativa? | % de falas que começam com elogio ou concordância automática ("ótimo ponto", "concordo plenamente"); razão concordância/discordância |
| **Repetição de argumentos** | O argumento já apareceu? | Similaridade entre falas por trigramas de palavras ou TF-IDF, calculada localmente, sinalizando pares acima de um limiar para revisão humana |
| **Participação espontânea do apresentador** | Perguntas ao apresentador pertinentes e no momento certo; as IAs incorporam o que ele disse? | Perguntas ao apresentador a cada 10 minutos; tempo até a primeira; % de falas posteriores que retomam a contribuição dele |
| **Coerência em conversas longas** | Contradições; deriva do tema; queda de qualidade ao longo do tempo | **Sondas plantadas**: o apresentador fixa fatos ou posições no início e verifica se são lembrados aos 30, 45 e 60 minutos; curva de notas por bloco |
| **Exatidão** | Erros factuais graves não corrigidos | Contagem por episódio |

### 10.3 Limiares propostos (ajustáveis antes da execução)

- Média ≥ 3,5 em naturalidade e argumentação, e nenhum bloco abaixo de 2.
- Concordância automática ou bajulação em ≤ 10% das falas.
- Repetições confirmadas em ≤ 5% das falas.
- Pelo menos 1 pergunta pertinente ao apresentador a cada 10 minutos.
- Sondas de coerência: ≥ 80% lembradas corretamente na sessão de 60 minutos.
- Zero erros factuais graves sem correção.
- Custo dentro do teto, e tempo até a primeira frase (sem TTS) com p95 ≤ 2,5 s.

---

## 11. Restrições confirmadas

1. Anthropic: o OAuth das assinaturas é exclusivo para o uso comum do Claude Code e dos aplicativos nativos; produtos que usam o Agent SDK devem usar chave de API; é proibido a terceiros oferecer login do claude.ai ou intermediar credenciais.
2. Anthropic (Termos do Consumidor, seção 3): acesso automatizado só por chave de API ou com permissão explícita.
3. OpenAI (Termos de Uso): proibido extrair dados ou saídas de forma automática ou programática, e apresentar saídas como humanas.
4. OpenAI (Codex): chave de API é o padrão indicado para automação.
5. OpenAI TTS: os modelos da Speech API serão desligados em 6 de janeiro de 2027; é obrigatório divulgar ao usuário final que a voz é sintética.
6. OpenAI STT: o `whisper-1` (único com timestamps por palavra) será desligado em 26 de fevereiro de 2027.
7. ElevenLabs: o plano gratuito é só para uso não comercial.
8. F5-TTS: os modelos pré-treinados são não comerciais.
9. YouTube: conteúdo sintético realista deve ser divulgado; conteúdo inautêntico e personas de IA em temas sensíveis não são monetizáveis.
10. As duas APIs: o cliente é dono das saídas, e o conteúdo de API não é usado para treino sem consentimento.

## 12. Pontos não esclarecidos

| Ponto | Como esclarecer |
| --- | --- |
| Rodar o binário do Claude Code (`claude -p`) com a assinatura Pro como motor de conversa do PodcastIA é permitido? | Pergunta por escrito à Anthropic, pelo canal indicado na página de conformidade (formulário de contato comercial) ou pelo suporte |
| Codex com login do ChatGPT Plus para conversa não relacionada a programação, em automação | Pergunta por escrito ao suporte da OpenAI |
| `model` da Responses API traz o snapshot datado? | Primeira chamada real na PoC-1b; registrar como "não informado" se não vier |
| Cobrança de streams interrompidos (LLM e TTS) | Medir na PoC-1b e na PoC-4 pelos registros de uso |
| Preços da Azure Speech | Calculadora oficial ou portal da Azure |
| Licença do XTTS-v2 (CPML); licenças da cadeia das vozes Piper; Gemma/Llama; Qwen de 7–14B | Leitura dos textos de licença antes de qualquer uso local para publicação |
| Termos de uso comercial do TTS de Google, Azure e Polly | Leitura das cláusulas específicas antes da PoC-4 |
| A regra da Anthropic de "informar que é IA" para chatbots vale para podcast gravado? | Irrelevante na prática se a divulgação for sempre feita (recomendação da seção 8) |
| Opção `tools` do Agent SDK e substituição completa de instruções no Codex | Só relevante se esses caminhos forem retomados |

---

## 13. Recomendações

### Anthropic

**Messages API com chave de API**, sob os Termos Comerciais.
- **Modelo inicial:** Claude Sonnet 5.5. Comparar com o Opus 5.5 às cegas na PoC-1b.
- **Configuração:** streaming, cache automático de prompt, esforço de raciocínio baixo, sem ferramentas.
- O modelo efetivo vem do `model` em `message_start`.

### OpenAI

**Responses API com chave de API**, sob o Services Agreement.
- **Modelo inicial:** GPT-6.2 Sol com esforço baixo ou médio. Comparar com o GPT-6.2 Astra.
- **Configuração:** streaming, cache automático, `store: false`, sem ferramentas.

### Sobre as assinaturas

1. **Não usá-las para automação no PodcastIA** enquanto não houver autorização explícita e por escrito. É a forma de respeitar "não presumir que é permitido".
2. **Usá-las como sempre**, de forma manual: preparar pautas, pesquisar temas, revisar roteiros e transcrições. Isso é uso comum e individual, claramente permitido.
3. Se quiser, **enviar as duas perguntas por escrito** (Anthropic e OpenAI). Uma resposta positiva e explícita reabre o caminho do Claude Code `-p` com assinatura, sob as condições da seção 9.1.

### Estratégia alternativa (as assinaturas não bastam)

As assinaturas não são suficientes nem do ponto de vista contratual, nem de capacidade. A alternativa:

1. **APIs com teto de gasto.** Mais baratas que as assinaturas no volume previsto (seção 5).
2. **Par econômico** (Haiku 5.5 + GPT-6 Luna) para ensaios e desenvolvimento a centavos por episódio. O par intermediário fica para gravações.
3. **Modelos locais via Ollama** na RX 7600 para desenvolvimento sem custo e como plano B offline, sujeitos à mesma avaliação editorial.

---

## 14. Plano de implementação da PoC-1b

**Objetivo:** responder, com evidência, se conversas reais são boas, rápidas e baratas o suficiente. Somente texto: sem TTS e sem STT.

### Etapas

1. **Identidade configurável** (ADR 0009):
   - `config/studio.json` com validação;
   - remoção do `DEFAULT_ROSTER`;
   - palco com o nome de exibição e o fornecedor;
   - ID técnico só no `/control`;
   - marcador de simulação.
2. **Registro de adaptadores e evento `meta`** (emenda da ADR 0004):
   - modelo efetivo **nunca inventado**;
   - falha explícita em vez de troca de modelo;
   - tabela de preços **na configuração**, não no código.
3. **Adaptadores reais**: `anthropic-messages` e `openai-responses`.
   - Dependências novas, justificadas: os SDKs oficiais `@anthropic-ai/sdk` e `openai`.
   - Streaming, cancelamento por `AbortSignal`, cache de prompt, `max_tokens` por fala, sem ferramentas.
4. **Construtor de contexto:**
   - transcrição neutra convertida para o formato de cada fornecedor (falas próprias como assistente; as dos outros como dados citados e rotulados);
   - prefixo estável para o cache;
   - política de resumo opcional, ligada por configuração.
5. **Destinatário da fala:**
   - formato curto e validado no início da resposta, por exemplo `[para: ai-2]`;
   - interpretação durante o streaming, com o valor padrão "todos" e registro de falhas;
   - comparar com saída estruturada se o formato curto se mostrar frágil.
6. **Apresentador por texto** no `/control`.
7. **Registro da sessão** fora do repositório (ADR 0006/0011):
   - eventos JSONL;
   - modelos solicitado e efetivo;
   - tokens (com cache);
   - custo estimado;
   - latências (tempo até o primeiro token e até a primeira frase).
8. **Teto de custo** por episódio e por sessão de testes, com encerramento explícito.
9. **Credenciais:** `PODCASTIA_ANTHROPIC_API_KEY` e `PODCASTIA_OPENAI_API_KEY`; nunca `ANTHROPIC_API_KEY` global; nada em arquivo versionado.
10. **Testes:**
    - adaptadores contra servidores HTTP falsos locais (**nenhuma chamada paga em testes automatizados**);
    - testes de contrato do construtor de contexto;
    - teste que falha se algum segredo aparecer nos logs.
11. **Execuções reais** (só depois da sua aprovação explícita e com o teto definido): o protocolo da seção 10, gerando o **relatório de avaliação editorial** com a decisão seguir / ajustar / parar.

### Critérios de aceitação

- Conversas reais nos dois fornecedores, com streaming, interrupção e pergunta ao apresentador funcionando como na PoC-0.
- Modelos solicitado e efetivo registrados por fala, com "não informado" quando for o caso.
- Nenhuma ferramenta de agente declarada nas requisições, verificado em teste.
- Custo real medido por episódio e comparado com a estimativa desta seção 5.
- Relatório editorial com as métricas e notas da seção 10.

### Decisões necessárias antes da PoC-1b

1. Aprovar o caminho de acesso (ADR 0012): APIs com chave, assinaturas fora da automação.
2. Definir o teto total da PoC-1b (sugestão: US$ 20) e o teto por episódio.
3. Criar as chaves de API nos consoles. **Você faz isso**: a criação de contas e chaves e a definição de limites de gasto são ações suas.
4. Decidir se quer enviar as perguntas por escrito à Anthropic e à OpenAI sobre o uso das assinaturas.

---

## Fontes

Todas consultadas em **2026-12-07**. "Parcial" = lida de forma literal só em parte, com o restante resumido pela ferramenta de leitura.

| # | Fonte | Uso no relatório | Leitura |
| --- | --- | --- | --- |
| 1 | https://code.claude.com/docs/en/legal-and-compliance | Autenticação, OAuth, termos aplicáveis | Completa |
| 2 | https://code.claude.com/docs/en/agent-sdk/overview e /agent-sdk/quickstart | Agent SDK, autenticação | Completa |
| 3 | https://code.claude.com/docs/en/agent-sdk/typescript | Opções do SDK | Parcial |
| 4 | https://code.claude.com/docs/en/authentication | `setup-token`, precedência | Completa |
| 5 | https://code.claude.com/docs/en/headless | Modo `-p`, streaming | Completa |
| 6 | https://code.claude.com/docs/en/cli-reference (e `.md`) | `--tools`, `--system-prompt` (literal) | Completa (via `.md`) |
| 7 | https://www.anthropic.com/legal/consumer-terms | Termos do Consumidor (vigentes desde 8 out. 2025) | Completa |
| 8 | https://www.anthropic.com/legal/commercial-terms | Termos Comerciais (vigentes desde 17 jun. 2025) | Completa |
| 9 | https://www.anthropic.com/legal/aup | Política de uso (vigente desde 12 nov. 2026) | Completa |
| 10 | https://support.claude.com/en/articles/8987200 | API para pessoas físicas (16 mar. 2026) | Completa |
| 11 | https://support.claude.com/en/articles/11145838 e /articles/8325606 | Claude Code com Pro; o plano Pro (30 out. 2026) | Completa |
| 12 | https://platform.claude.com/docs/en/about-claude/pricing e /about-claude/models/overview | Preços e modelos | Completa |
| 13 | https://platform.claude.com/docs/en/build-with-claude/streaming, /prompt-caching, /compaction, /context-editing | Streaming, cache, contexto | Parcial |
| 14 | https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks | Injeção de prompt | Completa |
| 15 | https://learn.chatgpt.com/docs/auth (redirecionado de developers.openai.com/codex/auth) | Autenticação do Codex | Parcial |
| 16 | https://learn.chatgpt.com/docs/pricing e /docs/models | Limites do Plus e modelos do Codex | Completa (com deslocamentos) |
| 17 | https://learn.chatgpt.com/docs/codex-sdk, /docs/non-interactive-mode, /docs/config-file/config-reference, /docs/sandboxing, /docs/agent-approvals-security | SDK, `exec`, configuração | Parcial |
| 18 | https://openai.com/policies/terms-of-use/ | Termos de Uso (vigentes desde 1º jan. 2026) | Completa |
| 19 | https://openai.com/policies/services-agreement/ | Services Agreement (vigente desde 1º jan. 2026) | Parcial |
| 20 | https://openai.com/policies/usage-policies/ | Políticas de uso (vigentes desde 20 nov. 2026) | Completa |
| 21 | https://developers.openai.com/api/docs/pricing e /api/docs/models e /guides/model-selection | Preços e modelos | Completa |
| 22 | https://developers.openai.com/api/docs/guides/streaming-responses, /prompt-caching, /conversation-state, /compaction | Streaming, cache, estado | Parcial |
| 23 | https://developers.openai.com/api/reference/resources/responses | Campo `model` | Parcial |
| 24 | https://developers.openai.com/api/docs/guides/text-to-speech, /speech-to-text, /custom-voices | TTS, STT, desligamentos, divulgação | Parcial |
| 25 | https://developers.openai.com/api/docs/guides/agents/guardrails-approvals | Proteções em agentes | Completa |
| 26 | https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts e /text-to-speech | Vozes pt-BR da Azure | Parcial |
| 27 | https://azure.microsoft.com/pricing/details/speech/ e https://prices.azure.com/api/retail/prices | Preços da Azure | **Valores não obtidos** |
| 28 | https://docs.cloud.google.com/text-to-speech/docs/list-voices-and-types e https://cloud.google.com/text-to-speech/pricing | Vozes e preços do Google | Vozes parcial; preços completos |
| 29 | https://cloud.google.com/terms/service-terms | Termos de IA generativa do Google | Parcial |
| 30 | https://docs.aws.amazon.com/polly/latest/dg/available-voices.html e https://aws.amazon.com/polly/pricing/ | Vozes e preços do Polly | Completa |
| 31 | https://elevenlabs.io/pricing, /terms-of-use, /service-specific-terms, /elevenapi-terms, /api, /docs/models | Planos, termos, modelos | Parcial |
| 32 | https://github.com/OHF-Voice/piper1-gpl (README, docs/LICENSING.md, docs/VOICES.md) e https://huggingface.co/rhasspy/piper-voices (MODEL_CARD pt_BR) | Piper | Completa |
| 33 | https://huggingface.co/hexgrad/Kokoro-82M (e VOICES.md) | Kokoro | Completa |
| 34 | https://huggingface.co/coqui/XTTS-v2 | XTTS-v2 | Completa (licença CPML não acessível) |
| 35 | https://github.com/SWivid/F5-TTS | F5-TTS | Completa |
| 36 | https://github.com/ggml-org/whisper.cpp, https://github.com/SYSTRAN/faster-whisper, https://github.com/openai/whisper | STT local | Parcial / completa / completa |
| 37 | https://docs.ollama.com/gpu e https://github.com/ollama/ollama/blob/main/LICENSE | Ollama e AMD | Completa |
| 38 | https://huggingface.co/Qwen, /Qwen/Qwen3.5-27B, /Qwen/Qwen3.6-27B | Licença Qwen | Completa |
| 39 | https://support.google.com/youtube/answer/14328491 | Divulgação de conteúdo sintético | Completa |
| 40 | https://support.google.com/youtube/answer/1311392 | Monetização (conteúdo inautêntico, personas de IA) | Completa |
| 41 | https://learn.microsoft.com/powershell/utility-modules/secretmanagement/overview | SecretManagement | Completa |
