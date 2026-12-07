import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A tela /control roda no navegador; aqui a verificação é estática: toda janela aberta por ela
 * (em especial a do login oficial do ChatGPT) precisa de noopener e noreferrer, para a página
 * externa não ganhar `window.opener` apontando para o painel local.
 */
describe("tela /control — janelas externas", () => {
  const source = readFileSync(join(import.meta.dirname, "../../src/web/control/control.ts"), "utf8");

  it("toda chamada a window.open usa noopener,noreferrer", () => {
    const calls = [...source.matchAll(/window\.open\(([^)]*)\)/g)].map((m) => m[1] ?? "");
    expect(calls.length).toBeGreaterThan(0);
    for (const args of calls) expect(args, args).toMatch(/["']noopener,noreferrer["']\s*$/);
  });

  it("não navega a janela aberta depois (com noopener o retorno é sempre null)", () => {
    expect(source).not.toMatch(/popup\??\.location/);
  });
});
