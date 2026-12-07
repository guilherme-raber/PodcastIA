/**
 * LevelSource: de onde vem a intensidade de áudio de cada participante.
 *
 * O visualizador só conhece este contrato. Na PoC-0 os níveis são sintéticos;
 * numa etapa futura, uma implementação lerá o RMS de um AnalyserNode (Web Audio)
 * ligado à reprodução real de cada voz ou ao microfone do apresentador.
 */
export interface LevelSource {
  /** Intensidade em [0, 1] no instante `timeMs` (performance.now()). */
  read(timeMs: number): number;
}

export type SimulatedMode = "silent" | "speaking" | "thinking" | "awaited";

/** Ruído suave 1D determinístico (value noise), em [0, 1]. */
function noise1d(x: number, seed: number): number {
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}

/**
 * Nível sintético com cara de fala: sílabas (~4–5 Hz), pausas entre palavras
 * e variação lenta de intensidade. `mode()` é lido a cada quadro.
 */
export class SimulatedLevelSource implements LevelSource {
  readonly #mode: () => SimulatedMode;
  readonly #seed: number;

  constructor(mode: () => SimulatedMode, seed: number) {
    this.#mode = mode;
    this.#seed = seed;
  }

  read(timeMs: number): number {
    const t = timeMs / 1000;
    switch (this.#mode()) {
      case "silent":
        return 0;
      case "thinking":
        return 0.05 + 0.04 * Math.sin(t * Math.PI * 1.2);
      case "awaited":
        return 0.07 + 0.06 * (0.5 + 0.5 * Math.sin(t * Math.PI * 0.9));
      case "speaking": {
        const syllable = Math.abs(Math.sin(t * Math.PI * 4.6 + 2.2 * noise1d(t * 1.7, this.#seed)));
        const gate = noise1d(t * 2.3, this.#seed + 7) > 0.28 ? 1 : 0.12; // micro-pausas
        const phrase = 0.55 + 0.45 * noise1d(t * 0.35, this.#seed + 13);
        return Math.min(1, (0.25 + 0.75 * syllable ** 0.8) * gate * phrase);
      }
    }
  }
}
