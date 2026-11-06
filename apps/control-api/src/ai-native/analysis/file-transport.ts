/**
 * S11-B3 · FileStagingAnalysisTransport (BR-36 / F6-01, F14-04): the
 * deployment transport of `AI_NATIVE_ANALYSIS_TRANSPORT` for a worker that
 * runs in its own container and shares one directory with the control-api.
 *
 * Layout under `<AI_NATIVE_ARTIFACT_ROOT>/transport/` (file names are the
 * attempt id, `ana_…`; every write is a temp file in `tmp/` renamed into
 * place, so a reader never sees half a file):
 *
 *   jobs/<attempt>.json      control → worker: the id-only envelope
 *                            (`ai_native.transport_job.v1`: subject, ids,
 *                            fencing token, wall budget and the staged job,
 *                            result and artifact paths relative to the root)
 *   claims/<attempt>.json    the worker claims a job by renaming it here
 *   running/<attempt>.json   worker → control: the OS confirmed the spawn
 *   results/<attempt>.json   worker → control: the process ended (exit code,
 *                            wall kill, cancel reason, stderr tail)
 *   acked/<attempt>.json     control: the result was ingested (claim kept
 *                            beside it as `<attempt>.claim.json`)
 *   cancel/<attempt>.json    control → worker: stop this attempt
 *   workers/<worker>.json    worker heartbeat (`ai_native.transport_worker.v1`)
 *
 * The job document itself is staged where the local runner stages it
 * (`<root>/staging/<analysis>/<attempt>/job.json`, `analysis.ingest.ts`), so
 * a job of 8 192 bars never travels in a message (DX-S3-B1-7) and the
 * artifacts land where the ingest finalizes them. The worker side is
 * `portal_api/ai_native/ai_native_runtime/transport.py`.
 *
 * Available only while a worker heartbeat is fresh (30 s): with no worker the
 * create routes keep their 503 and nothing is queued as RUNNING. Bounds: at
 * most 64 unclaimed jobs (a full queue fails the publish, the dispatcher
 * releases the slot and retries at its cadence), a job file of at most
 * 32 MiB, envelopes and markers of at most 16 KiB, at most 256 files read
 * per directory per poll.
 *
 * `poll()` runs on the dispatcher's existing cadence: RUNNING reports are
 * ingested once per process (a refused report — the attempt was cancelled or
 * fenced while queued — writes a cancel file so the worker stops it), results
 * go through `settleWorkerExit` exactly like the local runner's child, then
 * the marker and the claim move to `acked/`. `cancel()` writes the cancel
 * file of a job or claim it can see (`durableCancel`: any replica that shares
 * the directory can stop it).
 *
 * What it never does: carry a credential, a URL or the job body in a marker,
 * delete a file (acked markers stay for the cleanup tool, BR-107), follow a
 * path outside the root, or report RUNNING / a result the worker did not
 * write. Compose wiring of the worker service is a proposal (S11-B3 as-built).
 *
 * A4-D (QA-07, QE-J10): with a claim fence (`AI_NATIVE_WORKER_TAKEOVER=true`,
 * `worker-fence.ts`, migration 205) two or more worker replicas share the
 * directory. Each RUNNING report holds its (attempt, claim epoch) for the
 * reporting instance; a claim whose holder's heartbeat is stale while another
 * instance heartbeats is taken over (compare-and-set in the ledger) and
 * offered again as the next epoch (envelope `claim_epoch`, result path
 * `result.e<n>.json`, markers `<attempt>.e<n>.json`); a result is handed to
 * the ingest only after the ledger settled it for its own epoch and instance,
 * so the late result of a superseded replica is refused (REFUSED
 * `WORKER_LEASE_FENCED`, the marker kept as `acked/<attempt>.e<n>.<worker>.refused.json`)
 * and changes nothing. Without the fence nothing of this runs (the S11 path).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { Logger } from "@nestjs/common";

import { AI_NATIVE_ANALYSIS_LIMITS } from "../session.contract";
import type { AiNativeAnalysisJob } from "./analysis.contract";
import type { AiNativePreviewJob } from "../authoring/authoring.contract";
import { type AiNativeAnalysisIngestService, resolveFromRepository, stagingDirectory } from "./analysis.ingest";
import type { AiNativeAnalysisTransport, AiNativeJobSubject } from "./analysis.ports";
import { settleWorkerExit } from "./local-runner";
import { type AiNativeWorkerFence, WORKER_INSTANCE_ID } from "./worker-fence"; // A4-D

export const FILE_TRANSPORT_JOB_SCHEMA = "ai_native.transport_job.v1" as const;
export const FILE_TRANSPORT_RUNNING_SCHEMA = "ai_native.transport_running.v1" as const;
export const FILE_TRANSPORT_RESULT_SCHEMA = "ai_native.transport_result.v1" as const;
export const FILE_TRANSPORT_CANCEL_SCHEMA = "ai_native.transport_cancel.v1" as const;
export const FILE_TRANSPORT_WORKER_SCHEMA = "ai_native.transport_worker.v1" as const;

/** The transport bounds; the worker side (`transport.py` `LIMITS`) reads the same numbers (checked by a spec). */
export const FILE_TRANSPORT_LIMITS = Object.freeze({
  maxPendingJobs: 64,
  maxJobBytes: 33_554_432,
  maxMarkerBytes: 16_384,
  heartbeatFreshMs: 30_000,
  maxScanFiles: 256,
});

export const FILE_TRANSPORT_DIRS = ["jobs", "claims", "running", "results", "acked", "cancel", "workers", "tmp"] as const;

const ATTEMPT_FILE = /^(ana_[a-z2-7]{20})\.json$/;
const WORKER_FILE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.json$/;
/** A4-D: a RUNNING or result marker of claim epoch 1 (`<attempt>.json`) or of a later epoch (`<attempt>.e<n>.json`). */
const MARKER_FILE = /^(ana_[a-z2-7]{20})(?:\.e([2-9]))?\.json$/;

/** A4-D: the marker file name of an attempt's claim epoch (epoch 1 keeps the S11 name). */
export function fileTransportMarkerName(attemptId: string, epoch: number): string {
  return epoch === 1 ? `${attemptId}.json` : `${attemptId}.e${epoch}.json`;
}

/** A4-D: one worker heartbeat file as the ADMIN workers read lists it. */
export interface FileTransportWorkerBeat {
  worker_id: string;
  at_utc_ms: number;
  fresh: boolean;
}

export interface FileTransportEnvelope {
  schema_version: typeof FILE_TRANSPORT_JOB_SCHEMA;
  subject: AiNativeJobSubject;
  analysis_id: string;
  attempt_id: string;
  fencing_token: number;
  wall_ms: number;
  job_file: string;
  out_file: string;
  artifact_dir: string;
  issued_at_utc_ms: number;
  /** A4-D: the claim epoch the envelope offers (absent = 1, the S11 envelope). */
  claim_epoch?: number;
}

const epochOf = (envelope: Pick<FileTransportEnvelope, "claim_epoch">): number => envelope.claim_epoch ?? 1;
const instanceOf = (value: unknown): string | null => (typeof value === "string" && WORKER_INSTANCE_ID.test(value) ? value : null);

export type FileTransportConfig = { AI_NATIVE_ARTIFACT_ROOT: string };

/** Built by the module factory (not a DI class): the root comes from the config, the ingest and the clock from the caller. */
export class FileStagingAnalysisTransport implements AiNativeAnalysisTransport {
  readonly name = "FILE_STAGING" as const;
  readonly durableCancel = true;
  private readonly logger = new Logger("AiNativeFileTransport");
  private readonly root: string;
  private readonly dir: string;
  /* RUNNING reports already ingested by this replica (a report is a file that stays until its result is acked). */
  private readonly seenRunning = new Set<string>();

  constructor(
    config: FileTransportConfig,
    private readonly ingest: Pick<AiNativeAnalysisIngestService, "ingest" | "failByControl">,
    private readonly now: () => number = Date.now,
    /* A4-D: the claim fence (null = one shared claim per attempt, the S11 behaviour). */
    private readonly fence: AiNativeWorkerFence | null = null,
  ) {
    if (!config.AI_NATIVE_ARTIFACT_ROOT) throw new Error("AI_NATIVE_FILE_TRANSPORT_ROOT_NOT_CONFIGURED");
    this.root = resolveFromRepository(config.AI_NATIVE_ARTIFACT_ROOT);
    this.dir = join(this.root, "transport");
  }

  /** True while at least one worker heartbeat is younger than `heartbeatFreshMs`. */
  available(): boolean {
    return this.workers().some((beat) => beat.fresh);
  }

  /** True when the claim fence is wired (A4-D). */
  fenced(): boolean {
    return this.fence !== null;
  }

  /** A4-D: the worker heartbeats of the directory (bounded by `maxScanFiles`), each with its freshness at this replica's clock. */
  workers(): FileTransportWorkerBeat[] {
    const now = this.now();
    return this.list("workers", WORKER_FILE).flatMap((name) => {
      const beat = this.readJson(join(this.dir, "workers", name)) as { schema_version?: unknown; worker_id?: unknown; at_utc_ms?: unknown } | null;
      if (beat?.schema_version !== FILE_TRANSPORT_WORKER_SCHEMA || typeof beat.at_utc_ms !== "number") return [];
      const workerId = instanceOf(beat.worker_id) ?? name.slice(0, -5);
      const fresh = now - beat.at_utc_ms <= FILE_TRANSPORT_LIMITS.heartbeatFreshMs && beat.at_utc_ms <= now + FILE_TRANSPORT_LIMITS.heartbeatFreshMs;
      return [{ worker_id: workerId, at_utc_ms: beat.at_utc_ms, fresh }];
    });
  }

  async publish(subject: AiNativeJobSubject, job: AiNativeAnalysisJob | AiNativePreviewJob): Promise<void> {
    this.ensureDirs();
    if (this.list("jobs", ATTEMPT_FILE).length >= FILE_TRANSPORT_LIMITS.maxPendingJobs) throw new Error("AI_NATIVE_FILE_TRANSPORT_FULL");
    const text = JSON.stringify(job);
    if (Buffer.byteLength(text, "utf8") > FILE_TRANSPORT_LIMITS.maxJobBytes) throw new Error("AI_NATIVE_FILE_TRANSPORT_JOB_TOO_LARGE");
    const { attemptDir, artifactDir } = stagingDirectory(this.root, job.analysis_id, job.attempt_id);
    mkdirSync(artifactDir, { recursive: true });
    const jobFile = join(attemptDir, "job.json");
    this.atomicWrite(jobFile, text);
    const envelope: FileTransportEnvelope = {
      schema_version: FILE_TRANSPORT_JOB_SCHEMA,
      subject,
      analysis_id: job.analysis_id,
      attempt_id: job.attempt_id,
      fencing_token: job.fencing_token,
      wall_ms: job.budget.wall_ms,
      job_file: this.rel(jobFile),
      out_file: this.rel(join(attemptDir, "result.json")),
      artifact_dir: this.rel(artifactDir),
      issued_at_utc_ms: this.now(),
    };
    this.atomicWrite(join(this.dir, "jobs", `${job.attempt_id}.json`), JSON.stringify(envelope));
  }

  /** Writes the cancel file of a job or claim this directory holds (idempotent); false when no worker can see the attempt here. */
  cancel(attemptId: string, reason: string): boolean {
    if (!/^ana_[a-z2-7]{20}$/.test(attemptId) || !/^[A-Z][A-Z0-9_]{2,159}$/.test(reason)) return false;
    const file = `${attemptId}.json`;
    const held = existsSync(join(this.dir, "claims", file)) || existsSync(join(this.dir, "jobs", file));
    if (!held || existsSync(join(this.dir, "results", file)) || existsSync(join(this.dir, "acked", file))) return false;
    const target = join(this.dir, "cancel", file);
    if (!existsSync(target)) {
      this.ensureDirs();
      this.atomicWrite(target, JSON.stringify({ schema_version: FILE_TRANSPORT_CANCEL_SCHEMA, attempt_id: attemptId, reason_code: reason, requested_at_utc_ms: this.now() }));
    }
    return true;
  }

  /** The attempts a worker has claimed and not yet reported a result for (bounded by `maxScanFiles`). */
  liveAttempts(): string[] {
    return this.list("claims", ATTEMPT_FILE).filter((name) => !existsSync(join(this.dir, "results", name))).map((name) => name.slice(0, -5));
  }

  /** Ingest the RUNNING reports and the results the workers wrote (the dispatcher's cadence). */
  async poll(): Promise<void> {
    if (this.fence) await this.takeOverStale(this.fence); // A4-D
    for (const name of this.list("running", this.fence ? MARKER_FILE : ATTEMPT_FILE)) {
      const [, attemptId, suffix] = MARKER_FILE.exec(name)!;
      const epoch = suffix ? Number(suffix) : 1;
      const seenKey = epoch === 1 ? attemptId! : `${attemptId}#${epoch}`;
      if (this.seenRunning.has(seenKey)) continue;
      const envelope = this.envelopeOf(attemptId!);
      const report = this.readJson(join(this.dir, "running", name)) as { schema_version?: unknown; attempt_id?: unknown; worker_id?: unknown; claim_epoch?: unknown } | null;
      if (!envelope || report?.schema_version !== FILE_TRANSPORT_RUNNING_SCHEMA || report.attempt_id !== attemptId) continue;
      if (this.fence) {
        // A4-D: a report of another epoch than the one offered is not this claim's; the reporting instance holds the epoch or is fenced.
        if (epochOf(envelope) !== epoch || (report.claim_epoch ?? 1) !== epoch) continue;
        const workerId = instanceOf(report.worker_id);
        if (workerId === null || await this.fence.hold(attemptId!, epoch, workerId, this.now()) !== "HELD") {
          this.seenRunning.add(seenKey);
          continue;
        }
      }
      try {
        await this.ingest.ingest({
          schema_version: "ai_native.analysis_result.v1", analysis_id: envelope.analysis_id, attempt_id: attemptId!, fencing_token: envelope.fencing_token,
          status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null,
          coverage: null, episode_set: null, failure: null,
        });
        this.seenRunning.add(seenKey);
      } catch (error) {
        // The attempt is already terminal (cancelled while queued) or fenced: stop the process, its result would be refused.
        if ((error as { code?: unknown }).code === "ANALYSIS_RESULT_CONFLICT") {
          this.cancel(attemptId!, "ATTEMPT_NOT_RUNNABLE");
          this.seenRunning.add(seenKey);
        } else {
          this.logger.warn(`running report not ingested: ${error instanceof Error ? error.message : "unknown"}`);
        }
      }
    }
    for (const name of this.list("results", this.fence ? MARKER_FILE : ATTEMPT_FILE)) {
      const [, attemptId, suffix] = MARKER_FILE.exec(name)!;
      const epoch = suffix ? Number(suffix) : 1;
      const marker = this.readJson(join(this.dir, "results", name)) as {
        schema_version?: unknown; attempt_id?: unknown; exit_code?: unknown; killed?: unknown; cancel_reason?: unknown; stderr_tail?: unknown;
        worker_id?: unknown; claim_epoch?: unknown;
      } | null;
      if (marker?.schema_version !== FILE_TRANSPORT_RESULT_SCHEMA || marker.attempt_id !== attemptId) continue;
      if (this.fence) {
        // A4-D, the refusal point: only the ledger's holder of this epoch reaches the ingest; a superseded replica's late result is recorded and set aside.
        if ((marker.claim_epoch ?? 1) !== epoch) continue;
        const workerId = instanceOf(marker.worker_id);
        if (workerId === null || !(await this.fence.settle(attemptId!, epoch, workerId, this.now()))) {
          this.ensureDirs();
          renameSync(join(this.dir, "results", name), join(this.dir, "acked", `${attemptId}.e${epoch}.${workerId ?? "unknown"}.refused.json`));
          this.logger.warn(`late result of claim epoch ${epoch} refused (${workerId ?? "no instance id"}): WORKER_LEASE_FENCED`);
          continue;
        }
      }
      const envelope = this.envelopeOf(attemptId!);
      if (!envelope || (this.fence && epochOf(envelope) !== epoch)) continue;
      const cancelReason = typeof marker.cancel_reason === "string" && /^[A-Z][A-Z0-9_]{2,159}$/.test(marker.cancel_reason) ? marker.cancel_reason : null;
      try {
        await settleWorkerExit(this.ingest, attemptId!, this.abs(envelope.out_file), {
          code: typeof marker.exit_code === "number" && Number.isInteger(marker.exit_code) ? marker.exit_code : null,
          killed: marker.killed === true,
          cancelReason,
          stderr: typeof marker.stderr_tail === "string" ? marker.stderr_tail.slice(-AI_NATIVE_ANALYSIS_LIMITS.tailChars) : "",
        });
      } catch (error) {
        if ((error as { code?: unknown }).code !== "ANALYSIS_RESULT_CONFLICT") {
          this.logger.warn(`result not ingested, kept for the next poll: ${error instanceof Error ? error.message : "unknown"}`);
          continue;
        }
      }
      this.ensureDirs();
      renameSync(join(this.dir, "results", name), join(this.dir, "acked", name));
      const claim = join(this.dir, "claims", `${attemptId}.json`);
      if (existsSync(claim)) renameSync(claim, join(this.dir, "acked", epoch === 1 ? `${attemptId}.claim.json` : `${attemptId}.e${epoch}.claim.json`));
      for (let held = 1; held <= 9; held += 1) this.seenRunning.delete(held === 1 ? attemptId! : `${attemptId}#${held}`);
    }
  }

  /**
   * A4-D: every RUNNING report whose instance's heartbeat is stale, with no result for its epoch, while another instance
   * heartbeats: take the epoch over in the ledger (compare-and-set) and offer the attempt again as the next epoch. The offer
   * is written before the stale report is set aside, so a crash in between leaves a report the next pass only sets aside.
   */
  private async takeOverStale(fence: AiNativeWorkerFence): Promise<void> {
    const now = this.now();
    const beats = this.workers();
    const freshIds = new Set(beats.filter((beat) => beat.fresh).map((beat) => beat.worker_id));
    for (const name of this.list("running", MARKER_FILE)) {
      const [, attemptId, suffix] = MARKER_FILE.exec(name)!;
      const epoch = suffix ? Number(suffix) : 1;
      if (existsSync(join(this.dir, "results", fileTransportMarkerName(attemptId!, epoch)))) continue;
      const report = this.readJson(join(this.dir, "running", name)) as { attempt_id?: unknown; worker_id?: unknown } | null;
      const stale = instanceOf(report?.worker_id);
      if (report?.attempt_id !== attemptId || stale === null || freshIds.has(stale) || ![...freshIds].some((id) => id !== stale)) continue;
      const envelope = this.envelopeOf(attemptId!);
      if (!envelope) continue;
      if (epochOf(envelope) > epoch) {
        this.setAside(name, attemptId!, epoch); // already offered again (a pass that stopped after the offer)
        continue;
      }
      if (epochOf(envelope) !== epoch) continue;
      const outcome = await fence.takeOver(attemptId!, epoch, stale, now);
      if (outcome === "REFUSED") continue;
      const next = epoch + 1;
      const offered: FileTransportEnvelope = { ...envelope, claim_epoch: next, out_file: `staging/${envelope.analysis_id}/${attemptId}/result.e${next}.json`, issued_at_utc_ms: now };
      this.abs(offered.out_file);
      this.ensureDirs();
      this.atomicWrite(join(this.dir, "jobs", `${attemptId}.json`), JSON.stringify(offered));
      this.setAside(name, attemptId!, epoch);
      this.logger.warn(`claim epoch ${epoch} of ${attemptId} taken over from ${stale} (heartbeat stale); offered as epoch ${next}`);
    }
  }

  /** A4-D: the stale RUNNING report goes to `acked/` (kept for the cleanup tool); its seen mark is dropped. */
  private setAside(name: string, attemptId: string, epoch: number): void {
    this.ensureDirs();
    renameSync(join(this.dir, "running", name), join(this.dir, "acked", `${attemptId}.e${epoch}.running.json`));
    this.seenRunning.delete(epoch === 1 ? attemptId : `${attemptId}#${epoch}`);
  }

  // ---------------------------------------------------------------- helpers

  private ensureDirs(): void {
    for (const name of FILE_TRANSPORT_DIRS) mkdirSync(join(this.dir, name), { recursive: true });
  }

  /** At most `maxScanFiles` regular-file names of one transport directory that match `pattern`, sorted. */
  private list(name: (typeof FILE_TRANSPORT_DIRS)[number], pattern: RegExp): string[] {
    const path = join(this.dir, name);
    if (!existsSync(path)) return [];
    return readdirSync(path).filter((entry) => pattern.test(entry)).sort().slice(0, FILE_TRANSPORT_LIMITS.maxScanFiles);
  }

  private readJson(path: string): unknown {
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > FILE_TRANSPORT_LIMITS.maxMarkerBytes) return null;
      return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
      return null;
    }
  }

  /** The envelope of a claimed (or still queued) attempt, checked against the root; null when absent or not valid. */
  private envelopeOf(attemptId: string): FileTransportEnvelope | null {
    const file = `${attemptId}.json`;
    const claimed = this.readJson(join(this.dir, "claims", file)) as Partial<FileTransportEnvelope> | null;
    const queued = this.readJson(join(this.dir, "jobs", file)) as Partial<FileTransportEnvelope> | null;
    // A4-D: after a takeover the next epoch's offer (queued) supersedes the stale claim until a replica claims it.
    const raw = claimed && queued && (queued.claim_epoch ?? 1) > (claimed.claim_epoch ?? 1) ? queued : (claimed ?? queued);
    if (!raw || raw.schema_version !== FILE_TRANSPORT_JOB_SCHEMA || raw.attempt_id !== attemptId || typeof raw.analysis_id !== "string"
      || typeof raw.fencing_token !== "number" || typeof raw.out_file !== "string"
      || (raw.claim_epoch !== undefined && !(Number.isInteger(raw.claim_epoch) && raw.claim_epoch >= 1 && raw.claim_epoch <= 9))) {
      return null;
    }
    try {
      this.abs(raw.out_file);
    } catch {
      return null;
    }
    return raw as FileTransportEnvelope;
  }

  private rel(path: string): string {
    return relative(this.root, path).split(sep).join("/");
  }

  /** A root-relative path back to an absolute one; anything that leaves the root throws. */
  private abs(path: string): string {
    const full = resolve(this.root, path);
    if (full !== this.root && !full.startsWith(`${this.root}${sep}`)) throw new Error("AI_NATIVE_FILE_TRANSPORT_PATH_OUTSIDE_ROOT");
    return full;
  }

  private atomicWrite(target: string, text: string): void {
    const tmp = join(this.dir, "tmp", `${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
    mkdirSync(join(this.dir, "tmp"), { recursive: true });
    writeFileSync(tmp, text);
    renameSync(tmp, target);
  }
}
