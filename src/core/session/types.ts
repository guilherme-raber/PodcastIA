/** Estado da sessão (episódio). Tudo aqui é imutável e serializável. */

export type SessionPhase = "idle" | "running" | "paused" | "ended";

/** Destinatário de uma fala: "all" ou o id de um participante. */
export type Addressee = string;
export const EVERYONE: Addressee = "all";

/**
 * - thinking: a IA recebeu o turno e está gerando (nada apresentado ainda)
 * - speaking: a fala está sendo apresentada
 * - completed: apresentada por inteiro
 * - interrupted: cortada no meio; `presentedText` guarda o que chegou a ser apresentado
 * - cancelled: encerrada antes de qualquer trecho ser apresentado
 * - failed: a geração falhou
 */
export type UtteranceStatus =
  | "thinking"
  | "speaking"
  | "completed"
  | "interrupted"
  | "cancelled"
  | "failed";

export interface Utterance {
  readonly id: string;
  readonly speakerId: string;
  readonly addressee: Addressee;
  readonly status: UtteranceStatus;
  /** Conteúdo produzido pela Mind (pode estar à frente do que foi apresentado). */
  readonly generatedSegments: readonly string[];
  readonly generationComplete: boolean;
  /** Conteúdo efetivamente apresentado ao público. É o que entra no contexto. */
  readonly presentedText: string;
  /** Tempo ativo do episódio (ms) em que a fala começou/terminou. */
  readonly startedAtMs: number;
  readonly endedAtMs: number | null;
  /** Modelo solicitado (null para apresentador e simulação). */
  readonly requestedModelId: string | null;
  /** Modelo efetivamente usado, só se o fornecedor informou. */
  readonly effectiveModelId: string | null;
  /** Esforço de raciocínio solicitado (null = padrão do fornecedor). */
  readonly requestedEffort: string | null;
  /** Esforço efetivamente usado, só se o fornecedor informou. */
  readonly effectiveEffort: string | null;
  /** Motivo da falha, quando status = "failed". */
  readonly failureReason: string | null;
}

/** Aviso que acompanha uma pausa automática (cota, autenticação, falha do fornecedor). */
export interface SessionNotice {
  readonly kind: "quota" | "auth" | "unavailable" | "protocol" | "config";
  readonly participantId: string | null;
  readonly message: string;
  /** Epoch ms em que a cota volta, quando informado pelo fornecedor. */
  readonly resetsAt: number | null;
}

/** Quem detém a palavra. */
export type Floor =
  | { readonly kind: "open" }
  | { readonly kind: "ai"; readonly participantId: string; readonly utteranceId: string }
  | { readonly kind: "awaitingHost"; readonly askedBy: string; readonly utteranceId: string }
  | { readonly kind: "host"; readonly utteranceId: string };

export interface SessionTimer {
  /** Tempo ativo acumulado até o último início/retomada. */
  readonly accumulatedMs: number;
  /** Instante (relógio) do último início/retomada, ou null se parado. */
  readonly runningSince: number | null;
}

export interface SessionState {
  readonly phase: SessionPhase;
  readonly topic: string;
  readonly episode: number;
  readonly floor: Floor;
  readonly timer: SessionTimer;
  readonly utterances: readonly Utterance[];
  /** Motivo da pausa automática em vigor; limpo ao retomar. */
  readonly notice: SessionNotice | null;
}

export const TOPIC_MAX_LENGTH = 140;

export function initialSessionState(): SessionState {
  return {
    phase: "idle",
    topic: "",
    episode: 0,
    floor: { kind: "open" },
    timer: { accumulatedMs: 0, runningSince: null },
    utterances: [],
    notice: null,
  };
}

/** Tempo ativo (exclui pausas) no instante `now`. */
export function activeElapsedMs(state: SessionState, now: number): number {
  const { accumulatedMs, runningSince } = state.timer;
  return runningSince === null ? accumulatedMs : accumulatedMs + Math.max(0, now - runningSince);
}

export function findUtterance(state: SessionState, id: string): Utterance | undefined {
  for (let i = state.utterances.length - 1; i >= 0; i--) {
    const u = state.utterances[i];
    if (u?.id === id) return u;
  }
  return undefined;
}

export function isActiveStatus(status: UtteranceStatus): boolean {
  return status === "thinking" || status === "speaking";
}
