import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ParticipantError, type MindEvent } from "../../src/core/participants/contracts.ts";
import { ClaudeAccount } from "../../src/server/auth/claudeAccount.ts";
import { silentLogger } from "../../src/server/log.ts";
import { classifyClaudeFailure, createClaudeCodeMind, creditRisk } from "../../src/server/providers/claudeCodeMind.ts";
import { TEST_ROSTER } from "../helpers/roster.ts";

const FAKE = join(import.meta.dirname, "../fixtures/fake-claude.mjs");
let dir: string;
let report: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "podcastia-claude-"));
  report = join(dir, "relatorio.json");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** O PodcastIA recebe um ambiente com chaves de API: elas NÃO podem chegar ao processo. */
const PARENT_ENV = {
  ...process.env,
  ANTHROPIC_API_KEY: "sk-ant-proibida",
  OPENAI_API_KEY: "sk-proibida",
  // Teria precedência sobre --effort; não pode chegar ao processo.
  CLAUDE_CODE_EFFORT_LEVEL: "max",
};

function mind(scenario: string, idleTimeoutMs?: number, effort: string | null = null) {
  return createClaudeCodeMind({
    resolveExecutable: () => process.execPath,
    prefixArgs: [FAKE, report, scenario],
    model: "sonnet",
    effort,
    workRoot: join(dir, "work"),
    env: PARENT_ENV,
    log: silentLogger,
    ...(idleTimeoutMs ? { idleTimeoutMs } : {}),
  });
}

const self = TEST_ROSTER.find((p) => p.id === "ai-1")!;
async function run(scenario: string, signal = new AbortController().signal, idleTimeoutMs?: number, effort: string | null = null) {
  const events: MindEvent[] = [];
  try {
    for await (const e of mind(scenario, idleTimeoutMs, effort).generate({
      self,
      roster: TEST_ROSTER,
      topic: "Tema",
      showName: "Programa",
      conversation: [{ utteranceId: "u1", speakerId: "host", addressee: "all", text: "Bem-vindos.", interrupted: false }],
      hints: {},
      signal,
    })) {
      events.push(e);
    }
    return { events, error: null as unknown };
  } catch (error) {
    return { events, error };
  }
}

describe("Claude Code CLI — processo isolado, sem ferramentas (executável falso)", () => {
  it("chama o CLI com as opções de isolamento e lê a resposta em streaming", async () => {
    const { events, error } = await run("ok");
    expect(error).toBeNull();
    const r = JSON.parse(await readFile(report, "utf8")) as { args: string[]; stdin: string; envKeys: string[]; cwdEntries: string[] };
    const args = r.args;
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args[0]).toBe("-p");
    expect(after("--tools")).toBe("");
    expect(after("--disallowedTools")).toBe("*");
    expect(args).toContain("--strict-mcp-config");
    expect(after("--setting-sources")).toBe("local");
    expect(args).toContain("--no-session-persistence");
    expect(after("--model")).toBe("sonnet");
    expect(after("--output-format")).toBe("stream-json");
    expect(args).toContain("--include-partial-messages");
    expect(args).not.toContain("--console");
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--effort"); // sem esforço configurado: padrão do Claude Code
    // A transcrição vai pela entrada padrão, como dados citados.
    expect(r.stdin).toContain("<transcricao>");
    expect(r.stdin).toContain("Bem-vindos.");
    // Nenhuma chave de API chega ao processo; o diretório de trabalho está vazio.
    expect(r.envKeys).not.toContain("ANTHROPIC_API_KEY");
    expect(r.envKeys).not.toContain("OPENAI_API_KEY");
    expect(r.envKeys).not.toContain("CLAUDE_CODE_EFFORT_LEVEL");
    expect(r.cwdEntries).toEqual([]);

    expect(events).toContainEqual({ type: "meta", effectiveModelId: "claude-modelo-teste-5-5" });
    expect(events).toContainEqual({ type: "addressee", addressee: "ai-2" });
    expect(events.filter((e) => e.type === "segment").map((e) => (e as { text: string }).text)).toEqual([
      "Olá, esta é a primeira frase.",
      "E esta é a segunda.",
    ]);
    // O diretório temporário da fala é apagado.
    expect(await readdir(join(dir, "work"))).toEqual([]);
  });

  it("esforço configurado vai pela flag documentada --effort", async () => {
    expect((await run("ok", new AbortController().signal, undefined, "medium")).error).toBeNull();
    const { args } = JSON.parse(await readFile(report, "utf8")) as { args: string[] };
    expect(args[args.indexOf("--effort") + 1]).toBe("medium");
    expect(args.filter((a) => a === "--effort")).toHaveLength(1);
  });

  it("cota rejeitada pausa com o horário de reinício, sem comprar créditos", async () => {
    const { error } = await run("quota");
    expect(error).toBeInstanceOf(ParticipantError);
    expect(error).toMatchObject({ kind: "quota", resetsAt: 1893456000 * 1000 });
  });

  it("sinal de créditos (overage) ou limite próximo com créditos ligados pausa antes de seguir", async () => {
    for (const scenario of ["overage", "warning-credits-on"]) {
      const { events, error } = await run(scenario);
      expect(error, scenario).toBeInstanceOf(ParticipantError);
      expect((error as ParticipantError).kind).toBe("quota");
      expect((error as ParticipantError).message).toMatch(/créditos/);
      expect(events.filter((e) => e.type === "segment"), scenario).toEqual([]);
    }
    // Limite próximo com créditos DESLIGADOS: segue (a conta recusará sozinha no limite).
    expect((await run("warning-credits-off")).error).toBeNull();
  });

  it("classificação dos eventos de limite (nomes documentados em camelCase e snake_case)", () => {
    expect(creditRisk({ status: "allowed" })).toBeNull();
    expect(creditRisk({ status: "allowed_warning" })).toBeNull();
    expect(creditRisk({ status: "allowed_warning", overageEnabled: false })).toBeNull();
    expect(creditRisk({ status: "rejected" })).toMatch(/Limite/);
    expect(creditRisk({ status: "allowed", errorCode: "credits_required" })).toMatch(/Limite/);
    expect(creditRisk({ status: "allowed", rate_limit_type: "overage" })).toMatch(/créditos/);
    expect(creditRisk({ status: "allowed_warning", overage_status: "allowed" })).toMatch(/créditos/);
    expect(creditRisk({ status: "allowed", overageStatus: "allowed" })).toMatch(/créditos adicionais disponíveis/);
    expect(creditRisk({ status: "allowed", isUsingOverage: true })).toMatch(/créditos/);
    expect(creditRisk({ status: "allowed", overageStatus: "rejected" })).toBeNull();
    // Evento real (CLI 2.1.339, conta Pro com créditos desligados): segue normalmente.
    const real = {
      status: "allowed",
      resetsAt: 1796696400,
      rateLimitType: "five_hour",
      overageStatus: "rejected",
      overageDisabledReason: "org_level_disabled",
      isUsingOverage: false,
      unifiedWindows: { five_hour: { utilization: 0.73, resetsAt: 1796696400, status: "allowed" } },
    };
    expect(creditRisk(real)).toBeNull();
  });

  it("limite informado no resultado e falta de login são classificados", async () => {
    expect((await run("limit-result")).error).toMatchObject({ kind: "quota" });
    expect((await run("auth")).error).toMatchObject({ kind: "auth" });
    expect(classifyClaudeFailure("You've hit your weekly limit · resets Mon").kind).toBe("quota");
    expect(classifyClaudeFailure("Erro estranho").kind).toBe("unavailable");
  });

  it("interrupção encerra o processo da fala", async () => {
    const abort = new AbortController();
    const pending = run("hang", abort.signal);
    await new Promise((r) => setTimeout(r, 1500));
    abort.abort();
    const { error } = await pending;
    expect((error as Error).name).toBe("AbortError");
  }, 15_000);

  it("interrupção durante a preparação não chega a iniciar o CLI (nenhuma cota gasta)", async () => {
    const abort = new AbortController();
    const pending = run("hang", abort.signal, 2500);
    abort.abort(); // a fala ainda está criando o diretório temporário
    const { error } = await pending;
    expect((error as Error).name).toBe("AbortError");
    await expect(readFile(report, "utf8")).rejects.toThrow(); // o executável nunca rodou
    expect(await readdir(join(dir, "work"))).toEqual([]);
  }, 15_000);

  it("processo mudo além do tempo limite vira 'indisponível'", async () => {
    const { error } = await run("hang", new AbortController().signal, 2500);
    expect(error).toMatchObject({ kind: "unavailable" });
  }, 15_000);
});

describe("conta do Claude Code (auth status)", () => {
  function account(scenario: string, command = process.execPath) {
    return new ClaudeAccount({
      command: () => command,
      prefixArgs: [FAKE, report, scenario],
      env: PARENT_ENV,
      cwd: join(dir, "acc"),
      log: silentLogger,
    });
  }

  it("assinatura reconhecida só com authMethod claude.ai", async () => {
    expect(await account("ok").refresh()).toMatchObject({ installed: true, loggedIn: true, authMethod: "claude.ai", usingSubscription: true });
    const apiKey = await account("api-key").refresh();
    expect(apiKey).toMatchObject({ loggedIn: true, usingSubscription: false });
    expect(apiKey.message).toMatch(/não pela assinatura/);
    expect(await account("logged-out").refresh()).toMatchObject({ loggedIn: false, usingSubscription: false });
  }, 20_000);

  it("clique duplo em conectar abre um único processo de login", async () => {
    const acc = account("ok");
    await Promise.all([acc.login(), acc.login()]);
    await new Promise<void>((resolve) => {
      const off = acc.onChange(() => {
        if (!acc.state().loginInProgress) {
          off();
          resolve();
        }
      });
    });
    await acc.dispose();
    expect((await readFile(`${report}.logins`, "utf8")).trim().split("\n")).toHaveLength(1);
  }, 20_000);

  it("informa quando o Claude Code não está instalado", async () => {
    expect(await account("ok", join(dir, "nao-existe.exe")).refresh()).toMatchObject({ installed: false });
  });
});
