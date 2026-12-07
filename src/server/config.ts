export type ServerMode = "dev" | "prod";

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly mode: ServerMode;
  /** Semente da simulação (opcional) para reproduzir um episódio. */
  readonly seed: number | null;
}

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 5180;

/** Endereços de loopback aceitos. A PoC-0 nunca escuta na rede local. */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "localhost"]);

export function loadConfig(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): ServerConfig {
  const host = env.PODCASTIA_HOST?.trim() || DEFAULT_HOST;
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `PODCASTIA_HOST="${host}" não é um endereço local. A PoC-0 só aceita 127.0.0.1, ::1 ou localhost.`,
    );
  }

  const rawPort = env.PODCASTIA_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PODCASTIA_PORT inválida: "${rawPort}". Use um inteiro entre 1 e 65535.`);
  }

  const rawSeed = env.PODCASTIA_SEED?.trim();
  const seed = rawSeed ? Number(rawSeed) : null;
  if (seed !== null && !Number.isInteger(seed)) throw new Error(`PODCASTIA_SEED inválida: "${rawSeed}".`);

  return { host, port, mode: argv.includes("--dev") ? "dev" : "prod", seed };
}
