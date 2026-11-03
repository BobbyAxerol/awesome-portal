/**
 * A3 §9.3 · Resume summary on `GET /api/v1/quantbt/ai-native/sessions`.
 *
 * Memory stores only (the PostgreSQL statements are proved by
 * `ai-native-a3i-resume-summary.db.spec.ts`). Proves: every list row carries
 * a `summary` that parses under the contract; each module reader is asked
 * once per list page with all of the page's session ids (never once per
 * row); a reader that is absent or switched off reads NOT_ENABLED and one
 * that fails reads UNAVAILABLE, for every row and never as "none"; pins come
 * from the session's current context; the keyset cursor reaches row 11 and
 * the summary there is the same projection; the list ETag moves when only a
 * summary moves. Then each module's batch read, on its memory store, keeps
 * the rule its snapshot axis uses (the draft axis' pinned-else-newest rule,
 * the validation axis, the registration of the head bytes, the head plan
 * with its approval and revocation, the analyses list's preview exclusion
 * and newest attempt status) with a fixed number of store calls.
 */

import { describe, expect, it, vi } from "vitest";

import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAuthoringMemoryStore } from "../src/ai-native/authoring/authoring.store";
import { AiNativeRegistrationService } from "../src/ai-native/authoring/registration.service";
import { AiNativeValidationService } from "../src/ai-native/authoring/validation.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import type { AiNativeDraftRegistrationLookup, AiNativeDraftValidationLookup } from "../src/ai-native/drafts/drafts.ports";
import { AiNativeDraftsService, type AiNativeDraftAxisReader } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import type { AiNativeExperimentAxisReader } from "../src/ai-native/experiments/experiments.ports";
import type { AiNativeComputeAxisReader } from "../src/ai-native/analysis/analysis.ports";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeSessionListPageSchema, AiNativeSessionSummarySchema } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";

const WS = "ws_a3i_resume";
const OTHER_WS = "ws_a3i_other";
const USER = "usr_a3i_resume";
const actor = { actorUserId: USER };
const scope = { actorUserId: USER, workspaceId: WS };
let keySeq = 0;
const key = () => `a3i-resume-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  private t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

const digest = (c: string) => `sha256:${c.repeat(64)}`;

/* ------------------------------------------------------------ list composition */

type Readers = { draft?: AiNativeDraftAxisReader | null; experiment?: AiNativeExperimentAxisReader | null; compute?: AiNativeComputeAxisReader | null };

async function listHarness(count: number, readers: Readers) {
  const store = new AiNativeMemoryStore();
  store.addMember(WS, USER);
  const service = new AiNativeSessionService(store, new AiNativeEventsFanout(), new StepClock(), undefined, null,
    readers.compute ?? null, readers.draft ?? null, readers.experiment ?? null);
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const refs = index === 0 ? [{ ref_kind: "ALPHA" as const, ref: "a_resume" }, { ref_kind: "RUN" as const, ref: "rrun_resume_1" }, { ref_kind: "RUN" as const, ref: "rrun_resume_2" },
      { ref_kind: "DATASET" as const, ref: "crypto-binance-1m" }] : [];
    const created = await service.create(actor, { mode: "ASK", idempotency_key: key(), ...(refs.length > 0 ? { initial_context: { refs } } : {}) }, WS);
    ids.push(created.session.session_id);
  }
  return { store, service, ids };
}

function fakeDraftReader(answer: (ids: string[]) => Map<string, unknown> | null | Promise<never>) {
  const summaries = vi.fn(async (_user: string, _ws: string, sessions: readonly { session_id: string }[]) => answer(sessions.map((row) => row.session_id)));
  return { reader: { read: async () => null, summaries } as unknown as AiNativeDraftAxisReader, summaries };
}
function fakeIdsReader<R>(answer: (ids: string[]) => Map<string, unknown> | null | Promise<never>) {
  const summaries = vi.fn(async (_user: string, _ws: string, ids: readonly string[]) => answer([...ids]));
  return { reader: { read: async () => null, axis: async () => null, summaries } as unknown as R, summaries };
}

const DRAFT = { draft_id: newAiNativeId("dft"), head_revision_id: newAiNativeId("dr"), head_seq: 3, registration_state: "NOT_REGISTERED", validation: "PASS" } as const;
const PLAN = { experiment_id: newAiNativeId("xpt"), plan_revision_id: newAiNativeId("pl"), seq: 2, compilation_status: "INCOMPLETE", derived: "CURRENT", approval: "NONE" } as const;

describe("A3 §9.3 · the session list carries a Resume summary per row", () => {
  it("asks each module once per page with every id of the page, and every row parses under the contract", async () => {
    let pinned = "";
    const draft = fakeDraftReader((ids) => new Map(ids.map((id) => [id, id === pinned ? DRAFT : null])));
    const plan = fakeIdsReader<AiNativeExperimentAxisReader>((ids) => new Map(ids.map((id) => [id, id === pinned ? PLAN : null])));
    const analyses = fakeIdsReader<AiNativeComputeAxisReader>((ids) => new Map(ids.map((id) => [id, id === pinned ? { count: 4, newest_status: "RUNNING" } : { count: 0, newest_status: null }])));
    const { service, ids } = await listHarness(12, { draft: draft.reader, experiment: plan.reader, compute: analyses.reader });
    pinned = ids[0];
    const page = await service.list(actor, WS, { limit: 50 });
    expect(AiNativeSessionListPageSchema.safeParse(page).success).toBe(true);
    expect(page.items).toHaveLength(12);
    for (const spy of [draft.summaries, plan.summaries, analyses.summaries]) expect(spy).toHaveBeenCalledTimes(1);
    expect(draft.summaries.mock.calls[0][2].map((row) => row.session_id)).toEqual(page.items.map((item) => item.session_id));
    expect([...plan.summaries.mock.calls[0][2]].sort()).toEqual([...ids].sort());
    const first = page.items.find((item) => item.session_id === ids[0])!;
    expect(AiNativeSessionSummarySchema.parse(first.summary)).toEqual({
      schema_version: "ai_native.session_summary.v1",
      pins: { alpha: "a_resume", run: "rrun_resume_1", dataset: "crypto-binance-1m" },
      draft: { state: "READ", draft: DRAFT },
      plan: { state: "READ", plan: PLAN },
      analyses: { state: "READ", count: 4, newest_status: "RUNNING" },
    });
    const other = page.items.find((item) => item.session_id === ids[5])!;
    expect(other.summary).toEqual({
      schema_version: "ai_native.session_summary.v1",
      pins: { alpha: null, run: null, dataset: null },
      draft: { state: "READ", draft: null },
      plan: { state: "READ", plan: null },
      analyses: { state: "READ", count: 0, newest_status: null },
    });
  });

  it("an absent or switched-off reader is NOT_ENABLED and a failing one UNAVAILABLE, for every row; the list itself still answers", async () => {
    const off = fakeIdsReader<AiNativeExperimentAxisReader>(() => null);
    const failing = fakeIdsReader<AiNativeComputeAxisReader>(() => Promise.reject(new Error("analysis store down")));
    const { service } = await listHarness(3, { experiment: off.reader, compute: failing.reader });
    const page = await service.list(actor, WS, { limit: 50 });
    expect(page.items).toHaveLength(3);
    for (const item of page.items) {
      expect(item.summary?.draft).toEqual({ state: "NOT_READ", reason_code: "NOT_ENABLED" });
      expect(item.summary?.plan).toEqual({ state: "NOT_READ", reason_code: "NOT_ENABLED" });
      expect(item.summary?.analyses).toEqual({ state: "NOT_READ", reason_code: "UNAVAILABLE" });
    }
    expect(AiNativeSessionListPageSchema.safeParse(page).success).toBe(true);
  });

  it("a reader that names no row for a session keeps analyses typed (never a count of 0 it did not read)", async () => {
    const partial = fakeIdsReader<AiNativeComputeAxisReader>((ids) => new Map([[ids[0], { count: 1, newest_status: "SUCCEEDED" }]]));
    const { service } = await listHarness(2, { compute: partial.reader });
    const page = await service.list(actor, WS, { limit: 50 });
    const states = page.items.map((item) => item.summary?.analyses);
    expect(states).toContainEqual({ state: "READ", count: 1, newest_status: "SUCCEEDED" });
    expect(states).toContainEqual({ state: "NOT_READ", reason_code: "UNAVAILABLE" });
  });

  it("the keyset cursor reaches row 11 and past it; each page is one batch per module over that page only", async () => {
    const draft = fakeDraftReader((ids) => new Map(ids.map((id) => [id, null])));
    const { service, ids } = await listHarness(13, { draft: draft.reader });
    const first = await service.list(actor, WS, { limit: 10 });
    expect(first.items).toHaveLength(10);
    expect(first.coverage).toBe("PARTIAL");
    const second = await service.list(actor, WS, { limit: 10, cursor: first.next_cursor! });
    expect(second.items).toHaveLength(3);
    expect(second.next_cursor).toBeNull();
    expect(draft.summaries).toHaveBeenCalledTimes(2);
    expect(draft.summaries.mock.calls[1][2].map((row) => row.session_id)).toEqual(second.items.map((item) => item.session_id));
    expect(new Set([...first.items, ...second.items].map((item) => item.session_id))).toEqual(new Set(ids));
    for (const item of second.items) expect(item.summary?.draft).toEqual({ state: "READ", draft: null });
  });

  it("the list ETag moves when only a summary moves", async () => {
    let status: "RUNNING" | "SUCCEEDED" = "RUNNING";
    const analyses = fakeIdsReader<AiNativeComputeAxisReader>((ids) => new Map(ids.map((id) => [id, { count: 1, newest_status: status }])));
    const { service } = await listHarness(2, { compute: analyses.reader });
    const before = await service.list(actor, WS, { limit: 50 });
    expect((await service.list(actor, WS, { limit: 50 })).etag).toBe(before.etag);
    status = "SUCCEEDED";
    const after = await service.list(actor, WS, { limit: 50 });
    expect(after.items.map((item) => item.snapshot_revision)).toEqual(before.items.map((item) => item.snapshot_revision));
    expect(after.etag).not.toBe(before.etag);
  });
});

/* ------------------------------------------------------------ drafts batch */

function draftRow(id: string, sessionId: string | null, at: number, workspaceId = WS) {
  return { draft_id: id, workspace_id: workspaceId, session_id: sessionId, owner_user_id: USER, alpha_id: null, origin: { kind: "BLANK" }, created_at_utc_ms: at } as never;
}
function revisionRow(draftId: string, seq: number, sourceDigest: string, workspaceId = WS) {
  return { revision_id: newAiNativeId("dr"), draft_id: draftId, workspace_id: workspaceId, seq, kind: seq === 1 ? "CREATE" : "SAVE", source_text: "x", source_digest: sourceDigest,
    byte_length: 1, line_count: 1, created_at_utc_ms: seq } as never;
}

/** Records every tx method name a unit calls, so a test can say which reads ran. */
function recordTx<S extends object>(store: S): string[] {
  const names: string[] = [];
  const target = store as unknown as { tx: (...args: unknown[]) => object };
  const original = target.tx.bind(store);
  target.tx = (...args: unknown[]) => new Proxy(original(...args), {
    get(object, property) {
      const value = (object as Record<string | symbol, unknown>)[property];
      if (typeof value === "function") names.push(String(property));
      return value;
    },
  });
  return names;
}

describe("A3 §9.3 · the drafts batch keeps the snapshot's draft rule", () => {
  const S1 = newAiNativeId("ses");
  const S2 = newAiNativeId("ses");
  const S3 = newAiNativeId("ses");
  const D_OLD = newAiNativeId("dft");
  const D_NEW = newAiNativeId("dft");
  const D_S2 = newAiNativeId("dft");
  const D_FOREIGN = newAiNativeId("dft");

  function seeded(registrations: AiNativeDraftRegistrationLookup | null, validations: AiNativeDraftValidationLookup | null, flags = { FEATURE_AI_NATIVE: "true" as const, FEATURE_AI_NATIVE_DRAFTS: "true" as const }) {
    const store = new AiNativeDraftsMemoryStore();
    store.addMember(WS, USER);
    store.state.drafts.push(draftRow(D_OLD, S1, 10), draftRow(D_NEW, S1, 20), draftRow(D_S2, S2, 15), draftRow(D_FOREIGN, S2, 30, OTHER_WS));
    store.state.revisions.push(revisionRow(D_OLD, 1, digest("a")), revisionRow(D_NEW, 1, digest("b")), revisionRow(D_NEW, 2, digest("c")), revisionRow(D_S2, 1, digest("d")),
      revisionRow(D_FOREIGN, 1, digest("e"), OTHER_WS));
    const service = new AiNativeDraftsService(store, new StepClock(), flags, new AiNativeDraftTemplates(), null, null, registrations, validations);
    return { store, service };
  }

  it("pinned DRAFT of this workspace wins, else the session's newest; a foreign pin is ignored; registration and validation come from one batch read each", async () => {
    const byDigests = vi.fn(async (_scope: unknown, digests: readonly string[]) => new Map(digests.filter((d) => d === digest("a")).map((d) => [d, { registration_id: "reg_x", alpha_id: "a_x", alpha_version_id: "av_x", source_digest: d, draft_id: D_OLD, revision_id: null }])));
    const axes = vi.fn(async (_scope: unknown, heads: readonly { draft_id: string }[]) => new Map(heads.map((head) => [head.draft_id, head.draft_id === D_NEW ? "FAIL" as const : "PASS" as const])));
    const registrations = { byDigest: async () => { throw new Error("per-row read"); }, byAlphaVersion: async () => null, byDigests } as AiNativeDraftRegistrationLookup;
    const validations = { axis: async () => { throw new Error("per-row read"); }, axes } as AiNativeDraftValidationLookup;
    const { store, service } = seeded(registrations, validations);
    const names = recordTx(store);
    const result = await service.summaries(USER, WS, [
      { session_id: S1, pinned_refs: [{ ref_kind: "DRAFT", ref: D_NEW }, { ref_kind: "DRAFT", ref: D_OLD }] },
      { session_id: S2, pinned_refs: [{ ref_kind: "DRAFT", ref: D_FOREIGN }] },
      { session_id: S3, pinned_refs: [] },
    ]);
    expect(result?.get(S1)).toMatchObject({ draft_id: D_OLD, head_seq: 1, registration_state: "DRAFT", validation: "PASS" });
    expect(result?.get(S2)).toMatchObject({ draft_id: D_S2, head_seq: 1, registration_state: "NOT_REGISTERED", validation: "PASS" });
    expect(result?.get(S3)).toBeNull();
    expect(byDigests).toHaveBeenCalledTimes(1);
    expect(axes).toHaveBeenCalledTimes(1);
    expect(names.filter((name) => name !== "isMember").sort()).toEqual(["getDrafts", "headRevisions", "latestDraftsOfSessions"]);
  });

  it("unpinned: the newest draft of the session, at its head", async () => {
    const { service } = seeded(null, null);
    const result = await service.summaries(USER, WS, [{ session_id: S1, pinned_refs: [] }]);
    expect(result?.get(S1)).toMatchObject({ draft_id: D_NEW, head_seq: 2, registration_state: "NOT_REGISTERED", validation: "NOT_CHECKED" });
  });

  it("drafts switched off answers null (the list says NOT_ENABLED), and a lookup without a batch read throws (the list says UNAVAILABLE)", async () => {
    expect(await seeded(null, null, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "false" as never }).service.summaries(USER, WS, [{ session_id: S1, pinned_refs: [] }])).toBeNull();
    const noBatch = { axis: async () => "PASS" as const } as AiNativeDraftValidationLookup;
    await expect(seeded(null, noBatch).service.summaries(USER, WS, [{ session_id: S1, pinned_refs: [] }])).rejects.toThrow();
  });
});

/* ------------------------------------------------------------ authoring batch */

describe("A3 §9.3 · validation and registration batch reads keep the axis rule", () => {
  const D1 = newAiNativeId("dft");
  const D2 = newAiNativeId("dft");
  const D3 = newAiNativeId("dft");
  function authoring() {
    const analysis = new AiNativeAnalysisMemoryStore();
    analysis.addMember(WS, USER);
    const drafts = new AiNativeDraftsMemoryStore();
    drafts.addMember(WS, USER);
    const store = new AiNativeAuthoringMemoryStore(analysis, drafts);
    const clock = new StepClock();
    const validation = (draftId: string, sourceDigest: string, outcome: string, at: number, expires: number | null) => ({
      validation_id: newAiNativeId("val"), workspace_id: WS, draft_id: draftId, revision_id: newAiNativeId("dr"), actor_user_id: USER, session_id: null, source_digest: sourceDigest,
      outcome, statement: "s", upstream_parse: null, upstream_gates: null, registry_match: null, e2_preview_ids: [], source_file_ref: null, gate_receipt_id: null,
      expires_at_utc_ms: expires, created_at_utc_ms: at,
    }) as never;
    const far = clock.now() + 3_600_000;
    store.state.validations.push(
      validation(D1, digest("1"), "FAIL", 10, far), validation(D1, digest("1"), "PASS", 20, far), // newest on the bytes decides
      validation(D2, digest("9"), "PASS", 30, far), // an older head of D2: its new bytes are STALE
      validation(D3, digest("3"), "PASS", 40, 1), // expired
    );
    store.state.registrations.push({ registration_id: "reg_a", workspace_id: WS, draft_id: D1, revision_id: "dr_x", validation_id: "val_x", actor_user_id: USER, mode: "NEW",
      recovered: false, alpha_id: "a_x", alpha_version_id: "av_x", version_label: "1.0.0", lifecycle_state: "DRAFT", source_digest: digest("1"), gate_receipt_id: null, upstream: null, created_at_utc_ms: 1 } as never);
    const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_AUTHORING: "true" } as never;
    return {
      store,
      validations: new AiNativeValidationService(store, {} as never, {} as never, {} as never, clock, config),
      registrations: new AiNativeRegistrationService(store, {} as never, {} as never, {} as never, clock, config),
    };
  }

  it("axes: newest on the bytes, else STALE when the draft was checked on other bytes, else NOT_CHECKED; EXPIRED by TTL", async () => {
    const { validations } = authoring();
    const axes = await validations.axes(scope, [
      { draft_id: D1, source_digest: digest("1") }, { draft_id: D2, source_digest: digest("2") }, { draft_id: D3, source_digest: digest("3") },
      { draft_id: newAiNativeId("dft"), source_digest: digest("7") },
    ]);
    expect([...axes.values()]).toEqual(["PASS", "STALE", "EXPIRED", "NOT_CHECKED"]);
  });

  it("byDigests: the registration of each head's bytes in one read", async () => {
    const { registrations } = authoring();
    const found = await registrations.byDigests(scope, [digest("1"), digest("2")]);
    expect([...found.keys()]).toEqual([digest("1")]);
    expect(found.get(digest("1"))).toMatchObject({ alpha_version_id: "av_x", draft_id: D1 });
  });
});

/* ------------------------------------------------------------ experiments batch */

describe("A3 §9.3 · the plan batch keeps the head plan and approval rule", () => {
  const S1 = newAiNativeId("ses");
  const S2 = newAiNativeId("ses");
  const S3 = newAiNativeId("ses");
  const S4 = newAiNativeId("ses");

  it("newest experiment per session, its head revision, the head's approval with revocation; derived only where no command can exist", async () => {
    const clock = new StepClock();
    const now = clock.now();
    const store = new AiNativeExperimentsMemoryStore();
    store.addMember(WS, USER);
    const experiment = (sessionId: string, at: number) => ({ experiment_id: newAiNativeId("xpt"), workspace_id: WS, session_id: sessionId, created_at_utc_ms: at }) as never;
    const old1 = experiment(S1, 1);
    const new1 = experiment(S1, 2);
    const e2 = experiment(S2, 3);
    const e3 = experiment(S3, 4);
    store.state.experiments.push(old1, new1, e2, e3);
    const revision = (exp: { experiment_id: string }, seq: number, status: string) => ({ plan_revision_id: newAiNativeId("pl"), experiment_id: exp.experiment_id, workspace_id: WS, seq, compilation_status: status }) as never;
    const r1a = revision(new1, 1, "DRAFT");
    const r1b = revision(new1, 2, "INCOMPLETE");
    const r2 = revision(e2, 1, "READY_TO_APPROVE");
    const r3 = revision(e3, 1, "READY_TO_APPROVE");
    store.state.revisions.push(revision(old1, 1, "READY_TO_APPROVE"), r1a, r1b, r2, r3);
    const approval = (rev: { plan_revision_id: string }, expires: number) => ({ approval_id: newAiNativeId("apv"), workspace_id: WS, plan_revision_id: rev.plan_revision_id, expires_at_utc_ms: expires }) as never;
    const a2 = approval(r2, now + 3_600_000);
    const a3 = approval(r3, now + 3_600_000);
    store.state.approvals.push(a2, a3);
    store.state.revocations.push({ revocation_id: "rvk_x", workspace_id: WS, approval_id: (a3 as { approval_id: string }).approval_id, actor_user_id: USER, reason: "r", at_utc_ms: now } as never);
    const names = recordTx(store);
    const axis = new AiNativeExperimentAxis(store, { enabled: () => true } as never, clock);
    const result = await axis.summaries(USER, WS, [S1, S2, S3, S4]);
    expect(result?.get(S1)).toEqual({ experiment_id: (new1 as { experiment_id: string }).experiment_id, plan_revision_id: (r1b as { plan_revision_id: string }).plan_revision_id, seq: 2,
      compilation_status: "INCOMPLETE", derived: "CURRENT", approval: "NONE" });
    expect(result?.get(S2)).toMatchObject({ compilation_status: "READY_TO_APPROVE", derived: null, approval: "VALID" });
    expect(result?.get(S3)).toMatchObject({ approval: "REVOKED", derived: null });
    expect(result?.get(S4)).toBeNull();
    expect(names.filter((name) => name !== "isMember").sort()).toEqual(["approvalsOfPlanRevisions", "headPlanRevisionFacts", "latestExperimentsOfSessions", "revocationsOfApprovals"]);
    expect(await new AiNativeExperimentAxis(store, { enabled: () => false } as never, clock).summaries(USER, WS, [S1])).toBeNull();
  });
});

/* ------------------------------------------------------------ analyses batch */

describe("A3 §9.3 · the analyses batch keeps the list's rules", () => {
  it("counts every analysis but internal previews, names the newest one's latest attempt status, in two reads", async () => {
    const S1 = newAiNativeId("ses");
    const S2 = newAiNativeId("ses");
    const store = new AiNativeAnalysisMemoryStore();
    store.addMember(WS, USER);
    const analysis = (sessionId: string, kind: string, at: number) => ({ analysis_id: newAiNativeId("an"), workspace_id: WS, session_id: sessionId, kind, created_at_utc_ms: at, allowance_grant_ref: null }) as never;
    const a1 = analysis(S1, "FORMULA", 1);
    const a2 = analysis(S1, "EPISODES", 2);
    const preview = analysis(S1, "ALPHA_PREVIEW", 3);
    store.state.analyses.push(a1, a2, preview);
    const id = (row: unknown) => (row as { analysis_id: string }).analysis_id;
    const state = (analysisId: string, ordinal: number, seq: number, status: string) => ({ attempt_id: `att_${analysisId}_${ordinal}`, seq, analysis_id: analysisId, ordinal, runner: "WORKER",
      fencing_token: 1, status, reason_code: null, detail: null, at_utc_ms: seq }) as never;
    store.state.states.push(state(id(a2), 1, 1, "QUEUED"), state(id(a2), 1, 2, "FAILED"), state(id(a2), 2, 1, "QUEUED"), state(id(a2), 2, 2, "RUNNING"), state(id(preview), 1, 1, "QUEUED"));
    const names = recordTx(store);
    const service = Object.create(AiNativeAnalysisService.prototype) as AiNativeAnalysisService;
    Object.assign(service, { store, enabled: () => true });
    const result = await service.summaries(USER, WS, [S1, S2]);
    expect(result?.get(S1)).toEqual({ count: 2, newest_status: "RUNNING" });
    expect(result?.get(S2)).toEqual({ count: 0, newest_status: null });
    expect(names.filter((name) => name !== "isMember").sort()).toEqual(["analysisTalliesOfSessions", "attemptStates"]);
    Object.assign(service, { enabled: () => false });
    expect(await service.summaries(USER, WS, [S1])).toBeNull();
  });
});
