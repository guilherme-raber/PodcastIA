import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isInside, resolveDataDir } from "../../src/server/dataDir.ts";
import { redact } from "../../src/server/log.ts";
import {
  childEnv,
  findForbiddenEnv,
  killTree,
  resolveExecutable,
  spawnExecutable,
  windowsCmdPath,
  windowsSystemExe,
} from "../../src/server/providers/processEnv.ts";
import {
  DpapiSecretStore,
  FileSecretStore,
  MemorySecretStore,
  powershellPath,
  runWithInput,
} from "../../src/server/secrets/secretStore.ts";

const temps: string[] = [];
afterEach(async () => {
  for (const d of temps.splice(0)) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
async function temp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "podcastia-sec-"));
  temps.push(d);
  return d;
}

describe("redação de credenciais nos logs", () => {
  it("mascara JWT, Bearer, parâmetros e campos de token", () => {
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJhLWZhbHNh";
    const text = [
      `id_token=${jwt}`,
      "Authorization: Bearer at-1-abcdefghijklmnop",
      "refresh_token=rt-123456&code=abc&code_verifier=xyz",
      '{"access_token":"segredo","refresh_token":"outro"}',
      "chave sk-ABCDEFGHIJKLMNOPQRST",
    ].join(" | ");
    const out = redact(text);
    for (const secret of [jwt, "at-1-abcdefghijklmnop", "rt-123456", "segredo", "outro", "sk-ABCDEFGHIJKLMNOPQRST"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("[redigido]");
  });
});

describe("variáveis de ambiente e processos filhos", () => {
  const env = {
    PATH: "/usr/bin",
    USERPROFILE: "C:\\Users\\x",
    ANTHROPIC_API_KEY: "sk-ant-x",
    anthropic_auth_token: "t",
    CLAUDE_CODE_USE_BEDROCK: "1",
    OPENAI_API_KEY: "sk-y",
    CODEX_API_KEY: "z",
    CLAUDE_CODE_OAUTH_TOKEN: "o",
    MINHA_VARIAVEL: "w",
    VAZIA: "",
  };

  it("detecta variáveis que desviariam a cobrança para a API", () => {
    expect(findForbiddenEnv(env)).toEqual([
      "ANTHROPIC_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_USE_BEDROCK",
      "CODEX_API_KEY",
      "OPENAI_API_KEY",
      "anthropic_auth_token",
    ]);
  });

  it("o processo filho recebe só a lista mínima, nunca chaves", () => {
    const child = childEnv(env);
    expect(Object.keys(child).sort()).toEqual(["NO_COLOR", "PATH", "USERPROFILE"]);
  });

  it("localiza executáveis no PATH e valida caminhos informados", async () => {
    const dir = await temp();
    const name = process.platform === "win32" ? "ferramenta.cmd" : "ferramenta";
    await writeFile(join(dir, name), "echo");
    const found = resolveExecutable("ferramenta", { PATH: dir, PATHEXT: ".EXE;.CMD" });
    expect(found).toBe(join(dir, name));
    expect(resolveExecutable(join(dir, name), {})).toBe(join(dir, name));
    expect(resolveExecutable("nao-existe", { PATH: dir })).toBeNull();
  });

  it("cmd.exe e taskkill por caminho absoluto do sistema", () => {
    expect(windowsSystemExe("cmd.exe", { SystemRoot: "D:\\Win" })).toBe("D:\\Win\\System32\\cmd.exe");
    expect(windowsSystemExe("taskkill.exe", {})).toBe("C:\\Windows\\System32\\taskkill.exe");
    expect(windowsSystemExe("cmd.exe", { SystemRoot: "Windows" })).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(windowsCmdPath({ ComSpec: "E:\\Sys\\cmd.exe" })).toBe("E:\\Sys\\cmd.exe");
    expect(windowsCmdPath({ ComSpec: "cmd.exe", SystemRoot: "D:\\Win" })).toBe("D:\\Win\\System32\\cmd.exe");
    expect(windowsCmdPath({ ComSpec: "\\\\servidor\\c\\cmd.exe" })).toBe("C:\\Windows\\System32\\cmd.exe");
  });

  it.runIf(process.platform === "win32")("scripts .cmd usam o cmd.exe do sistema, nunca um cmd.exe achado no PATH", async () => {
    const dir = await temp();
    const script = join(dir, "ola.cmd");
    await writeFile(script, "@echo ola\r\n");
    // Um "cmd.exe" plantado numa pasta do PATH (aqui, uma cópia do hostname.exe) não pode ser usado.
    await copyFile(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "hostname.exe"), join(dir, "cmd.exe"));
    const child = spawnExecutable(script, [], { cwd: dir, env: { PATH: dir } });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    expect(code).toBe(0);
    expect(out.trim()).toBe("ola");
  });

  it("killTree não bloqueia e encerra o processo", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    await new Promise<void>((r) => child.once("spawn", () => r()));
    const exited = new Promise<void>((r) => child.once("exit", () => r()));
    killTree(child);
    if (process.platform === "win32") {
      // Com taskkill síncrono o processo já estaria morto aqui; o novo killTree só dispara o encerramento.
      expect(() => process.kill(child.pid!, 0)).not.toThrow();
    }
    await exited;
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  }, 15_000);
});

describe("pasta de dados fora do projeto", () => {
  it("usa a pasta do usuário e detecta caminhos dentro do projeto", () => {
    expect(resolveDataDir({ LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local" }, "win32")).toMatch(/PodcastIA$/);
    expect(resolveDataDir({}, "linux", "/home/x")).toBe(join("/home/x", ".local", "share", "podcastia"));
    expect(isInside("/proj/sub/dados", "/proj")).toBe(true);
    expect(isInside("/outro", "/proj")).toBe(false);
  });

  it("nome começando com '..' dentro do projeto conta como dentro", () => {
    expect(isInside("/proj/..dados", "/proj")).toBe(true);
    expect(isInside("/proj/../dados", "/proj")).toBe(false);
  });

  it("segue junções/links simbólicos até o destino real", async () => {
    const root = await temp();
    const project = join(root, "projeto");
    await mkdir(join(project, "sub"), { recursive: true });
    const link = join(root, "atalho");
    await symlink(join(project, "sub"), link, "junction");
    expect(isInside(link, project)).toBe(true);
    expect(isInside(join(link, "ainda-nao-existe"), project)).toBe(true);
  });
});

describe("cofre de credenciais", () => {
  it("memória: ida e volta", async () => {
    const s = new MemorySecretStore();
    await s.set("chatgpt-tokens", "valor");
    expect(await s.get("chatgpt-tokens")).toBe("valor");
    await s.delete("chatgpt-tokens");
    expect(await s.get("chatgpt-tokens")).toBeNull();
  });

  it("arquivo: permissão só do dono (Unix) e nomes validados", async () => {
    const dir = await temp();
    const s = new FileSecretStore(dir);
    await s.set("chatgpt-tokens", "valor");
    expect(await s.get("chatgpt-tokens")).toBe("valor");
    if (process.platform !== "win32") {
      expect((await stat(join(dir, "chatgpt-tokens.secret"))).mode & 0o777).toBe(0o600);
    }
    await expect(s.set("../fuga", "x")).rejects.toThrow();
  });

  it.runIf(process.platform === "win32")("DPAPI: cifrado no disco e legível só por este usuário", async () => {
    const dir = await temp();
    const s = new DpapiSecretStore(dir);
    await s.set("teste", "segredo-ção-123");
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(join(dir, "teste.dpapi"), "utf8")).not.toContain("segredo");
    expect(await s.get("teste")).toBe("segredo-ção-123");
  }, 30_000);

  it("DPAPI usa o PowerShell do sistema por caminho absoluto", () => {
    expect(powershellPath({ SystemRoot: "D:\\Win" })).toBe("D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(powershellPath({})).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  });

  it("processo auxiliar travado é encerrado após o tempo-limite", async () => {
    const started = Date.now();
    await expect(runWithInput(process.execPath, ["-e", "setInterval(() => {}, 1000)"], "", 300)).rejects.toThrow(/tempo-limite/);
    expect(Date.now() - started).toBeLessThan(5000);
    await expect(runWithInput(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], "abc", 10_000)).resolves.toBe("abc");
  }, 15_000);
});
