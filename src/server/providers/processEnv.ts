import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";

/**
 * Isolamento dos processos dos participantes (ADR 0012).
 *
 * - Variáveis que fariam um CLI cobrar pela API em vez da assinatura são PROIBIDAS:
 *   o PodcastIA bloqueia o episódio se elas existirem e nunca as repassa aos processos filhos.
 * - Os processos filhos recebem só uma lista mínima de variáveis permitidas.
 */

export const FORBIDDEN_ENV: readonly RegExp[] = [
  /^ANTHROPIC_API_KEY$/i,
  /^ANTHROPIC_AUTH_TOKEN$/i,
  /^ANTHROPIC_BASE_URL$/i,
  /^CLAUDE_CODE_USE_[A-Z_]+$/i,
  /^CLAUDE_CODE_OAUTH_TOKEN$/i,
  /^AWS_BEARER_TOKEN_BEDROCK$/i,
  /^OPENAI_API_KEY$/i,
  /^CODEX_API_KEY$/i,
];

export function findForbiddenEnv(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(env)
    .filter((key) => env[key] && FORBIDDEN_ENV.some((re) => re.test(key)))
    .sort();
}

const ALLOWED_ENV = new Set(
  [
    "PATH",
    "PATHEXT",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "USERNAME",
    "USER",
    "LOGNAME",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS",
    "SHELL",
    "CLAUDE_CONFIG_DIR",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
  ].map((k) => k.toUpperCase()),
);

/** Ambiente mínimo para um processo filho, sem nenhuma credencial de API. */
export function childEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (!ALLOWED_ENV.has(key.toUpperCase())) continue;
    if (FORBIDDEN_ENV.some((re) => re.test(key))) continue;
    out[key] = value;
  }
  out.NO_COLOR = "1";
  return out;
}

/** Localiza um executável no PATH (com PATHEXT no Windows) ou valida um caminho informado. */
export function resolveExecutable(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const exts =
    platform === "win32"
      ? (env.PATHEXT ?? env.Pathext ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((e) => e.toLowerCase())
      : [""];
  const candidates = (base: string) =>
    platform === "win32" && extname(base) ? [base] : exts.map((ext) => `${base}${ext}`);
  const isFile = (p: string) => {
    try {
      return existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    return candidates(command).find(isFile) ?? null;
  }
  const pathValue = env.PATH ?? env.Path ?? "";
  for (const dir of pathValue.split(delimiter).filter(Boolean)) {
    const found = candidates(join(dir, command)).find(isFile);
    if (found) return found;
  }
  return null;
}

/** Aspas para cmd.exe; os argumentos usados pelo PodcastIA são todos controlados por ele. */
function quoteForCmd(arg: string): string {
  if (/[%!^\r\n]/.test(arg)) throw new Error("Argumento com caractere não permitido para cmd.exe.");
  return `"${arg.replace(/"/g, '""')}"`;
}

export interface SpawnOptions {
  readonly cwd: string;
  readonly env: Record<string, string>;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Caminho local absoluto com letra de unidade (exclui UNC e caminhos relativos). */
const DRIVE_ABSOLUTE = /^[A-Za-z]:\\/;

/**
 * Executável do sistema por caminho absoluto (`%SystemRoot%\System32\<nome>`). Nomes soltos seriam
 * procurados no PATH, onde um executável plantado com o mesmo nome poderia ser usado.
 */
export function windowsSystemExe(name: string, env: Env = process.env): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  const systemRoot = root && DRIVE_ABSOLUTE.test(root) ? root.replace(/\\+$/, "") : "C:\\Windows";
  return `${systemRoot}\\System32\\${name}`;
}

/** cmd.exe do sistema: `ComSpec` se for um caminho local absoluto; senão `%SystemRoot%\System32\cmd.exe`. */
export function windowsCmdPath(env: Env = process.env): string {
  const comSpec = env.ComSpec ?? env.COMSPEC;
  return comSpec && DRIVE_ABSOLUTE.test(comSpec) ? comSpec : windowsSystemExe("cmd.exe", env);
}

/** Inicia um executável; scripts .cmd/.bat no Windows passam pelo cmd.exe com aspas seguras. */
export function spawnExecutable(executable: string, args: readonly string[], options: SpawnOptions): ChildProcessWithoutNullStreams {
  const ext = extname(executable).toLowerCase();
  if (process.platform === "win32" && (ext === ".cmd" || ext === ".bat")) {
    const line = [executable, ...args].map(quoteForCmd).join(" ");
    // O caminho do cmd.exe vem do ambiente do próprio servidor, não do ambiente repassado ao filho.
    return spawn(windowsCmdPath(), ["/d", "/s", "/c", `"${line}"`], {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }
  return spawn(executable, [...args], { cwd: options.cwd, env: options.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
}

/**
 * Encerra o processo e seus filhos (no Windows, o cmd.exe e o CLI que ele iniciou).
 * Não bloqueia: no Windows dispara o taskkill do sistema e retorna; se o taskkill não puder
 * ser iniciado ou falhar, encerra ao menos o processo direto.
 */
export function killTree(child: { pid?: number | undefined; kill: (signal?: NodeJS.Signals) => boolean; exitCode: number | null }): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform !== "win32") {
    child.kill("SIGTERM");
    return;
  }
  const fallback = () => {
    try {
      if (child.exitCode === null) child.kill();
    } catch {
      // melhor esforço
    }
  };
  try {
    const killer = spawn(windowsSystemExe("taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.on("error", fallback);
    killer.on("exit", (code) => {
      if (code !== 0) fallback();
    });
  } catch {
    fallback();
  }
}
