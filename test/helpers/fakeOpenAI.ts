import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Servidor local que imita os endpoints documentados do "Sign in with ChatGPT — ChatGPT plan usage":
 * descoberta OIDC, JWKS, autorização (consentimento automático), token, revogação, /v1/models e
 * /v1/responses em SSE. Nenhuma chamada sai da máquina.
 */

export type ResponsesMode = "ok" | "quota" | "midstream-quota" | "truncated" | "no-header" | "not-eligible";

interface Grant {
  readonly challenge: string;
  readonly nonce: string;
  readonly clientId: string;
}

export class FakeOpenAI {
  readonly #server: Server;
  readonly #privateKey: KeyObject;
  readonly #jwk: Record<string, unknown>;
  readonly #grants = new Map<string, Grant>();
  readonly #validAccess = new Set<string>();
  readonly #validRefresh = new Map<string, string>(); // refresh → clientId
  #seq = 0;
  base = "";

  // Comportamento configurável pelos testes.
  issuedClientId = "oaiapp_teste";
  grantedScope = "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
  wrongNonce = false;
  omitClientIdOnCallback = false;
  refreshFails = false;
  expiresIn = 3600;
  responsesMode: ResponsesMode = "ok";
  speech = ">> todos\nPrimeira frase da resposta. Segunda frase, com vírgula. Terceira frase!";
  effectiveModel = "modelo-teste-1-2026-12-01";
  /** Emissor anunciado na descoberta e usado no ID token (padrão: a própria base). */
  issuer: string | null = null;
  #refreshGate: { arrived: () => void; released: Promise<void> } | null = null;

  // Registros para asserções.
  readonly tokenRequests: Array<Record<string, string>> = [];
  readonly revocations: Array<Record<string, string>> = [];
  readonly responseBodies: Array<Record<string, unknown>> = [];
  readonly responseAuthHeaders: string[] = [];
  authorizeParams: URLSearchParams | null = null;

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    this.#privateKey = privateKey;
    this.#jwk = { ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "teste-1", alg: "RS256", use: "sig" };
    this.#server = createServer((req, res) => void this.#handle(req, res));
  }

  async start(): Promise<void> {
    await new Promise<void>((r) => this.#server.listen(0, "127.0.0.1", () => r()));
    this.base = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((r) => this.#server.close(() => r()));
  }

  get endpoints() {
    return { authBase: this.base, apiBase: `${this.base}/v1` };
  }

  /**
   * Segura a próxima renovação (grant refresh_token) até `release()`.
   * `arrived` resolve quando a requisição chega ao endpoint de token.
   */
  blockNextRefresh(): { arrived: Promise<void>; release: () => void } {
    let arrived!: () => void;
    let release!: () => void;
    const arrivedP = new Promise<void>((r) => (arrived = r));
    const released = new Promise<void>((r) => (release = r));
    this.#refreshGate = { arrived, released };
    return { arrived: arrivedP, release };
  }

  /** Emula a etapa do navegador: valida a autorização e devolve a URL de retorno com o código. */
  authorize(authorizeUrl: string): string {
    const url = new URL(authorizeUrl);
    const p = url.searchParams;
    this.authorizeParams = p;
    const code = `code-${++this.#seq}`;
    const clientId = p.get("client_id") === "dynamic_agent_client" ? this.issuedClientId : (p.get("client_id") ?? "");
    this.#grants.set(code, { challenge: p.get("code_challenge") ?? "", nonce: p.get("nonce") ?? "", clientId });
    const back = new URL(p.get("redirect_uri") ?? "");
    back.searchParams.set("code", code);
    back.searchParams.set("state", p.get("state") ?? "");
    back.searchParams.set("scope", this.grantedScope);
    if (p.get("client_id") === "dynamic_agent_client" && !this.omitClientIdOnCallback) back.searchParams.set("client_id", this.issuedClientId);
    return back.toString();
  }

  idToken(claims: Record<string, unknown>): string {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "teste-1", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const signature = sign("sha256", Buffer.from(`${header}.${payload}`), this.#privateKey).toString("base64url");
    return `${header}.${payload}.${signature}`;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", this.base);
    const body = await new Promise<string>((r) => {
      let data = "";
      req.setEncoding("utf8").on("data", (d: string) => (data += d)).on("end", () => r(data));
    });
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    };
    const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");

    switch (`${req.method} ${url.pathname}`) {
      case "GET /.well-known/openid-configuration":
        return json(200, { issuer: this.issuer ?? this.base, jwks_uri: `${this.base}/jwks`, revocation_endpoint: `${this.base}/revoke` });
      case "GET /jwks":
        return json(200, { keys: [this.#jwk] });
      case "GET /api/accounts/authorize": {
        res.writeHead(302, { Location: this.authorize(url.toString()) }).end();
        return;
      }
      case "POST /api/accounts/oauth/token": {
        const form = Object.fromEntries(new URLSearchParams(body));
        this.tokenRequests.push(form);
        if (form.grant_type === "authorization_code") {
          const grant = this.#grants.get(form.code ?? "");
          this.#grants.delete(form.code ?? "");
          const challenge = createHash("sha256").update(form.code_verifier ?? "").digest("base64url");
          if (!grant || grant.challenge !== challenge || grant.clientId !== form.client_id) return json(400, { error: "invalid_grant" });
          return json(200, this.#issue(grant.clientId, this.wrongNonce ? "outro-nonce" : grant.nonce));
        }
        if (form.grant_type === "refresh_token") {
          const owner = this.#validRefresh.get(form.refresh_token ?? "");
          if (this.refreshFails || !owner || owner !== form.client_id) return json(400, { error: "invalid_grant" });
          this.#validRefresh.delete(form.refresh_token ?? "");
          const issued = this.#issue(owner, null);
          // Renovação já aceita pelo servidor, mas com a resposta atrasada (rede lenta).
          const gate = this.#refreshGate;
          if (gate) {
            this.#refreshGate = null;
            gate.arrived();
            await gate.released;
          }
          return json(200, issued);
        }
        return json(400, { error: "unsupported_grant_type" });
      }
      case "POST /revoke": {
        const form = Object.fromEntries(new URLSearchParams(body));
        this.revocations.push(form);
        this.#validRefresh.delete(form.token ?? "");
        res.writeHead(200).end();
        return;
      }
      case "GET /v1/models": {
        if (!this.#validAccess.has(bearer)) return json(401, { detail: "unauthorized" });
        return json(200, {
          models: [
            {
              slug: "modelo-teste-1",
              display_name: "Modelo Teste 1",
              visibility: "list",
              default_reasoning_level: "medium",
              supported_reasoning_levels: [
                { effort: "low", description: "rápido" },
                { effort: "medium", description: "equilibrado" },
                { effort: "high", description: "profundo" },
                { effort: "xhigh", description: "extra alto" },
              ],
            },
            { slug: "modelo-sem-niveis", display_name: "Sem níveis", visibility: "list" },
            { slug: "modelo-oculto", display_name: "Oculto", visibility: "hidden" },
          ],
        });
      }
      case "POST /v1/responses":
        return this.#responses(req, res, body, bearer);
    }
    json(404, { error: "not_found" });
  }

  #issue(clientId: string, nonce: string | null): Record<string, unknown> {
    const n = ++this.#seq;
    const access = `at-${n}-${"x".repeat(24)}`;
    const refresh = `rt-${n}-${"y".repeat(24)}`;
    this.#validAccess.add(access);
    this.#validRefresh.set(refresh, clientId);
    const now = Math.floor(Date.now() / 1000);
    const out: Record<string, unknown> = {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: this.expiresIn,
      scope: this.grantedScope,
    };
    if (nonce !== null) {
      out.id_token = this.idToken({ iss: this.issuer ?? this.base, aud: clientId, sub: "usuario-123", email: "pessoa@exemplo.com", nonce, iat: now, exp: now + 3600 });
    }
    return out;
  }

  #responses(req: IncomingMessage, res: ServerResponse, body: string, bearer: string): void {
    this.responseAuthHeaders.push(req.headers.authorization ?? "");
    this.responseBodies.push(JSON.parse(body) as Record<string, unknown>);
    if (!this.#validAccess.has(bearer)) {
      res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ detail: "invalid token" }));
      return;
    }
    if (this.responsesMode === "quota" || this.responsesMode === "not-eligible") {
      const code = this.responsesMode === "quota" ? "subscription_sharing_usage_limit_exceeded" : "subscription_sharing_user_not_eligible";
      res.writeHead(this.responsesMode === "quota" ? 429 : 403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code, message: "limite", param: null } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (event: Record<string, unknown>) => res.write(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`);
    const speech = this.responsesMode === "no-header" ? "Fala sem linha de destino. Segunda frase." : this.speech;
    const requested = (this.responseBodies.at(-1)?.reasoning as { effort?: string } | undefined)?.effort;
    send({
      type: "response.created",
      response: { id: "resp_1", model: this.effectiveModel, status: "in_progress", reasoning: { effort: requested ?? "medium", summary: null } },
    });
    // Divide a fala em pedaços pequenos, como um stream real.
    for (let i = 0; i < speech.length; i += 7) {
      send({ type: "response.output_text.delta", delta: speech.slice(i, i + 7) });
      if (this.responsesMode === "midstream-quota" && i > 20) {
        send({ type: "response.failed", response: { model: this.effectiveModel, error: { code: "subscription_sharing_usage_limit_exceeded" } } });
        res.end();
        return;
      }
    }
    if (this.responsesMode !== "truncated") {
      send({ type: "response.completed", response: { id: "resp_1", model: this.effectiveModel, status: "completed", usage: { input_tokens: 10, output_tokens: 20 } } });
    }
    res.end();
  }
}
