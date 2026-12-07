import { randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { PlayedClip } from "../../core/participants/audioVoice.ts";
import type { ParticipantProfile } from "../../core/participants/roster.ts";
import type { RuntimeEvent, SessionCommand } from "../../core/session/events.ts";
import { activeElapsedMs, findUtterance, isActiveStatus, type SessionState, type Utterance } from "../../core/session/types.ts";
import { ensureDir, writeFileAtomic } from "../dataDir.ts";
import type { Logger } from "../log.ts";
import { buildEpisodePackage } from "./episodePackage.ts";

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
  /** Falas já gravadas no episódio atual: cada fala encerrada é gravada exatamente uma vez. */
  #logged = new Set<string>();
  /** Pasta do último episódio: clipes cortados no encerramento chegam depois do fim. */
  #lastDir: string | null = null;
  #clipSeq = 0;
  #finalizing: Promise<void> = Promise.resolve();

  constructor(dataDir: string, log: Logger, now: () => number = Date.now) {
    this.#root = join(dataDir, "episodes");
    this.#log = log;
    this.#now = now;
  }

  get currentDir(): string | null {
    return this.#dir;
  }

  /** Aguarda as escritas pendentes e a montagem do pacote (testes e encerramento). */
  async flush(): Promise<void> {
    await this.#chain;
    await this.#finalizing;
    await this.#chain;
  }

  /**
   * Clipe de voz efetivamente tocado (PoC-4): copiado para `clips/` e anotado em `events.jsonl`
   * com início, duração e corte no tempo do episódio. O arquivo temporário é apagado.
   */
  recordClip(participantId: string, clip: PlayedClip): void {
    const dir = this.#dir ?? this.#lastDir;
    if (!dir || !clip.file) return;
    const name = `clips/${String(++this.#clipSeq).padStart(4, "0")}-${participantId}.wav`;
    const line = `${JSON.stringify({
      type: "audio.clip",
      participantId,
      file: name,
      text: clip.text,
      startMs: Math.round(clip.startMs),
      durationMs: Math.round(clip.durationMs),
      cutAtMs: clip.cutAtMs === null ? null : Math.round(clip.cutAtMs),
      sampleRate: clip.sampleRate,
      wallClock: new Date(this.#now()).toISOString(),
    })}\n`;
    this.#enqueue(async () => {
      await mkdir(join(dir, "clips"), { recursive: true });
      await copyFile(clip.file, join(dir, name));
      await rm(clip.file, { force: true });
      await appendFile(join(dir, "events.jsonl"), line, { encoding: "utf8", mode: 0o600 });
    });
  }

  record(event: SessionCommand | RuntimeEvent, state: SessionState, roster: readonly ParticipantProfile[], showName: string, clockNow: number): void {
    if (event.type === "session.start") {
      const stamp = new Date(this.#now()).toISOString().replace(/[:.]/g, "-");
      const id = `${stamp}-${randomUUID().slice(0, 8)}`;
      const dir = join(this.#root, id);
      this.#dir = dir;
      this.#lastDir = dir;
      this.#clipSeq = 0;
      this.#logged = new Set();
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
          requestedEffort: p.effort,
          voiceId: p.voiceId,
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
        payload = { utterance: this.#take(findUtterance(state, event.utteranceId)) };
        break;
      case "host.finish":
        payload = { utterance: this.#take(state.utterances.filter((u) => u.speakerId === "host").at(-1)) };
        break;
      // A tomada de palavra e o encerramento fecham a fala em andamento (interrompida, cancelada
      // ou concluída): ela é gravada aqui, junto com qualquer outra fala encerrada ainda não gravada.
      case "host.interrupt":
      case "session.end":
        payload = { closed: this.#takeClosed(state) };
        break;
      case "session.autoPause":
        payload = { notice: event.notice };
        break;
      case "session.start":
      case "session.pause":
      case "session.resume":
        payload = {};
        break;
      default:
        return;
    }
    const line = `${JSON.stringify({ type: event.type, atMs: Math.round(at), wallClock: new Date(this.#now()).toISOString(), ...payload })}\n`;
    const dir = this.#dir;
    this.#enqueue(() => appendFile(join(dir, "events.jsonl"), line, { encoding: "utf8", mode: 0o600 }));
    if (event.type === "session.end") {
      this.#dir = null;
      // Espera os clipes cortados no próprio encerramento e monta faixas, mix e legendas.
      this.#finalizing = new Promise<void>((resolve) => setTimeout(resolve, 400)).then(
        () =>
          new Promise<void>((resolve) => {
            this.#enqueue(async () => {
              const hasClips = this.#clipSeq > 0;
              if (!hasClips) return;
              const summary = await buildEpisodePackage(dir);
              this.#log(`pacote do episódio montado: ${summary.clips} clipes, ${Math.round(summary.durationMs / 1000)} s, ${summary.cues} legendas`);
            });
            void this.#chain.then(resolve);
          }),
      );
    }
  }

  #take(u: Utterance | undefined): Record<string, unknown> | null {
    if (u) this.#logged.add(u.id);
    return compact(u);
  }

  #takeClosed(state: SessionState): Array<Record<string, unknown> | null> {
    return state.utterances.filter((u) => !isActiveStatus(u.status) && !this.#logged.has(u.id)).map((u) => this.#take(u));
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
    requestedEffort: u.requestedEffort,
    effectiveEffort: u.effectiveEffort,
    failureReason: u.failureReason,
    startedAtMs: Math.round(u.startedAtMs),
    endedAtMs: u.endedAtMs === null ? null : Math.round(u.endedAtMs),
  };
}
