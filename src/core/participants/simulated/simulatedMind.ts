import { delay, type Clock } from "../../clock.ts";
import { between, pick, type Random, type Range } from "../../random.ts";
import { EVERYONE, type Addressee } from "../../session/types.ts";
import type { Mind, MindEvent, MindRequest } from "../contracts.ts";
import { DEFAULT_PHRASES, type PhraseBank } from "./phrases.ts";

export interface SimulatedMindTiming {
  /** Latência até o primeiro trecho ("pensando"). */
  readonly thinkingMs: Range;
  /** Intervalo entre trechos gerados (streaming). */
  readonly segmentMs: Range;
  /** Quantidade de frases centrais por fala. */
  readonly middleCount: Range;
  /** Probabilidade de dirigir a fala ao apresentador / à outra IA. */
  readonly askHostProbability: number;
  readonly askOtherProbability: number;
}

export const DEFAULT_MIND_TIMING: SimulatedMindTiming = {
  thinkingMs: [700, 1900],
  segmentMs: [200, 900],
  middleCount: [1, 2.99],
  askHostProbability: 0.1,
  askOtherProbability: 0.35,
};

export interface SimulatedMindOptions {
  readonly clock: Clock;
  readonly random: Random;
  readonly timing?: Partial<SimulatedMindTiming>;
  readonly phrases?: PhraseBank;
}

/** Mind simulada: produz frases em pt-BR com latência e streaming, sem nenhuma API. */
export function createSimulatedMind(options: SimulatedMindOptions): Mind {
  const timing = { ...DEFAULT_MIND_TIMING, ...options.timing };
  const phrases = options.phrases ?? DEFAULT_PHRASES;
  const { clock, random } = options;

  return {
    async *generate(request: MindRequest): AsyncGenerator<MindEvent> {
      const { signal } = request;
      const host = request.roster.find((p) => p.role === "host");
      const others = request.roster.filter((p) => p.role === "ai" && p.id !== request.self.id);
      const addressee = chooseAddressee(request, random, timing, host?.id, others.map((o) => o.id));
      const lines = composeLines(request, random, timing, phrases, addressee, host?.id);

      const fill = (template: string) =>
        template
          .replaceAll("{tema}", topicInSentence(request.topic))
          .replaceAll("{apresentador}", host?.name ?? "apresentador")
          .replaceAll("{outro}", request.roster.find((p) => p.id === addressee)?.name ?? others[0]?.name ?? "");

      await delay(clock, between(random, timing.thinkingMs), signal);
      yield { type: "addressee", addressee };
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) await delay(clock, between(random, timing.segmentMs), signal);
        yield { type: "segment", text: capitalize(fill(lines[i] as string)) };
      }
    },
  };
}

function chooseAddressee(
  request: MindRequest,
  random: Random,
  timing: SimulatedMindTiming,
  hostId: string | undefined,
  otherIds: readonly string[],
): Addressee {
  const preferred = request.hints.preferAddressee;
  if (preferred && preferred !== request.self.id) return preferred;
  const roll = random.next();
  if (hostId && roll < timing.askHostProbability) return hostId;
  if (otherIds.length > 0 && roll < timing.askHostProbability + timing.askOtherProbability) {
    return pick(random, otherIds);
  }
  return EVERYONE;
}

function composeLines(
  request: MindRequest,
  random: Random,
  timing: SimulatedMindTiming,
  phrases: PhraseBank,
  addressee: Addressee,
  hostId: string | undefined,
): string[] {
  const lines: string[] = [];
  const last = request.conversation.at(-1);
  if (!last) lines.push(pick(random, phrases.openers));
  else if (last.speakerId === hostId) {
    const interruptedMe = request.conversation.at(-2);
    lines.push(
      interruptedMe?.interrupted && interruptedMe.speakerId === request.self.id
        ? pick(random, phrases.reactionsToInterruption)
        : pick(random, phrases.reactionsToHost),
    );
  } else lines.push(pick(random, phrases.reactions));

  const middles = Math.floor(between(random, timing.middleCount));
  const pool = [...phrases.middles];
  for (let i = 0; i < middles && pool.length > 0; i++) {
    const index = Math.floor(random.next() * pool.length);
    lines.push(pool.splice(index, 1)[0] as string);
  }

  if (addressee === hostId) lines.push(pick(random, phrases.closersToHost));
  else if (addressee !== EVERYONE) lines.push(pick(random, phrases.closersToOther));
  else if (random.next() < 0.5) lines.push(pick(random, phrases.closersToAll));
  return lines;
}

/** "Buracos negros" → "buracos negros" no meio da frase; preserva siglas ("IA", "DNA"). */
function topicInSentence(topic: string): string {
  if (topic.length < 2) return topic;
  const first = topic.charAt(0);
  const second = topic.charAt(1);
  return second === second.toLowerCase() ? first.toLowerCase() + topic.slice(1) : topic;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
