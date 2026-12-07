import type { Command } from "./orchestrator/orchestrator.ts";
import type { SessionSnapshot } from "./session/snapshot.ts";

/**
 * Protocolo WebSocket entre servidor e telas.
 *
 * Cliente → servidor: { kind: "command", requestId, command }
 * Servidor → cliente: snapshot (ao conectar e a cada mudança), ack, error.
 */

export const PROTOCOL_VERSION = 1;
export const WS_PATH = "/ws";
export const MAX_CLIENT_MESSAGE_BYTES = 4096;
/** Limite do texto bruto do tema na mensagem (o limite do tema normalizado está no reducer). */
export const MAX_RAW_TOPIC_LENGTH = 500;

export type ClientRole = "stage" | "control";

export interface CommandMessage {
  readonly kind: "command";
  readonly requestId: string;
  readonly command: Command;
}

export type ClientMessage = CommandMessage;

export type ServerMessage =
  | { readonly kind: "snapshot"; readonly protocol: typeof PROTOCOL_VERSION; readonly snapshot: SessionSnapshot }
  | { readonly kind: "ack"; readonly requestId: string }
  | {
      readonly kind: "error";
      readonly requestId: string | null;
      readonly code: string;
      readonly message: string;
    };

export type ParseResult =
  | { readonly ok: true; readonly message: ClientMessage }
  | { readonly ok: false; readonly requestId: string | null; readonly code: ProtocolErrorCode; readonly message: string };

export type ProtocolErrorCode = "too_large" | "invalid_json" | "invalid_message" | "unknown_command";

/** Campos permitidos por tipo de comando (além de "type"). */
const COMMAND_FIELDS: Readonly<Record<Command["type"], readonly string[]>> = {
  "session.configure": ["topic"],
  "session.start": [],
  "session.pause": [],
  "session.resume": [],
  "session.end": [],
  "session.reset": [],
  "host.interrupt": [],
  "host.finish": [],
  "simulation.queueHostQuestion": [],
};

const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCommandType(value: unknown): value is Command["type"] {
  return typeof value === "string" && Object.hasOwn(COMMAND_FIELDS, value);
}

/** Valida uma mensagem bruta do cliente. Nunca lança. */
export function parseClientMessage(raw: string): ParseResult {
  const bad = (code: ProtocolErrorCode, message: string, requestId: string | null = null): ParseResult => ({
    ok: false,
    code,
    message,
    requestId,
  });

  if (byteLength(raw) > MAX_CLIENT_MESSAGE_BYTES) return bad("too_large", "Mensagem excede o tamanho máximo.");

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return bad("invalid_json", "Mensagem não é JSON válido.");
  }
  if (!isRecord(data)) return bad("invalid_message", "Mensagem deve ser um objeto.");

  const requestId = typeof data.requestId === "string" && REQUEST_ID.test(data.requestId) ? data.requestId : null;
  if (data.kind !== "command") return bad("invalid_message", "Tipo de mensagem desconhecido.", requestId);
  if (requestId === null) return bad("invalid_message", "requestId ausente ou inválido.");
  for (const key of Object.keys(data)) {
    if (key !== "kind" && key !== "requestId" && key !== "command") {
      return bad("invalid_message", `Campo inesperado: ${key}`, requestId);
    }
  }

  const command = data.command;
  if (!isRecord(command)) return bad("invalid_message", "command deve ser um objeto.", requestId);
  if (!isCommandType(command.type)) return bad("unknown_command", "Comando desconhecido.", requestId);

  const allowed = COMMAND_FIELDS[command.type];
  for (const key of Object.keys(command)) {
    if (key !== "type" && !allowed.includes(key)) {
      return bad("invalid_message", `Campo inesperado em ${command.type}: ${key}`, requestId);
    }
  }

  if (command.type === "session.configure") {
    if (typeof command.topic !== "string") return bad("invalid_message", "topic deve ser texto.", requestId);
    if (command.topic.length > MAX_RAW_TOPIC_LENGTH) return bad("invalid_message", "topic longo demais.", requestId);
    return { ok: true, message: { kind: "command", requestId, command: { type: command.type, topic: command.topic } } };
  }

  return { ok: true, message: { kind: "command", requestId, command: { type: command.type } as Command } };
}

function byteLength(text: string): number {
  // Estimativa conservadora sem depender de Buffer/TextEncoder: até 3 bytes por unidade UTF-16.
  if (text.length * 3 <= MAX_CLIENT_MESSAGE_BYTES) return text.length;
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdbff ? 2 : 3;
  }
  return bytes;
}
