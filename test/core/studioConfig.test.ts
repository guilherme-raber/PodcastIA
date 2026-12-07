import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRoster,
  contrastRatio,
  DEFAULT_STUDIO_CONFIG,
  humanizeModelId,
  parseEditableConfig,
  parseStoredConfig,
  STAGE_BACKGROUND,
  type EditableStudioConfig,
} from "../../src/core/studio/config.ts";

const { version: _v, safety: _s, ...editable } = DEFAULT_STUDIO_CONFIG;
const base: EditableStudioConfig = editable;

function withParticipant(index: 0 | 1, patch: Record<string, unknown>) {
  const participants = [...base.participants] as unknown as Array<Record<string, unknown>>;
  participants[index] = { ...participants[index], ...patch };
  return { ...base, participants };
}

describe("configuração do estúdio", () => {
  it("aceita a configuração padrão", () => {
    expect(parseEditableConfig(base)).toMatchObject({ ok: true });
  });

  it("exige modelo para participantes reais e aceita apelidos do Claude Code", () => {
    expect(parseEditableConfig(withParticipant(0, { provider: "claude-code", model: "" }))).toMatchObject({ ok: false });
    expect(parseEditableConfig(withParticipant(0, { provider: "claude-code", model: "sonnet" }))).toMatchObject({ ok: true });
    expect(parseEditableConfig(withParticipant(1, { provider: "chatgpt-plan", model: "modelo-x" }))).toMatchObject({ ok: true });
  });

  it("bloqueia modelos que podem consumir créditos pagos no Claude Code", () => {
    for (const model of ["fable", "opus[1m]", "sonnet[1M]"]) {
      const r = parseEditableConfig(withParticipant(0, { provider: "claude-code", model }));
      expect(r.ok, model).toBe(false);
      if (!r.ok) expect(r.issues[0]?.message).toMatch(/créditos/);
    }
  });

  it("esforço de raciocínio: só níveis documentados por fornecedor; simulação não tem esforço", () => {
    for (const effort of ["", "low", "medium", "high", "xhigh", "max"]) {
      expect(parseEditableConfig(withParticipant(0, { provider: "claude-code", model: "sonnet", effort })).ok, effort).toBe(true);
    }
    for (const effort of ["minimal", "none", "extra", "--effort", "MEDIUM "]) {
      const r = parseEditableConfig(withParticipant(0, { provider: "claude-code", model: "sonnet", effort }));
      expect(r.ok, effort).toBe(false);
    }
    expect(parseEditableConfig(withParticipant(1, { provider: "chatgpt-plan", model: "m", effort: "xhigh" })).ok).toBe(true);
    // ChatGPT: qualquer nível bem formado passa aqui; a disponibilidade é conferida no catálogo da conta.
    expect(parseEditableConfig(withParticipant(1, { provider: "chatgpt-plan", model: "m", effort: "max" })).ok).toBe(true);
    // "ultra" delega tarefas automaticamente (descrição do catálogo): recusado.
    const ultra = parseEditableConfig(withParticipant(1, { provider: "chatgpt-plan", model: "m", effort: "ultra" }));
    expect(ultra.ok).toBe(false);
    if (!ultra.ok) expect(ultra.issues[0]?.message).toMatch(/delega/);
    for (const effort of ["Extra High", "--x", "x".repeat(17)]) {
      expect(parseEditableConfig(withParticipant(1, { provider: "chatgpt-plan", model: "m", effort })).ok, effort).toBe(false);
    }
    expect(parseEditableConfig(withParticipant(1, { provider: "simulated", effort: "low" })).ok).toBe(false);
  });

  it("configuração salva antes do esforço existir continua válida, com o padrão do fornecedor", () => {
    const old = withParticipant(0, { provider: "claude-code", model: "sonnet" }) as unknown as { participants: Array<Record<string, unknown>> };
    for (const p of old.participants) delete p.effort;
    const { config, issues } = parseStoredConfig(old);
    expect(issues).toEqual([]);
    expect(config.participants.map((p) => p.effort)).toEqual(["", ""]);
    expect(buildRoster(config)[0]).toMatchObject({ modelId: "sonnet", effort: null });
    const withEffort = parseStoredConfig(withParticipant(0, { provider: "claude-code", model: "sonnet", effort: "medium" })).config;
    expect(buildRoster(withEffort)[0]).toMatchObject({ effort: "medium" });
  });

  it("valida nomes distintos, cores com contraste e limites", () => {
    expect(parseEditableConfig(withParticipant(1, { displayName: base.participants[0].displayName }))).toMatchObject({ ok: false });
    expect(parseEditableConfig(withParticipant(0, { accent: "#101010" }))).toMatchObject({ ok: false });
    expect(parseEditableConfig(withParticipant(0, { accent: "vermelho" }))).toMatchObject({ ok: false });
    expect(parseEditableConfig(withParticipant(0, { displayName: "x".repeat(41) }))).toMatchObject({ ok: false });
    expect(parseEditableConfig({ ...base, presentation: { wordsPerMinute: 20 } })).toMatchObject({ ok: false });
    expect(parseEditableConfig({ ...base, claudeCode: { command: 'claude"; rm' } })).toMatchObject({ ok: false });
    expect(parseEditableConfig(withParticipant(0, { provider: "outro" }))).toMatchObject({ ok: false });
    expect(parseEditableConfig(withParticipant(0, { id: "ai-9" }))).toMatchObject({ ok: false });
    expect(parseEditableConfig(null)).toMatchObject({ ok: false });
  });

  it("comando do Claude Code: só o nome do CLI ou um caminho absoluto local até ele", () => {
    const cmd = (command: string) => parseEditableConfig({ ...base, claudeCode: { command } }).ok;
    for (const ok of [
      "claude",
      "claude.exe",
      "claude.cmd",
      "CLAUDE.EXE",
      "C:\\Users\\x\\.local\\bin\\claude.exe",
      "C:/Program Files/nodejs/Claude.cmd",
      "/usr/local/bin/claude",
    ]) {
      expect(cmd(ok), ok).toBe(true);
    }
    for (const bad of [
      "\\\\servidor\\share\\claude.exe",
      "//servidor/share/claude",
      "bin\\claude.exe",
      "./claude",
      "..\\claude.cmd",
      "C:claude.exe",
      "C:\\Windows\\System32\\cmd.exe",
      "/bin/sh",
      "node",
      "claude --dangerously-skip-permissions",
      "claude.bat",
    ]) {
      expect(cmd(bad), bad).toBe(false);
    }
    const r = parseEditableConfig({ ...base, claudeCode: { command: "\\\\servidor\\claude.exe" } });
    if (!r.ok) expect(r.issues[0]?.message).toMatch(/claude/);
  });

  it("identificador de modelo não pode começar com '-' (seria lido como opção do CLI)", () => {
    for (const model of ["-p", "--settings", "-sonnet"]) {
      expect(parseEditableConfig(withParticipant(0, { provider: "claude-code", model })).ok, model).toBe(false);
      expect(parseEditableConfig(withParticipant(1, { provider: "chatgpt-plan", model })).ok, model).toBe(false);
    }
  });

  it("as cores padrão têm contraste suficiente com o palco", () => {
    for (const color of [base.host.accent, ...base.participants.map((p) => p.accent)]) {
      expect(contrastRatio(color, STAGE_BACKGROUND)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("monta o roster com ids neutros, marcador de simulação e modelo só para reais", () => {
    const roster = buildRoster({
      ...DEFAULT_STUDIO_CONFIG,
      participants: [
        { ...DEFAULT_STUDIO_CONFIG.participants[0], provider: "claude-code", model: "sonnet", providerLabel: "Anthropic" },
        DEFAULT_STUDIO_CONFIG.participants[1],
      ],
    });
    expect(roster.map((p) => p.id)).toEqual(["ai-1", "host", "ai-2"]);
    expect(roster[0]).toMatchObject({ providerKind: "claude-code", modelId: "sonnet", simulated: false, provider: "Anthropic" });
    expect(roster[2]).toMatchObject({ providerKind: "simulated", modelId: null, simulated: true });
    expect(roster[1]).toMatchObject({ role: "host", modelId: null, simulated: false });
  });

  it("configuração salva inválida cai no padrão, preservando a confirmação de créditos", () => {
    expect(parseStoredConfig({ lixo: true }).config).toEqual(DEFAULT_STUDIO_CONFIG);
    const ok = parseStoredConfig({ ...DEFAULT_STUDIO_CONFIG, safety: { creditsConfirmedAt: "2026-12-07T10:00:00.000Z" } });
    expect(ok.config.safety.creditsConfirmedAt).toBe("2026-12-07T10:00:00.000Z");
  });

  it("sugere nomes legíveis a partir do ID técnico, sem tabela de nomes", () => {
    expect(humanizeModelId("acme-sonnet-5-5")).toBe("Acme Sonnet 5.5");
    expect(humanizeModelId("gpt-6.2-sol")).toBe("GPT 6.2 Sol");
    expect(humanizeModelId("modelo-x-2-1-20261201")).toBe("Modelo X 2.1");
  });
});

describe("nenhum nome de modelo fixo no código (ADR 0009)", () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.(ts|html|css)$/.test(name) ? [path] : [];
    });
  }

  it("src/ não contém IDs de modelos concretos nem roster fixo", () => {
    const offenders: string[] = [];
    // IDs concretos de modelos (família + versão numérica), como "claude-sonnet-5-5" ou "gpt-6.2-sol".
    const concrete = /\b(claude-(opus|sonnet|haiku|fable)-\d|gpt-\d+(\.\d+)?-[a-z]+|gpt-\d+o\b)/i;
    for (const file of files(join(import.meta.dirname, "../../src"))) {
      const text = readFileSync(file, "utf8");
      if (concrete.test(text)) offenders.push(file);
      if (/DEFAULT_ROSTER/.test(text)) offenders.push(`${file} (DEFAULT_ROSTER)`);
    }
    expect(offenders).toEqual([]);
  });
});
