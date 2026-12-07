import type { Addressee, SessionState } from "./types.ts";

/** Uma entrada do contexto compartilhado entregue às Minds. */
export interface ConversationTurn {
  readonly utteranceId: string;
  readonly speakerId: string;
  readonly addressee: Addressee;
  /** Apenas o que foi efetivamente apresentado — nunca o conteúdo só gerado. */
  readonly text: string;
  /** true se a fala foi cortada; `text` termina onde a apresentação parou. */
  readonly interrupted: boolean;
}

/**
 * Contexto compartilhado: o que o público (e os demais participantes) de fato ouviu.
 * Falas canceladas antes de qualquer apresentação, falhas sem conteúdo e o
 * restante não apresentado de falas interrompidas ficam de fora.
 */
export function conversationView(state: SessionState): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  for (const u of state.utterances) {
    if (u.presentedText.length === 0) continue;
    turns.push({
      utteranceId: u.id,
      speakerId: u.speakerId,
      addressee: u.addressee,
      text: u.presentedText,
      // Uma fala que falhou no meio também foi cortada para quem ouviu.
      interrupted: u.status === "interrupted" || u.status === "failed",
    });
  }
  return turns;
}
