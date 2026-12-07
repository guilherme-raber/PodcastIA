# Arquitetura (PoC-0)

## Visão geral

```
 ┌──────────────┐  comandos (WS)   ┌──────────────────────────────────────────────┐
 │   /control   │ ───────────────► │ Servidor Node local (127.0.0.1)               │
 │ (navegador)  │ ◄─────────────── │                                              │
 └──────────────┘    snapshots     │  wsGateway ──► Orchestrator ──► reducer      │
                                   │                   │   (estado da sessão)     │
 ┌──────────────┐    snapshots     │                   ├─► Mind  (por IA)         │
 │   /stage     │ ◄─────────────── │                   └─► Voice (por IA)         │
 │ (OBS 1920×1080)                 └──────────────────────────────────────────────┘
 └──────────────┘
   LevelSource → WaveformRenderer (no navegador)
```

- **O servidor é a única fonte da verdade.** As telas não guardam estado próprio: desenham o último snapshot recebido.
- `/control` envia comandos; `/stage` é somente leitura.
- Cada conexão (ou reconexão) recebe o snapshot completo, então recarregar uma tela não perde nada.

## Camadas

| Camada | Pasta | Depende de | Garantia |
| --- | --- | --- | --- |
| Core | `src/core` | nada | Verificado com `lib` sem DOM (tsconfig.server) **e** sem tipos do Node (tsconfig.web) |
| Servidor | `src/server` | core, `ws`, Node | — |
| Web | `src/web` | core (tipos e protocolo) | — |

## Estado da sessão

`SessionState` (em `src/core/session/types.ts`) é imutável e serializável:

- `phase`: `idle → running ⇄ paused → ended → idle`
- `floor` (quem tem a palavra): `open | ai | awaitingHost | host`
- `utterances`: cada fala guarda **`generatedSegments`** (o que a Mind produziu) e **`presentedText`** (o que foi efetivamente apresentado) separadamente
- `timer`: tempo ativo acumulado; as pausas não contam

Todas as transições passam por `reduce(state, event)` (`src/core/session/reducer.ts`), uma função pura que devolve o novo estado ou um erro. Os eventos são de dois tipos:

- **Comandos** (do apresentador): `session.configure|start|pause|resume|end|reset`, `host.interrupt`, `host.finish`
- **Eventos de execução** (do orquestrador): `turn.begin`, `utterance.segment|addressee|speechStart|progress|generationComplete|complete|failed`

Eventos de execução que chegam atrasados, de uma fala que já não tem a palavra, são rejeitados como `stale_event`. É isso que garante que uma fala interrompida nunca seja retomada.

## Orquestrador

`src/core/orchestrator/orchestrator.ts`:

1. Aplica o evento pelo reducer.
2. **Reconcilia** os efeitos com o novo estado: cancela a fala que perdeu a palavra (aborta a Mind e cancela a Voice), inicia a fala que acabou de receber a palavra, pausa ou retoma a Voice, e agenda o próximo turno quando a palavra fica livre.
3. Publica o snapshot.

Os efeitos ficam concentrados num único lugar (a reconciliação), não espalhados pelas transições.

## Contratos de participante

`src/core/participants/contracts.ts`:

- **Mind**: `generate(request) → AsyncIterable<MindEvent>`. Recebe o contexto compartilhado (só o que foi apresentado) e um `AbortSignal`. Emite trechos de texto e o destinatário da fala.
- **Voice**: `speak(text, callbacks) → SpeechHandle` (`pause`, `resume`, `cancel`). Informa o progresso **real** da apresentação.
- **LevelSource** (no navegador, `src/web/shared/levels.ts`): `read(t) → [0, 1]`. O visualizador só conhece esse contrato.

Na PoC-0 existem `SimulatedMind`, `SimulatedVoice` e `SimulatedLevelSource`. Veja a [ADR 0004](adr/0004-contratos-mind-voice-levelsource.md) para o plano de substituição.

## Protocolo WebSocket

Endpoint: `ws://127.0.0.1:<porta>/ws?role=stage|control`. As mensagens são JSON (`src/core/protocol.ts`):

- Cliente → servidor: `{ kind: "command", requestId, command }`
- Servidor → cliente: `{ kind: "snapshot", protocol, snapshot }`, `{ kind: "ack", requestId }`, `{ kind: "error", requestId, code, message }`

A validação é estrita: há limite de tamanho, JSON obrigatório, campos desconhecidos são rejeitados e o `requestId` precisa seguir um formato. Uma mensagem inválida gera um erro e mantém a conexão aberta.

## Tempo e testes

Todo código de tempo do core usa um `Clock` injetado. Os testes usam `ManualClock`, que avança o tempo de forma determinística e drena as microtarefas entre os temporizadores. Isso permite simular, por exemplo, 10 minutos de episódio em milissegundos.

## Evolução planejada

Esta seção descreve o **estado atual (PoC-0)**. A [visão do produto](visao.md) acrescenta gravação, edição e render nativos, e com eles quatro responsabilidades separadas ([ADR 0007](adr/0007-separacao-geracao-reproducao-gravacao-pos.md)):

```
 AO VIVO                                      CAPTURA                PÓS-PRODUÇÃO (offline)
┌───────────┐   ┌──────────────┐  eventos   ┌──────────────┐ pacote ┌──────────────────────┐
│ Geração   │──►│ Orquestrador │──────────► │ Gravação     │──────► │ análise, edição,     │
│ Mind, TTS │   │ (reducer)    │            │ events.jsonl │        │ render 16:9 e 9:16,  │
└───────────┘   └──────┬───────┘            │ áudio        │        │ legendas, exportação │
                       │ posições           └──────▲───────┘        └──────────────────────┘
                ┌──────▼──────────────┐            │ áudio            só lê o pacote
                │ Reprodução (engine) │────────────┘
                │ vozes + microfone   │
                └─────────────────────┘
```

Mudanças previstas sobre o código atual:

| Hoje | Previsto | Referência |
| --- | --- | --- |
| Estado só em memória | Registro de eventos *append-only* no pacote do episódio | [ADR 0006](adr/0006-pacote-do-episodio.md) |
| Eventos sem timestamp gravado | Eventos com timestamp no relógio de mídia | [ADR 0008](adr/0008-relogio-de-midia.md) |
| IDs de fala `e1-u3`, com o contador zerado a cada reinício | ID global por episódio | ADR 0006 |
| Roster fixo no código (`DEFAULT_ROSTER`) | Identidade configurável e cópia dela no manifesto | [ADR 0009](adr/0009-identidade-de-participantes.md) |
| Agentes montados diretamente | Registro de adaptadores; evento `meta` com modelo efetivo | [ADR 0004 (emenda)](adr/0004-contratos-mind-voice-levelsource.md) |
| Palco com animação dependente do quadro anterior e de aleatoriedade | Cena determinística `cenaEm(linhaDoTempo, t)`, a mesma ao vivo e no render | Roadmap, PoC-3 |
| Palco como saída final (OBS) | Palco como monitor; OBS opcional | [ADR 0010](adr/0010-obs-opcional.md) |

O reducer, o orquestrador, o protocolo validado, a segurança local e os testes da PoC-0 continuam válidos e são a base dessas etapas.
