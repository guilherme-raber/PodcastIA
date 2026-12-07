import { mkdir } from "node:fs/promises";
import type { ClaudeAccountState } from "../../core/studio/state.ts";
import { redact, type Logger } from "../log.ts";
import { childEnv, killTree, resolveExecutable, spawnExecutable } from "../providers/processEnv.ts";

/**
 * Estado da conta do Claude Code oficial. O PodcastIA NUNCA lê nem guarda as credenciais do Claude:
 * login e logout são feitos pelo próprio CLI (`claude auth login|logout|status`), e as credenciais
 * ficam onde o Claude Code as guarda. Só `authMethod = "claude.ai"` é aceito (assinatura).
 * `--console` (cobrança pela API) nunca é usado.
 */

export interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ClaudeAccountOptions {
  readonly command: () => string;
  /** Argumentos antes dos do PodcastIA (só em testes, com executável falso). */
  readonly prefixArgs?: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly log: Logger;
  readonly loginTimeoutMs?: number;
}

const EMPTY: ClaudeAccountState = {
  installed: false,
  version: null,
  loggedIn: false,
  authMethod: null,
  email: null,
  usingSubscription: false,
  loginInProgress: false,
  message: null,
};

export class ClaudeAccount {
  readonly #options: ClaudeAccountOptions;
  readonly #listeners = new Set<() => void>();
  #state: ClaudeAccountState = EMPTY;
  #login: { kill: () => void } | null = null;
  #disposed = false;
  /** Cada consulta recebe um número; só a mais recente pode alterar o estado. */
  #refreshSeq = 0;
  readonly #running = new Set<Promise<unknown>>();
  readonly #children = new Set<{ kill: () => void }>();

  constructor(options: ClaudeAccountOptions) {
    this.#options = options;
  }

  state(): ClaudeAccountState {
    return this.#state;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(state: Partial<ClaudeAccountState>): void {
    this.#state = { ...this.#state, ...state };
    for (const l of this.#listeners) l();
  }

  executable(): string | null {
    return resolveExecutable(this.#options.command(), this.#options.env);
  }

  async #run(args: readonly string[], timeoutMs = 20_000): Promise<RunResult> {
    const exe = this.executable();
    if (!exe) throw new Error("Claude Code não encontrado.");
    await mkdir(this.#options.cwd, { recursive: true });
    const task = new Promise<RunResult>((resolve, reject) => {
      const child = spawnExecutable(exe, [...(this.#options.prefixArgs ?? []), ...args], {
        cwd: this.#options.cwd,
        env: childEnv(this.#options.env),
      });
      const handle = { kill: () => killTree(child) };
      this.#children.add(handle);
      child.on("close", () => this.#children.delete(handle));
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => killTree(child), timeoutMs);
      child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
      child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
      child.stdin.end();
    });
    this.#running.add(task);
    void task.finally(() => this.#running.delete(task)).catch(() => {});
    return task;
  }

  /** Encerra processos em andamento (desligamento do servidor). */
  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#login?.kill();
    for (const c of this.#children) c.kill();
    await Promise.allSettled([...this.#running]);
  }

  /** Verifica instalação e login (`claude --version` e `claude auth status`). */
  async refresh(): Promise<ClaudeAccountState> {
    if (this.#disposed) return this.#state;
    const seq = ++this.#refreshSeq;
    const current = () => seq === this.#refreshSeq && !this.#disposed;
    const loginInProgress = () => this.#login !== null;
    if (!this.executable()) {
      this.#set({ ...EMPTY, loginInProgress: loginInProgress(), message: `Claude Code não encontrado ("${this.#options.command()}"). Instale-o pelo site oficial.` });
      return this.#state;
    }
    try {
      const version = await this.#run(["--version"]);
      const status = await this.#run(["auth", "status"]);
      let info: Record<string, unknown> = {};
      try {
        info = JSON.parse(status.stdout) as Record<string, unknown>;
      } catch {
        // saída não-JSON: tratada como desconectado
      }
      if (!current()) return this.#state;
      const authMethod = typeof info.authMethod === "string" ? info.authMethod : null;
      const loggedIn = status.code === 0 && authMethod !== null && authMethod !== "none";
      const usingSubscription = loggedIn && authMethod === "claude.ai";
      const email = typeof info.email === "string" ? info.email : typeof info.emailAddress === "string" ? info.emailAddress : null;
      this.#set({
        installed: true,
        version: version.stdout.trim().split(/\s+/)[0] || null,
        loggedIn,
        authMethod,
        email,
        usingSubscription,
        message: !loggedIn
          ? "Claude Code instalado, mas sem login."
          : usingSubscription
            ? null
            : `O Claude Code está autenticado por "${authMethod}", não pela assinatura. Saia e entre com sua conta Claude.`,
      });
    } catch (error) {
      if (current()) this.#set({ ...EMPTY, installed: true, loginInProgress: loginInProgress(), message: `Não foi possível consultar o Claude Code: ${redact((error as Error).message)}` });
    }
    return this.#state;
  }

  /**
   * Inicia `claude auth login` (fluxo oficial no navegador, conta Claude).
   * Se o CLI exigir um terminal, a mensagem orienta a rodar o comando manualmente.
   */
  async login(): Promise<void> {
    if (this.#login || this.#disposed) return;
    const exe = this.executable();
    if (!exe) {
      await this.refresh();
      return;
    }
    // Reserva o login antes de qualquer espera: um clique duplo não abre dois processos.
    let cancelled = false;
    this.#login = { kill: () => (cancelled = true) };
    try {
      await mkdir(this.#options.cwd, { recursive: true });
    } catch (error) {
      this.#login = null;
      throw error;
    }
    if (cancelled || this.#disposed) {
      this.#login = null;
      return;
    }
    const child = spawnExecutable(exe, [...(this.#options.prefixArgs ?? []), "auth", "login"], {
      cwd: this.#options.cwd,
      env: childEnv(this.#options.env),
    });
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.end();
    const timer = setTimeout(() => killTree(child), this.#options.loginTimeoutMs ?? 5 * 60_000);
    this.#login = { kill: () => killTree(child) };
    this.#set({ loginInProgress: true, message: "Conclua o login da conta Claude na janela do navegador." });
    child.on("close", async (code) => {
      clearTimeout(timer);
      this.#login = null;
      this.#set({ loginInProgress: false });
      if (this.#disposed) return;
      await this.refresh();
      if (!this.#state.loggedIn) {
        this.#set({
          message:
            code === 0
              ? "Login não concluído."
              : 'Não foi possível concluir o login por aqui. Abra um terminal e rode "claude auth login".',
        });
      }
    });
    child.on("error", () => {});
  }

  async logout(): Promise<void> {
    this.#login?.kill();
    if (this.executable()) await this.#run(["auth", "logout"]).catch(() => undefined);
    await this.refresh();
  }
}
