import { WS_PATH, type ClientRole, type Command, type ServerMessage } from "../../core/protocol.ts";
import type { SessionSnapshot } from "../../core/session/snapshot.ts";
import type { StudioState } from "../../core/studio/state.ts";

export type ConnectionStatus = "connecting" | "open" | "reconnecting";

export type CommandOutcome =
  | { ok: true; result: Readonly<Record<string, string>> }
  | { ok: false; code: string; message: string };

interface Pending {
  resolve(outcome: CommandOutcome): void;
  timer: number;
}

/**
 * Conexão de uma tela com o servidor.
 * - Reconecta sozinha com backoff (0,5 s → 5 s).
 * - A cada (re)conexão o servidor envia o snapshot completo, então a tela
 *   se recupera sem lógica extra.
 */
export class SessionConnection {
  readonly role: ClientRole;
  snapshot: SessionSnapshot | null = null;
  /** Estado do estúdio (só chega para a tela /control). Nunca contém tokens. */
  studio: StudioState | null = null;
  /** performance.now() no recebimento do último snapshot (para extrapolar o cronômetro). */
  receivedAt = 0;
  status: ConnectionStatus = "connecting";

  #socket: WebSocket | null = null;
  #attempt = 0;
  #seq = 0;
  #pending = new Map<string, Pending>();
  #snapshotListeners = new Set<(s: SessionSnapshot) => void>();
  #studioListeners = new Set<(s: StudioState) => void>();
  #statusListeners = new Set<(s: ConnectionStatus) => void>();

  constructor(role: ClientRole) {
    this.role = role;
    this.#connect();
  }

  onSnapshot(listener: (s: SessionSnapshot) => void): void {
    this.#snapshotListeners.add(listener);
    if (this.snapshot) listener(this.snapshot);
  }

  onStudio(listener: (s: StudioState) => void): void {
    this.#studioListeners.add(listener);
    if (this.studio) listener(this.studio);
  }

  onStatus(listener: (s: ConnectionStatus) => void): void {
    this.#statusListeners.add(listener);
    listener(this.status);
  }

  /** Tempo ativo do episódio agora, extrapolado a partir do último snapshot. */
  elapsedMs(): number {
    const s = this.snapshot;
    if (!s) return 0;
    if (s.phase !== "running" || this.status !== "open") return s.elapsedMs;
    return s.elapsedMs + (performance.now() - this.receivedAt);
  }

  send(command: Command): Promise<CommandOutcome> {
    const socket = this.#socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, code: "offline", message: "Sem conexão com o servidor." });
    }
    const requestId = `c${Date.now().toString(36)}${(++this.#seq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.#pending.delete(requestId);
        resolve({ ok: false, code: "timeout", message: "O servidor não respondeu." });
      }, 30_000);
      this.#pending.set(requestId, { resolve, timer });
      socket.send(JSON.stringify({ kind: "command", requestId, command }));
    });
  }

  #setStatus(status: ConnectionStatus): void {
    this.status = status;
    for (const l of this.#statusListeners) l(status);
  }

  #connect(): void {
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${WS_PATH}?role=${this.role}`;
    const socket = new WebSocket(url);
    this.#socket = socket;

    socket.addEventListener("open", () => {
      this.#attempt = 0;
      this.#setStatus("open");
    });
    socket.addEventListener("message", (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      this.#handle(message);
    });
    socket.addEventListener("close", () => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      for (const [id, p] of this.#pending) {
        window.clearTimeout(p.timer);
        p.resolve({ ok: false, code: "offline", message: "Conexão perdida." });
        this.#pending.delete(id);
      }
      this.#setStatus("reconnecting");
      const wait = Math.min(5000, 500 * 2 ** this.#attempt++);
      window.setTimeout(() => this.#connect(), wait);
    });
  }

  #handle(message: ServerMessage): void {
    if (message.kind === "snapshot") {
      this.snapshot = message.snapshot;
      this.receivedAt = performance.now();
      for (const l of this.#snapshotListeners) l(message.snapshot);
      return;
    }
    if (message.kind === "studio") {
      this.studio = message.studio;
      for (const l of this.#studioListeners) l(message.studio);
      return;
    }
    const id = message.requestId;
    if (id === null) return;
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    window.clearTimeout(pending.timer);
    pending.resolve(
      message.kind === "ack"
        ? { ok: true, result: message.result ?? {} }
        : { ok: false, code: message.code, message: message.message },
    );
  }
}
