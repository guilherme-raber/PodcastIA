# ADR 0004 — Participantes como Mind + Voice; ondas via LevelSource

- **Status:** aceita (PoC-0)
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
