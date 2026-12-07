import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { AbortedError } from "../../core/clock.ts";
import { ParticipantError, type Mind, type MindEvent, type MindRequest } from "../../core/participants/contracts.ts";
import { buildSystemPrompt, buildTranscriptMessage, SpeechAssembler } from "../../core/participants/conversationPrompt.ts";
import { redact, type Logger } from "../log.ts";
import { childEnv, killTree, spawnExecutable } from "./processEnv.ts";
import { AsyncQueue } from "./streams.ts";

/**
 * Mind pelo Claude Code CLI oficial, não modificado, com o login da assinatura do usuário (ADR 0012).
 *
 * Cada fala é um processo novo e isolado:
 * - `-p` com a transcrição pela entrada padrão (padrão documentado `cat … | claude -p "consulta"`);
 * - nenhuma ferramenta (`--tools ""`, `--disallowedTools "*"`), nenhum MCP (`--strict-mcp-config`),
 *   sem configurações do usuário (`--setting-sources local` num diretório vazio);
 * - prompt de sistema substituído por inteiro (`--system-prompt-file`);
 * - sem sessão gravada (`--no-session-persistence`); a transcrição canônica é a do PodcastIA;
 * - ambiente filtrado: nenhuma variável de chave de API chega ao processo.
 */

export const CLAUDE_QUERY = "Leia a transcrição recebida pela entrada padrão e responda agora, no formato obrigatório.";

export interface ClaudeCodeMindOptions {
  /** Executável resolvido (claude.exe, claude.cmd ou caminho informado). */
  readonly resolveExecutable: () => string | null;
  /** Argumentos antes dos do PodcastIA (usado só em testes, com um executável falso). */
  readonly prefixArgs?: readonly string[];
  readonly model: string;
  /** Nível de `--effort` (null = padrão do Claude Code para o modelo). */
  readonly effort?: string | null;
  /** Pasta onde cada fala ganha um diretório temporário próprio. */
  readonly workRoot: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly log: Logger;
  /** Tempo máximo sem nenhuma saída do processo. */
  readonly idleTimeoutMs?: number;
}

export function claudeArgs(model: string, systemPromptFile: string, effort: string | null = null): string[] {
  const args = [
    "-p",
    CLAUDE_QUERY,
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools",
    "",
    "--disallowedTools",
    "*",
    "--strict-mcp-config",
    "--setting-sources",
    "local",
    "--system-prompt-file",
    systemPromptFile,
    "--no-session-persistence",
    "--max-turns",
    "1",
    "--model",
    model,
  ];
  // Flag documentada; a variável CLAUDE_CODE_EFFORT_LEVEL (que teria precedência) nunca chega ao processo.
  if (effort) args.push("--effort", effort);
  return args;
}

/** Classifica mensagens de erro do Claude Code (limites, autenticação, indisponibilidade). */
export function classifyClaudeFailure(text: string): ParticipantError {
  const t = text.toLowerCase();
  if (/(session|weekly|opus|sonnet|usage) limit|hit your .*limit|resets|credits_required|rate.?limit/.test(t)) {
    return new ParticipantError("quota", `Limite de uso da assinatura Claude atingido. ${redact(text).slice(0, 200)}`);
  }
  if (/log ?in|logged out|auth|oauth|unauthori[sz]ed|401|credential|not allowed/.test(t)) {
    return new ParticipantError("auth", `O Claude Code não está autenticado com a assinatura. ${redact(text).slice(0, 200)}`);
  }
  return new ParticipantError("unavailable", `O Claude Code falhou. ${redact(text).slice(0, 200)}`);
}

/**
 * Salvaguarda de créditos do lado do Claude. Não existe controle oficial para impedir créditos
 * só para um app (o interruptor de "Usage credits" vale para a conta inteira), então o PodcastIA
 * encerra a fala ao primeiro sinal documentado de que a assinatura acabou ou de que o uso pode
 * passar para os créditos (`rate_limit_event`, SDKRateLimitEvent / RateLimitInfo):
 * - `status: "rejected"` ou `errorCode: "credits_required"`: limite da assinatura atingido;
 * - `isUsingOverage: true` ou `rateLimitType`/`rate_limit_type` = `"overage"`: uso em créditos;
 * - `overageStatus`/`overage_status` diferente de `"rejected"`: créditos disponíveis na conta
 *   (política do responsável: nenhum risco de cobrança, então o PodcastIA não fala com eles ligados);
 * - `status: "allowed_warning"` com `overageEnabled: true`: perto do limite COM créditos ligados.
 * Limitação: a documentação não diz se o evento chega antes ou depois da cobrança da requisição.
 */
export function creditRisk(info: Record<string, unknown>): string | null {
  const status = info.status;
  const type = info.rateLimitType ?? info.rate_limit_type;
  const overage = info.overageStatus ?? info.overage_status;
  if (status === "rejected" || info.errorCode === "credits_required") return "Limite de uso da assinatura Claude atingido.";
  if (info.isUsingOverage === true || type === "overage") {
    return "O Claude indicou uso de créditos adicionais (overage). Episódio pausado: o PodcastIA só usa a cota da assinatura.";
  }
  // Formato real observado (2026-12-07, CLI 2.1.339): com créditos desligados vem
  // overageStatus "rejected" e overageDisabledReason. Qualquer outro valor = créditos disponíveis.
  if (typeof overage === "string" && overage !== "rejected") {
    return "A conta Claude está com créditos adicionais disponíveis. Episódio pausado: desligue os créditos (Settings › Usage) para usar o PodcastIA.";
  }
  if (status === "allowed_warning" && info.overageEnabled === true) {
    return "Assinatura Claude perto do limite e créditos adicionais ligados na conta. Episódio pausado para não consumir créditos.";
  }
  return null;
}

type Item = { kind: "delta"; text: string } | { kind: "model"; id: string } | { kind: "fulltext"; text: string };

function toEpochMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value < 1e12 ? value * 1000 : value;
}

export function createClaudeCodeMind(options: ClaudeCodeMindOptions): Mind {
  const idleTimeoutMs = options.idleTimeoutMs ?? 120_000;

  return {
    async *generate(request: MindRequest): AsyncGenerator<MindEvent> {
      const executable = options.resolveExecutable();
      if (!executable) throw new ParticipantError("config", "Claude Code não encontrado. Instale-o e conecte sua conta.");

      // Uma interrupção pode chegar antes de o processo existir: ela é conferida antes de cada
      // etapa, para nunca iniciar uma requisição (e gastar cota) de uma fala já cancelada.
      if (request.signal.aborted) throw new AbortedError();
      await mkdir(options.workRoot, { recursive: true });
      const turnDir = await mkdtemp(join(options.workRoot, "turn-"));
      let child: ReturnType<typeof spawnExecutable> | null = null;
      let idle: ReturnType<typeof setTimeout> | null = null;
      const queue = new AsyncQueue<Item>();
      const stop = (error: unknown) => {
        queue.fail(error);
        if (child) killTree(child);
      };
      const onAbort = () => stop(new AbortedError());
      request.signal.addEventListener("abort", onAbort, { once: true });

      try {
        const cwd = join(turnDir, "cwd");
        await mkdir(cwd);
        const promptFile = join(turnDir, "system-prompt.txt");
        await writeFile(promptFile, buildSystemPrompt(request), "utf8");
        if (request.signal.aborted) throw new AbortedError();

        const proc = spawnExecutable(executable, [...(options.prefixArgs ?? []), ...claudeArgs(options.model, promptFile, options.effort ?? null)], {
          cwd,
          env: childEnv(options.env),
        });
        child = proc;
        let stderr = "";
        let sawResult = false;
        const touch = () => {
          if (idle) clearTimeout(idle);
          idle = setTimeout(() => stop(new ParticipantError("unavailable", "O Claude Code parou de responder.")), idleTimeoutMs);
        };
        touch();

        proc.stderr.setEncoding("utf8").on("data", (d: string) => {
          stderr = (stderr + d).slice(-4000);
        });
        proc.on("error", (error) => stop(new ParticipantError("config", `Não foi possível iniciar o Claude Code: ${error.message}`)));
        proc.on("close", (code) => {
          if (idle) clearTimeout(idle);
          if (!sawResult) {
            queue.fail(
              code === 0
                ? new ParticipantError("protocol", "O Claude Code terminou sem resultado.")
                : classifyClaudeFailure(stderr || `código de saída ${code}`),
            );
          } else queue.close();
        });

        const lines = createInterface({ input: proc.stdout });
        let gotDeltas = false;
        lines.on("line", (line) => {
          touch();
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(line) as Record<string, unknown>;
          } catch {
            return;
          }
          switch (msg.type) {
            case "stream_event": {
              const ev = msg.event as Record<string, unknown> | undefined;
              const message = ev?.message as Record<string, unknown> | undefined;
              if (ev?.type === "message_start" && typeof message?.model === "string") queue.push({ kind: "model", id: message.model });
              const delta = ev?.delta as Record<string, unknown> | undefined;
              if (ev?.type === "content_block_delta" && delta?.type === "text_delta" && typeof delta.text === "string") {
                gotDeltas = true;
                queue.push({ kind: "delta", text: delta.text });
              }
              break;
            }
            case "assistant": {
              const message = msg.message as Record<string, unknown> | undefined;
              if (typeof message?.model === "string") queue.push({ kind: "model", id: message.model });
              if (!gotDeltas && Array.isArray(message?.content)) {
                const text = (message.content as Array<Record<string, unknown>>)
                  .filter((c) => c.type === "text" && typeof c.text === "string")
                  .map((c) => c.text as string)
                  .join("");
                if (text) queue.push({ kind: "fulltext", text });
              }
              break;
            }
            case "rate_limit_event": {
              const info = (msg.rate_limit_info as Record<string, unknown> | undefined) ?? {};
              // Registro do formato real (sem segredos): valida a salvaguarda e mede a cota.
              options.log(`Claude rate_limit_event: ${redact(JSON.stringify(info)).slice(0, 400)}`);
              const risk = creditRisk(info);
              if (risk) {
                // Nunca compra créditos nem espera: pausa o episódio (ADR 0012).
                options.log(`Claude: ${risk} (${redact(JSON.stringify(info)).slice(0, 300)})`);
                stop(new ParticipantError("quota", risk, toEpochMs(info.resetsAt ?? info.resets_at)));
              } else if (info.status === "allowed_warning") {
                options.log(`Claude: uso da assinatura perto do limite (${String(info.utilization ?? "?")}); créditos desligados na conta.`);
              }
              break;
            }
            case "system": {
              if (msg.subtype === "api_retry") {
                const kind = String(msg.error ?? "");
                if (kind === "rate_limit" || kind === "billing_error") stop(classifyClaudeFailure(`${kind} limit`));
                else if (/auth/.test(kind)) stop(classifyClaudeFailure("authentication failed"));
              }
              break;
            }
            case "result": {
              sawResult = true;
              if (msg.is_error === true) {
                const errors = Array.isArray(msg.errors) ? (msg.errors as unknown[]).join(" ") : "";
                stop(classifyClaudeFailure(`${String(msg.result ?? "")} ${errors} ${String(msg.subtype ?? "")}`));
              } else {
                const usage = msg.modelUsage as Record<string, unknown> | undefined;
                const first = usage ? Object.keys(usage)[0] : undefined;
                if (first) queue.push({ kind: "model", id: first });
                queue.close();
              }
              break;
            }
          }
        });

        proc.stdin.on("error", () => {});
        proc.stdin.end(buildTranscriptMessage(request), "utf8");

        const assembler = new SpeechAssembler(request.roster, request.self.id);
        let model: string | null = null;
        let addresseeSent = false;
        function* emit(segments: readonly string[]): Generator<MindEvent> {
          if (!addresseeSent && (segments.length > 0 || assembler.addressee !== null)) {
            addresseeSent = true;
            if (assembler.addressee) yield { type: "addressee", addressee: assembler.addressee };
          }
          for (const text of segments) yield { type: "segment", text };
        }

        for await (const item of queue) {
          if (item.kind === "model") {
            if (item.id !== model) {
              model = item.id;
              yield { type: "meta", effectiveModelId: model };
            }
          } else {
            yield* emit(assembler.push(item.text));
            if (assembler.overflow) {
              killTree(proc);
              break;
            }
          }
        }
        yield* emit(assembler.finish());
      } finally {
        request.signal.removeEventListener("abort", onAbort);
        if (idle) clearTimeout(idle);
        const proc = child as ReturnType<typeof spawnExecutable> | null;
        if (proc && proc.exitCode === null && proc.signalCode === null) {
          // No Windows, a pasta só pode ser apagada depois que o processo solta o diretório de trabalho.
          const exited = new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 3000);
            proc.once("close", () => {
              clearTimeout(timer);
              resolve();
            });
          });
          killTree(proc);
          await exited;
        }
        await rm(turnDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
      }
    },
  };
}
