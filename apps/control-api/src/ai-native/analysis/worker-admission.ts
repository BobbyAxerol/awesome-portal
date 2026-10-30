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

/*
 * S12-P14 (DX-371, A2 QE-T079) · the result must be the job's: a result that admits anything (artifacts or an episode
 * set) is refused FAILED `WORKER_RESULT_MISMATCH` when the reported package is not the worker of the job's subject, or
 * (an analysis job) its code digest is not the analysis's, or its job digest is not the digest of the job document
 * staged for that attempt. A preview reports its candidate's source digest as code digest, which the staged job
 * carries, so the job digest covers it. Nothing it reported is admitted; its tails, usage and reproducibility stay
 * on the attempt so the mismatch is visible.
 */

/** The typed reason of a result that is not the job's (an `AiNativeReasonCode`, no contract change). */
export const WORKER_RESULT_MISMATCH = "WORKER_RESULT_MISMATCH";

/** The packages that answer an analysis job: the module name the worker reports and its distribution name (one package). */
export const ANALYSIS_WORKER_PACKAGES: ReadonlySet<string> = new Set(["ai_native_analysis", "ai-native-analysis-py"]);
/** The package that answers a preview job (`ALPHA_PREVIEW` rows, subject `ai_native.preview.v1`). */
export const PREVIEW_WORKER_PACKAGES: ReadonlySet<string> = new Set(["ai_native_preview"]);

/** What the attempt's job was: its kind, the analysis row's code digest and the staged job's digest (null = none staged, in-memory harness). */
export interface ExpectedJob { kind: string; codeDigest: string; jobDigest: string | null }

/** Why the result is not the job's, or null. */
export function resultMismatch(result: AiNativeAnalysisResultIngest, expected: ExpectedJob): string | null {
  const reproducibility = result.reproducibility;
  if (reproducibility === null || (result.artifacts.length === 0 && result.episode_set === null)) return null;
  const preview = expected.kind === "ALPHA_PREVIEW";
  if (!(preview ? PREVIEW_WORKER_PACKAGES : ANALYSIS_WORKER_PACKAGES).has(reproducibility.worker_package)) {
    return `package ${reproducibility.worker_package} is not the ${preview ? "preview" : "analysis"} worker`;
  }
  if (!preview && reproducibility.code_digest !== expected.codeDigest) return `code digest ${reproducibility.code_digest} is not the analysis's ${expected.codeDigest}`;
  if (expected.jobDigest !== null && reproducibility.job_digest !== expected.jobDigest) return `job digest ${reproducibility.job_digest} is not the staged job's ${expected.jobDigest}`;
  return null;
}

/** The result the ingest records instead: FAILED (CANCELLED kept) with nothing admitted. */
export function mismatchedWorkerResult(result: AiNativeAnalysisResultIngest, why: string): AiNativeAnalysisResultIngest {
  if (result.status === "CANCELLED") return { ...result, artifacts: [], episode_set: null };
  const reported = `${result.status}${result.terminal_reason ? ` (${result.terminal_reason})` : ""}`;
  const detail = `The result is not this job's: ${why}. Reported ${reported}; no artifact or label was stored. Rerun on a current worker.`;
  return {
    ...result,
    status: "FAILED",
    terminal_reason: WORKER_RESULT_MISMATCH,
    artifacts: [],
    episode_set: null,
    failure: { code: WORKER_RESULT_MISMATCH, detail: detail.slice(0, 500) },
  };
}
