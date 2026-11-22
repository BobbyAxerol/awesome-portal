/**
 * S10-B1 (BR-78, DX-S10-B1-6) · the persisted view-context selection.
 *
 * `set` is the user's selection call (`POST sessions/{id}/view-contexts/{vc}/selection`,
 * behind FEATURE_AI_NATIVE_CONTEXT_V1): the session must be the actor's, the
 * experiment one of that session, the node one of that experiment (any of
 * its revisions); one append-only row with the next seq of the view context,
 * nothing when the selection equals the current one (`replayed: true`); then
 * one `snapshot.invalidated` (`SELECTION_CHANGED`) with the selection as
 * subject. `read` is the snapshot's: the stored selection of the view
 * context, used only when the snapshot query names none (an unreadable one
 * then falls back like any explicit selection, DX-184).
 *
 * What it never does: take a workspace or actor from the body, disclose
 * whether a foreign session, experiment or node exists (one neutral 404),
 * widen the agent's scope (the agent still reads only pinned refs; it sees
 * the selection as UI_SELECTION ids, DX-S10-B1-6), or run with the flag off.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { newAiNativeId } from "../ids";
import type { AiNativeViewSelection, AiNativeViewSelectionRequest } from "../session.contract";
import { AiNativeExperimentEvents } from "./experiments.events";
import { AI_NATIVE_EXPERIMENTS_STORE, AiNativeExperimentsConcurrentWrite, type AiNativeExperimentsStore, type ViewSelectionRow } from "./experiments.store";

/** DI token of the snapshot's reader (the session service takes it optionally). */
export const AI_NATIVE_VIEW_SELECTION_READER = Symbol("AI_NATIVE_VIEW_SELECTION_READER");

export interface AiNativeViewSelectionReader {
  read(actorUserId: string, workspaceId: string, sessionId: string, viewContextId: string): Promise<{ experimentId?: string; nodeId?: string } | null>;
}

export type ViewSelectionConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_CONTEXT_V1">;

export interface ViewSelectionActor {
  actorUserId: string;
  workspaceId: string;
}

const notFound = () => AiNativeError.notFound("AI_NATIVE_SELECTION_NOT_FOUND");

function toPublic(row: ViewSelectionRow, replayed: boolean): AiNativeViewSelection {
  return {
    schema_version: "ai_native.view_selection.v1", selection_id: row.selection_id, session_id: row.session_id, view_context_id: row.view_context_id,
    seq: row.seq, experiment_id: row.experiment_id, node_id: row.node_id, selected_at_utc_ms: row.created_at_utc_ms, replayed,
  };
}

@Injectable()
export class AiNativeViewSelectionService implements AiNativeViewSelectionReader {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: ViewSelectionConfig,
    @Optional() @Inject(AiNativeExperimentEvents) private readonly events: AiNativeExperimentEvents | null = null,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true";
  }

  async set(actor: ViewSelectionActor, sessionId: string, viewContextId: string, request: AiNativeViewSelectionRequest): Promise<AiNativeViewSelection> {
    if (!this.enabled()) throw new AiNativeError("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "AI Native resource was not found.", 404);
    const write = () => this.store.withActor(actor, "write", async (tx) => {
      const session = await tx.sessionFacts(sessionId);
      if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) throw notFound();
      if (request.experiment_id !== null) {
        const experiment = await tx.getExperiment(request.experiment_id);
        if (!experiment || experiment.workspace_id !== actor.workspaceId || experiment.session_id !== sessionId) throw notFound();
        await tx.lockExperiment(experiment.experiment_id);
      }
      if (request.node_id !== null) {
        const node = await tx.getPlanNode(request.node_id);
        const revision = node ? await tx.getPlanRevision(node.plan_revision_id) : null;
        if (!node || !revision || revision.experiment_id !== request.experiment_id || node.workspace_id !== actor.workspaceId) throw notFound();
      }
      const latest = await tx.latestViewSelection(sessionId, viewContextId);
      if (latest && latest.experiment_id === request.experiment_id && latest.node_id === request.node_id) return { row: latest, replayed: true };
      if (!latest && request.experiment_id === null) {
        // Nothing selected and nothing to clear: a clear of an empty view context writes nothing either.
        return { row: null, replayed: true };
      }
      const row: ViewSelectionRow = {
        selection_id: newAiNativeId("vsl"), workspace_id: actor.workspaceId, session_id: sessionId, view_context_id: viewContextId,
        seq: (latest?.seq ?? 0) + 1, experiment_id: request.experiment_id, node_id: request.node_id, actor_user_id: actor.actorUserId,
        created_at_utc_ms: this.clock.now(),
      };
      await tx.insertViewSelection(row);
      return { row, replayed: false };
    });
    let outcome: Awaited<ReturnType<typeof write>>;
    try {
      outcome = await write();
    } catch (error) {
      // Two tabs of the same view context raced for the next seq: read again once (the later write wins, nothing optimistic).
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      outcome = await write();
    }
    if (outcome.row === null) {
      return {
        schema_version: "ai_native.view_selection.v1", selection_id: null, session_id: sessionId, view_context_id: viewContextId, seq: 0,
        experiment_id: null, node_id: null, selected_at_utc_ms: null, replayed: true,
      };
    }
    if (!outcome.replayed) {
      await this.events?.invalidate(actor, sessionId, "SELECTION_CHANGED", {
        kind: "VIEW_SELECTION", id: outcome.row.selection_id, parent_id: outcome.row.experiment_id, revision: outcome.row.seq, state: null,
      });
    }
    return toPublic(outcome.row, outcome.replayed);
  }

  async read(actorUserId: string, workspaceId: string, sessionId: string, viewContextId: string): Promise<{ experimentId?: string; nodeId?: string } | null> {
    if (!this.enabled()) return null;
    try {
      const row = await this.store.withActor({ actorUserId, workspaceId }, "read", (tx) => tx.latestViewSelection(sessionId, viewContextId));
      if (!row || row.experiment_id === null || row.actor_user_id !== actorUserId) return null;
      return { experimentId: row.experiment_id, ...(row.node_id !== null ? { nodeId: row.node_id } : {}) };
    } catch {
      return null;
    }
  }
}
