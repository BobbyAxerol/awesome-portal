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
import type { AiNativeContextRef } from "../session.contract";
import type { AiNativeStore } from "../session.store";
import { AiNativeDraftsService, type AiNativeDraftAxisReader, type AiNativeDraftSummary, type AiNativeDraftSummaryInput } from "../drafts/drafts.service";
import { authoringAffordances, type AuthoringAffordanceInput } from "./authoring.affordances";
import { AiNativePreviewService } from "./preview.service";
import { AiNativeRegistrationService } from "./registration.service";
import { AiNativeValidationService } from "./validation.service";

/* S11-B1 (F7-03): the pure rows live in `authoring.affordances.ts` (shared with the agent path's prerequisites read); re-exported unchanged. */
export { authoringAffordances, type AuthoringAffordanceInput } from "./authoring.affordances";

@Injectable()
export class AiNativeAuthoringAxis implements AiNativeDraftAxisReader {
  constructor(
    @Inject(AiNativeDraftsService) private readonly drafts: Pick<AiNativeDraftsService, "read"> & Partial<Pick<AiNativeDraftsService, "summaries">>,
    @Inject(AiNativePreviewService) private readonly previews: Pick<AiNativePreviewService, "enabled" | "currentTarget">,
    @Inject(AiNativeValidationService) private readonly validations: Pick<AiNativeValidationService, "enabled" | "headFacts">,
    @Inject(AiNativeRegistrationService) private readonly registrations: Pick<AiNativeRegistrationService, "byDigest">,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
  ) {}

  /** A3 §9.3 (Resume summary): the drafts half as it is (the authoring rows are affordances, not summary facts). */
  async summaries(actorUserId: string, workspaceId: string, sessions: readonly AiNativeDraftSummaryInput[]): Promise<ReadonlyMap<string, AiNativeDraftSummary | null> | null> {
    if (!this.drafts.summaries) throw new Error("drafts reader has no batch read");
    return this.drafts.summaries(actorUserId, workspaceId, sessions);
  }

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
          registered_alpha_version_id: registration && registration.draft_id === head.draft_id ? registration.alpha_version_id : null,
          registered_elsewhere: registration && registration.draft_id !== head.draft_id ? { alpha_version_id: registration.alpha_version_id, draft_id: registration.draft_id } : null };
        if (previewEnabled) {
          const current = await this.previews.currentTarget(scope, head.draft_id);
          chart = current && current.revision_id === head.head_revision_id ? current.preview_id : null;
        }
        if (authoringEnabled) {
          const facts = await this.validations.headFacts(scope, { draft_id: head.draft_id, source_digest: head.head_digest });
          validation = { axis: facts.axis, validation_id: facts.record?.validation_id ?? null, gate_receipt_id: facts.record?.gate_receipt_id ?? null, statement: facts.record?.statement ?? null,
            draft_id: facts.record?.draft_id ?? null };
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
