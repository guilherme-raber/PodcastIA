/**
 * Áudio PCM mono em memória e leitura/escrita de WAV (RIFF), sem dependências.
 *
 * Usado pelo motor de voz local (PoC-2), pelas ondas reais (PoC-3), pelas faixas do episódio
 * (PoC-4) e pelo render (PoC-6). Roda no navegador e no Node.
 */

export interface PcmAudio {
  readonly sampleRate: number;
  /** Amostras mono em [-1, 1]. */
  readonly samples: Float32Array;
}

export class WavFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WavFormatError";
  }
}

export const MAX_SAMPLE_RATE = 192_000;

export function assertSampleRate(sampleRate: number): void {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > MAX_SAMPLE_RATE) {
    throw new RangeError(`Taxa de amostragem inválida: ${sampleRate}`);
  }
}

export function durationMs(audio: PcmAudio): number {
  return (audio.samples.length / audio.sampleRate) * 1000;
}

export function msToSamples(ms: number, sampleRate: number): number {
  return Math.max(0, Math.round((ms / 1000) * sampleRate));
}

export function silence(ms: number, sampleRate: number): PcmAudio {
  assertSampleRate(sampleRate);
  return { sampleRate, samples: new Float32Array(msToSamples(ms, sampleRate)) };
}

/** Junta trechos com a mesma taxa (ex.: frases de uma fala). */
export function concat(parts: readonly PcmAudio[], sampleRate: number): PcmAudio {
  assertSampleRate(sampleRate);
  let length = 0;
  for (const p of parts) {
    if (p.sampleRate !== sampleRate) throw new RangeError(`Taxas diferentes: ${p.sampleRate} ≠ ${sampleRate}`);
    length += p.samples.length;
  }
  const out = new Float32Array(length);
  let offset = 0;
  for (const p of parts) {
    out.set(p.samples, offset);
    offset += p.samples.length;
  }
  return { sampleRate, samples: out };
}

/** Pico absoluto (0 a 1+). */
export function peak(audio: PcmAudio): number {
  let max = 0;
  for (const s of audio.samples) {
    const a = Math.abs(s);
    if (a > max) max = a;
  }
  return max;
}

/** Codifica em WAV PCM 16 bits mono, com arredondamento e saturação. */
export function encodeWav(audio: PcmAudio): Uint8Array {
  assertSampleRate(audio.sampleRate);
  const dataBytes = audio.samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (const s of audio.samples) {
    const clamped = Number.isFinite(s) ? Math.max(-1, Math.min(1, s)) : 0;
    view.setInt16(offset, Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

/**
 * Lê WAV PCM 16/24/32 bits inteiro ou float 32 bits, mono ou multicanal (mixado para mono).
 * Ignora blocos desconhecidos (LIST, etc.). Lança WavFormatError para qualquer arquivo inválido.
 */
export function decodeWav(bytes: Uint8Array): PcmAudio {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new WavFormatError("Não é um arquivo WAV.");

  let format: { audioFormat: number; channels: number; sampleRate: number; bits: number } | null = null;
  let data: { offset: number; length: number } | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > bytes.length && id !== "data") throw new WavFormatError(`Bloco "${id}" truncado.`);
    if (id === "fmt ") {
      if (size < 16) throw new WavFormatError("Bloco fmt curto demais.");
      let audioFormat = view.getUint16(body, true);
      if (audioFormat === 0xfffe && size >= 40) audioFormat = view.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      format = {
        audioFormat,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      // Alguns gravadores em streaming deixam o tamanho do bloco "data" errado: usa o que existe.
      data = { offset: body, length: Math.min(size, bytes.length - body) };
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!format) throw new WavFormatError("WAV sem bloco fmt.");
  if (!data) throw new WavFormatError("WAV sem bloco data.");
  const { audioFormat, channels, sampleRate, bits } = format;
  if (channels < 1 || channels > 8) throw new WavFormatError(`Número de canais não suportado: ${channels}.`);
  try {
    assertSampleRate(sampleRate);
  } catch {
    throw new WavFormatError(`Taxa de amostragem não suportada: ${sampleRate}.`);
  }
  const isFloat = audioFormat === 3 && bits === 32;
  const isInt = audioFormat === 1 && (bits === 16 || bits === 24 || bits === 32);
  if (!isFloat && !isInt) throw new WavFormatError(`Formato não suportado (formato ${audioFormat}, ${bits} bits).`);

  const bytesPerSample = bits / 8;
  const frameBytes = bytesPerSample * channels;
  const frames = Math.floor(data.length / frameBytes);
  const out = new Float32Array(frames);
  // Escala simétrica à da escrita: negativos sobre 2^(n-1), positivos sobre 2^(n-1) - 1.
  const scale = (v: number, half: number) => (v < 0 ? v / half : v / (half - 1));
  const read = (at: number): number => {
    if (isFloat) return view.getFloat32(at, true);
    if (bits === 16) return scale(view.getInt16(at, true), 0x8000);
    if (bits === 24) {
      const v = view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16);
      return scale(v, 0x800000);
    }
    return scale(view.getInt32(at, true), 0x80000000);
  };
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const base = data.offset + f * frameBytes;
    for (let c = 0; c < channels; c++) sum += read(base + c * bytesPerSample);
    const v = sum / channels;
    out[f] = Number.isFinite(v) ? v : 0;
  }
  return { sampleRate, samples: out };
}
