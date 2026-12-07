import { describe, expect, it } from "vitest";
import { computeEnvelope, levelAt, rmsToLevel } from "../../src/core/audio/envelope.ts";
import { concat, decodeWav, durationMs, encodeWav, peak, silence, WavFormatError, type PcmAudio } from "../../src/core/audio/pcm.ts";
import { buildTracks, mixdown } from "../../src/core/audio/tracks.ts";

const SR = 24_000;

function sine(ms: number, amplitude: number, hz = 220, sampleRate = SR): PcmAudio {
  const samples = new Float32Array(Math.round((ms / 1000) * sampleRate));
  for (let i = 0; i < samples.length; i++) samples[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / sampleRate);
  return { sampleRate, samples };
}

/** WAV montado à mão: 2 canais, 24 bits, com um bloco LIST antes de "data". */
function stereo24(left: number, right: number, frames: number, sampleRate = 22_050): Uint8Array {
  const data = frames * 6;
  const list = 10;
  const buf = new ArrayBuffer(12 + 24 + 8 + list + 8 + data);
  const v = new DataView(buf);
  const ascii = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  v.setUint32(4, buf.byteLength - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 6, true);
  v.setUint16(32, 6, true);
  v.setUint16(34, 24, true);
  ascii(36, "LIST");
  v.setUint32(40, list, true);
  ascii(54, "data");
  v.setUint32(58, data, true);
  const put24 = (o: number, x: number) => {
    const n = Math.round(x * 0x7fffff) & 0xffffff;
    v.setUint8(o, n & 0xff);
    v.setUint8(o + 1, (n >> 8) & 0xff);
    v.setUint8(o + 2, (n >> 16) & 0xff);
  };
  for (let f = 0; f < frames; f++) {
    put24(62 + f * 6, left);
    put24(62 + f * 6 + 3, right);
  }
  return new Uint8Array(buf);
}

describe("PCM e WAV", () => {
  it("codifica e lê de volta um WAV 16 bits mono, com erro de quantização ≤ 1 LSB", () => {
    const original = sine(250, 0.8);
    const bytes = encodeWav(original);
    expect(bytes.length).toBe(44 + original.samples.length * 2);
    const back = decodeWav(bytes);
    expect(back.sampleRate).toBe(SR);
    expect(back.samples.length).toBe(original.samples.length);
    let worst = 0;
    for (let i = 0; i < back.samples.length; i++) worst = Math.max(worst, Math.abs(back.samples[i]! - original.samples[i]!));
    expect(worst).toBeLessThanOrEqual(1 / 0x7fff);
  });

  it("satura valores fora de [-1, 1] e zera NaN", () => {
    const back = decodeWav(encodeWav({ sampleRate: SR, samples: new Float32Array([2, -2, Number.NaN]) }));
    expect([...back.samples].map((s) => Math.round(s * 1000) / 1000)).toEqual([1, -1, 0]);
  });

  it("lê 24 bits estéreo (mixado para mono) e ignora blocos desconhecidos", () => {
    const audio = decodeWav(stereo24(0.5, -0.1, 100));
    expect(audio.sampleRate).toBe(22_050);
    expect(audio.samples.length).toBe(100);
    expect(audio.samples[0]).toBeCloseTo(0.2, 4);
  });

  it("recusa arquivos inválidos com WavFormatError", () => {
    expect(() => decodeWav(new Uint8Array([1, 2, 3]))).toThrow(WavFormatError);
    const noData = encodeWav(sine(10, 0.5)).slice(0, 36);
    expect(() => decodeWav(noData)).toThrow(/sem bloco data/);
    const adpcm = encodeWav(sine(10, 0.5));
    new DataView(adpcm.buffer).setUint16(20, 2, true);
    expect(() => decodeWav(adpcm)).toThrow(/não suportado/);
  });

  it("junta trechos, mede duração e pico; recusa taxas diferentes", () => {
    const joined = concat([sine(100, 0.5), silence(50, SR)], SR);
    expect(durationMs(joined)).toBeCloseTo(150, 5);
    expect(peak(joined)).toBeCloseTo(0.5, 2);
    expect(() => concat([sine(10, 0.5, 220, 22_050)], SR)).toThrow(/Taxas diferentes/);
  });
});

describe("envelope RMS (ondas reais)", () => {
  it("silêncio vale 0 e um seno de amplitude A tem RMS A/√2 no mapeamento em dB", () => {
    expect(rmsToLevel(0)).toBe(0);
    expect(rmsToLevel(1)).toBe(1);
    expect(rmsToLevel(0.001)).toBe(0); // -60 dBFS
    const env = computeEnvelope(sine(1000, 0.5), { frameRate: 50 });
    expect(env.levels.length).toBe(50);
    const expected = rmsToLevel(0.5 / Math.SQRT2);
    for (const level of env.levels) expect(level).toBeCloseTo(expected, 2);
  });

  it("acompanha o áudio no tempo: fala, pausa, fala", () => {
    const clip = concat([sine(200, 0.6), silence(200, SR), sine(200, 0.2)], SR);
    const env = computeEnvelope(clip, { frameRate: 100 });
    expect(levelAt(env, 100)).toBeGreaterThan(0.8);
    expect(levelAt(env, 300)).toBe(0);
    expect(levelAt(env, 500)).toBeGreaterThan(0.5);
    expect(levelAt(env, 500)).toBeLessThan(levelAt(env, 100));
    expect(levelAt(env, 10_000)).toBe(0);
    expect(levelAt(env, -5)).toBe(0);
  });
});

describe("faixas do episódio", () => {
  it("três faixas com a mesma duração, cada clipe no seu instante e na sua faixa", () => {
    const ids = ["ai-1", "host", "ai-2"];
    const result = buildTracks(
      ids,
      [
        { participantId: "host", startMs: 0, audio: sine(500, 0.5), cutAtMs: null },
        { participantId: "ai-1", startMs: 600, audio: sine(400, 0.5), cutAtMs: null },
        { participantId: "ai-2", startMs: 1100, audio: sine(300, 0.5), cutAtMs: null },
      ],
      SR,
    );
    expect(result.durationMs).toBeCloseTo(1400, 3);
    const lengths = ids.map((id) => result.tracks.get(id)!.samples.length);
    expect(new Set(lengths).size).toBe(1);
    const env = (id: string) => computeEnvelope(result.tracks.get(id)!, { frameRate: 100 });
    expect(levelAt(env("host"), 250)).toBeGreaterThan(0.5);
    expect(levelAt(env("host"), 800)).toBe(0);
    expect(levelAt(env("ai-1"), 250)).toBe(0);
    expect(levelAt(env("ai-1"), 800)).toBeGreaterThan(0.5);
    expect(levelAt(env("ai-2"), 1200)).toBeGreaterThan(0.5);
  });

  it("interrupção corta o clipe no instante do corte, com fade curto, sem alterar o original", () => {
    const clip = sine(1000, 0.5);
    const copy = clip.samples.slice();
    const result = buildTracks(["ai-1"], [{ participantId: "ai-1", startMs: 100, audio: clip, cutAtMs: 400 }], SR, 1000);
    const track = result.tracks.get("ai-1")!;
    expect(result.durationMs).toBeCloseTo(1000, 3);
    const env = computeEnvelope(track, { frameRate: 100 });
    expect(levelAt(env, 350)).toBeGreaterThan(0.5);
    expect(levelAt(env, 420)).toBe(0);
    expect(Math.abs(track.samples[Math.round(0.4 * SR) - 1]!)).toBeLessThan(0.05); // fim do fade
    expect(clip.samples).toEqual(copy);
  });

  it("recusa clipe com outra taxa ou participante desconhecido", () => {
    expect(() => buildTracks(["ai-1"], [{ participantId: "ai-1", startMs: 0, audio: sine(10, 0.5, 220, 22_050), cutAtMs: null }], SR)).toThrow(/Hz/);
    expect(() => buildTracks(["ai-1"], [{ participantId: "x", startMs: 0, audio: sine(10, 0.5), cutAtMs: null }], SR)).toThrow(/desconhecido/);
  });

  it("mix soma as faixas e só atenua (ganho único) se passar do teto", () => {
    const quiet = buildTracks(["a", "b"], [
      { participantId: "a", startMs: 0, audio: sine(100, 0.3), cutAtMs: null },
      { participantId: "b", startMs: 200, audio: sine(100, 0.3), cutAtMs: null },
    ], SR);
    expect(mixdown(quiet).gain).toBe(1);
    const loud = buildTracks(["a", "b"], [
      { participantId: "a", startMs: 0, audio: sine(100, 0.8), cutAtMs: null },
      { participantId: "b", startMs: 0, audio: sine(100, 0.8), cutAtMs: null },
    ], SR);
    const mixed = mixdown(loud);
    expect(mixed.gain).toBeLessThan(1);
    expect(peak(mixed.audio)).toBeLessThanOrEqual(0.98 + 1e-6);
  });
});
