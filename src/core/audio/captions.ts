import { wordTimings } from "./speechTiming.ts";

/**
 * Transcrição com tempos e legendas SRT/VTT a partir dos clipes efetivamente tocados (PoC-5).
 * Falas cortadas entram só até a última palavra realmente ouvida.
 */

export interface TimedClip {
  readonly speakerId: string;
  readonly speakerName: string;
  readonly text: string;
  readonly startMs: number;
  readonly durationMs: number;
  readonly cutAtMs: number | null;
}

export interface TranscriptLine {
  readonly speakerId: string;
  readonly speakerName: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly interrupted: boolean;
}

export interface Cue {
  readonly startMs: number;
  readonly endMs: number;
  readonly speakerName: string;
  readonly lines: readonly string[];
}

export const CAPTION_LIMITS = { maxLineChars: 42, maxLines: 2, maxCueMs: 6000, minCueMs: 1000 } as const;

interface HeardWord {
  readonly word: string;
  readonly startMs: number;
  readonly endMs: number;
}

function heardWords(clip: TimedClip): HeardWord[] {
  const limit = clip.cutAtMs === null ? Infinity : clip.cutAtMs - clip.startMs;
  return wordTimings(clip.text, clip.durationMs)
    .filter((w) => w.endMs <= limit + 1e-6)
    .map((w) => ({ word: w.word, startMs: clip.startMs + w.startMs, endMs: clip.startMs + w.endMs }));
}

export function buildTranscript(clips: readonly TimedClip[]): TranscriptLine[] {
  const out: TranscriptLine[] = [];
  for (const clip of [...clips].sort((a, b) => a.startMs - b.startMs)) {
    const words = heardWords(clip);
    if (words.length === 0) continue;
    out.push({
      speakerId: clip.speakerId,
      speakerName: clip.speakerName,
      startMs: words[0]!.startMs,
      endMs: words.at(-1)!.endMs,
      text: words.map((w) => w.word).join(" "),
      interrupted: clip.cutAtMs !== null && words.length < clip.text.split(/\s+/).filter(Boolean).length,
    });
  }
  return out;
}

/** Quebra em até `maxLines` linhas equilibradas; devolve null se não couber. */
export function wrapLines(text: string, maxChars = CAPTION_LIMITS.maxLineChars, maxLines = CAPTION_LIMITS.maxLines): string[] | null {
  if (text.length <= maxChars) return [text];
  if (maxLines < 2) return null;
  const words = text.split(" ");
  let best: string[] | null = null;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    if (a.length > maxChars || b.length > maxChars) continue;
    const score = Math.abs(a.length - b.length);
    if (score < bestScore) {
      bestScore = score;
      best = [a, b];
    }
  }
  return best;
}

export function buildCues(clips: readonly TimedClip[]): Cue[] {
  const cues: Array<{ startMs: number; endMs: number; speakerName: string; speakerId: string; words: HeardWord[] }> = [];
  for (const clip of [...clips].sort((a, b) => a.startMs - b.startMs)) {
    let current: (typeof cues)[number] | null = null;
    for (const w of heardWords(clip)) {
      const candidate = current ? [...current.words, w] : [w];
      const text = candidate.map((x) => x.word).join(" ");
      const tooLong = !wrapLines(text) || w.endMs - candidate[0]!.startMs > CAPTION_LIMITS.maxCueMs;
      // Prefere fechar a legenda no fim de uma frase ou oração quando ela já tem bom tamanho.
      const softBreak = current && /[.!?…]$/.test(current.words.at(-1)!.word) && text.length > 24;
      if (!current || tooLong || softBreak) {
        current = { startMs: w.startMs, endMs: w.endMs, speakerName: clip.speakerName, speakerId: clip.speakerId, words: [w] };
        cues.push(current);
      } else {
        current.words.push(w);
        current.endMs = w.endMs;
      }
    }
  }
  // Duração mínima de leitura, sem invadir a legenda seguinte.
  return cues.map((c, i) => {
    const next = cues[i + 1];
    const minEnd = c.startMs + CAPTION_LIMITS.minCueMs;
    const endMs = Math.max(c.endMs, next ? Math.min(minEnd, next.startMs) : minEnd);
    const prev = cues[i - 1];
    const changed = !prev || prev.speakerId !== c.speakerId;
    const text = `${changed && prev ? "– " : ""}${c.words.map((w) => w.word).join(" ")}`;
    return { startMs: c.startMs, endMs, speakerName: c.speakerName, lines: wrapLines(text) ?? [text] };
  });
}

function stamp(ms: number, sep: "," | "."): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const f = t % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(f, 3)}`;
}

export function toSrt(cues: readonly Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${stamp(c.startMs, ",")} --> ${stamp(c.endMs, ",")}\n${c.lines.join("\n")}\n`).join("\n");
}

export function toVtt(cues: readonly Cue[]): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = cues.map((c) => `${stamp(c.startMs, ".")} --> ${stamp(c.endMs, ".")}\n<v ${esc(c.speakerName)}>${c.lines.map(esc).join("\n")}\n`);
  return `WEBVTT\n\n${body.join("\n")}`;
}

/**
 * Legendas ASS para queimar no vídeo (render): resolução nativa 1920×1080, texto branco sobre
 * uma faixa translúcida, centralizado embaixo. Chaves e barras invertidas do texto são neutralizadas.
 */
export function toAss(cues: readonly Cue[], options: { font: string; size: number; marginV: number }): string {
  const stamp2 = (ms: number) => {
    const cs = Math.max(0, Math.round(ms / 10));
    const h = Math.floor(cs / 360_000);
    const m = Math.floor((cs % 360_000) / 6000);
    const s = Math.floor((cs % 6000) / 100);
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
  };
  const clean = (t: string) => t.replace(/[{}\\]/g, "").replace(/\r?\n/g, " ");
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${options.font},${options.size},&H00F2EEE8,&H00F2EEE8,&H9A000000,&H9A000000,0,0,0,0,100,100,0,0,4,14,0,2,160,160,${options.marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const events = cues.map((c) => `Dialogue: 0,${stamp2(c.startMs)},${stamp2(c.endMs)},Default,${clean(c.speakerName).replace(/,/g, " ")},0,0,0,,${c.lines.map(clean).join("\\N")}`);
  return `${[...header, ...events].join("\n")}\n`;
}
