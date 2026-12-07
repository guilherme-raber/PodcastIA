import { describe, expect, it } from "vitest";
import { delay } from "../../src/core/clock.ts";
import { Orchestrator } from "../../src/core/orchestrator/orchestrator.ts";
import { ParticipantError, type AiAgent, type Mind, type MindEvent } from "../../src/core/participants/contracts.ts";
import { createSimulatedVoice } from "../../src/core/participants/simulated/simulatedVoice.ts";
import { seededRandom } from "../../src/core/random.ts";
import { invariantViolations } from "../../src/core/session/invariants.ts";
import { buildRoster, DEFAULT_STUDIO_CONFIG } from "../../src/core/studio/config.ts";
import { ManualClock } from "../helpers/manualClock.ts";

/** Mind roteirizada: cada chamada consome o próximo roteiro. */
function scriptedMind(scripts: Array<(signal: AbortSignal) => AsyncGenerator<MindEvent>>): Mind & { calls: number } {
  const mind = {
    calls: 0,
    generate({ signal }: { signal: AbortSignal }) {
      const script = scripts[Math.min(mind.calls, scripts.length - 1)]!;
      mind.calls++;
      return script(signal);
    },
  };
  return mind as Mind & { calls: number };
}

function setup(mindFor: (clock: ManualClock) => Record<string, Mind>) {
  const clock = new ManualClock();
  const config = {
    ...DEFAULT_STUDIO_CONFIG,
    participants: [
      { ...DEFAULT_STUDIO_CONFIG.participants[0], provider: "claude-code" as const, model: "apelido-a", displayName: "Alfa" },
      { ...DEFAULT_STUDIO_CONFIG.participants[1], provider: "chatgpt-plan" as const, model: "modelo-b", displayName: "Beta" },
    ] as const,
  };
  const roster = buildRoster(config);
  const minds = mindFor(clock);
  const agents: Record<string, AiAgent> = {};
  for (const id of ["ai-1", "ai-2"]) agents[id] = { mind: minds[id]!, voice: createSimulatedVoice({ clock }) };
  const orchestrator = new Orchestrator({ roster, agents, clock, random: seededRandom(3), turnGapMs: [100, 100] });
  const violations: string[] = [];
  orchestrator.subscribe(() => violations.push(...invariantViolations(orchestrator.state)));
  orchestrator.execute({ type: "session.configure", topic: "Teste" });
  return { clock, orchestrator, violations };
}

async function* speak(clock: ManualClock, signal: AbortSignal, model: string | null, ...segments: string[]): AsyncGenerator<MindEvent> {
  await delay(clock, 100, signal);
  yield { type: "meta", effectiveModelId: model };
  for (const text of segments) {
    await delay(clock, 50, signal);
    yield { type: "segment", text };
  }
}

describe("pausa automática por falha de participante (ADR 0012)", () => {
  it("cota atingida: fala falha, episódio pausa com aviso, sem troca de participante, retomada manual", async () => {
    const resetsAt = Date.UTC(2030, 0, 1);
    let quotaMind!: Mind & { calls: number };
    let otherMind!: Mind & { calls: number };
    const env = setup((clock) => {
      quotaMind = scriptedMind([
        async function* (signal) {
          yield* speak(clock, signal, "efetivo-a", "Primeira frase.");
          await delay(clock, 50, signal);
          throw new ParticipantError("quota", "Limite de uso da assinatura atingido.", resetsAt);
        },
      ]);
      otherMind = scriptedMind([(signal) => speak(clock, signal, "efetivo-b", "Resposta de Beta.")]);
      return { "ai-1": quotaMind, "ai-2": otherMind };
    });
    env.orchestrator.execute({ type: "session.start" });
    await env.clock.advanceUntil(() => env.orchestrator.state.phase === "paused" || env.orchestrator.state.utterances.length > 2, 60_000);

    const s = env.orchestrator.state;
    const failed = s.utterances.find((u) => u.status === "failed")!;
    expect(failed).toBeDefined();
    {
      expect(s.phase).toBe("paused");
      expect(s.notice).toMatchObject({ kind: "quota", participantId: failed.speakerId, resetsAt });
      expect(failed.failureReason).toMatch(/Limite/);
      const countAtPause = s.utterances.length;
      const callsAtPause = quotaMind.calls + otherMind.calls;
      // Nada acontece enquanto pausado: nenhuma nova fala, nenhuma nova chamada.
      await env.clock.advance(10 * 60_000);
      expect(env.orchestrator.state.utterances.length).toBe(countAtPause);
      expect(quotaMind.calls + otherMind.calls).toBe(callsAtPause);
      // Retomada manual limpa o aviso.
      expect(env.orchestrator.execute({ type: "session.resume" })).toEqual({ ok: true });
      expect(env.orchestrator.state.notice).toBeNull();
    }
    expect(env.violations).toEqual([]);
  });

  it("registra modelo solicitado e efetivo; efetivo nulo nunca é substituído pelo solicitado", async () => {
    const env = setup((clock) => ({
      "ai-1": scriptedMind([(signal) => speak(clock, signal, "efetivo-a-2026", "Fala de Alfa.")]),
      "ai-2": scriptedMind([(signal) => speak(clock, signal, null, "Fala de Beta.")]),
    }));
    env.orchestrator.execute({ type: "session.start" });
    await env.clock.advanceUntil(() => env.orchestrator.state.utterances.filter((u) => u.status === "completed").length >= 2, 60_000);
    const done = env.orchestrator.state.utterances.filter((u) => u.status === "completed");
    const a = done.find((u) => u.speakerId === "ai-1")!;
    const b = done.find((u) => u.speakerId === "ai-2")!;
    expect(a).toMatchObject({ requestedModelId: "apelido-a", effectiveModelId: "efetivo-a-2026" });
    expect(b).toMatchObject({ requestedModelId: "modelo-b", effectiveModelId: null });
    expect(env.violations).toEqual([]);
  });

  it("resposta vazia pausa com erro de protocolo; erro desconhecido vira 'indisponível'", async () => {
    const env = setup((clock) => ({
      "ai-1": scriptedMind([(signal) => speak(clock, signal, null)]),
      "ai-2": scriptedMind([
        async function* (signal) {
          await delay(clock, 100, signal);
          throw new Error("conexão caiu");
        },
      ]),
    }));
    env.orchestrator.execute({ type: "session.start" });
    await env.clock.advanceUntil(() => env.orchestrator.state.phase === "paused", 60_000);
    expect(["protocol", "unavailable"]).toContain(env.orchestrator.state.notice?.kind);
    // A mensagem técnica do erro inesperado nunca chega às telas nem ao registro.
    if (env.orchestrator.state.notice?.participantId === "ai-2") {
      expect(env.orchestrator.state.notice.message).not.toMatch(/conexão caiu/);
      expect(env.orchestrator.state.utterances.map((u) => u.failureReason ?? "").join(" ")).not.toMatch(/conexão caiu/);
    }
  });

  it("participantes só mudam antes de iniciar; fala digitada do apresentador entra no contexto", async () => {
    const env = setup((clock) => ({
      "ai-1": scriptedMind([(signal) => speak(clock, signal, null, "Fala.")]),
      "ai-2": scriptedMind([(signal) => speak(clock, signal, null, "Fala.")]),
    }));
    const roster = env.orchestrator.roster;
    env.orchestrator.execute({ type: "session.start" });
    expect(env.orchestrator.reconfigure(roster, {} as never)).toMatchObject({ ok: false });
    expect(env.orchestrator.execute({ type: "host.interrupt" })).toEqual({ ok: true });
    expect(env.orchestrator.execute({ type: "host.finish", text: "  Minha   pergunta para vocês.  " })).toEqual({ ok: true });
    const host = env.orchestrator.state.utterances.find((u) => u.speakerId === "host")!;
    expect(host).toMatchObject({ status: "completed", presentedText: "Minha pergunta para vocês." });
  });
});
