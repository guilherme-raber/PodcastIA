import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ParticipantError, type MindEvent } from "../../src/core/participants/contracts.ts";
import { ChatGptAuth, modelOptionFromCatalog } from "../../src/server/auth/chatgptAuth.ts";
import { silentLogger } from "../../src/server/log.ts";
import { createChatGptPlanMind } from "../../src/server/providers/chatgptPlanMind.ts";
import { MemorySecretStore } from "../../src/server/secrets/secretStore.ts";
import { FakeOpenAI } from "../helpers/fakeOpenAI.ts";
import { TEST_ROSTER } from "../helpers/roster.ts";

const REDIRECT = "http://127.0.0.1:5180/auth/callback";
let fake: FakeOpenAI;
let dataDir: string;
let secrets: MemorySecretStore;
let now: number;

beforeEach(async () => {
  fake = new FakeOpenAI();
  await fake.start();
  dataDir = await mkdtemp(join(tmpdir(), "podcastia-gpt-"));
  secrets = new MemorySecretStore();
  now = Date.now();
});
afterEach(async () => {
  await fake.stop();
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function newAuth() {
  return new ChatGptAuth({ dataDir, secrets, log: silentLogger, endpoints: fake.endpoints, now: () => now });
}

async function connect(auth: ChatGptAuth) {
  await auth.init();
  const url = await auth.begin(REDIRECT);
  const back = new URL(fake.authorize(url));
  return auth.handleCallback(back.searchParams);
}

describe("Sign in with ChatGPT — login oficial (servidor falso)", () => {
  it("monta a autorização documentada, sem tokens na URL", async () => {
    const auth = newAuth();
    await auth.init();
    const url = new URL(await auth.begin(REDIRECT));
    const p = url.searchParams;
    expect(url.pathname).toBe("/api/accounts/authorize");
    expect(p.get("client_id")).toBe("dynamic_agent_client");
    expect(p.get("agent_name_hint")).toBe("PodcastIA");
    expect(p.get("response_type")).toBe("code");
    expect(p.get("redirect_uri")).toBe(REDIRECT);
    expect(p.get("scope")).toBe("openid profile email offline_access resource.invoke chatgpt.tokens.use.direct");
    expect(p.get("resource")).toBe(fake.endpoints.apiBase);
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("ext_agent_host_id")).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(p.has("id_token_hint")).toBe(false);
    await expect(auth.begin("http://localhost:5180/auth/callback")).rejects.toThrow();
  });

  it("conecta, valida o ID token e guarda tokens só no cofre", async () => {
    const auth = newAuth();
    const result = await connect(auth);
    expect(result.ok).toBe(true);
    expect(auth.state()).toMatchObject({ connection: "connected", email: "pessoa@exemplo.com", planUsageEnabled: true });
    // PKCE: o verificador enviado confere com o desafio da autorização.
    const exchange = fake.tokenRequests.find((r) => r.grant_type === "authorization_code")!;
    expect(createHash("sha256").update(exchange.code_verifier!).digest("base64url")).toBe(fake.authorizeParams!.get("code_challenge"));
    expect(exchange.client_id).toBe("oaiapp_teste");
    // Na pasta de dados só há identificadores não secretos; tokens ficam no cofre.
    for (const file of await readdir(dataDir)) {
      const text = await readFile(join(dataDir, file), "utf8");
      expect(text).not.toMatch(/at-\d|rt-\d|eyJ/);
    }
    expect(await secrets.get("chatgpt-tokens")).toMatch(/at-\d/);
    expect(await auth.getAccessToken()).toMatch(/^at-/);
  });

  it("reconexão usa o client_id emitido e login_hint, sem agent_name_hint", async () => {
    const auth = newAuth();
    await connect(auth);
    const url = new URL(await auth.begin(REDIRECT));
    expect(url.searchParams.get("client_id")).toBe("oaiapp_teste");
    expect(url.searchParams.get("login_hint")).toBe("pessoa@exemplo.com");
    expect(url.searchParams.has("agent_name_hint")).toBe(false);
  });

  it.each([
    ["state diferente", (q: URLSearchParams) => q.set("state", "outro")],
    ["acesso negado", (q: URLSearchParams) => q.set("error", "access_denied")],
  ])("recusa retorno com %s", async (_name, tamper) => {
    const auth = newAuth();
    await auth.init();
    const back = new URL(fake.authorize(await auth.begin(REDIRECT)));
    tamper(back.searchParams);
    expect((await auth.handleCallback(back.searchParams)).ok).toBe(false);
    expect(auth.state().connection).not.toBe("connected");
  });

  it("recusa nonce errado e registro sem client_id", async () => {
    fake.wrongNonce = true;
    expect((await connect(newAuth())).message).toMatch(/Nonce/);
    fake.wrongNonce = false;
    fake.omitClientIdOnCallback = true;
    expect((await connect(newAuth())).message).toMatch(/client_id/);
  });

  it("sem a permissão do plano: conectado, mas sem uso do plano", async () => {
    fake.grantedScope = "openid profile email offline_access";
    const auth = newAuth();
    await connect(auth);
    expect(auth.state()).toMatchObject({ connection: "connected", planUsageEnabled: false });
    await expect(auth.getAccessToken()).rejects.toMatchObject({ kind: "auth" });
  });

  it("renova perto da expiração, uma vez só mesmo com chamadas simultâneas", async () => {
    const auth = newAuth();
    await connect(auth);
    now += 3600_000 - 60_000; // falta 1 min
    const tokens = await Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken()]);
    expect(new Set(tokens).size).toBe(1);
    expect(fake.tokenRequests.filter((r) => r.grant_type === "refresh_token")).toHaveLength(1);
  });

  it("renovação recusada limpa os tokens e pede novo login", async () => {
    const auth = newAuth();
    await connect(auth);
    fake.refreshFails = true;
    now += 3600_000;
    await expect(auth.getAccessToken()).rejects.toMatchObject({ kind: "auth" });
    expect(auth.state().connection).toBe("disconnected");
    expect(await secrets.get("chatgpt-tokens")).toBeNull();
  });

  it("desconectar revoga a sessão renovável e apaga os tokens", async () => {
    const auth = newAuth();
    await connect(auth);
    expect(await auth.disconnect()).toEqual({ revoked: true });
    expect(fake.revocations[0]).toMatchObject({ token_type_hint: "refresh_token", client_id: "oaiapp_teste" });
    expect(await secrets.get("chatgpt-tokens")).toBeNull();
  });

  it("desconectar durante uma renovação em andamento não ressuscita os tokens", async () => {
    const auth = newAuth();
    await connect(auth);
    now += 3600_000 - 60_000;
    const gate = fake.blockNextRefresh();
    const pending = auth.getAccessToken();
    pending.catch(() => {}); // evita rejeição não tratada antes do expect
    await gate.arrived;
    await auth.disconnect();
    gate.release();
    await expect(pending).rejects.toMatchObject({ kind: "auth" });
    await expect(auth.getAccessToken()).rejects.toMatchObject({ kind: "auth" });
    expect(await secrets.get("chatgpt-tokens")).toBeNull();
    expect(auth.state().connection).toBe("disconnected");
  });

  it("falha ao gravar no cofre não deixa a memória à frente do disco", async () => {
    const auth = newAuth();
    await connect(auth);
    const onDisk = await secrets.get("chatgpt-tokens");
    now += 3600_000 - 60_000;
    const originalSet = secrets.set.bind(secrets);
    secrets.set = async () => {
      throw new Error("DPAPI indisponível");
    };
    await expect(auth.getAccessToken()).rejects.toThrow();
    secrets.set = originalSet;
    expect(await secrets.get("chatgpt-tokens")).toBe(onDisk);
    // Na memória não pode haver um token que o disco não tem.
    const second = await auth.getAccessToken().then(
      (t) => t,
      () => null,
    );
    if (second !== null) expect(await secrets.get("chatgpt-tokens")).toContain(second);
  });

  it("retorno com state errado não cancela o login verdadeiro em andamento", async () => {
    const auth = newAuth();
    await auth.init();
    const back = new URL(fake.authorize(await auth.begin(REDIRECT)));
    const forged = new URLSearchParams({ state: "x", error: "access_denied" });
    expect((await auth.handleCallback(forged)).ok).toBe(false);
    expect((await auth.handleCallback(new URLSearchParams())).ok).toBe(false);
    expect(auth.state().connection).toBe("connecting");
    expect((await auth.handleCallback(back.searchParams)).ok).toBe(true);
  });

  it("retornos duplicados: só um troca o código", async () => {
    const auth = newAuth();
    await auth.init();
    const back = new URL(fake.authorize(await auth.begin(REDIRECT)));
    const results = await Promise.all([auth.handleCallback(back.searchParams), auth.handleCallback(back.searchParams)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(fake.tokenRequests.filter((r) => r.grant_type === "authorization_code")).toHaveLength(1);
    expect(auth.state().connection).toBe("connected");
  });

  it("descoberta com emissor diferente do servidor de autorização é rejeitada", async () => {
    fake.issuer = "https://emissor-falso.exemplo";
    const result = await connect(newAuth());
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/emissor/i);
  });

  it("emissor com barra final equivalente é aceito", async () => {
    fake.issuer = `${fake.base}/`;
    expect((await connect(newAuth())).ok).toBe(true);
  });

  it("lista só os modelos de exibição da conta", async () => {
    const auth = newAuth();
    await connect(auth);
    expect(await auth.listModels()).toEqual([
      {
        value: "modelo-teste-1",
        label: "Modelo Teste 1",
        efforts: ["low", "medium", "high", "xhigh"],
        defaultEffort: "medium",
        effortDescriptions: { low: "rápido", medium: "equilibrado", high: "profundo", xhigh: "extra alto" },
      },
      { value: "modelo-sem-niveis", label: "Sem níveis" },
    ]);
  });

  it("níveis de esforço só vêm do catálogo: texto ou { effort }, sem valores estranhos", () => {
    expect(modelOptionFromCatalog({ slug: "m", supported_reasoning_levels: ["low", { effort: "xhigh" }, { effort: "--x" }, 7, "low"] })).toEqual({
      value: "m",
      label: "m",
      efforts: ["low", "xhigh"],
      defaultEffort: null,
    });
    expect(modelOptionFromCatalog({ slug: "m", supported_reasoning_levels: [], default_reasoning_level: "high" })).toMatchObject({ efforts: [], defaultEffort: null });
  });
});

describe("Mind ChatGPT (plano) — streaming", () => {
  const self = TEST_ROSTER.find((p) => p.id === "ai-2")!;
  async function collect(mode: FakeOpenAI["responsesMode"], signal = new AbortController().signal, effort: string | null = null) {
    const auth = newAuth();
    await connect(auth);
    fake.responsesMode = mode;
    const mind = createChatGptPlanMind({ auth, apiBase: fake.endpoints.apiBase, model: "modelo-teste-1", effort, log: silentLogger });
    const events: MindEvent[] = [];
    try {
      for await (const e of mind.generate({ self, roster: TEST_ROSTER, topic: "T", showName: "P", conversation: [], hints: {}, signal })) {
        events.push(e);
      }
      return { events, error: null as unknown };
    } catch (error) {
      return { events, error };
    }
  }

  it("emite modelo efetivo, destinatário e frases; requisição sem ferramentas, store:false, stream:true", async () => {
    const { events, error } = await collect("ok");
    expect(error).toBeNull();
    expect(events[0]).toEqual({ type: "meta", effectiveModelId: "modelo-teste-1-2026-12-01" });
    expect(events.find((e) => e.type === "addressee")).toEqual({ type: "addressee", addressee: "all" });
    expect(events.filter((e) => e.type === "segment").map((e) => (e as { text: string }).text)).toEqual([
      "Primeira frase da resposta.",
      "Segunda frase, com vírgula.",
      "Terceira frase!",
    ]);
    const body = fake.responseBodies[0]!;
    expect(body).toMatchObject({ model: "modelo-teste-1", store: false, stream: true });
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("max_output_tokens");
    expect(body).not.toHaveProperty("reasoning"); // sem esforço configurado: padrão do modelo
    expect(events).toContainEqual({ type: "meta", effectiveModelId: null, effectiveEffort: "medium" });
    expect(fake.responseAuthHeaders[0]).toMatch(/^Bearer at-/);
  });

  it("envia reasoning.effort configurado e registra o esforço que o ChatGPT informou", async () => {
    const { events, error } = await collect("ok", new AbortController().signal, "xhigh");
    expect(error).toBeNull();
    expect(fake.responseBodies[0]).toMatchObject({ reasoning: { effort: "xhigh" } });
    expect(events).toContainEqual({ type: "meta", effectiveModelId: null, effectiveEffort: "xhigh" });
  });

  it.each([
    ["quota", "quota"],
    ["midstream-quota", "quota"],
    ["not-eligible", "config"],
    ["truncated", "unavailable"],
  ] as const)("%s → ParticipantError %s", async (mode, kind) => {
    const { error } = await collect(mode);
    expect(error).toBeInstanceOf(ParticipantError);
    expect((error as ParticipantError).kind).toBe(kind);
  });
});
