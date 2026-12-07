// Modelo de custos da PoC-1a. Executar: node docs/estudos/custos-poc-1a.mjs
// Simula turno a turno um episódio com duas IAs. Preços: USD por 1M de tokens,
// páginas oficiais consultadas em 2026-12-07 (ver docs/estudos/poc-1a-viabilidade.md).

const PRICES = {
  // input, write (escrita de cache, TTL curto), read (leitura de cache), output
  "claude-haiku-5-5": { input: 0.1, write: 0.125, read: 0.01, output: 0.5, note: "≤100K tokens de prompt" },
  "claude-sonnet-5-5": { input: 2, write: 2.5, read: 0.1, output: 10 },
  "claude-opus-5-5": { input: 4, write: 5, read: 0.2, output: 20 },
  "gpt-6-luna": { input: 0.1, write: 0.125, read: 0.01, output: 0.5, note: "escrita estimada em 1,25× (regra de 5.6+)" },
  "gpt-6.2-sol": { input: 2, write: 2.5, read: 0.1, output: 10 },
  "gpt-6.2-astra": { input: 8, write: 10, read: 0.4, output: 40 },
};

const SCENARIOS = {
  otimista: { wpm: 140, tokPerWord: 1.5, system: 1500, thinking: 1.0, cache: true },
  provavel: { wpm: 150, tokPerWord: 1.8, system: 2500, thinking: 1.5, cache: true },
  // Mesmo cenário sem cache: isola o efeito do cache de prompt.
  provavel_sem_cache: { wpm: 150, tokPerWord: 1.8, system: 2500, thinking: 1.5, cache: false },
  pessimista: { wpm: 170, tokPerWord: 2.2, system: 4000, thinking: 3.0, cache: false },
};

const COMMON = {
  speechFraction: 0.95, // fração do episódio com alguém falando
  aiShare: 0.8, // fração do episódio falada pelas IAs (o resto: apresentador e pausas)
  turnSeconds: 25, // duração média de uma fala de IA
  tagOverhead: 1.1, // rótulos de quem fala, formatação do histórico
  retryMargin: 1.1, // falhas e repetições de chamadas
};

function simulate(minutes, s) {
  const turns = Math.round((minutes * COMMON.aiShare * 60) / COMMON.turnSeconds);
  const turnWords = (s.wpm * COMMON.turnSeconds) / 60;
  const outPerTurn = turnWords * s.tokPerWord * s.thinking;
  const transcriptAt = (t) => t * s.wpm * s.tokPerWord * COMMON.speechFraction * COMMON.tagOverhead;
  const perAi = [
    { input: 0, write: 0, read: 0, output: 0, lastPrefix: 0 },
    { input: 0, write: 0, read: 0, output: 0, lastPrefix: 0 },
  ];
  let maxPrefix = 0;
  for (let i = 0; i < turns; i++) {
    const t = (i / turns) * minutes;
    const ai = perAi[i % 2];
    const prefix = s.system + transcriptAt(t);
    maxPrefix = Math.max(maxPrefix, prefix);
    if (s.cache) {
      const read = ai.lastPrefix;
      ai.read += read;
      ai.write += prefix - read;
      ai.lastPrefix = prefix;
    } else ai.input += prefix;
    ai.output += outPerTurn;
  }
  return { turns, perAi, maxPrefix, ttsChars: minutes * COMMON.aiShare * s.wpm * 6 };
}

function cost(usage, p) {
  return (
    ((usage.input * p.input + usage.write * p.write + usage.read * p.read + usage.output * p.output) / 1e6) *
    COMMON.retryMargin
  );
}

const fmt = (n) => (n < 0.01 ? n.toFixed(4) : n.toFixed(2));
const pairs = [
  ["claude-haiku-5-5", "gpt-6-luna", "econômico"],
  ["claude-sonnet-5-5", "gpt-6.2-sol", "intermediário"],
  ["claude-opus-5-5", "gpt-6.2-astra", "topo de linha"],
];

for (const [name, s] of Object.entries(SCENARIOS)) {
  console.log(`\n## Cenário ${name} (${s.wpm} ppm, ${s.tokPerWord} tok/palavra, prompt ${s.system}, raciocínio ×${s.thinking}, cache ${s.cache ? "sim" : "não"})`);
  for (const minutes of [30, 60, 90]) {
    const sim = simulate(minutes, s);
    const tokens = sim.perAi.map((a) => Math.round(a.input + a.write + a.read));
    const parts = pairs.map(([a, b, label]) => {
      const total = cost(sim.perAi[0], PRICES[a]) + cost(sim.perAi[1], PRICES[b]);
      return `${label}: US$ ${fmt(total)}`;
    });
    console.log(
      `- ${minutes} min: ${sim.turns} falas de IA; prompt final ≈ ${Math.round(sim.maxPrefix / 1000)}K tokens; entrada por IA ≈ ${Math.round(tokens[0] / 1000)}K tokens; saída por IA ≈ ${Math.round(sim.perAi[0].output / 1000)}K; TTS ≈ ${Math.round(sim.ttsChars / 1000)}K caracteres | ${parts.join(" | ")}`,
    );
  }
}
