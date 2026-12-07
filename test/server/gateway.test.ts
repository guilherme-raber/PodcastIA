import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { ServerMessage } from "../../src/core/protocol.ts";
import type { SessionSnapshot } from "../../src/core/session/snapshot.ts";
import { startApp, type RunningApp } from "../../src/server/app.ts";
import { loadConfig } from "../../src/server/config.ts";
import { MemorySecretStore } from "../../src/server/secrets/secretStore.ts";

let app: RunningApp | null = null;
const sockets: WebSocket[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await app?.close();
  app = null;
  for (const d of tempDirs.splice(0)) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Servidor de teste: pasta de dados temporária, cofre em memória, ambiente sem chaves, simulação acelerada. */
async function boot(): Promise<RunningApp> {
  const dataDir = await mkdtemp(join(tmpdir(), "podcastia-test-"));
  tempDirs.push(dataDir);
  app = await startApp({
    host: "127.0.0.1",
    port: 0,
    mode: "api",
    seed: 1,
    dataDir,
    secrets: new MemorySecretStore(),
    env: { PATH: process.env.PATH ?? "" },
    simulatedTiming: {
      mind: { thinkingMs: [5, 10], segmentMs: [5, 10], askHostProbability: 0 },
      voice: { baseWordMs: 5, perCharMs: 1, commaPauseMs: 0, sentencePauseMs: 0 },
    },
  });
  return app;
}

class TestClient {
  readonly messages: ServerMessage[] = [];
  #waiters: Array<() => void> = [];
  readonly socket: WebSocket;
  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data) => {
      this.messages.push(JSON.parse(String(data)) as ServerMessage);
      for (const w of this.#waiters.splice(0)) w();
    });
  }

  static async connect(port: number, role: string, origin?: string): Promise<TestClient> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?role=${role}`, origin ? { origin } : {});
    sockets.push(socket);
    const client = new TestClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    await client.waitFor((m) => m.kind === "snapshot");
    return client;
  }

  async waitFor(predicate: (m: ServerMessage) => boolean, timeoutMs = 3000): Promise<ServerMessage> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.messages.find(predicate);
      if (found) return found;
      if (Date.now() > deadline) throw new Error("Mensagem esperada não chegou");
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  lastSnapshot(): SessionSnapshot {
    const snaps = this.messages.filter((m) => m.kind === "snapshot");
    const last = snaps.at(-1);
    if (!last || last.kind !== "snapshot") throw new Error("Nenhum snapshot");
    return last.snapshot;
  }

  #seq = 0;
  async command(command: Record<string, unknown>): Promise<ServerMessage> {
    const requestId = `t${++this.#seq}`;
    this.socket.send(JSON.stringify({ kind: "command", requestId, command }));
    return this.waitFor((m) => (m.kind === "ack" || m.kind === "error") && m.requestId === requestId);
  }

  sendRaw(raw: string | Buffer): void {
    this.socket.send(raw);
  }
}

function connectExpectingFailure(url: string, origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, origin ? { origin } : {});
    sockets.push(socket);
    socket.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    socket.once("open", () => reject(new Error("Conexão deveria ter sido recusada")));
    socket.once("error", () => {});
  });
}

function httpGet(port: number, path: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

describe("configuração", () => {
  it("usa 127.0.0.1 por padrão e recusa endereços não locais", () => {
    expect(loadConfig([], {})).toMatchObject({ host: "127.0.0.1", port: 5180, mode: "prod" });
    expect(loadConfig(["--dev"], {}).mode).toBe("dev");
    expect(() => loadConfig([], { PODCASTIA_HOST: "0.0.0.0" })).toThrow(/não é um endereço local/);
    expect(() => loadConfig([], { PODCASTIA_HOST: "192.168.0.10" })).toThrow();
    expect(() => loadConfig([], { PODCASTIA_PORT: "abc" })).toThrow();
  });

  it("escuta apenas em loopback", async () => {
    const { url, port } = await boot();
    expect(url).toBe(`http://127.0.0.1:${port}`);
    expect(await httpGet(port, "/healthz", `127.0.0.1:${port}`)).toBe(200);
  });
});

describe("segurança HTTP/WebSocket", () => {
  it("recusa Host externo (DNS rebinding)", async () => {
    const { port } = await boot();
    expect(await httpGet(port, "/healthz", "evil.example")).toBe(403);
    expect(await httpGet(port, "/healthz", `evil.example:${port}`)).toBe(403);
    expect(await httpGet(port, "/healthz", `localhost:${port}`)).toBe(200);
  });

  it("recusa WebSocket de outra origem, papel inválido ou caminho errado", async () => {
    const { port } = await boot();
    expect(await connectExpectingFailure(`ws://127.0.0.1:${port}/ws?role=control`, "https://evil.example")).toBe(403);
    expect(await connectExpectingFailure(`ws://127.0.0.1:${port}/ws?role=admin`)).toBe(400);
    expect(await connectExpectingFailure(`ws://127.0.0.1:${port}/outro?role=control`)).toBe(404);
    const ok = await TestClient.connect(port, "control", `http://127.0.0.1:${port}`);
    expect(ok.lastSnapshot().phase).toBe("idle");
  });
});

describe("comandos WebSocket", () => {
  it("executa comandos válidos e transmite o estado a todas as telas", async () => {
    const { port } = await boot();
    const control = await TestClient.connect(port, "control");
    const stage = await TestClient.connect(port, "stage");

    expect(await control.command({ type: "session.configure", topic: "Astronomia" })).toMatchObject({ kind: "ack" });
    expect(await control.command({ type: "session.start" })).toMatchObject({ kind: "ack" });
    await stage.waitFor((m) => m.kind === "snapshot" && m.snapshot.phase === "running" && m.snapshot.topic === "Astronomia");
    // A conversa simulada avança e chega ao palco.
    await stage.waitFor((m) => m.kind === "snapshot" && Object.values(m.snapshot.activity).includes("speaking"));
  });

  it("responde com erro a transições inválidas e mensagens malformadas, sem derrubar a conexão", async () => {
    const { port } = await boot();
    const control = await TestClient.connect(port, "control");

    expect(await control.command({ type: "session.pause" })).toMatchObject({ kind: "error", code: "invalid_transition" });
    expect(await control.command({ type: "session.start" })).toMatchObject({ kind: "error", code: "invalid_topic" });
    expect(await control.command({ type: "session.configure", topic: "" })).toMatchObject({ kind: "error", code: "invalid_topic" });
    expect(await control.command({ type: "session.hack" })).toMatchObject({ kind: "error", code: "unknown_command" });

    control.sendRaw("{isto não é json");
    await control.waitFor((m) => m.kind === "error" && m.code === "invalid_json");
    control.sendRaw(Buffer.from([1, 2, 3]));
    await control.waitFor((m) => m.kind === "error" && m.code === "invalid_message" && m.requestId === null);

    expect(control.socket.readyState).toBe(WebSocket.OPEN);
    expect(await control.command({ type: "session.configure", topic: "Filosofia" })).toMatchObject({ kind: "ack" });
  });

  it("a tela stage é somente leitura", async () => {
    const { port } = await boot();
    const stage = await TestClient.connect(port, "stage");
    expect(await stage.command({ type: "session.configure", topic: "X" })).toMatchObject({ kind: "error", code: "forbidden" });
  });
});

describe("reconexão", () => {
  it("uma tela que reconecta recebe o estado atual completo", async () => {
    const { port } = await boot();
    const control = await TestClient.connect(port, "control");
    await control.command({ type: "session.configure", topic: "História" });
    await control.command({ type: "session.start" });

    const stage = await TestClient.connect(port, "stage");
    await stage.waitFor((m) => m.kind === "snapshot" && m.snapshot.utteranceCount > 0);
    await control.command({ type: "session.pause" });
    const paused = control.lastSnapshot();
    stage.socket.terminate();

    const again = await TestClient.connect(port, "stage");
    const restored = again.lastSnapshot();
    expect(restored.phase).toBe("paused");
    expect(restored.topic).toBe("História");
    expect(restored.episode).toBe(paused.episode);
    expect(restored.floor).toEqual(paused.floor);
    expect(restored.utteranceCount).toBe(paused.utteranceCount);
    expect(restored.elapsedMs).toBe(paused.elapsedMs);

    // O controle também pode reconectar e continuar comandando.
    control.socket.terminate();
    const control2 = await TestClient.connect(port, "control");
    expect(await control2.command({ type: "session.resume" })).toMatchObject({ kind: "ack" });
    await again.waitFor((m) => m.kind === "snapshot" && m.snapshot.phase === "running");
  });
});
