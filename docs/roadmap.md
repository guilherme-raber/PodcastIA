# Roadmap

- **Atualizado em:** 2026-12-07
- Cada etapa termina com evidências registradas e só começa depois da aprovação explícita do responsável pelo produto.

## Ordem das etapas

A prioridade é **validar primeiro a viabilidade técnica, econômica e editorial das conversas reais** entre as IAs. A base de gravação e o render só ganham investimento completo depois disso.

| Etapa | Entrega verificável | Custos de API? |
| --- | --- | --- |
| ✅ **PoC-0** | Dinâmica e visual com participantes simulados (ver [validação](poc-0-validacao.md)) | Não |
| **PoC-1a – Estudo de viabilidade** | Relatório com fontes oficiais e recomendação de caminho de acesso aos modelos e ao TTS. **Entregue:** [estudo](estudos/poc-1a-viabilidade.md), [revisão sobre as assinaturas](estudos/poc-1a-revisao-assinaturas.md) e [ADR 0012](adr/0012-acesso-aos-modelos.md) (revisão 2, aguardando aprovação) | Não |
| **PoC-1b – Conversa real em texto** ([estado](poc-1b-status.md): incremento 1 pronto) | Episódios reais em texto pelas assinaturas Claude Pro e ChatGPT Plus, avaliados com critérios definidos antes; consumo de cota e latências medidos | **Não** (cota das assinaturas; orçamento adicional US$ 0) |
| PoC-2 – Base de gravação | Pacote do episódio completo, reconstrução do estado a partir do registro, *replay* | Não |
| PoC-3 – Investigação de render | Candidatos comparados com medições; ADR de render; cena determinística | Não |
| PoC-4 – Motor de áudio | TTS com a voz de cada participante, relógio de mídia, gravação de clipes e microfone | Sim |
| PoC-5 – Voz do apresentador | STT, push-to-talk ou VAD, interrupção com áudio real | Sim |
| PoC-6 – Render do episódio | MP4 1920×1080, SRT/VTT, re-render comprovado (inclusive de um episódio antigo) | Não |
| PoC-7 – Editor | Cortes não destrutivos; correções de identidade por episódio | Não |
| PoC-8 – Inteligência e Shorts | Momentos sugeridos, Shorts 1080×1920, títulos e descrições com aprovação humana | Sim |
| MVP | Biblioteca de episódios, edição da configuração pela interface, recuperação após queda, OBS opcional | — |

Em relação à proposta anterior: a identidade configurável (antes "PoC-0.1") passou a ser o primeiro passo da PoC-1b, porque conversas reais precisam de modelos configurados. A base de gravação e a investigação de render (antes "0.2" e "0.3") vieram para depois da PoC-1b.

---

## PoC-1a — Estudo de viabilidade (somente documentação)

**Entrega:** `docs/estudos/poc-1a-viabilidade.md`, com uma recomendação final e uma ADR para o caminho de acesso escolhido.

### Regras do estudo

- Usar **apenas documentação oficial e atualizada** dos fornecedores (documentação técnica, termos de uso, políticas de uso, páginas de preços). Cada afirmação cita a fonte e a **data de consulta**.
- Separar sempre três situações: **permitido** (explicitamente autorizado), **proibido** e **não esclarecido**. Não presumir que algo é permitido só porque é tecnicamente possível; dúvidas viram perguntas abertas, não suposições.
- Não usar mecanismos não oficiais de autenticação ou automação de sessões, nem como teste.
- Nenhuma chamada paga sem aprovação. Testes práticos, se necessários, só com contas e chaves oficiais e com orçamento aprovado.

### Perguntas a responder

1. **Claude Agent SDK e Claude Code CLI**
   - Podem ser usados para conversa generalista (não só programação)? Com que configuração (prompt de sistema, ferramentas desativadas)?
   - Quais formas de autenticação são oficialmente suportadas? A assinatura Claude Pro pode ser usada por esses SDKs para automação contínua?
   - O que os termos permitem para uso automatizado e para conteúdo publicado comercialmente (canal monetizado)?
2. **Codex SDK e Codex CLI**: as mesmas perguntas, incluindo se a assinatura ChatGPT Plus é aceita e em que condições.
3. **Assinaturas Claude Pro e ChatGPT Plus**: existe uso **oficialmente permitido** para este caso (aplicação própria, conversa automatizada, conteúdo publicado)? Quais limites de uso se aplicam? Se não houver permissão clara, a conclusão é "não usar".
4. **APIs convencionais** (Anthropic e OpenAI) como alternativa: autenticação, termos para uso comercial, retenção de dados.
5. **Custos estimados** para episódios de **30, 60 e 90 minutos**, com premissas explícitas:
   - palavras por minuto de fala;
   - tokens por palavra em português;
   - proporção de fala entre as IAs e o apresentador;
   - tamanho do prompt de sistema;
   - **crescimento do contexto** (cada turno reenvia o histórico, então o custo cresce mais rápido que a duração);
   - efeito de cache de prompt e de resumo de contexto;
   - custo de TTS por minuto ou caractere.
   Apresentar cenários mínimo, provável e máximo.
6. **Latência e streaming**: suporte a streaming de texto; tempo até o primeiro token documentado ou medido; impacto na pausa entre falas; streaming no TTS.
7. **Identificador efetivo do modelo**: a resposta informa qual modelo respondeu? Os apelidos (*aliases*) são resolvidos para versões datadas? Há nome de exibição disponível pela API? Quando não houver essa informação, o registro fica **"não informado pelo fornecedor"**, nunca o ID solicitado copiado.
8. **Saída estruturada**: viabilidade de obter o destinatário da fala (`addressee`) de forma estruturada junto com o texto em streaming.
9. **Provedores de TTS**:
   - licença comercial (monetização no YouTube);
   - direitos sobre o áudio gerado;
   - exigência de divulgação de voz sintética;
   - qualidade em português brasileiro;
   - streaming e latência;
   - timestamps por palavra ou caractere (alinhamento);
   - custo.
10. **Plataforma**: o que as políticas do YouTube exigem para conteúdo com vozes sintéticas.
11. **Ferramentas de mídia**: licença e distribuição do FFmpeg (LGPL/GPL conforme a build) e licenças de fontes para uso em vídeo. Isso prepara a PoC-3.

### Critério de conclusão

A recomendação aponta **um caminho principal e um alternativo** para cada fornecedor de modelo e para o TTS, com custos por cenário, riscos e o que precisa da aprovação do responsável pelo produto.

---

## PoC-1b — Conversa real em texto

**Objetivo:** responder "as conversas reais são boas, rápidas e baratas o suficiente?" antes de investir em áudio e vídeo.

### Escopo

1. **Identidade configurável** ([ADR 0009](adr/0009-identidade-de-participantes.md)):
   - `config/studio.json` (privado) e `config/studio.example.json` (versionado, com placeholders);
   - validação na inicialização;
   - remoção dos nomes fixos (`DEFAULT_ROSTER`) do código;
   - palco com o nome de exibição do modelo e o fornecedor como elemento secundário;
   - ID técnico só no `/control`;
   - marcador obrigatório de simulação.
2. **Adaptadores** para o caminho de acesso aprovado na PoC-1a, atrás do contrato `Mind`, com evento de metadados (modelo efetivo quando informado, uso de tokens) e **falha explícita, sem troca silenciosa** de modelo.
3. **Apresentador em texto**: o apresentador digita as intervenções no `/control`. Sem STT nesta etapa.
4. **Registro mínimo de sessão**, fora do repositório:
   - transcrição e eventos em JSONL;
   - modelos solicitados e efetivos;
   - tokens, custos estimados e latências.
   O formato é **o subconjunto de eventos do futuro pacote do episódio** ([ADR 0006](adr/0006-pacote-do-episodio.md)), para não haver retrabalho na PoC-2.
5. **Custo adicional zero e cota como estado do episódio** (revisão de 2026-12-07; ver [ADR 0012](adr/0012-acesso-aos-modelos.md)): créditos de uso desativados nas contas, recusa de iniciar se houver chaves de API no ambiente, utilização de cota registrada e pausa explícita quando a cota acabar. O escopo detalhado está na [revisão da PoC-1a](estudos/poc-1a-revisao-assinaturas.md#9-plano-revisado-da-poc-1b-custo-adicional-zero).

### Avaliação editorial (critérios definidos antes de rodar)

- **Amostra:** pelo menos 3 temas de áreas diferentes, em sessões equivalentes a 15–30 minutos de fala.
- **Rubrica de 1 a 5:**
  - naturalidade da fala;
  - tamanho adequado dos turnos;
  - profundidade;
  - discordâncias genuínas sem bajulação mútua;
  - perguntas pertinentes ao apresentador;
  - erros factuais percebidos.
- **Métricas:**
  - custo por minuto de fala estimado;
  - tempo até o primeiro trecho;
  - pausa entre falas;
  - taxa de falhas.
- **Decisão "seguir / ajustar / parar"** registrada com as evidências.

---

## Etapas seguintes (resumo)

- **PoC-2 – Base de gravação:**
  - pacote do episódio completo (manifesto com cópia da identidade, eventos com timestamp, ID global de episódio);
  - reconstrução do estado igual ao estado ao vivo;
  - *replay* no palco;
  - **teste:** alterar a configuração depois da gravação não muda o *replay*.
- **PoC-3 – Investigação de render:**
  - comparar composição só com FFmpeg, canvas compartilhado e Chromium headless (fidelidade visual, tempo para 60 min, instalação no Windows);
  - ADR de render;
  - cena determinística `cenaEm(linhaDoTempo, t)`.
- **PoC-4 a 8:** conforme a tabela acima. Cada uma terá o escopo detalhado antes de começar.

## Decisões em aberto

| Decisão | Recomendação atual | Necessária até |
| --- | --- | --- |
| Pausa e gravação | Intervalo fora do episódio, sem gravação | PoC-2 |
| Fone de ouvido obrigatório para o apresentador | Sim (faixa de microfone limpa) | PoC-4 |
| Transmissão ao vivo | Define a prioridade da integração com o OBS | MVP |
| Caminho de acesso aos modelos | Depende da PoC-1a | PoC-1b |
