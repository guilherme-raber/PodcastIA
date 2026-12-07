# ADR 0012 — Acesso aos modelos pelas assinaturas, em ferramenta local de uso pessoal

- **Status:** **aceita** (revisão 2, aprovada em 2026-12-07); implementação na PoC-1b ([estado](../poc-1b-status.md))
- **Data:** 2026-12-07
- **Base:** [revisão da PoC-1a](../estudos/poc-1a-revisao-assinaturas.md) e [estudo original](../estudos/poc-1a-viabilidade.md)

## Histórico

A revisão 1 desta ADR propunha APIs pagas com chave. **Não foi aprovada.** O responsável pelo produto definiu como requisitos usar as assinaturas Claude Pro e ChatGPT Plus já contratadas, com orçamento adicional de US$ 0, num uso **pessoal e local**, sem oferta a terceiros.

## Contexto

- **Anthropic:** documenta uma ressalva para o usuário final que entra no binário oficial do Claude Code com a própria assinatura, documenta `claude setup-token` para scripts com assinatura, e confirma no suporte que o `claude -p` e o Agent SDK consomem os limites da assinatura. As proibições miram desenvolvedores que oferecem login a terceiros, apps que falseiam a própria identidade e o encaminhamento de tráfego de terceiros.
- **OpenAI:** documenta o *Sign in with ChatGPT — ChatGPT plan usage* para aplicativos de código aberto e executados localmente, com consumo pelo plano ChatGPT, ainda em *preview*.

## Decisão proposta

1. **Escopo:** enquanto o PodcastIA for ferramenta **local e pessoal**, as IAs usam as assinaturas do responsável pelo produto.
   - **Anthropic:** o binário oficial do **Claude Code** (`claude -p`), não modificado, com o login da conta Claude Pro do usuário. O PodcastIA só inicia o processo; nunca lê, copia nem intermedeia as credenciais.
   - **OpenAI:** o **ChatGPT plan usage** pelo fluxo OAuth oficial (PKCE, *loopback* em `127.0.0.1`), chamando `POST /v1/responses` em streaming. **Plano B:** `codex exec` com o login ChatGPT, só se a conta não for elegível, com o modelo efetivo registrado como "não informado".
2. **Custo adicional zero, garantido por configuração e por verificação:**
   - créditos de uso desativados no Claude;
   - "outros apps podem usar créditos" desligado no ChatGPT;
   - o PodcastIA **recusa iniciar** se houver variáveis de chave de API no ambiente do processo filho;
   - nenhum modelo ou variante que consuma créditos (no Claude Code: `fable` e `[1m]`).
3. **Sem ferramentas de agente:** `--tools ""`, `--strict-mcp-config`, configurações restritas, prompt de sistema próprio, diretório temporário vazio; Responses sem ferramentas declaradas.
4. **Cota tratada como estado do episódio:** utilização registrada; ao esgotar, a fala falha de forma explícita e **o episódio pausa com o motivo**. **Nunca** há troca automática de modelo ou de fornecedor.
5. **Escopo pessoal como condição:** se o PodcastIA for oferecido a terceiros, esta decisão deixa de valer. Será preciso chave de API ou programas aprovados pelos fornecedores, e a troca é feita pelos adaptadores (ADR 0004).
6. **Publicação:** episódios publicados sempre informam que dois participantes são IAs com vozes sintéticas, identificam o apresentador como autor e passam por revisão humana. Isso segue os termos dos fornecedores e as regras do YouTube.

## Consequências

- Sem custo adicional, mas **limitado pelas cotas**, que são compartilhadas com o uso pessoal do responsável e não têm números publicados. Episódios longos podem exigir gravação em blocos.
- **Dependência de políticas que podem mudar** (*preview* da OpenAI; mudanças suspensas pela Anthropic). Os adaptadores isolam esse risco.
- A interrupção de uma fala do Claude encerra o processo da fala. A transcrição canônica do PodcastIA garante que nada se perde.
- Ficam pendentes de confirmação: a elegibilidade da conta Plus (verificável no primeiro login), o consumo de cota por minuto (medido na PoC-1b) e, opcionalmente, uma confirmação por escrito da Anthropic sobre "uso comum e individual".
