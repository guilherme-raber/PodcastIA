import { assertSampleRate, type PcmAudio } from "./pcm.ts";

/**
 * Reamostragem com filtro sinc janelado (Blackman), sem dependências.
 * Usada para levar os clipes do Piper (22,05 kHz) e do Kokoro (24 kHz) à taxa das faixas (48 kHz).
 * Na redução de taxa o corte acompanha a taxa menor, evitando aliasing.
 */
export function resample(audio: PcmAudio, targetRate: number, halfTaps = 16): PcmAudio {
  assertSampleRate(targetRate);
  if (audio.sampleRate === targetRate) return audio;
  const { samples, sampleRate } = audio;
  const ratio = targetRate / sampleRate;
  const cutoff = Math.min(1, ratio); // fração da Nyquist da origem
  const length = Math.round(samples.length * ratio);
  const out = new Float32Array(length);
  const radius = halfTaps / cutoff;
  for (let i = 0; i < length; i++) {
    const center = i / ratio;
    const first = Math.max(0, Math.ceil(center - radius));
    const last = Math.min(samples.length - 1, Math.floor(center + radius));
    let acc = 0;
    let norm = 0;
    for (let j = first; j <= last; j++) {
      const x = j - center;
      const t = x * cutoff;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      const w = 0.42 + 0.5 * Math.cos((Math.PI * x) / radius) + 0.08 * Math.cos((2 * Math.PI * x) / radius);
      const k = sinc * w;
      acc += samples[j]! * k;
      norm += k;
    }
    out[i] = norm !== 0 ? acc / norm : 0;
  }
  return { sampleRate: targetRate, samples: out };
}
