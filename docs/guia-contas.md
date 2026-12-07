# Guia — conectar as contas Claude Pro e ChatGPT Plus

- **Atualizado em:** 2026-12-07, a partir da documentação oficial citada em cada passo.
- **Objetivo:** deixar as duas contas conectadas ao PodcastIA **sem nenhuma requisição de inferência** (etapa 1b.A do [roadmap](roadmap.md)). As primeiras falas reais (1b.S) só acontecem depois da sua confirmação, no chat, de que os créditos adicionais estão desligados nas duas contas.
- **Quem faz:** você. Logins, senhas e códigos de verificação ficam sempre com você; o PodcastIA e o Claude nunca os veem.

## 0. Antes de começar

Confira que nenhuma variável de chave de API está definida. Se alguma existir, o Claude Code a usaria **no lugar da assinatura**, cobrando pela API. O PodcastIA bloqueia episódios nesse caso.

```powershell
Get-ChildItem Env: | Where-Object Name -Match '^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN|AWS_BEARER_TOKEN_BEDROCK|OPENAI_API_KEY|CODEX_API_KEY)'
```

O resultado deve ser vazio. Se aparecer alguma, remova-a em *Configurações do Windows › Sistema › Sobre › Configurações avançadas do sistema › Variáveis de ambiente* e abra um novo terminal.

## 1. Instalar o Claude Code CLI

Fonte: [Claude Code — Setup](https://code.claude.com/docs/en/setup). Não precisa de administrador. O Git for Windows é opcional, e ele já está instalado nesta máquina.

O instalador nativo recomendado, no PowerShell:

```powershell
irm https://claude.ai/install.ps1 | iex
```

Alternativa com atualização manual: `winget install Anthropic.ClaudeCode`, atualizado depois com `winget upgrade Anthropic.ClaudeCode`.

O executável fica em `%USERPROFILE%\.local\bin\claude.exe`. Feche e abra o terminal, depois confira:

```powershell
claude --version
```

```powershell
claude doctor
```

> O Claude Code embutido no app Claude Desktop não conta: o PodcastIA chama o comando `claude` do PATH. Se você preferir outro caminho, ajuste "Comando do Claude Code" em `/control › Estúdio`.

## 2. Entrar com a assinatura Claude Pro

Fonte: [Authentication](https://code.claude.com/docs/en/authentication).

```powershell
claude auth login
```

- O navegador abre. Entre com a **conta claude.ai (Pro)**.
- **Não use `--console`**: essa opção liga o Claude Code à cobrança da API.
- O terminal deve mostrar `Login successful`.

Confira que a autenticação é pela assinatura:

```powershell
claude auth status
```

O campo `authMethod` precisa ser `claude.ai`. Qualquer outro valor (`api_key`, `oauth_token`, `third_party`…) faz o PodcastIA recusar o Claude Code.

As credenciais ficam em `%USERPROFILE%\.claude\.credentials.json`, gerenciadas pelo próprio CLI. O PodcastIA não lê esse arquivo.

## 3. Desligar os créditos de uso do Claude

Fontes: [Manage extra usage](https://support.claude.com/en/articles/12429409-manage-extra-usage-for-paid-claude-plans), [Costs](https://code.claude.com/docs/en/costs), [Agent SDK com o plano](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan).

1. Abra [claude.ai › Settings › Usage](https://claude.ai/settings/usage).
2. Na seção **Usage credits**, deixe a opção **desligada**. A documentação não informa o padrão, então confira mesmo que nunca a tenha ligado.
3. Confira também pelo terminal: num `claude` interativo, o comando `/usage` só mostra uma linha de créditos quando eles estão ligados.

Por que isso importa: os créditos valem também para o Claude Code. No modo não interativo (`claude -p`, usado pelo PodcastIA) não há uma pergunta antes de usá-los. O PodcastIA também bloqueia os modelos que podem cobrar créditos (`fable`, variantes `[1m]`), mas **a garantia principal é a opção desligada na conta**.

**Não existe opção oficial para desligar os créditos só para o PodcastIA.** O interruptor vale para a conta inteira: Claude Desktop, claude.ai e Claude Code. Se você precisar mantê-los ligados para o Desktop, o PodcastIA tem uma salvaguarda de melhor esforço: pausa ao primeiro sinal de limite ou de créditos. Ela não garante custo zero, e os detalhes estão em [créditos por app](estudos/creditos-por-app.md). Lembre também que o Desktop e o PodcastIA dividem a mesma janela de 5 horas do Pro.

## 4. Conectar o ChatGPT Plus (Sign in with ChatGPT)

Fontes: [ChatGPT plan usage for open-source and locally hosted apps](https://developers.openai.com/siwc/token-sharing-open-source), [Using your ChatGPT plan in other apps](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites).

1. Inicie o PodcastIA (`npm run dev`) e abra `http://127.0.0.1:5180/control/`.
2. Em **Contas › ChatGPT**, clique **Continue with ChatGPT**.
3. O navegador vai para `auth.openai.com`. Entre com a sua conta e revise as permissões pedidas: uso do seu plano pelo app local.
4. Ao voltar para o PodcastIA, o cartão mostra o e-mail da conta, o selo **Using ChatGPT plan** e a lista de modelos.

O recurso está em *preview*. Se a conta não for elegível, aparece um aviso de "não elegível"; nesse caso, me avise.

O token fica cifrado com a proteção de dados do Windows (DPAPI) na pasta `%LOCALAPPDATA%\PodcastIA\credentials\` e nunca vai para o navegador.

## 5. Desligar os créditos adicionais do ChatGPT

Fontes: o artigo de ajuda do item 4 e [Using credits for flexible usage](https://help.openai.com/en/articles/12642688-using-credits-for-flexible-usage-in-chatgpt-pluspro).

1. Abra [chatgpt.com › Settings › Usage](https://chatgpt.com/settings/usage).
2. Em **App limits**, encontre o PodcastIA e, em **Manage limits**, ajuste o limite para **menos de 100%** (por exemplo, 90%). Pela documentação, só um app com 100% pode usar créditos quando a cota acaba. Esse ajuste vale **só para o PodcastIA**: o ChatGPT e os outros apps continuam como estão.
3. Confira também que a **recarga automática de créditos** (*auto-reload*) está desligada, se existir na sua conta. A documentação não descreve como desligá-la; se não encontrar a opção, me diga o que aparece na tela.

Observação: no Plus, a janela de uso de 5 horas é **compartilhada** entre todos os apps que usam o seu plano. O ChatGPT Work e o Codex usam a mesma cota. Uma sessão do PodcastIA reduz o que sobra para eles, e vice-versa.

## 6. Conferir no PodcastIA (sem gastar cota)

Em `/control`:
- **Claude Code:** "Usando sua assinatura Claude" e a versão do CLI;
- **ChatGPT:** conectado, com "Using ChatGPT plan" e modelos listados;
- **Problemas:** só deve restar "confirmar que os créditos adicionais estão desativados".

**Não clique ainda em "Confirmo que os créditos adicionais estão desativados".** Primeiro me confirme no chat; essa confirmação é o que libera a primeira requisição real (etapa 1b.S). Até lá, nenhum episódio com participantes reais é iniciado.

Para conferir que nada privado entrou no repositório:

```powershell
git status --short
```

A saída deve listar somente `?? .claude/`, que é a configuração local do editor.

## Desconectar

- **ChatGPT:** "Desconectar" no `/control` revoga o token e apaga a cópia cifrada.
- **Claude:** "Desconectar" executa `claude auth logout`. Também é possível rodar o comando direto no terminal.
