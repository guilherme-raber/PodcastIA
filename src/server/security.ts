/**
 * Proteções para um servidor que só deve ser usado pela própria máquina:
 *
 * - Host: rejeita requisições cujo cabeçalho Host não seja um nome local na porta
 *   correta (defesa contra DNS rebinding).
 * - Origin: o WebSocket só aceita páginas servidas por este próprio servidor
 *   (impede que um site qualquer aberto no navegador controle o episódio).
 */

const LOCAL_NAMES = ["127.0.0.1", "localhost", "[::1]"] as const;

export function isAllowedHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  const value = hostHeader.trim().toLowerCase();
  return LOCAL_NAMES.some((name) => value === `${name}:${port}`);
}

/**
 * Origin ausente = cliente que não é navegador (scripts, testes). Navegadores sempre
 * enviam Origin em WebSockets, então uma página maliciosa não consegue omiti-lo.
 */
export function isAllowedOrigin(origin: string | undefined, port: number): boolean {
  if (origin === undefined) return true;
  const value = origin.trim().toLowerCase();
  return LOCAL_NAMES.some((name) => value === `http://${name}:${port}`);
}

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export function contentSecurityPolicy(hostHeader: string): string {
  return [
    "default-src 'self'",
    `connect-src 'self' ws://${hostHeader}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
