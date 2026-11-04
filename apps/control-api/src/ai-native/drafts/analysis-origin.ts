/**
 * S11-B1 (BR-115, F7-15) · a draft whose origin is one terminal attempt of an
 * analysis (02 Path B `Draft a source from this`).
 *
 * `analysisLookupOver` adapts the S3 analysis service's own `get` (its
 * session-owner check, its neutral 404 and its refusal of internal preview
 * rows apply unchanged) into the drafts port; `analysisScaffold` renders the
 * first revision's bytes from the cited attempt: a docstring and comment
 * lines naming the analysis, the attempt, the digests and the definition
 * verbatim (the canonical JSON the job carried as its code). The lines of the
 * definition are the source mapping stored on the origin.
 *
 * What this never does: generate an entrypoint, an `ALPHA_CONTRACT`, a
 * parameter range or a default (the study is cited, the source is the
 * user's to write); copy an artifact value, a metric or a forward return into
 * the source; or cite an attempt that is not SUCCEEDED or PARTIAL.
 */

import { AiNativeError } from "../ai-native.error";
import { renderCode, type AiNativeAnalysisService } from "../analysis/analysis.service";
import type { AiNativeDraftAnalysisLookup, DraftAnalysisFacts } from "./drafts.ports";

/** Attempt states a draft may cite: the attempt produced its artifacts. */
export const ANALYSIS_ORIGIN_CITABLE = new Set(["SUCCEEDED", "PARTIAL"]);

/** One comment-safe line (no newline, no carriage return, bounded). */
function commentText(value: string, max = 400): string {
  return value.replace(/[\r\n]+/g, " ").slice(0, max);
}

/** The first revision's bytes and the 1-based lines that carry the cited definition. */
export function analysisScaffold(facts: DraftAnalysisFacts): { text: string; definition: { start_line: number; end_line: number } } {
  const head = [
    `"""Draft from analysis ${facts.analysis_id}, attempt ${facts.attempt.ordinal} (${facts.kind}, ${facts.definition_version}).`,
    "",
    "The analysis definition below is cited, not executed. Write ALPHA_CONTRACT and the",
    "entrypoint yourself: nothing in this file is a registered alpha or a QuantBT result.",
    '"""',
    "",
    `# analysis: ${facts.analysis_id} · attempt ${facts.attempt.ordinal} (${facts.attempt.attempt_id}) · ${facts.attempt.status}`,
    `# question: ${commentText(facts.question)}`,
    `# spec digest: ${facts.spec_digest}`,
    `# code digest: ${facts.code_digest}`,
    `# market context: ${facts.binding_ref ?? "none (formula over named series)"}`,
    ...facts.artifacts.slice(0, 16).map((artifact) => `# artifact: ${artifact.artifact_key} · ${artifact.kind} · ${artifact.state}${artifact.digest ? ` · ${artifact.digest}` : ""}`),
    "# definition (verbatim, canonical JSON):",
  ];
  const definition = `# ${facts.code_rendered ?? facts.definition_json}`;
  const lines = [...head, definition, ""];
  const definitionLine = head.length + 1;
  return { text: lines.join("\n"), definition: { start_line: definitionLine, end_line: definitionLine } };
}

/** The drafts port over the S3 analysis read; any refusal of that read is "not readable" (one answer). */
export function analysisLookupOver(analyses: Pick<AiNativeAnalysisService, "get">): AiNativeDraftAnalysisLookup {
  return {
    async attempt(scope, analysisId, attemptOrdinal) {
      let analysis: Awaited<ReturnType<AiNativeAnalysisService["get"]>>;
      try {
        analysis = await analyses.get({ actorUserId: scope.actorUserId, workspaceId: scope.workspaceId }, analysisId);
      } catch (error) {
        if (error instanceof AiNativeError && (error.status === 403 || error.status === 404)) return null;
        throw error;
      }
      const attempt = analysis.attempts.find((item) => item.ordinal === attemptOrdinal);
      if (!attempt) return null;
      const code = renderCode(analysis.spec);
      return {
        analysis_id: analysis.analysis_id,
        session_id: analysis.session_id,
        kind: analysis.spec.kind,
        definition_version: analysis.code.definition_version,
        question: analysis.spec.question,
        spec_digest: analysis.spec_digest,
        code_digest: analysis.code.digest,
        code_rendered: analysis.code.rendered ?? null,
        definition_json: code.rendered,
        binding_ref: analysis.spec.inputs.binding_ref,
        attempt: { attempt_id: attempt.attempt_id, ordinal: attempt.ordinal, status: attempt.status },
        artifacts: analysis.artifacts.filter((artifact) => artifact.attempt_id === attempt.attempt_id)
          .map((artifact) => ({ artifact_key: artifact.artifact_key, kind: artifact.kind, state: artifact.state, digest: artifact.digest })),
      };
    },
  };
}
