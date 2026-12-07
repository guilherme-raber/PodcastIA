import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../dataDir.ts";

/**
 * Cofre local de credenciais (ADR 0011).
 * - Windows: DPAPI do usuário atual (o mesmo mecanismo do Gerenciador de Credenciais),
 *   via PowerShell do próprio sistema. Só o mesmo usuário, na mesma máquina, decifra.
 * - Outros sistemas: arquivo com permissão 0600 (recomendação da documentação do Sign in with ChatGPT).
 * - Testes: memória.
 */
export interface SecretStore {
  readonly kind: "dpapi" | "file" | "memory";
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

const SAFE_NAME = /^[a-z0-9-]{1,40}$/;

function checkName(name: string): void {
  if (!SAFE_NAME.test(name)) throw new Error(`Nome de segredo inválido: ${name}`);
}

export class MemorySecretStore implements SecretStore {
  readonly kind = "memory" as const;
  readonly #values = new Map<string, string>();
  async get(name: string) {
    return this.#values.get(name) ?? null;
  }
  async set(name: string, value: string) {
    this.#values.set(name, value);
  }
  async delete(name: string) {
    this.#values.delete(name);
  }
}

export class FileSecretStore implements SecretStore {
  readonly kind = "file" as const;
  readonly #dir: string;
  constructor(dir: string) {
    this.#dir = dir;
  }
  async get(name: string) {
    checkName(name);
    try {
      return await readFile(join(this.#dir, `${name}.secret`), "utf8");
    } catch {
      return null;
    }
  }
  async set(name: string, value: string) {
    checkName(name);
    await writeFileAtomic(join(this.#dir, `${name}.secret`), value);
  }
  async delete(name: string) {
    checkName(name);
    await rm(join(this.#dir, `${name}.secret`), { force: true });
  }
}

/** Entropia adicional da aplicação (não é segredo; só separa os dados deste app). */
const ENTROPY_B64 = Buffer.from("PodcastIA/credenciais/v1", "utf8").toString("base64");

function dpapiScript(operation: "Protect" | "Unprotect"): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$inputB64 = [Console]::In.ReadToEnd().Trim()",
    "$bytes = [Convert]::FromBase64String($inputB64)",
    `$entropy = [Convert]::FromBase64String('${ENTROPY_B64}')`,
    `$out = [Security.Cryptography.ProtectedData]::${operation}($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    "[Console]::Out.Write([Convert]::ToBase64String($out))",
  ].join("; ");
}

/** Executa o PowerShell do Windows com o dado pela entrada padrão (nunca na linha de comando). */
function runPowerShell(script: string, inputB64: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    );
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(`DPAPI falhou (código ${code}): ${err.trim().slice(0, 200)}`));
    });
    child.stdin.end(inputB64);
  });
}

export class DpapiSecretStore implements SecretStore {
  readonly kind = "dpapi" as const;
  readonly #dir: string;
  constructor(dir: string) {
    this.#dir = dir;
  }
  async get(name: string) {
    checkName(name);
    let sealed: string;
    try {
      sealed = (await readFile(join(this.#dir, `${name}.dpapi`), "utf8")).trim();
    } catch {
      return null;
    }
    const plainB64 = await runPowerShell(dpapiScript("Unprotect"), sealed);
    return Buffer.from(plainB64, "base64").toString("utf8");
  }
  async set(name: string, value: string) {
    checkName(name);
    const sealed = await runPowerShell(dpapiScript("Protect"), Buffer.from(value, "utf8").toString("base64"));
    await writeFileAtomic(join(this.#dir, `${name}.dpapi`), sealed);
  }
  async delete(name: string) {
    checkName(name);
    await rm(join(this.#dir, `${name}.dpapi`), { force: true });
  }
}

export function createSecretStore(dir: string, platform: NodeJS.Platform = process.platform): SecretStore {
  return platform === "win32" ? new DpapiSecretStore(dir) : new FileSecretStore(dir);
}
