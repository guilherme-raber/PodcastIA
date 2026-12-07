import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionEvent } from "../../src/core/session/events.ts";
import { reduce } from "../../src/core/session/reducer.ts";
import { initialSessionState, type SessionState } from "../../src/core/session/types.ts";
import { silentLogger } from "../../src/server/log.ts";
import { EpisodeLog } from "../../src/server/studio/episodeLog.ts";
import { TEST_ROSTER } from "../helpers/roster.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "podcastia-log-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Aplica eventos no reducer real e os entrega ao registro, como o orquestrador faz. */
function driver(log: EpisodeLog) {
  let state: SessionState = initialSessionState();
  let now = 0;
  return {
    apply(event: SessionEvent) {
      now += 100;
      const r = reduce(state, event, { roster: TEST_ROSTER, now });
      if (!r.ok) throw new Error(`${event.type}: ${r.message}`);
      state = r.state;
      log.record(event, state, TEST_ROSTER, "Programa", now);
    },
    aiUtteranceId: () => (state.floor.kind === "ai" ? state.floor.utteranceId : ""),
  };
}

async function events(): Promise<Array<Record<string, any>>> {
  const [episode] = await readdir(join(dir, "episodes"));
  const text = await readFile(join(dir, "episodes", episode!, "events.jsonl"), "utf8");
  return text.trim().split("\n").map((l) => JSON.parse(l));
}

describe("registro do episódio", () => {
  it("o encerramento grava a fala que estava em andamento, e cada fala aparece uma vez", async () => {
    const log = new EpisodeLog(dir, silentLogger);
    const d = driver(log);
    d.apply({ type: "session.configure", topic: "Tema" });
    d.apply({ type: "session.start" });
    // Fala 1 concluída normalmente.
    d.apply({ type: "turn.begin", participantId: "ai-1" });
    const first = d.aiUtteranceId();
    d.apply({ type: "utterance.segment", utteranceId: first, text: "Primeira fala." });
    d.apply({ type: "utterance.generationComplete", utteranceId: first });
    d.apply({ type: "utterance.speechStart", utteranceId: first });
    d.apply({ type: "utterance.progress", utteranceId: first, presentedText: "Primeira fala." });
    d.apply({ type: "utterance.complete", utteranceId: first });
    // Com a palavra aberta, o apresentador fala: nada novo foi encerrado.
    d.apply({ type: "host.interrupt" });
    d.apply({ type: "host.finish", text: "Pergunta do apresentador." });
    // Fala 2 em andamento quando o episódio é encerrado.
    d.apply({ type: "turn.begin", participantId: "ai-2" });
    const second = d.aiUtteranceId();
    d.apply({ type: "utterance.segment", utteranceId: second, text: "Fala cortada pelo fim." });
    d.apply({ type: "utterance.speechStart", utteranceId: second });
    d.apply({ type: "utterance.progress", utteranceId: second, presentedText: "Fala cortada" });
    d.apply({ type: "session.end" });
    await log.flush();

    const all = await events();
    const ids = all.flatMap((e) => [e.utterance, ...(e.closed ?? [])]).filter(Boolean).map((u) => u.id);
    expect(ids.filter((id) => id === first)).toHaveLength(1);
    const end = all.find((e) => e.type === "session.end")!;
    expect(end.closed).toHaveLength(1);
    expect(end.closed[0]).toMatchObject({ id: second, speakerId: "ai-2", text: "Fala cortada", status: "interrupted" });
    expect(all.find((e) => e.type === "host.interrupt")!.closed).toEqual([]);
  });
});
