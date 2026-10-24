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
}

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
  ) {
    if (!config.AI_NATIVE_ARTIFACT_ROOT) throw new Error("AI_NATIVE_FILE_TRANSPORT_ROOT_NOT_CONFIGURED");
    this.root = resolveFromRepository(config.AI_NATIVE_ARTIFACT_ROOT);
    this.dir = join(this.root, "transport");
  }

  /** True while at least one worker heartbeat is younger than `heartbeatFreshMs`. */
  available(): boolean {
    const now = this.now();
    return this.list("workers", WORKER_FILE).some((name) => {
      const beat = this.readJson(join(this.dir, "workers", name)) as { schema_version?: unknown; at_utc_ms?: unknown } | null;
      return beat?.schema_version === FILE_TRANSPORT_WORKER_SCHEMA && typeof beat.at_utc_ms === "number"
        && now - beat.at_utc_ms <= FILE_TRANSPORT_LIMITS.heartbeatFreshMs && beat.at_utc_ms <= now + FILE_TRANSPORT_LIMITS.heartbeatFreshMs;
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
    for (const name of this.list("running", ATTEMPT_FILE)) {
      const attemptId = name.slice(0, -5);
      if (this.seenRunning.has(attemptId)) continue;
      const envelope = this.envelopeOf(attemptId);
      const report = this.readJson(join(this.dir, "running", name)) as { schema_version?: unknown; attempt_id?: unknown } | null;
      if (!envelope || report?.schema_version !== FILE_TRANSPORT_RUNNING_SCHEMA || report.attempt_id !== attemptId) continue;
      try {
        await this.ingest.ingest({
          schema_version: "ai_native.analysis_result.v1", analysis_id: envelope.analysis_id, attempt_id: attemptId, fencing_token: envelope.fencing_token,
          status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null,
          coverage: null, episode_set: null, failure: null,
        });
        this.seenRunning.add(attemptId);
      } catch (error) {
        // The attempt is already terminal (cancelled while queued) or fenced: stop the process, its result would be refused.
        if ((error as { code?: unknown }).code === "ANALYSIS_RESULT_CONFLICT") {
          this.cancel(attemptId, "ATTEMPT_NOT_RUNNABLE");
          this.seenRunning.add(attemptId);
        } else {
          this.logger.warn(`running report not ingested: ${error instanceof Error ? error.message : "unknown"}`);
        }
      }
    }
    for (const name of this.list("results", ATTEMPT_FILE)) {
      const attemptId = name.slice(0, -5);
      const envelope = this.envelopeOf(attemptId);
      const marker = this.readJson(join(this.dir, "results", name)) as {
        schema_version?: unknown; attempt_id?: unknown; exit_code?: unknown; killed?: unknown; cancel_reason?: unknown; stderr_tail?: unknown;
      } | null;
      if (!envelope || marker?.schema_version !== FILE_TRANSPORT_RESULT_SCHEMA || marker.attempt_id !== attemptId) continue;
      const cancelReason = typeof marker.cancel_reason === "string" && /^[A-Z][A-Z0-9_]{2,159}$/.test(marker.cancel_reason) ? marker.cancel_reason : null;
      try {
        await settleWorkerExit(this.ingest, attemptId, this.abs(envelope.out_file), {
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
      const claim = join(this.dir, "claims", name);
      if (existsSync(claim)) renameSync(claim, join(this.dir, "acked", `${attemptId}.claim.json`));
      this.seenRunning.delete(attemptId);
    }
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
    const raw = (this.readJson(join(this.dir, "claims", file)) ?? this.readJson(join(this.dir, "jobs", file))) as Partial<FileTransportEnvelope> | null;
    if (!raw || raw.schema_version !== FILE_TRANSPORT_JOB_SCHEMA || raw.attempt_id !== attemptId || typeof raw.analysis_id !== "string"
      || typeof raw.fencing_token !== "number" || typeof raw.out_file !== "string") {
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
