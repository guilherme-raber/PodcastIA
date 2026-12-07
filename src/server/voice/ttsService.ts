import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { SynthesizedClip } from "../../core/participants/audioVoice.ts";
import type { VoiceConfig } from "../../core/studio/config.ts";
import { redact, type Logger } from "../log.ts";
import { childEnv, killTree, spawnExecutable } from "../providers/processEnv.ts";

/**
 * Processo local de síntese de voz (tools/tts/worker.py), mantido vivo com os modelos carregados.
 * Totalmente offline. Roda no ambiente Python isolado da pasta de dados (`tools/venv-tts`), com
 * ambiente filtrado e `-I` (não carrega código da pasta atual nem do usuário).
 */

export interface TtsPaths {
  readonly python: string;
  /** Argumentos do interpretador antes do worker (padrão: `-I`, modo isolado do Python). */
  readonly pythonArgs?: readonly string[];
  readonly worker: string;
  readonly voicesDir: string;
  readonly workDir: string;
}

export function defaultTtsPaths(dataDir: string, projectRoot: string): TtsPaths {
  const tools = join(dataDir, "tools");
  return {
    python: process.platform === "win32" ? join(tools, "venv-tts", "Scripts", "python.exe") : join(tools, "venv-tts", "bin", "python"),
    worker: join(projectRoot, "tools", "tts", "worker.py"),
    voicesDir: join(tools, "voices"),
    workDir: join(dataDir, "work", "tts"),
  };
}

interface Pending {
  resolve(clip: SynthesizedClip): void;
  reject(error: Error): void;
}

export class TtsService {
  readonly #paths: TtsPaths;
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #log: Logger;
  #proc: ReturnType<typeof spawnExecutable> | null = null;
  #ready: Promise<void> | null = null;
  #pending = new Map<string, Pending>();
  #seq = 0;
  #disposed = false;

  constructor(paths: TtsPaths, env: Readonly<Record<string, string | undefined>>, log: Logger) {
    this.#paths = paths;
    this.#env = env;
    this.#log = log;
  }

  /** Python, worker e vozes presentes (não garante que cada voz exista). */
  available(): boolean {
    return existsSync(this.#paths.python) && existsSync(this.#paths.worker) && existsSync(this.#paths.voicesDir);
  }

  async synthesize(voice: VoiceConfig, text: string): Promise<SynthesizedClip> {
    if (this.#disposed) throw new Error("Serviço de voz encerrado.");
    await this.#start();
    const proc = this.#proc;
    if (!proc) throw new Error("Processo de voz indisponível.");
    const id = `t${++this.#seq}`;
    const out = join(this.#paths.workDir, `${Date.now()}-${id}.wav`);
    const request = { id, engine: voice.engine, voice: voice.voice, speed: voice.speed, text, out };
    return new Promise<SynthesizedClip>((resolve, reject) => {
      this.#pending.set(id, {
        resolve: (clip) => resolve({ ...clip, file: out }),
        reject,
      });
      proc.stdin.write(`${JSON.stringify(request)}\n`, "utf8");
    });
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    const proc = this.#proc;
    this.#proc = null;
    this.#failAll(new Error("Serviço de voz encerrado."));
    if (proc) killTree(proc);
  }

  #start(): Promise<void> {
    if (this.#ready && this.#proc) return this.#ready;
    if (!this.available()) return Promise.reject(new Error("Voz local não instalada (tools/venv-tts e tools/voices na pasta de dados)."));
    this.#ready = (async () => {
      await mkdir(this.#paths.workDir, { recursive: true });
      const env = { ...childEnv(this.#env), PYTHONIOENCODING: "utf-8", PYTHONNOUSERSITE: "1" };
      const proc = spawnExecutable(this.#paths.python, [...(this.#paths.pythonArgs ?? ["-I"]), this.#paths.worker, "--voices-dir", this.#paths.voicesDir], {
        cwd: this.#paths.workDir,
        env,
      });
      this.#proc = proc;
      let stderr = "";
      proc.stderr.setEncoding("utf8").on("data", (d: string) => {
        stderr = (stderr + d).slice(-2000);
      });
      await new Promise<void>((resolve, reject) => {
        const lines = createInterface({ input: proc.stdout });
        let ready = false;
        lines.on("line", (line) => {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(line) as Record<string, unknown>;
          } catch {
            return;
          }
          if (msg.ready === true && !ready) {
            ready = true;
            resolve();
            return;
          }
          const p = typeof msg.id === "string" ? this.#pending.get(msg.id) : undefined;
          if (!p) return;
          this.#pending.delete(msg.id as string);
          if (msg.ok === true) {
            p.resolve({ file: "", durationMs: Number(msg.durationMs), sampleRate: Number(msg.sampleRate) });
          } else p.reject(new Error(`Síntese falhou: ${String(msg.error)}`));
        });
        proc.on("error", (error) => reject(new Error(`Não foi possível iniciar a voz local: ${error.message}`)));
        proc.on("close", (code) => {
          if (this.#proc === proc) this.#proc = null;
          this.#ready = null;
          const error = new Error(`Processo de voz terminou (código ${code}). ${redact(stderr).slice(-300)}`);
          if (!ready) reject(error);
          this.#failAll(error);
          if (!this.#disposed) this.#log(error.message);
        });
      });
      this.#log("voz local pronta (Piper/Kokoro, processo separado)");
    })();
    this.#ready.catch(() => {
      this.#ready = null;
    });
    return this.#ready;
  }

  #failAll(error: Error): void {
    for (const p of this.#pending.values()) p.reject(error);
    this.#pending.clear();
  }
}
