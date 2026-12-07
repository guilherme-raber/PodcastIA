# ADR 0003 — Máquina de estados pura; pausa ≠ interrupção; gerado ≠ apresentado

- **Status:** aceita (PoC-0)
- **Data:** 2026-12-07

## Contexto

O episódio tem estados (preparação, no ar, pausado, encerrado), e a palavra muda de mão entre três participantes. Pausar e interromper parecem parecidos, mas têm significados opostos. E no futuro o histórico entregue aos modelos precisa refletir o que o público **de fato ouviu**.

## Decisão

1. **Reducer puro** `reduce(state, event) → estado | erro`, sem efeitos colaterais. As transições inválidas são recusadas com um código (`invalid_transition`, `invalid_topic`, `stale_event`, `unknown_participant`). As invariantes ficam em `invariantViolations()` e são verificadas pelos testes a cada transição.
2. **Semântica de controle:**
   - `session.pause`: congela execução, apresentação, turnos e cronômetro, **preservando** a fala atual.
   - `session.resume`: continua exatamente do ponto pausado.
   - `host.interrupt`: **cancela** a fala atual (aborta a Mind, cancela a Voice) e dá a palavra ao apresentador. A fala vira `interrupted` (ou `cancelled`, se nada foi apresentado) e **nunca é retomada**: eventos tardios dela são rejeitados como `stale_event`.
   - `host.finish`: devolve a palavra. Responde a IA a quem o apresentador se dirigia (a interrompida, ou a que perguntou).
3. **Conteúdo gerado ≠ conteúdo apresentado.** Cada fala guarda `generatedSegments` e `presentedText` separadamente. O contexto compartilhado (`conversationView`) usa **apenas** `presentedText` e marca falas interrompidas. Uma palavra só conta como apresentada quando termina de ser "falada".
4. **Perguntas ao apresentador**: se a fala concluída tem o apresentador como destinatário, a palavra passa para `awaitingHost`, e nenhuma IA fala até ele tomar a palavra. Não há tempo limite na PoC-0.
5. **Cronômetro** mede o tempo ativo (pausas excluídas). O cliente extrapola a partir do snapshot, sem receber um tique por segundo.

## Consequências

- Toda a lógica de sessão é testável sem temporizadores nem rede.
- Integrações reais só precisam produzir os mesmos eventos (`segment`, `progress`…). A Voice real deve relatar o progresso **da reprodução**, não da síntese.
- Na PoC-0, a pausa não interrompe a geração da Mind (os trechos se acumulam). Com APIs reais isso é desejável, porque não há como "pausar" um stream remoto, mas vai custar tokens se a pausa for longa. Reavaliar na PoC-1.
