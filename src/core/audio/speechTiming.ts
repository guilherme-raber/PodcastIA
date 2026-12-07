/**
 * Tempo de cada palavra dentro de um clipe de voz sintetizada.
 *
 * Os motores locais não dão o tempo por palavra em pt-BR, então ele é estimado distribuindo a
 * duração do clipe pelas palavras, proporcionalmente ao número de letras (mais uma parcela fixa)
 * e com um respiro depois de vírgulas e pontos. A mesma função alimenta a revelação do texto
 * ao vivo e as legendas: o que aparece na tela e o que vai para o SRT coincidem.
 */

export interface WordTiming {
  readonly word: string;
  /** Início e fim da palavra, em ms desde o início do clipe. */
  readonly startMs: number;
  readonly endMs: number;
}

const BASE_WEIGHT = 1.5;
const COMMA_WEIGHT = 2;
const STOP_WEIGHT = 3;

function weightOf(word: string): { speak: number; pause: number } {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, "").length;
  const pause = /[.!?…]["”)]?$/.test(word) ? STOP_WEIGHT : /[,;:]$/.test(word) ? COMMA_WEIGHT : 0;
  return { speak: BASE_WEIGHT + letters, pause };
}

export function wordTimings(text: string, durationMs: number): WordTiming[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const weights = words.map(weightOf);
  // A pausa depois da última palavra não existe no clipe (o motor já apara o silêncio final).
  const last = weights[weights.length - 1]!;
  weights[weights.length - 1] = { speak: last.speak, pause: 0 };
  const total = weights.reduce((s, w) => s + w.speak + w.pause, 0);
  const unit = Math.max(0, durationMs) / total;
  const out: WordTiming[] = [];
  let at = 0;
  for (let i = 0; i < words.length; i++) {
    const w = weights[i]!;
    const startMs = at;
    const endMs = at + w.speak * unit;
    out.push({ word: words[i]!, startMs, endMs });
    at = endMs + w.pause * unit;
  }
  return out;
}

/** Texto efetivamente ouvido até `elapsedMs`: só palavras concluídas (nunca meia palavra). */
export function heardText(timings: readonly WordTiming[], elapsedMs: number): string {
  return timings
    .filter((t) => t.endMs <= elapsedMs + 1e-6)
    .map((t) => t.word)
    .join(" ");
}
