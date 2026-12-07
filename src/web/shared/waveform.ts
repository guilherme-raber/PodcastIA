import type { LevelSource } from "./levels.ts";

export interface WaveformOptions {
  readonly accent: string;
  readonly source: LevelSource;
  /** Realce (participante com a palavra). */
  readonly emphasized: () => boolean;
}

/**
 * Desenha uma onda horizontal afunilada nas pontas, em três camadas.
 * A amplitude segue o LevelSource com ataque rápido e decaimento suave.
 */
export class WaveformRenderer {
  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  readonly #options: WaveformOptions;
  #level = 0;
  #emphasis = 0;
  #phase = Math.random() * Math.PI * 2;
  #lastTime = 0;

  constructor(canvas: HTMLCanvasElement, options: WaveformOptions) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponível");
    this.#canvas = canvas;
    this.#ctx = ctx;
    this.#options = options;
  }

  /** Ajusta a resolução interna ao tamanho CSS × devicePixelRatio. */
  resize(cssWidth: number, cssHeight: number, pixelRatio: number): void {
    this.#canvas.width = Math.round(cssWidth * pixelRatio);
    this.#canvas.height = Math.round(cssHeight * pixelRatio);
    this.#ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  draw(timeMs: number, cssWidth: number, cssHeight: number): void {
    const dt = this.#lastTime ? Math.min(0.1, (timeMs - this.#lastTime) / 1000) : 1 / 60;
    this.#lastTime = timeMs;

    const target = Math.max(0, Math.min(1, this.#options.source.read(timeMs)));
    const rate = target > this.#level ? 18 : 6;
    this.#level += (target - this.#level) * Math.min(1, rate * dt);
    const wantEmphasis = this.#options.emphasized() ? 1 : 0;
    this.#emphasis += (wantEmphasis - this.#emphasis) * Math.min(1, 5 * dt);
    this.#phase += dt * (1.2 + this.#level * 5);

    const ctx = this.#ctx;
    const w = cssWidth;
    const h = cssHeight;
    const mid = h / 2;
    ctx.clearRect(0, 0, w, h);

    const amp = (h * 0.42) * (0.025 + this.#level * 0.975);
    const layers = [
      { freq: 1.6, speed: 1, alpha: 1, width: 2.2 },
      { freq: 2.7, speed: -1.4, alpha: 0.45, width: 1.4 },
      { freq: 4.1, speed: 2.1, alpha: 0.22, width: 1 },
    ];
    const baseAlpha = 0.28 + 0.72 * this.#emphasis;

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = this.#options.accent;
    ctx.shadowColor = this.#options.accent;

    for (const layer of layers) {
      ctx.globalAlpha = baseAlpha * layer.alpha;
      ctx.lineWidth = layer.width;
      ctx.shadowBlur = 14 * this.#emphasis * layer.alpha;
      ctx.beginPath();
      const steps = 120;
      for (let i = 0; i <= steps; i++) {
        const x = i / steps;
        const envelope = Math.sin(Math.PI * x) ** 1.6;
        const wave =
          Math.sin(x * Math.PI * 2 * layer.freq + this.#phase * layer.speed) * 0.7 +
          Math.sin(x * Math.PI * 2 * layer.freq * 2.3 - this.#phase * layer.speed * 1.7) * 0.3;
        const y = mid + wave * envelope * amp;
        if (i === 0) ctx.moveTo(x * w, y);
        else ctx.lineTo(x * w, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }
}
