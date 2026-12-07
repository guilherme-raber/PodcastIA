# PoC-1b — Estado da implementação (incremento 1)

- **Data:** 2026-12-07
- **Branch:** `feat/poc-1b` (a partir de `docs/poc-1a-viabilidade`)
- **Decisão de base:** [ADR 0012, revisão 2](adr/0012-acesso-aos-modelos.md): assinaturas Claude Pro e ChatGPT Plus em ferramenta local de uso pessoal, custo adicional zero.

## O que foi implementado

### Identidade configurável (ADR 0009)
- Configuração editada **pela tela `/control`**, sem editar JSON: nome do programa, apresentador e, para cada IA, fornecedor, modelo, nome de exibição, rótulo do fornecedor e cor. Também o ritmo do texto e o comando do Claude Code.
- Validação no servidor:
  - nomes distintos;
  - limites de tamanho;
  - cores com contraste mínimo de 4,5:1 sobre o palco;
  - modelo obrigatório para participantes reais;
  - **bloqueio de modelos que podem consumir créditos pagos no Claude Code** (`fable`, variantes `[1m]`).
- Salva em `<pasta de dados>/studio.json`, fora do repositório.
- O roster fixo (`DEFAULT_ROSTER`) foi removido. Um teste garante que `src/` não contém IDs concretos de modelos.
- **Palco:** só o nome de exibição e o fornecedor, mais o **marcador "simulação" imposto pelo código** para participantes simulados. O ID técnico aparece só no `/control` e no registro do episódio.
- Os participantes só podem mudar **antes** de iniciar um episódio.

### Contas oficiais
- **ChatGPT — Sign in with ChatGPT (ChatGPT plan usage):**
  - OAuth com PKCE S256, registro dinâmico (`dynamic_agent_client`) e retorno em `http://127.0.0.1:<porta>/auth/callback`;
  - validação do ID token (assinatura pelo JWKS, emissor, audiência, expiração e nonce);
  - verificação da permissão `chatgpt.tokens.use.direct`;
  - renovação rotativa e serializada;
  - revogação ao desconectar;
  - lista de modelos da conta (`/v1/models`, só os de exibição).
  O botão "Continue with ChatGPT", o selo "Using ChatGPT plan" e o link "Manage usage" seguem as orientações de interface da documentação.
- **Claude Code CLI oficial:**
  - o PodcastIA consulta `claude --version` e `claude auth status` e só aceita `authMethod = "claude.ai"`, ou seja, a assinatura;
  - "Conectar" e "Desconectar" executam `claude auth login|logout` do próprio CLI;
  - o PodcastIA **não lê nem guarda** credenciais do Claude, e `--console` nunca é usado.

### Adaptadores reais (contrato `Mind`, emenda da ADR 0004)
- **`claude-code`:** um processo novo e isolado por fala.
  - Opções: `claude -p` com `--tools ""`, `--disallowedTools "*"`, `--strict-mcp-config`, `--setting-sources local`, `--system-prompt-file`, `--no-session-persistence`, `--max-turns 1`, `--model <configurado>` e saída `stream-json` com mensagens parciais.
  - A transcrição vai pela entrada padrão.
  - O processo roda num diretório temporário vazio, com ambiente filtrado: nenhuma variável de chave chega ao processo.
  - Interromper uma fala encerra a árvore de processos dela.
- **`chatgpt-plan`:** `POST /v1/responses` com o token OAuth, `stream: true` e `store: false`, sem ferramentas declaradas, com cancelamento por `AbortSignal`.
- **Montagem comum, independente de fornecedor:**
  - prompt de sistema em pt-BR com regras de fala e de segurança;
  - transcrição como **dados JSON citados** num bloco delimitado (injeções não conseguem fechar o bloco);
  - linha de destinatário `>> destino`;
  - frases emitidas durante o streaming;
  - corte de segurança para falas longas, que cancela o stream para não gastar cota.
- **Modelo efetivo:** vem da resposta (`message.model` / `modelUsage` no Claude; `response.model` no ChatGPT). Quando não vem, fica **"não informado"**; nunca é uma cópia do solicitado.

### Cota e falhas: pausa automática, retomada manual (ADR 0012)
- Toda falha de um participante encerra a fala como `failed` e **pausa o episódio** com um aviso: cota, autenticação, indisponível, protocolo ou configuração. O aviso traz o horário de reinício quando o fornecedor informa.
- Não há troca de modelo, troca de fornecedor nem tentativa paga. **A retomada é sempre manual.**
- Sinais tratados:
  - Claude: `rate_limit_event` com `rejected` ou `credits_required`, `api_retry` por limite, resultado com "hit your … limit";
  - ChatGPT: `subscription_sharing_usage_limit_exceeded` (inclusive no meio do stream), `…_not_eligible`, `…_invalid_user`, HTTP 401/403/429/5xx.

### Segurança e custo zero
- **Variáveis proibidas** (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_USE_*`, `CLAUDE_CODE_OAUTH_TOKEN`, `OPENAI_API_KEY`, `CODEX_API_KEY`…) bloqueiam episódios com participantes reais e nunca chegam aos processos filhos.
- **Confirmação obrigatória**, registrada na configuração, de que os créditos adicionais estão desativados nas duas contas. Sem ela, nenhum episódio real inicia.
- **Credenciais do ChatGPT** cifradas com **DPAPI do Windows** (usuário atual) em `<pasta de dados>/credentials/`; em outros sistemas, arquivo com permissão 0600.
- **Tokens nunca vão para o frontend, logs, URLs ou Git:**
  - o login usa um ticket de uso único e não envia `id_token_hint` (o ID token nunca passa pelo navegador);
  - o log mascara JWT, Bearer e campos de token;
  - testes verificam todas as mensagens enviadas às telas.
- **Pasta de dados:** `%LOCALAPPDATA%\PodcastIA` por padrão; o servidor **recusa** uma pasta dentro do projeto.

### Registro do episódio (subconjunto da ADR 0006)
- `episodes/<id>/manifest.json`: cópia imutável da identidade, com o modelo solicitado.
- `episodes/<id>/events.jsonl`: falas concluídas e falhas (com modelo efetivo), falas do apresentador, pausas automáticas, início e fim.

### Apresentador
- **Fala digitada** no `/control`: interrompe quem estiver falando e entra na transcrição. "Segure para falar" continua disponível, sem texto.

### CI
- GitHub Actions (`.github/workflows/ci.yml`) em **Windows e Ubuntu**: `npm ci`, verificação de tipos, testes e build.
- Não usa segredos: os testes falam só com servidores e executáveis **falsos** locais.

## Verificações realizadas

| Verificação | Resultado |
| --- | --- |
| `npm run typecheck` (servidor, web, testes) | sem erros |
| `npm test` | **133 testes, 16 arquivos, todos passando** após a revisão independente (incluindo DPAPI real nesta máquina) |
| `npm run build` | sucesso |
| Testes de mutação nos pontos críticos | ferramentas não desligadas, ambiente não filtrado, pausa automática removida, nonce não verificado e renovação concorrente: **todos detectados**. A remoção do filtro de variáveis proibidas não é detectada porque a lista de permitidas já as exclui (duas camadas) |
| Teste de ponta a ponta (servidor completo, servidores falsos) | configuração pela interface → bloqueio sem confirmação → login ChatGPT completo por redirecionamentos → Claude Code com assinatura → episódio com as duas IAs → modelos solicitado e efetivo registrados → cota esgotada pausa com aviso → nenhum token em mensagens ou registros → `manifest.json` e `events.jsonl` corretos |
| Interface no navegador (pasta de dados temporária, sem requisições reais) | contas e estados, bloco de custo zero, editor de participantes (troca de fornecedor, sugestão de nome, recusa sem modelo, salvamento), bloqueios exibidos, início recusado com motivos, palco com nome, fornecedor e marcador de simulação |

## Requisitos da aprovação × estado

| Requisito | Estado |
| --- | --- |
| Nenhuma chave de API necessária | ✅ Implementado e testado |
| Nenhum fallback pago | ✅ Nenhum caminho alternativo existe; falha → pausa |
| Nenhuma compra automática de créditos | ✅ Créditos nunca são solicitados; confirmação obrigatória de créditos desligados; modelos de risco bloqueados |
| Pausa quando a cota de qualquer participante acaba | ✅ Testado com servidores falsos |
| Retomada manual | ✅ |
| Seleção configurável de modelos | ✅ (ChatGPT: lista da conta; Claude Code: apelidos do CLI ou ID digitado) |
| Identificação do modelo efetivo, quando informado | ✅ Registrado por fala; "não informado" quando ausente |
| Isolamento de processos e ferramentas desativadas | ✅ Verificado nos argumentos, ambiente e diretório do processo |
| Credenciais locais seguras | ✅ DPAPI (Windows), 0600 (outros) |
| Nenhum token no frontend, logs ou Git | ✅ Testado |
| Interface: contas, estado, modelos, problemas, nomes, uso das assinaturas | ✅ |
| Sem edição manual de JSON | ✅ |
| Testes simulados e CI | ✅ (resultado do CI no PR/branch) |
| Confirmação antes da primeira requisição real | ⏸️ **Nenhuma requisição real foi feita.** Aguardando a sua confirmação |

## Revisão independente (2026-12-07)

Dois subagentes revisaram o código sem editá-lo, cada um num foco: segurança e autenticação; concorrência, streaming e sessões. Um terceiro conferiu na documentação oficial a instalação, os logins, os créditos e os níveis de esforço; o resultado está no [guia de contas](guia-contas.md).

Achados **confirmados**:
- todos foram corrigidos;
- cada um ganhou um teste que **falhava no código anterior** e passa agora;
- os testes de compatibilidade (que passam antes e depois) estão marcados como tal.

| Área | Achado | Correção |
| --- | --- | --- |
| Autenticação | Desconectar (ou fazer um novo login) durante uma renovação de token fazia os tokens antigos voltarem | Contador de geração: o resultado de uma renovação antiga é descartado; o cofre grava na ordem das chamadas |
| Autenticação | A memória era atualizada antes do cofre: uma falha de gravação deixava o disco com um token já trocado | Grava primeiro no cofre, depois na memória |
| Autenticação | Qualquer site podia cancelar um login em andamento chamando `/auth/callback?state=x` | Retorno com `state` errado não altera nada; o login pendente é consumido assim que o `state` confere (retornos duplicados não trocam o código duas vezes) |
| Autenticação | Emissor da descoberta OpenID aceito sem conferência; uma chave JWKS malformada derrubava a verificação; tipo de chave não conferido com o algoritmo | Emissor precisa ser o servidor de autenticação; chaves filtradas por `kty`/`crv`/`use`, cada uma testada isoladamente |
| Segurança local | O comando do Claude Code aceitava qualquer executável, inclusive caminhos de rede | Só `claude`/`claude.exe`/`claude.cmd` ou caminho absoluto local até ele ([ADR 0005, emenda](adr/0005-seguranca-local.md)) |
| Segurança local | `powershell.exe`, `cmd.exe` e `taskkill` chamados pelo nome | Caminhos absolutos em `System32`; o PowerShell da DPAPI tem tempo limite de 15 s |
| Segurança local | Pasta de dados chamada `..algo` dentro do projeto passava na verificação; junções não eram seguidas | Comparação correta de caminhos relativos e de caminhos reais |
| Segurança local | Erros inesperados (com caminhos locais) apareciam no palco e no registro | Mensagem genérica nas telas; detalhe mascarado só no log do servidor |
| Segurança local | Janela de login abria com `window.opener` | `noopener,noreferrer` |
| Validação | Modelo começando com `-` seria lido como opção do CLI | Recusado |
| Cota | Interromper uma fala do Claude durante a preparação não impedia o processo de iniciar: a requisição saía, gastando cota | O cancelamento é conferido antes de iniciar o processo; a pasta temporária é apagada em todos os caminhos |
| Streaming | `\r\n` dividido entre dois blocos de rede juntava dois eventos SSE, perdendo trechos ou o fim da resposta | Normalização no buffer inteiro, com `\r` retido entre blocos; `\r` sozinho aceito |
| Streaming | Erros no meio do stream do ChatGPT não cancelavam o corpo da resposta | Qualquer saída antes do fim cancela o stream |
| Streaming | Depois do corte de fala longa, um trecho final ainda era aceito (fala com lacuna) | Nada é aceito depois do corte |
| Registro | O encerramento perdia a fala em andamento; a tomada de palavra podia gravar de novo uma fala já gravada | Cada fala encerrada é gravada exatamente uma vez, inclusive no encerramento |
| Sessões | Clique duplo em "Conectar conta Claude" abria dois processos de login; consultas sobrepostas terminavam fora de ordem | Login reservado antes de qualquer espera; só a consulta mais recente altera o estado |
| Sessões | Gravações concorrentes da configuração podiam terminar fora de ordem (desfazer a confirmação de créditos podia ser perdido) | Gravações em fila |
| Sessões | `taskkill` bloqueava o servidor por cerca de 100 ms ao fim de cada fala do Claude | Encerramento assíncrono |
| Sessões | Fechar o servidor no meio de um episódio não registrava o fim; restos de falas ficavam na pasta de trabalho | O fechamento encerra o episódio; a inicialização limpa a pasta de trabalho |

**Comportamento confirmado, sem mudança.** Durante uma **pausa**, a geração da fala atual continua até o fim e o texto fica guardado para depois da retomada. O gasto fica limitado a essa fala (no máximo 1.200 caracteres), e nenhuma fala nova começa enquanto o episódio estiver pausado. Interromper ou encerrar cancela a geração.

**Pendentes para a etapa 1b.S** (precisam do CLI real):
- confirmar com um `CLAUDE.md` de teste que `--setting-sources local` não carrega instruções de pastas acima nem do usuário;
- conferir se a verificação da conta (`auth status`) e as falas usam a mesma configuração do CLI.


## Incremento 2 — contas reais, esforço e salvaguarda de créditos (2026-12-07)

Branch `feat/poc-1b-requisicoes-reais`. **Nenhuma requisição de inferência foi feita.** Só consultas de estado: `claude auth status` e o catálogo de modelos do ChatGPT.

### Contas verificadas (etapa 1b.A)

| Verificação | Resultado |
| --- | --- |
| Claude Code | 2.1.339; `authMethod: claude.ai`, `apiProvider: firstParty`, plano `pro`; num terminal limpo e pelo servidor |
| ChatGPT | conectado, "Using ChatGPT plan" e uso do plano autorizado |
| Ambiente do servidor | nenhuma variável proibida (`forbiddenEnv: []`). O servidor roda num terminal próprio: a sessão do app Claude tem `ANTHROPIC_BASE_URL` e não deve ser a mãe do processo |
| Catálogo do ChatGPT | 8 modelos de exibição (`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6.1-sol`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-5.6-luna`); **todos com `xhigh`** em `supported_reasoning_levels` |
| Confirmação de créditos | estava registrada (22:08 UTC) sem a confirmação no chat; **foi desfeita** (`safety.clearCredits`). Os participantes estavam em simulação, então nada real teria sido disparado |

### Esforço de raciocínio por participante

- **Claude Code:**
  - `--effort` com os níveis documentados (`low`, `medium`, `high`, `xhigh`, `max`);
  - `CLAUDE_CODE_EFFORT_LEVEL`, que teria precedência, nunca chega ao processo (teste).
- **ChatGPT:**
  - `reasoning.effort` só com os níveis que o **catálogo da conta** informa para o modelo;
  - um valor fora do catálogo bloqueia o início, com a lista disponível;
  - `ultra` é recusado, porque o catálogo o descreve como "automatic task delegation".
- Esforço solicitado e informado registrados em cada fala e no manifesto ("não informado" quando o fornecedor não diz).
- Seletor no `/control` com as descrições do próprio catálogo.
- Se a lista de modelos do ChatGPT não foi obtida, os participantes do ChatGPT ficam bloqueados (antes, a conferência era pulada).

### Créditos

- Estudo: [créditos por app](estudos/creditos-por-app.md).
- **ChatGPT:** há bloqueio oficial por app, com o limite do PodcastIA abaixo de 100% em App limits.
- **Claude:** não há bloqueio por app. Por isso foi criada a salvaguarda `creditRisk()`, que pausa o episódio ao primeiro `rate_limit_event` com `rejected`, `credits_required`, `overage`, ou `allowed_warning` com `overageEnabled: true`.
- **A salvaguarda não está validada com saída real** e não garante custo zero.

### Base de áudio local (preparação da PoC-2 a PoC-6, sem downloads)

`src/core/audio/`:
- `pcm.ts`: leitura e escrita de WAV (16, 24 e 32 bits, float 32, multicanal → mono);
- `envelope.ts`: envelope RMS em dBFS, fonte das ondas reais;
- `tracks.ts`: faixas por participante alinhadas ao início do episódio, corte com fade de 8 ms e mix com ganho único.

Puro TypeScript, roda no navegador e no Node. Coberto por 11 testes.

### Verificações

`npm run typecheck` limpo; **152 testes em 17 arquivos passando**; build OK.

## 1b.S — Primeiras requisições reais (2026-12-07)

Autorizadas pelo responsável depois de desligar os créditos adicionais nas duas contas.

**Verificação dos créditos antes de qualquer fala real:**
- `claude -p /usage` (comando local, 0 turnos, custo 0) retornou "You are currently using your subscription to power your Claude Code usage", sem linha de créditos. A janela de 5 horas estava em 69%.
- O ChatGPT não pôde ser conferido pelo navegador do app, porque não havia login. Vale a confirmação do responsável, e a cota do app esgotada já pausa o episódio.

**Configuração:**
- IA 1: `gpt-6-luna` com `xhigh`, exibido como "GPT-6 Luna · OpenAI";
- IA 2: `sonnet` com `medium`, exibido como "Claude Sonnet 5.5 · Anthropic";
- apresentador: "Claude Opus 5.5".

**Duas rodadas curtas (tema neutro):**

| Verificação | Resultado |
| --- | --- |
| Streaming do ChatGPT | ✅ Frases chegando em streaming; primeira frase a **4,0–4,7 s** do início da vez, com `xhigh` |
| Esforço no ChatGPT | ✅ Aceito pelo plano; o próprio stream informa `reasoning.effort = "xhigh"`, registrado como **efetivo** |
| Streaming do Claude | ✅ Primeira frase a **2,2–3,1 s**; modelo efetivo informado `claude-sonnet-5-5` |
| Esforço no Claude | ⚠️ `--effort medium` aceito sem erro, mas o CLI não informa o esforço efetivo, que fica registrado como "não informado". Pela documentação, `medium` é o padrão do Sonnet 5.5 |
| Interrupção | ✅ A fala do Claude foi interrompida no meio do stream. Ficou como `interrupted`, com o texto realmente apresentado ("Faz sentido, Luna, a manhã"); o processo foi encerrado e a pasta temporária apagada |
| Registro de identidade | ✅ `manifest.json` com nomes, fornecedores, modelos e esforços solicitados. `events.jsonl` com modelo e esforço efetivos por fala |
| `--setting-sources local` | ✅ Refeito corretamente: um `CLAUDE.md` canário gravado na pasta de dados **real** pedia uma palavra-código, e uma fala curta (`sonnet`, `--effort low`) não a usou. O canário foi removido. **Correção:** a primeira tentativa era inválida, porque o arquivo tinha ido para a pasta virtual do app Claude, invisível para o servidor (ver abaixo) |
| Evento de limite real do Claude | `{"status":"allowed","rateLimitType":"five_hour","overageStatus":"rejected","overageDisabledReason":"org_level_disabled","isUsingOverage":false,…}`: **créditos desligados confirmados pelo próprio serviço** |
| Salvaguarda de créditos | Ajustada ao formato real: pausa com `isUsingOverage: true`, com tipo `overage`, ou com `overageStatus` diferente de `rejected` (créditos disponíveis) |
| Cota | Duas rodadas (5 falas reais) mais o uso desta sessão de desenvolvimento: a janela de 5 horas do Claude foi de 69% para 73%. O ChatGPT não envia cabeçalhos de uso (só `x-codex-turn-state`, que é opaco e não é registrado) |
| Processos | Nenhum `claude.exe` do PodcastIA ficou aberto. Os que aparecem são do app Claude Desktop |

**Observações:**
- Nenhuma pausa por cota ou incompatibilidade ocorreu, e nenhum modelo nem nível foi trocado.
- O reinício automático do modo `dev` (`--watch`) deixou um processo órfão na porta 5180 depois de duas edições seguidas. Para sessões reais, use o novo `npm run studio`, sem observação de arquivos.

**Ambiente: virtualização do app Claude (MSIX).** Processos iniciados pelo shell desta sessão de desenvolvimento gravam `%LOCALAPPDATA%` numa pasta virtual (`…\Packages\AnthropicPBC.Claude_…\LocalCache\Local`). O servidor do PodcastIA, iniciado no terminal do painel, usa a pasta **real**. Ferramentas, canários e renders precisam ser criados pelo terminal do painel, ou copiados para a pasta real.

## Limitações e pontos em aberto

- **Nenhuma integração real foi exercitada.** Todo o comportamento foi validado contra servidores e executáveis falsos, construídos a partir da documentação oficial. Diferenças de formato reais (campos de `claude auth status`, eventos exatos do stream, mensagens de limite) só aparecem no primeiro uso real.
- **Login do Claude Code:** foi feito pelo responsável no terminal (`claude auth login`). O botão "Conectar conta Claude" do painel não foi exercitado com o CLI real.
- **Elegibilidade do ChatGPT plan usage** para uma conta Plus pessoal num app privado só se confirma no primeiro login real (`subscription_sharing_user_not_eligible`, se não for elegível). O recurso está em *preview*.
- **Consumo de cota por minuto** continua desconhecido: será medido nas primeiras sessões reais.
- **Interrupção no Claude Code** encerra o processo inteiro da fala (no Windows, `taskkill /T`). O texto já apresentado é preservado; o restante é descartado.
- **Sem voz:** o texto é apresentado no ritmo configurado (palavras por minuto). TTS e STT locais ficam para a PoC-4 e a PoC-5.
- **Avaliação editorial** (seção 10 do estudo da PoC-1a) ainda não foi executada: depende das sessões reais.
- O "segure para falar" sem texto insere um marcador na transcrição; para conversas reais, use a fala digitada.
- O registro do episódio grava a transcrição em texto claro na pasta de dados do usuário (fora do Git). Não é cifrado.

## Próximo passo

Primeira sessão real curta (10–15 minutos), **somente após a sua confirmação** de que os créditos adicionais estão desligados nas duas contas, para medir cota, latência e qualidade segundo a metodologia editorial.
