export type ParticipantRole = "host" | "ai";

/** Identidade de um participante, exibida nas telas. */
export interface ParticipantProfile {
  readonly id: string;
  readonly role: ParticipantRole;
  /** Nome exibido (ex.: "Claude"). */
  readonly name: string;
  /** Organização ou origem (ex.: "Anthropic"). */
  readonly provider: string;
  /**
   * Modelo efetivamente em uso. Deve vir da configuração/integração real,
   * nunca fixado na interface. Na PoC-0 todos são simulados.
   */
  readonly model: string;
  /** Cor de destaque (CSS). */
  readonly accent: string;
}

/** Ordem do array = ordem de exibição da esquerda para a direita. */
export const DEFAULT_ROSTER: readonly ParticipantProfile[] = [
  {
    id: "claude",
    role: "ai",
    name: "Claude",
    provider: "Anthropic",
    model: "Simulação local",
    accent: "#E3A27A",
  },
  {
    id: "host",
    role: "host",
    name: "Apresentador",
    provider: "Estúdio",
    model: "Microfone · simulado",
    accent: "#EDE6DA",
  },
  {
    id: "gpt",
    role: "ai",
    name: "GPT",
    provider: "OpenAI",
    model: "Simulação local",
    accent: "#7CCBB5",
  },
];

export function validateRoster(roster: readonly ParticipantProfile[]): void {
  const ids = new Set(roster.map((p) => p.id));
  if (ids.size !== roster.length) throw new Error("Roster com ids duplicados");
  if (roster.filter((p) => p.role === "host").length !== 1) {
    throw new Error("Roster deve ter exatamente um apresentador");
  }
  if (!roster.some((p) => p.role === "ai")) throw new Error("Roster deve ter ao menos uma IA");
}

export function hostOf(roster: readonly ParticipantProfile[]): ParticipantProfile {
  const host = roster.find((p) => p.role === "host");
  if (!host) throw new Error("Roster sem apresentador");
  return host;
}

export function aisOf(roster: readonly ParticipantProfile[]): ParticipantProfile[] {
  return roster.filter((p) => p.role === "ai");
}
