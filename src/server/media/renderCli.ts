import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resolveDataDir } from "../dataDir.ts";
import { buildEpisodePackage } from "../studio/episodePackage.ts";
import { renderEpisode } from "./render.ts";

/**
 * Uso: npm run render -- [pasta-do-episódio | "ultimo"] [--remontar]
 * --remontar refaz faixas, mix, transcrição e legendas a partir dos clipes antes do render.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataDir = resolveDataDir(process.env);
  let dir = args.find((a) => !a.startsWith("--")) ?? "ultimo";
  if (dir === "ultimo") {
    const root = join(dataDir, "episodes");
    const all = (await readdir(root)).sort();
    if (all.length === 0) throw new Error("Nenhum episódio gravado.");
    dir = join(root, all.at(-1)!);
  }
  dir = resolve(dir);
  if (args.includes("--remontar") || !existsSync(join(dir, "transcript.json"))) {
    const summary = await buildEpisodePackage(dir);
    console.log(`pacote: ${summary.clips} clipes, ${(summary.durationMs / 1000).toFixed(1)} s, ${summary.cues} legendas, ganho do mix ${summary.mixGain.toFixed(3)}`);
  }
  const ffmpeg = process.env.PODCASTIA_FFMPEG ?? join(dataDir, "tools", "ffmpeg", "bin", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
  const fontsDir = process.env.PODCASTIA_FONTS ?? join(process.env.SYSTEMROOT ?? "C:\\Windows", "Fonts");
  let lastShown = "";
  const result = await renderEpisode(dir, {
    ffmpeg,
    fontsDir,
    log: (line) => {
      const t = line.slice(8, 16);
      if (t !== lastShown && t.endsWith("0")) {
        lastShown = t;
        process.stdout.write(`\r${line}   `);
      }
    },
  });
  console.log(`\nMP4: ${result.output}\nduração ${(result.durationMs / 1000).toFixed(1)} s · render em ${(result.elapsedMs / 1000).toFixed(1)} s`);
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exit(1);
});
