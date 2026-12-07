# ADR 0012 — Acesso aos modelos: APIs oficiais com chave; assinaturas fora da automação

- **Status:** proposta (aguardando aprovação)
- **Data:** 2026-12-07
- **Base:** [estudo de viabilidade da PoC-1a](../estudos/poc-1a-viabilidade.md)

## Contexto

O responsável pelo produto quer aproveitar as assinaturas Claude Pro e ChatGPT Plus sempre que houver mecanismo oficial que permita isso. A PoC-1a investigou o Claude Code CLI, o Claude Agent SDK, o Codex CLI e o Codex SDK com essas assinaturas, além das APIs convencionais.

## Decisão proposta

1. **A conversa entre as IAs usa as APIs oficiais com chave de API:**
   - Anthropic: Messages API, sob os Termos Comerciais;
   - OpenAI: Responses API, sob o Services Agreement.
   As requisições **não declaram ferramentas**.
2. **As assinaturas Claude Pro e ChatGPT Plus não são usadas para automação no PodcastIA.** Os motivos:
   - a Anthropic direciona produtos e o Agent SDK para chave de API e reserva o OAuth ao uso comum dos seus aplicativos;
   - os termos de consumidor das duas empresas restringem acesso ou extração automatizados;
   - a documentação do Codex indica chave de API para automação;
   - a cota do Plus é insuficiente para episódios longos.
   O uso manual e individual das assinaturas (pautas, pesquisa, revisão) continua normal.
3. **Reabertura condicionada:** o uso do binário oficial do Claude Code com a assinatura (`claude -p`) só será reconsiderado com **autorização explícita e por escrito** da Anthropic, e com todas as ferramentas desligadas (`--tools ""`, `--strict-mcp-config`, `--system-prompt-file`). O mesmo vale para o Codex com a OpenAI.
4. **Credenciais** em variáveis próprias (`PODCASTIA_ANTHROPIC_API_KEY`, `PODCASTIA_OPENAI_API_KEY`), nunca em `ANTHROPIC_API_KEY` global, que mudaria a cobrança do Claude Code pessoal do usuário.
5. **Modelos iniciais:** Claude Sonnet 5.5 e GPT-6.2 Sol, com comparação às cegas contra Opus 5.5 e GPT-6.2 Astra na PoC-1b. Os nomes ficam **na configuração** ([ADR 0009](0009-identidade-de-participantes.md)), não no código.

## Consequências

- Custo por uso, estimado em cerca de US$ 0,45 por episódio de 60 minutos no par intermediário com cache (cenário provável). Teto obrigatório por episódio.
- O modelo efetivo é registrado a partir da resposta da API, ou como "não informado" se o fornecedor não o informar.
- Sem ferramentas de agente, a superfície de ataque de injeção entre modelos se limita ao texto.
- As assinaturas continuam úteis ao produto como ferramentas de trabalho manual do apresentador.
