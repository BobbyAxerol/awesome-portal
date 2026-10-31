/**
 * S9-F12 · the three thanhvuong-owned P1 items of DX-279 on the memory store:
 *
 * - BR-29 / F5-29: `ReaderRefAccess` admits a RUN / ALPHA ref only for a
 *   member and only when the scope-only readers confirm it (Hub read or Run
 *   Library row for a run, registry version or Run Library row for an alpha);
 *   own pinned ref, readable unpinned ref, unreadable ref of the same
 *   workspace and a ref of another workspace; no PortalUser reaches a reader;
 *   bound under FEATURE_AI_NATIVE_READOUT (Q-10), flag off = AdmitAllRefAccess
 *   with the S8 answers byte for byte.
 * - BR-32 / F5-28: with the readout flag a PRESENT value is sourced only when
 *   every cited read time is the `read_at_utc_ms` of a READ_RECEIPT / EVIDENCE
 *   card persisted in the cited session (forged time, another session, no
 *   session → 422 OBSERVATION_VALUE_UNSOURCED, nothing stored).
 * - F5-36: the `evidence_ref` grammar in zod and the OpenAPI component
 *   (sample + negative probes), enforced on a readout-flag write (400), old
 *   rows still readable, flag off unchanged.
 */

import { describe, expect, it } from "vitest";

import { AI_NATIVE_PROVIDERS } from "../src/ai-native/ai-native.module";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEvidenceReadError } from "../src/ai-native/context/evidence-reader";
import { refKey } from "../src/ai-native/context/manifest";
import { ReaderRefAccess, READER_JUDGED_REF_KINDS, refAccessFor } from "../src/ai-native/context/reader-ref-access";
import { makeReadReceipt } from "../src/ai-native/context/readers/receipt";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../src/ai-native/context/ref-access";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AiNativeProfileService, receiptCardMatches } from "../src/ai-native/profile/profile.service";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeObservationCreateRequest } from "../src/ai-native/session.contract";
import { CONTROL_API_CONFIG } from "../src/tokens";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const WS = "ws_refacc_a";
const OTHER_WS = "ws_refacc_b";
const USER = "usr_refacc_a";
const OTHER_USER = "usr_refacc_b";
const ALPHA = "alpha-refacc";
const ALPHA_HIDDEN = "alpha-hidden";
const ALPHA_OTHER = "alpha-other-ws";
const RUN_PINNED = "rrun_0a050000000000000000000000000001";
const RUN_READABLE = "rrun_0a050000000000000000000000000002";
const RUN_HIDDEN = "rrun_0a050000000000000000000000000003";
const RUN_OTHER_WS = "rrun_0a050000000000000000000000000004";
const RUN_LIBRARY_ONLY = "rrun_0a050000000000000000000000000005";
const SESSION = "ses_refaccaaaaaaaaaaaaaa";
const SECOND_PINNED = "ses_refaccpinnedaaaaaaa";
const SECOND_SESSION = "ses_refaccbbbbbbbbbbbbbb";
const REV = `p13r1_${"c".repeat(64)}`;
const READ_AT = 1_790_500_000_000;
const actor = { actorUserId: USER };
const NEUTRAL = contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE;

class StepClock extends AiNativeClock {
  constructor(private t = 1_790_600_000_000) {
    super();
  }
  override now(): number {
    this.t += 7;
    return this.t;
  }
}

/** What the scope-only readers can see, per workspace (the Hub, the Run Library, the alpha registry). */
const VISIBLE = {
  hub: new Map<string, string[]>([[WS, [RUN_READABLE]], [OTHER_WS, [RUN_OTHER_WS]]]),
  library: new Map<string, Array<{ run_id: string; alpha: string }>>([
    [WS, [{ run_id: RUN_READABLE, alpha: ALPHA }, { run_id: RUN_LIBRARY_ONLY, alpha: ALPHA }]],
    [OTHER_WS, [{ run_id: RUN_OTHER_WS, alpha: ALPHA_OTHER }]],
  ]),
};

/** Reader doubles with the readers' own answers; every input is recorded so a test can prove no PortalUser was passed. */
function readers(options: { hubDown?: boolean } = {}) {
  const inputs: Array<Record<string, unknown>> = [];
  const evidence = {
    read: async (input: { actorUserId: string; workspaceId: string; runId: string }) => {
      inputs.push({ reader: "evidence", ...input });
      if (options.hubDown) throw new AiNativeEvidenceReadError("UNAVAILABLE");
      if (!(VISIBLE.hub.get(input.workspaceId) ?? []).includes(input.runId)) throw new AiNativeEvidenceReadError("NOT_READABLE");
      return { source_kind: "FIXTURE" as const, hub: { run_id: input.runId } as never };
    },
  };
  const library = {
    read: async (input: { actorUserId: string; workspaceId: string; filters: { ids?: string[]; alpha?: string[] } }) => {
      inputs.push({ reader: "library", ...input });
      const rows = (VISIBLE.library.get(input.workspaceId) ?? [])
        .filter((row) => (input.filters.ids ? input.filters.ids.includes(row.run_id) : true) && (input.filters.alpha ? input.filters.alpha.includes(row.alpha) : true));
      return { receipt: {} as never, data: { items: rows.map((row) => ({ run_id: row.run_id })) } as never };
    },
  };
  // The REAL alpha reader reads no registry in process (BR-20): registry null, the Run Library decides.
  const alphas = {
    read: async (input: { actorUserId: string; workspaceId: string; alphaId: string }) => {
      inputs.push({ reader: "alpha", ...input });
      return { receipt: {} as never, data: { alpha_id: input.alphaId, registry: null, source: { state: "NOT_PUBLISHED", reason_code: "SOURCE_READ_NOT_PUBLISHED" } } as never };
    },
  };
  const members = new Set([`${WS}\u0000${USER}`, `${OTHER_WS}\u0000${OTHER_USER}`]);
  const workspaces = { isMember: async (workspaceId: string, userId: string) => members.has(`${workspaceId}\u0000${userId}`) };
  const access = new ReaderRefAccess(workspaces, new StepClock(), evidence, library, alphas);
  return { access, inputs, workspaces };
}

const findingsPass: AiNativeFindingCheckPort = {
  checkValues: async (_scope, values) => values.map(() => ({ outcome: "PASS" as const, run_id: RUN_READABLE, revision: REV, checked_at_utc_ms: 1, source_kind: "FIXTURE" as const })),
  evidenceRead: async () => [],
};

function harness(access: AiNativeRefAccess | undefined, readout = false) {
  const store = new AiNativeProfileMemoryStore();
  store.addMember(WS, USER);
  store.addMember(OTHER_WS, OTHER_USER);
  store.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER, pinned_refs: [{ ref_kind: "RUN", ref: RUN_PINNED }] });
  store.addSession({ session_id: SECOND_SESSION, workspace_id: WS, owner_user_id: USER });
  const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: readout ? "true" : "false" };
  const service = new AiNativeProfileService(store, new StepClock(), access, config as never, readout ? findingsPass : null);
  return { store, service };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const evidenceRef = (runId: string, metric = "sharpe") => `${runId}@${REV}#HISTORICAL/metrics/${metric}`;
const cite = (runId: string, readAt: number | null = READ_AT) => ({ operation_id: "researchEvidenceHubGetV1", ref: { run_id: runId, lane: "HISTORICAL" as const, revision: REV }, receipt_read_at_utc_ms: readAt });

/** A note citing one run (no value: neither BR-32 nor F5-36 applies, only ref resolution). */
function note(runId: string, sessionId: string | null = null): AiNativeObservationCreateRequest {
  return { alpha_id: ALPHA, run_id: null, session_id: sessionId, assertion: `note on ${runId}`, value: null, method: null,
    scope: { lane: "HISTORICAL", window: null, fold: null }, refs: [cite(runId, null)] };
}

/** A sourced lesson (PRESENT value) citing one receipt of the session. */
function lesson(patch: Partial<AiNativeObservationCreateRequest> = {}): AiNativeObservationCreateRequest {
  return { alpha_id: ALPHA, run_id: RUN_READABLE, session_id: SESSION, assertion: "w1 Sharpe is the published value",
    value: { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.2300", unit: "ratio", evidence_ref: evidenceRef(RUN_READABLE) },
    method: "read from the Evidence Hub", scope: { lane: "HISTORICAL", window: "w1", fold: null }, refs: [cite(RUN_READABLE)], ...patch };
}

const receiptCard = (runId = RUN_READABLE, readAt = READ_AT) => makeReadReceipt({ operation_id: "researchEvidenceHubGetV1", group: "evidence_claims",
  source_kind: "FIXTURE", ref: { run_id: runId, lane: "HISTORICAL", revision: REV }, read_at_utc_ms: readAt, complete: true });

// ------------------------------------------------------------------ BR-29

describe("S12-P19 (F20, A2 §9.3, DX-388) · an alpha registered here, a record's own alpha, an attachment", () => {
  const clock = new StepClock();
  const members = { isMember: async () => true };
  const noRegistry = { read: async () => ({ receipt: {} as never, data: { registry: null } as never }) };
  const noRuns = { read: async () => ({ receipt: {} as never, data: { items: [] } as never }) };
  const registrations = (rows: Array<[string, string]>, broken = false) => ({
    withActor: async (_scope: unknown, _mode: unknown, work: (tx: never) => Promise<unknown>) => {
      if (broken) throw new Error("read failed");
      return work({ registrationOfAlpha: async (workspaceId: string, alphaId: string) => rows.some((row) => row[0] === workspaceId && row[1] === alphaId) ? { alpha_id: alphaId } : null } as never);
    },
  });
  const judge = (authoring: ReturnType<typeof registrations> | null) =>
    new ReaderRefAccess(members, clock, null, noRuns, noRegistry, null, authoring as never);
  const alphaRef = { ref_kind: "ALPHA" as const, ref: ALPHA };

  it("an alpha this workspace registered reads before its first run; another workspace's registration, none and a failed read do not", async () => {
    const asked = (authoring: ReturnType<typeof registrations> | null) => judge(authoring).deniedRefs({ actorUserId: USER, workspaceId: WS, refs: [alphaRef] });
    expect((await asked(registrations([[WS, ALPHA]]))).size).toBe(0);
    expect((await asked(registrations([[OTHER_WS, ALPHA]]))).size).toBe(1);
    expect((await asked(registrations([]))).size).toBe(1);
    expect((await asked(registrations([[WS, ALPHA]], true))).size).toBe(1);
    expect((await asked(null)).size).toBe(1);
  });

  it("a record on a pinned alpha the profile read refuses is not written, so Save lesson never reports a record it cannot read back", async () => {
    const denyAlpha: AiNativeRefAccess = { deniedRefs: async ({ refs }) => new Set(refs.filter((ref) => ref.ref_kind === "ALPHA").map(refKey)) };
    const { store, service } = harness(denyAlpha);
    store.addSession({ session_id: SECOND_PINNED, workspace_id: WS, owner_user_id: USER, pinned_refs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_PINNED }] });
    expect(await rejection(service.createObservation(actor, WS, note(RUN_PINNED, SECOND_PINNED)))).toMatchObject({ code: "PROFILE_REF_NOT_RESOLVABLE", status: 422 });
    expect(store.state.records).toHaveLength(0);
  });
});

describe("S9-F12 · BR-29 / F5-29 reader-backed ref access (memory store)", () => {
  it("own pinned ref resolves without a read; a readable unpinned ref resolves; unreadable or another workspace's ref is the neutral refusal", async () => {
    const { access, inputs } = readers();
    const { store, service } = harness(access);
    // Own pinned ref: resolves even though no reader can see the run, and no reader is asked for it.
    await expect(service.createObservation(actor, WS, note(RUN_PINNED, SESSION))).resolves.toMatchObject({ session_id: SESSION });
    expect(inputs.some((input) => input.runId === RUN_PINNED)).toBe(false);
    // Readable unpinned ref (the Hub answers), and a run only the Run Library lists.
    await expect(service.createObservation(actor, WS, note(RUN_READABLE))).resolves.toMatchObject({ refs: [{ ref: { run_id: RUN_READABLE } }] });
    await expect(service.createObservation(actor, WS, note(RUN_LIBRARY_ONLY))).resolves.toMatchObject({ refs: [{ ref: { run_id: RUN_LIBRARY_ONLY } }] });
    const stored = store.state.records.length;
    // Unreadable ref of the same workspace, and a ref readable only in another workspace.
    for (const runId of [RUN_HIDDEN, RUN_OTHER_WS]) {
      expect(await rejection(service.createObservation(actor, WS, note(runId))), runId).toMatchObject({ code: "PROFILE_REF_NOT_RESOLVABLE", status: 422 });
    }
    expect(store.state.records).toHaveLength(stored);
  });

  it("opens the profile of a readable alpha; a hidden alpha or another workspace's alpha is the one neutral 404", async () => {
    const { access } = readers();
    const { service } = harness(access);
    await expect(service.profile(actor, WS, ALPHA, undefined)).resolves.toMatchObject({ body: { alpha_id: ALPHA } });
    for (const alphaId of [ALPHA_HIDDEN, ALPHA_OTHER]) {
      expect(await rejection(service.profile(actor, WS, alphaId, undefined)), alphaId).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404, message: NEUTRAL });
    }
  });

  it("S12-P17 (F19, DX-369 a): a DRAFT ref is judged by the drafts store: this workspace's reads, another workspace's, an unknown one and a failed read are denied; no store → opaque", async () => {
    const rows = new Map([["drf_own", { workspace_id: WS }], ["drf_foreign", { workspace_id: OTHER_WS }]]);
    const scopes: unknown[] = [];
    const store = { withActor: async (scope: unknown, _mode: string, work: (tx: { getDraft(id: string): Promise<unknown> }) => Promise<unknown>) => {
      scopes.push(scope);
      return work({ getDraft: async (id) => { if (id === "drf_broken") throw new Error("store down"); return rows.get(id) ?? null; } });
    } };
    const workspaces = { isMember: async () => true };
    const refs = ["drf_own", "drf_foreign", "drf_missing", "drf_broken"].map((ref) => ({ ref_kind: "DRAFT" as const, ref }));
    const denied = await new ReaderRefAccess(workspaces, new StepClock(), null, null, null, store as never).deniedRefs({ actorUserId: USER, workspaceId: WS, refs });
    expect([...denied].sort()).toEqual(["drf_broken", "drf_foreign", "drf_missing"].map((ref) => `DRAFT\u0000${ref}`));
    expect(scopes.every((scope) => JSON.stringify(scope) === JSON.stringify({ actorUserId: USER, workspaceId: WS }))).toBe(true);
    expect(await new ReaderRefAccess(workspaces, new StepClock(), null, null, null, null).deniedRefs({ actorUserId: USER, workspaceId: WS, refs })).toEqual(new Set());
  });

  it("judges only RUN / ALPHA / DRAFT refs, denies everything to a non-member, falls back to the Run Library when the Hub is down, and never passes a PortalUser", async () => {
    const { access, inputs } = readers({ hubDown: true });
    const refs: AiNativeContextRef[] = [
      { ref_kind: "RUN", ref: RUN_READABLE }, { ref_kind: "RUN", ref: RUN_HIDDEN }, { ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "ALPHA", ref: ALPHA_HIDDEN },
      { ref_kind: "DATASET", ref: "ds_any" }, { ref_kind: "UI_SELECTION", ref: "lane:HISTORICAL" },
    ];
    const denied = await access.deniedRefs({ actorUserId: USER, workspaceId: WS, refs });
    expect([...denied].sort()).toEqual([`RUN\u0000${RUN_HIDDEN}`, `ALPHA\u0000${ALPHA_HIDDEN}`].sort());
    expect([...READER_JUDGED_REF_KINDS].sort()).toEqual(["ALPHA", "DRAFT", "RUN"]);
    const outsider = await access.deniedRefs({ actorUserId: OTHER_USER, workspaceId: WS, refs });
    expect(outsider.size).toBe(refs.length);
    expect(await access.deniedRefs({ actorUserId: USER, workspaceId: WS, refs: [{ ref_kind: "DATASET", ref: "ds_any" }] })).toEqual(new Set());
    for (const input of inputs) {
      expect(Object.keys(input).filter((key) => /user$/i.test(key) && key !== "actorUserId"), JSON.stringify(input)).toEqual([]);
      expect(input.actorUserId).toBe(USER);
    }
    // The object keeps no actor, request or user between calls.
    expect(Object.values(access).some((value) => value !== null && typeof value === "object" && "userId" in (value as object))).toBe(false);
  });

  it("is bound under FEATURE_AI_NATIVE_READOUT (Q-10): off → AdmitAllRefAccess and the S8 answers byte for byte, on → the reader-backed resolver", async () => {
    const provider = AI_NATIVE_PROVIDERS.find((item) => typeof item === "object" && "provide" in item && item.provide === AI_NATIVE_REF_ACCESS) as
      { useFactory: (config: unknown, readers: AiNativeRefAccess) => AiNativeRefAccess; inject: unknown[] };
    expect(provider.inject).toEqual([CONTROL_API_CONFIG, ReaderRefAccess]);
    const { access, inputs } = readers();
    const on = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true" } as const;
    expect(provider.useFactory(on, access)).toBe(access);
    expect(refAccessFor(on, access)).toBe(access);
    for (const off of [{ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "false" }, { FEATURE_AI_NATIVE: "false", FEATURE_AI_NATIVE_READOUT: "true" }]) {
      expect(provider.useFactory(off, access)).toBeInstanceOf(AdmitAllRefAccess);
    }
    // Flag off: the same requests answer exactly as with the S8 binding, and no reader is ever asked.
    const bound = harness(provider.useFactory({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "false" }, access));
    const s8 = harness(new AdmitAllRefAccess());
    for (const runId of [RUN_PINNED, RUN_READABLE, RUN_HIDDEN, RUN_OTHER_WS]) {
      const left = await bound.service.createObservation(actor, WS, note(runId));
      const right = await s8.service.createObservation(actor, WS, note(runId));
      expect({ ...left, record_id: "x" }, runId).toEqual({ ...right, record_id: "x" });
    }
    expect((await bound.service.profile(actor, WS, ALPHA_HIDDEN, undefined)).body.alpha_id).toBe(ALPHA_HIDDEN);
    expect(inputs).toEqual([]);
  });
});

// ------------------------------------------------------------------ BR-32

describe("S9-F12 · BR-32 / F5-28 receipt read time checked against the session's persisted cards (readout flag)", () => {
  it("stores a lesson whose cited read time is a persisted READ_RECEIPT of the cited session", async () => {
    const { store, service } = harness(new AdmitAllRefAccess(), true);
    store.addSessionCard(SESSION, receiptCard());
    await expect(service.createObservation(actor, WS, lesson())).resolves.toMatchObject({ session_id: SESSION, value: { state: "PRESENT" } });
  });

  it("accepts an EVIDENCE card of the same run and read time", async () => {
    const { store, service } = harness(new AdmitAllRefAccess(), true);
    store.addSessionCard(SESSION, {
      kind: "EVIDENCE", source_kind: "FIXTURE", run_id: RUN_READABLE, workspace_id: WS, revision: REV, etag: null, readiness: "COMPLETE",
      availability: { state: "AVAILABLE", reason_code: null }, as_of_utc_ms: READ_AT, read_at_utc_ms: READ_AT,
      data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null }, claims: "NOT_READ", open_path: `/research/quantbt/runs/${RUN_READABLE}/evidence`,
    });
    const parsed = contract.AiNativeEvidenceCardSchema.safeParse(store.state.cards![0]!.card);
    expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues)).toBe(true);
    await expect(service.createObservation(actor, WS, lesson())).resolves.toMatchObject({ value: { state: "PRESENT" } });
  });

  it("refuses a forged read time, a card of another session, no cited session and one forged ref beside a real one (422 OBSERVATION_VALUE_UNSOURCED, nothing stored)", async () => {
    const { store, service } = harness(new AdmitAllRefAccess(), true);
    store.addSessionCard(SESSION, receiptCard());
    store.addSessionCard(SECOND_SESSION, receiptCard(RUN_READABLE, READ_AT + 5));
    const cases: Array<[string, AiNativeObservationCreateRequest]> = [
      ["forged time", lesson({ refs: [cite(RUN_READABLE, READ_AT + 1)] })],
      ["time persisted in another session", lesson({ refs: [cite(RUN_READABLE, READ_AT + 5)] })],
      ["no cited session", lesson({ session_id: null })],
      ["one forged ref beside a real one", lesson({ refs: [cite(RUN_READABLE), cite(RUN_READABLE, READ_AT + 2)] })],
      ["another run at the real time", lesson({ refs: [cite(RUN_LIBRARY_ONLY)] })],
    ];
    for (const [label, request] of cases) {
      expect(await rejection(service.createObservation(actor, WS, request)), label).toMatchObject({ code: "OBSERVATION_VALUE_UNSOURCED", status: 422 });
    }
    expect(store.state.records).toEqual([]);
  });

  it("matches on operation, read time and every ref key the citation states", () => {
    const card = receiptCard();
    expect(receiptCardMatches(cite(RUN_READABLE), card)).toBe(true);
    expect(receiptCardMatches({ ...cite(RUN_READABLE), operation_id: "researchRunLibraryListV1" }, card)).toBe(false);
    expect(receiptCardMatches({ ...cite(RUN_READABLE), ref: { run_id: RUN_READABLE, lane: "CURRENT_SOURCE" } }, card)).toBe(false);
    expect(receiptCardMatches({ ...cite(RUN_READABLE), ref: { run_id: RUN_READABLE, revision: `p13r1_${"d".repeat(64)}` } }, card)).toBe(false);
    expect(receiptCardMatches(cite(RUN_READABLE, null), card)).toBe(false);
  });

  it("flag off: the S8 rule stays byte for byte (any non-null read time, no session needed)", async () => {
    const { service } = harness(new AdmitAllRefAccess(), false);
    await expect(service.createObservation(actor, WS, lesson({ session_id: null, refs: [cite(RUN_READABLE, READ_AT + 1)] }))).resolves.toMatchObject({ value: { state: "PRESENT" } });
  });
});

// ------------------------------------------------------------------ F5-36

describe("S9-F12 · F5-36 evidence_ref grammar", () => {
  const good = [evidenceRef(RUN_READABLE), `${RUN_READABLE}@UNREVISIONED#CURRENT_SOURCE/oos_performance/NET_RETURN_FRACTION`];
  const bad = [`ev_${RUN_READABLE}`, `${RUN_READABLE}@${REV}#HISTORICAL/metrics/`, `${RUN_READABLE}@${REV}#LIVE/metrics/sharpe`, `${RUN_READABLE}#HISTORICAL/metrics/sharpe`,
    `${RUN_READABLE}@${REV}#HISTORICAL/charts/sharpe`, `${RUN_READABLE}@${REV}#HISTORICAL/metrics/${"m".repeat(140)}`];

  it("zod and the OpenAPI component agree on the published sample and the negative probes", () => {
    const validator = openApiValidator(DOCUMENT, "AiNativeEvidenceRef");
    for (const sample of good) {
      validator.assert(sample);
      expect(contract.AiNativeEvidenceRefSchema.safeParse(sample).success, sample).toBe(true);
    }
    for (const sample of bad) {
      expect(validator.check(sample), `openapi ${sample}`).toBe(false);
      expect(contract.AiNativeEvidenceRefSchema.safeParse(sample).success, `zod ${sample}`).toBe(false);
    }
    // Additive: the stored value keeps the S2 bound in both, so old rows stay readable.
    const old = { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.2300", unit: "ratio", evidence_ref: `ev_${RUN_READABLE}` };
    openApiValidator(DOCUMENT, "AiNativeEvidenceValue").assert(old);
    expect(contract.AiNativeEvidenceValueSchema.safeParse(old).success).toBe(true);
  });

  it("refuses an off-grammar evidence_ref on a readout-flag write (400 AI_NATIVE_PROFILE_INVALID), keeps old rows readable, and leaves the flag-off write unchanged", async () => {
    const { store, service } = harness(new AdmitAllRefAccess(), true);
    store.addSessionCard(SESSION, receiptCard());
    const legacy = lesson({ value: { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.2300", unit: "ratio", evidence_ref: `ev_${RUN_READABLE}` } });
    expect(await rejection(service.createObservation(actor, WS, legacy))).toMatchObject({ code: "AI_NATIVE_PROFILE_INVALID", status: 400 });
    expect(store.state.records).toEqual([]);
    await expect(service.createObservation(actor, WS, lesson())).resolves.toMatchObject({ value: { evidence_ref: evidenceRef(RUN_READABLE) } });
    // A row written before the grammar (flag off) is still projected with the flag on.
    const off = harness(new AdmitAllRefAccess(), false);
    const written = await off.service.createObservation(actor, WS, legacy);
    expect(written.value).toMatchObject({ evidence_ref: `ev_${RUN_READABLE}` });
    store.state.records.push(...off.store.state.records);
    const { body } = await service.profile(actor, WS, ALPHA, undefined);
    expect(body.observations.map((item) => item.record_id)).toContain(written.record_id);
    expect(body.complete).toBe(true);
  });
});
