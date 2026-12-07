import type { ParticipantProfile, ProviderKind } from "../participants/roster.ts";

/**
 * Configuração do estúdio (ADR 0009, emenda de 2026-12-07).
 * Editada pela tela /control e salva na pasta de dados do usuário, fora do repositório.
 * Não contém segredos.
 */

export const AI_SLOT_IDS = ["ai-1", "ai-2"] as const;
export type AiSlotId = (typeof AI_SLOT_IDS)[number];
export const HOST_ID = "host";

export type AiProviderKind = Exclude<ProviderKind, "host">;
export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = ["simulated", "claude-code", "chatgpt-plan"];

/** Motores de voz locais (PoC-2). Rodam como processo separado, sem rede. */
export type TtsEngine = "piper" | "kokoro";
export const TTS_VOICES: Readonly<Record<TtsEngine, readonly string[]>> = {
  piper: ["cadu", "jeff", "faber"],
  kokoro: ["pf_dora", "pm_alex", "pm_santa"],
};
export const SPEECH_SPEED = [0.8, 1.3] as const;

export interface VoiceConfig {
  readonly engine: TtsEngine;
  readonly voice: string;
  /** 1 = velocidade natural do modelo. */
  readonly speed: number;
}

/** Vozes escolhidas na avaliação da PoC-2 (docs/estudos/poc-2-vozes.md). */
export const DEFAULT_VOICES: Readonly<Record<"host" | "ai-1" | "ai-2", VoiceConfig>> = {
  host: { engine: "piper", voice: "faber", speed: 1 },
  "ai-1": { engine: "kokoro", voice: "pf_dora", speed: 1 },
  "ai-2": { engine: "piper", voice: "jeff", speed: 1 },
};

export function voiceId(v: VoiceConfig): string {
  return `${v.engine}:${v.voice}@${v.speed}`;
}

export interface AiParticipantConfig {
  readonly id: AiSlotId;
  readonly displayName: string;
  readonly providerLabel: string;
  readonly accent: string;
  readonly provider: AiProviderKind;
  /** ID técnico solicitado (vazio para simulação). */
  readonly model: string;
  /**
   * Esforço de raciocínio solicitado ("" = padrão do fornecedor). Só valores documentados;
   * um valor não suportado pelo modelo bloqueia o início, nunca é trocado em silêncio.
   */
  readonly effort: string;
  readonly voice: VoiceConfig;
}

export interface HostConfig {
  readonly displayName: string;
  readonly subtitle: string;
  readonly accent: string;
  readonly voice: VoiceConfig;
}

export interface StudioConfig {
  readonly version: 1;
  readonly showName: string;
  readonly host: HostConfig;
  readonly participants: readonly [AiParticipantConfig, AiParticipantConfig];
  /**
   * `speech`: "text" apresenta o texto no ritmo de palavras por minuto (sem áudio);
   * "tts" usa a voz local de cada participante, e o tempo da fala vem do áudio.
   */
  readonly presentation: { readonly wordsPerMinute: number; readonly speech: "text" | "tts" };
  /** Comando do Claude Code oficial (nome no PATH ou caminho completo). */
  readonly claudeCode: { readonly command: string };
  /** Confirmação do responsável de que os créditos adicionais estão desativados. Só o servidor altera. */
  readonly safety: { readonly creditsConfirmedAt: string | null };
}

/** Parte que a tela /control pode alterar com `config.update`. */
export type EditableStudioConfig = Omit<StudioConfig, "version" | "safety">;

export const DEFAULT_STUDIO_CONFIG: StudioConfig = {
  version: 1,
  showName: "PodcastIA",
  host: { displayName: "Apresentador", subtitle: "Apresentador", accent: "#EDE6DA", voice: DEFAULT_VOICES.host },
  participants: [
    { id: "ai-1", displayName: "Participante A", providerLabel: "Simulação", accent: "#E3A27A", provider: "simulated", model: "", effort: "", voice: DEFAULT_VOICES["ai-1"] },
    { id: "ai-2", displayName: "Participante B", providerLabel: "Simulação", accent: "#7CCBB5", provider: "simulated", model: "", effort: "", voice: DEFAULT_VOICES["ai-2"] },
  ],
  presentation: { wordsPerMinute: 165, speech: "text" },
  claudeCode: { command: "claude" },
  safety: { creditsConfirmedAt: null },
};

/**
 * Apelidos ou variantes que, segundo a documentação oficial do Claude Code, podem consumir
 * créditos de uso em vez dos limites da assinatura. Bloqueados para garantir custo adicional zero.
 */
export const CLAUDE_MODEL_BLOCKLIST: readonly RegExp[] = [/fable/i, /\[1m\]/i];

/** Níveis de `--effort` documentados para o Claude Code (o suporte varia por modelo). */
export const CLAUDE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
/**
 * Formato de um nível de `reasoning.effort` do ChatGPT. Não há lista fixa: cada modelo só aceita
 * os níveis que o catálogo da própria conta informar para ele (conferido antes de iniciar).
 */
export const CHATGPT_EFFORT_FORMAT = /^[a-z]{1,16}$/;
/**
 * Níveis recusados mesmo se o catálogo oferecer: "ultra" é descrito pelo catálogo como raciocínio
 * "with automatic task delegation", o que foge do participante sem ferramentas e de uso previsível.
 */
export const CHATGPT_EFFORT_BLOCKLIST: readonly string[] = ["ultra"];

export const EFFORT_LABELS: Readonly<Record<string, string>> = {
  "": "Padrão do fornecedor",
  none: "Nenhum (none)",
  minimal: "Mínimo (minimal)",
  low: "Baixo (low)",
  medium: "Médio (medium)",
  high: "Alto (high)",
  xhigh: "Extra alto (xhigh)",
  max: "Máximo (max)",
  ultra: "Ultra (ultra)",
};

export const LIMITS = {
  name: 40,
  providerLabel: 30,
  showName: 40,
  model: 80,
  command: 260,
  wpm: [100, 260] as const,
  minContrast: 4.5,
};

export const STAGE_BACKGROUND = "#060709";

export interface ConfigIssue {
  readonly field: string;
  readonly message: string;
}

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const HEX = /^#[0-9a-fA-F]{6}$/;
/** Não pode começar com "-": o ID vai como argumento do CLI e seria lido como opção. */
const MODEL_ID = /^[A-Za-z0-9._:[\]][A-Za-z0-9._:\-[\]]*$/;

/** Nomes aceitos para o executável do Claude Code (comparação sem diferenciar maiúsculas). */
const CLAUDE_COMMAND_NAMES = ["claude", "claude.exe", "claude.cmd"];

/**
 * Aceita só o nome do CLI (procurado no PATH) ou um caminho absoluto LOCAL até ele:
 * letra de unidade no Windows (`C:\…` ou `C:/…`) ou "/" no POSIX. Caminhos de rede (UNC),
 * relativos e qualquer outro executável são recusados.
 */
export function isAllowedClaudeCommand(command: string): boolean {
  if (/[\r\n"]/.test(command) || command.length > LIMITS.command) return false;
  if (CLAUDE_COMMAND_NAMES.includes(command.toLowerCase())) return true;
  if (/^[\\/]{2}/.test(command)) return false; // UNC: \\servidor\… ou //servidor/…
  const absolute = /^[A-Za-z]:[\\/]/.test(command) || command.startsWith("/");
  if (!absolute) return false;
  const base = command.split(/[\\/]/).pop() ?? "";
  return CLAUDE_COMMAND_NAMES.includes(base.toLowerCase());
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : null);

/**
 * Valida e normaliza a parte editável da configuração. Nunca lança.
 * Devolve a configuração normalizada ou a lista de problemas por campo.
 */
export function parseEditableConfig(
  raw: unknown,
): { ok: true; value: EditableStudioConfig } | { ok: false; issues: ConfigIssue[] } {
  const issues: ConfigIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, message });
  if (!isRecord(raw)) return { ok: false, issues: [{ field: "", message: "Configuração inválida." }] };

  const checkName = (field: string, v: unknown, max: number): string => {
    const t = text(v);
    if (!t) add(field, "Não pode ficar vazio.");
    else if (t.length > max) add(field, `Máximo de ${max} caracteres.`);
    return t ?? "";
  };
  const checkAccent = (field: string, v: unknown): string => {
    const t = text(v) ?? "";
    if (!HEX.test(t)) add(field, "Use uma cor no formato #RRGGBB.");
    else if (contrastRatio(t, STAGE_BACKGROUND) < LIMITS.minContrast) {
      add(field, "Cor escura demais para o fundo do palco (contraste mínimo 4,5:1).");
    }
    return t.toUpperCase();
  };

  const checkVoice = (field: string, v: unknown, fallback: VoiceConfig): VoiceConfig => {
    if (v === undefined || v === null) return fallback; // configuração anterior à voz
    if (!isRecord(v)) {
      add(field, "Voz inválida.");
      return fallback;
    }
    const engine = v.engine === "piper" || v.engine === "kokoro" ? v.engine : null;
    const voice = typeof v.voice === "string" ? v.voice : "";
    const speed = typeof v.speed === "number" ? Math.round(v.speed * 100) / 100 : NaN;
    if (!engine) add(field, "Motor de voz desconhecido.");
    else if (!TTS_VOICES[engine].includes(voice)) add(field, `Voz desconhecida para ${engine}: use ${TTS_VOICES[engine].join(", ")}.`);
    if (!(speed >= SPEECH_SPEED[0] && speed <= SPEECH_SPEED[1])) add(field, `Velocidade entre ${SPEECH_SPEED[0]} e ${SPEECH_SPEED[1]}.`);
    return engine && TTS_VOICES[engine].includes(voice) && speed >= SPEECH_SPEED[0] && speed <= SPEECH_SPEED[1]
      ? { engine, voice, speed }
      : fallback;
  };

  const showName = checkName("showName", raw.showName, LIMITS.showName);

  const hostRaw = isRecord(raw.host) ? raw.host : {};
  const host: HostConfig = {
    displayName: checkName("host.displayName", hostRaw.displayName, LIMITS.name),
    subtitle: checkName("host.subtitle", hostRaw.subtitle, LIMITS.providerLabel),
    accent: checkAccent("host.accent", hostRaw.accent),
    voice: checkVoice("host.voice", hostRaw.voice, DEFAULT_VOICES.host),
  };

  const list = Array.isArray(raw.participants) ? raw.participants : [];
  if (list.length !== AI_SLOT_IDS.length) add("participants", `São necessárias exatamente ${AI_SLOT_IDS.length} IAs.`);
  const participants = AI_SLOT_IDS.map((id, index): AiParticipantConfig => {
    const p = isRecord(list[index]) ? (list[index] as Record<string, unknown>) : {};
    const f = (name: string) => `participants.${index}.${name}`;
    if (p.id !== id) add(f("id"), `O participante ${index + 1} deve ter id "${id}".`);
    const provider = AI_PROVIDER_KINDS.includes(p.provider as AiProviderKind) ? (p.provider as AiProviderKind) : null;
    if (!provider) add(f("provider"), "Fornecedor desconhecido.");
    const model = text(p.model) ?? "";
    if (provider && provider !== "simulated") {
      if (!model) add(f("model"), "Escolha um modelo.");
      else if (model.length > LIMITS.model || !MODEL_ID.test(model)) add(f("model"), "Identificador de modelo inválido.");
      else if (provider === "claude-code" && CLAUDE_MODEL_BLOCKLIST.some((re) => re.test(model))) {
        add(f("model"), "Este modelo pode consumir créditos de uso pagos e está bloqueado (custo adicional zero).");
      }
    }
    const effort = p.effort === undefined || p.effort === null ? "" : (text(p.effort) ?? "");
    if (effort && provider === "simulated") add(f("effort"), "Participantes simulados não têm esforço de raciocínio.");
    else if (effort && provider === "claude-code" && !(CLAUDE_EFFORT_LEVELS as readonly string[]).includes(effort)) {
      add(f("effort"), `Esforço inválido para o Claude Code. Use: ${CLAUDE_EFFORT_LEVELS.join(", ")}.`);
    } else if (effort && provider === "chatgpt-plan" && !CHATGPT_EFFORT_FORMAT.test(effort)) {
      add(f("effort"), "Esforço inválido para o ChatGPT. Escolha um dos níveis do catálogo da sua conta.");
    } else if (effort && provider === "chatgpt-plan" && CHATGPT_EFFORT_BLOCKLIST.includes(effort)) {
      add(f("effort"), `O nível "${effort}" delega tarefas automaticamente e não é usado pelo PodcastIA.`);
    }
    return {
      id,
      displayName: checkName(f("displayName"), p.displayName, LIMITS.name),
      providerLabel: checkName(f("providerLabel"), p.providerLabel, LIMITS.providerLabel),
      accent: checkAccent(f("accent"), p.accent),
      provider: provider ?? "simulated",
      model: provider === "simulated" ? "" : model,
      effort: provider === "simulated" ? "" : effort,
      voice: checkVoice(f("voice"), p.voice, DEFAULT_VOICES[id]),
    };
  }) as unknown as [AiParticipantConfig, AiParticipantConfig];

  const names = [host.displayName, ...participants.map((p) => p.displayName)].map((n) => n.toLocaleLowerCase("pt-BR"));
  if (names.every(Boolean) && new Set(names).size !== names.length) add("participants", "Os nomes de exibição devem ser diferentes.");

  const pres = isRecord(raw.presentation) ? raw.presentation : {};
  const wpm = typeof pres.wordsPerMinute === "number" ? Math.round(pres.wordsPerMinute) : NaN;
  if (!(wpm >= LIMITS.wpm[0] && wpm <= LIMITS.wpm[1])) {
    add("presentation.wordsPerMinute", `Entre ${LIMITS.wpm[0]} e ${LIMITS.wpm[1]} palavras por minuto.`);
  }

  const speech = pres.speech === undefined ? "text" : pres.speech === "text" || pres.speech === "tts" ? pres.speech : null;
  if (!speech) add("presentation.speech", 'Use "text" ou "tts".');

  const cc = isRecord(raw.claudeCode) ? raw.claudeCode : {};
  const command = text(cc.command) ?? "";
  if (!command) {
    add("claudeCode.command", "Informe o comando ou o caminho do Claude Code.");
  } else if (!isAllowedClaudeCommand(command)) {
    add(
      "claudeCode.command",
      'Use "claude" (procurado no PATH) ou o caminho completo e local até claude, claude.exe ou claude.cmd (ex.: C:\\Users\\voce\\.local\\bin\\claude.exe). Caminhos de rede e relativos não são aceitos.',
    );
  }

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: { showName, host, participants, presentation: { wordsPerMinute: wpm, speech: speech ?? "text" }, claudeCode: { command } },
  };
}

/** Converte uma configuração completa lida do disco, com fallback seguro para os padrões. */
export function parseStoredConfig(raw: unknown): { config: StudioConfig; issues: ConfigIssue[] } {
  const editable = parseEditableConfig(raw);
  const safetyRaw = isRecord(raw) && isRecord(raw.safety) ? raw.safety : {};
  const confirmed = typeof safetyRaw.creditsConfirmedAt === "string" ? safetyRaw.creditsConfirmedAt : null;
  if (!editable.ok) return { config: DEFAULT_STUDIO_CONFIG, issues: editable.issues };
  return { config: { version: 1, ...editable.value, safety: { creditsConfirmedAt: confirmed } }, issues: [] };
}

export function usesRealProviders(config: StudioConfig): boolean {
  return config.participants.some((p) => p.provider !== "simulated");
}

/** Monta o roster exibido nas telas a partir da configuração. */
export function buildRoster(config: StudioConfig): ParticipantProfile[] {
  const [a, b] = config.participants;
  const ai = (p: AiParticipantConfig): ParticipantProfile => ({
    id: p.id,
    role: "ai",
    name: p.displayName,
    provider: p.providerLabel,
    providerKind: p.provider,
    modelId: p.provider === "simulated" ? null : p.model,
    effort: p.provider === "simulated" || !p.effort ? null : p.effort,
    voiceId: voiceId(p.voice),
    simulated: p.provider === "simulated",
    accent: p.accent,
  });
  const host: ParticipantProfile = {
    id: HOST_ID,
    role: "host",
    name: config.host.displayName,
    provider: config.host.subtitle,
    providerKind: "host",
    modelId: null,
    effort: null,
    voiceId: voiceId(config.host.voice),
    simulated: false,
    accent: config.host.accent,
  };
  // Ordem de exibição: IA 1 | apresentador | IA 2.
  return [ai(a), host, ai(b)];
}

/** Sugere um nome legível a partir de um ID técnico, sem tabela de nomes no código. */
export function humanizeModelId(id: string): string {
  const parts = id.split(/[-_]/).filter(Boolean);
  const out: string[] = [];
  for (const [index, part] of parts.entries()) {
    const prev = out.at(-1);
    if (/^\d+$/.test(part) && prev && /\d$/.test(prev) && !/\d{6,}/.test(part)) out[out.length - 1] = `${prev}.${part}`;
    else if (/^\d{8}$/.test(part)) continue; // data de snapshot
    else {
      // Sigla: primeira parte curta (ex.: "gpt") ou letra isolada; o resto só ganha inicial maiúscula.
      const acronym = /^[a-z]+$/.test(part) && (part.length === 1 || (index === 0 && part.length <= 3));
      out.push(acronym ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1));
    }
  }
  return out.join(" ").slice(0, LIMITS.name);
}
