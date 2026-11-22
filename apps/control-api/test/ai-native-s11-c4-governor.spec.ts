/**
 * S11-C4 · AI-side fair share of the AI Native analysis governor (BR-12,
 * BR-74 AI side, F9-06; UXB-T088…T092 for the part the AI Native governor
 * owns) on the in-memory store with the real analysis service, outbox and
 * ingest (no runner: a recording transport, results ingested by the test).
 *
 * Proves: one person cannot hold every slot while another person waits
 * (round robin by person: the queue order counts the person's active and
 * earlier queued attempts, ties to the person served least recently, then by
 * age); the queue position a read publishes
 * is that order; the outbox admits the fair-first attempt even when an older
 * claim of the busy person comes first (deferred claims are given back at
 * the end of the pass); a person past the queued cap is refused typed with
 * nothing queued (backpressure); a 4 GiB request is refused at the contract
 * and a reservation never shrinks the spec's memory (T088 AI side); twelve
 * sessions of six people never exceed the cap and get unique positions
 * (T090 governor half); release is once and the allowance charge equals the
 * measured CPU (T091 governor half); and nothing a reader of another
 * workspace sees names the slot holder (T092).
 *
 * NOT_RUN here (owner Bobby, PROPOSAL BR-12 / BR-74 in UPSTREAM_PROPOSALS.md):
 * the shared manual + AI governor of the Research scheduler, heavy-slot
 * occupancy and memory reservation of QuantBT runs, a queue position of a
 * QuantBT run.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { ControlApiConfig } from "../src/config";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { AiNativeAnalysisJob, AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService, AnalysisResourceUnavailable } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore, type QueuedAttempt } from "../src/ai-native/analysis/analysis.store";
import { AI_NATIVE_FAIR_SHARE, AiNativeAnalysisGovernor, fairOrder, fairShareOwnerOf } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { testConfig } from "./harness";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const SAMPLES = resolve(contractsRoot, "ai-native/analysis/samples");
const sample = (name: string) => JSON.parse(readFileSync(join(SAMPLES, name), "utf8")) as Record<string, unknown>;
const FORMULA_SPEC = (sample("job.formula.json") as { spec: AiNativeAnalysisSpec }).spec;
const REPRODUCIBILITY = (sample("result.failed.formula.json") as { reproducibility: AiNativeAnalysisResultIngest["reproducibility"] }).reproducibility;

const WS = "ws_s11c4_gov_a";
const WS_OTHER = "ws_s11c4_gov_b";
const PEOPLE = ["usr_s11c4_a", "usr_s11c4_b", "usr_s11c4_c", "usr_s11c4_d", "usr_s11c4_e", "usr_s11c4_f"];
const STRANGER = "usr_s11c4_x";
let keySeq = 0;
const key = () => `s11c4-gov-${String(++keySeq).padStart(6, "0")}`;

/** Every reading moves 3 ms, so creation order is queue order (same-millisecond rows would order by random id). */
class StepClock extends AiNativeClock {
  private t = Date.now();
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
}

function harness(overrides: Partial<Record<string, string>> = {}) {
  const cfg: ControlApiConfig = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", AI_NATIVE_ARTIFACT_ROOT: "", ...overrides });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  for (const person of PEOPLE) {
    sessions.addMember(WS, person);
    store.addMember(WS, person);
  }
  sessions.addMember(WS_OTHER, STRANGER);
  store.addMember(WS_OTHER, STRANGER);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, null, null);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup);
  const transport = new RecordingTransport();
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
  return { cfg, sessions, store, clock, governor, ingest, transport, service, outbox, sessionService };
}
type Harness = ReturnType<typeof harness>;

/** Create every session before the first analysis: a background outbox pass commits its own copy of the in-memory store and would drop a session added meanwhile. */
async function sessionOf(h: Harness, person: string, workspace = WS): Promise<string> {
  const created = await h.sessionService.create({ actorUserId: person }, { workspace_id: workspace, mode: "ASK", idempotency_key: key() }, workspace);
  h.store.addSession({ session_id: created.session.session_id, workspace_id: workspace, owner_user_id: person, pinned_refs: [] });
  return created.session.session_id;
}

async function analyze(h: Harness, person: string, sessionId: string, workspace = WS, spec: unknown = FORMULA_SPEC) {
  const { analysis } = await h.service.create({ actorUserId: person, workspaceId: workspace }, { session_id: sessionId, spec: spec as AiNativeAnalysisSpec, idempotency_key: key() },
    { origin: "USER", taskId: null, taskKind: null });
  return analysis;
}

const attemptOf = (analysis: contract.AiNativeAnalysis) => analysis.attempts.at(-1)!;
const position = async (h: Harness, person: string, analysisId: string, workspace = WS) =>
  attemptOf(await h.service.get({ actorUserId: person, workspaceId: workspace }, analysisId)).queue_position;

async function finish(h: Harness, job: AiNativeAnalysisJob, cpuMs = 2): Promise<void> {
  const base = { schema_version: "ai_native.analysis_result.v1" as const, analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
    terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", coverage: null, episode_set: null, failure: null };
  await h.ingest.ingest({ ...base, status: "RUNNING", usage: null, reproducibility: null });
  await h.ingest.ingest({ ...base, status: "FAILED", terminal_reason: "USER_CODE_ERROR", reproducibility: REPRODUCIBILITY,
    usage: { elapsed_ms: 3, cpu_ms: cpuMs, rss_peak_bytes: 1_048_576, io_read_bytes: null, io_write_bytes: null },
    failure: { code: "USER_CODE_ERROR", detail: "test" } } as AiNativeAnalysisResultIngest);
}

const queued = (attempt: string, actor: string | undefined, at: number, reserved = false): QueuedAttempt =>
  ({ attempt_id: attempt, analysis_id: `an_${attempt}`, workspace_id: WS, queued_at_utc_ms: at, reserved, ...(actor ? { actor_user_id: actor } : {}) });

describe("S11-C4 · BR-12 / BR-74 / F9-06 · AI-side fair share of the analysis governor", () => {
  it("fairOrder: round robin by person over active + earlier queued attempts, ties by age; reserved first; one person keeps FIFO", () => {
    const [a, b, c] = PEOPLE;
    const list = [queued("q1", a, 1), queued("q2", a, 2), queued("q3", b, 3), queued("q4", a, 4), queued("q5", c, 5), queued("q0", b, 0, true)];
    // A holds one active slot: its queued attempts rank 1, 2, 3; B ranks 0; C ranks 0.
    expect(fairOrder(list, [fairShareOwnerOf(WS, a)]).map((row) => row.attempt_id)).toEqual(["q0", "q3", "q5", "q1", "q2", "q4"]);
    // Nobody active: first attempts of each person by age, then the second round.
    expect(fairOrder(list, []).map((row) => row.attempt_id)).toEqual(["q0", "q1", "q3", "q5", "q2", "q4"]);
    // A single person: exactly the FIFO order of the cell (the S3 order is unchanged).
    const solo = [queued("s1", a, 1), queued("s2", a, 2), queued("s3", a, 3)];
    expect(fairOrder(solo, [fairShareOwnerOf(WS, a)]).map((row) => row.attempt_id)).toEqual(["s1", "s2", "s3"]);
    // A tie goes to the person served least recently: A was just served, so B's first attempt goes before A's older one.
    const tie = [queued("t1", a, 1), queued("t2", b, 2)];
    expect(fairOrder(tie, [], new Map([[fairShareOwnerOf(WS, a), 50]])).map((row) => row.attempt_id)).toEqual(["t2", "t1"]);
    expect(fairOrder(tie, [], new Map([[fairShareOwnerOf(WS, a), 50], [fairShareOwnerOf(WS, b), 60]])).map((row) => row.attempt_id)).toEqual(["t1", "t2"]);
    // An attempt without a named person (an older store) is its own owner: FIFO by age.
    expect(fairOrder([queued("n2", undefined, 2), queued("n1", undefined, 1)].sort((l, r) => l.queued_at_utc_ms - r.queued_at_utc_ms), []).map((row) => row.attempt_id))
      .toEqual(["n1", "n2"]);
  });

  it("T089 (AI side): a second person is admitted before the busy person's later attempts; positions follow the fair order; same global cap", async () => {
    const h = harness();
    const [a, b] = PEOPLE;
    const sa = await sessionOf(h, a);
    const sb = await sessionOf(h, b);
    const a1 = await analyze(h, a, sa);
    await h.outbox.flush();
    expect(h.transport.jobs.map((job) => job.analysis_id)).toEqual([a1.analysis_id]);
    const a2 = await analyze(h, a, sa);
    const a3 = await analyze(h, a, sa);
    const b1 = await analyze(h, b, sb);
    await h.outbox.flush();
    // The cap holds (one active), nothing else was published.
    expect(h.transport.jobs).toHaveLength(1);
    expect((await h.store.withSystem((tx) => tx.activeReservations())).length).toBe(1);
    // Positions count the dispatched attempt first (the S3 rule); then B's first attempt, then A's later ones (FIFO would say 4).
    expect(await position(h, b, b1.analysis_id)).toBe(2);
    expect(await position(h, a, a2.analysis_id)).toBe(3);
    expect(await position(h, a, a3.analysis_id)).toBe(4);
    // A's first attempt ends: the slot goes to the fair-first attempt, not to A's older claim.
    await finish(h, h.transport.jobs[0]);
    await h.outbox.flush();
    expect(h.transport.jobs.map((job) => job.analysis_id)).toEqual([a1.analysis_id, b1.analysis_id]);
    await finish(h, h.transport.jobs[1]);
    await h.outbox.flush();
    await finish(h, h.transport.jobs[2]);
    await h.outbox.flush();
    expect(h.transport.jobs.map((job) => job.analysis_id)).toEqual([a1.analysis_id, b1.analysis_id, a2.analysis_id, a3.analysis_id]);
    // Every outbox claim was given back or acked: nothing stays claimed by a deferral.
    expect(h.store.state.outbox.filter((row) => row.acked_at_utc_ms === null && row.claimed_at_utc_ms !== null)).toEqual([]);
  });

  it("backpressure: a person past the queued cap is refused 503 typed with nothing queued; another person still queues", async () => {
    const h = harness({ AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: "100", AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS: "3600000" });
    const [a, b] = PEOPLE;
    const sa = await sessionOf(h, a);
    const sb = await sessionOf(h, b);
    await analyze(h, a, sa);
    await h.outbox.flush();
    for (let index = 0; index < AI_NATIVE_FAIR_SHARE.queuedPerOwnerMax; index += 1) await analyze(h, a, sa);
    const before = h.store.state.analyses.length;
    const refused = await analyze(h, a, sa).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AnalysisResourceUnavailable);
    expect([(refused as AiNativeError).code, (refused as AiNativeError).status]).toEqual(["ANALYSIS_RESOURCE_UNAVAILABLE", 503]);
    expect((refused as AnalysisResourceUnavailable).queuePosition).toBeNull();
    expect(h.store.state.analyses.length).toBe(before);
    expect(await position(h, b, (await analyze(h, b, sb)).analysis_id)).toBe(2);
  });

  it("T088 (AI side): 4 GiB is refused by the contract before anything is queued; a reservation holds exactly the spec's memory, never less", async () => {
    const h = harness();
    const [a] = PEOPLE;
    const sa = await sessionOf(h, a);
    const huge = { ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, memory_bytes: 4 * 1_073_741_824 } };
    const refused = await analyze(h, a, sa, WS, huge).then(() => null, (error: unknown) => error);
    expect(refused).not.toBeNull();
    expect(h.store.state.analyses).toEqual([]);
    expect(h.store.state.reservations).toEqual([]);
    const ok = await analyze(h, a, sa, WS, { ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, memory_bytes: 268_435_456 } });
    await h.outbox.flush();
    const [reservation] = h.store.state.reservations;
    expect(reservation).toMatchObject({ analysis_id: ok.analysis_id, memory_bytes: 268_435_456, state: "ACTIVE" });
  });

  it("T090 (governor half): twelve sessions of six people never exceed the cap; positions are unique and round robin by person", async () => {
    const h = harness({ AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2" });
    const slots: Array<{ person: string; sessionId: string }> = [];
    for (let round = 0; round < 2; round += 1) for (const person of PEOPLE) slots.push({ person, sessionId: await sessionOf(h, person) });
    const created: Array<{ person: string; analysisId: string }> = [];
    for (const slot of slots) created.push({ person: slot.person, analysisId: (await analyze(h, slot.person, slot.sessionId)).analysis_id });
    await h.outbox.flush();
    expect((await h.store.withSystem((tx) => tx.activeReservations())).length).toBe(2);
    expect(h.transport.jobs.map((job) => job.analysis_id)).toEqual([created[0].analysisId, created[1].analysisId]);
    const positions = await Promise.all(created.slice(2).map((row) => position(h, row.person, row.analysisId)));
    expect(new Set(positions).size).toBe(positions.length);
    // First round of the four waiting people (c…f), then their second round (never served yet), then a and b who hold the slots (FIFO: 3…12 in order).
    expect(positions).toEqual([3, 4, 5, 6, 11, 12, 7, 8, 9, 10]);
    for (let step = 0; step < 10; step += 1) {
      await finish(h, h.transport.jobs[step]);
      await h.outbox.flush();
      expect((await h.store.withSystem((tx) => tx.activeReservations())).length).toBeLessThanOrEqual(2);
    }
    expect(h.transport.jobs).toHaveLength(12);
  });

  it("T091 (governor half): a release counts once; the allowance charges the measured CPU of a finished attempt", async () => {
    const h = harness();
    const [a] = PEOPLE;
    const sa = await sessionOf(h, a);
    await analyze(h, a, sa);
    await h.outbox.flush();
    const job = h.transport.jobs[0];
    const before = await h.store.withSystem((tx) => h.governor.allowanceUsage(tx, sa));
    await finish(h, job, 7);
    expect(await h.store.withSystem((tx) => h.governor.release(tx, job.attempt_id, "TERMINAL_RESULT", Date.now()))).toBe(false);
    const after = await h.store.withSystem((tx) => h.governor.allowanceUsage(tx, sa));
    expect(after.analysesUsed).toBe(before.analysesUsed);
    expect(after.cpuMsUsed).toBe(7);
    expect(h.store.state.reservations.filter((row) => row.state === "RELEASED")).toHaveLength(1);
  });

  it("T092: a reader of another workspace sees counts only; the holder's ids never appear, its analysis reads as the neutral 404", async () => {
    const h = harness();
    const [a] = PEOPLE;
    const sa = await sessionOf(h, a);
    const stranger = await sessionOf(h, STRANGER, WS_OTHER);
    const held = await analyze(h, a, sa);
    await h.outbox.flush();
    const waiting = await analyze(h, STRANGER, stranger, WS_OTHER);
    const axis = await h.store.withSystem((tx) => h.governor.computeAxis(tx, stranger));
    expect(axis).toMatchObject({ profile: "analysis_v1", active: 1, queued: 1 });
    const text = JSON.stringify(axis);
    for (const leak of [held.analysis_id, sa, a, WS]) expect(text).not.toContain(leak);
    expect(await position(h, STRANGER, waiting.analysis_id, WS_OTHER)).toBe(2);
    const denied = await h.service.get({ actorUserId: STRANGER, workspaceId: WS_OTHER }, held.analysis_id).then(() => null, (error: unknown) => error) as AiNativeError;
    expect([denied.status, denied.message]).toEqual([404, contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE]);
  });
});
