import { startApp } from "./app.ts";
import { loadConfig } from "./config.ts";

function log(message: string): void {
  const time = new Date().toLocaleTimeString("pt-BR", { hour12: false });
  console.log(`[${time}] ${message}`);
}

async function main(): Promise<void> {
  const config = loadConfig(process.argv.slice(2), process.env);
  let app;
  try {
    app = await startApp({ ...config, log });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new Error(
        `A porta ${config.port} já está em uso. Feche a outra instância ou defina outra porta:\n` +
          `  $env:PODCASTIA_PORT = "5181"; npm run ${config.mode === "dev" ? "dev" : "start"}`,
      );
    }
    throw error;
  }

  console.log("");
  console.log(`  PodcastIA — PoC-0 (${config.mode === "dev" ? "desenvolvimento" : "produção"})`);
  console.log(`  Controle:  ${app.url}/control/`);
  console.log(`  Palco/OBS: ${app.url}/stage/   (Browser Source 1920×1080)`);
  console.log(`  Acessível somente nesta máquina (${config.host}). Ctrl+C para encerrar.`);
  console.log("");

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    log(`${signal} recebido; encerrando...`);
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  console.error(`\nErro ao iniciar: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
