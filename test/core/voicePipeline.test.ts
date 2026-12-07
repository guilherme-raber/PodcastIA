import { describe, expect, it } from "vitest";
import { buildCues, buildTranscript, CAPTION_LIMITS, toSrt, toVtt, wrapLines, type TimedClip } from "../../src/core/audio/captions.ts";
import { computeEnvelope } from "../../src/core/audio/envelope.ts";
import type { PcmAudio } from "../../src/core/audio/pcm.ts";
import { resample } from "../../src/core/audio/resample.ts";
import { heardText, wordTimings } from "../../src/core/audio/speechTiming.ts";
import { createAudioVoice, type PlayedClip, type SynthesizedClip } from "../../src/core/participants/audioVoice.ts";
import { ManualClock } from "../helpers/manualClock.ts";

function tone(hz: number, ms: number, rate: number): PcmAudio {
  const samples = new Float32Array(Math.round((ms / 1000) * rate));
  for (let i = 0; i < samples.length; i++) samples[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / rate);
  return { sampleRate: rate, samples };
}
const crossings = (a: PcmAudio) => {
  let n = 0;
  for (let i = 1; i < a.samples.length; i++) if (a.samples[i - 1]! < 0 !== a.samples[i]! < 0) n++;
  return n;
};

describe("reamostragem", () => {
  it.each([22_050, 24_000])("leva %i Hz a 48 kHz preservando frequência, nível e duração", (rate) => {
    const src = tone(440, 500, rate);
    const out = resample(src, 48_000);
    expect(out.sampleRate).toBe(48_000);
    expect(out.samples.length).toBe(Math.round(src.samples.length * (48_000 / rate)));
    expect(crossings(out)).toBeGreaterThanOrEqual(crossings(src) - 2);
    expect(crossings(out)).toBeLessThanOrEqual(crossings(src) + 2);
    const mid = (a: PcmAudio) => computeEnvelope(a, { frameRate: 10 }).levels[2]!;
    expect(mid(out)).toBeCloseTo(mid(src), 2);
  });

  it("na redução de taxa, atenua um tom acima da nova Nyquist (sem aliasing)", () => {
    const high = resample(tone(20_000, 300, 48_000), 22_050);
    const level = computeEnvelope(high, { frameRate: 10 }).levels[1]!;
    expect(level).toBeLessThan(0.35); // seno de 0,5 sem filtro daria ~0,85
  });
});

describe("tempo das palavras", () => {
  it("cobre o clipe inteiro, em ordem, com respiro depois de pontuação", () => {
    const t = wordTimings("Olá, tudo bem? Vamos começar.", 2000);
    expect(t.map((w) => w.word)).toEqual(["Olá,", "tudo", "bem?", "Vamos", "começar."]);
    expect(t[0]!.startMs).toBe(0);
    expect(t.at(-1)!.endMs).toBeCloseTo(2000, 6);
    for (let i = 1; i < t.length; i++) expect(t[i]!.startMs).toBeGreaterThanOrEqual(t[i - 1]!.endMs);
    expect(t[1]!.startMs).toBeGreaterThan(t[0]!.endMs); // pausa depois da vírgula
    expect(heardText(t, t[2]!.endMs)).toBe("Olá, tudo bem?");
    expect(heardText(t, t[2]!.endMs - 1)).toBe("Olá, tudo");
  });
});

describe("voz com áudio (relógio manual)", () => {
  function setup(durationMs = 1000) {
    const clock = new ManualClock();
    let media = 0;
    const clips: PlayedClip[] = [];
    const errors: string[] = [];
    let calls = 0;
    const voice = createAudioVoice({
      clock,
      synthesize: async (text) => {
        calls++;
        if (text.includes("FALHA")) throw new Error("motor caiu");
        return { file: `${text}.wav`, durationMs, sampleRate: 22_050 } satisfies SynthesizedClip;
      },
      mediaNow: () => media,
      onClip: (c) => clips.push(c),
      onError: (e) => errors.push((e as Error).message),
    });
    const advance = async (ms: number) => {
      media += ms;
      await clock.advance(ms);
    };
    return { clock, voice, clips, errors, advance, calls: () => calls, setMedia: (m: number) => (media = m) };
  }

  it("revela o texto no tempo do áudio e registra o clipe inteiro ao terminar", async () => {
    const s = setup(1000);
    s.setMedia(5000);
    const progress: string[] = [];
    let ended = false;
    s.voice.speak("um dois três quatro", { onProgress: (t) => progress.push(t), onEnd: () => (ended = true) });
    await s.clock.flush();
    await s.advance(500);
    expect(progress.at(-1)).toBe("um dois");
    expect(ended).toBe(false);
    await s.advance(600);
    expect(ended).toBe(true);
    expect(progress.at(-1)).toBe("um dois três quatro");
    expect(s.clips).toEqual([{ file: "um dois três quatro.wav", text: "um dois três quatro", startMs: 5000, durationMs: 1000, sampleRate: 22_050, cutAtMs: null }]);
  });

  it("pausa congela e retoma do mesmo ponto; o corte registra o instante", async () => {
    const s = setup(1000);
    const progress: string[] = [];
    const h = s.voice.speak("um dois três quatro", { onProgress: (t) => progress.push(t), onEnd: () => {} });
    await s.clock.flush();
    await s.advance(300);
    h.pause();
    const before = progress.at(-1);
    await s.clock.advance(5000); // pausado: o tempo do episódio não anda
    expect(progress.at(-1)).toBe(before);
    h.resume();
    await s.advance(250);
    expect(progress.at(-1)).toBe("um dois");
    h.cancel();
    expect(s.clips).toHaveLength(1);
    expect(s.clips[0]).toMatchObject({ startMs: 0, cutAtMs: 550 });
    await s.advance(2000);
    expect(s.clips).toHaveLength(1); // nada depois do corte
  });

  it("pré-busca: a frase sintetizada antes não é sintetizada de novo", async () => {
    const s = setup(200);
    s.voice.prefetch("frase seguinte");
    s.voice.speak("frase seguinte", { onProgress: () => {}, onEnd: () => {} });
    await s.clock.flush();
    expect(s.calls()).toBe(1);
  });

  it("cancelar antes de o áudio começar não registra clipe", async () => {
    const s = setup(200);
    const h = s.voice.speak("nunca tocada", { onProgress: () => {}, onEnd: () => {} });
    h.cancel();
    await s.clock.flush();
    await s.advance(500);
    expect(s.clips).toEqual([]);
  });

  it("falha da síntese: texto apresentado sem áudio, erro informado, conversa segue", async () => {
    const s = setup();
    let ended = false;
    s.voice.speak("FALHA aqui", { onProgress: () => {}, onEnd: () => (ended = true) });
    await s.clock.flush();
    await s.advance(5000);
    expect(ended).toBe(true);
    expect(s.errors).toEqual(["motor caiu"]);
    expect(s.clips).toEqual([]);
  });
});

describe("legendas e transcrição", () => {
  const clips: TimedClip[] = [
    { speakerId: "host", speakerName: "Apresentador", text: "Bem-vindos ao programa. Hoje falamos sobre a imortalidade.", startMs: 0, durationMs: 3600, cutAtMs: null },
    {
      speakerId: "ai-1",
      speakerName: "Luna",
      text: "Eu acho que buscar a imortalidade é uma ideia fascinante, mas cheia de riscos que precisamos discutir com muito cuidado.",
      startMs: 4000,
      durationMs: 7000,
      cutAtMs: 7000,
    },
  ];

  it("quebra em no máximo 2 linhas de 42 caracteres, equilibradas", () => {
    expect(wrapLines("curta")).toEqual(["curta"]);
    const lines = wrapLines("Eu acho que buscar a imortalidade é uma ideia fascinante")!;
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(42);
    expect(wrapLines("x".repeat(90))).toBeNull();
  });

  it("legendas dentro dos limites, sem sobreposição, e fala cortada só até o ouvido", () => {
    const cues = buildCues(clips);
    for (const [i, c] of cues.entries()) {
      expect(c.lines.length).toBeLessThanOrEqual(CAPTION_LIMITS.maxLines);
      for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(CAPTION_LIMITS.maxLineChars);
      expect(c.endMs - c.startMs).toBeLessThanOrEqual(CAPTION_LIMITS.maxCueMs);
      if (cues[i + 1]) expect(c.endMs).toBeLessThanOrEqual(cues[i + 1]!.startMs);
    }
    const all = cues.flatMap((c) => c.lines).join(" ");
    expect(all).toContain("Bem-vindos ao programa.");
    expect(all).not.toContain("cuidado"); // depois do corte
    expect(cues.find((c) => c.lines[0]!.startsWith("– "))).toBeTruthy(); // troca de quem fala
    const transcript = buildTranscript(clips);
    expect(transcript[1]).toMatchObject({ speakerId: "ai-1", interrupted: true });
    expect(transcript[1]!.endMs).toBeLessThanOrEqual(7000);
  });

  it("SRT e VTT no formato padrão", () => {
    const cues = buildCues(clips);
    const srt = toSrt(cues);
    expect(srt).toMatch(/^1\n00:00:00,000 --> 00:00:0\d,\d{3}\n/);
    const vtt = toVtt(cues);
    expect(vtt.startsWith("WEBVTT\n\n00:00:00.000 --> ")).toBe(true);
    expect(vtt).toContain("<v Luna>");
  });
});
