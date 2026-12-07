import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ParticipantError } from "../../core/participants/contracts.ts";
import type { ChatGptAccountState, ModelOption } from "../../core/studio/state.ts";
import { writeFileAtomic } from "../dataDir.ts";
import type { Logger } from "../log.ts";
import type { SecretStore } from "../secrets/secretStore.ts";
import { verifyIdToken, type Jwk } from "./jwt.ts";

/**
 * "Sign in with ChatGPT" — ChatGPT plan usage (fluxo oficial para apps locais).
 * Documentação: https://developers.openai.com/siwc/token-sharing-open-source
 *
 * - OAuth com PKCE (S256), registro dinâmico (`dynamic_agent_client`), sem segredo e sem chave de API.
 * - Retorno por loopback em 127.0.0.1 (`/auth/callback`).
 * - Tokens só no cofre local; nunca em URLs, logs ou no frontend.
 * - Nenhum `id_token_hint` é enviado, para o ID token nunca passar pelo navegador.
 */

export interface ChatGptEndpoints {
  readonly authBase: string;
  readonly apiBase: string;
}

export const OFFICIAL_ENDPOINTS: ChatGptEndpoints = {
  authBase: "https://auth.openai.com",
  apiBase: "https://api.openai.com/v1",
};

export const APP_NAME = "PodcastIA";
const DYNAMIC_CLIENT = "dynamic_agent_client";
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SECRET_NAME = "chatgpt-tokens";
const PENDING_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 2 * 60_000;

interface Registration {
  readonly clientId: string;
  readonly subject: string;
  readonly email: string | null;
}

interface TokenRecord {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: number;
  readonly earliestRefreshAt: number | null;
  readonly scopes: readonly string[];
}

interface Pending {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly createdAt: number;
}

interface Discovery {
  readonly issuer: string;
  readonly jwksUri: string;
  readonly revocationEndpoint: string | null;
}

export interface ChatGptAuthOptions {
  readonly dataDir: string;
  readonly secrets: SecretStore;
  readonly log: Logger;
  readonly endpoints?: ChatGptEndpoints;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

const b64url = (buf: Buffer) => buf.toString("base64url");

export class ChatGptAuth {
  readonly #dataDir: string;
  readonly #secrets: SecretStore;
  readonly #log: Logger;
  readonly #endpoints: ChatGptEndpoints;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();

  #hostId: string | null = null;
  #registration: Registration | null = null;
  #tokens: TokenRecord | null = null;
  #pending: Pending | null = null;
  #discovery: Discovery | null = null;
  #state: ChatGptAccountState = { connection: "disconnected", email: null, planUsageEnabled: false, message: null };
  #refreshing: Promise<TokenRecord> | null = null;
  /**
   * Geração das credenciais: muda a cada desconexão/limpeza e a cada login concluído.
   * Uma renovação iniciada numa geração anterior descarta o resultado em vez de gravá-lo.
   */
  #epoch = 0;
  /** Fila das operações no cofre, para gravações e remoções chegarem ao disco na ordem em que foram pedidas. */
  #secretOps: Promise<void> = Promise.resolve();

  constructor(options: ChatGptAuthOptions) {
    this.#dataDir = options.dataDir;
    this.#secrets = options.secrets;
    this.#log = options.log;
    this.#endpoints = options.endpoints ?? OFFICIAL_ENDPOINTS;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
  }

  get apiBase(): string {
    return this.#endpoints.apiBase;
  }

  state(): ChatGptAccountState {
    return this.#state;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(state: Partial<ChatGptAccountState>): void {
    this.#state = { ...this.#state, ...state };
    for (const l of this.#listeners) l();
  }

  /** Carrega o registro e os tokens salvos. Não faz chamadas de rede. */
  async init(): Promise<void> {
    this.#hostId = await this.#loadHostId();
    this.#registration = await this.#readJson<Registration>("chatgpt-registration.json");
    try {
      const raw = await this.#secrets.get(SECRET_NAME);
      this.#tokens = raw ? (JSON.parse(raw) as TokenRecord) : null;
    } catch (error) {
      this.#log(`não foi possível ler as credenciais do ChatGPT: ${(error as Error).message}`);
      this.#tokens = null;
    }
    if (this.#tokens && this.#registration) {
      this.#set({
        connection: "connected",
        email: this.#registration.email,
        planUsageEnabled: this.#tokens.scopes.includes(PLAN_SCOPE),
        message: null,
      });
    }
  }

  /** Inicia o login: devolve a URL de autorização oficial (sem nenhum token). */
  async begin(redirectUri: string): Promise<string> {
    if (!/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/.test(redirectUri)) {
      throw new Error("O retorno do login precisa ser http://127.0.0.1:<porta>/auth/callback.");
    }
    const hostId = this.#hostId ?? (this.#hostId = await this.#loadHostId());
    const verifier = b64url(randomBytes(48));
    const pending: Pending = {
      state: b64url(randomBytes(24)),
      nonce: b64url(randomBytes(24)),
      verifier,
      redirectUri,
      clientId: this.#registration?.clientId ?? DYNAMIC_CLIENT,
      createdAt: this.#now(),
    };
    this.#pending = pending;
    const params = new URLSearchParams({
      client_id: pending.clientId,
      ext_agent_host_id: hostId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: SCOPES,
      resource: this.#endpoints.apiBase,
      state: pending.state,
      nonce: pending.nonce,
      code_challenge_method: "S256",
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
    });
    if (pending.clientId === DYNAMIC_CLIENT) params.set("agent_name_hint", APP_NAME);
    else if (this.#registration?.email) params.set("login_hint", this.#registration.email);
    this.#set({ connection: "connecting", message: "Conclua o login na janela do navegador." });
    return `${this.#endpoints.authBase}/api/accounts/authorize?${params.toString()}`;
  }

  /** Trata o retorno do navegador. Nunca lança: devolve uma mensagem para a página de retorno. */
  async handleCallback(query: URLSearchParams): Promise<{ ok: boolean; message: string }> {
    const pending = this.#pending;
    // State ausente ou diferente: qualquer página pode chamar /auth/callback, então isso não pode
    // cancelar o login verdadeiro em andamento nem mudar o estado da conexão.
    if (!pending || query.get("state") !== pending.state) {
      return { ok: false, message: "Retorno de login inesperado ou expirado." };
    }
    // State confere: consome o login pendente já, para um retorno duplicado não trocar o código de novo.
    this.#pending = null;
    const failWith = (message: string) => {
      this.#set({ connection: this.#tokens ? "connected" : "error", message });
      return { ok: false, message };
    };
    if (this.#now() - pending.createdAt > PENDING_TTL_MS) return failWith("O login expirou. Tente de novo.");
    const error = query.get("error");
    if (error) {
      return failWith(error === "access_denied" ? "Permissão negada no ChatGPT." : `O ChatGPT recusou o login (${error}).`);
    }
    const code = query.get("code");
    if (!code) return failWith("Retorno de login sem código de autorização.");

    let clientId = pending.clientId;
    const returned = query.get("client_id");
    if (clientId === DYNAMIC_CLIENT) {
      if (!returned || returned === DYNAMIC_CLIENT) return failWith("Registro incompleto: o ChatGPT não informou o client_id.");
      clientId = returned;
    } else if (returned && returned !== clientId) {
      return failWith("O retorno trouxe outro client_id; login rejeitado.");
    }

    try {
      const tokens = await this.#tokenRequest({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: pending.verifier,
        redirect_uri: pending.redirectUri,
        resource: this.#endpoints.apiBase,
      });
      const idToken = typeof tokens.id_token === "string" ? tokens.id_token : null;
      if (!idToken) return failWith("O ChatGPT não devolveu o ID token.");
      const discovery = await this.#discover();
      const keys = await this.#jwks(discovery.jwksUri);
      const claims = verifyIdToken(idToken, keys, {
        issuer: discovery.issuer,
        audience: clientId,
        nonce: pending.nonce,
        now: Math.floor(this.#now() / 1000),
      });
      const subject = claims.sub as string;
      if (this.#registration && this.#registration.clientId === clientId && this.#registration.subject !== subject) {
        return failWith("A conta escolhida é diferente da conta registrada.");
      }
      const record = this.#toRecord(tokens);
      const email = typeof claims.email === "string" ? claims.email : null;
      this.#registration = { clientId, subject, email };
      await this.#writeJson("chatgpt-registration.json", this.#registration);
      // Nova geração: renovações em andamento da sessão anterior não podem sobrescrever estes tokens.
      const epoch = ++this.#epoch;
      this.#refreshing = null;
      await this.#saveTokens(record, epoch);
      const planUsageEnabled = record.scopes.includes(PLAN_SCOPE);
      this.#set({
        connection: "connected",
        email,
        planUsageEnabled,
        message: planUsageEnabled ? null : "A permissão de usar o plano ChatGPT não foi concedida.",
      });
      this.#log("conta ChatGPT conectada");
      return { ok: true, message: "Conta ChatGPT conectada. Você já pode fechar esta aba." };
    } catch (err) {
      this.#log(`falha no login do ChatGPT: ${(err as Error).message}`);
      return failWith(`Falha no login: ${(err as Error).message}`);
    }
  }

  /** Token de acesso válido, renovando quando necessário (renovações serializadas). */
  async getAccessToken(): Promise<string> {
    const tokens = this.#tokens;
    if (!tokens || !this.#registration) throw new ParticipantError("auth", "Conta ChatGPT não conectada.");
    if (!tokens.scopes.includes(PLAN_SCOPE)) {
      throw new ParticipantError("auth", "A conta ChatGPT não autorizou o uso do plano. Reconecte e conceda a permissão.");
    }
    const now = this.#now();
    const expiring = tokens.expiresAt - now < REFRESH_MARGIN_MS;
    const allowed = tokens.earliestRefreshAt === null || now >= tokens.earliestRefreshAt || tokens.expiresAt <= now;
    if (!expiring || !allowed) return tokens.accessToken;
    if (!this.#refreshing) {
      const refreshing: Promise<TokenRecord> = this.#refresh().finally(() => {
        if (this.#refreshing === refreshing) this.#refreshing = null;
      });
      this.#refreshing = refreshing;
    }
    return (await this.#refreshing).accessToken;
  }

  async #refresh(): Promise<TokenRecord> {
    const epoch = this.#epoch;
    const tokens = this.#tokens;
    const registration = this.#registration;
    if (!tokens?.refreshToken || !registration) {
      await this.#clearTokens("A sessão do ChatGPT expirou. Conecte a conta novamente.");
      throw new ParticipantError("auth", "A sessão do ChatGPT expirou. Conecte a conta novamente.");
    }
    let response: Record<string, unknown>;
    try {
      response = await this.#tokenRequest({
        grant_type: "refresh_token",
        client_id: registration.clientId,
        refresh_token: tokens.refreshToken,
        resource: this.#endpoints.apiBase,
      });
    } catch (error) {
      if (epoch !== this.#epoch) throw staleSession();
      if (error instanceof TokenEndpointError && error.unusableRefresh) {
        await this.#clearTokens("A sessão do ChatGPT foi encerrada. Conecte a conta novamente.");
        throw new ParticipantError("auth", "A sessão do ChatGPT foi encerrada. Conecte a conta novamente.");
      }
      throw new ParticipantError("unavailable", `Não foi possível renovar a sessão do ChatGPT: ${(error as Error).message}`);
    }
    // Desconexão ou novo login durante a renovação: o resultado é descartado, nunca gravado.
    if (epoch !== this.#epoch) throw staleSession();
    const record = this.#toRecord(response, tokens.refreshToken);
    try {
      await this.#saveTokens(record, epoch);
    } catch (error) {
      if (error instanceof ParticipantError) throw error;
      throw new ParticipantError("unavailable", `Não foi possível guardar a sessão renovada do ChatGPT: ${(error as Error).message}`);
    }
    return record;
  }

  /** Desconecta: revoga a sessão renovável (melhor esforço) e apaga os tokens locais. */
  async disconnect(): Promise<{ revoked: boolean }> {
    const tokens = this.#tokens;
    const registration = this.#registration;
    // Invalida já qualquer renovação em andamento e impede novas durante a revogação.
    this.#epoch++;
    this.#tokens = null;
    this.#refreshing = null;
    let revoked = !tokens?.refreshToken;
    if (tokens?.refreshToken && registration) {
      try {
        const discovery = await this.#discover();
        if (discovery.revocationEndpoint) {
          for (let attempt = 0; attempt < 3 && !revoked; attempt++) {
            const res = await this.#fetch(discovery.revocationEndpoint, {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                token: tokens.refreshToken,
                token_type_hint: "refresh_token",
                client_id: registration.clientId,
              }),
            });
            if (res.ok) revoked = true;
            else if (res.status < 500) break;
          }
        }
      } catch (error) {
        this.#log(`revogação não confirmada: ${(error as Error).message}`);
      }
    }
    await this.#clearTokens(
      revoked ? null : "Revogação remota não confirmada. Se quiser, desconecte o app em ChatGPT > Configurações.",
    );
    this.#log("conta ChatGPT desconectada");
    return { revoked };
  }

  /** Modelos disponíveis para a conta (catálogo oficial, só os de exibição). */
  async listModels(): Promise<ModelOption[]> {
    const token = await this.getAccessToken();
    const res = await this.#fetch(`${this.#endpoints.apiBase}/models`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Lista de modelos indisponível (HTTP ${res.status}).`);
    const body = (await res.json()) as { models?: Array<Record<string, unknown>> };
    return (body.models ?? [])
      .filter((m) => m.visibility === "list" && typeof m.slug === "string")
      .map((m) => modelOptionFromCatalog(m));
  }

  async #clearTokens(message: string | null): Promise<void> {
    this.#epoch++;
    this.#tokens = null;
    this.#refreshing = null;
    await this.#queueSecret(() => this.#secrets.delete(SECRET_NAME));
    // O registro (client_id e identidade) é mantido para um próximo login, como pede a documentação.
    this.#set({ connection: "disconnected", planUsageEnabled: false, message });
  }

  /**
   * Grava no cofre PRIMEIRO e só então atualiza a memória: se o cofre falhar, a memória
   * não fica à frente do disco. Se a geração mudar no caminho, nada é gravado nem adotado.
   */
  async #saveTokens(record: TokenRecord, epoch: number): Promise<void> {
    await this.#queueSecret(async () => {
      if (epoch !== this.#epoch) throw staleSession();
      await this.#secrets.set(SECRET_NAME, JSON.stringify(record));
    });
    // Se a geração mudou durante a gravação, a limpeza/novo login já está na fila depois desta escrita.
    if (epoch !== this.#epoch) throw staleSession();
    this.#tokens = record;
  }

  #queueSecret(op: () => Promise<void>): Promise<void> {
    const run = this.#secretOps.then(op);
    this.#secretOps = run.catch(() => {});
    return run;
  }

  #toRecord(response: Record<string, unknown>, previousRefresh: string | null = null): TokenRecord {
    if (typeof response.access_token !== "string") throw new Error("Resposta de token sem access_token.");
    const expiresIn = typeof response.expires_in === "number" ? response.expires_in : 3600;
    const earliest = typeof response.earliest_refresh_at === "number" ? response.earliest_refresh_at : null;
    return {
      accessToken: response.access_token,
      refreshToken: typeof response.refresh_token === "string" ? response.refresh_token : previousRefresh,
      expiresAt: this.#now() + expiresIn * 1000,
      earliestRefreshAt: earliest === null ? null : earliest < 1e12 ? earliest * 1000 : earliest,
      scopes: typeof response.scope === "string" ? response.scope.split(/\s+/).filter(Boolean) : (this.#tokens?.scopes ?? []),
    };
  }

  async #tokenRequest(form: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await this.#fetch(`${this.#endpoints.authBase}/api/accounts/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form),
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // corpo não-JSON: tratado abaixo
    }
    if (!res.ok) {
      const code = typeof body.error === "string" ? body.error : `http_${res.status}`;
      throw new TokenEndpointError(code);
    }
    return body;
  }

  async #discover(): Promise<Discovery> {
    if (this.#discovery) return this.#discovery;
    const res = await this.#fetch(`${this.#endpoints.authBase}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`Descoberta OpenID indisponível (HTTP ${res.status}).`);
    const doc = (await res.json()) as Record<string, unknown>;
    if (typeof doc.issuer !== "string" || typeof doc.jwks_uri !== "string") throw new Error("Descoberta OpenID inválida.");
    // O emissor anunciado precisa ser o próprio servidor de autorização (OpenID Connect Discovery, seção 4.3).
    const trim = (url: string) => url.replace(/\/+$/, "");
    if (trim(doc.issuer) !== trim(this.#endpoints.authBase)) {
      throw new Error("Descoberta OpenID com emissor diferente do servidor de autorização.");
    }
    this.#discovery = {
      issuer: doc.issuer,
      jwksUri: doc.jwks_uri,
      revocationEndpoint: typeof doc.revocation_endpoint === "string" ? doc.revocation_endpoint : null,
    };
    return this.#discovery;
  }

  async #jwks(uri: string): Promise<Jwk[]> {
    const res = await this.#fetch(uri);
    if (!res.ok) throw new Error(`JWKS indisponível (HTTP ${res.status}).`);
    const doc = (await res.json()) as { keys?: Jwk[] };
    return doc.keys ?? [];
  }

  async #loadHostId(): Promise<string> {
    const saved = await this.#readJson<{ extAgentHostId: string }>("host.json");
    if (saved?.extAgentHostId) return saved.extAgentHostId;
    const id = `urn:uuid:${randomUUID()}`;
    await this.#writeJson("host.json", { extAgentHostId: id });
    return id;
  }

  async #readJson<T>(name: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(join(this.#dataDir, name), "utf8")) as T;
    } catch {
      return null;
    }
  }

  async #writeJson(name: string, value: unknown): Promise<void> {
    await writeFileAtomic(join(this.#dataDir, name), `${JSON.stringify(value, null, 2)}\n`);
  }
}

function staleSession(): ParticipantError {
  return new ParticipantError("auth", "A conta ChatGPT foi desconectada ou reconectada durante a renovação. Tente de novo.");
}

class TokenEndpointError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`Endpoint de token recusou a requisição (${code}).`);
    this.code = code;
  }
  get unusableRefresh(): boolean {
    return [
      "invalid_grant",
      "invalid_refresh_token",
      "token_expired",
      "refresh_token_expired",
      "refresh_token_invalidated",
      "refresh_token_reused",
    ].includes(this.code);
  }
}

/**
 * Converte uma entrada do catálogo de modelos da conta. Os níveis de esforço só são aceitos
 * se vierem do próprio catálogo (`supported_reasoning_levels`), como texto ou `{ effort }`.
 */
export function modelOptionFromCatalog(m: Record<string, unknown>): ModelOption {
  const slug = m.slug as string;
  const label = typeof m.display_name === "string" && m.display_name ? m.display_name : slug;
  const raw = m.supported_reasoning_levels;
  const efforts = Array.isArray(raw)
    ? [
        ...new Set(
          raw
            .map((level: unknown) =>
              typeof level === "string" ? level : typeof level === "object" && level !== null ? (level as Record<string, unknown>).effort : null,
            )
            .filter((e): e is string => typeof e === "string" && /^[a-z]{1,16}$/.test(e)),
        ),
      ]
    : null;
  const def = typeof m.default_reasoning_level === "string" ? m.default_reasoning_level : null;
  const descriptions: Record<string, string> = {};
  for (const level of Array.isArray(raw) ? raw : []) {
    if (typeof level !== "object" || level === null) continue;
    const { effort, description } = level as Record<string, unknown>;
    if (typeof effort === "string" && efforts?.includes(effort) && typeof description === "string" && description.trim()) {
      descriptions[effort] = description.replace(/\s+/g, " ").trim().slice(0, 160);
    }
  }
  return {
    value: slug,
    label,
    ...(efforts ? { efforts } : {}),
    ...(efforts ? { defaultEffort: def && efforts.includes(def) ? def : null } : {}),
    ...(Object.keys(descriptions).length > 0 ? { effortDescriptions: descriptions } : {}),
  };
}
