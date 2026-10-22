/**
 * S4-B2 · the authoring half of the session snapshot (DX-122, DX-124,
 * DX-125, DX-127): the three affordances `preview.request`,
 * `authoring.validate` and `alpha.register_draft`, appended to the S4-B1
 * draft axes and affordances.
 *
 * `AiNativeAuthoringAxis` is bound to `AI_NATIVE_DRAFT_AXIS` after the S4-B1
 * binding (a later provider of the same token wins in the flat AppModule,
 * DX-S4-B2-1); it calls `AiNativeDraftsService.read` unchanged and adds the
 * three rows. Every reason is a closed `AI_NATIVE_REASON_*` value with the
 * hi-fi wording in `reason_detail` (`CHART_CURRENT`, `ASK_MODE`, `already
 * checked`, gates required / stale / expired). An affordance is a hint, never
 * a licence: each write re-checks everything in its service.
 *
 * What it never does: fail the snapshot (any read error drops the three rows
 * and keeps the S4-B1 answer), enable a registration without a passing,
 * unexpired check of the head bytes, or offer the agent anything (these are
 * Portal actions of a person; `preview.request` is also a Build-only tool).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import type { AiNativeActionAffordance, AiNativeContextRef, AiNativeDraftValidationAxis, AiNativeSessionMode } from "../session.contract";
import type { AiNativeStore } from "../session.store";
import { sourceDigest } from "../drafts/drafts.logic";
import { AiNativeDraftsService, type AiNativeDraftAxisReader } from "../drafts/drafts.service";
import { AiNativePreviewService } from "./preview.service";
import { AiNativeRegistrationService } from "./registration.service";
import { AiNativeValidationService } from "./validation.service";

const EMPTY_SOURCE_DIGEST = sourceDigest("");

export interface AuthoringAffordanceInput {
  contextRevision: number;
  previewEnabled: boolean;
  authoringEnabled: boolean;
  mode: AiNativeSessionMode | null;
  draft: { draft_id: string; head_revision_id: string; head_digest: string; owned: boolean; registered_alpha_version_id: string | null } | null;
  marketPinned: boolean;
  /** The current TARGET preview when it shows the head (`CHART_CURRENT`). */
  chartCurrentPreviewId: string | null;
  validation: { axis: AiNativeDraftValidationAxis; validation_id: string | null; gate_receipt_id: string | null; statement: string | null };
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
        : !draft.owned ? off("AI_NATIVE_REASON_PERMISSION", "only the draft owner registers in V1")
          : v.axis === "STALE" ? off("AI_NATIVE_REASON_VALIDATION_STALE", "the head moved since the check · check the current bytes")
            : v.axis === "EXPIRED" ? off("AI_NATIVE_REASON_VALIDATION_REQUIRED", "gate receipt expired · check the same bytes again")
              : v.axis === "FAIL" ? off("AI_NATIVE_REASON_VALIDATION_REQUIRED", v.statement ?? "gates failed · apply the fix, then re-check")
                : v.axis !== "PASS" || v.validation_id === null ? off("AI_NATIVE_REASON_VALIDATION_REQUIRED", "gates required · Check candidate first")
                  : none;
    rows.push({ ...base, action_id: "alpha.register_draft", target_ref: v.axis === "PASS" ? v.validation_id : null, ...registerGate,
      approval_requirement: "CONFIRMATION", effect_class: "REGISTER_DRAFT", required_inputs: ["validation_id", "acknowledged_source_digest", "idempotency_key"] });
  }
  return rows;
}

@Injectable()
export class AiNativeAuthoringAxis implements AiNativeDraftAxisReader {
  constructor(
    @Inject(AiNativeDraftsService) private readonly drafts: Pick<AiNativeDraftsService, "read">,
    @Inject(AiNativePreviewService) private readonly previews: Pick<AiNativePreviewService, "enabled" | "currentTarget">,
    @Inject(AiNativeValidationService) private readonly validations: Pick<AiNativeValidationService, "enabled" | "headFacts">,
    @Inject(AiNativeRegistrationService) private readonly registrations: Pick<AiNativeRegistrationService, "byDigest">,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
  ) {}

  async read(actorUserId: string, workspaceId: string, sessionId: string, pinnedRefs: readonly AiNativeContextRef[], contextRevision: number) {
    const base = await this.drafts.read(actorUserId, workspaceId, sessionId, pinnedRefs, contextRevision);
    if (!base || this.config.FEATURE_AI_NATIVE !== "true") return base;
    const previewEnabled = this.previews.enabled();
    const authoringEnabled = this.validations.enabled();
    if (!previewEnabled && !authoringEnabled) return base;
    try {
      const scope = { actorUserId, workspaceId };
      const head = "draft" in base.axes ? base.axes.draft ?? null : null;
      const mode = this.sessions
        ? await this.sessions.withActor(scope, "read", async (tx) => (await tx.getSession(sessionId))?.mode ?? null).catch(() => null)
        : null;
      let draft: AuthoringAffordanceInput["draft"] = null;
      let chart: string | null = null;
      let validation: AuthoringAffordanceInput["validation"] = { axis: "NOT_CHECKED", validation_id: null, gate_receipt_id: null, statement: null };
      if (head) {
        const registration = await this.registrations.byDigest(scope, head.head_digest);
        const owned = base.actions.find((item) => item.action_id === "drafts.save_revision")?.reason_code !== "AI_NATIVE_REASON_PERMISSION";
        draft = { draft_id: head.draft_id, head_revision_id: head.head_revision_id, head_digest: head.head_digest, owned,
          registered_alpha_version_id: registration && registration.draft_id === head.draft_id ? registration.alpha_version_id : null };
        if (previewEnabled) {
          const current = await this.previews.currentTarget(scope, head.draft_id);
          chart = current && current.revision_id === head.head_revision_id ? current.preview_id : null;
        }
        if (authoringEnabled) {
          const facts = await this.validations.headFacts(scope, { draft_id: head.draft_id, source_digest: head.head_digest });
          validation = { axis: facts.axis, validation_id: facts.record?.validation_id ?? null, gate_receipt_id: facts.record?.gate_receipt_id ?? null, statement: facts.record?.statement ?? null };
        }
      }
      const actions = authoringAffordances({
        contextRevision, previewEnabled, authoringEnabled, mode, draft,
        marketPinned: pinnedRefs.some((ref) => ref.ref_kind === "MARKET"),
        chartCurrentPreviewId: chart,
        validation,
      });
      return { axes: base.axes, actions: [...base.actions, ...actions] };
    } catch {
      // The snapshot never fails because the authoring store is unavailable; the S4-B1 answer stands.
      return base;
    }
  }
}
