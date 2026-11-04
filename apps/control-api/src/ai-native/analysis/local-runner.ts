/**
 * S3-B1 · LocalSubprocessRunner (DX-95; dev / test cells only, flag
 * `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER`, default false).
 *
 * A transport that runs the worker package `apps/portal/backend/src/portal_api/ai_native`
 * as a child process of the control-api:
 *
 *   <AI_NATIVE_ANALYSIS_PYTHON> -I -B <AI_NATIVE_ANALYSIS_WORKER_DIR>/worker.py
 *     --job <staging>/<analysis_id>/<attempt_id>/job.json
 *     --out <staging>/<analysis_id>/<attempt_id>/result.json
 *     --artifact-dir <staging>/<analysis_id>/<attempt_id>/artifacts
 *
 * (`-I` isolated mode cannot import the package from the working directory,
 * so the worker's `worker.py` launcher puts its own directory on `sys.path`;
 * `-m ai_native_analysis.run_job` as first written in DX-95 does not work
 * under `-I`.) `<staging>` is `<AI_NATIVE_ARTIFACT_ROOT>/staging`, or a
 * directory under the OS temp dir when no root is configured (staged files
 * then end NOT_PERSISTED). The child gets an empty environment except
 * PATH / locale / hash seed: no proxy, no credential. It is killed (process
 * group, SIGTERM then SIGKILL 2 s later) at `budget.wall_ms + 10 s`.
 *
 * S4-B2 (DX-119): a job published on `ai_native.preview.v1` runs the
 * preview launcher `<AI_NATIVE_ANALYSIS_WORKER_DIR>/preview.py` (package
 * `ai_native_preview`) with `AI_NATIVE_PREVIEW_PYTHON` when set (the portal
 * backend runtime, RESEARCH_CHILD loader), else `AI_NATIVE_ANALYSIS_PYTHON`;
 * the argv, environment, kill and ingest rules are the same.
 *
 * The runner reports RUNNING only after the OS confirms the spawn, then
 * ingests the result file through the same state machine as the ingress
 * route. Exit codes of the worker: 0 result written; 2 command-line error;
 * 3 result not writable; 4 no addressable ids. A missing or invalid result
 * ends the attempt FAILED (`WORKER_RESULT_MISSING` / `WORKER_RESULT_INVALID`),
 * a kill without a result TIMED_OUT (`WALL_TIME_LIMIT`), a spawn error
 * FAILED (`RUNNER_SPAWN_FAILED`). It is not a sandbox: rlimits are applied by
 * the worker itself on a best-effort basis; the container is the real
 * enforcement (BR).
 *
 * S10-B1 (BR-43, F6-14; DX-294): `cancel(attemptId)` sends the same
 * SIGTERM → SIGKILL 2 s sequence to a live child; the worker's own
 * CANCELLED result is ingested as usual, and a cancelled child that wrote
 * none ends CANCELLED by control with the cancel reason. A child whose
 * RUNNING report is refused (the attempt was cancelled or fenced while the
 * job was being published) is stopped the same way. The kill grace and the
 * SIGKILL delay are injectable (`LOCAL_RUNNER_TIMING`) so the wall-clock
 * kill path is tested with short limits; the defaults are unchanged.
 *
 * S11-B3 (F14-04, BR-36): the runner declares `durableCancel` and lists its
 * live attempts, so the dispatcher of this replica stops a child whose
 * attempt another replica stored a cancel request for (at the dispatcher's
 * existing cadence, no new timer). How a finished child's outcome is
 * ingested is `settleWorkerExit`, shared with the file staging transport.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Inject, Injectable, Logger, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_ANALYSIS_LIMITS } from "../session.contract";
import { AiNativeAnalysisResultIngestSchema, type AiNativeAnalysisJob } from "./analysis.contract";
import type { AiNativePreviewJob } from "../authoring/authoring.contract";
import { AiNativeAnalysisIngestService, resolveFromRepository, stagingDirectory } from "./analysis.ingest";
import { AI_NATIVE_PREVIEW_SUBJECT, type AiNativeAnalysisTransport, type AiNativeJobSubject } from "./analysis.ports";

export const LOCAL_RUNNER_KILL_GRACE_MS = 10_000;
const SIGKILL_AFTER_MS = 2_000;

/** S10-B1 (F6-14): the kill timing; tests inject short values, the module binds none (defaults above). */
export const LOCAL_RUNNER_TIMING = Symbol("LOCAL_RUNNER_TIMING");
export interface LocalRunnerTiming {
  killGraceMs: number;
  sigkillAfterMs: number;
}

/** S11-B3 (BR-36): what the runner observed of one finished worker process. */
export interface WorkerExitFacts {
  /** The process exit code, or null when a signal ended it. */
  code: number | null;
  /** The wall-clock limit killed it (SIGTERM, then SIGKILL). */
  killed: boolean;
  /** A cancel stopped it (the request's reason), else null. */
  cancelReason: string | null;
  stderr: string;
}

/**
 * The outcome of one finished worker process through the ingest state
 * machine (S10-B1 rules, unchanged): a schema-valid terminal result file is
 * ingested; an invalid one ends FAILED `WORKER_RESULT_INVALID`; no file ends
 * CANCELLED with the cancel reason, TIMED_OUT `WALL_TIME_LIMIT` after a kill,
 * else FAILED `WORKER_RESULT_MISSING`. S11-B3: shared by the local runner and
 * the file staging transport.
 */
export async function settleWorkerExit(ingest: Pick<AiNativeAnalysisIngestService, "ingest" | "failByControl">, attemptId: string, outFile: string,
  facts: WorkerExitFacts): Promise<void> {
  const { code, killed, cancelReason, stderr } = facts;
  if (existsSync(outFile)) {
    let parsed: ReturnType<typeof AiNativeAnalysisResultIngestSchema.safeParse> | null = null;
    try {
      parsed = AiNativeAnalysisResultIngestSchema.safeParse(JSON.parse(readFileSync(outFile, "utf8")));
    } catch {
      parsed = null;
    }
    if (parsed?.success && parsed.data.status !== "RUNNING" && parsed.data.attempt_id === attemptId) {
      await ingest.ingest(parsed.data);
      return;
    }
    await ingest.failByControl(attemptId, "FAILED", "WORKER_RESULT_INVALID", `The worker wrote a result that does not match the contract (exit ${code ?? "signal"}).`, "TERMINAL_RESULT", stderr);
    return;
  }
  if (cancelReason !== null && !killed) {
    // S10-B1 (BR-43): a cancelled child that wrote no result.
    await ingest.failByControl(attemptId, "CANCELLED", cancelReason, "The worker was stopped on cancel before it wrote a result.", "TERMINAL_RESULT", stderr);
    return;
  }
  if (killed) {
    await ingest.failByControl(attemptId, "TIMED_OUT", "WALL_TIME_LIMIT", "The worker was stopped at its wall limit before it wrote a result.", "TERMINAL_RESULT", stderr);
    return;
  }
  await ingest.failByControl(attemptId, "FAILED", "WORKER_RESULT_MISSING", `The worker exited (code ${code ?? "signal"}) without a result.`, "TERMINAL_RESULT", stderr);
}

export type LocalRunnerConfig = Pick<ControlApiConfig, "AI_NATIVE_ANALYSIS_WORKER_DIR" | "AI_NATIVE_ANALYSIS_PYTHON" | "AI_NATIVE_ARTIFACT_ROOT">
  & Partial<Pick<ControlApiConfig, "AI_NATIVE_PREVIEW_PYTHON">>;

/** The exact argv the runner uses (exported for tests and the report); S4-B2: the preview subject picks `preview.py`. */
export function localRunnerCommand(config: LocalRunnerConfig, files: { job: string; out: string; artifactDir: string },
  subject: AiNativeJobSubject = "ai_native.analysis.v1"): { command: string; args: string[]; cwd: string } {
  const workerDir = resolveFromRepository(config.AI_NATIVE_ANALYSIS_WORKER_DIR);
  const preview = subject === AI_NATIVE_PREVIEW_SUBJECT;
  return {
    command: preview && config.AI_NATIVE_PREVIEW_PYTHON ? config.AI_NATIVE_PREVIEW_PYTHON : config.AI_NATIVE_ANALYSIS_PYTHON,
    // -B: no bytecode written into the worker tree (-I ignores PYTHONDONTWRITEBYTECODE).
    args: ["-I", "-B", join(workerDir, preview ? "preview.py" : "worker.py"), "--job", files.job, "--out", files.out, "--artifact-dir", files.artifactDir],
    cwd: workerDir,
  };
}

@Injectable()
export class LocalSubprocessRunner implements AiNativeAnalysisTransport {
  readonly name = "LOCAL_SUBPROCESS" as const;
  /* S11-B3 (F14-04): every replica's runner is polled by its own dispatcher for stored cancel requests. */
  readonly durableCancel = true;
  private readonly logger = new Logger("AiNativeLocalRunner");
  private readonly inflight = new Set<Promise<void>>();
  /* S10-B1 (BR-43): the stop function of each live child, by attempt id. */
  private readonly live = new Map<string, (reason: string) => void>();
  private readonly timing: LocalRunnerTiming;

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: LocalRunnerConfig,
    @Inject(AiNativeAnalysisIngestService) private readonly ingest: AiNativeAnalysisIngestService,
    @Optional() @Inject(LOCAL_RUNNER_TIMING) timing: LocalRunnerTiming | null = null,
  ) {
    this.timing = timing ?? { killGraceMs: LOCAL_RUNNER_KILL_GRACE_MS, sigkillAfterMs: SIGKILL_AFTER_MS };
  }

  /** S10-B1 (BR-43, DX-294): SIGTERM (then SIGKILL) the live child of `attemptId`; false when this runner holds none. */
  cancel(attemptId: string, reason: string): boolean {
    const stop = this.live.get(attemptId);
    if (!stop) return false;
    stop(reason);
    return true;
  }

  available(): boolean {
    return true;
  }

  /** S11-B3 (F14-04): the attempts whose children this runner holds now. */
  liveAttempts(): string[] {
    return [...this.live.keys()];
  }

  /** Resolves when every child started by this runner has been reaped and ingested (tests). */
  async whenIdle(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  async publish(subject: AiNativeJobSubject, job: AiNativeAnalysisJob | AiNativePreviewJob): Promise<void> {
    const root = this.config.AI_NATIVE_ARTIFACT_ROOT ? resolveFromRepository(this.config.AI_NATIVE_ARTIFACT_ROOT) : join(tmpdir(), "ai-native-analysis");
    const { attemptDir, artifactDir } = stagingDirectory(root, job.analysis_id, job.attempt_id);
    mkdirSync(artifactDir, { recursive: true });
    const files = { job: join(attemptDir, "job.json"), out: join(attemptDir, "result.json"), artifactDir };
    writeFileSync(files.job, JSON.stringify(job));
    const run = this.run(job, files, subject).finally(() => this.inflight.delete(run));
    this.inflight.add(run);
  }

  private run(job: AiNativeAnalysisJob | AiNativePreviewJob, files: { job: string; out: string; artifactDir: string }, subject: AiNativeJobSubject): Promise<void> {
    const { command, args, cwd } = localRunnerCommand(this.config, files, subject);
    return new Promise<void>((resolveRun) => {
      let stderr = "";
      let killed = false;
      let settled = false;
      let cancelReason: string | null = null; // S10-B1 (BR-43)
      let terminating = false;
      const child = spawn(command, args, {
        cwd,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1", PYTHONHASHSEED: "0" },
        stdio: ["ignore", "ignore", "pipe"],
        detached: true,
      });
      const killGroup = (signal: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, signal);
        } catch {
          // already gone
        }
      };
      // S10-B1: one terminate path for the wall limit, a cancel and a refused RUNNING report (SIGTERM, SIGKILL after the delay, once).
      const terminate = () => {
        if (terminating) return;
        terminating = true;
        killGroup("SIGTERM");
        setTimeout(() => killGroup("SIGKILL"), this.timing.sigkillAfterMs).unref();
      };
      const timer = setTimeout(() => {
        killed = true;
        terminate();
      }, job.budget.wall_ms + this.timing.killGraceMs);
      this.live.set(job.attempt_id, (reason) => {
        cancelReason = cancelReason ?? reason;
        terminate();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-AI_NATIVE_ANALYSIS_LIMITS.tailChars);
      });
      const finish = async (work: () => Promise<unknown>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.live.delete(job.attempt_id); // S10-B1
        try {
          await work();
        } catch (error) {
          this.logger.warn(`ingest after run failed: ${error instanceof Error ? error.message : "unknown"}`);
        }
        resolveRun();
      };
      child.on("spawn", () => {
        void this.ingest.ingest({
          schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
          status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null,
          coverage: null, episode_set: null, failure: null,
        }).catch((error: unknown) => {
          // S10-B1 (BR-43): the attempt is already terminal (cancelled while publishing) or fenced: stop the child, its result would be refused.
          if ((error as { code?: unknown }).code === "ANALYSIS_RESULT_CONFLICT") {
            cancelReason = cancelReason ?? "ATTEMPT_NOT_RUNNABLE";
            terminate();
          }
        });
      });
      child.on("error", () => {
        void finish(() => this.ingest.failByControl(job.attempt_id, "FAILED", "RUNNER_SPAWN_FAILED", "The analysis worker could not be started.", "TERMINAL_RESULT", stderr));
      });
      // S11-B3: the outcome rules live in `settleWorkerExit` (shared with the file staging transport).
      child.on("close", (code) => {
        void finish(() => settleWorkerExit(this.ingest, job.attempt_id, files.out, { code, killed, cancelReason, stderr }));
      });
    });
  }
}
