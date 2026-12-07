import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildCues, buildTranscript, toSrt, toVtt, type TimedClip } from "../../core/audio/captions.ts";
import { decodeWav, encodeWav, peak } from "../../core/audio/pcm.ts";
import { resample } from "../../core/audio/resample.ts";
import { buildTracks, mixdown, type PlacedClip } from "../../core/audio/tracks.ts";

/**
 * Monta o pacote de áudio e texto de um episódio gravado (PoC-4/5), só a partir do que está na
 * pasta do episódio (manifest.json, events.jsonl, clips/). Pode ser refeito a qualquer momento:
 * os clipes originais nunca são alterados.
 *
 * Saída: audio/<participante>.wav (48 kHz, mesma duração, alinhadas ao início do episódio),
 * audio/mix.wav, transcript.json, captions.srt e captions.vtt.
 */

export const TRACK_RATE = 48_000;

interface ClipEvent {
  readonly type: "audio.clip";
  readonly participantId: string;
  readonly file: string;
  readonly text: string;
  readonly startMs: number;
  readonly durationMs: number;
  readonly cutAtMs: number | null;
}

export interface PackageSummary {
  readonly durationMs: number;
  readonly clips: number;
  readonly tracks: readonly string[];
  readonly mixGain: number;
  readonly cues: number;
}

export async function buildEpisodePackage(dir: string): Promise<PackageSummary> {
  const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as {
    participants: Array<{ id: string; displayName: string }>;
  };
  const lines = (await readFile(join(dir, "events.jsonl"), "utf8")).split("\n").filter(Boolean);
  const events = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  const clips = events.filter((e): e is ClipEvent & Record<string, unknown> => e.type === "audio.clip");
  const end = events.find((e) => e.type === "session.end");
  const ids = manifest.participants.map((p) => p.id);
  const names = new Map(manifest.participants.map((p) => [p.id, p.displayName]));

  const placed: PlacedClip[] = [];
  for (const c of clips) {
    const audio = resample(decodeWav(await readFile(join(dir, c.file))), TRACK_RATE);
    placed.push({ participantId: c.participantId, startMs: c.startMs, audio, cutAtMs: c.cutAtMs });
  }
  const minDuration = typeof end?.atMs === "number" ? end.atMs : 0;
  const tracks = buildTracks(ids, placed, TRACK_RATE, minDuration);
  await mkdir(join(dir, "audio"), { recursive: true });
  for (const [id, audio] of tracks.tracks) await writeFile(join(dir, "audio", `${id}.wav`), encodeWav(audio));
  const { audio: mix, gain } = mixdown(tracks);
  await writeFile(join(dir, "audio", "mix.wav"), encodeWav(mix));

  const timed: TimedClip[] = clips.map((c) => ({
    speakerId: c.participantId,
    speakerName: names.get(c.participantId) ?? c.participantId,
    text: c.text,
    startMs: c.startMs,
    durationMs: c.durationMs,
    cutAtMs: c.cutAtMs,
  }));
  const transcript = buildTranscript(timed);
  const cues = buildCues(timed);
  await writeFile(
    join(dir, "transcript.json"),
    `${JSON.stringify({ formatVersion: 1, durationMs: Math.round(tracks.durationMs), lines: transcript.map((l) => ({ ...l, startMs: Math.round(l.startMs), endMs: Math.round(l.endMs) })) }, null, 2)}\n`,
  );
  await writeFile(join(dir, "captions.srt"), toSrt(cues));
  await writeFile(join(dir, "captions.vtt"), toVtt(cues));
  return { durationMs: tracks.durationMs, clips: clips.length, tracks: ids, mixGain: gain, cues: cues.length };
}

/** Pico do mix (para o relatório). */
export async function mixPeak(dir: string): Promise<number> {
  return peak(decodeWav(await readFile(join(dir, "audio", "mix.wav"))));
}
