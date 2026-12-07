import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_STUDIO_CONFIG, parseStoredConfig, type ConfigIssue, type StudioConfig } from "../../core/studio/config.ts";
import { writeFileAtomic } from "../dataDir.ts";

/** Persistência da configuração do estúdio em `<pasta de dados>/studio.json` (sem segredos). */
export class StudioConfigStore {
  readonly path: string;

  constructor(dataDir: string) {
    this.path = join(dataDir, "studio.json");
  }

  async load(): Promise<{ config: StudioConfig; issues: ConfigIssue[]; created: boolean }> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch {
      return { config: DEFAULT_STUDIO_CONFIG, issues: [], created: true };
    }
    try {
      return { ...parseStoredConfig(JSON.parse(raw)), created: false };
    } catch {
      return {
        config: DEFAULT_STUDIO_CONFIG,
        issues: [{ field: "", message: "studio.json ilegível; usando a configuração padrão." }],
        created: false,
      };
    }
  }

  async save(config: StudioConfig): Promise<void> {
    await writeFileAtomic(this.path, `${JSON.stringify(config, null, 2)}\n`);
  }
}
