import type { Clock } from "../clock.ts";
import { between, type Random, type Range } from "../random.ts";
import { ParticipantError, type AiAgent, type SpeechHandle } from "../participants/contracts.ts";
import { validateRoster, type ParticipantProfile } from "../participants/roster.ts";
import { conversationView } from "../session/conversation.ts";
import type { RuntimeEvent, SessionCommand } from "../session/events.ts";
import { reduce, type ReduceErrorCode } from "../session/reducer.ts";
import { buildSnapshot, type SessionSnapshot } from "../session/snapshot.ts";
import { findUtterance, initialSessionState, type Addressee, type SessionState } from "../session/types.ts";
import { chooseNextSpeaker } from "./turnPolicy.ts";

/** Comando exclusivo da simulação: a próxima fala de IA será uma pergunta ao apresentador. */
export interface SimulationCommand {
  readonly type: "simulation.queueHostQuestion";
}

export type Command = SessionCommand | SimulationCommand;

export type CommandResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: ReduceErrorCode; readonly message: string };

export interface OrchestratorOptions {
  readonly roster: readonly ParticipantProfile[];
  readonly agents: Readonly<Record<string, AiAgent>>;
  readonly clock: Clock;
  readonly random: Random;
  /** Pausa natural entre o fim de uma fala e o início da próxima. */
  readonly turnGapMs?: Range;
  /** Contexto extra repassado às Minds (ex.: nome do programa). */
  readonly showName?: () => string;
  /** Observa cada evento aplicado com sucesso (registro da sessão). */
  readonly onEvent?: (event: SessionCommand | RuntimeEvent, state: SessionState) => void;
  /** Detalhes técnicos de falhas inesperadas: vão só para o log do servidor, nunca para as telas. */
  readonly onInternalError?: (participantId: string, error: unknown) => void;
}

/** Estado de execução de uma fala de IA em andamento (fora do estado serializável). */
interface TurnRuntime {
  readonly utteranceId: string;
  readonly agent: AiAgent;
  readonly abort: AbortController;
  /** Trechos gerados e ainda não apresentados. */
  readonly pending: string[];
  /** Trechos já apresentados por inteiro. */
  readonly presented: string[];
  speech: SpeechHandle | null;
  speechStarted: boolean;
  generationDone: boolean;
  paused: boolean;
  finished: boolean;
}

/**
 * Orquestrador: dono do estado da sessão.
 * - Valida e aplica comandos/eventos pela máquina de estados (reducer puro).
 * - Depois de cada transição, "reconcilia" os efeitos (turnos, Mind, Voice, temporizadores)
 *   para que correspondam ao estado — em vez de espalhar efeitos pelas transições.
 */
export class Orchestrator {
  #roster: readonly ParticipantProfile[];
  #agents: Readonly<Record<string, AiAgent>>;
  readonly #clock: Clock;
  readonly #random: Random;
  readonly #turnGapMs: Range;
  readonly #showName: () => string;
  readonly #onEvent: OrchestratorOptions["onEvent"];
  readonly #onInternalError: OrchestratorOptions["onInternalError"];
  readonly #listeners = new Set<(snapshot: SessionSnapshot) => void>();

  #state: SessionState = initialSessionState();
  #turn: TurnRuntime | null = null;
  #cancelGap: (() => void) | null = null;
  #hostQuestionQueued = false;
  #nextHints: { preferAddressee?: Addressee } = {};
  #reconciling = false;
  #reconcileAgain = false;
  #disposed = false;

  constructor(options: OrchestratorOptions) {
    Orchestrator.#check(options.roster, options.agents);
    this.#roster = options.roster;
    this.#agents = options.agents;
    this.#clock = options.clock;
    this.#random = options.random;
    this.#turnGapMs = options.turnGapMs ?? [350, 900];
    this.#showName = options.showName ?? (() => "");
    this.#onEvent = options.onEvent;
    this.#onInternalError = options.onInternalError;
  }

  static #check(roster: readonly ParticipantProfile[], agents: Readonly<Record<string, AiAgent>>): void {
    validateRoster(roster);
    for (const p of roster) {
      if (p.role === "ai" && !agents[p.id]) throw new Error(`Sem agente para a IA ${p.id}`);
    }
  }

  get roster(): readonly ParticipantProfile[] {
    return this.#roster;
  }

  get state(): SessionState {
    return this.#state;
  }

  /**
   * Troca participantes e agentes. Só é permitido antes de iniciar um episódio,
   * para que a identidade de um episódio nunca mude no meio dele.
   */
  reconfigure(roster: readonly ParticipantProfile[], agents: Readonly<Record<string, AiAgent>>): CommandResult {
    if (this.#state.phase !== "idle") {
      return { ok: false, code: "invalid_transition", message: "Os participantes só podem mudar antes de iniciar o episódio." };
    }
    Orchestrator.#check(roster, agents);
    this.#roster = roster;
    this.#agents = agents;
    this.#emit();
    return { ok: true };
  }

  snapshot(): SessionSnapshot {
    return buildSnapshot(this.#state, this.roster, this.#clock.now(), {
      hostQuestionQueued: this.#hostQuestionQueued,
      showName: this.#showName(),
    });
  }

  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Ponto de entrada para comandos vindos das telas. */
  execute(command: Command): CommandResult {
    if (this.#disposed) return { ok: false, code: "invalid_transition", message: "Orquestrador encerrado." };
    if (command.type === "simulation.queueHostQuestion") {
      if (this.#state.phase !== "running" && this.#state.phase !== "paused") {
        return { ok: false, code: "invalid_transition", message: "Inicie o episódio antes de simular uma pergunta." };
      }
      this.#hostQuestionQueued = true;
      this.#emit();
      return { ok: true };
    }
    const result = this.#dispatch(command);
    if (!result.ok) return result;
    if ((command.type === "session.end" || command.type === "session.reset") && this.#hostQuestionQueued) {
      this.#hostQuestionQueued = false;
      this.#emit();
    }
    return { ok: true };
  }

  dispose(): void {
    this.#disposed = true;
    this.#teardownTurn();
    this.#cancelGap?.();
    this.#cancelGap = null;
    this.#listeners.clear();
  }

  #dispatch(event: SessionCommand | RuntimeEvent): CommandResult {
    const result = reduce(this.#state, event, { roster: this.roster, now: this.#clock.now() });
    if (!result.ok) return result;
    this.#state = result.state;
    this.#onEvent?.(event, this.#state);
    this.#reconcile();
    this.#emit();
    return { ok: true };
  }

  #emit(): void {
    if (this.#listeners.size === 0) return;
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) listener(snapshot);
  }

  #reconcile(): void {
    if (this.#reconciling) {
      this.#reconcileAgain = true;
      return;
    }
    this.#reconciling = true;
    try {
      do {
        this.#reconcileAgain = false;
        this.#reconcileOnce();
      } while (this.#reconcileAgain);
    } finally {
      this.#reconciling = false;
    }
  }

  #reconcileOnce(): void {
    if (this.#disposed) return;
    const state = this.#state;
    const floor = state.floor;
    const live = state.phase === "running" || state.phase === "paused";

    // 1. Fala em execução que não detém mais a palavra → cancelar (interrupção/encerramento).
    if (this.#turn && !(live && floor.kind === "ai" && floor.utteranceId === this.#turn.utteranceId)) {
      this.#teardownTurn();
    }

    // 2. A palavra acabou de ser dada a uma IA → iniciar Mind + Voice.
    if (!this.#turn && live && floor.kind === "ai") {
      const utterance = findUtterance(state, floor.utteranceId);
      if (utterance?.status === "thinking") this.#startTurn(floor.utteranceId, floor.participantId);
    }

    // 3. Pausa/retomada preservam a fala atual.
    const turn = this.#turn;
    if (turn) {
      const shouldPause = state.phase === "paused";
      if (shouldPause !== turn.paused) {
        turn.paused = shouldPause;
        if (shouldPause) turn.speech?.pause();
        else {
          turn.speech?.resume();
          this.#pump(turn);
        }
      }
    }

    // 4. Palavra livre com o episódio em andamento → agendar o próximo turno.
    const wantsNextTurn = this.#state.phase === "running" && this.#state.floor.kind === "open";
    if (wantsNextTurn && !this.#cancelGap) {
      this.#cancelGap = this.#clock.schedule(() => this.#beginNextTurn(), between(this.#random, this.#turnGapMs));
    } else if (!wantsNextTurn && this.#cancelGap) {
      this.#cancelGap();
      this.#cancelGap = null;
    }
  }

  #beginNextTurn(): void {
    this.#cancelGap = null;
    if (this.#state.phase !== "running" || this.#state.floor.kind !== "open") return;
    const speakerId = chooseNextSpeaker(this.#state, this.roster, this.#random);
    if (this.#hostQuestionQueued) {
      const host = this.roster.find((p) => p.role === "host");
      if (host) this.#nextHints = { preferAddressee: host.id };
      this.#hostQuestionQueued = false;
    }
    this.#dispatch({ type: "turn.begin", participantId: speakerId });
  }

  #startTurn(utteranceId: string, speakerId: string): void {
    const agent = this.#agents[speakerId];
    const self = this.roster.find((p) => p.id === speakerId);
    if (!agent || !self) return;
    const turn: TurnRuntime = {
      utteranceId,
      agent,
      abort: new AbortController(),
      pending: [],
      presented: [],
      speech: null,
      speechStarted: false,
      generationDone: false,
      paused: this.#state.phase === "paused",
      finished: false,
    };
    this.#turn = turn;
    const hints = this.#nextHints;
    this.#nextHints = {};
    // O contexto exclui a fala atual (ainda vazia) e tudo que não foi apresentado.
    const conversation = conversationView(this.#state).filter((t) => t.utteranceId !== utteranceId);
    void this.#runGeneration(turn, speakerId, {
      self,
      roster: this.roster,
      topic: this.#state.topic,
      showName: this.#showName(),
      conversation,
      hints,
      signal: turn.abort.signal,
    });
  }

  async #runGeneration(
    turn: TurnRuntime,
    speakerId: string,
    request: Parameters<AiAgent["mind"]["generate"]>[0],
  ): Promise<void> {
    const { utteranceId } = turn;
    let segments = 0;
    try {
      for await (const event of turn.agent.mind.generate(request)) {
        if (turn.finished) return;
        if (event.type === "addressee") {
          this.#dispatch({ type: "utterance.addressee", utteranceId, addressee: event.addressee });
        } else if (event.type === "meta") {
          this.#dispatch({
            type: "utterance.meta",
            utteranceId,
            effectiveModelId: event.effectiveModelId,
            effectiveEffort: event.effectiveEffort ?? null,
          });
        } else {
          const text = event.text.replace(/\s+/g, " ").trim();
          if (text.length === 0) continue;
          segments++;
          turn.pending.push(text);
          this.#dispatch({ type: "utterance.segment", utteranceId, text });
          this.#pump(turn);
        }
      }
      if (turn.finished) return;
      if (segments === 0) throw new ParticipantError("protocol", "O participante não produziu nenhuma fala.");
      turn.generationDone = true;
      this.#dispatch({ type: "utterance.generationComplete", utteranceId });
      this.#pump(turn);
    } catch (error) {
      if (turn.finished || turn.abort.signal.aborted) return;
      this.#failTurn(turn, speakerId, error);
    }
  }

  /**
   * Falha de um participante: a fala termina como "failed" e o episódio PAUSA com o motivo.
   * Não há troca de modelo nem de fornecedor; a retomada é sempre manual (ADR 0012).
   */
  #failTurn(turn: TurnRuntime, speakerId: string, error: unknown): void {
    this.#teardownTurn();
    const known = error instanceof ParticipantError;
    const kind = known ? error.kind : "unavailable";
    // Só mensagens de ParticipantError (escritas para o usuário) chegam às telas e ao registro.
    // Erros inesperados podem conter caminhos locais ou saídas de processos: ficam no log.
    if (!known) this.#onInternalError?.(speakerId, error);
    const message = known ? error.message : "Falha inesperada do participante. Detalhes no log do servidor.";
    this.#dispatch({ type: "utterance.failed", utteranceId: turn.utteranceId, reason: message });
    this.#dispatch({
      type: "session.autoPause",
      notice: { kind, participantId: speakerId, message, resetsAt: known ? error.resetsAt : null },
    });
  }

  /** Apresenta o próximo trecho pendente, ou conclui a fala quando tudo foi apresentado. */
  #pump(turn: TurnRuntime): void {
    if (turn.finished || turn.paused || turn.speech) return;
    const next = turn.pending.shift();
    if (next !== undefined) {
      const { utteranceId } = turn;
      if (!turn.speechStarted) {
        turn.speechStarted = true;
        this.#dispatch({ type: "utterance.speechStart", utteranceId });
        if (turn.finished || turn.paused) {
          turn.pending.unshift(next);
          return;
        }
      }
      const prefix = turn.presented.join(" ");
      const join = (partial: string) => (prefix && partial ? `${prefix} ${partial}` : prefix || partial);
      turn.speech = turn.agent.voice.speak(next, {
        onProgress: (partial) => {
          if (turn.finished) return;
          this.#dispatch({ type: "utterance.progress", utteranceId, presentedText: join(partial) });
        },
        onEnd: () => {
          if (turn.finished) return;
          turn.speech = null;
          turn.presented.push(next);
          this.#pump(turn);
        },
      });
      return;
    }
    if (turn.generationDone) {
      this.#finishTurn(turn);
      this.#dispatch({ type: "utterance.complete", utteranceId: turn.utteranceId });
    }
  }

  #finishTurn(turn: TurnRuntime): void {
    turn.finished = true;
    if (this.#turn === turn) this.#turn = null;
  }

  #teardownTurn(): void {
    const turn = this.#turn;
    if (!turn) return;
    this.#finishTurn(turn);
    turn.abort.abort();
    turn.speech?.cancel();
    turn.speech = null;
  }
}
