export type ParticipantRole = "host" | "ai";

/** Como uma IA é executada. O apresentador usa "host". */
export type ProviderKind = "host" | "simulated" | "claude-code" | "chatgpt-plan";

/**
 * Identidade de um participante, exibida nas telas (ADR 0009).
 * Nenhum nome de modelo é fixado no código: tudo vem da configuração do estúdio.
 */
export interface ParticipantProfile {
  /** Lugar neutro e estável: "host", "ai-1", "ai-2". */
  readonly id: string;
  readonly role: ParticipantRole;
  /** Nome de exibição (elemento principal no palco). */
  readonly name: string;
  /** Fornecedor ou subtítulo (elemento secundário no palco). */
  readonly provider: string;
  readonly providerKind: ProviderKind;
  /** ID técnico solicitado. Exibido só no /control e nos metadados, nunca no palco. */
  readonly modelId: string | null;
  /** Esforço de raciocínio solicitado (null = padrão do fornecedor ou não se aplica). */
  readonly effort: string | null;
  /** Voz local configurada ("motor:voz@velocidade"); usada só quando a apresentação é por voz. */
  readonly voiceId: string | null;
  /** Participantes simulados exibem um marcador obrigatório (imposto pelo código). */
  readonly simulated: boolean;
  /** Cor de destaque (CSS). */
  readonly accent: string;
}

export function validateRoster(roster: readonly ParticipantProfile[]): void {
  const ids = new Set(roster.map((p) => p.id));
  if (ids.size !== roster.length) throw new Error("Roster com ids duplicados");
  if (roster.filter((p) => p.role === "host").length !== 1) {
    throw new Error("Roster deve ter exatamente um apresentador");
  }
  if (!roster.some((p) => p.role === "ai")) throw new Error("Roster deve ter ao menos uma IA");
  for (const p of roster) {
    if (p.role === "ai" && p.providerKind === "host") throw new Error(`IA ${p.id} com providerKind inválido`);
    if (p.providerKind === "simulated" && !p.simulated) throw new Error(`IA simulada ${p.id} sem marcador`);
  }
}

export function hostOf(roster: readonly ParticipantProfile[]): ParticipantProfile {
  const host = roster.find((p) => p.role === "host");
  if (!host) throw new Error("Roster sem apresentador");
  return host;
}

export function aisOf(roster: readonly ParticipantProfile[]): ParticipantProfile[] {
  return roster.filter((p) => p.role === "ai");
}
