import type { Clock } from "../../clock.ts";
import type { SpeechCallbacks, SpeechHandle, Voice } from "../contracts.ts";

export interface SimulatedVoiceTiming {
  readonly baseWordMs: number;
  readonly perCharMs: number;
  readonly commaPauseMs: number;
  readonly sentencePauseMs: number;
}

/** ≈165 palavras/min para palavras de 5 letras — ritmo de conversa falada. */
export const DEFAULT_VOICE_TIMING: SimulatedVoiceTiming = {
  baseWordMs: 90,
  perCharMs: 55,
  commaPauseMs: 180,
  sentencePauseMs: 380,
};

export function wordDurationMs(word: string, timing: SimulatedVoiceTiming = DEFAULT_VOICE_TIMING): number {
  let ms = timing.baseWordMs + timing.perCharMs * word.replace(/[^\p{L}\p{N}]/gu, "").length;
  if (/[,;:]$/.test(word)) ms += timing.commaPauseMs;
  else if (/[.!?…]$/.test(word)) ms += timing.sentencePauseMs;
  return ms;
}

/**
 * Voice simulada: "fala" palavra por palavra usando o relógio.
 * Uma palavra só conta como apresentada quando termina — assim, numa interrupção,
 * o texto apresentado nunca inclui uma palavra pela metade.
 */
export function createSimulatedVoice(options: { clock: Clock; timing?: Partial<SimulatedVoiceTiming> }): Voice {
  const timing = { ...DEFAULT_VOICE_TIMING, ...options.timing };
  const { clock } = options;

  return {
    speak(text: string, callbacks: SpeechCallbacks): SpeechHandle {
      const words = text.split(/\s+/).filter((w) => w.length > 0);
      let index = 0;
      let presented = "";
      let cancelTimer: (() => void) | null = null;
      let dueAt = 0;
      let remainingMs = 0;
      let paused = false;
      let finished = false;

      const schedule = (ms: number) => {
        dueAt = clock.now() + ms;
        cancelTimer = clock.schedule(onTimer, ms);
      };

      const onTimer = () => {
        cancelTimer = null;
        if (finished || paused) return;
        if (index < words.length) {
          presented = presented ? `${presented} ${words[index]}` : (words[index] as string);
          index++;
          callbacks.onProgress(presented);
        }
        if (index >= words.length) {
          finished = true;
          callbacks.onEnd();
          return;
        }
        schedule(wordDurationMs(words[index] as string, timing));
      };

      // Texto vazio termina de forma assíncrona, como uma fala real.
      schedule(words.length > 0 ? wordDurationMs(words[0] as string, timing) : 0);

      return {
        pause() {
          if (finished || paused) return;
          paused = true;
          remainingMs = Math.max(0, dueAt - clock.now());
          cancelTimer?.();
          cancelTimer = null;
        },
        resume() {
          if (finished || !paused) return;
          paused = false;
          schedule(remainingMs);
        },
        cancel() {
          if (finished) return;
          finished = true;
          cancelTimer?.();
          cancelTimer = null;
        },
      };
    },
  };
}
