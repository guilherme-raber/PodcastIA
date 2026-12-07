import { createSimulatedMind } from "../../src/core/participants/simulated/simulatedMind.ts";
import { createSimulatedVoice } from "../../src/core/participants/simulated/simulatedVoice.ts";
import { Orchestrator } from "../../src/core/orchestrator/orchestrator.ts";
import { DEFAULT_ROSTER } from "../../src/core/participants/roster.ts";
import type { AiAgent } from "../../src/core/participants/contracts.ts";
import { seededRandom } from "../../src/core/random.ts";
import { invariantViolations } from "../../src/core/session/invariants.ts";
import type { SessionSnapshot } from "../../src/core/session/snapshot.ts";
import { ManualClock } from "./manualClock.ts";

export function createTestOrchestrator(options: { seed?: number; askHostProbability?: number } = {}) {
  const clock = new ManualClock();
  const random = seededRandom(options.seed ?? 42);
  const agents: Record<string, AiAgent> = {};
  for (const p of DEFAULT_ROSTER) {
    if (p.role !== "ai") continue;
    agents[p.id] = {
      mind: createSimulatedMind({
        clock,
        random,
        timing: { askHostProbability: options.askHostProbability ?? 0 },
      }),
      voice: createSimulatedVoice({ clock }),
    };
  }
  const orchestrator = new Orchestrator({ roster: DEFAULT_ROSTER, agents, clock, random });
  const snapshots: SessionSnapshot[] = [];
  const violations: string[] = [];
  orchestrator.subscribe((s) => {
    snapshots.push(s);
    violations.push(...invariantViolations(orchestrator.state));
  });
  return { clock, orchestrator, snapshots, violations };
}

export function mustOk(result: { ok: boolean; message?: string }): void {
  if (!result.ok) throw new Error(`Comando rejeitado: ${result.message}`);
}
