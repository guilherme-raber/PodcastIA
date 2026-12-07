/**
 * Log do servidor. Toda mensagem passa por `redact`, que mascara qualquer coisa
 * com cara de credencial (ADR 0011: nenhum token em logs).
 */

const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, "[jwt]"],
  [/\bBearer\s+[^\s"',;]+/gi, "Bearer [redigido]"],
  [/\b(access_token|refresh_token|id_token|code_verifier|code|token)=([^&\s"']+)/gi, "$1=[redigido]"],
  [/"(access_token|refresh_token|id_token|code_verifier)"\s*:\s*"[^"]*"/gi, '"$1":"[redigido]"'],
  [/\b(sk|rt|sess)-[A-Za-z0-9_-]{12,}/g, "[chave]"],
];

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

export type Logger = (message: string) => void;

export function createLogger(sink: (line: string) => void = console.log): Logger {
  return (message) => {
    const time = new Date().toLocaleTimeString("pt-BR", { hour12: false });
    sink(`[${time}] ${redact(message)}`);
  };
}

export const silentLogger: Logger = () => {};
