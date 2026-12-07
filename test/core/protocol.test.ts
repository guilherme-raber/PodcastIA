import { describe, expect, it } from "vitest";
import { MAX_CLIENT_MESSAGE_BYTES, parseClientMessage } from "../../src/core/protocol.ts";

const msg = (command: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ kind: "command", requestId: "r1", command, ...extra });

describe("validação de mensagens WebSocket", () => {
  it("aceita todos os comandos válidos", () => {
    for (const type of [
      "session.start",
      "session.pause",
      "session.resume",
      "session.end",
      "session.reset",
      "host.interrupt",
      "host.finish",
      "simulation.queueHostQuestion",
    ]) {
      expect(parseClientMessage(msg({ type }))).toEqual({
        ok: true,
        message: { kind: "command", requestId: "r1", command: { type } },
      });
    }
    expect(parseClientMessage(msg({ type: "session.configure", topic: "Filosofia" }))).toMatchObject({
      ok: true,
      message: { command: { type: "session.configure", topic: "Filosofia" } },
    });
  });

  it.each([
    ["JSON inválido", "{nope", "invalid_json"],
    ["não-objeto", "[1,2]", "invalid_message"],
    ["kind desconhecido", JSON.stringify({ kind: "hack", requestId: "r1" }), "invalid_message"],
    ["sem requestId", JSON.stringify({ kind: "command", command: { type: "session.start" } }), "invalid_message"],
    ["requestId inválido", JSON.stringify({ kind: "command", requestId: "a b", command: { type: "session.start" } }), "invalid_message"],
    ["comando desconhecido", msg({ type: "session.explode" }), "unknown_command"],
    ["__proto__ como comando", msg({ type: "__proto__" }), "unknown_command"],
    ["campo extra no comando", msg({ type: "session.start", force: true }), "invalid_message"],
    ["campo extra na mensagem", msg({ type: "session.start" }, { admin: true }), "invalid_message"],
    ["topic não-texto", msg({ type: "session.configure", topic: 42 }), "invalid_message"],
    ["topic ausente", msg({ type: "session.configure" }), "invalid_message"],
    ["topic gigante", msg({ type: "session.configure", topic: "x".repeat(600) }), "invalid_message"],
    ["mensagem grande demais", msg({ type: "session.configure", topic: "é".repeat(MAX_CLIENT_MESSAGE_BYTES) }), "too_large"],
  ])("rejeita %s", (_name, raw, code) => {
    const r = parseClientMessage(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe(code);
  });

  it("devolve o requestId quando ele é legível, para o cliente correlacionar o erro", () => {
    const r = parseClientMessage(msg({ type: "nope" }));
    expect(r).toMatchObject({ ok: false, requestId: "r1" });
  });
});
