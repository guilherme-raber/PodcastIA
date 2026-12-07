# ADR 0004 — Participantes como Mind + Voice; ondas via LevelSource

- **Status:** aceita (PoC-0), **emendada** em 2026-12-07 (ver o final)
- **Data:** 2026-12-07

## Contexto

Os participantes simulados precisam ser substituídos por integrações reais (LLM, TTS, STT) sem reescrever a orquestração nem a interface.

## Decisão

- **Mind** decide *o que* dizer: `generate(request) → AsyncIterable<MindEvent>`.
  - `request`: perfil, roster, tema, contexto compartilhado (só o que foi apresentado), *hints* e um `AbortSignal`.
  - Eventos: `segment` (um trecho, por exemplo uma frase) e `addressee` (para quem a fala se dirige).
  - O destinatário deve vir de **saída estruturada** do modelo, não de heurísticas sobre o texto.
- **Voice** *apresenta* o texto: `speak(text, callbacks) → { pause, resume, cancel }`, com `onProgress(textoApresentado)` e `onEnd()`.
- **LevelSource** (navegador): `read(t) → [0, 1]`. O renderizador de ondas não sabe se o nível é sintético ou real.
- Um participante de IA = `AiAgent { mind, voice }`, injetado no orquestrador via `createAgents` (`src/server/app.ts`).

## Plano de substituição

| Contrato | PoC-0 | Futuro |
| --- | --- | --- |
| Mind | `SimulatedMind` (banco de frases pt-BR) | Adaptadores Anthropic / OpenAI no servidor, em streaming, com destinatário estruturado e registro de tokens |
| Voice | `SimulatedVoice` (palavras sobre um relógio) | TTS no servidor + reprodução no `/stage`, que devolve o progresso da reprodução ao servidor |
| LevelSource | `SimulatedLevelSource` | RMS de um `AnalyserNode` ligado ao áudio de cada voz ou ao microfone |

## Consequências

- Trocar a simulação por integrações reais não toca no reducer nem nas telas.
- Uma Voice real com reprodução no navegador vai exigir uma mensagem do `/stage` para o servidor com o progresso. Hoje o `/stage` é somente leitura, e isso precisará de uma decisão própria (provavelmente um terceiro papel, `player`).

## Emenda — 2026-12-07: adaptadores, metadados do modelo e separação de responsabilidades

1. **Adaptadores registrados por configuração.** Os agentes deixam de ser montados com nomes fixos. Um registro associa um *tipo de adaptador* a uma fábrica:
   - `MindAdapter.create(configDoModelo) → Mind`
   - `VoiceAdapter.create(configDaVoz) → Voice`

   A configuração ([ADR 0009](0009-identidade-de-participantes.md)) escolhe o adaptador de cada participante. Na PoC-0 só existe `simulated`; os adaptadores reais entram na PoC-1b, para o caminho de acesso aprovado na PoC-1a.
2. **Evento de metadados na `Mind`.** `MindEvent` ganha `{ type: "meta", effectiveModelId: string | null, usage?: {...} }`.
   - `effectiveModelId` só é preenchido com o que o fornecedor **informou**. Se ele não informar, fica `null` ("não informado") e **nunca** recebe uma cópia do ID solicitado.
3. **Sem troca silenciosa de modelo.**
   - Um adaptador não pode responder com outro modelo, como *fallback*, por conta própria.
   - Se o modelo configurado falhar, a fala termina como `failed`, de forma visível no `/control` e no registro.
   - Se o fornecedor informar um modelo efetivo incompatível com o solicitado, isso é registrado e sinalizado no `/control`. A ocorrência fica no registro e não é corrigida de forma silenciosa.
4. **Simulação declarada.** Todo adaptador declara se é simulado. Participantes simulados exibem um marcador obrigatório, imposto pelo código e não desligável pela configuração.
5. **Geração ≠ reprodução.**
   - A `Mind` (texto) e a síntese de voz (TTS) **geram** conteúdo.
   - A **reprodução** acontece no motor de áudio, que informa a posição real no relógio de mídia.
   - A `Voice` do orquestrador passa a ser a ponte entre os dois ([ADR 0007](0007-separacao-geracao-reproducao-gravacao-pos.md)).
