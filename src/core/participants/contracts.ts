import type { ConversationTurn } from "../session/conversation.ts";
import type { Addressee } from "../session/types.ts";
import type { ParticipantProfile } from "./roster.ts";

/**
 * Contratos que separam um participante de IA em duas partes substituíveis:
 *
 * - Mind: decide O QUE dizer (no futuro: API da Anthropic / OpenAI).
 * - Voice: APRESENTA o texto e informa o progresso real (no futuro: TTS + reprodução).
 *
 * O terceiro contrato, LevelSource (nível de áudio para as ondas), vive na
 * camada web porque depende de onde o áudio é reproduzido (src/web/shared/levels.ts).
 */

export type MindEvent =
  /** Para quem a fala se dirige. Pode chegar a qualquer momento da geração. */
  | { readonly type: "addressee"; readonly addressee: Addressee }
  /** Um trecho de fala (ex.: uma frase) pronto para ser apresentado. */
  | { readonly type: "segment"; readonly text: string }
  /**
   * Metadados do modelo. `effectiveModelId` só é preenchido com o que o fornecedor INFORMOU;
   * se não informar, fica null — nunca uma cópia do ID solicitado (ADR 0004, emenda).
   */
  | {
      readonly type: "meta";
      readonly effectiveModelId: string | null;
      /** Esforço de raciocínio que o fornecedor INFORMOU ter usado (ausente/null se não informou). */
      readonly effectiveEffort?: string | null;
    };

/** Categoria de falha de um participante real. Toda falha pausa o episódio (ADR 0012). */
export type ParticipantErrorKind = "quota" | "auth" | "unavailable" | "protocol" | "config";

/** Erro tipado lançado por uma Mind. Nunca leva a troca de modelo ou de fornecedor. */
export class ParticipantError extends Error {
  readonly kind: ParticipantErrorKind;
  /** Instante (epoch ms) em que a cota volta, se o fornecedor informou. */
  readonly resetsAt: number | null;

  constructor(kind: ParticipantErrorKind, message: string, resetsAt: number | null = null) {
    super(message);
    this.name = "ParticipantError";
    this.kind = kind;
    this.resetsAt = resetsAt;
  }
}

export interface MindRequest {
  readonly self: ParticipantProfile;
  readonly roster: readonly ParticipantProfile[];
  readonly topic: string;
  /** Nome do programa (configurável). */
  readonly showName: string;
  /** Contexto compartilhado: somente o que foi efetivamente apresentado. */
  readonly conversation: readonly ConversationTurn[];
  /** Preferências do apresentador para esta fala (ex.: dirigir uma pergunta a ele). */
  readonly hints: { readonly preferAddressee?: Addressee };
  /** Abortado quando a fala é interrompida/cancelada. A Mind deve parar de gerar. */
  readonly signal: AbortSignal;
}

export interface Mind {
  /** Gera a fala em streaming. Deve encerrar (ou lançar) assim que `signal` for abortado. */
  generate(request: MindRequest): AsyncIterable<MindEvent>;
}

export interface SpeechCallbacks {
  /** Texto deste trecho efetivamente apresentado até agora (cresce de forma monotônica). */
  onProgress(presentedText: string): void;
  /** O trecho foi apresentado por inteiro. Não é chamado após cancel(). */
  onEnd(): void;
}

export interface SpeechHandle {
  /** Congela a apresentação preservando a posição. */
  pause(): void;
  /** Continua do ponto em que pausou. */
  resume(): void;
  /** Interrompe definitivamente; nenhum callback é chamado depois. */
  cancel(): void;
}

export interface Voice {
  speak(text: string, callbacks: SpeechCallbacks): SpeechHandle;
}

/** Um participante de IA = uma Mind + uma Voice. */
export interface AiAgent {
  readonly mind: Mind;
  readonly voice: Voice;
}
