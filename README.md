# PodcastIA

Estúdio local e autossuficiente para produzir podcasts com IA. Ele conduz uma conversa ao vivo entre um apresentador humano e modelos de IA de fornecedores configuráveis, grava cada participante e transforma a gravação em episódios, cortes, Shorts, legendas e metadados, sem repetir a conversa. O OBS Studio é uma integração opcional. Veja a [visão do produto](docs/visao.md) e o [roadmap](docs/roadmap.md).

> **Estado atual: PoC-1b (incremento 1, revisado).** Conversa em texto com participantes reais pelas **suas assinaturas existentes**: Claude Pro pelo Claude Code CLI oficial e ChatGPT Plus pelo Sign in with ChatGPT. **Nenhuma chave de API e custo adicional zero.** Ainda sem voz, gravação de áudio e vídeo. Veja o [estado da PoC-1b](docs/poc-1b-status.md).

> **Repositório público.** Configuração, credenciais e registros ficam na pasta de dados do usuário (`%LOCALAPPDATA%PodcastIA`), nunca no projeto. Veja a [ADR 0011](docs/adr/0011-higiene-do-repositorio-publico.md).

## Requisitos

- Windows 11 com PowerShell
- Node.js **24** ou superior (`node --version`)
- Não precisa de privilégios de administrador nem de Docker

## Como executar

Na pasta do projeto, no PowerShell:

```powershell
npm install
```

```powershell
npm run dev
```

Abra no navegador:

- **Controle** (painel do apresentador): <http://127.0.0.1:5180/control/>
- **Palco** (monitor da conversa; opcionalmente, fonte para o OBS): <http://127.0.0.1:5180/stage/>

Para rodar o build de produção (o mesmo código, sem o Vite em memória):

```powershell
npm run build
```

```powershell
npm start
```

O servidor escuta **somente em 127.0.0.1**. Para trocar a porta:

```powershell
$env:PODCASTIA_PORT = "5181"; npm run dev
```

## Usando suas assinaturas (sem chave de API)

O passo a passo completo, com as fontes oficiais, está no [guia de conexão das contas](docs/guia-contas.md).

1. **Claude Pro:** instale o Claude Code pelo procedimento oficial ([documentação](https://code.claude.com/docs)). No `/control`, em *Contas*, clique em **Conectar conta Claude** (ou rode `claude auth login` num terminal). O PodcastIA só aceita o login pela **conta Claude** (assinatura), nunca por chave de API.
2. **ChatGPT Plus:** no `/control`, clique em **Continue with ChatGPT** e autorize o uso do plano na página oficial da OpenAI.
3. **Créditos adicionais desligados:** confira nas duas contas (Claude: *Settings › Usage › Usage credits*; ChatGPT: *Settings › Usage › App limits* e recarga automática) e confirme no `/control`.
4. Em **Participantes**, escolha o fornecedor e o modelo de cada IA, defina os nomes de exibição e salve. Nenhum arquivo JSON precisa ser editado.
5. Defina o tema e clique em **Iniciar**. Se a cota de alguma conta acabar, o episódio **pausa sozinho** e mostra o motivo; retome manualmente depois.

> Não defina `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` ou variáveis parecidas: o PodcastIA bloqueia episódios reais quando elas existem, para garantir custo adicional zero.

## Scripts

| Script | O que faz |
| --- | --- |
| `npm run dev` | Servidor + interface com recarga automática (Vite em modo middleware) |
| `npm test` | Testes automatizados (Vitest) |
| `npm run typecheck` | Verificação estática de tipos (servidor, web e testes) |
| `npm run check` | `typecheck` + `test` |
| `npm run build` | Compila o servidor (`dist/node`) e a interface (`dist/web`) |
| `npm start` | Executa o build de produção |

Em desenvolvimento, o Node 24 executa TypeScript diretamente (*type stripping*). Isso **não** substitui a verificação de tipos: rode `npm run check` antes de cada commit.

## Usando o estúdio

1. No **Controle**, digite o tema e clique em **Definir**, depois em **Iniciar**.
2. As duas IAs conversam sozinhas (simuladas por padrão; reais depois de conectar as contas). Às vezes uma delas pergunta algo ao apresentador; nesse caso, a conversa espera a sua resposta.
3. **Digite sua fala** e envie: quem estiver falando é interrompido e sua fala entra na conversa. Também é possível **segurar Espaço** (ou o botão *Segure para falar*) para interromper sem texto. Quem estiver falando é cortado na hora. Ao soltar, a palavra volta às IAs, e quem responde é a IA interrompida, ou a que fez a pergunta.
4. **Pausar** congela tudo e preserva a fala atual. **Retomar** continua do mesmo ponto.
5. **Encerrar** finaliza o episódio. **Novo episódio** volta à preparação, mantendo o tema.
6. *Simulação → Próxima fala de IA: pergunta ao apresentador* força uma pergunta, útil para demonstrar o fluxo.

O painel de transcrição mostra, para cada fala, o que foi **apresentado**, o que foi **gerado e ainda não apresentado** e o que foi **gerado e descartado** por uma interrupção.

### Integração opcional com o OBS Studio

O OBS não é necessário para usar o PodcastIA. A gravação e o render nativos estão no [roadmap](docs/roadmap.md). Se quiser usar o palco numa transmissão ao vivo:

1. Fontes → **+** → **Navegador** (Browser Source).
2. URL: `http://127.0.0.1:5180/stage/`; largura **1920**, altura **1080**.
3. Desmarque *Desligar a fonte quando não estiver visível*, para a conexão não cair durante a gravação.
4. Opcional: `?captions=0` no fim da URL oculta as legendas.

O controle fica numa janela comum do navegador, fora da captura. O palco nunca exibe controles.

> A integração com o OBS **ainda não foi verificada na prática**. Veja [docs/poc-0-validacao.md](docs/poc-0-validacao.md).

Os nomes exibidos no palco são configurados no `/control` (nome de exibição do modelo e fornecedor). Participantes simulados sempre exibem o marcador "simulação". Veja a [ADR 0009](docs/adr/0009-identidade-de-participantes.md).

## Estrutura

```
src/
  core/          TypeScript puro (sem DOM, sem Node): estados, contratos, simulação, orquestrador, protocolo
  server/        HTTP + WebSocket local (Node)
  web/           telas /stage e /control (navegador)
test/            testes do core e do servidor
docs/            visão, roadmap, arquitetura, ADRs e relatório de validação
```

## Documentação

- [Visão do produto](docs/visao.md)
- [Roadmap](docs/roadmap.md)
- [Arquitetura](docs/arquitetura.md)
- Decisões (ADRs): [docs/adr/](docs/adr/README.md)
- [Validação da PoC-0](docs/poc-0-validacao.md)
- [Estado da PoC-1b](docs/poc-1b-status.md) e [guia de conexão das contas](docs/guia-contas.md)
- Estudos: [viabilidade](docs/estudos/poc-1a-viabilidade.md) e [revisão sobre as assinaturas](docs/estudos/poc-1a-revisao-assinaturas.md)
