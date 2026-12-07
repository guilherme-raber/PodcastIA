import { startApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createLogger } from "./log.ts";
import { findForbiddenEnv } from "./providers/processEnv.ts";

const log = createLogger();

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
  console.log(`  PodcastIA — PoC-1b (${config.mode === "dev" ? "desenvolvimento" : "produção"})`);
  console.log(`  Controle:  ${app.url}/control/`);
  console.log(`  Palco:     ${app.url}/stage/`);
  console.log(`  Dados:     ${app.dataDir}  (configuração, credenciais protegidas e registros; fora do projeto)`);
  console.log(`  Acessível somente nesta máquina (${config.host}). Ctrl+C para encerrar.`);
  const forbidden = findForbiddenEnv(process.env);
  if (forbidden.length > 0) {
    console.log("");
    console.log(`  ATENÇÃO: variáveis de chave de API encontradas (${forbidden.join(", ")}).`);
    console.log("  Episódios com participantes reais ficam bloqueados até você removê-las (custo adicional zero).");
  }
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
