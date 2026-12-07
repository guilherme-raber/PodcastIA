import { pick, type Random } from "../random.ts";
import type { ParticipantProfile } from "../participants/roster.ts";
import type { SessionState } from "../session/types.ts";

/**
 * Decide qual IA fala a seguir quando a palavra está livre.
 *
 * 1. Se a última fala foi dirigida a uma IA, ela responde.
 * 2. Depois do apresentador, responde a IA a quem ele se dirigiu (a que perguntou ou
 *    a que foi interrompida); senão, a última IA que falou.
 * 3. Depois de uma IA, fala outra IA (evita monólogos encadeados).
 */
export function chooseNextSpeaker(
  state: SessionState,
  roster: readonly ParticipantProfile[],
  random: Random,
): string {
  const ais = roster.filter((p) => p.role === "ai");
  if (ais.length === 0) throw new Error("Nenhuma IA no roster");
  const isAi = (id: string) => ais.some((a) => a.id === id);

  const last = state.utterances.at(-1);
  if (!last) return pick(random, ais).id;

  if (isAi(last.addressee) && last.addressee !== last.speakerId) return last.addressee;

  if (!isAi(last.speakerId)) {
    for (let i = state.utterances.length - 1; i >= 0; i--) {
      const u = state.utterances[i];
      if (u && isAi(u.speakerId)) return u.speakerId;
    }
    return pick(random, ais).id;
  }

  const others = ais.filter((a) => a.id !== last.speakerId);
  return others.length > 0 ? pick(random, others).id : last.speakerId;
}
