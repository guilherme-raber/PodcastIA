import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { systemClock, type Clock } from "../core/clock.ts";
import { Orchestrator } from "../core/orchestrator/orchestrator.ts";
import type { SpeechHandle } from "../core/participants/contracts.ts";
import { HOST_TEXT_MAX_LENGTH } from "../core/session/events.ts";
import { activeElapsedMs } from "../core/session/types.ts";
import { isStudioCommand, type Command } from "../core/protocol.ts";
import { seededRandom } from "../core/random.ts";
import type { ChatGptEndpoints } from "./auth/chatgptAuth.ts";
import type { ServerMode } from "./config.ts";
import { ensureDir, isInside, resolveDataDir } from "./dataDir.ts";
import { createLogger, redact, type Logger } from "./log.ts";
import { createSecretStore, type SecretStore } from "./secrets/secretStore.ts";
import { contentSecurityPolicy, isAllowedHostHeader, SECURITY_HEADERS } from "./security.ts";
import { createStaticHandler } from "./staticFiles.ts";
import { EpisodeLog } from "./studio/episodeLog.ts";
import { StudioService, type HandlerResult, type StudioServiceOptions } from "./studio/studioService.ts";
import { attachGateway } from "./wsGateway.ts";

export interface AppOptions {
  readonly host: string;
  /** 0 = porta livre aleatória (testes). */
  readonly port: number;
  /** dev: Vite em modo middleware; prod: arquivos de dist/web; api: só WebSocket (testes). */
  readonly mode: ServerMode | "api";
  readonly seed?: number | null;
  readonly clock?: Clock;
  readonly log?: Logger;
  readonly heartbeatMs?: number;
  /** Pasta de dados (configuração, credenciais, registros). Padrão: pasta do usuário, fora do projeto. */
  readonly dataDir?: string;
  readonly secrets?: SecretStore;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly chatgptEndpoints?: ChatGptEndpoints;
  readonly fetch?: typeof fetch;
  readonly claudePrefixArgs?: readonly string[];
  readonly simulatedTiming?: StudioServiceOptions["simulatedTiming"];
  /** Caminhos da voz local (testes). */
  readonly ttsPaths?: StudioServiceOptions["ttsPaths"];
}

export interface RunningApp {
  readonly url: string;
  readonly port: number;
  readonly orchestrator: Orchestrator;
  readonly studio: StudioService;
  readonly episodeLog: EpisodeLog;
  readonly dataDir: string;
  close(): Promise<void>;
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

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function resultPage(title: string, message: string, ok: boolean): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{background:#060709;color:#ece7de;font-family:"Segoe UI",system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:520px;padding:32px;border:1px solid rgba(236,231,222,.12);border-radius:14px;text-align:center}
h1{font-weight:400;font-size:22px;margin:0 0 12px;color:${ok ? "#7ccbb5" : "#f08a8d"}}p{color:rgba(236,231,222,.7);line-height:1.5}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p>Volte ao painel de controle do PodcastIA.</p></main></body></html>`;
}

export async function startApp(options: AppOptions): Promise<RunningApp> {
  const log = options.log ?? createLogger();
  const clock = options.clock ?? systemClock;
  const random = seededRandom(options.seed ?? Date.now() % 2 ** 31);
  const env = options.env ?? process.env;
  const projectRoot = findProjectRoot();

  const dataDir = options.dataDir ?? resolveDataDir(env);
  if (isInside(dataDir, projectRoot)) {
    throw new Error(`A pasta de dados (${dataDir}) não pode ficar dentro do projeto: ela guarda credenciais (ADR 0011).`);
  }
  await ensureDir(dataDir);
  const secrets = options.secrets ?? createSecretStore(resolve(dataDir, "credentials"));

  let port = options.port;
  const server = createServer();

  const studio = await StudioService.create({
    dataDir,
    secrets,
    log,
    env,
    clock,
    random,
    port: () => port,
    ...(options.chatgptEndpoints ? { chatgptEndpoints: options.chatgptEndpoints } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.claudePrefixArgs ? { claudePrefixArgs: options.claudePrefixArgs } : {}),
    ...(options.simulatedTiming ? { simulatedTiming: options.simulatedTiming } : {}),
    ...(options.ttsPaths ? { ttsPaths: options.ttsPaths } : {}),
    projectRoot,
  });

  const episodeLog = new EpisodeLog(dataDir, log);
  const orchestrator = new Orchestrator({
    roster: studio.roster(),
    agents: studio.agents(),
    clock,
    random,
    showName: () => studio.config.showName,
    onInternalError: (participantId, error) => log(`falha inesperada de ${participantId}: ${redact(error instanceof Error ? (error.stack ?? error.message) : String(error))}`),
    onEvent: (event, state) => episodeLog.record(event, state, orchestrator.roster, studio.config.showName, clock.now()),
  });

  studio.attachMedia({
    mediaNow: () => activeElapsedMs(orchestrator.state, clock.now()),
    onClip: (participantId, clip) => episodeLog.recordClip(participantId, clip),
  });

  // Fala do apresentador com voz local: a palavra continua com ele enquanto o áudio toca;
  // só então a fala é concluída e a palavra volta às IAs.
  let hostSpeech: { handle: SpeechHandle; done: () => void } | null = null;
  const speakAsHost = (text: string): Promise<void> | null => {
    const voice = studio.hostVoice();
    if (!voice || hostSpeech || orchestrator.state.floor.kind !== "host" || orchestrator.state.phase === "ended") return null;
    return new Promise<void>((resolveSpeech) => {
      const done = () => {
        hostSpeech = null;
        resolveSpeech();
      };
      const handle = voice.speak(text, { onProgress: () => {}, onEnd: done });
      hostSpeech = { handle, done };
      if (orchestrator.state.phase === "paused") handle.pause();
    });
  };

  const handle = async (command: Command): Promise<HandlerResult> => {
    if (isStudioCommand(command)) return studio.handle(command, orchestrator);
    if (command.type === "session.start") {
      const blockers = studio.blockers();
      if (blockers.length > 0) return { ok: false, code: "not_ready", message: blockers.join(" ") };
    }
    if (command.type === "host.finish" && command.text?.trim()) {
      const speaking = speakAsHost(command.text.trim().slice(0, HOST_TEXT_MAX_LENGTH));
      if (speaking) await speaking;
      if (orchestrator.state.phase === "ended") return { ok: true };
    }
    if (hostSpeech) {
      if (command.type === "session.pause") hostSpeech.handle.pause();
      else if (command.type === "session.resume") hostSpeech.handle.resume();
      else if (command.type === "session.end" || command.type === "session.reset") {
        hostSpeech.handle.cancel();
        hostSpeech.done();
      }
    }
    return orchestrator.execute(command);
  };

  type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean;
  let handleWeb: Handler = () => false;
  let closeVite: (() => Promise<void>) | null = null;
  let passThroughUpgrade: ((req: IncomingMessage) => boolean) | undefined;

  if (options.mode === "prod") {
    const webRoot = resolve(projectRoot, "dist/web");
    if (!existsSync(resolve(webRoot, "stage/index.html"))) {
      throw new Error(`Build da interface não encontrado em ${webRoot}. Rode "npm run build" antes de "npm start".`);
    }
    handleWeb = createStaticHandler(webRoot);
  } else if (options.mode === "dev") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: resolve(projectRoot, "vite.config.ts"),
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

  const html = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": contentSecurityPolicy(`127.0.0.1:${port}`),
    });
    res.end(body);
  };

  server.on("request", (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (!isAllowedHostHeader(req.headers.host, port)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Host não permitido.");
      return;
    }
    const url = new URL(req.url ?? "/", "http://local");
    const pathname = url.pathname;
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
    // Login do ChatGPT: o ticket de uso único foi emitido via WebSocket (origem verificada).
    if (pathname === "/auth/chatgpt/start") {
      const target = studio.takeTicket(url.searchParams.get("ticket") ?? "");
      if (!target) {
        html(res, 400, resultPage("Link de login expirado", "Volte ao painel e clique de novo em Continue with ChatGPT.", false));
        return;
      }
      res.writeHead(302, { Location: target, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
      return;
    }
    if (pathname === "/auth/callback") {
      studio
        .completeChatGptLogin(url.searchParams)
        .then((r) => html(res, r.ok ? 200 : 400, resultPage(r.ok ? "Conta ChatGPT conectada" : "Login não concluído", r.message, r.ok)))
        .catch(() => html(res, 500, resultPage("Login não concluído", "Erro interno.", false)));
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

  const gateway = attachGateway(server, {
    sessions: orchestrator,
    studio,
    handle,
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
    studio,
    episodeLog,
    dataDir,
    async close() {
      gateway.close();
      // Encerra o episódio em andamento: a fala atual é interrompida (o processo dela é encerrado)
      // e o fim do episódio fica no registro, com a fala que estava em andamento.
      const phase = orchestrator.state.phase;
      if (phase === "running" || phase === "paused") orchestrator.execute({ type: "session.end" });
      orchestrator.dispose();
      await studio.dispose();
      await episodeLog.flush();
      await closeVite?.();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
