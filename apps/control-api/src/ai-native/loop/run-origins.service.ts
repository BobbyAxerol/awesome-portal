/**
 * A3-G (A3 §12.1 B1) · the AI Native origin of a page of Research runs, for
 * the Run Library row that opens the run's session (or offers "Discuss this
 * run" when no AI Native command admitted it).
 *
 * One indexed read per page (`ai_native_command_states_run_idx`), inside the
 * experiments store's unit, which checks workspace membership first (neutral
 * 404). Experiments are member-readable, so the experiment and command ids are
 * returned to any member; a session is owner-only, so its id is returned only
 * to its owner (`session_access` says which case applies). FIXTURE commands
 * are not origins: their run ids never name a Research run.
 *
 * What it never does: write, call Research, read a run, or say NO_AI_NATIVE_COMMAND
 * for a run it did not look up.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore } from "../experiments/experiments.store";
import { etagOf } from "../session.service";
import type { AiNativeRunOrigin, AiNativeRunOrigins } from "../session.contract";

@Injectable()
export class AiNativeRunOriginsService {
  constructor(@Optional() @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly experiments: AiNativeExperimentsStore | null = null) {}

  async read(actor: { actorUserId: string }, workspaceId: string, runIds: readonly string[]): Promise<{ body: AiNativeRunOrigins; etag: string }> {
    if (this.experiments === null) throw AiNativeError.unavailable("Run origins are not readable in this deployment.");
    const rows = await this.experiments.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      if (!tx.runOrigins) throw AiNativeError.unavailable("Run origins are not readable in this deployment.");
      return tx.runOrigins(workspaceId, runIds);
    });
    const byRun = new Map(rows.map((row) => [row.run_id, row]));
    const items = runIds.map((runId): AiNativeRunOrigin => {
      const row = byRun.get(runId);
      if (!row) return { run_id: runId, origin: "NO_AI_NATIVE_COMMAND", experiment_id: null, command_id: null, session_id: null, session_access: null };
      const access = row.session_id === null ? "NO_SESSION" : row.session_owner_user_id === actor.actorUserId ? "OWNER" : "NOT_OWNER";
      return { run_id: runId, origin: "AI_NATIVE", experiment_id: row.experiment_id, command_id: row.command_id,
        session_id: access === "OWNER" ? row.session_id : null, session_access: access };
    });
    const body: AiNativeRunOrigins = { schema_version: "ai_native.run_origins.v1", workspace_id: workspaceId, items };
    return { body, etag: etagOf("run_origins", { actor: actor.actorUserId, ...body }) };
  }
}
