import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { systemClock, type Clock } from "../core/clock.ts";
import { Orchestrator } from "../core/orchestrator/orchestrator.ts";
import type { AiAgent } from "../core/participants/contracts.ts";
import { DEFAULT_ROSTER, type ParticipantProfile } from "../core/participants/roster.ts";
import { createSimulatedMind } from "../core/participants/simulated/simulatedMind.ts";
import { createSimulatedVoice } from "../core/participants/simulated/simulatedVoice.ts";
import { seededRandom, type Random } from "../core/random.ts";
import type { ServerMode } from "./config.ts";
import { isAllowedHostHeader, SECURITY_HEADERS } from "./security.ts";
import { createStaticHandler } from "./staticFiles.ts";
import { attachGateway } from "./wsGateway.ts";

export interface AppOptions {
  readonly host: string;
  /** 0 = porta livre aleatória (testes). */
  readonly port: number;
  /** dev: Vite em modo middleware; prod: arquivos de dist/web; api: só WebSocket (testes). */
  readonly mode: ServerMode | "api";
  readonly seed?: number | null;
  readonly clock?: Clock;
  readonly log?: (message: string) => void;
  /** Permite injetar participantes (testes, e no futuro integrações reais). */
  readonly createAgents?: (roster: readonly ParticipantProfile[], clock: Clock, random: Random) => Record<string, AiAgent>;
  readonly heartbeatMs?: number;
}

export interface RunningApp {
  readonly url: string;
  readonly port: number;
  readonly orchestrator: Orchestrator;
  close(): Promise<void>;
}

export function createSimulatedAgents(
  roster: readonly ParticipantProfile[],
  clock: Clock,
  random: Random,
): Record<string, AiAgent> {
  const agents: Record<string, AiAgent> = {};
  for (const p of roster) {
    if (p.role === "ai") {
      agents[p.id] = { mind: createSimulatedMind({ clock, random }), voice: createSimulatedVoice({ clock }) };
    }
  }
  return agents;
}

/** Procura a raiz do projeto (pasta com package.json) a partir deste arquivo. */
export function findProjectRoot(start = import.meta.dirname): string {
  let dir = start;
  for (;;) {
    if (existsSync(resolve(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("package.json não encontrado");
    dir = parent;
  }
}

export async function startApp(options: AppOptions): Promise<RunningApp> {
  const log = options.log ?? (() => {});
  const clock = options.clock ?? systemClock;
  const random = seededRandom(options.seed ?? Date.now() % 2 ** 31);
  const roster = DEFAULT_ROSTER;
  const agents = (options.createAgents ?? createSimulatedAgents)(roster, clock, random);
  const orchestrator = new Orchestrator({ roster, agents, clock, random });

  let port = options.port;
  const server = createServer();

  type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean;
  let handleWeb: Handler = () => false;
  let closeVite: (() => Promise<void>) | null = null;
  let passThroughUpgrade: ((req: IncomingMessage) => boolean) | undefined;

  if (options.mode === "prod") {
    const webRoot = resolve(findProjectRoot(), "dist/web");
    if (!existsSync(resolve(webRoot, "stage/index.html"))) {
      throw new Error(`Build da interface não encontrado em ${webRoot}. Rode "npm run build" antes de "npm start".`);
    }
    handleWeb = createStaticHandler(webRoot);
  } else if (options.mode === "dev") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: resolve(findProjectRoot(), "vite.config.ts"),
      server: { middlewareMode: true, hmr: { server } },
      appType: "mpa",
      logLevel: "warn",
    });
    closeVite = () => vite.close();
    // O HMR do Vite usa o subprotocolo "vite-hmr"/"vite-ping"; deixamos o Vite tratar.
    passThroughUpgrade = (req) => /^vite-/.test(req.headers["sec-websocket-protocol"] ?? "");
    handleWeb = (req, res) =>
      new Promise<boolean>((done) => {
        vite.middlewares(req, res, () => done(false));
        res.once("finish", () => done(true));
      });
  }

  server.on("request", (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (!isAllowedHostHeader(req.headers.host, port)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Host não permitido.");
      return;
    }
    const pathname = new URL(req.url ?? "/", "http://local").pathname;
    // /stage e /control sem barra final → redireciona para a página da pasta.
    if (pathname === "/stage" || pathname === "/control") {
      const query = req.url?.slice(pathname.length) ?? "";
      res.writeHead(301, { Location: `${pathname}/${query}` }).end();
      return;
    }
    if (pathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    Promise.resolve(handleWeb(req, res))
      .then((handled) => {
        if (!handled && !res.headersSent) res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Não encontrado.");
      })
      .catch((error: unknown) => {
        log(`erro ao servir ${pathname}: ${String(error)}`);
        if (!res.headersSent) res.writeHead(500).end();
      });
  });

  const gateway = attachGateway(server, orchestrator, {
    port: () => port,
    log,
    ...(passThroughUpgrade ? { passThroughUpgrade } : {}),
    ...(options.heartbeatMs !== undefined ? { heartbeatMs: options.heartbeatMs } : {}),
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port, options.host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });
  port = (server.address() as AddressInfo).port;
  const hostForUrl = options.host === "::1" ? "[::1]" : options.host;

  return {
    url: `http://${hostForUrl}:${port}`,
    port,
    orchestrator,
    async close() {
      gateway.close();
      orchestrator.dispose();
      await closeVite?.();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
