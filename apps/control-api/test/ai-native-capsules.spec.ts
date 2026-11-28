/**
 * S7-B2 (ANX-07) · capsule export (routes S7-7 / S7-8, DX-220, Q-13)
 * without a database.
 *
 * Proves: the manifest is refs-only (no body text, metric value, source byte
 * or bar; schema test); unreadable, retracted and foreign refs are redacted
 * and counted by reason; the manifest digest is stable for the same scope;
 * a double click replays the stored receipt; a target other than
 * WORKSPACE_DOWNLOAD is refused 409 with nothing written; only the creator
 * reads a capsule back; no exposure row, outbox row or provider call is
 * written; capsule export is never a model tool (HF-V1-09); the receipt says
 * provider egress NONE and the audit row names EXPORT_NEW_PROVIDER
 * (UXB-T095, 06-A12).
 */

import { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { createControlApiApp } from "../src/app";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeCapsuleExportReceiptSchema, AiNativeCapsuleManifestSchema, type AiNativeCapsuleExportRequest } from "../src/ai-native/capsules/capsules.contract";
import { AiNativeCapsulesMemoryStore } from "../src/ai-native/capsules/capsules.memory-store";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { DenyListRefAccess } from "../src/ai-native/context/ref-access";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import type { PlanRevisionRow } from "../src/ai-native/experiments/experiments.store";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall } from "../src/ai-native/gateway/policy";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import type { ProfileRecordRow } from "../src/ai-native/profile/profile.repository";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { testConfig } from "./harness";

const WS = "ws_caps_a";
const WS_OTHER = "ws_caps_b";
const USER = { actorUserId: "usr_caps_a" };
const MEMBER = { actorUserId: "usr_caps_b" };
const ALPHA = "a-caps";
const RUN_PINNED = `rrun_${"1".repeat(32)}`;
const RUN_UNLINKED = `rrun_${"9".repeat(32)}`;
const RUN_DENIED = `rrun_${"8".repeat(32)}`;
const SECRET = "the body text that must never leave the profile";

class StepClock extends AiNativeClock {
  t = 1_791_000_000_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

async function expectAiNativeError(promise: Promise<unknown>, code: string, status: number): Promise<void> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiNativeError);
  expect((error as AiNativeError).code).toBe(code);
  expect((error as AiNativeError).status).toBe(status);
}

async function harness(over: { maxRefs?: number } = {}) {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const actor of [USER, MEMBER]) {
    sessions.addMember(WS, actor.actorUserId);
    profiles.addMember(WS, actor.actorUserId);
    experiments.addMember(WS, actor.actorUserId);
  }
  sessions.addMember(WS_OTHER, "usr_caps_c");
  const clock = new StepClock();
  const store = new AiNativeCapsulesMemoryStore(sessions, profiles, experiments);
  const config = { FEATURE_AI_NATIVE_CAPSULES: "true", FEATURE_AI_NATIVE_READOUT: "true", AI_NATIVE_CAPSULE_MAX_REFS: over.maxRefs ?? 64 };
  const capsules = new AiNativeCapsulesService(store, clock, config as never, new DenyListRefAccess([{ ref_kind: "RUN", ref: RUN_DENIED }]));
  const sessionService = new AiNativeSessionService(sessions, new AiNativeEventsFanout(), clock);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const session = (await sessionService.create(USER, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session;
  await sessionService.patchContext(USER, session.session_id, { expected_revision: 1, pin: [{ ref_kind: "RUN", ref: RUN_PINNED }, { ref_kind: "RUN", ref: RUN_DENIED }] });
  const record = (over2: Partial<ProfileRecordRow> = {}): ProfileRecordRow => {
    const row: ProfileRecordRow = { record_id: newAiNativeId("obs"), workspace_id: WS, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_PINNED, session_id: session.session_id,
      body: { review_status: "RECORDED", assertion: SECRET, value: { value: "0.1234", unit: "FRACTION" } }, author_user_id: USER.actorUserId, author_source: "USER",
      created_at_utc_ms: 1_000, ...over2 };
    profiles.state.records.push(row);
    return row;
  };
  const kept = record();
  const foreign = record({ workspace_id: WS_OTHER });
  const otherAlpha = record({ alpha_id: "a-elsewhere" });
  const retracted = record();
  (profiles.state.retractions ??= []).push({ retraction_id: newAiNativeId("rtr"), workspace_id: WS, record_id: retracted.record_id, actor_user_id: USER.actorUserId, reason: "wrong", at_utc_ms: 2 });
  const decision = record({ record_id: newAiNativeId("dcn"), kind: "DECISION", body: { review_status: "RECORDED", kind: "CONTINUE", rationale: SECRET } });
  profiles.state.states.push({ decision_id: decision.record_id, state: "PROPOSED", profile_revision: null, actor: USER.actorUserId, at_utc_ms: 3 });
  const experimentId = newAiNativeId("xpt");
  experiments.state.experiments.push({ experiment_id: experimentId, workspace_id: WS, owner_user_id: USER.actorUserId, session_id: session.session_id,
    question: SECRET, hypothesis: null, origin: "USER", created_by_task_id: null, created_by_turn_id: null, created_at_utc_ms: 10 });
  const foreignExperiment = newAiNativeId("xpt");
  experiments.state.experiments.push({ experiment_id: foreignExperiment, workspace_id: WS, owner_user_id: MEMBER.actorUserId, session_id: null,
    question: "q", hypothesis: null, origin: "USER", created_by_task_id: null, created_by_turn_id: null, created_at_utc_ms: 11 });
  const planRevisionId = `pl_${newAiNativeId("xpt").slice(4)}`;
  const sourceDigest = `sha256:${"c".repeat(64)}`;
  experiments.state.revisions.push({ plan_revision_id: planRevisionId, experiment_id: experimentId, workspace_id: WS, seq: 1, parent_plan_revision_id: null, author: "USER",
    author_user_id: USER.actorUserId, task_id: null, turn_id: null, compilation_status: "READY_TO_APPROVE",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA, alpha_version_id: "av_a-caps_1_0_0", digest: sourceDigest }, data: null, windows: null, random_seed: 7,
      baseline_run_id: null, pins: { rsi_length: 14 } },
    manifest: null, missing: [], refusals: [], comparability: null, comparability_absence_reason: null, execution_manifest_digest: `sha256:${"e".repeat(64)}`,
    created_at_utc_ms: 12 } as unknown as PlanRevisionRow);
  const request = (over3: Partial<AiNativeCapsuleExportRequest["selection"]> = {}, target: AiNativeCapsuleExportRequest["target"] = "WORKSPACE_DOWNLOAD"): AiNativeCapsuleExportRequest => ({
    session_id: session.session_id,
    selection: { alpha_id: ALPHA, experiment_ids: [experimentId, foreignExperiment], run_ids: [RUN_PINNED, RUN_UNLINKED, RUN_DENIED],
      record_ids: [kept.record_id, foreign.record_id, otherAlpha.record_id, retracted.record_id, decision.record_id], include_decisions: true, ...over3 },
    target,
    idempotency_key: key("capsule"),
  });
  return { sessions, profiles, experiments, store, capsules, clock, session, kept, decision, experimentId, planRevisionId, sourceDigest, request, key };
}

describe("AI Native S7-B2 · capsule export (DX-220)", () => {
  it("UXB-T095: a refs-only manifest with redactions counted by reason, egress NONE and an EXPORT_NEW_PROVIDER audit row", async () => {
    const h = await harness();
    const receipt = await h.capsules.create(USER, WS, h.request());
    expect(AiNativeCapsuleExportReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(receipt).toMatchObject({ target: "WORKSPACE_DOWNLOAD", egress: { provider_egress: "NONE" }, actor_user_id: USER.actorUserId, replayed: false });
    const { body } = await h.capsules.read(USER, WS, receipt.capsule_id);
    expect(AiNativeCapsuleManifestSchema.safeParse(body).success).toBe(true);
    expect(body.refs.map((ref) => `${ref.kind}:${ref.id}`)).toEqual([
      "ALPHA_VERSION:av_a-caps_1_0_0",
      `EXPERIMENT:${h.experimentId}`,
      `PLAN_REVISION:${h.planRevisionId}`,
      `RUN:${RUN_PINNED}`,
      `OBSERVATION:${h.kept.record_id}`,
      `DECISION:${h.decision.record_id}`,
    ]);
    expect(body.refs.find((ref) => ref.kind === "DECISION")).toMatchObject({ state: "PROPOSED", body_digest: sha256Digest(h.decision.body) });
    // NOT_READABLE: the member's experiment, the unlinked run, the denied run, the record of another alpha.
    expect(body.redactions).toEqual({ count: 6, by_reason: { NOT_READABLE: 4, RETRACTED: 1, OTHER_WORKSPACE: 1, LIMIT_EXCEEDED: 0 } });
    expect(receipt).toMatchObject({ ref_count: 6, redacted_count: 6, manifest_digest: body.manifest_digest });
    expect(body.source_refs).toEqual([{ ref: "av_a-caps_1_0_0", digest: h.sourceDigest }]);
    expect(body.plan_revisions).toEqual([{ plan_revision_id: h.planRevisionId, requested_spec_digests: [] }]);
    expect(body.protocol_kinds).toEqual(["FIXED_WINDOW_PROBE"]);
    expect(body.evidence_scope).toEqual([{ run_id: RUN_PINNED, lane: null, revision: null }]);
    expect(body.limit_codes).toContain("HOLDOUT_NOT_TRACKED");
    const audit = h.sessions.state.audit.filter((row) => row.operation_id === "aiNativeCapsuleExportCreateV1");
    expect(audit).toEqual([expect.objectContaining({ effect_class: "EXPORT_NEW_PROVIDER", outcome: "APPLIED", target_ref: receipt.capsule_id })]);
  });

  it("refs-only: no body text, metric value, source byte or bar reaches the manifest; the schema admits no other field", async () => {
    const h = await harness();
    const receipt = await h.capsules.create(USER, WS, h.request());
    const { body } = await h.capsules.read(USER, WS, receipt.capsule_id);
    const text = JSON.stringify(body);
    for (const forbidden of [SECRET, "0.1234", "FRACTION", "rsi_length", "bars", "source_bytes", "assertion", "rationale"]) expect(text).not.toContain(forbidden);
    expect(AiNativeCapsuleManifestSchema.safeParse({ ...body, refs: [{ ...body.refs[0], text: SECRET }] }).success).toBe(false);
    expect(AiNativeCapsuleManifestSchema.safeParse({ ...body, values: ["0.1234"] }).success).toBe(false);
    expect(AiNativeCapsuleManifestSchema.safeParse({ ...body, bars: [] }).success).toBe(false);
  });

  it("digest stable: the same scope in the same state has the same manifest digest under a new capsule id; it is the canonical digest of the content", async () => {
    const h = await harness();
    const first = await h.capsules.create(USER, WS, h.request());
    const second = await h.capsules.create(USER, WS, h.request());
    expect(second.capsule_id).not.toBe(first.capsule_id);
    expect(second.manifest_digest).toBe(first.manifest_digest);
    const { body } = await h.capsules.read(USER, WS, first.capsule_id);
    const { capsule_id: _id, created_at_utc_ms: _at, manifest_digest: digest, ...content } = body;
    expect(sha256Digest(canonicalJson(content))).toBe(digest);
  });

  it("replay: a double click returns the stored receipt (replayed) and writes one capsule", async () => {
    const h = await harness();
    const request = h.request();
    const first = await h.capsules.create(USER, WS, request);
    const again = await h.capsules.create(USER, WS, request);
    expect(again).toEqual({ ...first, replayed: true });
    expect(h.store.rows).toHaveLength(1);
    await expectAiNativeError(h.capsules.create(USER, WS, { ...request, selection: { ...request.selection, include_decisions: false } }), "AI_NATIVE_IDEMPOTENCY_CONFLICT", 409);
  });

  it("Q-13: a provider or external target is refused 409 CAPSULE_TARGET_NOT_ENABLED with nothing written; an empty or duplicate selection is 422", async () => {
    const h = await harness();
    for (const target of ["PROVIDER", "EXTERNAL_RECIPIENT"] as const) {
      await expectAiNativeError(h.capsules.create(USER, WS, h.request({}, target)), "CAPSULE_TARGET_NOT_ENABLED", 409);
    }
    await expectAiNativeError(h.capsules.create(USER, WS, h.request({ experiment_ids: [], run_ids: [], record_ids: [], include_decisions: false })), "CAPSULE_SELECTION_INVALID", 422);
    await expectAiNativeError(h.capsules.create(USER, WS, h.request({ run_ids: [RUN_PINNED, RUN_PINNED] })), "CAPSULE_SELECTION_INVALID", 422);
    expect(h.store.rows).toHaveLength(0);
    expect(h.sessions.state.audit.filter((row) => row.operation_id === "aiNativeCapsuleExportCreateV1")).toHaveLength(0);
    expect(h.sessions.state.receipts.filter((row) => row.operation_id === "aiNativeCapsuleExportCreateV1")).toHaveLength(0);
  });

  it("creator-only read: another member, a non-member and a foreign session answer the one neutral 404", async () => {
    const h = await harness();
    const receipt = await h.capsules.create(USER, WS, h.request());
    await expectAiNativeError(h.capsules.read(MEMBER, WS, receipt.capsule_id), "AI_NATIVE_NOT_READABLE", 404);
    await expectAiNativeError(h.capsules.read({ actorUserId: "usr_caps_c" }, WS_OTHER, receipt.capsule_id), "AI_NATIVE_NOT_READABLE", 404);
    await expectAiNativeError(h.capsules.read({ actorUserId: "usr_nobody" }, WS, receipt.capsule_id), "AI_NATIVE_NOT_READABLE", 404);
    await expectAiNativeError(h.capsules.create(MEMBER, WS, h.request()), "AI_NATIVE_SESSION_NOT_FOUND", 404);
  });

  it("cap: refs beyond AI_NATIVE_CAPSULE_MAX_REFS are left out and counted LIMIT_EXCEEDED", async () => {
    const h = await harness({ maxRefs: 3 });
    const receipt = await h.capsules.create(USER, WS, h.request());
    const { body } = await h.capsules.read(USER, WS, receipt.capsule_id);
    expect(body.refs).toHaveLength(3);
    expect(body.redactions.by_reason.LIMIT_EXCEEDED).toBe(3);
    expect(receipt.redacted_count).toBe(9);
  });

  it("HF-V1-09: capsule export is never a model tool; no exposure row, outbox row or provider call is written", async () => {
    const h = await harness();
    expect(AI_NATIVE_TOOL_CATALOG.some((tool) => tool.name.startsWith("capsules."))).toBe(false);
    expect(checkToolCall({ name: "capsules.prepare_export", arguments: {}, arguments_complete: true }, "BUILD")).toMatchObject({ ok: false, failure_code: "TOOL_NOT_IN_CATALOG" });
    const exposures = (h.sessions.state.exposures ?? []).length;
    await h.capsules.create(USER, WS, h.request());
    expect((h.sessions.state.exposures ?? []).length).toBe(exposures);
    expect(Object.keys(h.sessions.state.outbox)).toHaveLength(0);
  });
});

describe("AI Native S7-B2 · route gates of S7-7 / S7-8 / S7-9 (no database)", () => {
  it("capsule routes answer 404 AI_NATIVE_CAPSULES_NOT_ENABLED while the flag is off, 401 without a Portal session when on; S7-9 needs only the module gate", async () => {
    const boot = async (flags: Record<string, string>) => {
      const config = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags });
      const pool = new Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 200 });
      return { app: await createControlApiApp(config, pool), pool };
    };
    const capsuleRoutes: Array<["GET" | "POST", string]> = [
      ["POST", "/api/v1/quantbt/ai-native/capsules/exports"],
      ["GET", "/api/v1/quantbt/ai-native/capsules/exports/cap_aaaaaaaaaaaaaaaaaaaa"],
    ];
    const off = await boot({ FEATURE_AI_NATIVE_CAPSULES: "false", FEATURE_AI_NATIVE_READOUT: "true" });
    const on = await boot({ FEATURE_AI_NATIVE_CAPSULES: "true", FEATURE_AI_NATIVE_READOUT: "true" });
    try {
      for (const [method, url] of capsuleRoutes) {
        const closed = await off.app.inject({ method, url, payload: method === "POST" ? {} : undefined });
        expect(closed.statusCode, url).toBe(404);
        expect(closed.json().error.code).toBe("AI_NATIVE_CAPSULES_NOT_ENABLED");
        const open = await on.app.inject({ method, url, payload: method === "POST" ? {} : undefined });
        expect(open.statusCode, url).toBe(401);
      }
      const compactions = await off.app.inject({ method: "GET", url: "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/compactions" });
      expect(compactions.statusCode).toBe(401);
    } finally {
      for (const item of [off, on]) {
        await item.app.close();
        await item.pool.end();
      }
    }
  });
});
