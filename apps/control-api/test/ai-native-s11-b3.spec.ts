/**
 * S11-B3 · worker / runtime without a database (S11_COMMON DX-299…DX-308).
 *
 * Proves, item by item (each test fails on 5939a3a5):
 * - F14-01: the worker's `rows_dropped` reaches the public artifact manifest
 *   (INLINE truncated, in-process scan), never on NOT_PERSISTED; zod and the
 *   OpenAPI component agree.
 * - F14-04: a RUNNING attempt held by another replica's runner is cancelled
 *   through one durable request (idempotent, `replayed`), honoured by that
 *   replica's dispatcher at its cadence (two real runners, real children),
 *   the governor slot released once; the file staging transport cancels
 *   through its cancel file.
 * - F14-05 (+ BR-80 AI side): the command read stores the observed run
 *   status once per change, announces it (EXPERIMENT_CHANGED, COMMAND) and
 *   publishes it as `observation.projection` (authority PROJECTION); pacing
 *   skips the live read of a stored terminal status.
 * - F14-06: task STOP pages past 4 pages until the session ends.
 * - F14-10: the two S10 live cancel samples carry the outcome their names say.
 * - F7-09: the compute axis keeps the shared-slot count and names the queued
 *   previews while the preview flag is on.
 * - BR-53 / F7-04: a preview attempt transition is announced as its preview
 *   (AUTHORING_CHANGED, subject PREVIEW) on the preview's session.
 * - BR-36 / F6-01: the file staging transport (envelope, heartbeat gate,
 *   bounds, RUNNING / result ingestion, refused RUNNING → cancel file, path
 *   escape ignored, limits equal to the Python worker's) and one real job end
 *   to end through the Python transport worker and its sandbox.
 */

import { spawnSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import type { AiNativeAnalysisJob, AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisEvents } from "../src/ai-native/analysis/analysis.events";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService, ANALYSIS_LIST_PAGE } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { FILE_TRANSPORT_LIMITS, FileStagingAnalysisTransport } from "../src/ai-native/analysis/file-transport";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner } from "../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import type { AiNativeAuthoringStore, PreviewRow } from "../src/ai-native/authoring/authoring.store";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentEvents } from "../src/ai-native/experiments/experiments.events";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService, PACING_TERMINAL_NATIVE } from "../src/ai-native/experiments/dispatch/pacing.service";
import type { AiNativeRunAdmission, PreflightBody, UpstreamResult } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AiNativeRunStatusMemoryStore, AiNativeRunStatusProjector, RUN_STATUS_TERMINAL_NATIVE } from "../src/ai-native/experiments/dispatch/run-status.projection";
import { newAiNativeId } from "../src/ai-native/ids";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeAnalysisSpec, AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import type { ResearchRunRequestedSpecResponse } from "../src/research/progress.service";
import type { ResearchRunCreateResponse } from "../src/research/run-create.contract";
import { testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const WORKER_DIR = resolve(__dirname, "../../portal/backend/src/portal_api/ai_native");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", "ai-native-session.openapi.json"), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, { enum?: string[] } & Record<string, unknown>>; required?: string[] }> };
};
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;

const WS = "ws_s11b3_a";
const USER = "usr_s11b3_a";
const OTHER = "usr_s11b3_b";
let keySeq = 0;
const key = (prefix = "s11b3") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;

type Invalidation = { snapshot_revision: number; reason_code: string; subject?: contract.AiNativeInvalidationSubject };

async function invalidations(store: AiNativeMemoryStore, fanout: AiNativeEventsFanout, clock: AiNativeClock, sessionId: string, actorUserId = USER): Promise<Invalidation[]> {
  const page = await new AiNativeSessionService(store, fanout, clock).activity({ actorUserId }, sessionId, { after_seq: 0, limit: 200 });
  return (page.body.items as AiNativeEvent[]).filter((event) => event.type === "snapshot.invalidated").map((event) => {
    expect(contract.AiNativeEventSchema.safeParse(event).success).toBe(true);
    return event.payload as Invalidation;
  });
}

const waitFor = async (check: () => boolean, rounds = 800) => {
  for (let i = 0; i < rounds && !check(); i += 1) await new Promise((done) => setTimeout(done, 10));
};

// ===================================================================== analysis

class TestTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
}

function analysisHarness(options: { flags?: Partial<Record<string, string>>; transport?: (h: { ingest: AiNativeAnalysisIngestService }) => AiNativeAnalysisTransport } = {}) {
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "",
    ...options.flags });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  for (const user of [USER, OTHER]) {
    sessions.addMember(WS, user);
    store.addMember(WS, user);
  }
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, { candles: async () => { throw new Error("no venue in this test"); } }, null);
  const events = new AiNativeAnalysisEvents(store, clock, cfg, sessions, fanout);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup, events);
  const transport = options.transport ? options.transport({ ingest }) : new TestTransport();
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const actor = { actorUserId: USER, workspaceId: WS };
  const session = async () => {
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    return created.session.session_id;
  };
  const create = async (sessionId: string, taskId: string | null = null, via: AiNativeAnalysisService = service) =>
    (await via.create(actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: key("an") }, { origin: taskId ? "AGENT" : "USER", taskId, taskKind: taskId ? "CHAT" : null })).analysis;
  const list = (sessionId: string) => invalidations(sessions, fanout, clock, sessionId);
  return { cfg, sessions, store, clock, fanout, wakeup, governor, market, events, ingest, transport, service, outbox, actor, session, create, list };
}

const reproducibility = { worker_package: "ai_native_analysis", worker_version: "1.0.0", worker_digest: `sha256:${"a".repeat(64)}`, job_digest: `sha256:${"b".repeat(64)}`,
  code_digest: `sha256:${"c".repeat(64)}`, definitions_version: "v1", seed: null, python_version: "3.12.0", numpy: null };
const usage = { elapsed_ms: 3, cpu_ms: 2, rss_peak_bytes: 1_000_000, io_read_bytes: null, io_write_bytes: null };

function running(job: Pick<AiNativeAnalysisJob, "analysis_id" | "attempt_id" | "fencing_token">): AiNativeAnalysisResultIngest {
  return { schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
    status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null, failure: null };
}

describe("S11-B3 · F14-01 rows_dropped on the public artifact manifest (migration 160)", () => {
  it("keeps the worker's count on a truncated artifact, never on NOT_PERSISTED, and the in-process scan counts its cut rows", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const analysis = await h.create(sessionId);
    await h.outbox.flush();
    const job = (h.transport as TestTransport).jobs[0]!;
    await h.ingest.ingest(running(job));
    const rows = [{ t: "1", v: "2" }, { t: "2", v: "3" }];
    const inline = { artifact_key: "events", kind: "TABLE" as const, schema_version: "ai_native.artifact.table.v1", title: "Events", storage: "INLINE" as const,
      columns: ["t", "v"], rows_count: 9, inline_rows: rows, staged_ref: null, digest: sha256Digest(canonicalJson(rows)), size_bytes: Buffer.byteLength(canonicalJson(rows)),
      coverage: "PARTIAL" as const, truncated: true, not_persisted_reason: null, rows_dropped: 7 };
    const dropped = { artifact_key: "path", kind: "SERIES" as const, schema_version: "ai_native.artifact.series.v1", title: "Path", storage: "NOT_PERSISTED" as const,
      columns: null, rows_count: null, inline_rows: null, staged_ref: null, digest: null, size_bytes: null, coverage: "PARTIAL" as const, truncated: true,
      not_persisted_reason: "OUTPUT_CAP_EXCEEDED" };
    // A STAGED artifact with no artifact root here: the ingest records NOT_PERSISTED and drops the worker's count with it.
    const staged = { ...inline, artifact_key: "staged", storage: "STAGED" as const, inline_rows: null, staged_ref: "staged.jsonl", rows_dropped: 3 };
    await h.ingest.ingest({ ...running(job), status: "PARTIAL", terminal_reason: "OUTPUT_CAP", artifacts: [inline, dropped, staged], usage,
      reproducibility: { ...reproducibility, code_digest: job.code.digest } }); // S12-P14 (DX-371): the job's code digest
    const view = await h.service.get(h.actor, analysis.analysis_id);
    expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
    const byKey = new Map(view.artifacts.map((artifact) => [artifact.artifact_key, artifact]));
    expect(byKey.get("events")).toMatchObject({ state: "READY", truncated: true, rows_dropped: 7 });
    expect(byKey.get("path")).not.toHaveProperty("rows_dropped");
    expect(byKey.get("staged")).toMatchObject({ state: "NOT_PERSISTED", not_persisted_reason: "ARTIFACT_ROOT_NOT_CONFIGURED" });
    expect(byKey.get("staged")).not.toHaveProperty("rows_dropped");
    expect(h.store.state.artifacts.find((row) => row.artifact_key === "staged")?.rows_dropped).toBeNull();
  });

  it("zod and the OpenAPI component refuse rows_dropped on NOT_PERSISTED and above zero when not truncated", () => {
    const base = { artifact_id: newAiNativeId("art"), attempt_id: newAiNativeId("ana"), artifact_key: "events", kind: "TABLE", schema_version: "ai_native.artifact.table.v1",
      title: "Events", state: "READY", columns: ["t"], rows_count: 2, digest: `sha256:${"d".repeat(64)}`, size_bytes: 10, inline_rows: [{ t: "1" }], next_cursor: null,
      coverage: "PARTIAL", truncated: true, not_persisted_reason: null, created_at_utc_ms: 1 };
    expect(contract.AiNativeArtifactManifestSchema.safeParse({ ...base, rows_dropped: 4 }).success).toBe(true);
    expect(contract.AiNativeArtifactManifestSchema.safeParse({ ...base, truncated: false, coverage: "COMPLETE", rows_dropped: 4 }).success).toBe(false);
    expect(contract.AiNativeArtifactManifestSchema.safeParse({ ...base, truncated: false, coverage: "COMPLETE", rows_dropped: 0 }).success).toBe(true);
    expect(contract.AiNativeArtifactManifestSchema.safeParse({ ...base, state: "NOT_PERSISTED", digest: null, inline_rows: null, not_persisted_reason: "OUTPUT_CAP_EXCEEDED",
      rows_dropped: 1 }).success).toBe(false);
    const component = openapi.components.schemas.AiNativeArtifactManifest!;
    expect(component.properties?.rows_dropped).toMatchObject({ type: "integer", minimum: 0 });
    expect(component.required ?? []).not.toContain("rows_dropped");
  });
});

// ================================================================ F14-04 cancel

function fakeRunner(root: string, ingest: AiNativeAnalysisIngestService, log: string) {
  const bin = join(root, "fake-python.sh");
  // The trap is installed before START is logged (a shell can take > 300 ms to start here).
  writeFileSync(bin, `#!/bin/sh\ntrap 'echo TERM >> '${JSON.stringify(log)}'; exit 0' TERM\necho START >> ${JSON.stringify(log)}\nwhile :; do sleep 0.02; done\n`);
  chmodSync(bin, 0o755);
  return new LocalSubprocessRunner({ AI_NATIVE_ANALYSIS_WORKER_DIR: root, AI_NATIVE_ANALYSIS_PYTHON: bin, AI_NATIVE_ARTIFACT_ROOT: root }, ingest,
    { killGraceMs: 60, sigkillAfterMs: 250 });
}

describe("S11-B3 · F14-04 cancel across replicas through a durable request", () => {
  it("replica A stores one request for a RUNNING attempt replica B's runner holds; B's dispatcher stops it at its cadence; the slot is released once", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-s11b3-replicas-"));
    const log = join(root, "signals.log");
    const h = analysisHarness();
    const runnerA = fakeRunner(root, h.ingest, log);
    const runnerB = fakeRunner(root, h.ingest, log);
    const serviceA = new AiNativeAnalysisService(h.store, h.sessions, h.market, h.governor, h.clock, h.cfg, new AiNativeAnalysisWakeup(), runnerA, h.fanout, h.ingest);
    const outboxA = new AiNativeAnalysisOutboxService(h.store, h.governor, h.market, runnerA, h.ingest, h.clock, h.cfg, new AiNativeAnalysisWakeup());
    const outboxB = new AiNativeAnalysisOutboxService(h.store, h.governor, h.market, runnerB, h.ingest, h.clock, h.cfg, new AiNativeAnalysisWakeup());
    const sessionId = await h.session();
    const analysis = await h.create(sessionId, null, serviceA);
    const attemptId = analysis.attempts[0]!.attempt_id;
    expect(await outboxB.flush()).toBe(1); // replica B dispatched it: B's runner holds the child
    await waitFor(() => existsSync(log) && readFileSync(log, "utf8").includes("START") && h.store.state.states.some((row) => row.attempt_id === attemptId && row.status === "RUNNING"));
    expect(runnerB.liveAttempts()).toEqual([attemptId]);
    expect(runnerA.liveAttempts()).toEqual([]);

    const first = await serviceA.cancel(h.actor, analysis.analysis_id, 1);
    expect(contract.AiNativeAnalysisCancelResultSchema.safeParse(first).success).toBe(true);
    expect(first).toMatchObject({ outcome: "CANCEL_REQUESTED", replayed: false, analysis: { status: "RUNNING" } });
    const again = await serviceA.cancel(h.actor, analysis.analysis_id, 1);
    expect(again).toMatchObject({ outcome: "CANCEL_REQUESTED", replayed: true });
    expect(h.store.state.cancelRequests).toEqual([expect.objectContaining({ attempt_id: attemptId, analysis_id: analysis.analysis_id, workspace_id: WS,
      actor_user_id: USER, reason_code: "USER_CANCELLED" })]);
    expect(await outboxA.honourCancelRequests()).toBe(0); // A holds nothing

    await outboxB.flush(); // B's existing cadence: the stored request stops its child
    await runnerB.whenIdle();
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["START", "TERM"]);
    const view = await serviceA.get(h.actor, analysis.analysis_id);
    expect(view.attempts[0]).toMatchObject({ status: "CANCELLED", terminal_reason: "USER_CANCELLED" });
    expect(h.store.state.reservations.filter((row) => row.attempt_id === attemptId)).toEqual([expect.objectContaining({ state: "RELEASED", release_reason: "TERMINAL_RESULT" })]);
    expect(h.store.state.audit.filter((row) => row.operation_id === "aiNativeAnalysisCancelV1").map((row) => row.outcome)).toEqual(["APPLIED", "REPLAYED"]);
    expect((await serviceA.cancel(h.actor, analysis.analysis_id, 1)).outcome).toBe("ALREADY_CANCELLED");
  });

  it("the memory store refuses a request for an attempt of another analysis or workspace (the migration 160 guard)", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const analysis = await h.create(sessionId);
    const row = { attempt_id: analysis.attempts[0]!.attempt_id, analysis_id: analysis.analysis_id, workspace_id: WS, actor_user_id: USER, reason_code: "USER_CANCELLED", requested_at_utc_ms: 1 };
    await expect(h.store.withSystem((tx) => tx.insertCancelRequest({ ...row, workspace_id: "ws_other" }))).rejects.toThrow();
    await expect(h.store.withSystem((tx) => tx.insertCancelRequest({ ...row, attempt_id: newAiNativeId("ana") }))).rejects.toThrow();
    expect(await h.store.withSystem((tx) => tx.insertCancelRequest(row))).toBe(true);
    expect(await h.store.withSystem((tx) => tx.insertCancelRequest(row))).toBe(false);
  });
});

// ============================================================ F14-06 task STOP

describe("S11-B3 · F14-06 task STOP pages the whole session", () => {
  it("cancels the task's live analyses on page 5 and later (the S10 scan stopped after 4 pages)", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const taskId = newAiNativeId("tsk");
    const seed = await h.create(sessionId);
    await h.outbox.flush(); // settle the wake-up's flush before adding rows to the memory store
    const template = h.store.state.analyses.find((row) => row.analysis_id === seed.analysis_id)!;
    const queued = h.store.state.states.find((row) => row.analysis_id === seed.analysis_id)!;
    // 260 analyses, newest first: 220 of no task, then the 40 oldest of the task (positions 221…260 → page 5 and 6 at 50 per page).
    const base = template.created_at_utc_ms - 1_000_000;
    const own: string[] = [];
    for (let index = 0; index < 260; index += 1) {
      const analysisId = newAiNativeId("an");
      const mine = index >= 220;
      h.store.state.analyses.push({ ...template, analysis_id: analysisId, task_id: mine ? taskId : null, idempotency_key: null, created_at_utc_ms: base - index * 10 });
      const attemptId = newAiNativeId("ana");
      h.store.state.states.push({ ...queued, attempt_id: attemptId, analysis_id: analysisId, at_utc_ms: base - index * 10 });
      if (mine) own.push(analysisId);
    }
    expect(260 / ANALYSIS_LIST_PAGE).toBeGreaterThan(4);
    const done = await h.service.onTaskStopped({ actorUserId: USER, workspaceId: WS, sessionId, taskId });
    expect(done).toHaveLength(40);
    expect(new Set(done.map((item) => item.outcome))).toEqual(new Set(["CANCELLED"]));
    for (const analysisId of own) {
      const latest = h.store.state.states.filter((row) => row.analysis_id === analysisId).sort((a, b) => b.seq - a.seq)[0]!;
      expect([latest.status, latest.reason_code]).toEqual(["CANCELLED", "TASK_STOPPED"]);
    }
    expect(h.store.state.states.filter((row) => row.status === "CANCELLED")).toHaveLength(40); // nothing of another task
  });
});

// ======================================================= F14-10 sample names

describe("S11-B3 · F14-10 the S10 live cancel samples carry the outcome their names say", () => {
  it("analysis-cancel.cancelled is CANCELLED and analysis-cancel.cancel-requested is CANCEL_REQUESTED", () => {
    const read = (name: string) => JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/live/samples", name), "utf8")) as contract.AiNativeAnalysisCancelResult;
    const cancelled = read("analysis-cancel.cancelled.json");
    const requested = read("analysis-cancel.cancel-requested.json");
    expect([cancelled.outcome, requested.outcome]).toEqual(["CANCELLED", "CANCEL_REQUESTED"]);
    expect(cancelled.analysis.attempts.at(-1)?.status).toBe("CANCELLED");
    expect(["QUEUED", "RUNNING"]).toContain(requested.analysis.attempts.at(-1)?.status); // a published attempt the runner holds
    for (const body of [cancelled, requested]) expect(contract.AiNativeAnalysisCancelResultSchema.safeParse(body).success).toBe(true);
  });
});

// ======================================================= F7-09 compute axis

describe("S11-B3 · F7-09 previews on the compute axis", () => {
  it("keeps previews in the shared-slot count and names them while the preview flag is on; absent with it off (S10 bytes)", async () => {
    const on = analysisHarness({ flags: { FEATURE_AI_NATIVE_PREVIEW: "true" } });
    const sessionId = await on.session();
    await on.create(sessionId);
    const second = await on.create(sessionId);
    await on.outbox.flush(); // the first holds the one slot; settle the wake-up's flush before touching the rows
    on.store.state.analyses.find((row) => row.analysis_id === second.analysis_id)!.kind = "ALPHA_PREVIEW" as never;
    const axis = await on.store.withActor(on.actor, "read", (tx) => on.governor.computeAxis(tx, sessionId));
    expect(contract.AiNativeComputeAxisSchema.safeParse(axis).success).toBe(true);
    expect(axis).toMatchObject({ active: 1, queued: 1, queued_previews: 1 });
    const off = new AiNativeAnalysisGovernor(on.store, on.clock, testConfig({ FEATURE_AI_NATIVE_PREVIEW: "false" }));
    const plain = await on.store.withActor(on.actor, "read", (tx) => off.computeAxis(tx, sessionId));
    expect([plain.active, plain.queued]).toEqual([1, 1]); // the preview still counts in the shared slot
    expect(plain).not.toHaveProperty("queued_previews");
    expect(openapi.components.schemas.AiNativeComputeAxis!.properties?.queued_previews).toMatchObject({ type: "integer", minimum: 0 });
  });
});

// ============================================================ BR-53 preview SSE

describe("S11-B3 · BR-53 / F7-04 preview attempt transitions on the preview's session", () => {
  function previewStore(rows: Partial<PreviewRow>[]): AiNativeAuthoringStore {
    return {
      withSystem: async (work: (tx: { previewByAnalysis(id: string): Promise<PreviewRow | null> }) => Promise<unknown>) =>
        work({ previewByAnalysis: async (id: string) => (rows.find((row) => row.analysis_id === id) as PreviewRow | undefined) ?? null }),
    } as unknown as AiNativeAuthoringStore;
  }

  it("announces AUTHORING_CHANGED with the PREVIEW subject; nothing with the preview flag off, without a session or for another actor", async () => {
    const h = analysisHarness({ flags: { FEATURE_AI_NATIVE_PREVIEW: "true", FEATURE_AI_NATIVE_ANALYSIS: "false" } });
    const sessionId = await h.session();
    const analysis = await h.create(sessionId);
    await h.outbox.flush(); // settle the wake-up's flush before touching the rows
    h.store.state.analyses[0]!.kind = "ALPHA_PREVIEW" as never;
    const attemptId = analysis.attempts[0]!.attempt_id;
    const previewId = newAiNativeId("pv");
    const draftId = newAiNativeId("dft");
    const row = { preview_id: previewId, draft_id: draftId, session_id: sessionId, actor_user_id: USER, workspace_id: WS, analysis_id: analysis.analysis_id };
    const events = new AiNativeAnalysisEvents(h.store, h.clock, h.cfg, h.sessions, h.fanout, previewStore([row]));
    const received: AiNativeEvent[] = [];
    h.fanout.subscribe(sessionId, (event) => received.push(event));
    const revision = await events.attemptChanged(attemptId);
    expect(revision).not.toBeNull();
    const last = (await h.list(sessionId)).at(-1)!;
    expect(last).toEqual({ snapshot_revision: revision, reason_code: "AUTHORING_CHANGED", subject: { kind: "PREVIEW", id: previewId, parent_id: draftId, revision: 1, state: "QUEUED" } });
    expect(received.map((event) => event.type)).toEqual(["snapshot.invalidated"]);
    const count = (await h.list(sessionId)).length;
    const silent = new AiNativeAnalysisEvents(h.store, h.clock, testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PREVIEW: "false", FEATURE_AI_NATIVE_ANALYSIS: "true" }),
      h.sessions, h.fanout, previewStore([row]));
    expect(await silent.attemptChanged(attemptId)).toBeNull();
    expect(await new AiNativeAnalysisEvents(h.store, h.clock, h.cfg, h.sessions, h.fanout, previewStore([{ ...row, session_id: null }])).attemptChanged(attemptId)).toBeNull();
    expect(await new AiNativeAnalysisEvents(h.store, h.clock, h.cfg, h.sessions, h.fanout, previewStore([{ ...row, actor_user_id: OTHER }])).attemptChanged(attemptId)).toBeNull();
    expect(await new AiNativeAnalysisEvents(h.store, h.clock, h.cfg, h.sessions, h.fanout, null).attemptChanged(attemptId)).toBeNull();
    expect(await h.list(sessionId)).toHaveLength(count);
    expect(openapi.components.schemas.InvalidationSubject!.properties?.kind?.enum).toContain("PREVIEW");
  });
});

// ===================================================== BR-36 file transport

function heartbeat(root: string, at: number, worker = "wk-test"): void {
  mkdirSync(join(root, "transport", "workers"), { recursive: true });
  writeFileSync(join(root, "transport", "workers", `${worker}.json`), JSON.stringify({ schema_version: "ai_native.transport_worker.v1", worker_id: worker, at_utc_ms: at }));
}

function fileHarness() {
  const root = mkdtempSync(join(tmpdir(), "ai-native-s11b3-files-"));
  let now = 1_790_000_000_000;
  const h = analysisHarness({ flags: { AI_NATIVE_ARTIFACT_ROOT: root }, transport: ({ ingest }) => new FileStagingAnalysisTransport({ AI_NATIVE_ARTIFACT_ROOT: root }, ingest, () => now) });
  return { ...h, root, files: h.transport as FileStagingAnalysisTransport, tick: (ms: number) => { now += ms; }, now: () => now };
}

describe("S11-B3 · BR-36 / F6-01 file staging transport", () => {
  it("is available only with a fresh worker heartbeat; publish stages the job and an id-only envelope; a full queue fails the publish", async () => {
    const f = fileHarness();
    expect(f.files.available()).toBe(false);
    heartbeat(f.root, f.now() - 40_000);
    expect(f.files.available()).toBe(false); // stale
    heartbeat(f.root, f.now() - 1_000);
    expect(f.files.available()).toBe(true);
    const sessionId = await f.session();
    const analysis = await f.create(sessionId);
    expect(await f.outbox.flush()).toBe(1);
    const attemptId = analysis.attempts[0]!.attempt_id;
    const envelope = JSON.parse(readFileSync(join(f.root, "transport", "jobs", `${attemptId}.json`), "utf8")) as Record<string, unknown>;
    expect(envelope).toEqual({ schema_version: "ai_native.transport_job.v1", subject: "ai_native.analysis.v1", analysis_id: analysis.analysis_id, attempt_id: attemptId,
      fencing_token: 1, wall_ms: FORMULA_SPEC.budget.wall_ms, job_file: `staging/${analysis.analysis_id}/${attemptId}/job.json`,
      out_file: `staging/${analysis.analysis_id}/${attemptId}/result.json`, artifact_dir: `staging/${analysis.analysis_id}/${attemptId}/artifacts`, issued_at_utc_ms: f.now() });
    expect(JSON.stringify(envelope)).not.toMatch(/"bars"|"spec"/);
    const staged = JSON.parse(readFileSync(join(f.root, envelope.job_file as string), "utf8")) as AiNativeAnalysisJob;
    expect(staged.attempt_id).toBe(attemptId);
    expect(readdirSync(join(f.root, "transport", "tmp"))).toEqual([]);
    for (let index = 0; index < FILE_TRANSPORT_LIMITS.maxPendingJobs; index += 1) writeFileSync(join(f.root, "transport", "jobs", `${newAiNativeId("ana")}.json`), "{}");
    await expect(f.files.publish("ai_native.analysis.v1", staged)).rejects.toThrow("AI_NATIVE_FILE_TRANSPORT_FULL");
  });

  it("ingests the worker's RUNNING report once and its result like the local runner, then moves the markers to acked", async () => {
    const f = fileHarness();
    heartbeat(f.root, f.now());
    const sessionId = await f.session();
    const analysis = await f.create(sessionId);
    await f.outbox.flush();
    const attemptId = analysis.attempts[0]!.attempt_id;
    const dir = join(f.root, "transport");
    writeFileSync(join(dir, "claims", `${attemptId}.json`), readFileSync(join(dir, "jobs", `${attemptId}.json`)));
    writeFileSync(join(dir, "running", `${attemptId}.json`), JSON.stringify({ schema_version: "ai_native.transport_running.v1", attempt_id: attemptId }));
    await f.outbox.flush();
    await f.outbox.flush(); // the report is ingested once (seen) even though its file stays
    expect(h_status(f, attemptId)).toEqual(["QUEUED", "RUNNING"]);
    expect(f.files.liveAttempts()).toEqual([attemptId]);
    const out = join(f.root, "staging", analysis.analysis_id, attemptId, "result.json");
    writeFileSync(out, JSON.stringify({ ...running({ analysis_id: analysis.analysis_id, attempt_id: attemptId, fencing_token: 1 }), status: "SUCCEEDED", usage, reproducibility }));
    writeFileSync(join(dir, "results", `${attemptId}.json`), JSON.stringify({ schema_version: "ai_native.transport_result.v1", attempt_id: attemptId, exit_code: 0, killed: false,
      cancel_reason: null, stderr_tail: "" }));
    await f.outbox.flush();
    expect(h_status(f, attemptId)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(readdirSync(join(dir, "acked")).sort()).toEqual([`${attemptId}.claim.json`, `${attemptId}.json`]);
    expect(f.files.liveAttempts()).toEqual([]);
    expect(f.store.state.reservations.filter((row) => row.attempt_id === attemptId && row.state === "RELEASED")).toHaveLength(1);
  });

  it("a RUNNING report the attempt refuses (cancelled while queued) writes a cancel file; cancel() writes it for a held claim; an envelope that leaves the root is ignored", async () => {
    const f = fileHarness();
    heartbeat(f.root, f.now());
    const sessionId = await f.session();
    const analysis = await f.create(sessionId);
    await f.outbox.flush();
    const attemptId = analysis.attempts[0]!.attempt_id;
    const dir = join(f.root, "transport");
    expect((await f.service.cancel(f.actor, analysis.analysis_id, 1)).outcome).toBe("CANCEL_REQUESTED"); // queued job → its cancel file
    expect(JSON.parse(readFileSync(join(dir, "cancel", `${attemptId}.json`), "utf8"))).toMatchObject({ attempt_id: attemptId, reason_code: "USER_CANCELLED" });
    // A second attempt cancelled by control while its job sat in the queue; the worker reports RUNNING anyway.
    const second = await f.create(sessionId);
    const secondAttempt = second.attempts[0]!.attempt_id;
    await f.ingest.failByControl(secondAttempt, "CANCELLED", "USER_CANCELLED", "cancelled while queued");
    const forged = { schema_version: "ai_native.transport_job.v1", subject: "ai_native.analysis.v1", analysis_id: second.analysis_id, attempt_id: secondAttempt,
      fencing_token: 1, wall_ms: 1_000, job_file: "x", out_file: `staging/${second.analysis_id}/${secondAttempt}/result.json`, artifact_dir: "y", issued_at_utc_ms: 1 };
    writeFileSync(join(dir, "claims", `${secondAttempt}.json`), JSON.stringify(forged));
    writeFileSync(join(dir, "running", `${secondAttempt}.json`), JSON.stringify({ schema_version: "ai_native.transport_running.v1", attempt_id: secondAttempt }));
    await f.outbox.flush();
    expect(JSON.parse(readFileSync(join(dir, "cancel", `${secondAttempt}.json`), "utf8"))).toMatchObject({ reason_code: "ATTEMPT_NOT_RUNNABLE" });
    // An envelope whose result path leaves the root: its result marker is never ingested.
    const third = await f.create(sessionId);
    const thirdAttempt = third.attempts[0]!.attempt_id;
    writeFileSync(join(dir, "claims", `${thirdAttempt}.json`), JSON.stringify({ ...forged, analysis_id: third.analysis_id, attempt_id: thirdAttempt, out_file: "../../escape.json" }));
    writeFileSync(join(dir, "results", `${thirdAttempt}.json`), JSON.stringify({ schema_version: "ai_native.transport_result.v1", attempt_id: thirdAttempt, exit_code: 0, killed: false,
      cancel_reason: null, stderr_tail: "" }));
    await f.outbox.flush();
    expect(h_status(f, thirdAttempt).at(-1)).not.toBe("FAILED");
    expect(existsSync(join(dir, "results", `${thirdAttempt}.json`))).toBe(true);
  });

  it("bounds equal the Python worker's LIMITS and the terminal sets of pacing and the projection agree", () => {
    const python = readFileSync(join(WORKER_DIR, "ai_native_runtime", "transport.py"), "utf8");
    for (const [name, value] of Object.entries(FILE_TRANSPORT_LIMITS)) {
      expect(python).toMatch(new RegExp(`"${name}": ${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, "_?")}[,\\n]`));
    }
    expect([...RUN_STATUS_TERMINAL_NATIVE].sort()).toEqual([...PACING_TERMINAL_NATIVE].sort());
  });

  const python3 = spawnSync("python3", ["--version"], { encoding: "utf8" });
  it.skipIf(python3.status !== 0)("runs one real job end to end: control publish → Python transport worker under its sandbox → control ingest (READY, every limit reported)", async () => {
    const f = fileHarness();
    heartbeat(f.root, f.now());
    const sessionId = await f.session();
    const analysis = await f.create(sessionId);
    expect(await f.outbox.flush()).toBe(1);
    if (process.getuid?.() === 0) {
      // In rootless CI containers (UID 0 mapped to the unprivileged runner), sandbox_exec drops
      // root to nobody (65534:65534); hand the private 0700 staging tree to that identity so
      // the real privilege drop stays enforced without widening permissions.
      const chownTree = (dir: string): void => {
        chownSync(dir, 65534, 65534);
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) chownTree(full);
          else chownSync(full, 65534, 65534);
        }
      };
      chownTree(f.root);
    }
    const run = spawnSync("python3", ["-I", "-B", join(WORKER_DIR, "transport_worker.py"), "--root", f.root, "--once", "--worker-id", "wk-s11b3-e2e"], { encoding: "utf8", timeout: 60_000 });
    expect(run.status, run.stderr).toBe(0);
    await f.outbox.flush();
    const view = await f.service.get(f.actor, analysis.analysis_id);
    expect(view.attempts[0]!.transitions.map((row) => row.status)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(view.attempts[0]!.enforcement).toMatchObject({ non_root: "ENFORCED", rlimit_nproc: "ENFORCED", egress_guard: "BEST_EFFORT", fs_write_guard: "BEST_EFFORT",
      spawn_guard: "BEST_EFFORT", container: "NOT_ENFORCED" });
    expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
  }, 90_000);
});

function h_status(h: { store: AiNativeAnalysisMemoryStore }, attemptId: string): string[] {
  return h.store.state.states.filter((row) => row.attempt_id === attemptId).sort((a, b) => a.seq - b.seq).map((row) => row.status);
}

// ================================================== F14-05 run status projection

const XUSER = "usr_s11b3_x";
const xactor = { actorUserId: XUSER, workspaceId: WS };
const portalUser = { ...w1Admin, userId: XUSER } as PortalUser;
const ALPHA = { alpha_id: "a_s11b3_imported", alpha_version_id: "av_s11b3_imported_1_0_0" };
const RUN = `rrun_${"8".repeat(32)}`;
const SOURCE = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const probeSpec = (seed = 7): x.AiNativeProbeSpecInput => ({
  source: SOURCE, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, windows, pins: { rsi_length: 14 }, random_seed: seed, baseline_run_id: null,
});
const compileFacts = (): CompileFacts => ({
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null,
});
const xconfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 400, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_PACING_READ_TIMEOUT_MS: 2_000,
} as unknown as ExperimentsConfig & DispatchConfig & ControlApiConfig;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_900_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

/** The run authority: preflight OK, create admitted, requested spec matching, progress scripted per test (counted). */
class Admission implements Partial<AiNativeRunAdmission> {
  readonly runtime = "REAL" as const;
  readonly canCreate = true;
  digest = "";
  status = "RUNNING";
  progressCalls = 0;
  created(): ResearchRunCreateResponse {
    return { schema_version: "research.run-create.v1", run_id: RUN, status: "QUEUED", replayed: false, requested_spec_digest: "1".repeat(64), effective_spec_digest: "2".repeat(64),
      dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64), legacy: { strategy_id: ALPHA.alpha_id, dataset_id: "crypto-binance-1m", protocol: "three_window_decay" } };
  }
  private preflightBody(): PreflightBody {
    return { schema_version: "research.preflight.v1", preflight_token: "rpft_s11b3_0001", expires_at_utc_ms: Number.MAX_SAFE_INTEGER, may_create_run: true,
      run_admission: { may_create_run: true, code: null, message: null, field_path: [] }, requested_spec_digest: this.digest } as unknown as PreflightBody;
  }
  async preflight() { return { kind: "OK", status: 201, body: this.preflightBody() } as UpstreamResult<PreflightBody>; }
  async preflightGet() { return { kind: "OK", status: 200, body: this.preflightBody() } as UpstreamResult<PreflightBody>; }
  async create() { return { kind: "OK", status: 202, body: this.created() } as UpstreamResult<ResearchRunCreateResponse>; }
  async requestedSpec() {
    return { kind: "OK", status: 200, body: { schema_version: "research.run-requested-spec.v1", run_id: RUN, requested_spec: {}, requested_spec_digest: this.digest,
      alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, execution_profile_id: "p17.imported-signal-notional.v1", created_at_utc_ms: 1,
      clone: { intent_kind: "NEW", requires_fresh_preflight: true } } } as UpstreamResult<ResearchRunRequestedSpecResponse>;
  }
  async progress() {
    this.progressCalls += 1;
    return { kind: "OK", status: 200, body: { run_id: RUN, availability: "AVAILABLE", current: { job_state: this.status, effective_status: this.status }, progress: null } } as
      UpstreamResult<Record<string, unknown>>;
  }
  async evidenceAvailability() {
    return { kind: "ABSENT", reason_code: "NOT_PUBLISHED" } as unknown as UpstreamResult<never>;
  }
}

function experimentsHarness() {
  const sessions = new AiNativeMemoryStore();
  sessions.addMember(WS, XUSER);
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, XUSER);
  const clock = new ManualClock();
  const fanout = new AiNativeEventsFanout();
  const admission = new Admission();
  const events = new AiNativeExperimentEvents(store, clock, sessions, fanout);
  const dispatcher = new AiNativeDispatcherService(store, clock, xconfig, admission as unknown as AiNativeRunAdmission, events);
  const experiments = new AiNativeExperimentsService(store, clock, xconfig, { facts: async () => compileFacts() } as never, sessions, fanout, dispatcher);
  const projections = new AiNativeRunStatusMemoryStore();
  const projector = new AiNativeRunStatusProjector(projections, clock, events);
  const reads = new AiNativeCommandReadService(store, clock, admission as unknown as AiNativeRunAdmission, projector);
  const session = async () => {
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: XUSER }, { workspace_id: WS, mode: "BUILD", idempotency_key: key("xses") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: XUSER });
    return created.session.session_id;
  };
  const admitted = async (sessionId: string) => {
    clock.t += 1_000;
    const { result } = await experiments.create(portalUser, xactor, { question: "Does the pinned RSI keep an OOS edge?", spec: probeSpec(), idempotency_key: key("xpt"),
      session_id: sessionId });
    const plan = result.plan_revision!;
    admission.digest = plan.nodes[0]!.requested_spec_digest;
    const receipt = (await experiments.approve(portalUser, xactor, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key("apv"),
    } as x.AiNativeApprovalCreateRequest, "req-s11b3")).receipt;
    expect(receipt.command.state).toBe("ADMITTED");
    projections.commands.set(receipt.command.command_id, WS);
    return { commandId: receipt.command.command_id, experimentId: result.experiment.experiment_id };
  };
  const list = (sessionId: string) => invalidations(sessions, fanout, clock, sessionId, XUSER);
  return { sessions, store, clock, fanout, admission, events, experiments, projections, projector, reads, session, admitted, list };
}

describe("S11-B3 · F14-05 stored run status projection (+ BR-80 pacing)", () => {
  it("stores the observed status once per change, announces each change, and publishes it beside the live read as a PROJECTION", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const { commandId, experimentId } = await h.admitted(sessionId);
    const first = await h.reads.read(portalUser, xactor, commandId);
    expect(x.AiNativeCommandReadSchema.safeParse(first).success).toBe(true);
    expect(first.observation.projection).toEqual({ authority: "PROJECTION", run_id: RUN, native_status: "RUNNING", terminal: false, seq: 1, source: "COMMAND_READ",
      observed_at_utc_ms: h.clock.t });
    const afterFirst = (await h.list(sessionId)).length;
    expect((await h.list(sessionId)).at(-1)).toMatchObject({ reason_code: "EXPERIMENT_CHANGED", subject: { kind: "COMMAND", id: commandId, parent_id: experimentId, state: "ADMITTED" } });
    h.clock.t += 5_000;
    const same = await h.reads.read(portalUser, xactor, commandId);
    expect(same.observation.projection).toMatchObject({ seq: 1, native_status: "RUNNING" });
    expect(h.projections.rows).toHaveLength(1);
    expect(await h.list(sessionId)).toHaveLength(afterFirst); // no change, nothing announced
    h.admission.status = "COMPLETED";
    h.clock.t += 5_000;
    const done = await h.reads.read(portalUser, xactor, commandId);
    expect(done.observation.projection).toMatchObject({ seq: 2, native_status: "COMPLETED", terminal: true, observed_at_utc_ms: h.clock.t });
    expect(done.observation.progress).toMatchObject({ native_status: "COMPLETED" }); // the live read stays beside it
    expect(done.etag).not.toBe(same.etag);
    expect((await h.list(sessionId)).length).toBe(afterFirst + 1);
    expect(h.projections.rows.map((row) => [row.seq, row.native_status, row.terminal])).toEqual([[1, "RUNNING", false], [2, "COMPLETED", true]]);
    // The S10 wiring (no projector) keeps the S10 body: no projection key, nothing stored.
    const plain = await new AiNativeCommandReadService(h.store, h.clock, h.admission as unknown as AiNativeRunAdmission).read(portalUser, xactor, commandId);
    expect(plain.observation).not.toHaveProperty("projection");
    expect(h.projections.rows).toHaveLength(2);
    expect(openapi.components.schemas.AiNativeCommandObservation!.properties?.projection).toBeDefined();
    expect(openapi.components.schemas.AiNativeRunStatusProjection!.required).toEqual(["authority", "run_id", "native_status", "terminal", "seq", "source", "observed_at_utc_ms"]);
  });

  it("pacing counts a stored terminal status inactive without a live read; without the projector it reads live", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const { commandId } = await h.admitted(sessionId);
    h.admission.status = "COMPLETED";
    await h.reads.read(portalUser, xactor, commandId);
    const calls = h.admission.progressCalls;
    const paced = await new AiNativeDispatchPacingService(h.store, h.clock, xconfig, h.admission as unknown as AiNativeRunAdmission, h.projector)
      .verdict(portalUser, xactor, new AbortController().signal);
    expect(h.admission.progressCalls).toBe(calls); // no live read for the stored terminal status
    expect(paced).toMatchObject({ decision: "DISPATCH", reason_code: null, active: [] });
    const live = await new AiNativeDispatchPacingService(h.store, h.clock, xconfig, h.admission as unknown as AiNativeRunAdmission)
      .verdict(portalUser, xactor, new AbortController().signal);
    expect(h.admission.progressCalls).toBe(calls + 1);
    expect(live.decision).toBe("DISPATCH");
  });

  it("never stores without a status, past 64 changes, or for a command of another workspace", async () => {
    const store = new AiNativeRunStatusMemoryStore();
    const clock = new ManualClock();
    const projector = new AiNativeRunStatusProjector(store, clock, null);
    const commandId = newAiNativeId("cmd");
    store.commands.set(commandId, WS);
    expect(await projector.observe(xactor, commandId, RUN, null, 1)).toBeNull();
    for (let index = 0; index < 70; index += 1) await projector.observe(xactor, commandId, RUN, `S${index}`, index + 1);
    expect(store.rows).toHaveLength(64);
    expect(await projector.observe({ ...xactor, workspaceId: "ws_other" }, commandId, RUN, "RUNNING", 99)).toBeNull();
    expect(store.rows).toHaveLength(64);
  });
});
