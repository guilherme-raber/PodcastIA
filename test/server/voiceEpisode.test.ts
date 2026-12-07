import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { decodeWav } from "../../src/core/audio/pcm.ts";
import type { ServerMessage } from "../../src/core/protocol.ts";
import type { SessionSnapshot } from "../../src/core/session/snapshot.ts";
import type { StudioState } from "../../src/core/studio/state.ts";
import { startApp, type RunningApp } from "../../src/server/app.ts";
import { MemorySecretStore } from "../../src/server/secrets/secretStore.ts";

const FAKE_TTS = join(import.meta.dirname, "../fixtures/fake-tts.mjs");
let app: RunningApp | null = null;
let socket: WebSocket | null = null;
const temps: string[] = [];

afterEach(async () => {
  socket?.terminate();
  await app?.close();
  app = null;
  for (const d of temps.splice(0)) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=control`);
  socket = ws;
  const messages: ServerMessage[] = [];
  ws.on("message", (d) => messages.push(JSON.parse(String(d)) as ServerMessage));
  await new Promise<void>((r, j) => ws.once("open", () => r()).once("error", j));
  let seq = 0;
  const last = <K extends ServerMessage["kind"]>(kind: K) => [...messages].reverse().find((m) => m.kind === kind) as Extract<ServerMessage, { kind: K }> | undefined;
  const wait = async (pred: (s: SessionSnapshot) => boolean, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const s = last("snapshot")?.snapshot;
      if (s && pred(s)) return s;
      if (Date.now() > end) throw new Error("condição não atingida");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const command = async (c: Record<string, unknown>) => {
    const requestId = `r${++seq}`;
    ws.send(JSON.stringify({ kind: "command", requestId, command: c }));
    for (;;) {
      const m = messages.find((x) => (x.kind === "ack" || x.kind === "error") && x.requestId === requestId);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await wait(() => true);
  while (!last("studio")) await new Promise((r) => setTimeout(r, 20));
  return { command, wait, studio: () => (last("studio") as { studio: StudioState }).studio };
}

describe("episódio com voz local (worker de voz falso, IAs simuladas)", () => {
  it("fala com áudio, interrupção cortando o clipe, apresentador com voz e pacote completo", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "podcastia-voz-"));
    temps.push(dataDir);
    app = await startApp({
      host: "127.0.0.1",
      port: 0,
      mode: "api",
      seed: 7,
      dataDir,
      secrets: new MemorySecretStore(),
      env: { PATH: process.env.PATH ?? "", SYSTEMROOT: process.env.SYSTEMROOT ?? "" },
      ttsPaths: { python: process.execPath, pythonArgs: [], worker: FAKE_TTS, voicesDir: dataDir, workDir: join(dataDir, "work", "tts") },
      simulatedTiming: { mind: { thinkingMs: [10, 20], segmentMs: [5, 10], middleCount: [1, 2], askHostProbability: 0, askOtherProbability: 0.5 } },
    });
    const c = await connect(app.port);
    const { version: _v, safety: _s, ...editable } = c.studio().config;
    expect(await c.command({ type: "config.update", config: { ...editable, presentation: { ...editable.presentation, speech: "tts" } } })).toMatchObject({ kind: "ack" });
    expect(c.studio().blockers).toEqual([]);
    await c.command({ type: "session.configure", topic: "Teste de voz" });
    expect(await c.command({ type: "session.start" })).toMatchObject({ kind: "ack" });

    // Duas falas completas, depois interrupção no meio da terceira.
    const done = (s: SessionSnapshot) => s.recent.filter((u) => u.speakerId !== "host" && u.status === "completed");
    const s2 = await c.wait((s) => done(s).length >= 2);
    await c.wait((s) => s.recent.some((u) => u.speakerId !== "host" && u.status === "speaking" && u.presentedText.length > 0 && !done(s2).some((d) => d.id === u.id)));
    expect(await c.command({ type: "host.interrupt" })).toMatchObject({ kind: "ack" });
    const t0 = Date.now();
    expect(await c.command({ type: "host.finish", text: "Uma pergunta rápida para vocês dois." })).toMatchObject({ kind: "ack" });
    expect(Date.now() - t0).toBeGreaterThan(600); // a palavra fica com o apresentador enquanto o áudio toca
    await c.wait((s) => s.recent.some((u) => u.speakerId !== "host" && (u.status === "speaking" || u.status === "thinking") && u.startedAtMs > 0));
    await c.command({ type: "session.end" });
    await app.episodeLog.flush();

    const [episode] = await readdir(join(dataDir, "episodes"));
    const dir = join(dataDir, "episodes", episode!);
    const events = (await readFile(join(dir, "events.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    const clips = events.filter((e) => e.type === "audio.clip");
    expect(clips.length).toBeGreaterThanOrEqual(3);
    expect(clips.some((e) => e.participantId === "host" && e.cutAtMs === null)).toBe(true);
    expect(clips.some((e) => e.participantId !== "host" && typeof e.cutAtMs === "number")).toBe(true);
    // Clipes não se sobrepõem no tempo do episódio (uma voz por vez).
    const spans = clips.map((e) => [e.startMs as number, (e.cutAtMs as number | null) ?? (e.startMs as number) + (e.durationMs as number)] as const).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBeGreaterThanOrEqual(spans[i - 1]![1] - 1);
    expect(await readdir(join(dir, "clips"))).toHaveLength(clips.length);
    expect(await readdir(join(dataDir, "work", "tts"))).toEqual([]); // temporários apagados

    const tracks = await Promise.all(["ai-1", "host", "ai-2", "mix"].map(async (id) => decodeWav(await readFile(join(dir, "audio", `${id}.wav`)))));
    expect(new Set(tracks.map((t) => t.samples.length)).size).toBe(1);
    expect(tracks.every((t) => t.sampleRate === 48_000)).toBe(true);
    const transcript = JSON.parse(await readFile(join(dir, "transcript.json"), "utf8")) as { lines: Array<{ speakerId: string; text: string; interrupted: boolean }> };
    expect(transcript.lines.find((l) => l.speakerId === "host")?.text).toBe("Uma pergunta rápida para vocês dois.");
    expect(transcript.lines.some((l) => l.interrupted)).toBe(true);
    expect(await readFile(join(dir, "captions.srt"), "utf8")).toMatch(/^1\n00:00:/);
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as { participants: Array<{ voiceId: string }> };
    expect(manifest.participants.map((p) => p.voiceId)).toEqual(["kokoro:pf_dora@1", "piper:faber@1", "piper:jeff@1"]);
  }, 60_000);

  it("modo voz sem a voz local instalada bloqueia o início com orientação", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "podcastia-voz-"));
    temps.push(dataDir);
    app = await startApp({ host: "127.0.0.1", port: 0, mode: "api", dataDir, secrets: new MemorySecretStore(), env: { PATH: process.env.PATH ?? "" } });
    const c = await connect(app.port);
    const { version: _v, safety: _s, ...editable } = c.studio().config;
    await c.command({ type: "config.update", config: { ...editable, presentation: { ...editable.presentation, speech: "tts" } } });
    await c.command({ type: "session.configure", topic: "x" });
    const r = await c.command({ type: "session.start" });
    expect(r).toMatchObject({ kind: "error", code: "not_ready" });
    expect((r as { message: string }).message).toMatch(/Voz local não instalada/);
  });
});
