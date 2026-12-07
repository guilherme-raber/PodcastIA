import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Clock } from "../../core/clock.ts";
import type { CommandResult, Orchestrator } from "../../core/orchestrator/orchestrator.ts";
import { createAudioVoice, type AudioVoice, type PlayedClip } from "../../core/participants/audioVoice.ts";
import type { AiAgent, Mind } from "../../core/participants/contracts.ts";
import type { ParticipantProfile } from "../../core/participants/roster.ts";
import { createSimulatedMind, type SimulatedMindTiming } from "../../core/participants/simulated/simulatedMind.ts";
import { createSimulatedVoice, type SimulatedVoiceTiming } from "../../core/participants/simulated/simulatedVoice.ts";
import type { Random } from "../../core/random.ts";
import {
  buildRoster,
  parseEditableConfig,
  usesRealProviders,
  type StudioConfig,
  type VoiceConfig,
} from "../../core/studio/config.ts";
import { USAGE_LINKS, type ModelOption, type StudioCommand, type StudioState } from "../../core/studio/state.ts";
import { ChatGptAuth, type ChatGptEndpoints } from "../auth/chatgptAuth.ts";
import { ClaudeAccount } from "../auth/claudeAccount.ts";
import type { Logger } from "../log.ts";
import { createChatGptPlanMind } from "../providers/chatgptPlanMind.ts";
import { createClaudeCodeMind } from "../providers/claudeCodeMind.ts";
import { findForbiddenEnv } from "../providers/processEnv.ts";
import type { SecretStore } from "../secrets/secretStore.ts";
import { defaultTtsPaths, TtsService, type TtsPaths } from "../voice/ttsService.ts";
import { StudioConfigStore } from "./configStore.ts";

/** Opções de modelo do Claude Code: apelidos documentados do CLI (o modelo concreto vem da resposta). */
const CLAUDE_MODEL_OPTIONS: readonly ModelOption[] = [
  { value: "sonnet", label: "sonnet — apelido do Claude Code" },
  { value: "opus", label: "opus — apelido do Claude Code" },
  { value: "haiku", label: "haiku — apelido do Claude Code" },
];

export interface StudioServiceOptions {
  readonly dataDir: string;
  readonly secrets: SecretStore;
  readonly log: Logger;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clock: Clock;
  readonly random: Random;
  readonly port: () => number;
  readonly chatgptEndpoints?: ChatGptEndpoints;
  readonly fetch?: typeof fetch;
  /** Só para testes: prefixo de argumentos do executável falso do Claude Code. */
  readonly claudePrefixArgs?: readonly string[];
  /** Raiz do projeto (onde está tools/tts/worker.py). */
  readonly projectRoot?: string;
  /** Caminhos da voz local (padrão: pasta de dados + projeto). */
  readonly ttsPaths?: TtsPaths;
  /** Só para testes: acelerar a simulação. */
  readonly simulatedTiming?: { mind?: Partial<SimulatedMindTiming>; voice?: Partial<SimulatedVoiceTiming> };
}

export type HandlerResult =
  | { readonly ok: true; readonly result?: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Ritmo de apresentação do texto (PoC-1b não tem voz: o texto aparece no ritmo de uma fala). */
export function voiceTimingForWpm(wpm: number): Partial<SimulatedVoiceTiming> {
  const perWord = 60_000 / wpm;
  return { baseWordMs: perWord * 0.45, perCharMs: (perWord * 0.55) / 5, commaPauseMs: 140, sentencePauseMs: 300 };
}

/** Ligação com o episódio em andamento: relógio de mídia e gravação dos clipes. */
export interface MediaHooks {
  mediaNow(): number;
  onClip(participantId: string, clip: PlayedClip): void;
}

/** Repassa cada frase gerada à voz antes de ela ser falada: a síntese anda à frente da reprodução. */
function prefetching(mind: Mind, voice: AudioVoice): Mind {
  return {
    async *generate(request) {
      for await (const event of mind.generate(request)) {
        if (event.type === "segment") {
          const text = event.text.replace(/\s+/g, " ").trim();
          if (text) voice.prefetch(text);
        }
        yield event;
      }
    },
  };
}

export class StudioService {
  readonly chatgpt: ChatGptAuth;
  readonly claude: ClaudeAccount;
  readonly tts: TtsService;
  #media: MediaHooks | null = null;
  readonly #options: StudioServiceOptions;
  readonly #store: StudioConfigStore;
  readonly #listeners = new Set<(state: StudioState) => void>();
  readonly #tickets = new Map<string, { url: string; expiresAt: number }>();
  #config: StudioConfig;
  #chatgptModels: ModelOption[] | null = null;

  private constructor(options: StudioServiceOptions, store: StudioConfigStore, config: StudioConfig) {
    this.#options = options;
    this.#store = store;
    this.#config = config;
    this.chatgpt = new ChatGptAuth({
      dataDir: options.dataDir,
      secrets: options.secrets,
      log: options.log,
      ...(options.chatgptEndpoints ? { endpoints: options.chatgptEndpoints } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
    this.claude = new ClaudeAccount({
      command: () => this.#config.claudeCode.command,
      ...(options.claudePrefixArgs ? { prefixArgs: options.claudePrefixArgs } : {}),
      env: options.env,
      cwd: join(options.dataDir, "work", "claude-account"),
      log: options.log,
    });
    this.tts = new TtsService(options.ttsPaths ?? defaultTtsPaths(options.dataDir, options.projectRoot ?? process.cwd()), options.env, options.log);
    this.chatgpt.onChange(() => this.#emit());
    this.claude.onChange(() => this.#emit());
  }

  static async create(options: StudioServiceOptions): Promise<StudioService> {
    // Restos de falas de uma execução anterior (ex.: queda durante uma fala) contêm o prompt de sistema.
    await rm(join(options.dataDir, "work"), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    const store = new StudioConfigStore(options.dataDir);
    const loaded = await store.load();
    for (const issue of loaded.issues) options.log(`configuração: ${issue.field} ${issue.message}`);
    if (loaded.created) await store.save(loaded.config);
    const service = new StudioService(options, store, loaded.config);
    await service.chatgpt.init();
    // Verificação local do Claude Code (`--version`, `auth status`) em segundo plano.
    void service.claude.refresh();
    if (service.chatgpt.state().connection === "connected") void service.refreshModels();
    return service;
  }

  async dispose(): Promise<void> {
    this.#listeners.clear();
    await this.claude.dispose();
    await this.tts.dispose();
  }

  attachMedia(hooks: MediaHooks): void {
    this.#media = hooks;
  }

  get speechMode(): "text" | "tts" {
    return this.#config.presentation.speech;
  }

  #audioVoice(participantId: string, voice: VoiceConfig): AudioVoice {
    return createAudioVoice({
      clock: this.#options.clock,
      synthesize: (text) => this.tts.synthesize(voice, text),
      mediaNow: () => this.#media?.mediaNow() ?? 0,
      onClip: (clip) => this.#media?.onClip(participantId, clip),
      discard: (file) => void rm(file, { force: true }).catch(() => {}),
      onError: (error, text) => this.#options.log(`voz de ${participantId} falhou (texto sem áudio: "${text.slice(0, 40)}…"): ${(error as Error).message}`),
    });
  }

  /** Voz do apresentador (modo voz local); null no modo texto. */
  hostVoice(): AudioVoice | null {
    return this.speechMode === "tts" ? this.#audioVoice("host", this.#config.host.voice) : null;
  }

  get config(): StudioConfig {
    return this.#config;
  }

  roster(): ParticipantProfile[] {
    return buildRoster(this.#config);
  }

  agents(): Record<string, AiAgent> {
    const { clock, random, env, log, dataDir } = this.#options;
    const voiceTiming = { ...voiceTimingForWpm(this.#config.presentation.wordsPerMinute), ...this.#options.simulatedTiming?.voice };
    const agents: Record<string, AiAgent> = {};
    const tts = this.speechMode === "tts";
    for (const p of this.#config.participants) {
      const audio = tts ? this.#audioVoice(p.id, p.voice) : null;
      const voice = audio ?? createSimulatedVoice({ clock, timing: voiceTiming });
      const withPrefetch = (mind: Mind): Mind => (audio ? prefetching(mind, audio) : mind);
      if (p.provider === "claude-code") {
        agents[p.id] = {
          voice,
          mind: withPrefetch(createClaudeCodeMind({
            resolveExecutable: () => this.claude.executable(),
            ...(this.#options.claudePrefixArgs ? { prefixArgs: this.#options.claudePrefixArgs } : {}),
            model: p.model,
            effort: p.effort || null,
            workRoot: join(dataDir, "work", p.id),
            env,
            log,
          })),
        };
      } else if (p.provider === "chatgpt-plan") {
        agents[p.id] = {
          voice,
          mind: withPrefetch(createChatGptPlanMind({
            auth: this.chatgpt,
            apiBase: this.chatgpt.apiBase,
            model: p.model,
            effort: p.effort || null,
            log,
            ...(this.#options.fetch ? { fetch: this.#options.fetch } : {}),
          })),
        };
      } else {
        agents[p.id] = {
          voice,
          mind: withPrefetch(createSimulatedMind({ clock, random, ...(this.#options.simulatedTiming?.mind ? { timing: this.#options.simulatedTiming.mind } : {}) })),
        };
      }
    }
    return agents;
  }

  /** Problemas que impedem iniciar um episódio com participantes reais. */
  blockers(): string[] {
    const c = this.#config;
    const out: string[] = [];
    if (c.presentation.speech === "tts" && !this.tts.available()) {
      out.push("Voz local não instalada: falta o ambiente tools/venv-tts ou as vozes na pasta de dados (veja docs/guia-voz-local.md).");
    }
    if (!usesRealProviders(c)) return out;
    const forbidden = findForbiddenEnv(this.#options.env);
    if (forbidden.length > 0) {
      out.push(`Remova as variáveis de chave de API do ambiente (${forbidden.join(", ")}) e reinicie o PodcastIA.`);
    }
    if (!c.safety.creditsConfirmedAt) {
      out.push("Confirme que os créditos adicionais estão desativados nas duas contas.");
    }
    const kinds = new Set(c.participants.map((p) => p.provider));
    if (kinds.has("claude-code")) {
      const s = this.claude.state();
      if (!s.installed) out.push("Instale o Claude Code oficial.");
      else if (!s.usingSubscription) out.push("Conecte o Claude Code à sua assinatura Claude (login com a conta Claude).");
    }
    if (kinds.has("chatgpt-plan")) {
      const s = this.chatgpt.state();
      if (s.connection !== "connected") out.push("Conecte sua conta ChatGPT (Continue with ChatGPT).");
      else if (!s.planUsageEnabled) out.push("Autorize o uso do plano ChatGPT ao conectar a conta.");
      else if (!this.#chatgptModels) out.push("A lista de modelos da conta ChatGPT não foi obtida. Use \"Atualizar modelos\".");
      else {
        for (const p of c.participants) {
          if (p.provider !== "chatgpt-plan") continue;
          const option = this.#chatgptModels.find((m) => m.value === p.model);
          if (!option) out.push(`O modelo "${p.model}" não está disponível na sua conta ChatGPT.`);
          else if (p.effort && !option.efforts?.includes(p.effort)) {
            out.push(
              option.efforts
                ? `O catálogo da sua conta não lista o esforço "${p.effort}" para ${option.label} (disponíveis: ${option.efforts.join(", ") || "nenhum"}).`
                : `O catálogo da sua conta não informa níveis de esforço para ${option.label}; use o padrão do fornecedor.`,
            );
          }
        }
      }
    }
    return out;
  }

  state(): StudioState {
    return {
      config: this.#config,
      accounts: { chatgpt: this.chatgpt.state(), claude: this.claude.state() },
      models: { "chatgpt-plan": this.#chatgptModels, "claude-code": CLAUDE_MODEL_OPTIONS },
      blockers: this.blockers(),
      forbiddenEnv: findForbiddenEnv(this.#options.env),
      usageLinks: USAGE_LINKS,
    };
  }

  subscribe(listener: (state: StudioState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    const state = this.state();
    for (const l of this.#listeners) l(state);
  }

  redirectUri(): string {
    return `http://127.0.0.1:${this.#options.port()}/auth/callback`;
  }

  /** Troca um ticket de uso único (emitido via WebSocket) pela URL de autorização. */
  takeTicket(ticket: string): string | null {
    const entry = this.#tickets.get(ticket);
    this.#tickets.delete(ticket);
    if (!entry || entry.expiresAt < Date.now()) return null;
    return entry.url;
  }

  async completeChatGptLogin(query: URLSearchParams): Promise<{ ok: boolean; message: string }> {
    const result = await this.chatgpt.handleCallback(query);
    if (result.ok) await this.refreshModels();
    return result;
  }

  async refreshModels(): Promise<void> {
    try {
      this.#chatgptModels = await this.chatgpt.listModels();
    } catch (error) {
      this.#chatgptModels = null;
      this.#options.log(`lista de modelos do ChatGPT indisponível: ${(error as Error).message}`);
    }
    this.#emit();
  }

  async handle(command: StudioCommand, orchestrator: Orchestrator): Promise<HandlerResult> {
    switch (command.type) {
      case "config.update": {
        if (orchestrator.state.phase !== "idle") {
          return { ok: false, code: "invalid_transition", message: "A configuração só pode mudar antes de iniciar o episódio." };
        }
        const parsed = parseEditableConfig(command.config);
        if (!parsed.ok) {
          return { ok: false, code: "invalid_config", message: parsed.issues.map((i) => i.message).join(" ") };
        }
        const next: StudioConfig = { version: 1, ...parsed.value, safety: this.#config.safety };
        const previous = this.#config;
        this.#config = next;
        const applied: CommandResult = orchestrator.reconfigure(this.roster(), this.agents());
        if (!applied.ok) {
          this.#config = previous;
          return applied;
        }
        await this.#store.save(next);
        if (next.claudeCode.command !== previous.claudeCode.command) void this.claude.refresh();
        this.#emit();
        return { ok: true };
      }
      case "auth.chatgpt.begin": {
        const url = await this.chatgpt.begin(this.redirectUri());
        const ticket = randomBytes(18).toString("base64url");
        this.#tickets.set(ticket, { url, expiresAt: Date.now() + 60_000 });
        return { ok: true, result: { startUrl: `/auth/chatgpt/start?ticket=${ticket}` } };
      }
      case "auth.chatgpt.disconnect": {
        const { revoked } = await this.chatgpt.disconnect();
        this.#chatgptModels = null;
        this.#emit();
        return { ok: true, result: { revoked: String(revoked) } };
      }
      case "auth.claude.login":
        await this.claude.login();
        return { ok: true };
      case "auth.claude.logout":
        await this.claude.logout();
        return { ok: true };
      case "auth.refresh":
        await this.claude.refresh();
        if (this.chatgpt.state().connection === "connected") await this.refreshModels();
        this.#emit();
        return { ok: true };
      case "models.refresh":
        await this.refreshModels();
        return { ok: true };
      case "safety.confirmCredits":
      case "safety.clearCredits": {
        const creditsConfirmedAt = command.type === "safety.confirmCredits" ? new Date().toISOString() : null;
        this.#config = { ...this.#config, safety: { creditsConfirmedAt } };
        await this.#store.save(this.#config);
        this.#emit();
        return { ok: true };
      }
    }
  }
}
