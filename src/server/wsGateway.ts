import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { Orchestrator } from "../core/orchestrator/orchestrator.ts";
import {
  MAX_CLIENT_MESSAGE_BYTES,
  parseClientMessage,
  PROTOCOL_VERSION,
  WS_PATH,
  type ClientRole,
  type ServerMessage,
} from "../core/protocol.ts";
import type { SessionSnapshot } from "../core/session/snapshot.ts";
import { isAllowedHostHeader, isAllowedOrigin } from "./security.ts";

export interface GatewayOptions {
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
 * Ponte WebSocket entre telas e orquestrador.
 * - Ao conectar, o cliente recebe o snapshot completo (é assim que a reconexão recupera o estado).
 * - Cada mudança de estado é transmitida a todos os clientes.
 * - Só clientes "control" podem enviar comandos; "stage" é somente leitura.
 */
export function attachGateway(server: Server, orchestrator: Orchestrator, options: GatewayOptions) {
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

  const unsubscribe = orchestrator.subscribe((snapshot) => {
    if (clients.size === 0) return;
    const payload = snapshotMessage(snapshot);
    for (const client of clients) send(client, payload);
  });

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
    send(client, snapshotMessage(orchestrator.snapshot()));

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
      const result = orchestrator.execute(command);
      if (result.ok) send(client, { kind: "ack", requestId });
      else send(client, { kind: "error", requestId, code: result.code, message: result.message });
    });
    socket.on("close", () => {
      clients.delete(client);
      options.log(`tela ${role} desconectada (${clients.size} conexões)`);
    });
    socket.on("error", (error) => options.log(`erro no WebSocket (${role}): ${error.message}`));
  };

  // Heartbeat: detecta conexões mortas (ex.: OBS fechado sem encerrar a conexão).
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
      unsubscribe();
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
