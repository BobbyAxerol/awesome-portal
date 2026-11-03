/**
 * S11-B1 (F7-03) · the pure S4-B2 authoring affordances (`preview.request`,
 * `authoring.validate`, `alpha.register_draft`), moved verbatim out of
 * `authoring.axis.ts` so the snapshot (UI path) and the agent path's
 * prerequisites read (`AiNativeValidationService.prerequisites`, tool
 * `authoring.read_validation`) compute the very same gates without an import
 * cycle (`authoring.axis.ts` re-exports them unchanged).
 *
 * What it never does: read storage, enable a registration without a passing,
 * unexpired check of the head bytes, or offer the agent a Portal action.
 */

import type { AiNativeActionAffordance, AiNativeDraftValidationAxis, AiNativeSessionMode } from "../session.contract";
import { sourceDigest } from "../drafts/drafts.logic";

const EMPTY_SOURCE_DIGEST = sourceDigest("");

export interface AuthoringAffordanceInput {
  contextRevision: number;
  previewEnabled: boolean;
  authoringEnabled: boolean;
  mode: AiNativeSessionMode | null;
  draft: {
    draft_id: string; head_revision_id: string; head_digest: string; owned: boolean; registered_alpha_version_id: string | null;
    /** A3: these bytes are registered, by another draft of the workspace. */
    registered_elsewhere?: { alpha_version_id: string; draft_id: string | null } | null;
  } | null;
  marketPinned: boolean;
  /** The current TARGET preview when it shows the head (`CHART_CURRENT`). */
  chartCurrentPreviewId: string | null;
  /** `draft_id`: the draft whose check this is; a check is looked up by bytes, so it may be another draft's (A3). */
  validation: { axis: AiNativeDraftValidationAxis; validation_id: string | null; gate_receipt_id: string | null; statement: string | null; draft_id?: string | null };
}

type Gate = { enabled: true; reason_code: "AI_NATIVE_REASON_NONE" } | { enabled: false; reason_code: AiNativeActionAffordance["reason_code"]; reason_detail?: string };

/** The three S4-B2 rows (pure; exported for tests). */
export function authoringAffordances(input: AuthoringAffordanceInput): AiNativeActionAffordance[] {
  const none: Gate = { enabled: true, reason_code: "AI_NATIVE_REASON_NONE" };
  const off = (reason_code: AiNativeActionAffordance["reason_code"], reason_detail?: string): Gate =>
    ({ enabled: false, reason_code, ...(reason_detail ? { reason_detail: reason_detail.slice(0, 240) } : {}) });
  const base = { context_revision: input.contextRevision, cost_summary: null, navigation_target: null };
  const draft = input.draft;
  const empty = draft !== null && draft.head_digest === EMPTY_SOURCE_DIGEST;
  const rows: AiNativeActionAffordance[] = [];
  if (input.previewEnabled) {
    const gate = draft === null ? off("AI_NATIVE_REASON_NO_DRAFT")
      : empty ? off("AI_NATIVE_REASON_SOURCE_EMPTY", "no source · nothing bound to redraw")
        : input.mode === "ASK" ? off("AI_NATIVE_REASON_NOT_IN_PHASE", "ASK_MODE · Ask never edits · switch to Build")
          : !input.marketPinned ? off("AI_NATIVE_REASON_NO_MARKET_BINDING", "pin a VENUE or FIXTURE market context first")
            : input.chartCurrentPreviewId !== null ? off("AI_NATIVE_REASON_NOT_IN_PHASE", `CHART_CURRENT · chart already shows ${input.chartCurrentPreviewId}`)
              : none;
    rows.push({ ...base, action_id: "preview.request", target_ref: draft?.draft_id ?? null, ...gate, approval_requirement: "NONE", effect_class: "PREVIEW_CANDIDATE",
      required_inputs: ["draft_id", "target", "mode", "pins", "binding_ref", "window", "idempotency_key"] });
  }
  if (input.authoringEnabled) {
    const v = input.validation;
    const checkGate = draft === null ? off("AI_NATIVE_REASON_NO_DRAFT")
      : empty ? off("AI_NATIVE_REASON_SOURCE_EMPTY", "no source · nothing to check")
        : draft.registered_alpha_version_id !== null ? off("AI_NATIVE_REASON_HEAD_REGISTERED", `registered bytes · ${draft.registered_alpha_version_id} · read-only`)
          : (v.axis === "PASS" || v.axis === "FAIL") && v.validation_id !== null
            ? off("AI_NATIVE_REASON_NOT_IN_PHASE", `already checked · ${v.gate_receipt_id ?? v.validation_id} on these bytes`)
            : none;
    rows.push({ ...base, action_id: "authoring.validate", target_ref: draft?.head_revision_id ?? null, ...checkGate, approval_requirement: "NONE",
      effect_class: "PREVIEW_CANDIDATE", required_inputs: ["draft_id", "revision_id", "expected_source_digest", "idempotency_key"] });
    const registerGate = draft === null ? off("AI_NATIVE_REASON_NO_DRAFT")
      : draft.registered_alpha_version_id !== null ? off("AI_NATIVE_REASON_HEAD_REGISTERED", `already registered · ${draft.registered_alpha_version_id}`)
        : draft.registered_elsewhere ? off("AI_NATIVE_REASON_HEAD_REGISTERED",
          `already registered · ${draft.registered_elsewhere.alpha_version_id}${draft.registered_elsewhere.draft_id ? ` · from draft ${draft.registered_elsewhere.draft_id}` : ""}`)
        : !draft.owned ? off("AI_NATIVE_REASON_PERMISSION", "only the draft owner registers in V1")
          : v.axis === "STALE" ? off("AI_NATIVE_REASON_VALIDATION_STALE", "the head moved since the check · check the current bytes")
            : v.axis === "EXPIRED" ? off("AI_NATIVE_REASON_VALIDATION_REQUIRED", "gate receipt expired · check the same bytes again")
              : v.axis === "FAIL" ? off("AI_NATIVE_REASON_VALIDATION_REQUIRED", v.statement ?? "gates failed · apply the fix, then re-check")
                : v.axis !== "PASS" || v.validation_id === null ? off("AI_NATIVE_REASON_VALIDATION_REQUIRED", "gates required · Check candidate first")
                  // A3: Register sends this check, which registers its own draft; through another draft's check it would register that one.
                  : v.draft_id && v.draft_id !== draft.draft_id ? off("AI_NATIVE_REASON_NOT_IN_PHASE",
                    `checked on draft ${v.draft_id} · register it from that draft, or edit this one and check its own bytes`)
                    : none;
    rows.push({ ...base, action_id: "alpha.register_draft", target_ref: registerGate.enabled ? v.validation_id : null, ...registerGate,
      approval_requirement: "CONFIRMATION", effect_class: "REGISTER_DRAFT", required_inputs: ["validation_id", "acknowledged_source_digest", "idempotency_key"] });
  }
  return rows;
}
