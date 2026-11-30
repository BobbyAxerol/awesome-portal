/**
 * AI Native lane · S11 (S11-A1) bodies on the wave-2 samples (shared by the VS scenarios and `sc-s11.ts`).
 *
 * Bodies:
 *   - `drafts/samples/validation-latest.*` shape (S11-B1 BR-61): the latest
 *     record on a revision's exact bytes, built from the scenario's own
 *     validation (`AiNativeValidationLatestSchema`, zod-checked); a record on
 *     other bytes is only `other_bytes`.
 *   - `drafts/samples/draft-revision-contract.no-contract` (BR-60) re-keyed
 *     to the revision read.
 *   - S11-B4 evaluation scope / branch list and B4 usage totals: BUILT from
 *     the control-api zod (`AiNativeEvaluationScopeSchema`,
 *     `AiNativeBranchListSchema`, `AiNativeUsageTotalsSchema`), parsed in
 *     `stubs.ts` like every body served and received.
 * Nothing here runs a model, a QuantBT run, a parse or a gate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CONTRACTS } from "./paths";
import { now } from "./world";

const DRAFT_SAMPLES = join(CONTRACTS, "ai-native", "drafts", "samples");

/** The validation fields the latest read carries (a stored `AiNativeValidation`). */
export interface HeldValidation {
  validation_id: string;
  draft_id: string;
  revision_id: string;
  source_digest: string;
  outcome: string;
  created_at_utc_ms: number;
}

/** `GET authoring/validations?draft_id&revision_id` (BR-61) from the record a scenario holds (or none). */
export function latestValidationBody(draftId: string, revisionId: string, sourceDigest: string, record: HeldValidation | null): Record<string, unknown> {
  const own = record && record.revision_id === revisionId && record.source_digest === sourceDigest ? record : null;
  const other = record && own === null && record.source_digest !== sourceDigest
    ? { validation_id: record.validation_id, revision_id: record.revision_id, source_digest: record.source_digest, outcome: record.outcome, created_at_utc_ms: record.created_at_utc_ms }
    : null;
  const axis = own ? (own.outcome === "REGISTERED_BYTES" ? "PASS" : own.outcome === "PARSE_FAILED" ? "FAIL" : own.outcome) : other ? "STALE" : "NOT_CHECKED";
  return {
    schema_version: "ai_native.validation_latest.v1",
    draft_id: draftId,
    revision_id: revisionId,
    source_digest: sourceDigest,
    axis,
    validation: own,
    other_bytes: other,
    as_of_utc_ms: now(),
    etag: `"vl-${revisionId}-${own?.validation_id ?? other?.validation_id ?? "none"}"`,
  };
}

/** `GET drafts/{d}/revisions/{r}/contract` (BR-60): the B1 NO_CONTRACT sample re-keyed to the revision read. */
export function noContractBody(draftId: string, revisionId: string, sourceDigest: string): Record<string, unknown> {
  const sample = JSON.parse(readFileSync(join(DRAFT_SAMPLES, "draft-revision-contract.no-contract.json"), "utf8")) as Record<string, unknown>;
  return { ...sample, draft_id: draftId, revision_id: revisionId, source_digest: sourceDigest, etag: `"ctr-${revisionId}"` };
}
