import { ParticipantError, type Mind, type MindEvent, type MindRequest, type ParticipantErrorKind } from "../../core/participants/contracts.ts";
import { buildSystemPrompt, buildTranscriptMessage, SpeechAssembler } from "../../core/participants/conversationPrompt.ts";
import { redact, type Logger } from "../log.ts";
import { readSse } from "./streams.ts";

/**
 * Mind pelo "Sign in with ChatGPT — ChatGPT plan usage": POST /v1/responses com o token OAuth
 * do usuário, em streaming, com `store: false`. Nenhuma ferramenta é declarada.
 * Qualquer falha vira ParticipantError e pausa o episódio; não há outro caminho de cobrança.
 */

export interface ChatGptTokenSource {
  getAccessToken(): Promise<string>;
}

export interface ChatGptPlanMindOptions {
  readonly auth: ChatGptTokenSource;
  readonly apiBase: string;
  readonly model: string;
  /** `reasoning.effort` (null = padrão do modelo). Validado contra o catálogo antes de iniciar. */
  readonly effort?: string | null;
  readonly log: Logger;
  readonly fetch?: typeof fetch;
}

/** Tradução dos erros documentados (errors-and-recovery) para o estado do episódio. */
export function classifyChatGptError(status: number, code: string | null): { kind: ParticipantErrorKind; message: string } {
  switch (code) {
    case "subscription_sharing_usage_limit_exceeded":
      return { kind: "quota", message: "Limite de uso do plano ChatGPT atingido (cota do plano ou do app)." };
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable":
      return { kind: "unavailable", message: "O ChatGPT não conseguiu verificar o uso do plano agora. Tente retomar depois." };
    case "subscription_sharing_user_not_eligible":
      return { kind: "config", message: "Esta conta não é elegível ao uso do plano ChatGPT em apps locais." };
    case "subscription_sharing_invalid_user":
      return { kind: "auth", message: "A conta ChatGPT não pôde ser validada. Conecte a conta novamente." };
    case "subscription_sharing_unsupported_capability":
    case "subscription_sharing_route_not_supported":
    case "chatpass_v2_scope_not_authorized":
    case "chatpass_v2_invalid_authorization_context":
      return { kind: "config", message: `O ChatGPT recusou a requisição (${code}).` };
  }
  if (status === 401) return { kind: "auth", message: "Sessão do ChatGPT recusada. Conecte a conta novamente." };
  if (status === 429) return { kind: "quota", message: "Limite de uso do ChatGPT atingido." };
  if (status === 403) return { kind: "config", message: "O ChatGPT recusou a requisição por política ou permissão." };
  if (status >= 500) return { kind: "unavailable", message: `O ChatGPT está indisponível (HTTP ${status}).` };
  return { kind: "protocol", message: `Resposta inesperada do ChatGPT (HTTP ${status}${code ? `, ${code}` : ""}).` };
}

function errorCodeOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const err = b.error as Record<string, unknown> | undefined;
  if (err && typeof err.code === "string") return err.code;
  if (typeof b.code === "string") return b.code;
  return null;
}

export function createChatGptPlanMind(options: ChatGptPlanMindOptions): Mind {
  const doFetch = options.fetch ?? fetch;
  return {
    async *generate(request: MindRequest): AsyncGenerator<MindEvent> {
      const token = await options.auth.getAccessToken();
      const response = await doFetch(`${options.apiBase}/responses`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: options.model,
          instructions: buildSystemPrompt(request),
          input: [{ role: "user", content: buildTranscriptMessage(request) }],
          store: false,
          stream: true,
          ...(options.effort ? { reasoning: { effort: options.effort } } : {}),
        }),
        signal: request.signal,
      });

      if (!response.ok || !response.body) {
        const text = (await response.text().catch(() => "")).slice(0, 4000);
        let body: unknown = null;
        try {
          body = JSON.parse(text);
        } catch {
          // corpo não-JSON (ex.: {"detail": ...} malformado)
        }
        const { kind, message } = classifyChatGptError(response.status, errorCodeOf(body));
        options.log(`ChatGPT HTTP ${response.status}: ${redact(text.slice(0, 300))}`);
        throw new ParticipantError(kind, message);
      }

      // Cabeçalhos de limite/uso, se o servidor enviar (sem segredos): medição de cota.
      const usageHeaders = [...response.headers].filter(
        ([k]) => /^x-(codex|ratelimit|openai-usage)/i.test(k) && !/turn-state/i.test(k), // turn-state é um estado opaco
      );
      if (usageHeaders.length > 0) options.log(`ChatGPT cabeçalhos de uso: ${redact(usageHeaders.map(([k, v]) => `${k}=${v}`).join("; ")).slice(0, 600)}`);

      const assembler = new SpeechAssembler(request.roster, request.self.id);
      let model: string | null = null;
      let effort: string | null = null;
      let addresseeSent = false;
      let completed = false;

      const emit = function* (segments: readonly string[]): Generator<MindEvent> {
        if (!addresseeSent && (segments.length > 0 || assembler.addressee !== null)) {
          addresseeSent = true;
          if (assembler.addressee) yield { type: "addressee", addressee: assembler.addressee };
        }
        for (const text of segments) yield { type: "segment", text };
      };

      try {
        for await (const message of readSse(response.body)) {
          if (message.data === "[DONE]") break;
          let event: Record<string, unknown>;
          try {
            event = JSON.parse(message.data) as Record<string, unknown>;
          } catch {
            continue;
          }
          const type = (event.type as string | undefined) ?? message.event ?? "";
          const resp = event.response as Record<string, unknown> | undefined;
          if (resp && typeof resp.model === "string" && resp.model !== model) {
            model = resp.model;
            yield { type: "meta", effectiveModelId: model };
          }
          const reasoning = resp?.reasoning as Record<string, unknown> | undefined;
          if (typeof reasoning?.effort === "string" && reasoning.effort !== effort) {
            effort = reasoning.effort;
            yield { type: "meta", effectiveModelId: null, effectiveEffort: effort };
          }
          if (type === "response.output_text.delta" && typeof event.delta === "string") {
            yield* emit(assembler.push(event.delta));
            if (assembler.overflow) break;
          } else if (type === "response.completed") {
            completed = true;
            break;
          } else if (type === "response.failed") {
            const code = errorCodeOf(resp ?? null);
            const { kind, message: text } = classifyChatGptError(code ? 0 : 500, code);
            throw new ParticipantError(kind, text);
          } else if (type === "response.incomplete") {
            throw new ParticipantError("protocol", "O ChatGPT devolveu uma resposta incompleta.");
          } else if (type === "error") {
            const { kind, message: text } = classifyChatGptError(0, errorCodeOf(event));
            throw new ParticipantError(kind, text);
          }
        }
        if (!completed && !assembler.overflow) {
          throw new ParticipantError("unavailable", "A resposta do ChatGPT terminou antes de ser concluída.");
        }
        yield* emit(assembler.finish());
      } finally {
        // Qualquer saída antes do fim (fala longa demais, erro, interrupção) cancela o stream,
        // para não consumir cota com o que não será apresentado.
        if (!completed) await response.body.cancel().catch(() => {});
      }
    },
  };
}
