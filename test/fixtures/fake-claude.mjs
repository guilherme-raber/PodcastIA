// Executável FALSO do Claude Code, só para testes. Uso: node fake-claude.mjs <relatorio.json> <cenario> [args do CLI...]
// Registra argumentos, entrada padrão, variáveis de ambiente e o diretório de trabalho, e simula a saída stream-json.
import { appendFileSync, readdirSync, writeFileSync } from "node:fs";

const [reportPath, initialScenario, ...args] = process.argv.slice(2);
let scenario = initialScenario;

let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (stdin += d));
process.stdin.on("end", run);

const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

function report() {
  writeFileSync(
    reportPath,
    JSON.stringify({ args, stdin, envKeys: Object.keys(process.env), cwd: process.cwd(), cwdEntries: readdirSync(process.cwd()) }),
  );
}

function run() {
  report();
  if (args[0] === "--version") {
    process.stdout.write("9.9.9 (Claude Code falso)\n");
    return process.exit(0);
  }
  if (args[0] === "auth" && args[1] === "status") {
    const method = scenario === "api-key" ? "api_key" : scenario === "logged-out" ? "none" : "claude.ai";
    out({ loggedIn: method !== "none", authMethod: method, email: "pessoa@exemplo.com", configDirectory: "/tmp/x" });
    return process.exit(method === "none" ? 1 : 0);
  }
  if (args[0] === "auth" && args[1] === "login") {
    // Cada login iniciado deixa uma linha: testa que um clique duplo abre um processo só.
    appendFileSync(`${reportPath}.logins`, "login\n");
    return setTimeout(() => process.exit(0), 300);
  }
  if (args[0] === "auth") return process.exit(0);

  const model = "claude-modelo-teste-5-5";
  const delta = (text) => out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
  out({ type: "system", subtype: "init", model });
  // Cenários de limite: o evento chega e, se o PodcastIA não parar, a fala segue como "ok".
  const rateLimit = {
    overage: { status: "allowed", rateLimitType: "overage", utilization: 0.1 },
    "warning-credits-on": { status: "allowed_warning", utilization: 0.92, overageEnabled: true },
    "warning-credits-off": { status: "allowed_warning", utilization: 0.92, overageEnabled: false },
  }[scenario];
  if (rateLimit) {
    out({ type: "rate_limit_event", rate_limit_info: rateLimit, uuid: "u", session_id: "s" });
    scenario = "ok";
  }
  switch (scenario) {
    case "ok": {
      out({ type: "stream_event", event: { type: "message_start", message: { model, content: [] } } });
      for (const piece of [">> ai", "-2\nOlá, ", "esta é a primeira frase. ", "E esta é a segunda."]) delta(piece);
      out({ type: "assistant", message: { model, content: [{ type: "text", text: "(ignorado: já houve deltas)" }] } });
      out({ type: "result", subtype: "success", is_error: false, result: "ok", modelUsage: { [model]: { inputTokens: 10 } } });
      return process.exit(0);
    }
    case "quota": {
      out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1893456000, utilization: 1 } });
      return setTimeout(() => process.exit(0), 50);
    }
    case "limit-result": {
      out({ type: "result", subtype: "error_during_execution", is_error: true, result: "You've hit your session limit · resets 3:45pm" });
      return process.exit(1);
    }
    case "auth": {
      process.stderr.write("Not logged in · Please run /login\n");
      return process.exit(1);
    }
    case "hang":
      // Fala devagar e nunca termina: testa interrupção e tempo limite.
      delta(">> todos\nComeço ");
      return setInterval(() => {}, 1000);
    default:
      process.stderr.write(`cenário desconhecido: ${scenario}\n`);
      return process.exit(2);
  }
}
