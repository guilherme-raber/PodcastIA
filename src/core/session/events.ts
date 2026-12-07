import type { Addressee } from "./types.ts";

/**
 * Comandos de sessão — vêm do apresentador (tela /control).
 *
 * Semântica (ver docs/adr/0003):
 * - session.pause: congela tudo e PRESERVA a fala atual.
 * - session.resume: continua exatamente do ponto pausado.
 * - host.interrupt: CANCELA a fala atual e passa a palavra ao apresentador.
 *   Uma fala interrompida nunca é retomada.
 */
export type SessionCommand =
  | { readonly type: "session.configure"; readonly topic: string }
  | { readonly type: "session.start" }
  | { readonly type: "session.pause" }
  | { readonly type: "session.resume" }
  | { readonly type: "session.end" }
  | { readonly type: "session.reset" }
  | { readonly type: "host.interrupt" }
  | { readonly type: "host.finish" };

/** Eventos internos — produzidos pelo orquestrador a partir dos participantes. */
export type RuntimeEvent =
  | { readonly type: "turn.begin"; readonly participantId: string }
  | { readonly type: "utterance.addressee"; readonly utteranceId: string; readonly addressee: Addressee }
  | { readonly type: "utterance.segment"; readonly utteranceId: string; readonly text: string }
  | { readonly type: "utterance.generationComplete"; readonly utteranceId: string }
  | { readonly type: "utterance.speechStart"; readonly utteranceId: string }
  | { readonly type: "utterance.progress"; readonly utteranceId: string; readonly presentedText: string }
  | { readonly type: "utterance.complete"; readonly utteranceId: string }
  | { readonly type: "utterance.failed"; readonly utteranceId: string; readonly reason: string };

export type SessionEvent = SessionCommand | RuntimeEvent;

export const SESSION_COMMAND_TYPES = [
  "session.configure",
  "session.start",
  "session.pause",
  "session.resume",
  "session.end",
  "session.reset",
  "host.interrupt",
  "host.finish",
] as const satisfies readonly SessionCommand["type"][];
