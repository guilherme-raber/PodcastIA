import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { ParticipantProfile } from "../../core/participants/roster.ts";
import type { RuntimeEvent, SessionCommand } from "../../core/session/events.ts";
import { activeElapsedMs, findUtterance, type SessionState, type Utterance } from "../../core/session/types.ts";
import { ensureDir, writeFileAtomic } from "../dataDir.ts";
import type { Logger } from "../log.ts";

/**
 * Registro mínimo da sessão (subconjunto do pacote do episódio, ADR 0006), gravado na pasta de dados:
 * `episodes/<id>/manifest.json` (cópia imutável da identidade) e `events.jsonl`.
 * Contém a transcrição; nunca contém credenciais.
 */
export class EpisodeLog {
  readonly #root: string;
  readonly #log: Logger;
  readonly #now: () => number;
  #dir: string | null = null;
  #chain: Promise<void> = Promise.resolve();

  constructor(dataDir: string, log: Logger, now: () => number = Date.now) {
    this.#root = join(dataDir, "episodes");
    this.#log = log;
    this.#now = now;
  }

  get currentDir(): string | null {
    return this.#dir;
  }

  /** Aguarda as escritas pendentes (testes e encerramento). */
  flush(): Promise<void> {
    return this.#chain;
  }

  record(event: SessionCommand | RuntimeEvent, state: SessionState, roster: readonly ParticipantProfile[], showName: string, clockNow: number): void {
    if (event.type === "session.start") {
      const stamp = new Date(this.#now()).toISOString().replace(/[:.]/g, "-");
      const id = `${stamp}-${randomUUID().slice(0, 8)}`;
      const dir = join(this.#root, id);
      this.#dir = dir;
      const manifest = {
        formatVersion: 1,
        episodeId: id,
        createdAt: new Date(this.#now()).toISOString(),
        showName,
        topic: state.topic,
        // Cópia imutável da identidade (ADR 0009): renders futuros usam isto, não a configuração atual.
        participants: roster.map((p) => ({
          id: p.id,
          role: p.role,
          displayName: p.name,
          provider: p.provider,
          providerKind: p.providerKind,
          requestedModelId: p.modelId,
          simulated: p.simulated,
          accent: p.accent,
        })),
      };
      this.#enqueue(async () => {
        await ensureDir(dir);
        await writeFileAtomic(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
      });
    }
    if (!this.#dir) return;

    const at = activeElapsedMs(state, clockNow);
    let payload: Record<string, unknown> | null = null;
    switch (event.type) {
      case "utterance.complete":
      case "utterance.failed":
        payload = { utterance: compact(findUtterance(state, event.utteranceId)) };
        break;
      case "host.finish":
        payload = { utterance: compact(state.utterances.filter((u) => u.speakerId === "host").at(-1)) };
        break;
      case "host.interrupt":
        payload = { interrupted: compact(state.utterances.at(-2)) };
        break;
      case "session.autoPause":
        payload = { notice: event.notice };
        break;
      case "session.start":
      case "session.pause":
      case "session.resume":
      case "session.end":
        payload = {};
        break;
      default:
        return;
    }
    const line = `${JSON.stringify({ type: event.type, atMs: Math.round(at), wallClock: new Date(this.#now()).toISOString(), ...payload })}\n`;
    const dir = this.#dir;
    this.#enqueue(() => appendFile(join(dir, "events.jsonl"), line, { encoding: "utf8", mode: 0o600 }));
    if (event.type === "session.end") this.#dir = null;
  }

  #enqueue(task: () => Promise<void>): void {
    this.#chain = this.#chain.then(task).catch((error: unknown) => this.#log(`falha ao gravar o registro do episódio: ${(error as Error).message}`));
  }
}

function compact(u: Utterance | undefined): Record<string, unknown> | null {
  if (!u) return null;
  return {
    id: u.id,
    speakerId: u.speakerId,
    addressee: u.addressee,
    status: u.status,
    text: u.presentedText,
    requestedModelId: u.requestedModelId,
    effectiveModelId: u.effectiveModelId,
    failureReason: u.failureReason,
    startedAtMs: Math.round(u.startedAtMs),
    endedAtMs: u.endedAtMs === null ? null : Math.round(u.endedAtMs),
  };
}
