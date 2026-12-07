import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { ServerMessage } from "../../src/core/protocol.ts";
import type { SessionSnapshot } from "../../src/core/session/snapshot.ts";
import { DEFAULT_STUDIO_CONFIG } from "../../src/core/studio/config.ts";
import type { StudioState } from "../../src/core/studio/state.ts";
import { findProjectRoot, startApp, type RunningApp } from "../../src/server/app.ts";
import { MemorySecretStore } from "../../src/server/secrets/secretStore.ts";
import { FakeOpenAI } from "../helpers/fakeOpenAI.ts";

const FAKE_CLAUDE = join(import.meta.dirname, "../fixtures/fake-claude.mjs");
const TOKEN_PATTERN = /at-\d+-x|rt-\d+-y|eyJ[A-Za-z0-9_-]{10,}/;

let app: RunningApp | null = null;
let fake: FakeOpenAI | null = null;
const temps: string[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await app?.close();
  app = null;
  await fake?.stop();
  fake = null;
  for (const d of temps.splice(0)) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Atalho "claude" (exigido pela validação do comando) que executa o Node com o CLI falso. */
let claudeShim = "";

async function boot(env: Record<string, string> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), "podcastia-studio-"));
  temps.push(dataDir);
  const win = process.platform === "win32";
  claudeShim = join(dataDir, win ? "claude.cmd" : "claude");
  const shim = win ? `@"${process.execPath}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "$@"\n`;
  await writeFile(claudeShim, shim, { mode: 0o755 });
  fake = new FakeOpenAI();
  await fake.start();
  app = await startApp({
    host: "127.0.0.1",
    port: 0,
    mode: "api",
    seed: 2,
    dataDir,
    secrets: new MemorySecretStore(),
    env: { PATH: process.env.PATH ?? "", ...env },
    chatgptEndpoints: fake.endpoints,
    claudePrefixArgs: [FAKE_CLAUDE, join(dataDir, "relatorio-claude.json"), "ok"],
    simulatedTiming: { voice: { baseWordMs: 5, perCharMs: 1, commaPauseMs: 0, sentencePauseMs: 0 } },
  });
  return app;
}

class Client {
  readonly messages: ServerMessage[] = [];
  readonly raw: string[] = [];
  readonly socket: WebSocket;
  #seq = 0;
  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (d) => {
      this.raw.push(String(d));
      this.messages.push(JSON.parse(String(d)) as ServerMessage);
    });
  }
  static async connect(port: number, role: "control" | "stage") {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?role=${role}`);
    sockets.push(socket);
    const c = new Client(socket);
    await new Promise<void>((r, j) => socket.once("open", () => r()).once("error", j));
    await c.wait((m) => m.kind === "snapshot");
    return c;
  }
  async wait(pred: (m: ServerMessage) => boolean, timeoutMs = 8000): Promise<ServerMessage> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = [...this.messages].reverse().find(pred);
      if (found) return found;
      if (Date.now() > deadline) throw new Error("mensagem esperada não chegou");
      await new Promise((r) => setTimeout(r, 30));
    }
  }
  studio(): StudioState {
    const m = [...this.messages].reverse().find((x) => x.kind === "studio");
    if (!m || m.kind !== "studio") throw new Error("sem estado do estúdio");
    return m.studio;
  }
  snapshot(): SessionSnapshot {
    const m = [...this.messages].reverse().find((x) => x.kind === "snapshot");
    if (!m || m.kind !== "snapshot") throw new Error("sem snapshot");
    return m.snapshot;
  }
  async command(command: Record<string, unknown>) {
    const requestId = `r${++this.#seq}`;
    this.socket.send(JSON.stringify({ kind: "command", requestId, command }));
    return this.wait((m) => (m.kind === "ack" || m.kind === "error") && m.requestId === requestId, 20_000);
  }
}

function realConfig(port?: number) {
  const { version: _v, safety: _s, ...editable } = DEFAULT_STUDIO_CONFIG;
  void port;
  return {
    ...editable,
    claudeCode: { command: claudeShim },
    participants: [
      { ...editable.participants[0], provider: "claude-code", model: "sonnet", effort: "medium", displayName: "Modelo A", providerLabel: "Anthropic" },
      { ...editable.participants[1], provider: "chatgpt-plan", model: "modelo-teste-1", effort: "xhigh", displayName: "Modelo B", providerLabel: "OpenAI" },
    ],
  };
}

/** Percorre o login como um navegador: ticket → autorização (consentimento automático) → retorno. */
async function loginChatGpt(a: RunningApp, control: Client) {
  const ack = await control.command({ type: "auth.chatgpt.begin" });
  expect(ack.kind).toBe("ack");
  const startUrl = (ack as unknown as { result: { startUrl: string } }).result.startUrl;
  const start = await fetch(`${a.url}${startUrl}`, { redirect: "manual" });
  expect(start.status).toBe(302);
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  expect(authorize.status).toBe(302);
  const callback = await fetch(authorize.headers.get("location")!);
  expect(callback.status).toBe(200);
  expect(await callback.text()).toContain("Conta ChatGPT conectada");
  // O ticket é de uso único.
  expect((await fetch(`${a.url}${startUrl}`, { redirect: "manual" })).status).toBe(400);
}

describe("estúdio de ponta a ponta (servidores falsos, nenhuma chamada externa)", () => {
  it("configura pela interface, conecta contas, bloqueia sem confirmação e roda um episódio real simulado", async () => {
    const a = await boot();
    const control = await Client.connect(a.port, "control");
    const stage = await Client.connect(a.port, "stage");
    expect(control.studio().config.participants[0].provider).toBe("simulated");

    // 1. Participantes configurados pela tela (sem editar JSON); persistidos na pasta de dados.
    expect(await control.command({ type: "config.update", config: realConfig() })).toMatchObject({ kind: "ack" });
    const saved = JSON.parse(await readFile(join(a.dataDir, "studio.json"), "utf8"));
    expect(saved.participants[1]).toMatchObject({ provider: "chatgpt-plan", model: "modelo-teste-1" });
    await stage.wait((m) => m.kind === "snapshot" && m.snapshot.roster[0]?.name === "Modelo A");
    expect(stage.snapshot().roster[0]).toMatchObject({ provider: "Anthropic", simulated: false });

    // 2. Sem contas e sem confirmação de créditos, o episódio não inicia.
    await control.command({ type: "session.configure", topic: "Teste de ponta a ponta" });
    const blocked = await control.command({ type: "session.start" });
    expect(blocked).toMatchObject({ kind: "error", code: "not_ready" });
    expect((blocked as { message: string }).message).toMatch(/créditos/);

    // 3. Login ChatGPT oficial (fluxo completo por redirecionamentos) e verificação do Claude Code.
    await loginChatGpt(a, control);
    await control.command({ type: "auth.refresh" });
    await control.wait((m) => m.kind === "studio" && m.studio.accounts.claude.usingSubscription && m.studio.models["chatgpt-plan"] !== null);
    expect(control.studio().accounts.chatgpt).toMatchObject({ connection: "connected", planUsageEnabled: true, email: "pessoa@exemplo.com" });

    // 4. Confirmação de créditos desativados libera o início.
    await control.command({ type: "safety.confirmCredits" });
    await control.wait((m) => m.kind === "studio" && m.studio.blockers.length === 0);
    expect(await control.command({ type: "session.start" })).toMatchObject({ kind: "ack" });

    // 5. As duas IAs falam; modelos solicitado e efetivo ficam registrados.
    await control.wait(
      (m) => m.kind === "snapshot" && new Set(m.snapshot.recent.filter((u) => u.status === "completed").map((u) => u.speakerId)).size >= 2,
      30_000,
    );
    const done = control.snapshot().recent.filter((u) => u.status === "completed");
    expect(done.find((u) => u.speakerId === "ai-1")).toMatchObject({ requestedModelId: "sonnet", effectiveModelId: "claude-modelo-teste-5-5" });
    expect(done.find((u) => u.speakerId === "ai-2")).toMatchObject({
      requestedModelId: "modelo-teste-1",
      effectiveModelId: "modelo-teste-1-2026-12-01",
      requestedEffort: "xhigh",
      effectiveEffort: "xhigh",
    });
    expect(done.find((u) => u.speakerId === "ai-1")).toMatchObject({ requestedEffort: "medium", effectiveEffort: null });
    expect(fake!.responseBodies[0]).toMatchObject({ reasoning: { effort: "xhigh" } });
    const claudeArgs = (JSON.parse(await readFile(join(a.dataDir, "relatorio-claude.json"), "utf8")) as { args: string[] }).args;
    expect(claudeArgs[claudeArgs.indexOf("--effort") + 1]).toBe("medium");

    // 6. Cota do ChatGPT esgotada: o episódio pausa com aviso; nenhuma troca de modelo.
    fake!.responsesMode = "quota";
    await control.wait((m) => m.kind === "snapshot" && m.snapshot.notice?.kind === "quota", 30_000);
    const paused = control.snapshot();
    expect(paused.phase).toBe("paused");
    expect(paused.notice?.participantId).toBe("ai-2");
    const failed = paused.recent.find((u) => u.status === "failed")!;
    expect(failed.speakerId).toBe("ai-2");

    // 7. Nenhum token em nenhuma mensagem enviada às telas; o palco nunca recebe o estado do estúdio.
    for (const raw of [...control.raw, ...stage.raw]) expect(raw).not.toMatch(TOKEN_PATTERN);
    expect(stage.messages.some((m) => m.kind === "studio")).toBe(false);

    // 8. Registro do episódio com a identidade original e os modelos efetivos.
    await control.command({ type: "session.end" });
    await a.episodeLog.flush();
    const episodes = await (await import("node:fs/promises")).readdir(join(a.dataDir, "episodes"));
    expect(episodes).toHaveLength(1);
    const dir = join(a.dataDir, "episodes", episodes[0]!);
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    expect(manifest.participants.map((p: { requestedModelId: string | null }) => p.requestedModelId)).toEqual(["sonnet", null, "modelo-teste-1"]);
    expect(manifest.participants.map((p: { requestedEffort: string | null }) => p.requestedEffort)).toEqual(["medium", null, "xhigh"]);
    const events = (await readFile(join(dir, "events.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    expect(events.some((e) => e.type === "session.autoPause" && e.notice.kind === "quota")).toBe(true);
    expect(events.find((e) => e.type === "utterance.complete")?.utterance.effectiveModelId).toBeTruthy();
    expect(JSON.stringify(events)).not.toMatch(TOKEN_PATTERN);
  }, 90_000);

  it("esforço fora do catálogo da conta bloqueia o início, sem trocar o valor em silêncio", async () => {
    const a = await boot();
    const control = await Client.connect(a.port, "control");
    await loginChatGpt(a, control);
    await control.command({ type: "safety.confirmCredits" });
    const set = async (model: string, effort: string) => {
      const config = realConfig();
      config.participants[1] = { ...config.participants[1]!, model, effort };
      expect(await control.command({ type: "config.update", config })).toMatchObject({ kind: "ack" });
      await control.command({ type: "auth.refresh" });
      await control.wait((m) => m.kind === "studio" && m.studio.config.participants[1].effort === effort && m.studio.models["chatgpt-plan"] !== null);
      return control.studio().blockers.join(" ");
    };
    expect(await set("modelo-teste-1", "minimal")).toMatch(/não lista o esforço "minimal".*low, medium, high, xhigh/);
    expect(await set("modelo-sem-niveis", "low")).toMatch(/não informa níveis de esforço/);
    expect(await set("modelo-sem-niveis", "")).toBe("");
    expect(await set("modelo-teste-1", "xhigh")).toBe("");
    expect(control.studio().config.participants[1].effort).toBe("xhigh");
  }, 30_000);

  it("variáveis de chave de API no ambiente bloqueiam participantes reais", async () => {
    const a = await boot({ OPENAI_API_KEY: "sk-teste" });
    const control = await Client.connect(a.port, "control");
    await control.command({ type: "config.update", config: realConfig() });
    await control.wait((m) => m.kind === "studio" && m.studio.forbiddenEnv.includes("OPENAI_API_KEY"));
    expect(control.studio().blockers.join(" ")).toMatch(/OPENAI_API_KEY/);
  });

  it("configuração inválida é recusada com mensagem e não muda nada", async () => {
    const a = await boot();
    const control = await Client.connect(a.port, "control");
    const bad = realConfig() as unknown as { participants: Array<Record<string, unknown>> };
    bad.participants[0] = { ...bad.participants[0], model: "fable" };
    const r = await control.command({ type: "config.update", config: bad });
    expect(r).toMatchObject({ kind: "error", code: "invalid_config" });
    expect(control.studio().config.participants[0].provider).toBe("simulated");
  });

  it("a pasta de dados não pode ficar dentro do projeto", async () => {
    await expect(
      startApp({ host: "127.0.0.1", port: 0, mode: "api", dataDir: join(findProjectRoot(), "dados"), secrets: new MemorySecretStore(), env: {} }),
    ).rejects.toThrow(/dentro do projeto/);
  });
});
