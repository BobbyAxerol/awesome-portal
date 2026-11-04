/**
 * S11-B1 fixtures: the per-revision contract read (BR-60), the cold-entry
 * read (BR-49) and the latest validation read (BR-61) as the control-api
 * publishes them (`ai_native.draft_revision_contract.v1`,
 * `ai_native.draft_cold_entry.v1`, `ai_native.validation_latest.v1`).
 */
import type { AiNativeDraftColdEntry, AiNativeDraftContractParameter, AiNativeDraftRevisionContract, AiNativeValidation, AiNativeValidationLatest } from "../api/types";
import { affordance, DFT, DR, PV, S4_SOURCE_CANDIDATE, sha } from "./fixtures";

export function rangeParameter(name: string, low: number, high: number, patch: Partial<AiNativeDraftContractParameter> = {}): AiNativeDraftContractParameter {
  return {
    name,
    declaration: { kind: "int_range", low, high, step: 1 },
    role: "RANGE",
    fixed: null,
    default: { state: "NOT_DECLARED" },
    suggested: null,
    user_selected: null,
    span: { start_line: 1, end_line: 1 },
    ...patch,
  };
}

export const NOTIONAL: AiNativeDraftContractParameter = {
  name: "notional",
  declaration: { kind: "fixed", value: 1000 },
  role: "FIXED",
  fixed: { value: 1000 },
  default: { state: "NOT_DECLARED" },
  suggested: null,
  user_selected: null,
  span: { start_line: 1, end_line: 1 },
};

export const GATE: AiNativeDraftContractParameter = {
  name: "gate",
  declaration: { kind: "float_range", low: "0.001", high: "0.02", step: "0.001" },
  role: "RANGE",
  fixed: null,
  default: { state: "NOT_DECLARED" },
  suggested: null,
  user_selected: null,
  span: { start_line: 1, end_line: 1 },
};

/** The contract read of a revision: PARSED / VALID with the given parameters, spans located by the AI Native parse. */
export function contractDoc(parameters: AiNativeDraftContractParameter[], patch: Partial<AiNativeDraftRevisionContract> = {}, text = S4_SOURCE_CANDIDATE, revision = DR(2)): AiNativeDraftRevisionContract {
  return {
    schema_version: "ai_native.draft_revision_contract.v1",
    draft_id: DFT,
    revision_id: revision,
    source_digest: sha(text),
    parse: { state: "PARSED", reason_code: null, message: null, line: null },
    version_label: "1.1.0",
    declaration: {
      state: "VALID",
      reason: null,
      schema_version: "research.alpha-source.v1",
      entrypoint: "generate_signals",
      timeframes: ["1h"],
      required_columns: ["close"],
      warmup_bars: 48,
      seed_required: false,
    },
    parameters,
    required_pins: parameters.map((parameter) => parameter.name),
    pins_source: "PREVIEWS",
    spans: { contract: { start_line: 1, end_line: 1 }, keys: { parameter_space: { start_line: 1, end_line: 1 } }, entrypoint: { start_line: 3, end_line: 7 }, located_by: "AI_NATIVE_PARSE" },
    as_of_utc_ms: 1760000700000,
    etag: `"contract-${revision}"`,
    ...patch,
  };
}

/** The four parameters the S4 fixture previews pin (`fast 12 · slow 48 · gate 0.006 · notional 1000`). */
export function s4Parameters(): AiNativeDraftContractParameter[] {
  return [rangeParameter("fast", 5, 20), rangeParameter("slow", 30, 120), GATE, NOTIONAL];
}

export function coldEntryDoc(patch: Partial<AiNativeDraftColdEntry> = {}): AiNativeDraftColdEntry {
  return {
    schema_version: "ai_native.draft_cold_entry.v1",
    workspace_id: "ws1",
    available_actions: [
      affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED", context_revision: 0, navigation_target: { target_key: "alpha_import", ref: null } }),
      affordance({ action_id: "drafts.create", effect_class: "APPLY_WORKSPACE", context_revision: 0 }),
    ],
    as_of_utc_ms: 1760000700000,
    etag: '"cold-1"',
    ...patch,
  };
}

export function latestDoc(validation: AiNativeValidation | null, patch: Partial<AiNativeValidationLatest> = {}, text = S4_SOURCE_CANDIDATE, revision = DR(2)): AiNativeValidationLatest {
  return {
    schema_version: "ai_native.validation_latest.v1",
    draft_id: DFT,
    revision_id: revision,
    source_digest: sha(text),
    axis: validation === null ? "NOT_CHECKED" : validation.outcome === "PASS" ? "PASS" : "FAIL",
    validation,
    other_bytes: null,
    as_of_utc_ms: 1760000700000,
    etag: `"latest-${revision}"`,
    ...patch,
  };
}

/** A user selection read from a preview of these bytes. */
export function userSelected(value: number, n = 1): AiNativeDraftContractParameter["user_selected"] {
  return { value, preview_id: PV(n) };
}
