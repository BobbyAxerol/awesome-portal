/**
 * AI Native Loop — the experiment's full verification, one line (A3 W2D, A3 §7.1, §7.6).
 *
 * The snapshot's experiment axis names the newest run recorded as the full verification of the experiment's probe
 * (`axes.experiment.full_verification`): the run, the probe run it is a CLONE_OF, the plan revision whose command linked
 * the probe, the declared protocol and the lane it is read in, verbatim. Its evidence comes only from persisted read
 * receipts of that run and lane, so a run still running, or never read, says so in words; nothing here reads the run,
 * computes a metric or calls a walk-forward result OOS.
 */

import type { AiNativeExperimentFullVerificationAxis } from "../api/types";

const EVIDENCE_WORDS: Record<AiNativeExperimentFullVerificationAxis["evidence"], string> = {
  UNBOUND: "no run bound",
  NOT_OBSERVED: "evidence not read yet · a running run has none · read it in Research or pin the run here",
  PENDING: "evidence pending · the run has not published it yet",
  AVAILABLE: "evidence read",
  PARTIAL: "evidence partly read",
  UNAVAILABLE_IN_LANE: "evidence not available in this lane",
  ABSENT: "evidence absent",
};

/** The line, in the server's ids and words; the revision of an evidence read when one is persisted. */
export function fullVerificationWords(axis: AiNativeExperimentFullVerificationAxis): string {
  const { protocol } = axis;
  const declared = `${protocol.protocol} × ${protocol.optimization_mode} × ${protocol.optimization_schedule}${protocol.execution_profile_id ? ` (${protocol.execution_profile_id})` : ""}`;
  const evidence = `${EVIDENCE_WORDS[axis.evidence]}${axis.evidence_revision ? ` · revision ${axis.evidence_revision}` : ""}`;
  return `full verification of this experiment · run ${axis.run_id} · CLONE_OF probe run ${axis.parent_run_id} · plan revision ${axis.plan_revision_id} · ${declared} · lane ${axis.lane} · ${evidence}`;
}

/** Nothing when no verification is recorded, unless `none` says what to print then (a typed absence, never a blank). */
export function FullVerificationLine({ axis, none = null }: { axis: AiNativeExperimentFullVerificationAxis | null | undefined; none?: string | null }) {
  if (!axis) {
    return none ? <p className="an-note mono" data-full-verification="NONE">{none}</p> : null;
  }
  return (
    <p className="an-note mono" role="status" data-full-verification={axis.evidence} data-full-verification-run={axis.run_id}>
      {fullVerificationWords(axis)}
    </p>
  );
}
