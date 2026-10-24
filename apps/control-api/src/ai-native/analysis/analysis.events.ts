/**
 * S10-B1 (BR-40 / F6-04, DX-293, DX-S10-B1-1) · live state of analysis
 * attempts: after an attempt row commits (QUEUED, RUNNING, a terminal state)
 * one `snapshot.invalidated` (`ANALYSIS_CHANGED`) is appended to the
 * analysis's session through the session event log (snapshot revision + 1)
 * and published on the existing fan-out.
 *
 * Why an invalidation and not a new event type: a browser built before S10
 * already re-reads its snapshot on every `snapshot.invalidated` (whose ETag
 * covers `axes.compute`), so it stays correct with no change, while a new
 * event type would reach it as an "event kept · not interpreted" Activity
 * row and move nothing. The optional `subject` names the attempt, its
 * analysis, the attempt state seq and the status, so a client that knows
 * S10 re-reads `GET analyses/{id}` with its ETag instead of polling.
 *
 * Gate: `FEATURE_AI_NATIVE` and `FEATURE_AI_NATIVE_ANALYSIS`; internal
 * ALPHA_PREVIEW rows (S4) announce nothing (BR-53 stays open).
 *
 * S11-B3 (BR-53 / F7-04, DX-293 rules): an ALPHA_PREVIEW attempt is now
 * announced as its preview — `snapshot.invalidated` `AUTHORING_CHANGED`
 * (the reason a pre-S11 browser already re-reads its snapshot and preview
 * axis on) with `subject {kind PREVIEW, id = the preview, parent_id = its
 * draft, revision = attempt state seq, state = status}` on the preview's
 * session, gated by `FEATURE_AI_NATIVE` + `FEATURE_AI_NATIVE_PREVIEW`. A
 * preview without a session (or of another actor's session) announces
 * nothing; the analysis flag is not needed for it.
 *
 * What it never does: fail or delay the write it follows beyond one short
 * session transaction (best effort, the next snapshot read is right
 * anyway), carry the analysis body, write to another actor's session, start
 * a timer or poll.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { AiNativeEventsFanout } from "../events.fanout";
import { toPublicEvent } from "../projection";
import type { AiNativeInvalidationSubject } from "../session.contract";
import type { AiNativeStore } from "../session.store";
import { isPreviewAnalysis } from "./analysis.ports";
import { AI_NATIVE_ANALYSIS_STORE, type AiNativeAnalysisStore } from "./analysis.store";
import { AI_NATIVE_AUTHORING_STORE, type AiNativeAuthoringStore } from "../authoring/authoring.store"; // S11-B3 (BR-53)

export type AnalysisEventsConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_ANALYSIS">
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_PREVIEW">>; // S11-B3 (BR-53)

@Injectable()
export class AiNativeAnalysisEvents {
  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: AnalysisEventsConfig,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
    /* S11-B3 (BR-53): the preview of an ALPHA_PREVIEW analysis (its session and draft); absent → previews announce nothing (S10). */
    @Optional() @Inject(AI_NATIVE_AUTHORING_STORE) private readonly authoring: AiNativeAuthoringStore | null = null,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_ANALYSIS === "true";
  }

  /** S11-B3 (BR-53): preview attempts are announced while previews run. */
  previewsEnabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_PREVIEW === "true";
  }

  /** Announce the latest state of one attempt; returns the new snapshot revision, or null when nothing was appended. */
  async attemptChanged(attemptId: string): Promise<number | null> {
    if ((!this.enabled() && !this.previewsEnabled()) || !this.sessions) return null;
    try {
      const facts = await this.store.withSystem(async (tx) => {
        const latest = (await tx.attemptStatesOf(attemptId)).at(-1);
        if (!latest) return null;
        const analysis = await tx.getAnalysis(latest.analysis_id);
        return analysis ? { analysis, latest } : null;
      });
      if (!facts) return null;
      const { analysis, latest } = facts;
      // S11-B3 (BR-53): a preview attempt is announced as its preview, on the preview's session.
      if (isPreviewAnalysis(analysis)) return await this.previewChanged(analysis.analysis_id, latest.seq, latest.status);
      if (!this.enabled()) return null;
      const subject: AiNativeInvalidationSubject = {
        kind: "ANALYSIS_ATTEMPT", id: latest.attempt_id, parent_id: analysis.analysis_id, revision: latest.seq, state: latest.status,
      };
      return await this.append({ actorUserId: analysis.actor_user_id, workspaceId: analysis.workspace_id }, analysis.session_id, "ANALYSIS_CHANGED", subject);
    } catch {
      return null;
    }
  }

  /** S11-B3 (BR-53): `AUTHORING_CHANGED` with the PREVIEW subject; null when previews are off, the preview has no session or it is unknown. */
  private async previewChanged(analysisId: string, seq: number, status: string): Promise<number | null> {
    if (!this.previewsEnabled() || !this.authoring) return null;
    const preview = await this.authoring.withSystem((tx) => tx.previewByAnalysis(analysisId));
    if (!preview || preview.session_id === null) return null;
    const subject: AiNativeInvalidationSubject = { kind: "PREVIEW", id: preview.preview_id, parent_id: preview.draft_id, revision: seq, state: status };
    return this.append({ actorUserId: preview.actor_user_id, workspaceId: preview.workspace_id }, preview.session_id, "AUTHORING_CHANGED", subject);
  }

  /** One `snapshot.invalidated` on the owner's own session (owner checked under the session lock), then the fan-out. */
  private async append(actor: { actorUserId: string; workspaceId: string }, sessionId: string, reason: "ANALYSIS_CHANGED" | "AUTHORING_CHANGED",
    subject: AiNativeInvalidationSubject): Promise<number | null> {
    if (!this.sessions) return null;
    const outcome = await this.sessions.withActor(actor, "write", async (tx) => {
      const session = await tx.lockSession(sessionId);
      if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
      const revision = session.snapshot_revision + 1;
      const appended = await tx.appendEvents(sessionId, [{
        task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
        payload: { snapshot_revision: revision, reason_code: reason, subject },
      }], this.clock.now());
      return { revision, events: appended.map(toPublicEvent) };
    });
    if (!outcome) return null;
    this.fanout?.publish(sessionId, outcome.events);
    return outcome.revision;
  }
}
