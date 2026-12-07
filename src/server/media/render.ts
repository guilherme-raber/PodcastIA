import { spawn } from "node:child_process";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildCues, toAss, type TimedClip } from "../../core/audio/captions.ts";

/**
 * Render local do episódio (PoC-6): MP4 1920×1080 H.264 + AAC 48 kHz, só com filtros do FFmpeg
 * (sem OBS, sem navegador). Usa apenas o pacote gravado: manifesto (identidade imutável), faixas
 * por participante (ondas reais via `showwaves`), mix e os clipes (legendas e destaque de quem fala).
 * Parâmetros conforme a recomendação de envio do YouTube (High, 4:2:0, 2 B-frames, GOP = fps/2,
 * AAC-LC 48 kHz estéreo 384 kbps, faststart).
 */

export const RENDER = { width: 1920, height: 1080, fps: 30, videoBitrate: "8M", audioBitrate: "384k" } as const;

const BACKGROUND = "0x060709";
const PANEL = "0x101217";
const TEXT = "0xECE7DE";

interface ManifestParticipant {
  readonly id: string;
  readonly role: "host" | "ai";
  readonly displayName: string;
  readonly provider: string;
  readonly accent: string;
}

export interface RenderOptions {
  readonly ffmpeg: string;
  /** Pasta de fontes do sistema (Windows: C:\Windows\Fonts). */
  readonly fontsDir: string;
  readonly log?: (line: string) => void;
}

export interface RenderResult {
  readonly output: string;
  readonly durationMs: number;
  readonly elapsedMs: number;
}

const hex = (accent: string) => `0x${accent.replace("#", "").toUpperCase()}`;

function pickFont(dir: string, names: readonly string[]): string {
  for (const n of names) if (existsSync(join(dir, n))) return join(dir, n);
  throw new Error(`Nenhuma fonte encontrada em ${dir} (${names.join(", ")}).`);
}

/** Intervalos (s) em que cada participante tem voz tocando, para o destaque do painel. */
function speakingIntervals(clips: readonly TimedClip[], id: string): Array<[number, number]> {
  const spans = clips
    .filter((c) => c.speakerId === id)
    .map((c) => [c.startMs / 1000, (c.cutAtMs ?? c.startMs + c.durationMs) / 1000] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s[0] - last[1] < 0.6) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  return merged;
}

interface Layout {
  readonly order: readonly ManifestParticipant[];
  readonly panelW: number;
  readonly gap: number;
  readonly x0: number;
  readonly panelY: number;
  readonly panelH: number;
}

function layoutOf(participants: readonly ManifestParticipant[]): Layout {
  const ais = participants.filter((p) => p.role === "ai");
  const order = [...ais.slice(0, 1), ...participants.filter((p) => p.role === "host"), ...ais.slice(1)];
  const panelW = 560;
  const gap = 40;
  return { order, panelW, gap, x0: (RENDER.width - (3 * panelW + 2 * gap)) / 2, panelY: 230, panelH: 540 };
}

/** Quadro fixo (cabeçalho, painéis, nomes, fornecedores): desenhado uma única vez. */
export function buildStaticGraph(participants: readonly ManifestParticipant[]): string {
  const { order, panelW, gap, x0, panelY, panelH } = layoutOf(participants);
  const f: string[] = [
    `drawtext=fontfile=font-bold.ttf:textfile=show.txt:fontsize=40:fontcolor=${TEXT}:x=${x0}:y=78`,
    `drawtext=fontfile=font.ttf:textfile=topic.txt:fontsize=34:fontcolor=${TEXT}@0.72:x=${x0}:y=140`,
  ];
  order.forEach((p, i) => {
    const x = x0 + i * (panelW + gap);
    f.push(`drawbox=x=${x}:y=${panelY}:w=${panelW}:h=${panelH}:color=${PANEL}:t=fill`);
    f.push(`drawtext=fontfile=font-bold.ttf:textfile=name-${p.id}.txt:fontsize=48:fontcolor=${TEXT}:x=${x}+(${panelW}-text_w)/2:y=${panelY + 60}`);
    f.push(`drawtext=fontfile=font.ttf:textfile=provider-${p.id}.txt:fontsize=30:fontcolor=${hex(p.accent)}:x=${x}+(${panelW}-text_w)/2:y=${panelY + 128}`);
  });
  return `color=c=${BACKGROUND}:s=${RENDER.width}x${RENDER.height}:r=1:d=1,${f.join(",")}[out]`;
}

/**
 * Parte que muda a cada quadro: ondas reais de cada faixa, barra de quem está falando e legendas.
 * Entradas: 0..2 faixas (na ordem do palco), 3 mix, 4 quadro fixo (imagem em loop).
 */
export function buildFilterGraph(participants: readonly ManifestParticipant[], clips: readonly TimedClip[]): string {
  const { order, panelW, gap, x0, panelY } = layoutOf(participants);
  const parts: string[] = [`[4:v]format=yuv420p[bg]`];
  let chain = "bg";
  order.forEach((p, i) => {
    const x = x0 + i * (panelW + gap);
    parts.push(`[${i}:a]aformat=channel_layouts=mono,showwaves=s=${panelW - 60}x240:mode=cline:rate=${RENDER.fps}:colors=${hex(p.accent)}:scale=sqrt:draw=full,format=rgba[w${i}]`);
    parts.push(`[${chain}][w${i}]overlay=x=${x + 30}:y=${panelY + 230}:eof_action=pass[o${i}]`);
    chain = `o${i}`;
    const intervals = speakingIntervals(clips, p.id);
    if (intervals.length > 0) {
      const enable = intervals.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join("+");
      parts.push(`[${chain}]drawbox=x=${x}:y=${panelY}:w=${panelW}:h=8:color=${hex(p.accent)}:t=fill:enable='${enable}'[b${i}]`);
      chain = `b${i}`;
    }
  });
  parts.push(`[${chain}]ass=captions.ass:fontsdir=.[vout]`);
  return parts.join(";\n");
}

export async function renderEpisode(dir: string, options: RenderOptions): Promise<RenderResult> {
  const started = Date.now();
  const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as {
    showName: string;
    topic: string;
    participants: ManifestParticipant[];
  };
  const transcript = JSON.parse(await readFile(join(dir, "transcript.json"), "utf8")) as { durationMs: number };
  const events = (await readFile(join(dir, "events.jsonl"), "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
  const names = new Map(manifest.participants.map((p) => [p.id, p.displayName]));
  const clips: TimedClip[] = events
    .filter((e) => e.type === "audio.clip")
    .map((e) => ({
      speakerId: e.participantId as string,
      speakerName: names.get(e.participantId as string) ?? String(e.participantId),
      text: e.text as string,
      startMs: e.startMs as number,
      durationMs: e.durationMs as number,
      cutAtMs: (e.cutAtMs as number | null) ?? null,
    }));

  const work = join(dir, "render-work");
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await mkdir(join(dir, "render"), { recursive: true });
  // Fontes do sistema copiadas só para este render (não são redistribuídas).
  await copyFile(pickFont(options.fontsDir, ["segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"]), join(work, "font.ttf"));
  await copyFile(pickFont(options.fontsDir, ["seguisb.ttf", "segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"]), join(work, "font-bold.ttf"));
  const write = (name: string, text: string) => writeFile(join(work, name), text.replace(/\r?\n/g, " "), "utf8");
  await write("show.txt", manifest.showName);
  await write("topic.txt", manifest.topic);
  for (const p of manifest.participants) {
    await write(`name-${p.id}.txt`, p.displayName);
    await write(`provider-${p.id}.txt`, p.provider);
  }
  await writeFile(join(work, "captions.ass"), toAss(buildCues(clips), { font: "Segoe UI", size: 46, marginV: 64 }), "utf8");

  const durationS = transcript.durationMs / 1000;
  const order = [...manifest.participants.filter((p) => p.role === "ai").slice(0, 1), ...manifest.participants.filter((p) => p.role === "host"), ...manifest.participants.filter((p) => p.role === "ai").slice(1)];
  await writeFile(join(work, "static.txt"), buildStaticGraph(manifest.participants), "utf8");
  await writeFile(join(work, "graph.txt"), buildFilterGraph(manifest.participants, clips), "utf8");
  await runFfmpeg(options.ffmpeg, ["-hide_banner", "-y", "-/filter_complex", "static.txt", "-map", "[out]", "-frames:v", "1", "static.png"], work);
  const output = join(dir, "render", "episodio.mp4");
  const args = [
    "-hide_banner",
    "-y",
    ...order.flatMap((p) => ["-i", join(dir, "audio", `${p.id}.wav`)]),
    "-i",
    join(dir, "audio", "mix.wav"),
    "-loop",
    "1",
    "-framerate",
    String(RENDER.fps),
    "-i",
    "static.png",
    "-/filter_complex",
    "graph.txt",
    "-map",
    "[vout]",
    "-map",
    `${order.length}:a`,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(RENDER.fps),
    "-g",
    String(RENDER.fps / 2),
    "-bf",
    "2",
    "-b:v",
    RENDER.videoBitrate,
    "-maxrate",
    "12M",
    "-bufsize",
    "16M",
    "-c:a",
    "aac",
    "-b:a",
    RENDER.audioBitrate,
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    "-map_metadata",
    "-1",
    "-fflags",
    "+bitexact",
    "-flags:v",
    "+bitexact",
    "-flags:a",
    "+bitexact",
    "-t",
    durationS.toFixed(3),
    output,
  ];
  await runFfmpeg(options.ffmpeg, args, work, options.log);
  await rm(work, { recursive: true, force: true });
  return { output, durationMs: transcript.durationMs, elapsedMs: Date.now() - started };
}

function runFfmpeg(ffmpeg: string, args: readonly string[], cwd: string, log?: (line: string) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { cwd, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let tail = "";
    proc.stderr.setEncoding("utf8").on("data", (d: string) => {
      tail = (tail + d).slice(-4000);
      const m = /time=(\d+:\d+:\d+\.\d+)/.exec(d);
      if (m && log) log(`render: ${m[1]}`);
    });
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`FFmpeg falhou (código ${code}): ${tail.slice(-1500)}`))));
  });
}
