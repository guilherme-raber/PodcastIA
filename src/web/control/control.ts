import type { Command } from "../../core/orchestrator/orchestrator.ts";
import type { SessionSnapshot } from "../../core/session/snapshot.ts";
import type { Utterance } from "../../core/session/types.ts";
import { SessionConnection, type CommandOutcome } from "../shared/connection.ts";
import { activityLabel, formatDuration, PHASE_LABEL, STATUS_LABEL } from "../shared/format.ts";

/** Tela /control — painel do apresentador. Envia comandos; nunca altera estado local por conta própria. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const connEl = $<HTMLElement>("conn");
const phaseEl = $<HTMLElement>("phase");
const timerEl = $<HTMLTimeElement>("timer");
const topicForm = $<HTMLFormElement>("topic-form");
const topicInput = $<HTMLInputElement>("topic-input");
const topicApply = $<HTMLButtonElement>("topic-apply");
const topicCount = $<HTMLElement>("topic-count");
const talkBtn = $<HTMLButtonElement>("btn-talk");
const hostNotice = $<HTMLElement>("host-notice");
const questionBtn = $<HTMLButtonElement>("btn-question");
const questionState = $<HTMLElement>("question-state");
const rosterEl = $<HTMLUListElement>("roster");
const transcriptEl = $<HTMLOListElement>("transcript");
const transcriptCount = $<HTMLElement>("transcript-count");
const toast = $<HTMLElement>("toast");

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
function showError(message: string): void {
  toast.textContent = message;
  toast.dataset.visible = "true";
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.dataset.visible = "false"), 4500);
}

async function run(command: Command, options: { quiet?: readonly string[] } = {}): Promise<CommandOutcome> {
  const outcome = await connection.send(command);
  if (!outcome.ok && !options.quiet?.includes(outcome.code)) showError(outcome.message);
  return outcome;
}

for (const [type, button] of Object.entries(sessionButtons)) {
  button.addEventListener("click", () => {
    if (type === "session.end" && !window.confirm("Encerrar o episódio? Esta ação não pode ser desfeita.")) return;
    void run({ type } as Command);
  });
}

topicInput.addEventListener("input", () => {
  topicCount.textContent = String(topicInput.value.length);
});

topicForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void run({ type: "session.configure", topic: topicInput.value }).then((r) => {
    if (r.ok) topicInput.blur();
  });
});

questionBtn.addEventListener("click", () => void run({ type: "simulation.queueHostQuestion" }));

// ---------- segure para falar (botão ou Espaço) ----------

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
talkBtn.addEventListener("keydown", (event) => {
  if (event.key === "Enter") event.preventDefault();
});

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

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

// ---------- renderização ----------

function render(s: SessionSnapshot): void {
  phaseEl.dataset.phase = s.phase;
  phaseEl.textContent = PHASE_LABEL[s.phase];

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

  questionBtn.disabled = !online || (s.phase !== "running" && s.phase !== "paused");
  questionBtn.dataset.queued = String(s.simulation.hostQuestionQueued);
  questionState.textContent = s.simulation.hostQuestionQueued
    ? "Agendado: a próxima IA a falar vai perguntar algo a você."
    : "As IAs também perguntam ao apresentador espontaneamente.";

  renderRoster(s);
  renderTranscript(s, nameOf);
}

function renderRoster(s: SessionSnapshot): void {
  rosterEl.replaceChildren(
    ...s.roster.map((p) => {
      const activity = s.activity[p.id] ?? "idle";
      const li = document.createElement("li");
      li.style.setProperty("--accent", p.accent);
      li.dataset.active = String(activity !== "idle");
      const left = document.createElement("div");
      const name = document.createElement("span");
      name.className = "roster-name";
      name.textContent = p.name;
      const model = document.createElement("span");
      model.className = "roster-model";
      model.textContent = `${p.provider} · ${p.model}`;
      left.append(name, model);
      const right = document.createElement("span");
      right.className = "roster-activity";
      right.textContent = s.phase === "running" || s.phase === "paused" ? activityLabel(activity, p.role === "host") : "—";
      li.append(left, right);
      return li;
    }),
  );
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
  return li;
}

// ---------- ciclo ----------

connection.onSnapshot(render);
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
