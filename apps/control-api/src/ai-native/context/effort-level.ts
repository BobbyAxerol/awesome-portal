/**
 * S11-F1 · the effort level of a session snapshot (hi-fi Context `level`;
 * guide §2.3 "six levels, not six steps"), derived only from stored facts.
 *
 * - `effortLevelOf` (pure): the latest task's kind decides E0 / E1 / E2,
 *   because the gateway's `task_kinds` enforcement (F14-02) bounds what a task
 *   of that kind can do; an EXPERIMENT task reads the head plan kind of the
 *   selected experiment (probe E3, batch E4). No task → `NO_TASK`; an
 *   EXPERIMENT task without a stored plan → `PLAN_NOT_STORED`.
 * - `AiNativeEffortPlanReader`: the head plan kind of one experiment of the
 *   session, scope-only through the experiments store (membership checked
 *   there); any absence is null, never a default.
 *
 * What it never does: guess a level from text or a model answer, derive E5
 * (no protocol run is stored), call upstream, or write.
 */

import { Inject, Injectable } from "@nestjs/common";

import { isBatchSpec } from "../experiments/batch.logic";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore } from "../experiments/experiments.store";
import type { AiNativeEffortLevel } from "../session.contract";
import type { TaskKind } from "../session.store";

/** DI token of the plan-kind reader the session snapshot takes optionally (absent → no plan level). */
export const AI_NATIVE_EFFORT_PLAN = Symbol("AI_NATIVE_EFFORT_PLAN");

export interface AiNativeEffortPlanPort {
  /** The head plan revision of one experiment of the session and its kind, or null when none is stored or readable. */
  planKind(actor: { actorUserId: string; workspaceId: string }, sessionId: string, experimentId: string): Promise<{ plan_revision_id: string; kind: "PROBE" | "BATCH" } | null>;
}

const TASK_LEVELS: Readonly<Record<Exclude<TaskKind, "EXPERIMENT">, Pick<AiNativeEffortLevel, "level" | "label">>> = {
  CHAT: { level: "E0", label: "read-back" },
  REVIEW: { level: "E0", label: "read-back" },
  ANALYSIS: { level: "E1", label: "exploratory analysis" },
  AUTHORING: { level: "E2", label: "semantics check" },
};

export function effortLevelOf(input: {
  task: { task_id: string; kind: TaskKind } | null;
  plan: { plan_revision_id: string; kind: "PROBE" | "BATCH" } | null;
}): AiNativeEffortLevel {
  const absent = (absence: "NO_TASK" | "PLAN_NOT_STORED"): AiNativeEffortLevel => ({
    level: null, label: null, source: null, task_id: input.task?.task_id ?? null, task_kind: input.task?.kind ?? null, plan_revision_id: null, absence,
  });
  if (input.task === null) return absent("NO_TASK");
  if (input.task.kind !== "EXPERIMENT") {
    return { ...TASK_LEVELS[input.task.kind], source: "TASK_KIND", task_id: input.task.task_id, task_kind: input.task.kind, plan_revision_id: null, absence: null };
  }
  if (input.plan === null) return absent("PLAN_NOT_STORED");
  return {
    level: input.plan.kind === "BATCH" ? "E4" : "E3",
    label: input.plan.kind === "BATCH" ? "mini batch" : "QuantBT probe",
    source: "PLAN_KIND",
    task_id: input.task.task_id,
    task_kind: "EXPERIMENT",
    plan_revision_id: input.plan.plan_revision_id,
    absence: null,
  };
}

@Injectable()
export class AiNativeEffortPlanReader implements AiNativeEffortPlanPort {
  constructor(@Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly experiments: AiNativeExperimentsStore) {}

  async planKind(actor: { actorUserId: string; workspaceId: string }, sessionId: string, experimentId: string) {
    try {
      return await this.experiments.withActor(actor, "read", async (tx) => {
        const experiment = await tx.getExperiment(experimentId);
        if (!experiment || experiment.workspace_id !== actor.workspaceId || experiment.session_id !== sessionId) return null;
        const head = await tx.headPlanRevision(experimentId);
        if (!head) return null;
        return { plan_revision_id: head.plan_revision_id, kind: isBatchSpec(head.spec) ? "BATCH" as const : "PROBE" as const };
      });
    } catch {
      // A refused or failed read is an absence on the snapshot (it never fails the snapshot).
      return null;
    }
  }
}
