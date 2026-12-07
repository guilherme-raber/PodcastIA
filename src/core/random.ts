/** Fonte de aleatoriedade injetável (determinística nos testes). */
export interface Random {
  /** Número em [0, 1). */
  next(): number;
}

/** PRNG mulberry32: pequeno, rápido e suficiente para simulação. */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

export type Range = readonly [min: number, max: number];

export function between(random: Random, [min, max]: Range): number {
  return min + (max - min) * random.next();
}

export function pick<T>(random: Random, items: readonly T[]): T {
  if (items.length === 0) throw new Error("pick: lista vazia");
  return items[Math.floor(random.next() * items.length)] as T;
}
