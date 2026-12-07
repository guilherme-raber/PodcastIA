import { createPublicKey, verify } from "node:crypto";

/** Chave pública no formato JWK (subconjunto usado aqui). */
export type Jwk = Record<string, unknown> & {
  readonly kid?: string;
  readonly alg?: string;
  readonly kty?: string;
  readonly crv?: string;
  readonly use?: string;
};

/** Verificação de JWT (ID token do OpenID Connect) com as chaves públicas publicadas (JWKS). */

export interface JwtExpectations {
  readonly issuer: string;
  readonly audience: string;
  readonly nonce: string;
  /** Epoch em segundos. */
  readonly now: number;
  /** Tolerância de relógio, em segundos. */
  readonly leeway?: number;
}

export type JwtPayload = Record<string, unknown>;

function b64urlJson(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

export function verifyIdToken(token: string, keys: readonly Jwk[], expect: JwtExpectations): JwtPayload {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("ID token malformado.");
  const [h, p, s] = parts as [string, string, string];
  const header = b64urlJson(h);
  const payload = b64urlJson(p);

  const alg = header.alg;
  if (alg !== "RS256" && alg !== "ES256") throw new Error("Algoritmo do ID token não suportado.");
  // Só chaves de assinatura cujo tipo (e curva) correspondem ao algoritmo do cabeçalho.
  const keyFits = (k: Jwk) =>
    alg === "RS256" ? k.kty === "RSA" : k.kty === "EC" && k.crv === "P-256";
  const candidates = keys.filter(
    (k) =>
      (header.kid === undefined || k.kid === header.kid) &&
      (!k.alg || k.alg === alg) &&
      (k.use === undefined || k.use === "sig") &&
      keyFits(k),
  );
  if (candidates.length === 0) throw new Error("Chave do ID token não encontrada no JWKS.");

  const data = Buffer.from(`${h}.${p}`);
  const signature = Buffer.from(s, "base64url");
  const valid = candidates.some((jwk) => {
    // Uma chave malformada no JWKS não pode impedir a verificação com as demais.
    try {
      const key = createPublicKey({ key: jwk, format: "jwk" } as Parameters<typeof createPublicKey>[0]);
      if (alg === "RS256") return verify("sha256", data, key, signature);
      return verify("sha256", data, { key, dsaEncoding: "ieee-p1363" }, signature);
    } catch {
      return false;
    }
  });
  if (!valid) throw new Error("Assinatura do ID token inválida.");

  const leeway = expect.leeway ?? 60;
  if (payload.iss !== expect.issuer) throw new Error("Emissor do ID token inesperado.");
  const aud = payload.aud;
  const audOk = Array.isArray(aud) ? aud.includes(expect.audience) : aud === expect.audience;
  if (!audOk) throw new Error("Audiência do ID token inesperada.");
  if (typeof payload.exp !== "number" || payload.exp + leeway < expect.now) throw new Error("ID token expirado.");
  if (typeof payload.iat === "number" && payload.iat - leeway > expect.now) throw new Error("ID token emitido no futuro.");
  if (payload.nonce !== expect.nonce) throw new Error("Nonce do ID token não confere.");
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("ID token sem identidade (sub).");
  return payload;
}
