import type { SessionPhase, UtteranceStatus } from "../../core/session/types.ts";
import type { ParticipantActivity } from "../../core/session/snapshot.ts";

/** 754000 → "12:34"; acima de 1 h → "1:02:03". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const PHASE_LABEL: Readonly<Record<SessionPhase, string>> = {
  idle: "Em preparação",
  running: "No ar",
  paused: "Pausado",
  ended: "Encerrado",
};

export function activityLabel(activity: ParticipantActivity, isHost: boolean): string {
  switch (activity) {
    case "speaking":
      return isHost ? "com a palavra" : "falando";
    case "thinking":
      return "pensando";
    case "awaited":
      return "aguardando resposta";
    case "idle":
      return "ouvindo";
  }
}

export const STATUS_LABEL: Readonly<Record<UtteranceStatus, string>> = {
  thinking: "pensando",
  speaking: "falando",
  completed: "concluída",
  interrupted: "interrompida",
  cancelled: "cancelada",
  failed: "falhou",
};
