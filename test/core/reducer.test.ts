import { describe, expect, it } from "vitest";
import { DEFAULT_ROSTER } from "../../src/core/participants/roster.ts";
import { conversationView } from "../../src/core/session/conversation.ts";
import type { SessionEvent } from "../../src/core/session/events.ts";
import { invariantViolations } from "../../src/core/session/invariants.ts";
import { HOST_SPEECH_PLACEHOLDER, reduce } from "../../src/core/session/reducer.ts";
import { activeElapsedMs, findUtterance, initialSessionState, type SessionState } from "../../src/core/session/types.ts";

const roster = DEFAULT_ROSTER;

/** Aplica eventos em sequência; falha o teste se algum for rejeitado ou violar invariantes. */
function apply(state: SessionState, events: Array<[SessionEvent, number]>): SessionState {
  let s = state;
  for (const [event, now] of events) {
    const r = reduce(s, event, { roster, now });
    if (!r.ok) throw new Error(`${event.type} rejeitado: ${r.message}`);
    expect(invariantViolations(r.state)).toEqual([]);
    s = r.state;
  }
  return s;
}

function attempt(state: SessionState, event: SessionEvent, now = 0) {
  return reduce(state, event, { roster, now });
}

function running(topic = "Buracos negros"): SessionState {
  return apply(initialSessionState(), [
    [{ type: "session.configure", topic }, 0],
    [{ type: "session.start" }, 0],
  ]);
}

/** Estado com uma fala de IA em andamento, com `presented` já apresentado. */
function speaking(presented: string, segments = ["Primeira frase aqui.", "Segunda frase."]): SessionState {
  let s = apply(running(), [[{ type: "turn.begin", participantId: "claude" }, 100]]);
  const id = s.floor.kind === "ai" ? s.floor.utteranceId : "";
  for (const text of segments) s = apply(s, [[{ type: "utterance.segment", utteranceId: id, text }, 200]]);
  s = apply(s, [[{ type: "utterance.speechStart", utteranceId: id }, 300]]);
  if (presented) s = apply(s, [[{ type: "utterance.progress", utteranceId: id, presentedText: presented }, 400]]);
  return s;
}

describe("máquina de estados — ciclo de vida da sessão", () => {
  it("normaliza o tema e exige tema não vazio para iniciar", () => {
    const s0 = initialSessionState();
    expect(attempt(s0, { type: "session.start" })).toMatchObject({ ok: false, code: "invalid_topic" });
    expect(attempt(s0, { type: "session.configure", topic: "   " })).toMatchObject({ ok: false, code: "invalid_topic" });
    expect(attempt(s0, { type: "session.configure", topic: "x".repeat(141) })).toMatchObject({
      ok: false,
      code: "invalid_topic",
    });
    const s1 = apply(s0, [[{ type: "session.configure", topic: "  Origem   da vida  " }, 0]]);
    expect(s1.topic).toBe("Origem da vida");
  });

  it("percorre idle → running → paused → running → ended → idle", () => {
    let s = running();
    expect(s.phase).toBe("running");
    expect(s.episode).toBe(1);
    s = apply(s, [
      [{ type: "session.pause" }, 1000],
      [{ type: "session.resume" }, 5000],
      [{ type: "session.end" }, 6000],
    ]);
    expect(s.phase).toBe("ended");
    s = apply(s, [[{ type: "session.reset" }, 7000]]);
    expect(s.phase).toBe("idle");
    expect(s.utterances).toEqual([]);
    expect(s.topic).toBe("Buracos negros");
  });

  it("rejeita transições inválidas sem alterar o estado", () => {
    const idle = initialSessionState();
    const cases: Array<[SessionState, SessionEvent]> = [
      [idle, { type: "session.pause" }],
      [idle, { type: "session.resume" }],
      [idle, { type: "session.end" }],
      [idle, { type: "session.reset" }],
      [idle, { type: "host.interrupt" }],
      [idle, { type: "host.finish" }],
      [running(), { type: "session.start" }],
      [running(), { type: "session.resume" }],
      [running(), { type: "session.reset" }],
      [running(), { type: "session.configure", topic: "Outro" }],
      [running(), { type: "host.finish" }],
      [apply(running(), [[{ type: "session.pause" }, 10]]), { type: "session.pause" }],
      [apply(running(), [[{ type: "session.pause" }, 10]]), { type: "host.interrupt" }],
      [apply(running(), [[{ type: "session.end" }, 10]]), { type: "session.pause" }],
      [apply(running(), [[{ type: "session.end" }, 10]]), { type: "session.start" }],
    ];
    for (const [state, event] of cases) {
      const r = attempt(state, event, 50);
      expect(r.ok, `${state.phase} + ${event.type}`).toBe(false);
    }
  });

  it("o cronômetro conta só o tempo ativo", () => {
    let s = apply(initialSessionState(), [
      [{ type: "session.configure", topic: "Tempo" }, 0],
      [{ type: "session.start" }, 1_000],
    ]);
    expect(activeElapsedMs(s, 4_000)).toBe(3_000);
    s = apply(s, [[{ type: "session.pause" }, 4_000]]);
    expect(activeElapsedMs(s, 60_000)).toBe(3_000);
    s = apply(s, [[{ type: "session.resume" }, 60_000]]);
    expect(activeElapsedMs(s, 62_500)).toBe(5_500);
    s = apply(s, [[{ type: "session.end" }, 62_500]]);
    expect(activeElapsedMs(s, 99_999)).toBe(5_500);
  });
});

describe("máquina de estados — falas, pausa e interrupção", () => {
  it("separa conteúdo gerado do apresentado", () => {
    const s = speaking("Primeira frase");
    const u = s.utterances.at(-1)!;
    expect(u.generatedSegments).toEqual(["Primeira frase aqui.", "Segunda frase."]);
    expect(u.presentedText).toBe("Primeira frase");
    expect(conversationView(s)).toEqual([
      expect.objectContaining({ speakerId: "claude", text: "Primeira frase", interrupted: false }),
    ]);
  });

  it("pausa preserva a fala atual e a palavra", () => {
    const s = apply(speaking("Primeira frase"), [[{ type: "session.pause" }, 500]]);
    const u = s.utterances.at(-1)!;
    expect(u.status).toBe("speaking");
    expect(s.floor).toMatchObject({ kind: "ai", participantId: "claude" });
    const resumed = apply(s, [[{ type: "session.resume" }, 900]]);
    expect(resumed.floor).toEqual(s.floor);
    expect(resumed.utterances.at(-1)).toEqual(u);
  });

  it("host.interrupt cancela a fala e guarda só o que foi apresentado", () => {
    const s = apply(speaking("Primeira frase"), [[{ type: "host.interrupt" }, 500]]);
    const cut = s.utterances.at(-2)!;
    expect(cut.status).toBe("interrupted");
    expect(cut.presentedText).toBe("Primeira frase");
    expect(s.floor.kind).toBe("host");
    const host = s.utterances.at(-1)!;
    expect(host).toMatchObject({ speakerId: "host", status: "speaking", addressee: "claude" });
    expect(conversationView(s).map((t) => [t.speakerId, t.text, t.interrupted])).toEqual([
      ["claude", "Primeira frase", true],
    ]);
  });

  it("interrupção durante 'pensando' cancela sem deixar texto no contexto", () => {
    let s = apply(running(), [[{ type: "turn.begin", participantId: "gpt" }, 100]]);
    const id = s.floor.kind === "ai" ? s.floor.utteranceId : "";
    s = apply(s, [
      [{ type: "utterance.segment", utteranceId: id, text: "Gerado mas nunca dito." }, 150],
      [{ type: "host.interrupt" }, 200],
    ]);
    expect(findUtterance(s, id)).toMatchObject({ status: "cancelled", presentedText: "" });
    expect(conversationView(s)).toEqual([]);
  });

  it("uma fala interrompida não pode ser retomada: eventos tardios são descartados", () => {
    const before = speaking("Primeira frase");
    const id = before.floor.kind === "ai" ? before.floor.utteranceId : "";
    const s = apply(before, [[{ type: "host.interrupt" }, 500]]);
    for (const event of [
      { type: "utterance.progress", utteranceId: id, presentedText: "Primeira frase aqui." },
      { type: "utterance.segment", utteranceId: id, text: "Mais." },
      { type: "utterance.speechStart", utteranceId: id },
      { type: "utterance.complete", utteranceId: id },
    ] as const) {
      expect(attempt(s, event, 600)).toMatchObject({ ok: false, code: "stale_event" });
    }
    const after = apply(s, [[{ type: "host.finish" }, 1000]]);
    expect(findUtterance(after, id)?.status).toBe("interrupted");
    expect(after.utterances.at(-1)).toMatchObject({ speakerId: "host", presentedText: HOST_SPEECH_PLACEHOLDER });
    expect(after.floor.kind).toBe("open");
  });

  it("pergunta ao apresentador passa a palavra para awaitingHost", () => {
    let s = speaking("");
    const id = s.floor.kind === "ai" ? s.floor.utteranceId : "";
    s = apply(s, [
      [{ type: "utterance.addressee", utteranceId: id, addressee: "host" }, 310],
      [{ type: "utterance.progress", utteranceId: id, presentedText: "Primeira frase aqui. Segunda frase." }, 400],
      [{ type: "utterance.generationComplete", utteranceId: id }, 400],
      [{ type: "utterance.complete", utteranceId: id }, 450],
    ]);
    expect(s.floor).toEqual({ kind: "awaitingHost", askedBy: "claude", utteranceId: id });
    expect(attempt(s, { type: "turn.begin", participantId: "gpt" }, 500)).toMatchObject({ ok: false });
    s = apply(s, [[{ type: "host.interrupt" }, 600]]);
    expect(s.utterances.at(-1)).toMatchObject({ speakerId: "host", addressee: "claude" });
  });

  it("rejeita destinatário desconhecido ou o próprio autor", () => {
    const s = speaking("");
    const id = s.floor.kind === "ai" ? s.floor.utteranceId : "";
    expect(attempt(s, { type: "utterance.addressee", utteranceId: id, addressee: "ninguem" })).toMatchObject({ ok: false });
    expect(attempt(s, { type: "utterance.addressee", utteranceId: id, addressee: "claude" })).toMatchObject({ ok: false });
  });

  it("encerrar durante uma fala fecha a fala como interrompida", () => {
    const s = apply(speaking("Primeira"), [[{ type: "session.end" }, 900]]);
    expect(s.utterances.at(-1)).toMatchObject({ status: "interrupted", presentedText: "Primeira" });
    expect(s.floor.kind).toBe("open");
  });
});
