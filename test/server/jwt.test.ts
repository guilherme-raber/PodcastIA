import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyIdToken, type Jwk } from "../../src/server/auth/jwt.ts";

const NOW = 1_800_000_000;
const expect_ = { issuer: "https://emissor.exemplo", audience: "cliente", nonce: "n-1", now: NOW };
const claims = { iss: expect_.issuer, aud: "cliente", sub: "u-1", nonce: "n-1", iat: NOW, exp: NOW + 3600 };

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwkOf = (key: KeyObject, extra: Record<string, unknown> = {}): Jwk => ({
  ...(key.export({ format: "jwk" }) as Record<string, unknown>),
  ...extra,
});

function token(alg: "RS256" | "ES256", key: KeyObject, kid?: string): string {
  const header = Buffer.from(JSON.stringify({ alg, typ: "JWT", ...(kid ? { kid } : {}) })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const data = Buffer.from(`${header}.${payload}`);
  const sig = alg === "RS256" ? sign("sha256", data, key) : sign("sha256", data, { key, dsaEncoding: "ieee-p1363" });
  return `${header}.${payload}.${sig.toString("base64url")}`;
}

describe("verificação do ID token (JWKS)", () => {
  it("aceita RS256 e ES256 com a chave certa", () => {
    expect(verifyIdToken(token("RS256", rsa.privateKey, "r1"), [jwkOf(rsa.publicKey, { kid: "r1" })], expect_).sub).toBe("u-1");
    expect(verifyIdToken(token("ES256", ec.privateKey), [jwkOf(ec.publicKey)], expect_).sub).toBe("u-1");
  });

  it("uma chave malformada no JWKS não derruba a verificação com a chave válida", () => {
    // Sem o módulo "n": createPublicKey lança.
    const broken: Jwk = { kty: "RSA", e: "AQAB" };
    expect(verifyIdToken(token("RS256", rsa.privateKey), [broken, jwkOf(rsa.publicKey)], expect_).sub).toBe("u-1");
  });

  it("ignora chaves com use diferente de sig", () => {
    expect(() => verifyIdToken(token("RS256", rsa.privateKey), [jwkOf(rsa.publicKey, { use: "enc" })], expect_)).toThrow(
      /não encontrada/,
    );
  });

  it("só considera chaves do tipo compatível com o alg do cabeçalho", () => {
    // RS256 com apenas uma chave EC (sem alg declarado): não há candidata.
    expect(() => verifyIdToken(token("RS256", rsa.privateKey), [jwkOf(ec.publicKey)], expect_)).toThrow(/não encontrada/);
    // ES256 exige curva P-256.
    const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" });
    expect(() => verifyIdToken(token("ES256", ec.privateKey), [jwkOf(p384.publicKey)], expect_)).toThrow(/não encontrada/);
  });

  it("mantém a correspondência por kid", () => {
    expect(() => verifyIdToken(token("RS256", rsa.privateKey, "r1"), [jwkOf(rsa.publicKey, { kid: "outra" })], expect_)).toThrow(
      /não encontrada/,
    );
  });
});
