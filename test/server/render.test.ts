import { describe, expect, it } from "vitest";
import { buildCues, toAss } from "../../src/core/audio/captions.ts";
import { buildFilterGraph, buildStaticGraph } from "../../src/server/media/render.ts";

const participants = [
  { id: "ai-1", role: "ai" as const, displayName: "GPT-6 Luna", provider: "OpenAI", accent: "#E3A27A" },
  { id: "host", role: "host" as const, displayName: "Claude Opus 5.5", provider: "Apresentador", accent: "#EDE6DA" },
  { id: "ai-2", role: "ai" as const, displayName: "Claude Sonnet 5.5", provider: "Anthropic", accent: "#7CCBB5" },
];
const clips = [
  { speakerId: "host", speakerName: "Claude Opus 5.5", text: "Bem-vindos.", startMs: 0, durationMs: 1200, cutAtMs: null },
  { speakerId: "ai-1", speakerName: "GPT-6 Luna", text: "Obrigada pelo convite {\\b1}.", startMs: 1500, durationMs: 2000, cutAtMs: null },
  { speakerId: "ai-1", speakerName: "GPT-6 Luna", text: "Segunda frase.", startMs: 3600, durationMs: 1000, cutAtMs: 4000 },
];

describe("render (grafo de filtros)", () => {
  it("quadro fixo com identidade de cada participante; nomes vêm de arquivos, nunca no grafo", () => {
    const g = buildStaticGraph(participants);
    expect(g).toContain("textfile=name-ai-1.txt");
    expect(g).toContain("fontcolor=0xE3A27A");
    expect(g).not.toContain("GPT-6 Luna"); // texto livre não é interpolado no grafo (sem escapes frágeis)
  });

  it("uma onda real por faixa, na ordem do palco, destaque nos intervalos de fala e legendas", () => {
    const g = buildFilterGraph(participants, clips);
    expect(g.match(/showwaves/g)).toHaveLength(3);
    expect(g).toContain("[0:a]aformat=channel_layouts=mono,showwaves");
    expect(g).toContain("colors=0x7CCBB5");
    // Falas próximas do mesmo participante viram um intervalo; o corte encerra o intervalo.
    expect(g).toContain("between(t,1.50,4.00)");
    expect(g).toContain("between(t,0.00,1.20)");
    expect(g.trim().endsWith("ass=captions.ass:fontsdir=.[vout]")).toBe(true);
  });

  it("ASS em 1920×1080, sem códigos de formatação vindos do texto", () => {
    const ass = toAss(buildCues(clips), { font: "Segoe UI", size: 46, marginV: 64 });
    expect(ass).toContain("PlayResX: 1920");
    expect(ass).toContain("PlayResY: 1080");
    expect(ass).not.toContain("{\\b1}");
    expect(ass).toMatch(/Dialogue: 0,0:00:00\.\d\d,0:00:01\.\d\d,Default,Claude Opus 5\.5,/);
  });
});
