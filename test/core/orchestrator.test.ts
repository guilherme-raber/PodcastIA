import { describe, expect, it } from "vitest";
import { conversationView } from "../../src/core/session/conversation.ts";
import { activeElapsedMs, findUtterance } from "../../src/core/session/types.ts";
import { createTestOrchestrator, mustOk } from "../helpers/fixtures.ts";

async function startEpisode(seed?: number, askHostProbability?: number) {
  const env = createTestOrchestrator({
    ...(seed !== undefined ? { seed } : {}),
    ...(askHostProbability !== undefined ? { askHostProbability } : {}),
  });
  mustOk(env.orchestrator.execute({ type: "session.configure", topic: "Buracos negros" }));
  mustOk(env.orchestrator.execute({ type: "session.start" }));
  return env;
}

const aiSpeaking = (env: Awaited<ReturnType<typeof startEpisode>>) => {
  const s = env.orchestrator.state;
  if (s.floor.kind !== "ai") return false;
  const u = findUtterance(s, s.floor.utteranceId);
  return u?.status === "speaking" && u.presentedText.length > 0;
};

describe("orquestrador com participantes simulados", () => {
  it("alterna automaticamente entre as IAs sem sobreposição", async () => {
    const env = await startEpisode();
    await env.clock.advance(5 * 60_000);
    const s = env.orchestrator.state;
    const completed = s.utterances.filter((u) => u.status === "completed");
    expect(completed.length).toBeGreaterThan(10);
    const speakers = new Set(completed.map((u) => u.speakerId));
    expect(speakers).toEqual(new Set(["claude", "gpt"]));
    // Sem monólogos encadeados: duas falas seguidas nunca são do mesmo participante.
    for (let i = 1; i < s.utterances.length; i++) {
      expect(s.utterances[i]?.speakerId).not.toBe(s.utterances[i - 1]?.speakerId);
    }
    expect(env.violations).toEqual([]);
  });

  it("transmite a fala em trechos: o apresentado cresce de forma monotônica", async () => {
    const env = await startEpisode();
    await env.clock.advanceUntil(() => aiSpeaking(env));
    const id = env.orchestrator.state.floor.kind === "ai" ? env.orchestrator.state.floor.utteranceId : "";
    const progress: string[] = [];
    env.orchestrator.subscribe((snap) => {
      if (snap.current?.id === id) progress.push(snap.current.presentedText);
    });
    await env.clock.advanceUntil(() => findUtterance(env.orchestrator.state, id)?.status === "completed");
    const distinct = [...new Set(progress)];
    expect(distinct.length).toBeGreaterThan(5);
    for (let i = 1; i < distinct.length; i++) expect(distinct[i]!.startsWith(distinct[i - 1]!)).toBe(true);
    const done = findUtterance(env.orchestrator.state, id)!;
    expect(done.presentedText).toBe(done.generatedSegments.join(" "));
  });

  it("pausa congela fala, turnos e cronômetro; retomada continua do mesmo ponto", async () => {
    const env = await startEpisode();
    await env.clock.advanceUntil(() => aiSpeaking(env));
    mustOk(env.orchestrator.execute({ type: "session.pause" }));
    const frozen = env.orchestrator.state;
    const id = frozen.floor.kind === "ai" ? frozen.floor.utteranceId : "";
    const presentedAtPause = findUtterance(frozen, id)!.presentedText;
    const elapsedAtPause = activeElapsedMs(frozen, env.clock.now());

    await env.clock.advance(3 * 60_000);
    const later = env.orchestrator.state;
    expect(findUtterance(later, id)!.presentedText).toBe(presentedAtPause);
    expect(later.utterances.length).toBe(frozen.utterances.length);
    expect(activeElapsedMs(later, env.clock.now())).toBe(elapsedAtPause);
    expect(later.floor).toEqual(frozen.floor);

    mustOk(env.orchestrator.execute({ type: "session.resume" }));
    await env.clock.advanceUntil(() => findUtterance(env.orchestrator.state, id)?.status === "completed");
    const done = findUtterance(env.orchestrator.state, id)!;
    expect(done.presentedText.startsWith(presentedAtPause)).toBe(true);
    expect(done.presentedText).toBe(done.generatedSegments.join(" "));
    expect(env.violations).toEqual([]);
  });

  it("host.interrupt corta a fala imediatamente e ela nunca é retomada", async () => {
    const env = await startEpisode();
    await env.clock.advanceUntil(() => aiSpeaking(env));
    const s = env.orchestrator.state;
    const id = s.floor.kind === "ai" ? s.floor.utteranceId : "";
    const speaker = s.floor.kind === "ai" ? s.floor.participantId : "";

    mustOk(env.orchestrator.execute({ type: "host.interrupt" }));
    const cut = findUtterance(env.orchestrator.state, id)!;
    expect(cut.status).toBe("interrupted");
    expect(env.orchestrator.state.floor.kind).toBe("host");
    const presentedAtCut = cut.presentedText;
    // A Voice foi cancelada e a Mind abortada: nada continua rodando em segundo plano.
    await env.clock.flush();
    expect(env.clock.pendingTimers).toBe(0);

    // Enquanto o apresentador fala, nenhuma IA fala.
    await env.clock.advance(20_000);
    expect(env.orchestrator.state.floor.kind).toBe("host");
    expect(findUtterance(env.orchestrator.state, id)!.presentedText).toBe(presentedAtCut);

    mustOk(env.orchestrator.execute({ type: "host.finish" }));
    await env.clock.advance(60_000);
    const final = env.orchestrator.state;
    expect(findUtterance(final, id)).toMatchObject({ status: "interrupted", presentedText: presentedAtCut });
    // Quem responde ao apresentador é a IA interrompida, numa fala NOVA.
    const hostIndex = final.utterances.findIndex((u) => u.speakerId === "host");
    const reply = final.utterances[hostIndex + 1]!;
    expect(reply.speakerId).toBe(speaker);
    expect(reply.id).not.toBe(id);
    // O contexto da resposta só contém o que foi apresentado.
    const ctx = conversationView(final);
    expect(ctx.find((t) => t.utteranceId === id)).toMatchObject({ text: presentedAtCut, interrupted: true });
    expect(env.violations).toEqual([]);
  });

  it("pergunta ao apresentador espera indefinidamente pela resposta", async () => {
    const env = await startEpisode();
    mustOk(env.orchestrator.execute({ type: "simulation.queueHostQuestion" }));
    await env.clock.advanceUntil(() => env.orchestrator.state.floor.kind === "awaitingHost");
    const s = env.orchestrator.state;
    const askedBy = s.floor.kind === "awaitingHost" ? s.floor.askedBy : "";
    expect(env.orchestrator.snapshot().activity.host).toBe("awaited");
    const count = s.utterances.length;

    await env.clock.advance(10 * 60_000);
    expect(env.orchestrator.state.utterances.length).toBe(count);
    expect(env.orchestrator.state.floor.kind).toBe("awaitingHost");

    mustOk(env.orchestrator.execute({ type: "host.interrupt" }));
    await env.clock.advance(1_000);
    mustOk(env.orchestrator.execute({ type: "host.finish" }));
    await env.clock.advanceUntil(() => env.orchestrator.state.utterances.length > count + 1);
    expect(env.orchestrator.state.utterances.at(-1)?.speakerId).toBe(askedBy);
    expect(env.violations).toEqual([]);
  });

  it("encerrar interrompe tudo e nenhum evento tardio altera o estado", async () => {
    const env = await startEpisode();
    await env.clock.advanceUntil(() => aiSpeaking(env));
    mustOk(env.orchestrator.execute({ type: "session.end" }));
    const ended = env.orchestrator.state;
    await env.clock.advance(5 * 60_000);
    expect(env.orchestrator.state).toBe(ended);
    expect(env.clock.pendingTimers).toBe(0);
    mustOk(env.orchestrator.execute({ type: "session.reset" }));
    mustOk(env.orchestrator.execute({ type: "session.start" }));
    expect(env.orchestrator.state.episode).toBe(2);
  });

  it("cronômetro: 10 min simulados com pausas mantêm erro ≤ 1 s", async () => {
    const env = await startEpisode();
    await env.clock.advance(4 * 60_000);
    mustOk(env.orchestrator.execute({ type: "session.pause" }));
    await env.clock.advance(2 * 60_000);
    mustOk(env.orchestrator.execute({ type: "session.resume" }));
    await env.clock.advance(6 * 60_000);
    const elapsed = env.orchestrator.snapshot().elapsedMs;
    expect(Math.abs(elapsed - 10 * 60_000)).toBeLessThanOrEqual(1_000);
  });

  it("interrupções e pausas aleatórias nunca violam invariantes", async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const env = await startEpisode(seed, 0.15);
      let r = seed;
      for (let step = 0; step < 120; step++) {
        r = (r * 1103515245 + 12345) % 2 ** 31;
        const action = r % 10;
        const phase = env.orchestrator.state.phase;
        const floor = env.orchestrator.state.floor.kind;
        if (action === 0 && phase === "running") env.orchestrator.execute({ type: "session.pause" });
        else if (action === 1 && phase === "paused") env.orchestrator.execute({ type: "session.resume" });
        else if (action === 2 && phase === "running" && floor !== "host") env.orchestrator.execute({ type: "host.interrupt" });
        else if (action === 3 && floor === "host") env.orchestrator.execute({ type: "host.finish" });
        else if (action === 4) env.orchestrator.execute({ type: "simulation.queueHostQuestion" });
        await env.clock.advance(200 + (r % 3000));
      }
      expect(env.violations, `seed ${seed}`).toEqual([]);
    }
  });
});
