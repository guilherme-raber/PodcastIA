import type { ParticipantProfile } from "../participants/roster.ts";
import {
  activeElapsedMs,
  findUtterance,
  type Floor,
  type SessionNotice,
  type SessionPhase,
  type SessionState,
  type Utterance,
} from "./types.ts";

/** Atividade de cada participante, derivada do estado — é o que as telas desenham. */
export type ParticipantActivity = "idle" | "thinking" | "speaking" | "awaited";

/** Estado público enviado às telas. */
export interface SessionSnapshot {
  readonly phase: SessionPhase;
  readonly topic: string;
  readonly episode: number;
  readonly floor: Floor;
  /** Tempo ativo no instante do snapshot; o cliente extrapola enquanto `phase === "running"`. */
  readonly elapsedMs: number;
  readonly roster: readonly ParticipantProfile[];
  readonly activity: Readonly<Record<string, ParticipantActivity>>;
  /** Fala que detém a palavra, ou a última fala (para legenda). */
  readonly current: Utterance | null;
  /** Últimas falas, da mais antiga para a mais recente. */
  readonly recent: readonly Utterance[];
  readonly utteranceCount: number;
  readonly simulation: { readonly hostQuestionQueued: boolean };
  /** Nome do programa (configurável). */
  readonly showName: string;
  /** Motivo da pausa automática (cota, autenticação…), se houver. */
  readonly notice: SessionNotice | null;
}

export const RECENT_LIMIT = 40;

export function participantActivity(
  state: SessionState,
  roster: readonly ParticipantProfile[],
): Record<string, ParticipantActivity> {
  const activity: Record<string, ParticipantActivity> = {};
  for (const p of roster) activity[p.id] = "idle";
  if (state.phase !== "running" && state.phase !== "paused") return activity;

  const floor = state.floor;
  if (floor.kind === "ai") {
    const u = findUtterance(state, floor.utteranceId);
    activity[floor.participantId] = u?.status === "speaking" ? "speaking" : "thinking";
  } else if (floor.kind === "host") {
    const host = roster.find((p) => p.role === "host");
    if (host) activity[host.id] = "speaking";
  } else if (floor.kind === "awaitingHost") {
    const host = roster.find((p) => p.role === "host");
    if (host) activity[host.id] = "awaited";
  }
  return activity;
}

export function buildSnapshot(
  state: SessionState,
  roster: readonly ParticipantProfile[],
  now: number,
  extra: { hostQuestionQueued: boolean; showName: string },
): SessionSnapshot {
  const floor = state.floor;
  const current =
    floor.kind === "ai" || floor.kind === "host" || floor.kind === "awaitingHost"
      ? (findUtterance(state, floor.utteranceId) ?? null)
      : (state.utterances.at(-1) ?? null);
  return {
    phase: state.phase,
    topic: state.topic,
    episode: state.episode,
    floor,
    elapsedMs: activeElapsedMs(state, now),
    roster,
    activity: participantActivity(state, roster),
    current,
    recent: state.utterances.slice(-RECENT_LIMIT),
    utteranceCount: state.utterances.length,
    simulation: { hostQuestionQueued: extra.hostQuestionQueued },
    notice: state.notice,
    showName: extra.showName,
  };
}
