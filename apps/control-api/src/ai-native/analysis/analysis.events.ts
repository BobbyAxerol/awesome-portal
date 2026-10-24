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

export type AnalysisEventsConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_ANALYSIS">;

@Injectable()
export class AiNativeAnalysisEvents {
  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: AnalysisEventsConfig,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_ANALYSIS === "true";
  }

  /** Announce the latest state of one attempt; returns the new snapshot revision, or null when nothing was appended. */
  async attemptChanged(attemptId: string): Promise<number | null> {
    if (!this.enabled() || !this.sessions) return null;
    try {
      const facts = await this.store.withSystem(async (tx) => {
        const latest = (await tx.attemptStatesOf(attemptId)).at(-1);
        if (!latest) return null;
        const analysis = await tx.getAnalysis(latest.analysis_id);
        return analysis ? { analysis, latest } : null;
      });
      if (!facts || isPreviewAnalysis(facts.analysis)) return null;
      const { analysis, latest } = facts;
      const subject: AiNativeInvalidationSubject = {
        kind: "ANALYSIS_ATTEMPT", id: latest.attempt_id, parent_id: analysis.analysis_id, revision: latest.seq, state: latest.status,
      };
      const outcome = await this.sessions.withActor({ actorUserId: analysis.actor_user_id, workspaceId: analysis.workspace_id }, "write", async (tx) => {
        const session = await tx.lockSession(analysis.session_id);
        if (!session || session.owner_user_id !== analysis.actor_user_id || session.workspace_id !== analysis.workspace_id) return null;
        const revision = session.snapshot_revision + 1;
        const appended = await tx.appendEvents(analysis.session_id, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: revision, reason_code: "ANALYSIS_CHANGED", subject },
        }], this.clock.now());
        return { revision, events: appended.map(toPublicEvent) };
      });
      if (!outcome) return null;
      this.fanout?.publish(analysis.session_id, outcome.events);
      return outcome.revision;
    } catch {
      return null;
    }
  }
}
