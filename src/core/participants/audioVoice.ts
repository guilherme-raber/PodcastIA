import type { Clock } from "../clock.ts";
import { heardText, wordTimings } from "../audio/speechTiming.ts";
import type { SpeechCallbacks, SpeechHandle, Voice } from "./contracts.ts";

/**
 * Voice com áudio sintetizado localmente (PoC-2/3/4).
 *
 * - `synthesize` gera o clipe (processo de TTS local); `prefetch` adianta a próxima frase
 *   enquanto a atual toca, para não haver silêncio entre frases.
 * - O relógio de mídia é o tempo ativo do episódio (`mediaNow`): pausar congela o áudio e o texto,
 *   e retomar continua do mesmo ponto (o tempo ativo também não anda durante a pausa).
 * - Cada clipe tocado é entregue a `onClip` com o instante de início e, se houve corte, o instante
 *   do corte, para montar as faixas e as legendas exatamente como foram ouvidas.
 * - Se a síntese falhar, o texto é apresentado sem áudio e o erro é informado (`onError`).
 */

export interface SynthesizedClip {
  readonly file: string;
  readonly durationMs: number;
  readonly sampleRate: number;
}

export interface PlayedClip {
  readonly file: string;
  readonly text: string;
  readonly startMs: number;
  readonly durationMs: number;
  readonly sampleRate: number;
  /** Instante (tempo do episódio) do corte; null = tocou inteiro. */
  readonly cutAtMs: number | null;
}

export interface AudioVoiceOptions {
  readonly clock: Clock;
  readonly synthesize: (text: string) => Promise<SynthesizedClip>;
  readonly mediaNow: () => number;
  readonly onClip: (clip: PlayedClip) => void;
  readonly onError: (error: unknown, text: string) => void;
  /** Clipe sintetizado que não será tocado (fala cancelada antes, pré-busca descartada). */
  readonly discard?: (file: string) => void;
  /** Ritmo usado só quando a síntese falha (ms por caractere). */
  readonly fallbackMsPerChar?: number;
}

export interface AudioVoice extends Voice {
  prefetch(text: string): void;
}

/** Intervalo de atualização do texto revelado (ms). */
const TICK_MS = 50;

export function createAudioVoice(options: AudioVoiceOptions): AudioVoice {
  const { clock } = options;
  const pending = new Map<string, Promise<SynthesizedClip>>();

  const discard = (p: Promise<SynthesizedClip>) =>
    p.then(
      (c) => c.file && options.discard?.(c.file),
      () => {},
    );
  /** Uma fala cancelada leva junto as frases seguintes já pré-sintetizadas (não serão faladas). */
  const dropPending = () => {
    for (const p of pending.values()) void discard(p);
    pending.clear();
  };

  const obtain = (text: string): Promise<SynthesizedClip> => {
    const cached = pending.get(text);
    if (cached) {
      pending.delete(text);
      return cached;
    }
    return options.synthesize(text);
  };

  return {
    prefetch(text: string) {
      if (pending.has(text) || pending.size > 8) return;
      const p = options.synthesize(text);
      p.catch(() => {}); // o erro aparece quando a frase for falada
      pending.set(text, p);
    },

    speak(text: string, callbacks: SpeechCallbacks): SpeechHandle {
      let finished = false;
      let paused = false;
      let clip: SynthesizedClip | null = null;
      let timings: ReturnType<typeof wordTimings> = [];
      let startMs = 0; // tempo do episódio em que o clipe começou a tocar
      let elapsedAtPause = 0;
      let playStartClock = 0;
      let playing = false;
      let stopTick: (() => void) | null = null;
      let lastPresented = "";

      const elapsed = () => (playing ? elapsedAtPause + (clock.now() - playStartClock) : elapsedAtPause);

      const tick = () => {
        stopTick = null;
        if (finished || !playing || !clip) return;
        const e = elapsed();
        const heard = heardText(timings, e);
        if (heard !== lastPresented) {
          lastPresented = heard;
          callbacks.onProgress(heard);
        }
        if (e >= clip.durationMs) {
          finished = true;
          playing = false;
          if (lastPresented !== text) callbacks.onProgress(text);
          if (clip.file) options.onClip({ file: clip.file, text, startMs, durationMs: clip.durationMs, sampleRate: clip.sampleRate, cutAtMs: null });
          callbacks.onEnd();
          return;
        }
        stopTick = clock.schedule(tick, Math.min(TICK_MS, clip.durationMs - e));
      };

      const start = () => {
        if (finished || paused || !clip || playing) return;
        playing = true;
        playStartClock = clock.now();
        if (elapsedAtPause === 0) startMs = options.mediaNow();
        tick();
      };

      const fallback = (error: unknown) => {
        options.onError(error, text);
        if (finished) return;
        // Sem áudio: apresenta o texto num ritmo de fala para a conversa seguir.
        clip = { file: "", durationMs: Math.max(400, text.length * (options.fallbackMsPerChar ?? 60)), sampleRate: 0 };
        timings = wordTimings(text, clip.durationMs);
        start();
      };

      obtain(text).then(
        (c) => {
          if (finished) {
            if (c.file) options.discard?.(c.file); // cancelada antes de tocar
            return;
          }
          clip = c;
          timings = wordTimings(text, c.durationMs);
          start();
        },
        fallback,
      );

      return {
        pause() {
          if (finished || paused) return;
          paused = true;
          if (playing) {
            elapsedAtPause = elapsed();
            playing = false;
            stopTick?.();
            stopTick = null;
          }
        },
        resume() {
          if (finished || !paused) return;
          paused = false;
          start();
        },
        cancel() {
          if (finished) return;
          finished = true;
          dropPending();
          stopTick?.();
          stopTick = null;
          const wasStarted = playing || elapsedAtPause > 0;
          playing = false;
          if (clip && clip.file && wasStarted) {
            options.onClip({ file: clip.file, text, startMs, durationMs: clip.durationMs, sampleRate: clip.sampleRate, cutAtMs: options.mediaNow() });
          }
        },
      };
    },
  };
}
