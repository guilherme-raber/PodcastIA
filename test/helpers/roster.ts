import { buildRoster, DEFAULT_STUDIO_CONFIG, type StudioConfig } from "../../src/core/studio/config.ts";

/** Configuração de teste: nomes fictícios, nenhum modelo real. */
export const TEST_CONFIG: StudioConfig = {
  ...DEFAULT_STUDIO_CONFIG,
  participants: [
    { ...DEFAULT_STUDIO_CONFIG.participants[0], displayName: "Alfa" },
    { ...DEFAULT_STUDIO_CONFIG.participants[1], displayName: "Beta" },
  ],
};

export const TEST_ROSTER = buildRoster(TEST_CONFIG);
