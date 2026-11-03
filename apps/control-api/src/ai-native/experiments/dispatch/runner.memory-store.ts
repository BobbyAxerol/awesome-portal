/**
 * S12-P2A (QF-04-14) · in-memory `AiNativeBatchRunnerStore` for tests. It
 * writes the runner rows into the experiments memory store's state through
 * that store's unit queue (`exclusive`), so route 12's fence
 * (`runnerLeaseHolds`) reads the same leases and a unit that throws rolls
 * them back like one PostgreSQL transaction. Never registered in the module.
 */

import type { AiNativeExperimentsMemoryStore } from "../experiments.memory-store";
import { RUNNER_RETRY_AFTER_MS } from "../runner.logic"; // S12-P9 (DX-337)
import {
  RUNNER_FINAL_OUTCOMES,
  type AiNativeBatchRunnerStore,
  type RunnerCandidate,
  type RunnerLeaseRow,
  type RunnerSettle,
} from "./runner.store";

export class AiNativeBatchRunnerMemoryStore implements AiNativeBatchRunnerStore {
  constructor(private readonly memory: AiNativeExperimentsMemoryStore) {}

  heartbeat(runnerId: string, nowUtcMs: number): Promise<void> {
    return this.memory.exclusive((state) => {
      const rows = (state.runnerInstances ??= []);
      const row = rows.find((item) => item.runner_id === runnerId);
      if (!row) rows.push({ runner_id: runnerId, started_at_utc_ms: nowUtcMs, heartbeat_at_utc_ms: nowUtcMs, stopped_at_utc_ms: null });
      else row.heartbeat_at_utc_ms = Math.max(row.heartbeat_at_utc_ms, nowUtcMs);
    });
  }

  retire(runnerId: string, nowUtcMs: number): Promise<void> {
    return this.memory.exclusive((state) => {
      const row = (state.runnerInstances ?? []).find((item) => item.runner_id === runnerId);
      if (row && row.stopped_at_utc_ms === null) row.stopped_at_utc_ms = Math.max(nowUtcMs, row.heartbeat_at_utc_ms);
    });
  }

  candidates(nowUtcMs: number, limit: number): Promise<RunnerCandidate[]> {
    return this.memory.exclusive((state) => {
      const newest = new Map<string, NonNullable<typeof state.continuations>[number]>();
      for (const row of state.continuations ?? []) {
        const best = newest.get(row.experiment_id);
        if (!best || row.seq > best.seq) newest.set(row.experiment_id, row);
      }
      const leases = new Map((state.runnerLeases ?? []).map((row) => [row.experiment_id, row]));
      return [...newest.values()]
        .filter((row) => row.action === "START")
        .filter((row) => {
          const lease = leases.get(row.experiment_id);
          if (!lease) return true;
          if (lease.lease_expires_at_utc_ms > nowUtcMs) return false;
          if (lease.continuation_id !== row.continuation_id || lease.last_outcome === null) return true;
          if (RUNNER_FINAL_OUTCOMES.has(lease.last_outcome)) return false;
          const wait = RUNNER_RETRY_AFTER_MS[lease.last_outcome] ?? 0; // S12-P9 (DX-337)
          return wait === 0 || lease.last_step_at_utc_ms === null || lease.last_step_at_utc_ms <= nowUtcMs - wait;
        })
        .sort((left, right) => (leases.get(left.experiment_id)?.last_step_at_utc_ms ?? 0) - (leases.get(right.experiment_id)?.last_step_at_utc_ms ?? 0)
          || left.at_utc_ms - right.at_utc_ms || (left.experiment_id < right.experiment_id ? -1 : 1))
        .slice(0, limit)
        .map((row) => ({ experiment_id: row.experiment_id, workspace_id: row.workspace_id, continuation_id: row.continuation_id, actor_user_id: row.actor_user_id,
          authority_binding: row.authority_binding ?? null /* A3-E */ }));
    });
  }

  claim(input: { candidate: RunnerCandidate; runnerId: string; nowUtcMs: number; leaseMs: number }): Promise<number | null> {
    return this.memory.exclusive((state) => {
      if (!(state.runnerInstances ?? []).some((row) => row.runner_id === input.runnerId)) throw new Error("runner row missing (foreign key)");
      const rows = (state.runnerLeases ??= []);
      const row = rows.find((item) => item.experiment_id === input.candidate.experiment_id);
      const expires = input.nowUtcMs + input.leaseMs;
      if (!row) {
        rows.push({ experiment_id: input.candidate.experiment_id, workspace_id: input.candidate.workspace_id, continuation_id: input.candidate.continuation_id,
          runner_id: input.runnerId, fencing_token: 1, lease_expires_at_utc_ms: expires, last_outcome: null, last_reason_code: null, last_node_id: null,
          last_step_at_utc_ms: null, updated_at_utc_ms: input.nowUtcMs });
        return 1;
      }
      if (row.lease_expires_at_utc_ms > input.nowUtcMs) return null;
      Object.assign(row, { continuation_id: input.candidate.continuation_id, runner_id: input.runnerId, fencing_token: row.fencing_token + 1,
        lease_expires_at_utc_ms: expires, updated_at_utc_ms: input.nowUtcMs });
      return row.fencing_token;
    });
  }

  settle(input: RunnerSettle): Promise<boolean> {
    return this.memory.exclusive((state) => {
      const row = (state.runnerLeases ?? []).find((item) => item.experiment_id === input.experimentId && item.runner_id === input.runnerId
        && item.fencing_token === input.token);
      if (!row) return false;
      Object.assign(row, { lease_expires_at_utc_ms: input.nowUtcMs, last_outcome: input.outcome, last_reason_code: input.reasonCode, last_node_id: input.nodeId,
        last_step_at_utc_ms: input.nowUtcMs, updated_at_utc_ms: input.nowUtcMs });
      return true;
    });
  }

  leaseOf(experimentId: string): Promise<RunnerLeaseRow | null> {
    return this.memory.exclusive((state) => {
      const row = (state.runnerLeases ?? []).find((item) => item.experiment_id === experimentId);
      return row ? { ...row } : null;
    });
  }

  newestHeartbeat(): Promise<number | null> {
    return this.memory.exclusive((state) => {
      const live = (state.runnerInstances ?? []).filter((row) => row.stopped_at_utc_ms === null);
      return live.length === 0 ? null : Math.max(...live.map((row) => row.heartbeat_at_utc_ms));
    });
  }
}
