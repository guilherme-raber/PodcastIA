import { setImmediate as nextMacrotask } from "node:timers/promises";
import type { Clock } from "../../src/core/clock.ts";

interface Timer {
  readonly id: number;
  readonly at: number;
  readonly callback: () => void;
}

/**
 * Relógio manual e determinístico. `advance` dispara os temporizadores em ordem
 * e drena microtarefas entre eles (para que geradores assíncronos avancem).
 */
export class ManualClock implements Clock {
  #now = 0;
  #seq = 0;
  #timers: Timer[] = [];

  now(): number {
    return this.#now;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer: Timer = { id: ++this.#seq, at: this.#now + Math.max(0, delayMs), callback };
    this.#timers.push(timer);
    return () => {
      this.#timers = this.#timers.filter((t) => t !== timer);
    };
  }

  get pendingTimers(): number {
    return this.#timers.length;
  }

  async flush(): Promise<void> {
    await nextMacrotask();
  }

  async advance(ms: number): Promise<void> {
    const target = this.#now + ms;
    await this.flush();
    for (;;) {
      const next = this.#timers
        .filter((t) => t.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.#timers = this.#timers.filter((t) => t !== next);
      this.#now = next.at;
      next.callback();
      await this.flush();
    }
    this.#now = target;
    await this.flush();
  }

  /** Avança em passos até `predicate` ser verdadeiro (ou estourar `limitMs`). */
  async advanceUntil(predicate: () => boolean, limitMs = 120_000, stepMs = 50): Promise<void> {
    let spent = 0;
    while (!predicate()) {
      if (spent >= limitMs) throw new Error(`Condição não atingida em ${limitMs} ms simulados`);
      await this.advance(stepMs);
      spent += stepMs;
    }
  }
}
