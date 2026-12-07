import { describe, expect, it } from "vitest";
import type { MindEvent } from "../../src/core/participants/contracts.ts";
import { TEST_ROSTER as DEFAULT_ROSTER } from "../helpers/roster.ts";
import { createSimulatedMind } from "../../src/core/participants/simulated/simulatedMind.ts";
import { createSimulatedVoice, wordDurationMs } from "../../src/core/participants/simulated/simulatedVoice.ts";
import { seededRandom } from "../../src/core/random.ts";
import { ManualClock } from "../helpers/manualClock.ts";

describe("Voice simulada", () => {
  it("apresenta palavra por palavra, pausa preservando posição e retoma", async () => {
    const clock = new ManualClock();
    const voice = createSimulatedVoice({ clock });
    const progress: string[] = [];
    let ended = false;
    const handle = voice.speak("Olá mundo, tudo bem?", {
      onProgress: (t) => progress.push(t),
      onEnd: () => (ended = true),
    });
    await clock.advance(wordDurationMs("Olá"));
    expect(progress).toEqual(["Olá"]);
    handle.pause();
    await clock.advance(10_000);
    expect(progress).toEqual(["Olá"]);
    handle.resume();
    await clock.advance(10_000);
    expect(progress).toEqual(["Olá", "Olá mundo,", "Olá mundo, tudo", "Olá mundo, tudo bem?"]);
    expect(ended).toBe(true);
  });

  it("cancel interrompe sem chamar mais callbacks", async () => {
    const clock = new ManualClock();
    const voice = createSimulatedVoice({ clock });
    const progress: string[] = [];
    let ended = false;
    const handle = voice.speak("um dois três quatro", { onProgress: (t) => progress.push(t), onEnd: () => (ended = true) });
    await clock.advance(wordDurationMs("um") + 1);
    handle.cancel();
    await clock.advance(10_000);
    expect(progress).toEqual(["um"]);
    expect(ended).toBe(false);
    expect(clock.pendingTimers).toBe(0);
  });
});

describe("Mind simulada", () => {
  const self = DEFAULT_ROSTER.find((p) => p.id === "ai-1")!;

  it("gera trechos em pt-BR com latência e respeita a preferência de destinatário", async () => {
    const clock = new ManualClock();
    const mind = createSimulatedMind({ clock, random: seededRandom(7) });
    const events: MindEvent[] = [];
    const run = (async () => {
      for await (const e of mind.generate({
        self,
        roster: DEFAULT_ROSTER,
        topic: "Buracos negros",
        showName: "Teste",
        conversation: [],
        hints: { preferAddressee: "host" },
        signal: new AbortController().signal,
      })) {
        events.push(e);
      }
    })();
    await clock.advance(500);
    expect(events).toEqual([]); // ainda "pensando"
    await clock.advance(30_000);
    await run;
    expect(events[0]).toEqual({ type: "addressee", addressee: "host" });
    const segments = events.filter((e) => e.type === "segment").map((e) => e.text);
    expect(segments.length).toBeGreaterThanOrEqual(3);
    expect(segments.at(-1)).toMatch(/Apresentador/);
    expect(segments.join(" ")).not.toMatch(/\{\w+\}/);
  });

  it("para de gerar quando o sinal é abortado", async () => {
    const clock = new ManualClock();
    const mind = createSimulatedMind({ clock, random: seededRandom(7) });
    const abort = new AbortController();
    const events: MindEvent[] = [];
    const run = (async () => {
      for await (const e of mind.generate({
        self,
        roster: DEFAULT_ROSTER,
        topic: "IA",
        showName: "Teste",
        conversation: [],
        hints: {},
        signal: abort.signal,
      })) {
        events.push(e);
      }
    })();
    const settled = run.then(
      () => "resolved",
      (e: Error) => e.name,
    );
    await clock.advance(100);
    abort.abort();
    expect(await settled).toBe("AbortError");
    expect(events).toEqual([]);
    expect(clock.pendingTimers).toBe(0);
  });
});
