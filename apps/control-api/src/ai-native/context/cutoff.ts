/**
 * S11-B4 (BR-112, F6-13) · the causal cutoff rule and the evaluation scope.
 *
 * One rule for every path that reads bars or labels for a causal task: a bar
 * is admissible when `t_open + interval ≤ cutoff` (the bar has closed by the
 * cutoff, so nothing straddling it leaks). The TypeScript episode engine
 * already applies it; S11-C1 (F15-01): the analysis worker now applies it
 * too (`episodes.py` `label_allowed`), so the job carries the binding cutoff
 * unchanged and `workerLabelCutoff` is no longer sent.
 *
 * A causal task is an AUTHORING task (the existing narrowing of
 * `labels_allowed`). In a session whose evaluation scope is CAUSAL (no
 * revision, or the latest revision says so) a causal task that asks for a
 * bar or a label past the binding's cutoff is refused typed
 * (`AI_NATIVE_ANALYSIS_CUTOFF_REFUSED`, with the facts) at the gateway and in
 * the service. A user switches the session to RETROSPECTIVE through an
 * explicit, versioned action; exposure is never deleted and a branch of a
 * RETROSPECTIVE session starts RETROSPECTIVE.
 *
 * What this never does: infer a cutoff the binding does not carry, use one
 * signal rule (such as `close[:-1]`) for every route, or let a scope switch
 * reset an exposure.
 */

import { AiNativeError } from "../ai-native.error";
import type { EvaluationScopeRow, TaskKind } from "../session.store";

/** The one cutoff rule, as every carrier names it (refusal facts, scope read, current task data). */
export const AI_NATIVE_CUTOFF_RULE = "T_OPEN_PLUS_INTERVAL_LE_CUTOFF" as const;

export type EvaluationScopeMode = "CAUSAL" | "RETROSPECTIVE";

/** Task kinds whose reads are causal (labels narrowed, cutoff enforced). */
export const CAUSAL_TASK_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>(["AUTHORING"]);

/** Scope revisions a read considers (newest first; the latest decides). */
export const EVALUATION_SCOPE_READ_LIMIT = 20;

/** A bar is admissible under a cutoff when it has closed by it; no cutoff admits every bar. */
export function barAdmissible(tOpenUtcMs: number, intervalMs: number, cutoffUtcMs: number | null): boolean {
  return cutoffUtcMs === null || tOpenUtcMs + intervalMs <= cutoffUtcMs;
}

/**
 * The label bound a worker that compares the forward bar's open time would
 * need for `t_open + interval ≤ cutoff` (null stays null). S11-C1 (F15-01):
 * kept for that equivalence only; the worker applies the rule itself.
 */
export function workerLabelCutoff(cutoffUtcMs: number | null, intervalMs: number | null): number | null {
  if (cutoffUtcMs === null || intervalMs === null) return cutoffUtcMs;
  return Math.max(0, cutoffUtcMs - intervalMs);
}

export interface EffectiveScope {
  mode: EvaluationScopeMode;
  /** The latest revision, null while the session has none (CAUSAL by default). */
  scope_id: string | null;
  seq: number;
  inherited_from_branch_id: string | null;
}

/** The scope a session is in: its latest revision, else CAUSAL. */
export function effectiveScope(rows: readonly EvaluationScopeRow[]): EffectiveScope {
  const latest = [...rows].sort((left, right) => right.seq - left.seq)[0];
  return latest
    ? { mode: latest.mode, scope_id: latest.scope_id, seq: latest.seq, inherited_from_branch_id: latest.inherited_from_branch_id }
    : { mode: "CAUSAL", scope_id: null, seq: 0, inherited_from_branch_id: null };
}

/** The facts a cutoff refusal carries (typed, never a value of a bar). */
export interface CutoffRefusalFacts {
  rule: typeof AI_NATIVE_CUTOFF_RULE;
  task_kind: TaskKind;
  scope_mode: "CAUSAL";
  scope_id: string | null;
  binding_ref: string;
  cutoff_utc_ms: number;
  interval_ms: number;
  /** The end of the requested bar window (exclusive); a bar opening at end − interval closes at end. */
  requested_end_utc_ms: number | null;
  /** A spec cutoff later than the binding's (labels past the cutoff). */
  requested_cutoff_utc_ms: number | null;
}

export interface CutoffCheckInput {
  taskKind: TaskKind | null;
  scope: EffectiveScope;
  bindingRef: string;
  cutoffUtcMs: number | null;
  intervalMs: number;
  /** Requested bar window [start, end); end null when the request reads no bar. */
  windowStartUtcMs: number | null;
  windowEndUtcMs: number | null;
  requestedCutoffUtcMs: number | null;
}

/** Null when the request is admissible; else the facts of the refusal. Pure. */
export function causalCutoffRefusal(input: CutoffCheckInput): CutoffRefusalFacts | null {
  if (input.taskKind === null || !CAUSAL_TASK_KINDS.has(input.taskKind) || input.scope.mode !== "CAUSAL" || input.cutoffUtcMs === null) return null;
  const pastWindow = input.windowEndUtcMs !== null && input.windowStartUtcMs !== null && input.windowEndUtcMs > input.windowStartUtcMs
    && !barAdmissible(input.windowEndUtcMs - input.intervalMs, input.intervalMs, input.cutoffUtcMs);
  const pastLabels = input.requestedCutoffUtcMs !== null && input.requestedCutoffUtcMs > input.cutoffUtcMs;
  if (!pastWindow && !pastLabels) return null;
  return {
    rule: AI_NATIVE_CUTOFF_RULE,
    task_kind: input.taskKind,
    scope_mode: "CAUSAL",
    scope_id: input.scope.scope_id,
    binding_ref: input.bindingRef,
    cutoff_utc_ms: input.cutoffUtcMs,
    interval_ms: input.intervalMs,
    requested_end_utc_ms: pastWindow ? input.windowEndUtcMs : null,
    requested_cutoff_utc_ms: pastLabels ? input.requestedCutoffUtcMs : null,
  };
}

/**
 * S12-P16 (F29): the cutoff a task's context answers to: the earliest bound
 * cutoff of its pinned MARKET bindings, null when none binds one. A pinned
 * binding that cannot be read counts as cutoff 0 (fail closed, as the label
 * gate of the analysis ingest does).
 */
export function pinnedCutoffUtcMs(marketRefs: readonly string[], rows: ReadonlyArray<{ binding_ref: string; cutoff_utc_ms: number | null }>): number | null {
  let earliest: number | null = null;
  for (const ref of marketRefs) {
    const row = rows.find((item) => item.binding_ref === ref);
    const cutoff = row ? row.cutoff_utc_ms : 0;
    if (cutoff !== null && (earliest === null || cutoff < earliest)) earliest = cutoff;
  }
  return earliest;
}

/** The bar window a scan or page asks for: [start, min(range end, start + bars × interval)). */
export function requestedWindow(range: { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number }, intervalMs: number, startUtcMs: number, bars: number): { start: number; end: number } {
  return { start: startUtcMs, end: Math.min(range.end_exclusive_utc_ms, startUtcMs + bars * intervalMs) };
}

/** DI token of the evaluation scope reader the analysis service takes optionally (absent → every session CAUSAL). */
export const AI_NATIVE_EVALUATION_SCOPE = Symbol("AI_NATIVE_EVALUATION_SCOPE");

export interface AiNativeEvaluationScopeReader {
  effectiveScope(actor: { actorUserId: string; workspaceId: string }, sessionId: string): Promise<EffectiveScope>;
}

/** 409 `AI_NATIVE_ANALYSIS_CUTOFF_REFUSED`: nothing was read, queued or charged; switching the scope is the user's explicit action. */
export class AiNativeCutoffRefused extends AiNativeError {
  constructor(readonly facts: CutoffRefusalFacts) {
    super("AI_NATIVE_ANALYSIS_CUTOFF_REFUSED",
      `A causal ${facts.task_kind} task reads only bars with t_open + interval ≤ ${facts.cutoff_utc_ms}; nothing was read. Switch the session to retrospective to read past the cutoff.`,
      409);
    this.name = "AiNativeCutoffRefused";
  }
}
