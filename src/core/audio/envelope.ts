import type { PcmAudio } from "./pcm.ts";

/**
 * Envelope de energia (RMS) do áudio, quadro a quadro: a fonte das ondas sonoras REAIS
 * (PoC-3, no palco) e das ondas do vídeo renderizado (PoC-6). Nada é sorteado.
 *
 * O RMS de cada quadro é convertido em dBFS e mapeado linearmente de `floorDb` (0) a 0 dBFS (1),
 * o que se aproxima da percepção de volume melhor do que o RMS linear.
 */

export interface Envelope {
  /** Quadros por segundo (ex.: 60 para o palco, 30 para um vídeo a 30 fps). */
  readonly frameRate: number;
  /** Nível em [0, 1] de cada quadro. */
  readonly levels: Float32Array;
}

export interface EnvelopeOptions {
  readonly frameRate?: number;
  /** Abaixo deste nível (dBFS) o quadro vale 0. Padrão: -60 dB. */
  readonly floorDb?: number;
}

export function rmsToLevel(rms: number, floorDb = -60): number {
  if (!(rms > 0)) return 0;
  const db = 20 * Math.log10(rms);
  return Math.max(0, Math.min(1, (db - floorDb) / -floorDb));
}

export function computeEnvelope(audio: PcmAudio, options: EnvelopeOptions = {}): Envelope {
  const frameRate = options.frameRate ?? 60;
  const floorDb = options.floorDb ?? -60;
  if (!(frameRate > 0 && frameRate <= 1000)) throw new RangeError(`frameRate inválido: ${frameRate}`);
  if (!(floorDb < 0)) throw new RangeError(`floorDb deve ser negativo: ${floorDb}`);
  const { samples, sampleRate } = audio;
  const frames = Math.ceil((samples.length / sampleRate) * frameRate);
  const levels = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = Math.floor((f * sampleRate) / frameRate);
    const end = Math.min(samples.length, Math.floor(((f + 1) * sampleRate) / frameRate));
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i]! * samples[i]!;
    levels[f] = end > start ? rmsToLevel(Math.sqrt(sum / (end - start)), floorDb) : 0;
  }
  return { frameRate, levels };
}

/** Nível no instante `ms` do clipe (0 fora do intervalo). */
export function levelAt(envelope: Envelope, ms: number): number {
  if (!(ms >= 0)) return 0;
  const index = Math.floor((ms / 1000) * envelope.frameRate);
  return index < envelope.levels.length ? envelope.levels[index]! : 0;
}
