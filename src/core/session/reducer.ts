import type { ParticipantProfile } from "../participants/roster.ts";
import { HOST_TEXT_MAX_LENGTH, type SessionEvent } from "./events.ts";
import {
  activeElapsedMs,
  EVERYONE,
  findUtterance,
  TOPIC_MAX_LENGTH,
  type Floor,
  type SessionState,
  type Utterance,
} from "./types.ts";

/**
 * Máquina de estados da sessão: função pura (estado, evento) → novo estado | erro.
 * Não agenda nada, não chama participantes; o orquestrador cuida dos efeitos.
 */

export type ReduceErrorCode = "invalid_transition" | "invalid_topic" | "stale_event" | "unknown_participant";

export type ReduceResult =
  | { readonly ok: true; readonly state: SessionState }
  | { readonly ok: false; readonly code: ReduceErrorCode; readonly message: string };

export interface ReduceContext {
  readonly roster: readonly ParticipantProfile[];
  /** Instante atual do relógio (ms). */
  readonly now: number;
}

/** Na PoC-0 não há STT: a fala do apresentador entra no contexto com este marcador. */
export const HOST_SPEECH_PLACEHOLDER = "(fala do apresentador — sem transcrição na PoC-0)";

const ok = (state: SessionState): ReduceResult => ({ ok: true, state });
const fail = (code: ReduceErrorCode, message: string): ReduceResult => ({ ok: false, code, message });

export function normalizeTopic(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function reduce(state: SessionState, event: SessionEvent, ctx: ReduceContext): ReduceResult {
  switch (event.type) {
    case "session.configure": {
      if (state.phase !== "idle") {
        return fail("invalid_transition", "O tema só pode ser alterado antes de iniciar o episódio.");
      }
      const topic = normalizeTopic(event.topic);
      if (topic.length === 0) return fail("invalid_topic", "O tema não pode ficar vazio.");
      if (topic.length > TOPIC_MAX_LENGTH) {
        return fail("invalid_topic", `O tema deve ter no máximo ${TOPIC_MAX_LENGTH} caracteres.`);
      }
      return ok({ ...state, topic });
    }

    case "session.start": {
      if (state.phase !== "idle") return fail("invalid_transition", "O episódio já foi iniciado.");
      if (state.topic.length === 0) return fail("invalid_topic", "Defina o tema antes de iniciar.");
      return ok({
        ...state,
        phase: "running",
        episode: state.episode + 1,
        floor: { kind: "open" },
        timer: { accumulatedMs: 0, runningSince: ctx.now },
        utterances: [],
      });
    }

    case "session.pause": {
      if (state.phase !== "running") return fail("invalid_transition", "Só é possível pausar um episódio em andamento.");
      return ok({ ...state, phase: "paused", timer: stopTimer(state, ctx.now) });
    }

    case "session.autoPause": {
      if (state.phase === "running") {
        return ok({ ...state, phase: "paused", timer: stopTimer(state, ctx.now), notice: event.notice });
      }
      if (state.phase === "paused") return ok({ ...state, notice: event.notice });
      return fail("stale_event", "Pausa automática ignorada: episódio não está em andamento.");
    }

    case "session.resume": {
      if (state.phase !== "paused") return fail("invalid_transition", "Só é possível retomar um episódio pausado.");
      return ok({
        ...state,
        phase: "running",
        timer: { accumulatedMs: state.timer.accumulatedMs, runningSince: ctx.now },
        notice: null,
      });
    }

    case "session.end": {
      if (state.phase !== "running" && state.phase !== "paused") {
        return fail("invalid_transition", "Não há episódio em andamento para encerrar.");
      }
      const timer = stopTimer(state, ctx.now);
      const closed = closeFloor(state, activeElapsedMs(state, ctx.now));
      return ok({ ...closed, phase: "ended", floor: { kind: "open" }, timer, notice: null });
    }

    case "session.reset": {
      if (state.phase !== "ended") return fail("invalid_transition", "Encerre o episódio antes de preparar um novo.");
      return ok({
        ...state,
        phase: "idle",
        floor: { kind: "open" },
        timer: { accumulatedMs: 0, runningSince: null },
        utterances: [],
        notice: null,
      });
    }

    case "host.interrupt": {
      if (state.phase !== "running") {
        return fail("invalid_transition", "O apresentador só pode tomar a palavra com o episódio em andamento.");
      }
      if (state.floor.kind === "host") return fail("invalid_transition", "O apresentador já está com a palavra.");
      const at = activeElapsedMs(state, ctx.now);
      const host = ctx.roster.find((p) => p.role === "host");
      if (!host) return fail("unknown_participant", "Roster sem apresentador.");
      // A quem o apresentador responde: a IA que perguntou, ou a IA interrompida.
      const addressee =
        state.floor.kind === "awaitingHost"
          ? state.floor.askedBy
          : state.floor.kind === "ai"
            ? state.floor.participantId
            : EVERYONE;
      const closed = closeFloor(state, at);
      const id = nextUtteranceId(closed);
      const hostUtterance: Utterance = {
        id,
        speakerId: host.id,
        addressee,
        status: "speaking",
        generatedSegments: [],
        generationComplete: false,
        presentedText: "",
        startedAtMs: at,
        endedAtMs: null,
        requestedModelId: null,
        effectiveModelId: null,
        requestedEffort: null,
        effectiveEffort: null,
        failureReason: null,
      };
      return ok({
        ...closed,
        floor: { kind: "host", utteranceId: id },
        utterances: [...closed.utterances, hostUtterance],
      });
    }

    case "host.finish": {
      if (state.phase !== "running" && state.phase !== "paused") {
        return fail("invalid_transition", "Não há episódio em andamento.");
      }
      if (state.floor.kind !== "host") return fail("invalid_transition", "O apresentador não está com a palavra.");
      const at = activeElapsedMs(state, ctx.now);
      const id = state.floor.utteranceId;
      const typed = normalizeTopic(event.text ?? "").slice(0, HOST_TEXT_MAX_LENGTH);
      const spoken = typed || HOST_SPEECH_PLACEHOLDER;
      return ok({
        ...updateUtterance(state, id, (u) => ({
          ...u,
          status: "completed",
          generatedSegments: [spoken],
          generationComplete: true,
          presentedText: spoken,
          endedAtMs: at,
        })),
        floor: { kind: "open" },
      });
    }

    case "turn.begin": {
      if (state.phase !== "running") return fail("stale_event", "Turno ignorado: episódio não está em andamento.");
      if (state.floor.kind !== "open") return fail("stale_event", "Turno ignorado: a palavra não está livre.");
      const speaker = ctx.roster.find((p) => p.id === event.participantId);
      if (!speaker || speaker.role !== "ai") {
        return fail("unknown_participant", `Participante de IA desconhecido: ${event.participantId}`);
      }
      const id = nextUtteranceId(state);
      const utterance: Utterance = {
        id,
        speakerId: speaker.id,
        addressee: EVERYONE,
        status: "thinking",
        generatedSegments: [],
        generationComplete: false,
        presentedText: "",
        startedAtMs: activeElapsedMs(state, ctx.now),
        endedAtMs: null,
        requestedModelId: speaker.modelId,
        effectiveModelId: null,
        requestedEffort: speaker.effort,
        effectiveEffort: null,
        failureReason: null,
      };
      return ok({
        ...state,
        floor: { kind: "ai", participantId: speaker.id, utteranceId: id },
        utterances: [...state.utterances, utterance],
      });
    }

    case "utterance.addressee": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current) return staleUtterance(event.utteranceId);
      if (event.addressee !== EVERYONE && !ctx.roster.some((p) => p.id === event.addressee)) {
        return fail("unknown_participant", `Destinatário desconhecido: ${event.addressee}`);
      }
      if (event.addressee === current.speakerId) {
        return fail("unknown_participant", "Uma fala não pode ser endereçada ao próprio autor.");
      }
      return ok(updateUtterance(state, current.id, (u) => ({ ...u, addressee: event.addressee })));
    }

    case "utterance.meta": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current) return staleUtterance(event.utteranceId);
      const model = event.effectiveModelId;
      const effort = event.effectiveEffort ?? null;
      if (model === null && effort === null) return ok(state);
      return ok(
        updateUtterance(state, current.id, (u) => ({
          ...u,
          ...(model !== null ? { effectiveModelId: model } : {}),
          ...(effort !== null ? { effectiveEffort: effort } : {}),
        })),
      );
    }

    case "utterance.segment": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current || current.generationComplete) return staleUtterance(event.utteranceId);
      return ok(
        updateUtterance(state, current.id, (u) => ({
          ...u,
          generatedSegments: [...u.generatedSegments, event.text],
        })),
      );
    }

    case "utterance.generationComplete": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current) return staleUtterance(event.utteranceId);
      return ok(updateUtterance(state, current.id, (u) => ({ ...u, generationComplete: true })));
    }

    case "utterance.speechStart": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current || current.status !== "thinking") return staleUtterance(event.utteranceId);
      return ok(updateUtterance(state, current.id, (u) => ({ ...u, status: "speaking" })));
    }

    case "utterance.progress": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current || current.status !== "speaking") return staleUtterance(event.utteranceId);
      return ok(updateUtterance(state, current.id, (u) => ({ ...u, presentedText: event.presentedText })));
    }

    case "utterance.complete": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current) return staleUtterance(event.utteranceId);
      const at = activeElapsedMs(state, ctx.now);
      const next = updateUtterance(state, current.id, (u) => ({ ...u, status: "completed", endedAtMs: at }));
      const hostId = ctx.roster.find((p) => p.role === "host")?.id;
      const floor: Floor =
        current.addressee === hostId
          ? { kind: "awaitingHost", askedBy: current.speakerId, utteranceId: current.id }
          : { kind: "open" };
      return ok({ ...next, floor });
    }

    case "utterance.failed": {
      const current = currentAiUtterance(state, event.utteranceId);
      if (!current) return staleUtterance(event.utteranceId);
      const at = activeElapsedMs(state, ctx.now);
      return ok({
        ...updateUtterance(state, current.id, (u) => ({
          ...u,
          status: "failed",
          endedAtMs: at,
          failureReason: event.reason.slice(0, 500),
        })),
        floor: { kind: "open" },
      });
    }
  }
}

function stopTimer(state: SessionState, now: number) {
  return { accumulatedMs: activeElapsedMs(state, now), runningSince: null };
}

function nextUtteranceId(state: SessionState): string {
  return `e${state.episode}-u${state.utterances.length + 1}`;
}

function currentAiUtterance(state: SessionState, utteranceId: string): Utterance | undefined {
  if (state.phase !== "running" && state.phase !== "paused") return undefined;
  if (state.floor.kind !== "ai" || state.floor.utteranceId !== utteranceId) return undefined;
  return findUtterance(state, utteranceId);
}

function staleUtterance(utteranceId: string): ReduceResult {
  return fail("stale_event", `Evento ignorado: a fala ${utteranceId} não está ativa.`);
}

function updateUtterance(state: SessionState, id: string, update: (u: Utterance) => Utterance): SessionState {
  return { ...state, utterances: state.utterances.map((u) => (u.id === id ? update(u) : u)) };
}

/**
 * Encerra a fala que detém a palavra (sem alterar `floor`).
 * Fala de IA: vira "interrupted" se algo já foi apresentado, senão "cancelled".
 * O conteúdo gerado e não apresentado permanece em `generatedSegments`,
 * mas não entra no contexto (ver conversation.ts).
 */
function closeFloor(state: SessionState, atMs: number): SessionState {
  const floor = state.floor;
  if (floor.kind === "ai") {
    return updateUtterance(state, floor.utteranceId, (u) => ({
      ...u,
      status: u.presentedText.length > 0 ? "interrupted" : "cancelled",
      endedAtMs: atMs,
    }));
  }
  if (floor.kind === "host") {
    return updateUtterance(state, floor.utteranceId, (u) => ({
      ...u,
      status: "completed",
      generatedSegments: [HOST_SPEECH_PLACEHOLDER],
      generationComplete: true,
      presentedText: HOST_SPEECH_PLACEHOLDER,
      endedAtMs: atMs,
    }));
  }
  return state;
}
