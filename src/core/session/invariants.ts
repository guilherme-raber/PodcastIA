import { findUtterance, isActiveStatus, type SessionState } from "./types.ts";

/**
 * Invariantes da sessão. Devolve a lista de violações (vazia = estado válido).
 * Usado nos testes a cada transição.
 */
export function invariantViolations(state: SessionState): string[] {
  const problems: string[] = [];
  const active = state.utterances.filter((u) => isActiveStatus(u.status));

  if (active.length > 1) problems.push(`Mais de uma fala ativa: ${active.map((u) => u.id).join(", ")}`);

  const floor = state.floor;
  if (state.phase === "idle" || state.phase === "ended") {
    if (floor.kind !== "open") problems.push(`Fase ${state.phase} com a palavra em ${floor.kind}`);
    if (active.length > 0) problems.push(`Fase ${state.phase} com fala ativa`);
  }
  if (state.phase === "idle" && state.utterances.length > 0) problems.push("Fase idle com transcrição");

  if (floor.kind === "ai" || floor.kind === "host") {
    const u = findUtterance(state, floor.utteranceId);
    if (!u) problems.push(`Palavra aponta para fala inexistente ${floor.utteranceId}`);
    else if (!isActiveStatus(u.status)) problems.push(`Palavra aponta para fala não ativa ${u.id} (${u.status})`);
    if (floor.kind === "ai" && u && u.speakerId !== floor.participantId) problems.push("Autor da fala diverge da palavra");
  } else if (active.length > 0) {
    problems.push(`Palavra ${floor.kind} mas há fala ativa ${active[0]?.id}`);
  }

  for (const u of state.utterances) {
    if (u.status === "completed" && u.presentedText !== u.generatedSegments.join(" ")) {
      problems.push(`Fala concluída ${u.id} com texto apresentado diferente do gerado`);
    }
    if (u.status === "cancelled" && u.presentedText.length > 0) problems.push(`Fala cancelada ${u.id} com texto apresentado`);
    if (!u.generatedSegments.join(" ").startsWith(u.presentedText)) {
      problems.push(`Fala ${u.id} apresentou algo que não foi gerado`);
    }
  }

  if (state.phase === "running" && state.timer.runningSince === null) problems.push("Em andamento com cronômetro parado");
  if (state.phase !== "running" && state.timer.runningSince !== null) problems.push("Cronômetro correndo fora de running");
  return problems;
}
