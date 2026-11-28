/**
 * S11-K3 · provider boundary and capsule fixes of the wave-5 audit (code
 * audit C-L5, C-L6, C-L2, C-L3, C-L11), no database.
 *
 * Proves: with no egress rule for a real profile the snapshot does not offer
 * `conversation.send` (typed reason naming the missing policy) and `prepare`
 * refuses with the same gate; the capability read already said "not
 * admitted" (the audit's "admitted" claim is checked, not assumed); the
 * shared capability invalidation key does not depend on any clock, so a
 * revoke stamped by a slower replica is seen at once; capsule export and
 * import redact a record by the readability of the run it is linked to, not
 * by whether the manifest lists that run (included decisions too); a
 * provider capsule target for a session the actor does not own answers the
 * neutral 404 before any egress gate; the memory fakes keep the 161 / 170 /
 * 164 rules the database keeps.
 */

import { describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { Capabilities } from "../src/ai-native/bridge/contract";
import type { AiNativeCapsuleExportRequest, AiNativeCapsuleManifest } from "../src/ai-native/capsules/capsules.contract";
import { AiNativeCapsulesMemoryStore } from "../src/ai-native/capsules/capsules.memory-store";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { DenyListRefAccess } from "../src/ai-native/context/ref-access";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import type { ProfileRecordRow } from "../src/ai-native/profile/profile.repository";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService, egressNotConfiguredProfiles } from "../src/ai-native/provider/capability.service";
import { conformanceHarness, CONFORMANCE_WORKSPACE, ConformanceClock } from "../src/ai-native/provider/conformance/harness";
import { ProviderTestAdapter, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { EGRESS_NOT_CONFIGURED_MESSAGE } from "../src/ai-native/provider/egress";
import { AiNativeProviderMemoryStore } from "../src/ai-native/provider/provider.memory-store";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ControlApiConfig } from "../src/config";

const REAL_POLICY = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "REAL_PROVIDER" }, classes: {
  CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "ALLOWED", AGGREGATE_METRICS: "ALLOWED", SOURCE: "ALLOWED", BAR_WINDOWS: "ALLOWED", PRIVATE_NOTES: "ALLOWED" } }] });
const asReal = (doc: Capabilities): Capabilities => ({
  ...doc,
  connections: doc.connections.map((connection, index) => (index === 0 ? { ...connection, auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API" } : connection)),
  model_profiles: doc.model_profiles.map((profile, index) => (index === 0 ? { ...profile, runtime_label: "REAL_PROVIDER", auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API" } : profile)),
});
const plain: ScriptItem[] = [{ event: "turn.started", payload: {} }, { event: "text.delta", payload: { block_index: 0, text: "x" } },
  { event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] } }];

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiNativeError);
  return error as AiNativeError;
}

// ================================================================ C-L5

describe("S11-K3 · C-L5 a real profile without an egress rule: the send is not offered, and prepare refuses with the same gate", () => {
  async function scene(policy: string) {
    const adapter = new ProviderTestAdapter(() => plain, { capabilities: asReal });
    const h = conformanceHarness({ adapter, policy });
    const session = await h.createSession();
    const read = await h.capabilities.read(CONFORMANCE_WORKSPACE, h.actor.actorUserId);
    const send = async () => (await h.sessions.snapshot(h.actor, session.session_id, null)).body.available_actions.find((action) => action.action_id === "conversation.send");
    return { adapter, h, session, read, send };
  }

  it("verifies the audit's premise: the capability read never said admitted (EGRESS_NOT_ADMITTED); it names the profile as not configured", async () => {
    const { h, read } = await scene("");
    expect(read.profiles[0]).toMatchObject({ admitted: false, reason: "EGRESS_NOT_ADMITTED" });
    expect(egressNotConfiguredProfiles(read, h.capabilities.policy)).toEqual([read.profiles[0]!.profile.model_profile_ref]);
  });

  it("the snapshot does not offer conversation.send (typed reason naming the missing policy); a send is refused at prepare EGRESS_POLICY_DENIED, nothing started", async () => {
    const { adapter, h, session, read, send } = await scene("");
    expect(await send()).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED",
      reason_detail: `no egress policy is configured for ${read.profiles[0]!.profile.model_profile_ref}; nothing may leave the workspace` });
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    const view = await h.view();
    expect(view.attempts[sent.attempt.attempt_id]).toMatchObject({ status: "FAILED", terminal_reason: "EGRESS_POLICY_DENIED" });
    const failed = view.events.find((event) => event.type === "turn.failed");
    expect((failed?.payload as { message_safe?: string } | undefined)?.message_safe).toBe(EGRESS_NOT_CONFIGURED_MESSAGE);
    expect(adapter.turnCalls()).toEqual([]);
    expect(view.bindings).toEqual([]);
  });

  it("with a rule for the profile, or with the test adapter, the send stays offered exactly as before", async () => {
    const configured = await scene(REAL_POLICY);
    expect(configured.read.profiles[0]).toMatchObject({ admitted: true });
    expect(await configured.send()).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" });
    const h = conformanceHarness({ adapter: new ProviderTestAdapter(() => plain) });
    const session = await h.createSession();
    await h.capabilities.read(CONFORMANCE_WORKSPACE, h.actor.actorUserId);
    const action = (await h.sessions.snapshot(h.actor, session.session_id, null)).body.available_actions.find((item) => item.action_id === "conversation.send");
    expect(action).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" });
  });
});

// ================================================================ C-L6

describe("S11-K3 · C-L6 the shared invalidation key does not depend on any clock", () => {
  it("a revoke stamped by a replica whose clock is an hour behind still makes the second instance read again before its TTL", async () => {
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(CONFORMANCE_WORKSPACE, "usr_k3_cache");
    const store = new AiNativeProviderMemoryStore(sessions);
    const bridge = new ProviderTestAdapter(() => []);
    const clock = new ConformanceClock();
    const config = { FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_EGRESS_POLICY: "", AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000 } as ControlApiConfig;
    const make = () => new AiNativeCapabilityService(bridge, new AiNativeActorContextService(store), clock, config, store);
    const first = make();
    const second = make();
    await first.invalidatePersisted({ workspaceId: CONFORMANCE_WORKSPACE, actorUserId: "usr_k3_cache" }, "CAPABILITY_REVISION_CHANGED");
    await second.read(CONFORMANCE_WORKSPACE, "usr_k3_cache");
    await second.read(CONFORMANCE_WORKSPACE, "usr_k3_cache");
    expect(bridge.capabilityQueries).toHaveLength(1);
    // The other replica writes its AUTH_REVOKED row with a clock one hour behind.
    await store.withSystem((unit) => unit.provider.insertCacheInvalidation!({ invalidation_id: newAiNativeId("pci"), workspace_id: CONFORMANCE_WORKSPACE,
      actor_user_id: "usr_k3_cache", reason: "AUTH_REVOKED", session_id: null, attempt_id: null, created_at_utc_ms: clock.t - 3_600_000 }));
    await second.read(CONFORMANCE_WORKSPACE, "usr_k3_cache");
    expect(bridge.capabilityQueries).toHaveLength(2);
    await second.read(CONFORMANCE_WORKSPACE, "usr_k3_cache");
    expect(bridge.capabilityQueries).toHaveLength(2);
  });
});

// ================================================================ C-L2 / C-L3 (capsules)

const WS = "ws_s11k3_a";
const USER = { actorUserId: "usr_s11k3_a" };
const MEMBER = { actorUserId: "usr_s11k3_b" };
const ALPHA = "a-s11k3";
const RUN_PINNED = `rrun_${"1".repeat(32)}`;
const RUN_HIDDEN = `rrun_${"9".repeat(32)}`;
let keySeq = 0;
const key = (prefix = "s11k3") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;

class StepClock extends AiNativeClock {
  t = 1_792_000_000_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

function capsuleHarness() {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const actor of [USER, MEMBER]) {
    sessions.addMember(WS, actor.actorUserId);
    profiles.addMember(WS, actor.actorUserId);
    experiments.addMember(WS, actor.actorUserId);
  }
  const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CAPSULES: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_CAPSULE_IMPORT: "true",
    AI_NATIVE_CAPSULE_MAX_REFS: 64, AI_NATIVE_CAPSULE_RETENTION_MS: 0 };
  const clock = new StepClock();
  const store = new AiNativeCapsulesMemoryStore(sessions, profiles, experiments);
  const service = (access: DenyListRefAccess | null = null, capabilities: unknown = null) =>
    new AiNativeCapsulesService(store, clock, config as never, access, capabilities as never, null);
  const sessionService = new AiNativeSessionService(sessions, new AiNativeEventsFanout(), clock);
  const createSession = async (actor = USER) => (await sessionService.create(actor, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session;
  const record = (sessionId: string, over: Partial<ProfileRecordRow> = {}): ProfileRecordRow => {
    const row: ProfileRecordRow = { record_id: newAiNativeId("obs"), workspace_id: WS, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_PINNED, session_id: sessionId,
      body: { review_status: "RECORDED", assertion: "a body that never leaves the profile", value: { value: "0.1", unit: "FRACTION" } },
      author_user_id: USER.actorUserId, author_source: "USER", created_at_utc_ms: 1_000 + profiles.state.records.length, ...over };
    profiles.state.records.push(row);
    return row;
  };
  const exportRequest = (sessionId: string, selection: Partial<AiNativeCapsuleExportRequest["selection"]> = {}, target: AiNativeCapsuleExportRequest["target"] = "WORKSPACE_DOWNLOAD"):
    AiNativeCapsuleExportRequest => ({ session_id: sessionId, target, idempotency_key: key("capsule"),
    selection: { alpha_id: ALPHA, experiment_ids: [], run_ids: [], record_ids: [], include_decisions: false, ...selection } });
  return { sessions, profiles, service, sessionService, createSession, record, exportRequest };
}

describe("S11-K3 · C-L2 capsule redaction by readability, not by manifest membership", () => {
  it("export: a named record linked to a run the actor cannot read is NOT_READABLE although the selection lists no run", async () => {
    const h = capsuleHarness();
    const session = await h.createSession();
    const visible = h.record(session.session_id);
    const hidden = h.record(session.session_id, { run_id: RUN_HIDDEN });
    const service = h.service(new DenyListRefAccess([{ ref_kind: "RUN", ref: RUN_HIDDEN }]));
    const receipt = await service.create(USER, WS, h.exportRequest(session.session_id, { record_ids: [visible.record_id, hidden.record_id] }));
    const manifest = (await service.read(USER, WS, receipt.capsule_id)).body;
    expect(manifest.refs.map((ref) => ref.id)).toEqual([visible.record_id]);
    expect(manifest.redactions.by_reason).toMatchObject({ NOT_READABLE: 1 });
  });

  it("export: an included decision linked to an unreadable run is left out like a named one", async () => {
    const h = capsuleHarness();
    const session = await h.createSession();
    const decision = h.record(session.session_id, { record_id: newAiNativeId("dcn"), kind: "DECISION", run_id: RUN_HIDDEN, body: { review_status: "RECORDED", decision: "drop" } as never });
    const service = h.service(new DenyListRefAccess([{ ref_kind: "RUN", ref: RUN_HIDDEN }]));
    const receipt = await service.create(USER, WS, h.exportRequest(session.session_id, { include_decisions: true }));
    const manifest = (await service.read(USER, WS, receipt.capsule_id)).body;
    expect(manifest.refs.map((ref) => ref.id)).not.toContain(decision.record_id);
    expect(manifest.redactions.by_reason).toMatchObject({ NOT_READABLE: 1 });
  });

  it("import: a record whose run the importer cannot read is NOT_READABLE although the manifest lists no RUN ref", async () => {
    const h = capsuleHarness();
    const source = await h.createSession();
    const hidden = h.record(source.session_id, { run_id: RUN_HIDDEN });
    const exporter = h.service();
    const receipt = await exporter.create(USER, WS, h.exportRequest(source.session_id, { record_ids: [hidden.record_id] }));
    const manifest = (await exporter.read(USER, WS, receipt.capsule_id)).body as AiNativeCapsuleManifest;
    expect(manifest.refs.map((ref) => `${ref.kind}:${ref.id}`)).toEqual([`OBSERVATION:${hidden.record_id}`]);
    const target = await h.createSession();
    const imported = await h.service(new DenyListRefAccess([{ ref_kind: "RUN", ref: RUN_HIDDEN }]))
      .importCapsule(USER, WS, { session_id: target.session_id, manifest: manifest as unknown as Record<string, unknown>, idempotency_key: key("import") });
    expect(imported.refs).toEqual([]);
    expect(imported.redactions.by_reason).toMatchObject({ NOT_READABLE: 1, RETRACTED: 0 });
  });
});

describe("S11-K3 · C-L3 a provider capsule target for a session the actor does not own", () => {
  it("answers the neutral 404 before any egress gate (no capability read, no preference read of that session)", async () => {
    const h = capsuleHarness();
    const theirs = await h.createSession(USER);
    let lastReads = 0;
    const capabilities = { enabled: () => true, lastRead: () => { lastReads += 1; return { absence: null }; }, select: () => ({ ok: false }),
      policy: { digest: `sha256:${"d".repeat(64)}`, configuredFor: () => true } };
    const error = await refusal(h.service(null, capabilities).create(MEMBER, WS, h.exportRequest(theirs.session_id, {}, "PROVIDER")));
    expect(error).toMatchObject({ status: 404, message: AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE });
    expect(lastReads).toBe(0);
    // The owner still gets the typed gate.
    const owner = await refusal(h.service(null, capabilities).create(USER, WS, h.exportRequest(theirs.session_id, {}, "PROVIDER")));
    expect(owner).toMatchObject({ code: "AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED", status: 409 });
  });
});

// ================================================================ C-L11 (memory fakes keep the database rules)

describe("S11-K3 · C-L11 the memory fakes refuse what the 161 / 170 / 164 guards refuse", () => {
  it("branches, evaluation scopes and invalidations outside the target guard are refused (23514), service-shaped rows pass", async () => {
    const h = capsuleHarness();
    const parent = await h.createSession();
    const child = await h.createSession();
    const other = await h.createSession();
    const seeded = await h.sessions.withSystem(async (tx) => {
      const ids: Record<string, { task: string; turn: string; attempt: string; checkpoint: string }> = {};
      for (const sessionId of [parent.session_id, other.session_id]) {
        const context = (await tx.getContext(sessionId, 1))!;
        const task = newAiNativeId("tsk");
        const turn = newAiNativeId("trn");
        const attempt = newAiNativeId("att");
        const checkpoint = newAiNativeId("chk");
        await tx.insertTask({ task_id: task, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
          binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [] }, created_by: USER.actorUserId, created_at: 1, updated_at: 1, stopped_at: null });
        await tx.insertTurn({ turn_id: turn, task_id: task, session_id: sessionId, role: "AGENT", client_message_id: null, text: "t", context_manifest_ref: context.context_manifest_ref,
          status: "COMPLETED", created_at: 1, completed_at: 2 });
        await tx.insertAttempt({ attempt_id: attempt, turn_id: turn, ordinal: 1, bridge_version: null, request_key: `${turn}:${attempt}`, status: "COMPLETED", terminal_reason: null,
          bridge_last_sequence: 0, started_at: 1, ended_at: 2, prefix_fingerprint: null, context_plan: null });
        await tx.insertCheckpoint({ checkpoint_id: checkpoint, task_id: task, turn_id: turn, attempt_id: null, kind: "COMPACTION", tool_call_id: null, payload: { covered: 1 }, created_at: 1 });
        ids[sessionId] = { task, turn, attempt, checkpoint };
      }
      return ids;
    });
    const p = seeded[parent.session_id]!;
    const o = seeded[other.session_id]!;
    const branch = (over: Record<string, unknown>) => h.sessions.withSystem((tx) => tx.insertBranch!({ branch_id: newAiNativeId("brn"), workspace_id: WS, parent_session_id: parent.session_id,
      parent_turn_id: p.turn, parent_checkpoint_id: p.checkpoint, parent_context_revision: 1, parent_through_utc_ms: 2, child_session_id: child.session_id,
      root_session_id: parent.session_id, depth: 1, created_by: USER.actorUserId, reason: null, created_at_utc_ms: 3, ...over } as never));
    await expect(branch({ parent_checkpoint_id: o.checkpoint })).rejects.toMatchObject({ code: "23514" });
    await expect(branch({ created_by: MEMBER.actorUserId })).rejects.toMatchObject({ code: "23514" });
    await branch({});
    const created = h.sessions.state.branches!.at(-1)!;
    const scope = (sessionId: string, over: Record<string, unknown>) => h.sessions.withSystem((tx) => tx.insertEvaluationScope!({ scope_id: newAiNativeId("esc"), workspace_id: WS,
      session_id: sessionId, seq: 1, mode: "RETROSPECTIVE", inherited_from_branch_id: null, reason: "r", actor_user_id: USER.actorUserId, created_at_utc_ms: 4, ...over } as never));
    await expect(scope(other.session_id, { actor_user_id: MEMBER.actorUserId })).rejects.toMatchObject({ code: "23514" });
    await expect(scope(child.session_id, { mode: "CAUSAL", inherited_from_branch_id: created.branch_id })).rejects.toMatchObject({ code: "23514" });
    await expect(scope(other.session_id, { seq: 2 })).rejects.toMatchObject({ code: "23514" });
    await scope(child.session_id, { inherited_from_branch_id: created.branch_id });
    await scope(other.session_id, {});
    const provider = new AiNativeProviderMemoryStore(h.sessions);
    const invalidation = (over: Record<string, unknown>) => provider.withSystem((unit) => unit.provider.insertCacheInvalidation!({ invalidation_id: newAiNativeId("pci"),
      workspace_id: WS, actor_user_id: USER.actorUserId, reason: "IDENTITY_CHANGED", session_id: parent.session_id, attempt_id: p.attempt, created_at_utc_ms: 5, ...over } as never));
    await expect(invalidation({ attempt_id: o.attempt })).rejects.toMatchObject({ code: "23514" });
    await expect(invalidation({ workspace_id: "ws_somewhere_else" })).rejects.toMatchObject({ code: "23514" });
    await invalidation({});
    expect(provider.state.invalidations).toHaveLength(1);
  });
});
