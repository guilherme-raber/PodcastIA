import { msToSamples, type PcmAudio } from "./pcm.ts";

/**
 * Faixas do episódio (PoC-4): cada clipe de voz entra na faixa do seu participante, no instante
 * em que começou a tocar, e é cortado no instante da interrupção. Todas as faixas têm a mesma
 * duração e começam no mesmo zero (o início do episódio), para alinhar no render e na edição.
 * Os clipes originais nunca são alterados.
 */

export interface PlacedClip {
  readonly participantId: string;
  /** Início no tempo do episódio (ms). */
  readonly startMs: number;
  readonly audio: PcmAudio;
  /** Instante (tempo do episódio) em que a fala foi cortada; null = tocou inteira. */
  readonly cutAtMs: number | null;
}

export interface EpisodeTracks {
  readonly sampleRate: number;
  readonly durationMs: number;
  readonly tracks: ReadonlyMap<string, PcmAudio>;
}

/** Fade curto no ponto de corte, para a interrupção não estalar. */
export const CUT_FADE_MS = 8;

export function buildTracks(
  participantIds: readonly string[],
  clips: readonly PlacedClip[],
  sampleRate: number,
  minDurationMs = 0,
): EpisodeTracks {
  let endMs = minDurationMs;
  for (const c of clips) {
    if (c.audio.sampleRate !== sampleRate) {
      throw new RangeError(`Clipe de ${c.participantId} a ${c.audio.sampleRate} Hz; a faixa é de ${sampleRate} Hz.`);
    }
    if (!participantIds.includes(c.participantId)) throw new RangeError(`Participante desconhecido: ${c.participantId}`);
    if (!(c.startMs >= 0)) throw new RangeError(`Início inválido: ${c.startMs}`);
    endMs = Math.max(endMs, clipEndMs(c));
  }
  const length = msToSamples(endMs, sampleRate);
  const tracks = new Map<string, PcmAudio>();
  for (const id of participantIds) tracks.set(id, { sampleRate, samples: new Float32Array(length) });

  for (const c of clips) {
    const target = tracks.get(c.participantId)!.samples;
    const start = msToSamples(c.startMs, sampleRate);
    const playable = Math.min(c.audio.samples.length, msToSamples(clipEndMs(c) - c.startMs, sampleRate));
    const fade = c.cutAtMs !== null && playable < c.audio.samples.length ? Math.min(playable, msToSamples(CUT_FADE_MS, sampleRate)) : 0;
    for (let i = 0; i < playable && start + i < length; i++) {
      const gain = fade > 0 && i >= playable - fade ? (playable - i) / fade : 1;
      // Soma: falas sobrepostas do mesmo participante não se apagam (não deveriam ocorrer).
      target[start + i]! += c.audio.samples[i]! * gain;
    }
  }
  return { sampleRate, durationMs: (length / sampleRate) * 1000, tracks };
}

function clipEndMs(c: PlacedClip): number {
  const natural = c.startMs + (c.audio.samples.length / c.audio.sampleRate) * 1000;
  return c.cutAtMs === null ? natural : Math.max(c.startMs, Math.min(natural, c.cutAtMs));
}

/**
 * Mix das faixas. Se a soma passar de `ceiling`, todo o mix é atenuado por um ganho único
 * (sem compressão dinâmica), preservando o equilíbrio entre as vozes.
 */
export function mixdown(tracks: EpisodeTracks, ceiling = 0.98): { audio: PcmAudio; gain: number } {
  const all = [...tracks.tracks.values()];
  const length = all[0]?.samples.length ?? 0;
  const out = new Float32Array(length);
  for (const t of all) {
    if (t.samples.length !== length) throw new RangeError("Faixas com durações diferentes.");
    for (let i = 0; i < length; i++) out[i]! += t.samples[i]!;
  }
  let max = 0;
  for (const s of out) max = Math.max(max, Math.abs(s));
  const gain = max > ceiling ? ceiling / max : 1;
  if (gain !== 1) for (let i = 0; i < length; i++) out[i]! *= gain;
  return { audio: { sampleRate: tracks.sampleRate, samples: out }, gain };
}
