import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, isAbsolute, sep } from "node:path";

/**
 * Pasta de dados do usuário (ADR 0011): configuração, credenciais e registros ficam
 * FORA da pasta do projeto, para nunca entrarem no Git.
 */
export function resolveDataDir(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const custom = env.PODCASTIA_DATA_DIR?.trim();
  if (custom) return resolve(custom);
  if (platform === "win32") return join(env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local"), "PodcastIA");
  return join(env.XDG_DATA_HOME?.trim() || join(home, ".local", "share"), "podcastia");
}

/**
 * Caminho real (segue junções e links simbólicos). Se o caminho ainda não existe, resolve o
 * ancestral existente mais próximo e acrescenta o restante.
 */
function realPath(path: string): string {
  const full = resolve(path);
  try {
    return realpathSync.native(full);
  } catch {
    const parent = dirname(full);
    if (parent === full) return full;
    return join(realPath(parent), basename(full));
  }
}

export function isInside(child: string, parent: string): boolean {
  const rel = relative(realPath(parent), realPath(child));
  // "..dados" é um nome válido dentro da pasta; só ".." ou "../…" saem dela. Outra unidade dá caminho absoluto.
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
}

/** Escrita atômica com permissão só do dono (0600 em sistemas Unix). */
export async function writeFileAtomic(path: string, data: string): Promise<void> {
  await ensureDir(dirname(path));
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, data, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}
