import type { ParticipantProfile } from "../../core/participants/roster.ts";
import type { SessionSnapshot } from "../../core/session/snapshot.ts";
import { SessionConnection } from "../shared/connection.ts";
import { activityLabel, formatDuration, PHASE_LABEL } from "../shared/format.ts";
import { SimulatedLevelSource, type SimulatedMode } from "../shared/levels.ts";
import { WaveformRenderer } from "../shared/waveform.ts";

/**
 * Tela /stage — exibida no OBS (Browser Source 1920×1080).
 * Somente leitura: não há controles; apenas reflete o snapshot do servidor.
 */

const STAGE_WIDTH = 1920;
const STAGE_HEIGHT = 1080;
/** ≈ duas linhas de legenda a 28px na largura disponível. */
const CAPTION_MAX_CHARS = 170;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $<HTMLElement>("stage");
const timerEl = $<HTMLTimeElement>("timer");
const phaseLabel = $<HTMLElement>("phase-label");
const topicEl = $<HTMLElement>("topic");
const wordmark = $<HTMLElement>("wordmark");
const participantsEl = $<HTMLElement>("participants");
const caption = $<HTMLElement>("caption");
const captionWho = $<HTMLElement>("caption-who");
const captionText = $<HTMLElement>("caption-text");
const template = document.getElementById("participant-template") as HTMLTemplateElement;

const params = new URLSearchParams(location.search);
stage.dataset.captions = params.get("captions") === "0" ? "off" : "on";

interface ParticipantView {
  readonly profile: ParticipantProfile;
  readonly root: HTMLElement;
  readonly activity: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly renderer: WaveformRenderer;
  /** Lido a cada quadro pelo LevelSource e pelo renderizador. */
  readonly live: { mode: SimulatedMode; floor: boolean };
}

const connection = new SessionConnection("stage");
let views: ParticipantView[] = [];
let rosterKey = "";

// ---------- escala 1920×1080 → janela ----------

function fitStage(): void {
  const scale = Math.min(window.innerWidth / STAGE_WIDTH, window.innerHeight / STAGE_HEIGHT);
  const x = (window.innerWidth - STAGE_WIDTH * scale) / 2;
  const y = (window.innerHeight - STAGE_HEIGHT * scale) / 2;
  stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  const ratio = Math.max(1, Math.min(2, (window.devicePixelRatio || 1) * scale));
  for (const v of views) v.renderer.resize(v.canvas.offsetWidth, v.canvas.offsetHeight, ratio);
}

// ---------- participantes ----------

function buildParticipants(roster: readonly ParticipantProfile[]): void {
  participantsEl.replaceChildren();
  participantsEl.style.setProperty("--count", String(roster.length));
  views = roster.map((profile, index) => {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    const root = fragment.querySelector<HTMLElement>(".participant")!;
    root.style.setProperty("--accent", profile.accent);
    root.dataset.participant = profile.id;
    root.querySelector(".name")!.textContent = profile.name;
    const model = root.querySelector<HTMLElement>(".model")!;
    model.textContent = profile.provider;
    if (profile.simulated) {
      // Marcador obrigatório: um participante simulado nunca se passa por um modelo real (ADR 0009).
      const marker = document.createElement("span");
      marker.className = "sim-marker";
      marker.textContent = "simulação";
      model.append(marker);
    }
    const canvas = root.querySelector<HTMLCanvasElement>("canvas")!;
    participantsEl.append(fragment);

    const live = { mode: "silent" as SimulatedMode, floor: false };
    // PoC-0: nível sintético. No futuro: um LevelSource ligado ao áudio real do participante.
    const source = new SimulatedLevelSource(() => live.mode, index * 17 + 3);
    const renderer = new WaveformRenderer(canvas, { accent: profile.accent, source, emphasized: () => live.floor });
    return { profile, root, activity: root.querySelector<HTMLElement>(".activity")!, canvas, renderer, live };
  });
  fitStage();
}

// ---------- renderização a partir do snapshot ----------

function render(snapshot: SessionSnapshot): void {
  const key = snapshot.roster.map((p) => `${p.id}:${p.name}:${p.provider}:${p.simulated}:${p.accent}`).join("|");
  if (key !== rosterKey) {
    rosterKey = key;
    buildParticipants(snapshot.roster);
  }

  stage.dataset.phase = snapshot.phase;
  if (wordmark.textContent !== snapshot.showName) wordmark.textContent = snapshot.showName;
  phaseLabel.textContent = PHASE_LABEL[snapshot.phase];

  if (topicEl.textContent !== snapshot.topic) {
    topicEl.textContent = snapshot.topic;
    topicEl.dataset.size = snapshot.topic.length > 100 ? "s" : snapshot.topic.length > 56 ? "m" : "l";
  }

  const live = snapshot.phase === "running" && connection.status === "open";
  let spotView: ParticipantView | null = null;
  for (const view of views) {
    const activity = snapshot.activity[view.profile.id] ?? "idle";
    const isHost = view.profile.role === "host";
    view.root.dataset.activity = activity;
    view.live.floor = activity !== "idle" && snapshot.phase !== "ended";
    view.root.dataset.floor = String(view.live.floor);
    view.activity.textContent = snapshot.phase === "running" || snapshot.phase === "paused" ? activityLabel(activity, isHost) : "";
    view.live.mode = !live
      ? "silent"
      : activity === "speaking"
        ? "speaking"
        : activity === "thinking"
          ? "thinking"
          : activity === "awaited"
            ? "awaited"
            : "silent";
    if (view.live.floor) spotView = view;
  }

  if (spotView) {
    const x = participantsEl.offsetLeft + spotView.root.offsetLeft + spotView.root.offsetWidth / 2;
    stage.style.setProperty("--spot-x", `${x}px`);
    stage.style.setProperty("--spot-color", withAlpha(spotView.profile.accent, 0.11));
    stage.style.setProperty("--spot-opacity", "1");
  } else {
    stage.style.setProperty("--spot-opacity", "0");
  }

  renderCaption(snapshot);
}

function renderCaption(snapshot: SessionSnapshot): void {
  const u = snapshot.current;
  const floor = snapshot.floor;
  const showing =
    u !== null &&
    u.presentedText.length > 0 &&
    ((floor.kind === "ai" && floor.utteranceId === u.id && u.status === "speaking") ||
      (floor.kind === "awaitingHost" && floor.utteranceId === u.id));
  caption.dataset.visible = String(showing);
  if (!showing || !u) return;

  const speaker = snapshot.roster.find((p) => p.id === u.speakerId);
  const target = snapshot.roster.find((p) => p.id === u.addressee);
  captionWho.textContent = target ? `${speaker?.name ?? ""}  →  ${target.name}` : (speaker?.name ?? "");
  caption.style.setProperty("--accent", speaker?.accent ?? "");
  captionText.textContent = tail(u.presentedText, CAPTION_MAX_CHARS);
}

function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(text.length - max);
  const space = cut.indexOf(" ");
  return `…${space >= 0 ? cut.slice(space + 1) : cut}`;
}

function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return `rgba(236, 231, 222, ${alpha})`;
  return `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${alpha})`;
}

// ---------- laço de animação ----------

let lastTimerText = "";
function frame(time: number): void {
  const text = formatDuration(connection.elapsedMs());
  if (text !== lastTimerText) {
    timerEl.textContent = text;
    lastTimerText = text;
  }
  for (const v of views) v.renderer.draw(time, v.canvas.offsetWidth, v.canvas.offsetHeight);
  requestAnimationFrame(frame);
}

connection.onSnapshot(render);
connection.onStatus(() => {
  if (connection.snapshot) render(connection.snapshot);
});
window.addEventListener("resize", fitStage);
fitStage();
requestAnimationFrame(frame);
