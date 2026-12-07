import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  MAX_CLIENT_MESSAGE_BYTES,
  parseClientMessage,
  PROTOCOL_VERSION,
  WS_PATH,
  type ClientRole,
  type Command,
  type ServerMessage,
} from "../core/protocol.ts";
import type { SessionSnapshot } from "../core/session/snapshot.ts";
import type { StudioState } from "../core/studio/state.ts";
import { isAllowedHostHeader, isAllowedOrigin } from "./security.ts";
import type { HandlerResult } from "./studio/studioService.ts";

export interface SnapshotSource {
  snapshot(): SessionSnapshot;
  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void;
}

export interface StudioSource {
  state(): StudioState;
  subscribe(listener: (state: StudioState) => void): () => void;
}

export interface GatewayOptions {
  readonly sessions: SnapshotSource;
  readonly studio: StudioSource | null;
  readonly handle: (command: Command) => Promise<HandlerResult>;
  readonly port: () => number;
  readonly log: (message: string) => void;
  /** Deixa outros handlers de upgrade (HMR do Vite) tratarem conexões que não são nossas. */
  readonly passThroughUpgrade?: (req: IncomingMessage) => boolean;
  readonly heartbeatMs?: number;
}

interface Client {
  readonly socket: WebSocket;
  readonly role: ClientRole;
  alive: boolean;
}

/** Limite de dados pendentes por cliente; acima disso o cliente é considerado travado. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

/**
 * Ponte WebSocket entre telas e servidor.
 * - Ao conectar, o cliente recebe o snapshot completo (e o /control, o estado do estúdio).
 * - Só clientes "control" enviam comandos; "stage" é somente leitura.
 * - O estado do estúdio (contas, modelos) nunca vai para o "stage" e nunca contém tokens.
 */
export function attachGateway(server: Server, options: GatewayOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES * 2 });
  const clients = new Set<Client>();

  const send = (client: Client, message: ServerMessage | string) => {
    if (client.socket.readyState !== client.socket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      options.log(`cliente ${client.role} sem ler dados; desconectando`);
      client.socket.terminate();
      return;
    }
    client.socket.send(typeof message === "string" ? message : JSON.stringify(message));
  };

  const snapshotMessage = (snapshot: SessionSnapshot) =>
    JSON.stringify({ kind: "snapshot", protocol: PROTOCOL_VERSION, snapshot } satisfies ServerMessage);
  const studioMessage = (studio: StudioState) => JSON.stringify({ kind: "studio", studio } satisfies ServerMessage);

  const unsubscribeSessions = options.sessions.subscribe((snapshot) => {
    if (clients.size === 0) return;
    const payload = snapshotMessage(snapshot);
    for (const client of clients) send(client, payload);
  });
  const unsubscribeStudio =
    options.studio?.subscribe((studio) => {
      const payload = studioMessage(studio);
      for (const client of clients) if (client.role === "control") send(client, payload);
    }) ?? (() => {});

  const reject = (socket: Duplex, status: number, reason: string) => {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://local");
    if (url.pathname !== WS_PATH) {
      if (options.passThroughUpgrade?.(req)) return;
      reject(socket, 404, "Not Found");
      return;
    }
    const port = options.port();
    if (!isAllowedHostHeader(req.headers.host, port) || !isAllowedOrigin(req.headers.origin, port)) {
      options.log(`WebSocket recusado (host=${req.headers.host ?? "-"} origin=${req.headers.origin ?? "-"})`);
      reject(socket, 403, "Forbidden");
      return;
    }
    const role = url.searchParams.get("role");
    if (role !== "stage" && role !== "control") {
      reject(socket, 400, "Bad Request");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, role));
  };

  const onConnection = (socket: WebSocket, role: ClientRole) => {
    const client: Client = { socket, role, alive: true };
    clients.add(client);
    options.log(`tela ${role} conectada (${clients.size} conexões)`);
    send(client, snapshotMessage(options.sessions.snapshot()));
    if (role === "control" && options.studio) send(client, studioMessage(options.studio.state()));

    socket.on("pong", () => {
      client.alive = true;
    });
    socket.on("message", (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        send(client, { kind: "error", requestId: null, code: "invalid_message", message: "Mensagens binárias não são aceitas." });
        return;
      }
      const parsed = parseClientMessage(rawToString(data));
      if (!parsed.ok) {
        send(client, { kind: "error", requestId: parsed.requestId, code: parsed.code, message: parsed.message });
        return;
      }
      const { requestId, command } = parsed.message;
      if (client.role !== "control") {
        send(client, { kind: "error", requestId, code: "forbidden", message: "A tela stage é somente leitura." });
        return;
      }
      options
        .handle(command)
        .then((result) => {
          if (result.ok) send(client, { kind: "ack", requestId, ...(result.result ? { result: result.result } : {}) });
          else send(client, { kind: "error", requestId, code: result.code, message: result.message });
        })
        .catch((error: unknown) => {
          options.log(`erro ao executar ${command.type}: ${(error as Error).message}`);
          send(client, { kind: "error", requestId, code: "internal", message: "Erro interno ao executar o comando." });
        });
    });
    socket.on("close", () => {
      clients.delete(client);
      options.log(`tela ${role} desconectada (${clients.size} conexões)`);
    });
    socket.on("error", (error) => options.log(`erro no WebSocket (${role}): ${error.message}`));
  };

  // Heartbeat: detecta conexões mortas (ex.: aba fechada sem encerrar a conexão).
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }, options.heartbeatMs ?? 15_000);
  heartbeat.unref();

  server.on("upgrade", onUpgrade);

  return {
    get clientCount() {
      return clients.size;
    },
    close(): void {
      clearInterval(heartbeat);
      unsubscribeSessions();
      unsubscribeStudio();
      server.off("upgrade", onUpgrade);
      for (const client of clients) client.socket.close(1001, "Servidor encerrando");
      wss.close();
    },
  };
}

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  return data.toString("utf8");
}
