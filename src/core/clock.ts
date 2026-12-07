/**
 * Relógio injetável. Todo código de tempo do core passa por aqui, o que permite
 * testes determinísticos com um relógio manual.
 */
export interface Clock {
  /** Tempo monotônico em milissegundos. */
  now(): number;
  /** Agenda um callback; devolve uma função que cancela o agendamento. */
  schedule(callback: () => void, delayMs: number): () => void;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  schedule(callback, delayMs) {
    const id = setTimeout(callback, Math.max(0, delayMs));
    return () => clearTimeout(id);
  },
};

export class AbortedError extends Error {
  constructor() {
    super("Operação cancelada");
    this.name = "AbortError";
  }
}

/** Espera `ms` no relógio informado; rejeita com AbortedError se o sinal for abortado. */
export function delay(clock: Clock, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortedError());
      return;
    }
    const onAbort = () => {
      cancel();
      reject(new AbortedError());
    };
    const cancel = clock.schedule(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
