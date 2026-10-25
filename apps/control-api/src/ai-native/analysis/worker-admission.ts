/**
 * S11-K4 (K1 leftover, DX-S11-K4-1) · which worker results the ingest admits
 * for a label-gated job with a cutoff.
 *
 * `ai-native-analysis-py` 0.1.0 (the S10 worker, reported as
 * `reproducibility.worker_package = "ai_native_analysis"`) labelled an event
 * whose forward bar OPENS at or before the cutoff; the shared episodes.v1 /
 * event_study.v1 rule is `t_open + interval_ms <= cutoff` (TS engine, DX-98),
 * which the worker follows from 0.1.1 (S11-C1 fix, S11-K1 version bump). In
 * a mixed deployment a 0.1.0 worker can still answer a job, so its result for
 * an EPISODES / EVENT_STUDY analysis with labels allowed and a cutoff ends
 * the attempt FAILED `WORKER_VERSION_UNSUPPORTED`: no artifact is admitted,
 * no episode set (no label) is stored, the worker's usage, coverage, tails
 * and reproducibility stay on the attempt so the version is visible. A
 * CANCELLED report keeps its status and reason (a cancel is the user's), with
 * nothing admitted either.
 *
 * Unaffected: results from 0.1.1 and later, any other package, kinds without
 * labels (CANDLE_FEATURES, FORMULA), jobs with labels off, jobs without a
 * cutoff. Pure: no store, no clock.
 */

import type { AiNativeAnalysisKind, AiNativeAnalysisReproducibility } from "../session.contract";
import type { AiNativeAnalysisResultIngest } from "./analysis.contract";

/** The typed reason of the refused attempt (an `AiNativeReasonCode`, so no contract change). */
export const WORKER_VERSION_UNSUPPORTED = "WORKER_VERSION_UNSUPPORTED";

/** The first worker version that applies the shared label cutoff rule. */
export const LABEL_CUTOFF_FIXED_IN = "0.1.1";

/** The worker builds that label past the cutoff: the module name the worker reports and its distribution name (one package). */
export const LABEL_CUTOFF_NONCONFORMING_WORKERS: readonly { worker_package: string; worker_version: string }[] = Object.freeze([
  { worker_package: "ai_native_analysis", worker_version: "0.1.0" },
  { worker_package: "ai-native-analysis-py", worker_version: "0.1.0" },
]);

/** The analysis kinds whose labels the cutoff gates (forward returns of episodes and event-study paths). */
export const LABEL_CUTOFF_KINDS: ReadonlySet<AiNativeAnalysisKind> = new Set<AiNativeAnalysisKind>(["EPISODES", "EVENT_STUDY"]);

/** True when the job's labels are cutoff-gated: a labelled kind, labels allowed and an effective cutoff. */
export function labelCutoffGated(kind: AiNativeAnalysisKind, labelsAllowed: boolean, cutoffUtcMs: number | null): boolean {
  return LABEL_CUTOFF_KINDS.has(kind) && labelsAllowed && cutoffUtcMs !== null;
}

/** True when the reported worker build predates the label cutoff fix. */
export function nonconformingWorker(reproducibility: AiNativeAnalysisReproducibility | null): boolean {
  return reproducibility !== null && LABEL_CUTOFF_NONCONFORMING_WORKERS.some((item) =>
    item.worker_package === reproducibility.worker_package && item.worker_version === reproducibility.worker_version);
}

/** The result the ingest records instead: FAILED (CANCELLED kept) with nothing admitted. */
export function refusedWorkerResult(result: AiNativeAnalysisResultIngest, kind: AiNativeAnalysisKind): AiNativeAnalysisResultIngest {
  const worker = `${result.reproducibility?.worker_package ?? "worker"}@${result.reproducibility?.worker_version ?? "unknown"}`;
  const reported = `${result.status}${result.terminal_reason ? ` (${result.terminal_reason})` : ""}`;
  const detail = `${worker} predates the label cutoff fix (${LABEL_CUTOFF_FIXED_IN}); a label-gated ${kind} result with a cutoff is not admitted from it. `
    + `Reported ${reported}; no artifact or label was stored. Rerun on a current worker.`;
  if (result.status === "CANCELLED") return { ...result, artifacts: [], episode_set: null };
  return {
    ...result,
    status: "FAILED",
    terminal_reason: WORKER_VERSION_UNSUPPORTED,
    artifacts: [],
    episode_set: null,
    failure: { code: WORKER_VERSION_UNSUPPORTED, detail: detail.slice(0, 500) },
  };
}
