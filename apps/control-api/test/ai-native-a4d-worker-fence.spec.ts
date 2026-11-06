/**
 * A4-D · QA-07 / A4 §7.4, QE-J10 "stale worker fenced": the claim fence of two
 * separate analysis worker replicas on the file staging transport, on the
 * in-memory store (the migration 205 guard as `workerFenceRefusal`). The
 * PostgreSQL lane (the trigger, the advisory lock, the grants) is
 * `ai-native-a4d-worker-fence.db.spec.ts` (skips without TEST_DATABASE_URL).
 *
 * Proves: the ledger rule (one holder per epoch, a takeover only of the open
 * epoch of its holder and of a live attempt, SETTLED only by the holder of a
 * not taken-over epoch, an epoch held only after a takeover of the previous);
 * with the fence, a RUNNING report holds its epoch; a holder whose heartbeat
 * is stale while another instance heartbeats is taken over and the attempt is
 * offered again as epoch 2 (own result path, own markers); the new holder's
 * result SUCCEEDS once; the old replica's late result — before or after the
 * new one — is refused (REFUSED `WORKER_LEASE_FENCED`, the attempt's state rows
 * and artifacts unchanged); no takeover without another fresh instance or
 * with the fence off (the S11 single claim); a result without an instance id
 * is refused fail-closed; a takeover recorded but not offered (a pass that
 * stopped) is offered once by the next pass; the ADMIN `ops/workers` read
 * lists the instances and the ledger with typed absence.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { AiNativeAnalysisEvents } from "../src/ai-native/analysis/analysis.events";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore, type AttemptStateRow } from "../src/ai-native/analysis/analysis.store";
import { FileStagingAnalysisTransport, fileTransportMarkerName } from "../src/ai-native/analysis/file-transport";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeWorkerFence, WORKER_FENCE_MAX_EPOCH, type WorkerFenceRow, workerFenceRefusal } from "../src/ai-native/analysis/worker-fence";
import { UnavailableAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeWorkerFleetReadService, holdersOf } from "../src/ai-native/metrics/worker-fleet.read";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { testConfig } from "./harness";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;
const WS = "ws_a4d_fence";
const USER = "usr_a4d_fence";
let keySeq = 0;
const key = (prefix: string) => `${prefix}-${String(++keySeq).padStart(8, "0")}`;
const reproducibility = { worker_package: "ai_native_analysis", worker_version: "1.0.0", worker_digest: `sha256:${"a".repeat(64)}`, job_digest: `sha256:${"b".repeat(64)}`,
  code_digest: `sha256:${"c".repeat(64)}`, definitions_version: "v1", seed: null, python_version: "3.12.0", numpy: null };
const usage = { elapsed_ms: 3, cpu_ms: 2, rss_peak_bytes: 1_000_000, io_read_bytes: null, io_write_bytes: null };

function harness(options: { fence?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "ai-native-a4d-fence-"));
  let now = 1_790_000_000_000;
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: root });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  sessions.addMember(WS, USER);
  store.addMember(WS, USER);
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, { candles: async () => { throw new Error("no venue in this test"); } }, null);
  const events = new AiNativeAnalysisEvents(store, clock, cfg, sessions, fanout);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup, events);
  const fence = options.fence === false ? null : new AiNativeWorkerFence(store);
  const files = new FileStagingAnalysisTransport({ AI_NATIVE_ARTIFACT_ROOT: root }, ingest, () => now, fence);
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, files, fanout, ingest);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, files, ingest, clock, cfg, wakeup);
  const actor = { actorUserId: USER, workspaceId: WS };
  const dir = join(root, "transport");
  const beat = (worker: string, at = now) => {
    mkdirSync(join(dir, "workers"), { recursive: true });
    writeFileSync(join(dir, "workers", `${worker}.json`), JSON.stringify({ schema_version: "ai_native.transport_worker.v1", worker_id: worker, at_utc_ms: at }));
  };
  /** What `transport.py` does: claim the queued job by rename, report RUNNING under the envelope's epoch. */
  const claim = (attemptId: string, worker: string) => {
    renameSync(join(dir, "jobs", `${attemptId}.json`), join(dir, "claims", `${attemptId}.json`));
    const envelope = JSON.parse(readFileSync(join(dir, "claims", `${attemptId}.json`), "utf8")) as { claim_epoch?: number; out_file: string; analysis_id: string };
    const epoch = envelope.claim_epoch ?? 1;
    writeFileSync(join(dir, "running", fileTransportMarkerName(attemptId, epoch)),
      JSON.stringify({ schema_version: "ai_native.transport_running.v1", attempt_id: attemptId, worker_id: worker, at_utc_ms: now, claim_epoch: epoch }));
    return { epoch, outFile: join(root, envelope.out_file), analysisId: envelope.analysis_id };
  };
  /** The worker's result document and its result marker for an epoch (`withWorker: false` = a marker with no instance id). */
  const finish = (attemptId: string, analysisId: string, worker: string, epoch: number, outFile: string, status: "SUCCEEDED" | "FAILED" = "SUCCEEDED",
    withWorker = true) => {
    writeFileSync(outFile, JSON.stringify({ schema_version: "ai_native.analysis_result.v1", analysis_id: analysisId, attempt_id: attemptId, fencing_token: 1,
      status, terminal_reason: status === "FAILED" ? "WORKER_ERROR" : null, artifacts: [], stdout_tail: "", stderr_tail: "", usage, reproducibility,
      coverage: null, episode_set: null, failure: status === "FAILED" ? { code: "WORKER_ERROR", detail: "late" } : null }));
    writeFileSync(join(dir, "results", fileTransportMarkerName(attemptId, epoch)), JSON.stringify({ schema_version: "ai_native.transport_result.v1", attempt_id: attemptId,
      exit_code: 0, killed: false, cancel_reason: null, stderr_tail: "", ...(withWorker ? { worker_id: worker } : {}), at_utc_ms: now, claim_epoch: epoch }));
  };
  const statuses = (attemptId: string) => store.state.states.filter((row) => row.attempt_id === attemptId).sort((a, b) => a.seq - b.seq).map((row) => row.status);
  const ledger = (attemptId: string) => store.state.fences.filter((row) => row.attempt_id === attemptId)
    .map((row) => `${row.claim_epoch}:${row.event}:${row.worker_id}${row.reason_code ? `:${row.reason_code}` : ""}`);
  const start = async () => {
    beat("wk-a");
    beat("wk-b");
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    const analysis = (await service.create(actor, { session_id: created.session.session_id, spec: FORMULA_SPEC, idempotency_key: key("an") },
      { origin: "USER", taskId: null, taskKind: null })).analysis;
    expect(await outbox.flush()).toBe(1);
    // Patch the staged result's code digest to the job's (S12-P14, DX-371) once the job is staged.
    const attemptId = analysis.attempts[0]!.attempt_id;
    const staged = JSON.parse(readFileSync(join(root, "staging", analysis.analysis_id, attemptId, "job.json"), "utf8")) as { code: { digest: string } };
    reproducibility.code_digest = staged.code.digest;
    return { analysisId: analysis.analysis_id, attemptId };
  };
  return { root, dir, store, files, fence, outbox, service, actor, beat, claim, finish, statuses, ledger, start, tick: (ms: number) => { now += ms; }, now: () => now };
}

const row = (attempt: string, epoch: number, event: WorkerFenceRow["event"], worker: string): WorkerFenceRow =>
  ({ attempt_id: attempt, claim_epoch: epoch, event, worker_id: worker, reason_code: event === "REFUSED" ? "WORKER_LEASE_FENCED" : null, at_utc_ms: 1 });
const ATTEMPT = "ana_aaaaaaaaaaaaaaaaaaaa";
const state = (status: AttemptStateRow["status"], seq: number): AttemptStateRow => ({ attempt_id: ATTEMPT, seq, analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", ordinal: 1,
  runner: "WORKER", fencing_token: 1, status, reason_code: null, detail: null, at_utc_ms: seq });

describe("A4-D · the claim fence rule (migration 205 guard)", () => {
  it("one holder per epoch; takeover only by the epoch's holder of a live attempt; SETTLED only by a holder that was not taken over; the next epoch only after a takeover", () => {
    const live = [state("QUEUED", 1), state("RUNNING", 2)];
    const held = [row(ATTEMPT, 1, "HELD", "wk-a")];
    expect(workerFenceRefusal([], row(ATTEMPT, 1, "HELD", "wk-a"), live)).toBeNull();
    expect(workerFenceRefusal([], row(ATTEMPT, 1, "HELD", "wk-a"), [])).toBe("ATTEMPT_NOT_FOUND");
    expect(workerFenceRefusal(held, row(ATTEMPT, 1, "HELD", "wk-b"), live)).toBe("DUPLICATE");
    expect(workerFenceRefusal(held, row(ATTEMPT, 1, "SETTLED", "wk-b"), live)).toBe("NOT_HOLDER");
    expect(workerFenceRefusal(held, row(ATTEMPT, 1, "TAKEN_OVER", "wk-b"), live)).toBe("NOT_HOLDER");
    expect(workerFenceRefusal(held, row(ATTEMPT, 2, "HELD", "wk-b"), live)).toBe("EPOCH_NOT_NEXT");
    expect(workerFenceRefusal(held, row(ATTEMPT, 1, "TAKEN_OVER", "wk-a"), [...live, state("SUCCEEDED", 3)])).toBe("ATTEMPT_TERMINAL");
    const taken = [...held, row(ATTEMPT, 1, "TAKEN_OVER", "wk-a")];
    expect(workerFenceRefusal(held, row(ATTEMPT, 1, "TAKEN_OVER", "wk-a"), live)).toBeNull();
    expect(workerFenceRefusal(taken, row(ATTEMPT, 1, "SETTLED", "wk-a"), live)).toBe("EPOCH_CLOSED");
    expect(workerFenceRefusal(taken, row(ATTEMPT, 2, "HELD", "wk-b"), live)).toBeNull();
    expect(workerFenceRefusal([...taken, row(ATTEMPT, 2, "HELD", "wk-b")], row(ATTEMPT, 1, "HELD", "wk-a"), live)).toBe("DUPLICATE");
    expect(workerFenceRefusal(taken, row(ATTEMPT, 1, "REFUSED", "wk-a"), live)).toBeNull();
    expect(workerFenceRefusal([...taken, row(ATTEMPT, 1, "REFUSED", "wk-a")], row(ATTEMPT, 1, "REFUSED", "wk-a"), live)).toBe("DUPLICATE");
    expect(WORKER_FENCE_MAX_EPOCH).toBe(3);
  });
});

describe("A4-D · two worker replicas on the file staging transport (QA-07, QE-J10)", () => {
  it("a stale holder is taken over; the new holder's result SUCCEEDS once; the old replica's late results (before and after) are refused and change nothing", async () => {
    const h = harness();
    const { analysisId, attemptId } = await h.start();
    const a = h.claim(attemptId, "wk-a");
    await h.outbox.flush();
    expect(h.statuses(attemptId)).toEqual(["QUEUED", "RUNNING"]);
    expect(h.ledger(attemptId)).toEqual(["1:HELD:wk-a"]);
    // wk-a goes quiet (paused); wk-b keeps beating: no takeover while wk-a's last beat is fresh.
    h.tick(20_000);
    h.beat("wk-b");
    await h.outbox.flush();
    expect(h.ledger(attemptId)).toEqual(["1:HELD:wk-a"]);
    h.tick(11_000);
    h.beat("wk-b");
    await h.outbox.flush();
    expect(h.ledger(attemptId)).toEqual(["1:HELD:wk-a", "1:TAKEN_OVER:wk-a"]);
    const offered = JSON.parse(readFileSync(join(h.dir, "jobs", `${attemptId}.json`), "utf8")) as Record<string, unknown>;
    expect(offered).toMatchObject({ attempt_id: attemptId, claim_epoch: 2, fencing_token: 1, out_file: `staging/${analysisId}/${attemptId}/result.e2.json` });
    expect(existsSync(join(h.dir, "running", `${attemptId}.json`))).toBe(false);
    expect(existsSync(join(h.dir, "acked", `${attemptId}.e1.running.json`))).toBe(true);
    await h.outbox.flush(); // a second pass offers nothing more
    expect(h.ledger(attemptId)).toHaveLength(2);
    // wk-b claims epoch 2 and reports RUNNING; the attempt keeps its one RUNNING row.
    const b = h.claim(attemptId, "wk-b");
    expect(b.epoch).toBe(2);
    await h.outbox.flush();
    expect(h.ledger(attemptId)).toEqual(["1:HELD:wk-a", "1:TAKEN_OVER:wk-a", "2:HELD:wk-b"]);
    expect(h.statuses(attemptId)).toEqual(["QUEUED", "RUNNING"]);
    // wk-a wakes and writes its late result first: refused, nothing admitted, the marker set aside.
    h.finish(attemptId, analysisId, "wk-a", 1, a.outFile, "FAILED");
    await h.outbox.flush();
    expect(h.statuses(attemptId)).toEqual(["QUEUED", "RUNNING"]);
    expect(h.ledger(attemptId)).toEqual(["1:HELD:wk-a", "1:TAKEN_OVER:wk-a", "2:HELD:wk-b", "1:REFUSED:wk-a:WORKER_LEASE_FENCED"]);
    expect(existsSync(join(h.dir, "acked", `${attemptId}.e1.wk-a.refused.json`))).toBe(true);
    // wk-b's result is the attempt's one terminal row.
    h.finish(attemptId, analysisId, "wk-b", 2, b.outFile);
    await h.outbox.flush();
    expect(h.statuses(attemptId)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(h.ledger(attemptId).at(-1)).toBe("2:SETTLED:wk-b");
    expect(readdirSync(join(h.dir, "acked"))).toEqual(expect.arrayContaining([`${attemptId}.e2.json`, `${attemptId}.e2.claim.json`]));
    expect(h.store.state.reservations.filter((r) => r.attempt_id === attemptId && r.state === "RELEASED")).toHaveLength(1);
    // A second late write of wk-a after the attempt settled: refused again, recorded once (idempotent), still one terminal row.
    const artifacts = h.store.state.artifacts.length;
    h.finish(attemptId, analysisId, "wk-a", 1, a.outFile, "FAILED");
    await h.outbox.flush();
    expect(h.statuses(attemptId)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(h.ledger(attemptId).filter((line) => line.includes("REFUSED"))).toEqual(["1:REFUSED:wk-a:WORKER_LEASE_FENCED"]);
    expect(h.store.state.artifacts).toHaveLength(artifacts);
    expect((await h.service.get(h.actor, analysisId)).status).toBe("SUCCEEDED");
  });

  it("no takeover while no other instance heartbeats, nor with the fence off (the S11 single claim)", async () => {
    const alone = harness();
    const one = await alone.start();
    alone.claim(one.attemptId, "wk-a");
    await alone.outbox.flush();
    alone.tick(60_000); // every heartbeat is stale
    await alone.outbox.flush();
    expect(alone.ledger(one.attemptId)).toEqual(["1:HELD:wk-a"]);
    expect(existsSync(join(alone.dir, "jobs", `${one.attemptId}.json`))).toBe(false);

    const off = harness({ fence: false });
    const two = await off.start();
    off.claim(two.attemptId, "wk-a");
    await off.outbox.flush();
    off.tick(31_000);
    off.beat("wk-b");
    await off.outbox.flush();
    expect(off.statuses(two.attemptId)).toEqual(["QUEUED", "RUNNING"]);
    expect(off.store.state.fences).toEqual([]);
    expect(existsSync(join(off.dir, "jobs", `${two.attemptId}.json`))).toBe(false);
    expect(existsSync(join(off.dir, "running", `${two.attemptId}.json`))).toBe(true);
  });

  it("a result marker without an instance id is refused fail-closed; a result with no RUNNING report holds and settles its epoch", async () => {
    const h = harness();
    const first = await h.start();
    const claimed = h.claim(first.attemptId, "wk-a");
    rmRunning(h.dir, first.attemptId);
    h.finish(first.attemptId, first.analysisId, "wk-a", 1, claimed.outFile, "SUCCEEDED", false);
    await h.outbox.flush();
    expect(h.statuses(first.attemptId)).toEqual(["QUEUED"]);
    expect(existsSync(join(h.dir, "acked", `${first.attemptId}.e1.unknown.refused.json`))).toBe(true);
    h.finish(first.attemptId, first.analysisId, "wk-a", 1, claimed.outFile);
    await h.outbox.flush();
    expect(h.statuses(first.attemptId)).toEqual(["QUEUED", "SUCCEEDED"]);
    expect(h.ledger(first.attemptId)).toEqual(["1:HELD:wk-a", "1:SETTLED:wk-a"]);
  });

  it("a takeover recorded by a pass that stopped before the offer is offered once by the next pass; a settled epoch is never taken over", async () => {
    const h = harness();
    const { attemptId } = await h.start();
    h.claim(attemptId, "wk-a");
    await h.outbox.flush();
    expect(await h.fence!.takeOver(attemptId, 1, "wk-a", h.now())).toBe("TAKEN");
    expect(await h.fence!.takeOver(attemptId, 1, "wk-a", h.now())).toBe("ALREADY");
    expect(await h.fence!.takeOver(attemptId, 1, "wk-b", h.now())).toBe("REFUSED");
    expect(await h.fence!.openEpoch(attemptId)).toBe(2);
    h.tick(31_000);
    h.beat("wk-b");
    await h.outbox.flush();
    expect(JSON.parse(readFileSync(join(h.dir, "jobs", `${attemptId}.json`), "utf8"))).toMatchObject({ claim_epoch: 2 });
    expect(h.ledger(attemptId)).toEqual(["1:HELD:wk-a", "1:TAKEN_OVER:wk-a"]);
    // The last epoch is never taken over (its reservation lease decides).
    expect(await h.fence!.takeOver(attemptId, WORKER_FENCE_MAX_EPOCH, "wk-b", h.now())).toBe("REFUSED");

    const settled = harness();
    const done = await settled.start();
    const c = settled.claim(done.attemptId, "wk-a");
    await settled.outbox.flush();
    settled.finish(done.attemptId, done.analysisId, "wk-a", 1, c.outFile);
    await settled.outbox.flush();
    expect(await settled.fence!.takeOver(done.attemptId, 1, "wk-a", settled.now())).toBe("REFUSED");
  });
});

describe("A4-D · GET ops/workers (ADMIN): the instances and the claim fence ledger, typed absence", () => {
  it("non-admin NOT_PERMITTED with nothing else; another transport and the fence off are typed; with the fence the attempt's rows and its holder", async () => {
    const h = harness();
    const { attemptId } = await h.start();
    h.claim(attemptId, "wk-a");
    await h.outbox.flush();
    const read = new AiNativeWorkerFleetReadService(h.files, h.store);
    const denied = (await read.read(false, null)).body;
    expect(denied).toEqual({ schema_version: "ai_native.worker_fleet_read.v1", access: { state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" }, transport: null,
      workers: null, workers_reason: null, fence: null, fences: null, holders: null, fences_reason: null });
    const body = (await read.read(true, attemptId)).body;
    expect(body.access.state).toBe("PERMITTED");
    expect(body.workers!.map((beat) => `${beat.worker_id}:${beat.fresh}`).sort()).toEqual(["wk-a:true", "wk-b:true"]);
    expect(body.fence).toEqual({ state: "ENABLED", reason_code: null });
    expect(body.fences!.map((row) => `${row.claim_epoch}:${row.event}:${row.worker_id}`)).toEqual(["1:HELD:wk-a"]);
    expect(body.holders).toEqual([{ attempt_id: attemptId, claim_epoch: 1, worker_id: "wk-a" }]);
    expect((await read.read(true, null)).body.fences).toHaveLength(1);
    await expect(read.read(true, "../etc")).rejects.toMatchObject({ code: "AI_NATIVE_ANALYSIS_INVALID", status: 400 });
    const off = harness({ fence: false });
    expect((await new AiNativeWorkerFleetReadService(off.files, off.store).read(true, null)).body).toMatchObject({
      transport: "FILE_STAGING", fence: { state: "NOT_ENABLED", reason_code: "WORKER_TAKEOVER_NOT_ENABLED" }, fences: null, holders: null, fences_reason: "WORKER_TAKEOVER_NOT_ENABLED" });
    expect((await new AiNativeWorkerFleetReadService(new UnavailableAnalysisTransport(), h.store).read(true, null)).body).toMatchObject({
      workers: null, workers_reason: "TRANSPORT_NOT_FILE_STAGING", fences: null, fences_reason: "TRANSPORT_NOT_FILE_STAGING" });
    expect(holdersOf([row(ATTEMPT, 1, "HELD", "wk-a"), row(ATTEMPT, 1, "TAKEN_OVER", "wk-a"), row(ATTEMPT, 2, "HELD", "wk-b"), row(ATTEMPT, 2, "SETTLED", "wk-b")])).toEqual([]);
  });
});

function rmRunning(dir: string, attemptId: string): void {
  renameSync(join(dir, "running", `${attemptId}.json`), join(dir, "tmp", `${attemptId}.removed`));
}
