/**
 * S3-B1 · result ingestion state machine (DX-94, DX-95; V11 §10.2, §10.4).
 *
 * One entry for every result of a worker: the internal ingress route and the
 * LocalSubprocessRunner both call `ingest` with a validated
 * `AiNativeAnalysisResultIngest`. Rules:
 * - the attempt must exist under the named analysis (else the neutral 404);
 * - the fencing token must equal the attempt's (a stale worker is refused 409);
 * - QUEUED → RUNNING → terminal, or QUEUED → terminal; RUNNING twice or the
 *   same terminal twice is an idempotent replay; any other move after a
 *   terminal state is refused 409 `ANALYSIS_RESULT_CONFLICT`;
 * - artifacts are finalized before metadata (V11 §10.2): an INLINE artifact
 *   whose canonical digest or size does not match, a STAGED file that is
 *   missing or differs, or anything past the 16 MiB attempt cap is recorded
 *   NOT_PERSISTED with a reason, never READY;
 * - the terminal row, the manifests, the reservation release and the outbox
 *   ack commit together; the dispatcher is woken for the next queued attempt.
 *
 * What it never does: trust a status the worker did not report, mark an
 * artifact READY before its bytes are hashed and moved under
 * `AI_NATIVE_ARTIFACT_ROOT`, expose a storage path, or release a reservation
 * twice.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { canonicalJson, sha256Digest } from "../context/canonical";
import { newAiNativeId } from "../ids";
import { AI_NATIVE_OPS_METRICS, observeAnalysisTerminal } from "../metrics/ops-metrics"; // S11-C3 (BR-108)
import { AI_NATIVE_ANALYSIS_LIMITS, AiNativePlotSpecRowSchema, type AiNativeAnalysisKind, type AiNativeAnalysisStatus } from "../session.contract";
import type { AiNativeAnalysisArtifactOut, AiNativeAnalysisResultIngest } from "./analysis.contract";
import {
  AI_NATIVE_ANALYSIS_STORE,
  analysisNotReadable,
  TERMINAL_ANALYSIS_STATUSES,
  type AiNativeAnalysisStore,
  type ArtifactManifestRow,
  type AttemptStateRow,
} from "./analysis.store";
import { AiNativeAnalysisEvents } from "./analysis.events"; // S10-B1 (BR-40)
import { AiNativeAnalysisGovernor } from "./governor.service";
import { labelCutoffGated, mismatchedWorkerResult, nonconformingWorker, refusedWorkerResult, resultMismatch } from "./worker-admission"; // S11-K4 (DX-S11-K4-1), S12-P14 (DX-371)

/** Repository root (same depth from src/ and dist/), for relative worker / artifact paths. */
export const REPOSITORY_ROOT = resolve(__dirname, "../../../../..");

export function resolveFromRepository(path: string): string {
  return isAbsolute(path) ? path : resolve(REPOSITORY_ROOT, path);
}

/** Staging layout shared by the local runner and the ingestion: `<root>/staging/<analysis>/<attempt>/artifacts`. */
export function stagingDirectory(root: string, analysisId: string, attemptId: string): { attemptDir: string; artifactDir: string } {
  const attemptDir = join(root, "staging", analysisId, attemptId);
  return { attemptDir, artifactDir: join(attemptDir, "artifacts") };
}

/** Wakes the dispatcher without a constructor cycle (ingest → dispatcher → transport → ingest). */
@Injectable()
export class AiNativeAnalysisWakeup {
  private readonly listeners = new Set<() => void>();

  on(listener: () => void): void {
    this.listeners.add(listener);
  }

  wake(): void {
    for (const listener of this.listeners) listener();
  }
}

export interface IngestReceipt {
  schema_version: "ai_native.analysis_ingest_receipt.v1";
  analysis_id: string;
  attempt_id: string;
  status: AiNativeAnalysisStatus;
  replayed: boolean;
}

export type IngestConfig = Pick<ControlApiConfig, "AI_NATIVE_ARTIFACT_ROOT">;

@Injectable()
export class AiNativeAnalysisIngestService {
  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AiNativeAnalysisGovernor) private readonly governor: AiNativeAnalysisGovernor,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: IngestConfig,
    @Inject(AiNativeAnalysisWakeup) private readonly wakeup: AiNativeAnalysisWakeup,
    /* S10-B1 (BR-40): the attempt transition announcer; absent → no event (the S9 behaviour). */
    @Optional() @Inject(AiNativeAnalysisEvents) private readonly events: AiNativeAnalysisEvents | null = null,
  ) {}

  /** S10-B1 (BR-40): announce an attempt row that committed elsewhere (create, rerun, lease sweep, cancel); never throws. */
  async announce(attemptId: string): Promise<void> {
    await this.events?.attemptChanged(attemptId).catch(() => null);
  }

  async ingest(reported: AiNativeAnalysisResultIngest): Promise<IngestReceipt> {
    const states = await this.store.withSystem((tx) => tx.attemptStatesOf(reported.attempt_id));
    const current = this.check(states, reported.analysis_id, reported.fencing_token);
    // S11-K4 (DX-S11-K4-1): a terminal result of a worker that predates the label cutoff fix is judged first, so a resend replays the refusal.
    const result = reported.status === "RUNNING" ? reported : await this.admitWorker(reported);
    const receipt = (status: AiNativeAnalysisStatus, replayed: boolean): IngestReceipt => ({
      schema_version: "ai_native.analysis_ingest_receipt.v1", analysis_id: result.analysis_id, attempt_id: result.attempt_id, status, replayed,
    });
    if (TERMINAL_ANALYSIS_STATUSES.has(current.status)) {
      if (current.status === result.status) return receipt(current.status, true);
      throw new AiNativeError("ANALYSIS_RESULT_CONFLICT", "This attempt already has a terminal result.", 409);
    }
    if (result.status === "RUNNING") {
      if (current.status === "RUNNING") return receipt("RUNNING", true);
      const runningAtUtcMs = await this.append(current, "RUNNING", null, null);
      // S11-C3 (BR-108): the attempt's wait from its first QUEUED row to the RUNNING row (that row's own time, no extra clock read).
      const waited = runningAtUtcMs - (states[0]?.at_utc_ms ?? Number.NaN);
      if (waited >= 0) AI_NATIVE_OPS_METRICS.observe("queue_wait_ms", waited, { queue: "ANALYSIS" });
      await this.announce(result.attempt_id); // S10-B1 (BR-40)
      return receipt("RUNNING", false);
    }
    const analysis = await this.store.withSystem((tx) => tx.getAnalysis(result.analysis_id));
    if (!analysis) throw analysisNotReadable();
    const now = this.clock.now();
    const manifests = this.finalize(result, analysis.workspace_id, now);
    const detail = {
      stdout_tail: result.stdout_tail.slice(0, AI_NATIVE_ANALYSIS_LIMITS.tailChars),
      stderr_tail: result.stderr_tail.slice(0, AI_NATIVE_ANALYSIS_LIMITS.tailChars),
      usage: result.usage,
      reproducibility: result.reproducibility,
      coverage: result.coverage,
      episode_set: result.episode_set,
      failure: result.failure,
      // S3-B1-F1: the worker's limit enforcement, kept verbatim in the terminal state row's jsonb detail.
      enforcement: result.enforcement ?? null,
    };
    const replayed = await this.store.withSystem(async (tx) => {
      const latest = (await tx.attemptStatesOf(result.attempt_id)).at(-1);
      if (!latest) throw analysisNotReadable();
      if (TERMINAL_ANALYSIS_STATUSES.has(latest.status)) {
        if (latest.status === result.status) return true;
        throw new AiNativeError("ANALYSIS_RESULT_CONFLICT", "This attempt already has a terminal result.", 409);
      }
      await tx.insertAttemptState({ ...latest, seq: latest.seq + 1, status: result.status, reason_code: result.terminal_reason, detail, at_utc_ms: now });
      for (const manifest of manifests) await tx.insertArtifact(manifest);
      await this.governor.release(tx, result.attempt_id, "TERMINAL_RESULT", now);
      const outbox = await tx.outboxOf(result.attempt_id);
      if (outbox) await tx.ackOutbox(outbox.outbox_id, now);
      return false;
    });
    if (!replayed) this.wakeup.wake();
    if (!replayed) await this.announce(result.attempt_id); // S10-B1 (BR-40)
    // S11-C3 (BR-108): preview latency, sandbox peak RSS and artifact IO of the terminal result, once (never on a replay).
    if (!replayed) observeAnalysisTerminal(AI_NATIVE_OPS_METRICS, analysis, states[0]?.at_utc_ms ?? now, now, result, manifests);
    return receipt(result.status, replayed);
  }

  /**
   * S11-K4 (DX-S11-K4-1): the result as reported, or — for a worker build that labels past the cutoff answering a
   * label-gated EPISODES / EVENT_STUDY job with a cutoff (the analysis's own cutoff, else its binding's, as the job
   * carried it) — FAILED `WORKER_VERSION_UNSUPPORTED` with no artifact and no episode set. A binding that is no longer
   * readable counts as a cutoff (fail closed).
   * S12-P14 (DX-371): then a result that admits anything must be the job's (package, code digest, staged job digest),
   * else FAILED `WORKER_RESULT_MISMATCH` with nothing admitted.
   */
  private async admitWorker(result: AiNativeAnalysisResultIngest): Promise<AiNativeAnalysisResultIngest> {
    const judged = await this.store.withSystem(async (tx) => {
      const analysis = await tx.getAnalysis(result.analysis_id);
      if (!analysis) return null;
      let gated: AiNativeAnalysisKind | null = null;
      if (nonconformingWorker(result.reproducibility)) {
        let cutoff = analysis.spec.cutoff_utc_ms;
        const bindingRef = analysis.spec.inputs.binding_ref;
        if (cutoff === null && bindingRef !== null) {
          const binding = await tx.getBinding(bindingRef);
          cutoff = binding ? binding.body.cutoff_utc_ms : Number.MAX_SAFE_INTEGER;
        }
        if (labelCutoffGated(analysis.spec.kind, analysis.labels_allowed, cutoff)) gated = analysis.spec.kind;
      }
      return { gated, mismatch: resultMismatch(result, { kind: analysis.spec.kind, codeDigest: analysis.code_digest, jobDigest: this.stagedJobDigest(result) }) };
    });
    if (judged?.gated) return refusedWorkerResult(result, judged.gated);
    return judged?.mismatch ? mismatchedWorkerResult(result, judged.mismatch) : result;
  }

  /** S12-P14 (DX-371): the digest of the job document staged for this attempt, or null when none is staged (in-memory harness). */
  private stagedJobDigest(result: AiNativeAnalysisResultIngest): string | null {
    if (!this.config.AI_NATIVE_ARTIFACT_ROOT) return null;
    const { attemptDir } = stagingDirectory(resolveFromRepository(this.config.AI_NATIVE_ARTIFACT_ROOT), result.analysis_id, result.attempt_id);
    const jobFile = join(attemptDir, "job.json");
    if (!existsSync(jobFile)) return null;
    try {
      return sha256Digest(JSON.parse(readFileSync(jobFile, "utf8")) as unknown);
    } catch {
      return "sha256:unreadable-staged-job"; // a staged job that cannot be read matches no reported digest (fail closed)
    }
  }

  /**
   * A terminal state decided by the control side (input bars unavailable,
   * runner spawn failure, missing worker result, wall-clock kill without a
   * result): FAILED or TIMED_OUT with a reason and no artifact.
   * S10-B1 (BR-43, DX-294): CANCELLED too — a QUEUED attempt the user or a
   * task STOP cancelled, or a cancelled process that wrote no result.
   */
  async failByControl(attemptId: string, status: "FAILED" | "TIMED_OUT" | /* S10-B1 */ "CANCELLED", reason: string, detail: string, release: "TERMINAL_RESULT" | "DISPATCH_FAILED" = "TERMINAL_RESULT", stderrTail = ""): Promise<boolean> {
    const now = this.clock.now();
    const changed = await this.store.withSystem(async (tx) => {
      const latest = (await tx.attemptStatesOf(attemptId)).at(-1);
      if (!latest || TERMINAL_ANALYSIS_STATUSES.has(latest.status)) return false;
      await tx.insertAttemptState({
        ...latest, seq: latest.seq + 1, status, reason_code: reason,
        detail: { stdout_tail: "", stderr_tail: stderrTail.slice(-AI_NATIVE_ANALYSIS_LIMITS.tailChars), usage: null, reproducibility: null,
          coverage: null, episode_set: null, failure: { code: reason, detail: detail.slice(0, 500) } },
        at_utc_ms: now,
      });
      await this.governor.release(tx, attemptId, release, now);
      const outbox = await tx.outboxOf(attemptId);
      if (outbox) await tx.ackOutbox(outbox.outbox_id, now);
      return true;
    });
    if (changed) this.wakeup.wake();
    if (changed) await this.announce(attemptId); // S10-B1 (BR-40)
    return changed;
  }

  private check(states: readonly AttemptStateRow[], analysisId: string, fencingToken: number): AttemptStateRow {
    const current = states.at(-1);
    if (!current || current.analysis_id !== analysisId) throw analysisNotReadable();
    if (current.fencing_token !== fencingToken) throw new AiNativeError("ANALYSIS_RESULT_CONFLICT", "The fencing token is not the attempt's.", 409);
    return current;
  }

  private async append(current: AttemptStateRow, status: AiNativeAnalysisStatus, reason: string | null, detail: Record<string, unknown> | null): Promise<number> {
    return this.store.withSystem(async (tx) => {
      const latest = (await tx.attemptStatesOf(current.attempt_id)).at(-1);
      if (!latest || latest.seq !== current.seq) throw new AiNativeError("ANALYSIS_RESULT_CONFLICT", "The attempt moved concurrently.", 409);
      const at = this.clock.now();
      await tx.insertAttemptState({ ...latest, seq: latest.seq + 1, status, reason_code: reason, detail, at_utc_ms: at });
      return at; // S11-C3 (BR-108): the row's time, for the queue wait
    });
  }

  /** Hash, size-check and move every artifact; anything that does not verify becomes NOT_PERSISTED. */
  private finalize(result: AiNativeAnalysisResultIngest, workspaceId: string, now: number): ArtifactManifestRow[] {
    const root = this.config.AI_NATIVE_ARTIFACT_ROOT ? resolveFromRepository(this.config.AI_NATIVE_ARTIFACT_ROOT) : null;
    let total = 0;
    return result.artifacts.map((artifact) => {
      const base = {
        artifact_id: newAiNativeId("art"),
        workspace_id: workspaceId,
        analysis_id: result.analysis_id,
        attempt_id: result.attempt_id,
        artifact_key: artifact.artifact_key,
        kind: artifact.kind,
        schema_version: artifact.schema_version,
        title: artifact.title,
        columns: artifact.columns,
        rows_count: artifact.rows_count,
        coverage: artifact.coverage,
        truncated: artifact.truncated,
        created_at_utc_ms: now,
        rows_dropped: artifact.rows_dropped ?? null, // S11-B3 (F14-01): the worker's count, stored on the public manifest
      };
      const notPersisted = (reason: string): ArtifactManifestRow => ({
        ...base, coverage: "PARTIAL", state: "NOT_PERSISTED", digest: null, size_bytes: null, storage_ref: null, inline_rows: null, not_persisted_reason: reason,
        rows_dropped: null, // S11-B3: a NOT_PERSISTED manifest carries a reason and nothing else
      });
      if (artifact.storage === "NOT_PERSISTED") return notPersisted(artifact.not_persisted_reason ?? "NOT_PERSISTED_BY_WORKER");
      // S3-B1-F1: a PLOT_SPEC is persisted only as the typed declarative row(s); anything else is not shown as a plot.
      if (artifact.kind === "PLOT_SPEC" && (artifact.storage !== "INLINE"
        || !(artifact.inline_rows ?? []).every((row) => AiNativePlotSpecRowSchema.safeParse(row).success))) {
        return notPersisted("PLOT_SPEC_INVALID");
      }
      const size = artifact.size_bytes ?? 0;
      if (total + size > AI_NATIVE_ANALYSIS_LIMITS.outputBytes) return notPersisted("OUTPUT_CAP_EXCEEDED");
      if (artifact.storage === "INLINE") {
        const rows = artifact.inline_rows ?? [];
        const text = canonicalJson(rows);
        const bytes = Buffer.byteLength(text, "utf8");
        if (bytes > AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax) return notPersisted("INLINE_ROWS_TOO_LARGE");
        if (sha256Digest(text) !== artifact.digest) return notPersisted("ARTIFACT_DIGEST_MISMATCH");
        total += bytes;
        return { ...base, state: "READY", digest: artifact.digest, size_bytes: bytes, storage_ref: null, inline_rows: rows, not_persisted_reason: null };
      }
      return this.finalizeStaged(artifact, base, root, result, notPersisted, (bytes) => { total += bytes; });
    });
  }

  private finalizeStaged(
    artifact: AiNativeAnalysisArtifactOut,
    base: Omit<ArtifactManifestRow, "state" | "digest" | "size_bytes" | "storage_ref" | "inline_rows" | "not_persisted_reason">,
    root: string | null,
    result: AiNativeAnalysisResultIngest,
    notPersisted: (reason: string) => ArtifactManifestRow,
    account: (bytes: number) => void,
  ): ArtifactManifestRow {
    if (!root) return notPersisted("ARTIFACT_ROOT_NOT_CONFIGURED");
    const { artifactDir } = stagingDirectory(root, result.analysis_id, result.attempt_id);
    const staged = join(artifactDir, artifact.staged_ref ?? "");
    // S12-P12: the target is named by attempt and artifact key, so an ingest retried after a failure that came after the move
    // (the file transport keeps the result for the next poll) finds the file it already moved instead of STAGED_FILE_MISSING.
    const storageRef = `${base.workspace_id}/${base.analysis_id}/${base.attempt_id}.${base.artifact_key}.jsonl`.replace(/[^A-Za-z0-9._/-]/g, "_");
    const target = join(root, storageRef);
    const source = artifact.staged_ref && existsSync(staged) ? staged : artifact.staged_ref && existsSync(target) ? target : null;
    if (source === null) return notPersisted("STAGED_FILE_MISSING");
    const stat = statSync(source);
    if (!stat.isFile() || stat.size !== artifact.size_bytes || stat.size > AI_NATIVE_ANALYSIS_LIMITS.outputBytes) return notPersisted("STAGED_FILE_SIZE_MISMATCH");
    const digest = `sha256:${createHash("sha256").update(readFileSync(source)).digest("hex")}`;
    if (digest !== artifact.digest) return notPersisted("ARTIFACT_DIGEST_MISMATCH");
    // S12-P14 (DX-372, QE-T080): the stored file is owner-only (0600, written by the worker) and so are the directories made for it,
    // so another user of the volume cannot list workspace / analysis / attempt ids either.
    mkdirSync(join(target, ".."), { recursive: true, mode: 0o700 });
    if (source === staged) renameSync(staged, target);
    account(stat.size);
    const preview = artifact.inline_rows === null ? null : artifact.inline_rows.slice(0, AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax);
    const previewFits = preview === null || Buffer.byteLength(canonicalJson(preview), "utf8") <= AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax;
    return { ...base, state: "READY", digest, size_bytes: stat.size, storage_ref: storageRef, inline_rows: previewFits ? preview : null, not_persisted_reason: null };
  }
}
