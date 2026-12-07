import type { StudioConfig } from "./config.ts";

/**
 * Estado do estúdio enviado SOMENTE à tela /control.
 * Nunca contém tokens, chaves ou credenciais: apenas estados e rótulos.
 */

export type ChatGptConnection = "disconnected" | "connecting" | "connected" | "error";

export interface ChatGptAccountState {
  readonly connection: ChatGptConnection;
  /** E-mail da conta conectada (ID token validado), para exibição local. */
  readonly email: string | null;
  /** Permissão "usar o plano ChatGPT" concedida no consentimento. */
  readonly planUsageEnabled: boolean;
  readonly message: string | null;
}

export interface ClaudeAccountState {
  /** O executável oficial foi encontrado. */
  readonly installed: boolean;
  readonly version: string | null;
  readonly loggedIn: boolean;
  /** Valor de `authMethod` de `claude auth status`. Só "claude.ai" é assinatura. */
  readonly authMethod: string | null;
  readonly email: string | null;
  readonly usingSubscription: boolean;
  /** Um login está em andamento (`claude auth login`). */
  readonly loginInProgress: boolean;
  readonly message: string | null;
}

export interface ModelOption {
  readonly value: string;
  readonly label: string;
  /**
   * Níveis de esforço de raciocínio que o catálogo do fornecedor informa para este modelo.
   * Ausente = o catálogo não informa (só o padrão do fornecedor pode ser usado).
   */
  readonly efforts?: readonly string[];
  /** Nível padrão informado pelo catálogo, se houver. */
  readonly defaultEffort?: string | null;
  /** Descrição de cada nível, exatamente como o catálogo informa (exibida no /control). */
  readonly effortDescriptions?: Readonly<Record<string, string>>;
}

export interface StudioState {
  readonly config: StudioConfig;
  readonly accounts: {
    readonly chatgpt: ChatGptAccountState;
    readonly claude: ClaudeAccountState;
  };
  readonly models: {
    readonly "chatgpt-plan": readonly ModelOption[] | null;
    readonly "claude-code": readonly ModelOption[];
  };
  /** Problemas que impedem iniciar um episódio com participantes reais. */
  readonly blockers: readonly string[];
  /** Variáveis de ambiente proibidas encontradas no servidor (chaves de API). */
  readonly forbiddenEnv: readonly string[];
  readonly usageLinks: { readonly chatgpt: string; readonly claude: string };
}

/** Comandos do /control que mexem em configuração e contas. */
export type StudioCommand =
  | { readonly type: "config.update"; readonly config: unknown }
  | { readonly type: "auth.chatgpt.begin" }
  | { readonly type: "auth.chatgpt.disconnect" }
  | { readonly type: "auth.claude.login" }
  | { readonly type: "auth.claude.logout" }
  | { readonly type: "auth.refresh" }
  | { readonly type: "models.refresh" }
  | { readonly type: "safety.confirmCredits" }
  | { readonly type: "safety.clearCredits" };

export const STUDIO_COMMAND_TYPES = [
  "config.update",
  "auth.chatgpt.begin",
  "auth.chatgpt.disconnect",
  "auth.claude.login",
  "auth.claude.logout",
  "auth.refresh",
  "models.refresh",
  "safety.confirmCredits",
  "safety.clearCredits",
] as const satisfies readonly StudioCommand["type"][];

export const USAGE_LINKS = {
  chatgpt: "https://chatgpt.com/settings/usage",
  claude: "https://claude.ai/settings/usage",
} as const;
