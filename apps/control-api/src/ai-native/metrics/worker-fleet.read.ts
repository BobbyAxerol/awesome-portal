/**
 * A4-D (QA-07, QE-J10) · the read model of `GET ops/workers`
 * (`aiNativeOpsWorkersGetV1`): the separate analysis worker instances the
 * file staging transport sees (heartbeat files, freshness at this replica's
 * clock) and the claim fence ledger of migration 205 (newest rows, or one
 * attempt's rows), answered only when the controller says the caller holds
 * the existing Portal ADMIN role (a boolean crosses in).
 *
 * Typed absence: another transport → `workers: null` with
 * `TRANSPORT_NOT_FILE_STAGING`; the fence off → `fences: null` with
 * `WORKER_TAKEOVER_NOT_ENABLED`; a non-admin → `NOT_PERMITTED` and nothing
 * else. What it never does: write, poll the transport, start or stop a
 * worker, or turn an absent value into 0 or an empty list.
 */

import { Inject, Injectable } from "@nestjs/common";

import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_ANALYSIS_TRANSPORT, type AiNativeAnalysisTransport } from "../analysis/analysis.ports";
import { AI_NATIVE_ANALYSIS_STORE, type AiNativeAnalysisStore } from "../analysis/analysis.store";
import { FileStagingAnalysisTransport, type FileTransportWorkerBeat } from "../analysis/file-transport";
import type { WorkerFenceRow } from "../analysis/worker-fence";
import { sha256Digest } from "../context/canonical";

export const WORKER_FLEET_READ_SCHEMA = "ai_native.worker_fleet_read.v1" as const;
/** The newest ledger rows the read returns without an attempt filter. */
export const WORKER_FLEET_RECENT_ROWS = 64;

export interface AiNativeWorkerFleetRead {
  schema_version: typeof WORKER_FLEET_READ_SCHEMA;
  access: { state: "PERMITTED" | "NOT_PERMITTED"; reason_code: "PORTAL_ADMIN_REQUIRED" | null };
  transport: string | null;
  workers: FileTransportWorkerBeat[] | null;
  workers_reason: "TRANSPORT_NOT_FILE_STAGING" | null;
  fence: { state: "ENABLED" | "NOT_ENABLED"; reason_code: "WORKER_TAKEOVER_NOT_ENABLED" | null } | null;
  /** Ledger rows, oldest first for one attempt, newest first otherwise. */
  fences: WorkerFenceRow[] | null;
  /** The open claim of each attempt in `fences`: the newest HELD epoch not taken over or settled. */
  holders: Array<{ attempt_id: string; claim_epoch: number; worker_id: string }> | null;
  fences_reason: "WORKER_TAKEOVER_NOT_ENABLED" | "TRANSPORT_NOT_FILE_STAGING" | null;
}

@Injectable()
export class AiNativeWorkerFleetReadService {
  constructor(
    @Inject(AI_NATIVE_ANALYSIS_TRANSPORT) private readonly transport: AiNativeAnalysisTransport,
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
  ) {}

  async read(mayRead: boolean, attemptId: string | null): Promise<{ body: AiNativeWorkerFleetRead; etag: string }> {
    if (attemptId !== null && !/^ana_[a-z2-7]{20}$/.test(attemptId)) throw new AiNativeError("AI_NATIVE_ANALYSIS_INVALID", "Invalid AI Native request.", 400);
    const base = { schema_version: WORKER_FLEET_READ_SCHEMA } as const;
    let body: AiNativeWorkerFleetRead;
    if (!mayRead) {
      body = { ...base, access: { state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" }, transport: null, workers: null, workers_reason: null, fence: null,
        fences: null, holders: null, fences_reason: null };
    } else if (!(this.transport instanceof FileStagingAnalysisTransport)) {
      body = { ...base, access: { state: "PERMITTED", reason_code: null }, transport: this.transport.name, workers: null, workers_reason: "TRANSPORT_NOT_FILE_STAGING",
        fence: null, fences: null, holders: null, fences_reason: "TRANSPORT_NOT_FILE_STAGING" };
    } else {
      const fenced = this.transport.fenced();
      const fences = fenced ? await this.store.withSystem(async (tx) => (attemptId !== null
        ? (tx.workerFences ? tx.workerFences(attemptId) : [])
        : (tx.recentWorkerFences ? tx.recentWorkerFences(WORKER_FLEET_RECENT_ROWS) : []))) : null;
      body = {
        ...base, access: { state: "PERMITTED", reason_code: null }, transport: this.transport.name,
        workers: this.transport.workers(), workers_reason: null,
        fence: fenced ? { state: "ENABLED", reason_code: null } : { state: "NOT_ENABLED", reason_code: "WORKER_TAKEOVER_NOT_ENABLED" },
        fences, holders: fences === null ? null : holdersOf(fences), fences_reason: fenced ? null : "WORKER_TAKEOVER_NOT_ENABLED",
      };
    }
    // The heartbeat times change every few seconds; the ETag still lets an unchanged answer be a 304.
    return { body, etag: `"aiwk_${sha256Digest(body).slice(7, 39)}"` };
  }
}

/** Per attempt, the newest HELD epoch with no TAKEN_OVER and no SETTLED row. */
export function holdersOf(rows: readonly WorkerFenceRow[]): Array<{ attempt_id: string; claim_epoch: number; worker_id: string }> {
  const out: Array<{ attempt_id: string; claim_epoch: number; worker_id: string }> = [];
  for (const attemptId of [...new Set(rows.map((row) => row.attempt_id))]) {
    const own = rows.filter((row) => row.attempt_id === attemptId);
    const open = own.filter((row) => row.event === "HELD"
      && !own.some((other) => other.claim_epoch === row.claim_epoch && (other.event === "TAKEN_OVER" || other.event === "SETTLED")))
      .sort((a, b) => b.claim_epoch - a.claim_epoch)[0];
    if (open) out.push({ attempt_id: attemptId, claim_epoch: open.claim_epoch, worker_id: open.worker_id });
  }
  return out;
}
