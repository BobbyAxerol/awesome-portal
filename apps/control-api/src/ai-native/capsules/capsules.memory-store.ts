/**
 * In-memory `AiNativeCapsulesStore` for capsule tests.
 *
 * It is never registered in the Nest module and never used by a route. A
 * unit runs inside one unit of work of the in-memory session store, binds the
 * profile and experiments in-memory statement sets and its own capsule rows;
 * a throw restores every state, like one PostgreSQL transaction. It keeps the
 * migration 154 rules a test can observe: one row per capsule id, the target
 * WORKSPACE_DOWNLOAD only, append-only rows. It never deletes.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeExperimentsMemoryStore } from "../experiments/experiments.memory-store";
import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import type { AiNativeProfileMemoryStore } from "../profile/profile.memory-store";
import type { AiNativeProfileTx } from "../profile/profile.repository";
import type { AiNativeMemoryStore as SessionMemoryStore } from "../session.memory-store";
import type { AiNativeCapsulesStore, AiNativeCapsulesTx, AiNativeCapsulesUnit, CapsuleExportRow, CapsuleImportRow } from "./capsules.repository";

const clone = <T>(value: T): T => structuredClone(value);

type MemoryStatementSource<X> = { tx(): X; state: unknown };

export class AiNativeCapsulesMemoryStore implements AiNativeCapsulesStore {
  rows: CapsuleExportRow[] = [];
  /** S11-B4 (BR-83): append-only imports (migration 161). */
  imports: CapsuleImportRow[] = [];

  constructor(
    readonly sessions: SessionMemoryStore,
    readonly profiles: AiNativeProfileMemoryStore,
    readonly experiments: AiNativeExperimentsMemoryStore,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeCapsulesUnit) => Promise<T>): Promise<T> {
    return this.sessions.withActor({ actorUserId: scope.actorUserId }, mode, async (session) => {
      const profiles = this.profiles as unknown as MemoryStatementSource<AiNativeProfileTx>;
      const experiments = this.experiments as unknown as MemoryStatementSource<AiNativeExperimentsTx>;
      const saved = { profiles: clone(profiles.state), experiments: clone(experiments.state), rows: clone(this.rows), imports: clone(this.imports) };
      try {
        if (!(await session.isMember(scope.workspaceId, scope.actorUserId))) {
          throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
        }
        return await work({ session, profile: profiles.tx(), experiments: experiments.tx(), capsules: this.tx() });
      } catch (error) {
        profiles.state = saved.profiles;
        experiments.state = saved.experiments;
        this.rows = saved.rows;
        this.imports = saved.imports;
        throw error;
      }
    });
  }

  private tx(): AiNativeCapsulesTx {
    return {
      insertCapsule: async (row) => {
        if (this.rows.some((item) => item.capsule_id === row.capsule_id)) throw new Error("duplicate capsule");
        if (row.target !== "WORKSPACE_DOWNLOAD") throw new Error("capsule target outside the CHECK");
        this.rows.push(clone(row));
      },
      getCapsule: async (capsuleId) => clone(this.rows.find((row) => row.capsule_id === capsuleId) ?? null),
      // S11-B4 (BR-116, BR-83): the scope-only list and the imports, with the migration 161 rules a test can observe.
      listCapsules: async (sessionId, actorUserId, before, limit) =>
        clone(this.rows.filter((row) => row.session_id === sessionId && row.actor_user_id === actorUserId)
          .filter((row) => !before || row.created_at_utc_ms < before.createdAtUtcMs || (row.created_at_utc_ms === before.createdAtUtcMs && row.capsule_id < before.capsuleId))
          .sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (right.capsule_id > left.capsule_id ? 1 : -1))
          .slice(0, limit)),
      insertImport: async (row) => {
        if (this.imports.some((item) => item.import_id === row.import_id)) throw new Error("duplicate import");
        if (row.trust !== "UNTRUSTED_REFERENCE_DATA" || row.refs.length !== row.ref_count) throw new Error("import outside the CHECK");
        this.imports.push(clone(row));
      },
      getImport: async (importId) => clone(this.imports.find((row) => row.import_id === importId) ?? null),
    };
  }
}
