# ADR 0009 — Identidade de participantes, fornecedores, modelos e vozes

- **Status:** aceita; implementação no início da PoC-1b
- **Data:** 2026-12-07

## Contexto

O palco da PoC-0 exibe nomes genéricos ("Claude", "GPT"), e o código contém esses nomes fixos em `DEFAULT_ROSTER` (`src/core/participants/roster.ts`). Isso é uma **dívida conhecida**. O produto precisa mostrar o modelo efetivamente usado, aceitar outros fornecedores no futuro e preservar a identidade original em renders de episódios antigos e Shorts.

## Decisão

### Quatro conceitos independentes

| Conceito | Campos | Observações |
| --- | --- | --- |
| **Participante (lugar)** | `id` neutro e estável (`host`, `ai-1`, `ai-2`), papel, cor, voz, ordem | Os eventos referenciam o lugar, nunca o modelo |
| **Fornecedor** | `id` técnico, nome de exibição, tipo de adaptador | Dado de configuração |
| **Modelo** | **ID solicitado**, **ID efetivo** (quando informado), **nome de exibição** | Três campos distintos |
| **Voz** | fornecedor de TTS, ID da voz, parâmetros | Pode ser de fornecedor diferente do modelo |

O apresentador usa o mesmo esquema, sem modelo: o nome de exibição é o nome dele e a linha secundária é "Apresentador".

### Configuração, sem nomes no código

- Arquivo **privado** `config/studio.json` (ignorado pelo git) e **exemplo versionado** `config/studio.example.json` com *placeholders*, não nomes reais de modelos.
- Nenhum nome de modelo ou fornecedor fixo no código. O código conhece **tipos de adaptador**, não modelos.
- Validação na inicialização, com mensagens claras:
  - 1 apresentador e 2 IAs, por enquanto, numa regra única e explícita;
  - IDs únicos;
  - nomes de exibição distintos e com tamanho máximo;
  - cores válidas e com contraste mínimo sobre o fundo escuro;
  - fornecedor e adaptador conhecidos.
- Credenciais **nunca** ficam nesse arquivo ([ADR 0011](0011-higiene-do-repositorio-publico.md)).
- O nome do programa exibido no palco também vem da configuração.

### Exibição

- **Palco e renders:** o **nome de exibição do modelo** é o elemento principal e o **fornecedor** é o elemento secundário, em tipografia menor e espaçada. Nada além disso sobre o modelo.
- **Nomes longos** reduzem o tamanho da fonte automaticamente até um mínimo, numa única linha. O limite de caracteres validado garante que caiba. A mesma regra vale no template 16:9 e no 9:16.
- O **ID técnico completo** (solicitado e efetivo) aparece **apenas no `/control` e nos metadados**.
- **Marcador de simulação obrigatório** para adaptadores simulados, imposto pelo código.
- Apenas texto; sem logotipos de fornecedores.

### Metadados e honestidade

- Ao iniciar um episódio, o `manifest.json` recebe uma **cópia imutável** da identidade completa de cada participante ([ADR 0006](0006-pacote-do-episodio.md)).
- Cada fala registra o **ID efetivo informado pelo fornecedor**. Se o fornecedor não informar, o registro diz **"não informado"**; o ID solicitado nunca é copiado como se fosse o efetivo.
- **Nenhuma troca de modelo silenciosa** ([emenda da ADR 0004](0004-contratos-mind-voice-levelsource.md)). Divergências entre solicitado e efetivo são registradas e sinalizadas no `/control`.

### Renders de episódios antigos e Shorts

- O render lê a identidade **somente do manifesto do episódio**, nunca da configuração atual.
- Corrigir a identidade de um episódio antigo (por exemplo, um erro de digitação) é feito por uma **substituição explícita** em `edits/`. O manifesto original nunca é alterado.
- Mudar a voz na configuração não altera episódios gravados, porque o render usa os clipes gravados.

## Consequências

- Adicionar um fornecedor = um adaptador novo + configuração. O orquestrador, o reducer e as telas não mudam.
- Os testes passam a usar participantes fictícios próprios.
- Um teste deve garantir que `src/` não contém um roster fixo. A forma exata desse teste será definida na implementação.

## Emenda — 2026-12-07: implementação na PoC-1b

- A configuração é **editada pela tela `/control`**: não existe edição manual de JSON nem arquivo de exemplo versionado. Ela é salva em `<pasta de dados>/studio.json`, fora do repositório ([ADR 0011](0011-higiene-do-repositorio-publico.md)).
- O rótulo do fornecedor tem um padrão por tipo de adaptador ("Anthropic", "OpenAI", "Simulação") e pode ser editado.
- A sugestão de nome de exibição usa o `display_name` da conta ChatGPT ou deriva o nome do ID técnico efetivo, sem tabela de nomes no código.
- Modelos que a documentação do Claude Code indica como potencialmente pagos por créditos (`fable`, variantes `[1m]`) são **bloqueados** na validação, para garantir custo adicional zero ([ADR 0012](0012-acesso-aos-modelos.md)).
- O registro mínimo do episódio (`manifest.json`) já guarda a cópia da identidade, com o modelo solicitado. O modelo efetivo fica por fala em `events.jsonl`.
