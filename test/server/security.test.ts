import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isInside, resolveDataDir } from "../../src/server/dataDir.ts";
import { redact } from "../../src/server/log.ts";
import { childEnv, findForbiddenEnv, resolveExecutable } from "../../src/server/providers/processEnv.ts";
import { DpapiSecretStore, FileSecretStore, MemorySecretStore } from "../../src/server/secrets/secretStore.ts";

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
});

describe("pasta de dados fora do projeto", () => {
  it("usa a pasta do usuário e detecta caminhos dentro do projeto", () => {
    expect(resolveDataDir({ LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local" }, "win32")).toMatch(/PodcastIA$/);
    expect(resolveDataDir({}, "linux", "/home/x")).toBe(join("/home/x", ".local", "share", "podcastia"));
    expect(isInside("/proj/sub/dados", "/proj")).toBe(true);
    expect(isInside("/outro", "/proj")).toBe(false);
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
});
