import type { Command } from "../../core/protocol.ts";
import type { SessionSnapshot } from "../../core/session/snapshot.ts";
import type { Utterance } from "../../core/session/types.ts";
import {
  CHATGPT_EFFORT_BLOCKLIST,
  CLAUDE_EFFORT_LEVELS,
  EFFORT_LABELS,
  humanizeModelId,
  type AiParticipantConfig,
  type AiProviderKind,
  type StudioConfig,
  type VoiceConfig,
} from "../../core/studio/config.ts";
import type { ModelOption, StudioState } from "../../core/studio/state.ts";
import { SessionConnection, type CommandOutcome } from "../shared/connection.ts";
import { formatDuration, PHASE_LABEL, STATUS_LABEL } from "../shared/format.ts";

/**
 * Tela /control — painel do apresentador.
 * Envia comandos e mostra o estado do servidor. Nunca recebe nem guarda tokens.
 */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const connEl = $<HTMLElement>("conn");
const phaseEl = $<HTMLElement>("phase");
const timerEl = $<HTMLTimeElement>("timer");
const brandName = $<HTMLElement>("brand-name");
const topicForm = $<HTMLFormElement>("topic-form");
const topicInput = $<HTMLInputElement>("topic-input");
const topicApply = $<HTMLButtonElement>("topic-apply");
const topicCount = $<HTMLElement>("topic-count");
const talkBtn = $<HTMLButtonElement>("btn-talk");
const hostNotice = $<HTMLElement>("host-notice");
const sayForm = $<HTMLFormElement>("say-form");
const sayInput = $<HTMLTextAreaElement>("say-input");
const saySend = $<HTMLButtonElement>("say-send");
const questionBtn = $<HTMLButtonElement>("btn-question");
const questionState = $<HTMLElement>("question-state");
const transcriptEl = $<HTMLOListElement>("transcript");
const transcriptCount = $<HTMLElement>("transcript-count");
const toast = $<HTMLElement>("toast");
const noticeEl = $<HTMLElement>("notice");
const noticeTitle = $<HTMLElement>("notice-title");
const noticeText = $<HTMLElement>("notice-text");
const problemsEl = $<HTMLUListElement>("problems");
const subsPill = $<HTMLElement>("subs-pill");

const sessionButtons = {
  "session.start": $<HTMLButtonElement>("btn-start"),
  "session.pause": $<HTMLButtonElement>("btn-pause"),
  "session.resume": $<HTMLButtonElement>("btn-resume"),
  "session.end": $<HTMLButtonElement>("btn-end"),
  "session.reset": $<HTMLButtonElement>("btn-reset"),
} as const;

const connection = new SessionConnection("control");

// ---------- comandos ----------

let toastTimer = 0;
function showToast(message: string, kind: "error" | "ok" = "error"): void {
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.dataset.visible = "true";
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.dataset.visible = "false"), kind === "error" ? 7000 : 3500);
}

async function run(command: Command, options: { quiet?: readonly string[] } = {}): Promise<CommandOutcome> {
  const outcome = await connection.send(command);
  if (!outcome.ok && !options.quiet?.includes(outcome.code)) showToast(outcome.message);
  return outcome;
}

for (const [type, button] of Object.entries(sessionButtons)) {
  button.addEventListener("click", () => {
    if (type === "session.end" && !window.confirm("Encerrar o episódio? Esta ação não pode ser desfeita.")) return;
    void run({ type } as Command);
  });
}

topicInput.addEventListener("input", () => (topicCount.textContent = String(topicInput.value.length)));
topicForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void run({ type: "session.configure", topic: topicInput.value }).then((r) => r.ok && topicInput.blur());
});
questionBtn.addEventListener("click", () => void run({ type: "simulation.queueHostQuestion" }));

// ---------- apresentador: fala digitada e "segure para falar" ----------

sayForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = sayInput.value.trim();
  if (!text) return;
  void (async () => {
    const s = connection.snapshot;
    if (s?.floor.kind !== "host") {
      const r = await run({ type: "host.interrupt" });
      if (!r.ok) return;
    }
    const done = await run({ type: "host.finish", text });
    if (done.ok) sayInput.value = "";
  })();
});
sayInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) sayForm.requestSubmit();
});

let holding = false;
function beginTalk(): void {
  if (holding || talkBtn.disabled) return;
  holding = true;
  talkBtn.dataset.holding = "true";
  void run({ type: "host.interrupt" }).then((r) => {
    if (!r.ok) endTalk();
  });
}
function endTalk(): void {
  if (!holding) return;
  holding = false;
  talkBtn.dataset.holding = "false";
  // "invalid_transition" aqui só significa que o apresentador já não estava com a palavra.
  void run({ type: "host.finish" }, { quiet: ["invalid_transition"] });
}
talkBtn.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  talkBtn.setPointerCapture(event.pointerId);
  beginTalk();
});
talkBtn.addEventListener("pointerup", endTalk);
talkBtn.addEventListener("pointercancel", endTalk);
talkBtn.addEventListener("lostpointercapture", endTalk);
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
window.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || isTyping(event.target)) return;
  event.preventDefault();
  if (!event.repeat) beginTalk();
});
window.addEventListener("keyup", (event) => {
  if (event.code !== "Space" || isTyping(event.target)) return;
  event.preventDefault();
  endTalk();
});
window.addEventListener("blur", endTalk);

// ---------- contas ----------

$<HTMLButtonElement>("chatgpt-connect").addEventListener("click", () => {
  void run({ type: "auth.chatgpt.begin" }).then((r) => {
    if (!r.ok || !r.result.startUrl) return;
    // noopener,noreferrer: a página de login não recebe `window.opener` nem o endereço do painel.
    // Com noopener o retorno é sempre null, então não dá para detectar bloqueio de pop-up; o aviso cobre esse caso.
    window.open(r.result.startUrl, "_blank", "noopener,noreferrer");
    showToast("Conclua o login na nova aba. Se ela não abriu, permita pop-ups para este endereço e tente de novo.", "ok");
  });
});
$<HTMLButtonElement>("chatgpt-disconnect").addEventListener("click", () => {
  if (!window.confirm("Desconectar a conta ChatGPT do PodcastIA?")) return;
  void run({ type: "auth.chatgpt.disconnect" }).then((r) => {
    if (r.ok) showToast(r.result.revoked === "true" ? "Conta ChatGPT desconectada." : "Desconectada localmente; revogação remota não confirmada.", "ok");
  });
});
$<HTMLButtonElement>("chatgpt-models").addEventListener("click", () => void run({ type: "models.refresh" }));
$<HTMLButtonElement>("claude-connect").addEventListener("click", () => void run({ type: "auth.claude.login" }));
$<HTMLButtonElement>("claude-refresh").addEventListener("click", () => void run({ type: "auth.refresh" }));
$<HTMLButtonElement>("claude-disconnect").addEventListener("click", () => {
  if (window.confirm("Sair da conta Claude no Claude Code? Isso também afeta o seu uso do Claude Code fora do PodcastIA.")) {
    void run({ type: "auth.claude.logout" });
  }
});
$<HTMLButtonElement>("credits-confirm").addEventListener("click", () => {
  const ok = window.confirm(
    "Você verificou nas duas contas (Claude e ChatGPT) que os créditos adicionais estão desligados?\n\n" +
      "Sem isso, o uso além da cota poderia gerar cobrança.",
  );
  if (ok) void run({ type: "safety.confirmCredits" });
});
$<HTMLButtonElement>("credits-clear").addEventListener("click", () => void run({ type: "safety.clearCredits" }));

function renderAccounts(studio: StudioState): void {
  const gpt = studio.accounts.chatgpt;
  const gptCard = $<HTMLElement>("acc-chatgpt");
  gptCard.dataset.state = gpt.connection;
  $<HTMLElement>("chatgpt-status").textContent =
    gpt.connection === "connected" ? "conectado" : gpt.connection === "connecting" ? "conectando…" : gpt.connection === "error" ? "erro" : "desconectado";
  $<HTMLElement>("chatgpt-detail").textContent = [gpt.email ? `Conta: ${gpt.email}` : "", gpt.message ?? ""].filter(Boolean).join(" · ");
  $<HTMLElement>("chatgpt-plan").hidden = !(gpt.connection === "connected" && gpt.planUsageEnabled);
  $<HTMLButtonElement>("chatgpt-connect").hidden = gpt.connection === "connected";
  $<HTMLButtonElement>("chatgpt-disconnect").hidden = gpt.connection !== "connected";
  $<HTMLButtonElement>("chatgpt-models").hidden = gpt.connection !== "connected";
  $<HTMLAnchorElement>("chatgpt-usage").href = studio.usageLinks.chatgpt;

  const cl = studio.accounts.claude;
  const clCard = $<HTMLElement>("acc-claude");
  clCard.dataset.state = cl.usingSubscription ? "connected" : cl.loggedIn ? "error" : "disconnected";
  $<HTMLElement>("claude-status").textContent = !cl.installed
    ? "não instalado"
    : cl.loginInProgress
      ? "conectando…"
      : cl.usingSubscription
        ? "conectado"
        : cl.loggedIn
          ? "sem assinatura"
          : "desconectado";
  $<HTMLElement>("claude-detail").textContent = [
    cl.version ? `Versão ${cl.version}` : "",
    cl.email ? `Conta: ${cl.email}` : "",
    cl.authMethod && cl.authMethod !== "none" ? `Autenticação: ${cl.authMethod}` : "",
    cl.message ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  $<HTMLElement>("claude-plan").hidden = !cl.usingSubscription;
  $<HTMLButtonElement>("claude-connect").hidden = !cl.installed || cl.loggedIn;
  $<HTMLButtonElement>("claude-disconnect").hidden = !cl.loggedIn;
  $<HTMLAnchorElement>("claude-usage").href = studio.usageLinks.claude;

  const confirmed = studio.config.safety.creditsConfirmedAt;
  $<HTMLElement>("safety").dataset.confirmed = String(Boolean(confirmed));
  $<HTMLButtonElement>("credits-confirm").hidden = Boolean(confirmed);
  $<HTMLButtonElement>("credits-clear").hidden = !confirmed;
  $<HTMLElement>("credits-state").textContent = confirmed
    ? `Confirmado em ${new Date(confirmed).toLocaleString("pt-BR")}.`
    : "Ainda não confirmado.";

  const problems = [...studio.blockers];
  problemsEl.replaceChildren(
    ...problems.map((p) => {
      const li = document.createElement("li");
      li.textContent = p;
      return li;
    }),
  );
  problemsEl.hidden = problems.length === 0;

  const real = studio.config.participants.filter((p) => p.provider !== "simulated");
  subsPill.dataset.active = String(real.length > 0);
  subsPill.textContent =
    real.length === 0
      ? "Simulação · nenhuma conta em uso"
      : `Usando suas assinaturas: ${[...new Set(real.map((p) => (p.provider === "claude-code" ? "Claude" : "ChatGPT")))].join(" + ")} · sem chave de API`;
}

// ---------- participantes (sem edição manual de JSON) ----------

const configForm = $<HTMLFormElement>("config-form");
const configState = $<HTMLElement>("config-state");
const cardTemplate = document.getElementById("ai-card-template") as HTMLTemplateElement;
const DEFAULT_PROVIDER_LABEL: Record<AiProviderKind, string> = {
  simulated: "Simulação",
  "claude-code": "Anthropic",
  "chatgpt-plan": "OpenAI",
};

let dirty = false;

function cardOf(slot: string): HTMLElement {
  return configForm.querySelector<HTMLElement>(`fieldset[data-slot="${slot}"]`)!;
}

function field<T extends HTMLElement>(root: ParentNode, name: string): T {
  return root.querySelector<T>(`[name="${name}"]`)!;
}

for (const [index, slot] of ["ai-1", "ai-2"].entries()) {
  const card = cardOf(slot);
  card.append(cardTemplate.content.cloneNode(true));
  card.querySelector("legend")!.textContent = `IA ${index + 1} (${slot})`;
}

function modelOptionsFor(studio: StudioState | null, provider: AiProviderKind): readonly ModelOption[] | null {
  if (!studio || provider === "simulated") return [];
  return studio.models[provider];
}

function fillModelSelect(card: HTMLElement, provider: AiProviderKind, current: string): void {
  const select = field<HTMLSelectElement>(card, "modelSelect");
  const custom = field<HTMLInputElement>(card, "modelCustom");
  const options = modelOptionsFor(connection.studio, provider);
  select.replaceChildren();
  if (provider === "simulated") {
    select.append(new Option("— (simulação)", ""));
    select.disabled = true;
    custom.hidden = true;
    return;
  }
  select.disabled = false;
  if (options === null) select.append(new Option("Conecte a conta para listar os modelos", ""));
  for (const o of options ?? []) select.append(new Option(o.label, o.value));
  if (provider === "claude-code") select.append(new Option("Outro (digitar ID)…", "__custom__"));
  const known = (options ?? []).some((o) => o.value === current);
  if (known) {
    select.value = current;
    custom.hidden = true;
  } else if (provider === "claude-code" && current) {
    select.value = "__custom__";
    custom.hidden = false;
    custom.value = current;
  } else if (current) {
    select.append(new Option(`${current} (indisponível na conta)`, current));
    select.value = current;
    custom.hidden = true;
  } else {
    custom.hidden = !(provider === "claude-code" && select.value === "__custom__");
  }
}

/**
 * Níveis oferecidos: Claude Code usa a lista documentada do CLI; o ChatGPT, só os níveis que o
 * catálogo da conta informar para o modelo escolhido. "" = padrão do fornecedor.
 */
function effortChoices(provider: AiProviderKind, model: string): readonly string[] {
  if (provider === "claude-code") return CLAUDE_EFFORT_LEVELS;
  if (provider === "chatgpt-plan") {
    const efforts = modelOptionsFor(connection.studio, provider)?.find((o) => o.value === model)?.efforts ?? [];
    return efforts.filter((e) => !CHATGPT_EFFORT_BLOCKLIST.includes(e));
  }
  return [];
}

function fillEffortSelect(card: HTMLElement, provider: AiProviderKind, model: string, current: string): void {
  const select = field<HTMLSelectElement>(card, "effort");
  select.replaceChildren(new Option(EFFORT_LABELS[""] ?? "Padrão", ""));
  const choices = effortChoices(provider, model);
  const option = provider === "chatgpt-plan" ? modelOptionsFor(connection.studio, provider)?.find((o) => o.value === model) : undefined;
  for (const e of choices) {
    const item = new Option(`${EFFORT_LABELS[e] ?? e}${e === option?.defaultEffort ? " · padrão do modelo" : ""}`, e);
    const description = option?.effortDescriptions?.[e];
    if (description) item.title = description;
    select.append(item);
  }
  if (current && !choices.includes(current)) select.append(new Option(`${EFFORT_LABELS[current] ?? current} (não informado para este modelo)`, current));
  select.value = current;
  select.disabled = provider === "simulated";
}

const voiceKey = (v: VoiceConfig) => `${v.engine}:${v.voice}`;
function voiceFrom(select: HTMLSelectElement, previous: VoiceConfig): VoiceConfig {
  const [engine, voice] = select.value.split(":") as [VoiceConfig["engine"], string];
  return { engine, voice, speed: previous.speed };
}

function writeForm(config: StudioConfig): void {
  field<HTMLInputElement>(configForm, "showName").value = config.showName;
  field<HTMLSelectElement>(configForm, "speech").value = config.presentation.speech;
  field<HTMLSelectElement>(configForm, "hostVoice").value = voiceKey(config.host.voice);
  field<HTMLInputElement>(configForm, "wpm").value = String(config.presentation.wordsPerMinute);
  field<HTMLInputElement>(configForm, "claudeCommand").value = config.claudeCode.command;
  field<HTMLInputElement>(configForm, "hostName").value = config.host.displayName;
  field<HTMLInputElement>(configForm, "hostSubtitle").value = config.host.subtitle;
  field<HTMLInputElement>(configForm, "hostAccent").value = config.host.accent.toLowerCase();
  for (const p of config.participants) {
    const card = cardOf(p.id);
    field<HTMLSelectElement>(card, "provider").value = p.provider;
    fillModelSelect(card, p.provider, p.model);
    fillEffortSelect(card, p.provider, p.model, p.effort);
    field<HTMLSelectElement>(card, "voice").value = voiceKey(p.voice);
    field<HTMLInputElement>(card, "displayName").value = p.displayName;
    field<HTMLInputElement>(card, "providerLabel").value = p.providerLabel;
    field<HTMLInputElement>(card, "accent").value = p.accent.toLowerCase();
  }
}

function modelOf(card: HTMLElement): string {
  const select = field<HTMLSelectElement>(card, "modelSelect");
  if (select.value === "__custom__") return field<HTMLInputElement>(card, "modelCustom").value.trim();
  return select.value;
}

function readForm(): StudioConfig | null {
  const base = connection.studio?.config;
  if (!base) return null;
  const participants = base.participants.map((p): AiParticipantConfig => {
    const card = cardOf(p.id);
    const provider = field<HTMLSelectElement>(card, "provider").value as AiProviderKind;
    return {
      id: p.id,
      provider,
      model: provider === "simulated" ? "" : modelOf(card),
      effort: provider === "simulated" ? "" : field<HTMLSelectElement>(card, "effort").value,
      voice: voiceFrom(field<HTMLSelectElement>(card, "voice"), p.voice),
      displayName: field<HTMLInputElement>(card, "displayName").value,
      providerLabel: field<HTMLInputElement>(card, "providerLabel").value,
      accent: field<HTMLInputElement>(card, "accent").value.toUpperCase(),
    };
  }) as unknown as StudioConfig["participants"];
  return {
    ...base,
    showName: field<HTMLInputElement>(configForm, "showName").value,
    presentation: {
      wordsPerMinute: Number(field<HTMLInputElement>(configForm, "wpm").value),
      speech: field<HTMLSelectElement>(configForm, "speech").value === "tts" ? "tts" : "text",
    },
    claudeCode: { command: field<HTMLInputElement>(configForm, "claudeCommand").value },
    host: {
      displayName: field<HTMLInputElement>(configForm, "hostName").value,
      subtitle: field<HTMLInputElement>(configForm, "hostSubtitle").value,
      accent: field<HTMLInputElement>(configForm, "hostAccent").value.toUpperCase(),
      voice: voiceFrom(field<HTMLSelectElement>(configForm, "hostVoice"), base.host.voice),
    },
    participants,
  };
}

function markDirty(): void {
  dirty = true;
  configState.textContent = "Alterações não salvas.";
  configState.dataset.kind = "pending";
}

configForm.addEventListener("input", markDirty);
configForm.addEventListener("change", (event) => {
  const target = event.target as HTMLElement;
  const card = target.closest<HTMLElement>("fieldset[data-slot]");
  if (card && target.getAttribute("name") === "provider") {
    const provider = (target as HTMLSelectElement).value as AiProviderKind;
    fillModelSelect(card, provider, "");
    fillEffortSelect(card, provider, modelOf(card), "");
    const label = field<HTMLInputElement>(card, "providerLabel");
    if (Object.values(DEFAULT_PROVIDER_LABEL).includes(label.value) || !label.value) label.value = DEFAULT_PROVIDER_LABEL[provider];
  }
  if (card && target.getAttribute("name") === "modelSelect") {
    field<HTMLInputElement>(card, "modelCustom").hidden = (target as HTMLSelectElement).value !== "__custom__";
    const provider = field<HTMLSelectElement>(card, "provider").value as AiProviderKind;
    fillEffortSelect(card, provider, modelOf(card), field<HTMLSelectElement>(card, "effort").value);
  }
  markDirty();
});
configForm.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action='suggest']");
  if (!button) return;
  const card = button.closest<HTMLElement>("fieldset[data-slot]")!;
  const provider = field<HTMLSelectElement>(card, "provider").value as AiProviderKind;
  const model = modelOf(card);
  if (!model) {
    showToast("Escolha um modelo primeiro.");
    return;
  }
  const option = modelOptionsFor(connection.studio, provider)?.find((o) => o.value === model);
  // ChatGPT informa o nome de exibição; para o Claude Code, deriva-se do ID efetivo registrado.
  const effective = lastEffectiveModel(card.dataset.slot ?? "");
  const name = provider === "chatgpt-plan" && option ? option.label : humanizeModelId(effective ?? model);
  field<HTMLInputElement>(card, "displayName").value = name;
  markDirty();
});
configForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const config = readForm();
  if (!config) return;
  const { version: _v, safety: _s, ...editable } = config;
  void run({ type: "config.update", config: editable }).then((r) => {
    if (r.ok) {
      dirty = false;
      configState.textContent = "Participantes salvos.";
      configState.dataset.kind = "ok";
    } else {
      configState.textContent = r.message;
      configState.dataset.kind = "error";
    }
  });
});
$<HTMLButtonElement>("config-discard").addEventListener("click", () => {
  dirty = false;
  if (connection.studio) writeForm(connection.studio.config);
  configState.textContent = "";
});

function lastEffectiveModel(slot: string): string | null {
  const recent = connection.snapshot?.recent ?? [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const u = recent[i];
    if (u?.speakerId === slot && u.effectiveModelId) return u.effectiveModelId;
  }
  return null;
}

function renderParticipantInfo(): void {
  for (const slot of ["ai-1", "ai-2"]) {
    const card = cardOf(slot);
    const info = card.querySelector<HTMLElement>(".model-info")!;
    const profile = connection.snapshot?.roster.find((p) => p.id === slot);
    const effective = lastEffectiveModel(slot);
    info.textContent = profile?.simulated
      ? "Participante simulado: o palco mostra o marcador “simulação”."
      : `Solicitado: ${profile?.modelId ?? "—"} · esforço ${profile?.effort ?? "padrão"} · Efetivo: ${effective ?? "ainda não informado"}`;
  }
}

function renderStudio(studio: StudioState): void {
  brandName.textContent = studio.config.showName;
  renderAccounts(studio);
  if (!dirty) writeForm(studio.config);
  renderParticipantInfo();
  renderLocks();
}

function renderLocks(): void {
  const idle = connection.snapshot?.phase === "idle";
  for (const el of configForm.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input, select, button")) {
    el.disabled = !idle || connection.status !== "open";
  }
  $<HTMLElement>("participants-lock").textContent = idle ? "" : "· só podem mudar antes de iniciar o episódio";
  if (idle && connection.studio) {
    for (const p of connection.studio.config.participants) {
      const card = cardOf(p.id);
      if (field<HTMLSelectElement>(card, "provider").value === "simulated") field<HTMLSelectElement>(card, "modelSelect").disabled = true;
    }
  }
}

// ---------- sessão ----------

function renderNotice(s: SessionSnapshot): void {
  const n = s.notice;
  noticeEl.hidden = !n;
  if (!n) return;
  const who = s.roster.find((p) => p.id === n.participantId)?.name ?? "Participante";
  const titles: Record<typeof n.kind, string> = {
    quota: `${who}: cota da assinatura atingida — episódio pausado.`,
    auth: `${who}: problema de autenticação — episódio pausado.`,
    unavailable: `${who}: serviço indisponível — episódio pausado.`,
    protocol: `${who}: resposta inesperada — episódio pausado.`,
    config: `${who}: configuração ou permissão — episódio pausado.`,
  };
  noticeEl.dataset.kind = n.kind;
  noticeTitle.textContent = titles[n.kind];
  const reset = n.resetsAt ? ` A cota volta por volta de ${new Date(n.resetsAt).toLocaleString("pt-BR")}.` : "";
  noticeText.textContent = ` ${n.message}${reset} Retome manualmente quando o problema estiver resolvido.`;
}

function render(s: SessionSnapshot): void {
  phaseEl.dataset.phase = s.phase;
  phaseEl.textContent = PHASE_LABEL[s.phase];
  renderNotice(s);

  const idle = s.phase === "idle";
  topicInput.disabled = !idle;
  topicApply.disabled = !idle;
  if (document.activeElement !== topicInput && topicInput.value !== s.topic) {
    topicInput.value = s.topic;
    topicCount.textContent = String(s.topic.length);
  }

  const online = connection.status === "open";
  sessionButtons["session.start"].disabled = !online || !idle || s.topic.length === 0;
  sessionButtons["session.pause"].disabled = !online || s.phase !== "running";
  sessionButtons["session.resume"].disabled = !online || s.phase !== "paused";
  sessionButtons["session.end"].disabled = !online || (s.phase !== "running" && s.phase !== "paused");
  sessionButtons["session.reset"].disabled = !online || s.phase !== "ended";

  const hostHasFloor = s.floor.kind === "host";
  talkBtn.disabled = !online || s.phase !== "running" || (hostHasFloor && !holding);
  talkBtn.dataset.awaited = String(s.floor.kind === "awaitingHost");
  saySend.disabled = !online || s.phase !== "running";
  if (!hostHasFloor && holding && s.phase !== "running") endTalk();

  const nameOf = (id: string) => s.roster.find((p) => p.id === id)?.name ?? id;
  hostNotice.textContent =
    s.floor.kind === "awaitingHost"
      ? `${nameOf(s.floor.askedBy)} fez uma pergunta para você.`
      : s.phase === "paused"
        ? "Episódio pausado — retome para falar."
        : hostHasFloor
          ? "Você está com a palavra."
          : "";

  const anySimulated = s.roster.some((p) => p.simulated);
  questionBtn.disabled = !online || (s.phase !== "running" && s.phase !== "paused");
  questionBtn.dataset.queued = String(s.simulation.hostQuestionQueued);
  questionState.textContent = s.simulation.hostQuestionQueued
    ? "Agendado: a próxima IA a falar vai perguntar algo a você."
    : anySimulated
      ? "As IAs também perguntam ao apresentador espontaneamente."
      : "Com participantes reais, o pedido entra como orientação na próxima fala.";

  renderTranscript(s, nameOf);
  renderParticipantInfo();
  renderLocks();
}

function renderTranscript(s: SessionSnapshot, nameOf: (id: string) => string): void {
  const nearBottom = transcriptEl.scrollHeight - transcriptEl.scrollTop - transcriptEl.clientHeight < 40;
  transcriptCount.textContent = s.utteranceCount > 0 ? `${s.utteranceCount} falas` : "";
  transcriptEl.replaceChildren(...s.recent.map((u) => transcriptItem(s, u, nameOf)));
  if (nearBottom) transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

function transcriptItem(s: SessionSnapshot, u: Utterance, nameOf: (id: string) => string): HTMLLIElement {
  const li = document.createElement("li");
  li.style.setProperty("--accent", s.roster.find((p) => p.id === u.speakerId)?.accent ?? "transparent");

  const head = document.createElement("div");
  head.className = "t-head";
  const speaker = document.createElement("span");
  speaker.className = "t-speaker";
  speaker.textContent = nameOf(u.speakerId);
  head.append(speaker);
  if (u.addressee !== "all") head.append(`→ ${nameOf(u.addressee)}`);
  head.append(`· ${formatDuration(u.startedAtMs)}`);
  const status = document.createElement("span");
  status.className = "t-status";
  status.dataset.status = u.status;
  status.textContent = STATUS_LABEL[u.status];
  head.append(status);

  const text = document.createElement("p");
  text.className = "t-text";
  const presented = document.createElement("span");
  presented.className = "t-presented";
  presented.textContent = u.presentedText;
  text.append(presented);
  const generated = u.generatedSegments.join(" ");
  const rest = generated.slice(u.presentedText.length).trim();
  if (rest) {
    const extra = document.createElement("span");
    const discarded = u.status === "interrupted" || u.status === "cancelled" || u.status === "failed";
    extra.className = discarded ? "t-discarded" : "t-pending";
    extra.textContent = ` ${rest}`;
    text.append(extra);
  }
  if (!u.presentedText && !rest) presented.textContent = u.status === "thinking" ? "…" : "";
  li.append(head, text);

  if (u.requestedModelId || u.failureReason) {
    const meta = document.createElement("div");
    meta.className = "t-meta";
    const parts: string[] = [];
    if (u.requestedModelId) {
      parts.push(`modelo solicitado ${u.requestedModelId} · efetivo ${u.effectiveModelId ?? "não informado"}`);
      parts.push(`esforço solicitado ${u.requestedEffort ?? "padrão"} · efetivo ${u.effectiveEffort ?? "não informado"}`);
    }
    if (u.failureReason) parts.push(`falha: ${u.failureReason}`);
    meta.textContent = parts.join(" · ");
    li.append(meta);
  }
  return li;
}

// ---------- ciclo ----------

connection.onSnapshot(render);
connection.onStudio(renderStudio);
connection.onStatus((status) => {
  connEl.dataset.status = status;
  connEl.textContent = status === "open" ? "conectado" : status === "connecting" ? "conectando" : "reconectando";
  if (connection.snapshot) render(connection.snapshot);
});

function tick(): void {
  timerEl.textContent = formatDuration(connection.elapsedMs());
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
