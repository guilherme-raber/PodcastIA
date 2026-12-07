# Créditos adicionais: dá para bloquear só no PodcastIA?

- **Data:** 2026-12-07
- **Pergunta do responsável:** é possível impedir que o PodcastIA consuma créditos adicionais, mantendo-os ligados para o Claude Desktop?
- **Método:** só documentação oficial (support.claude.com, code.claude.com, help.openai.com, developers.openai.com e os repositórios oficiais `anthropics/claude-code` e `openai/codex`). Nenhuma requisição às contas foi feita.

## Resposta curta

| Conta | Bloqueio só para o PodcastIA? | Como |
| --- | --- | --- |
| **ChatGPT Plus** | **Sim**, oficialmente | Settings › Usage › App limits › PodcastIA › Manage limits: limite **abaixo de 100%**. Só um app com 100% pode usar créditos quando a cota acaba. |
| **Claude Pro** | **Não existe** mecanismo oficial | O interruptor "Usage credits" vale para a conta inteira, inclusive o Claude Code. O PodcastIA só consegue uma salvaguarda de melhor esforço. |

## Claude: o que a documentação diz

- **O interruptor é da conta, não do app.** Fica em claude.ai › Settings › Usage, com um teto mensal ou "ilimitado", e "os créditos valem para as conversas no Claude e para o uso do Claude Code no terminal". Não há escopo por produto nem por cliente; limites por membro ou grupo existem só nos planos Team/Enterprise. Fontes: [Manage usage credits](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans), [Costs](https://code.claude.com/docs/en/costs).
- **Não há flag, variável nem configuração do Claude Code que recuse créditos para um processo.**
  - `DISABLE_EXTRA_USAGE_COMMAND` só esconde o comando `/usage-credits`.
  - `autoContinueAtUsageLimit` só controla a espera pelo reinício.
  - `--max-budget-usd` usa a estimativa de custo do próprio CLI, não a cobrança de créditos.
  - Fontes: [variáveis de ambiente](https://code.claude.com/docs/en/env-vars), [settings](https://code.claude.com/docs/en/settings-reference), [CLI](https://code.claude.com/docs/en/cli-reference), [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md).
- **No modo `-p`, usado pelo PodcastIA, não há pergunta antes de cobrar.** A documentação diz isso explicitamente para os modelos Fable; para o limite de 5 horas com créditos ligados, não descreve nenhum passo de consentimento. Fontes: [model-config, Fable e créditos](https://code.claude.com/docs/en/model-config), [Claude Code com o plano Pro/Max](https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan).
- **O sinal disponível é o `rate_limit_event` do `stream-json`.** Campos documentados: `status` (`allowed` | `allowed_warning` | `rejected`), `errorCode` (`credits_required`), `overageEnabled` (só em `allowed_warning`) e, na referência Python, `rate_limit_type` (inclui `overage`) e `overage_status`. A documentação **não diz se o evento chega antes ou depois da cobrança** da requisição. Fontes: [Agent SDK TypeScript](https://code.claude.com/docs/en/agent-sdk/typescript), [Agent SDK Python](https://code.claude.com/docs/en/agent-sdk/python).
- **A cota é compartilhada.** O Claude Desktop, esta sessão de desenvolvimento e o participante Sonnet do PodcastIA usam a mesma janela de 5 horas do Pro. **Se o Desktop está consumindo créditos agora, a janela já acabou: uma fala do Claude pelo PodcastIA neste momento provavelmente seria cobrada em créditos.**

### Salvaguarda implementada no PodcastIA (melhor esforço)

`creditRisk()` em `src/server/providers/claudeCodeMind.ts` encerra a fala e **pausa o episódio** quando chega um destes sinais:

1. `status: "rejected"` ou `errorCode: "credits_required"`;
2. tipo de limite `overage`, ou `overage_status` com o limite do plano fora de `allowed`;
3. `allowed_warning` com `overageEnabled: true`, ou seja, perto do limite **com créditos ligados**.

**Limitações:**
- uma requisição já cobrada antes do evento não é desfeita;
- os nomes em camelCase que o CLI emite (`rateLimitType`, `overageStatus`) não estão documentados, e a função aceita as duas grafias;
- **nada disso está validado com a saída real.** A validação exige uma requisição real, que continua bloqueada.

## ChatGPT: o que a documentação diz

- **Cada app tem um limite próprio:** Settings › Usage › App limits › Manage limits.
- "Um app precisa estar com o limite em **100%** para poder usar créditos depois que a cota incluída acaba."
- O limite do app é um teto, não uma reserva separada.
- A preferência de créditos vem **desligada** por padrão e vale para os apps participantes, respeitando o limite de cada um.
- Fonte: [Using your ChatGPT plan in other apps](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites).

Portanto, com o PodcastIA em 90%, por exemplo, ele para no fim da cota com o erro documentado `subscription_sharing_usage_limit_exceeded`, que o PodcastIA já trata pausando o episódio. O ChatGPT e os outros apps não são afetados.

A documentação não diz se a preferência de créditos afeta o próprio ChatGPT ou o Codex, e não documenta nenhum cabeçalho que indique "esta requisição foi cobrada em créditos" no Sign in with ChatGPT.

## Esforço de raciocínio: confirmado

- **ChatGPT, catálogo real da conta** (`GET /v1/models`, consultado pelo servidor local em 2026-12-07, sem inferência):
  - os 8 modelos listados trazem `supported_reasoning_levels`, e todos incluem `xhigh`, descrito pelo próprio catálogo como "Extra high reasoning depth for complex problems";
  - o rótulo "Extra high" do Codex corresponde a `xhigh` ([fonte no openai/codex](https://github.com/openai/codex/blob/main/codex-rs/tui/src/chatwidget/model_popups.rs));
  - a documentação do Sign in with ChatGPT não cita `reasoning` (nem entre os campos não suportados). A aceitação real do parâmetro só será conhecida no teste de fumaça; um valor recusado volta como `subscription_sharing_unsupported_capability`.
- **Claude Code:**
  - `--effort low|medium|high|xhigh|max` vale para a sessão;
  - `sonnet` resolve para o Sonnet 5.5, que aceita de `low` a `max`, com padrão `medium`;
  - precedência: `CLAUDE_CODE_EFFORT_LEVEL` > `/effort` > `--effort` > settings. O PodcastIA não repassa essa variável ao processo;
  - a mensagem `init` não informa o esforço efetivo, que fica registrado como "não informado".
  - Fonte: [model-config](https://code.claude.com/docs/en/model-config).
