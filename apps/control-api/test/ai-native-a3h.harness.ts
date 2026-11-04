/**
 * A3-H · the shared memory harness of the A3-H specs (no database, no provider): a profile store, the real profile service behind
 * an access port the test can turn, the real readout / proposals services and the real tool executor (`profiles.read`,
 * `research.diagnose`), plus fixture rows shaped like the stored profile records.
 */

import { AiNativeClock } from "../src/ai-native/clock";
import { refKey } from "../src/ai-native/context/manifest";
import type { AiNativeRefAccess } from "../src/ai-native/context/ref-access";
import { AI_NATIVE_READ_VIEWS_GATE, readViewsGateFor } from "../src/ai-native/gateway/read-gate";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import { AI_NATIVE_MEMORY_TOOL_SERVICES } from "../src/ai-native/memory/memory.tools";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import type { ProfileRecordRow } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";

export const WS = "ws_a3h_c1";
export const USER = { actorUserId: "usr_a3h_c1_a" };
export const ALPHA = "alpha-a3h-c1";
export const RUN_A = `rrun_${"a1".repeat(16)}`;
export const SCOPE = { lane: "HISTORICAL" as const, window: "w1", fold: null };
export const FLAGS = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true" };

class StepClock extends AiNativeClock {
  t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

/** An access port the test turns: an alpha listed in `denied` is not readable for anyone (the reader's current access). */
class SwitchableAccess implements AiNativeRefAccess {
  readonly denied = new Set<string>();
  async deniedRefs(input: { refs: readonly AiNativeContextRef[] }): Promise<ReadonlySet<string>> {
    return new Set(input.refs.filter((ref) => this.denied.has(ref.ref)).map(refKey));
  }
}

export function harness() {
  const store = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const member of [store, profiles, experiments]) member.addMember(WS, USER.actorUserId);
  const clock = new StepClock();
  const access = new SwitchableAccess();
  const profileService = new AiNativeProfileService(profiles, clock, access, FLAGS as never);
  const tables = new AiNativeMemoryTablesMemoryStore(store, profiles, experiments);
  const services = {
    proposals: new AiNativeMemoryProposalsService(tables, clock, null, FLAGS as never),
    readouts: new AiNativeReadoutService(tables, clock, FLAGS as never),
    profiles: profileService,
  };
  const readers = { get: <T>(token: symbol): T | null => (token === AI_NATIVE_MEMORY_TOOL_SERVICES ? services as T
    : token === AI_NATIVE_READ_VIEWS_GATE ? readViewsGateFor(FLAGS as never) as T : null) };
  const tools = new AiNativeToolExecutor(null, readers);
  let n = 0;
  const record = async (row: Omit<ProfileRecordRow, "workspace_id" | "author_user_id" | "author_source" | "created_at_utc_ms"> & Partial<Pick<ProfileRecordRow, "author_source">>) =>
    profiles.withActor({ actorUserId: USER.actorUserId, workspaceId: WS }, "write", (tx) =>
      tx.insertRecord({ workspace_id: WS, author_user_id: USER.actorUserId, author_source: "USER", created_at_utc_ms: clock.now(), ...row }));
  const retract = async (recordId: string) => profiles.withActor({ actorUserId: USER.actorUserId, workspaceId: WS }, "write", (tx) =>
    tx.insertRetraction({ retraction_id: newAiNativeId("rtr"), workspace_id: WS, record_id: recordId, actor_user_id: USER.actorUserId, reason: "wrong window", at_utc_ms: clock.now() }));
  const context = (taskKind: ToolExecutionContext["taskKind"] = "ANALYSIS"): ToolExecutionContext => ({
    contextRevision: 1, manifest: {} as never, pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_A }],
    actorUserId: USER.actorUserId, workspaceId: WS, nowUtcMs: 1_790_000_100_000, sessionId: `ses_${"a".repeat(20)}`, taskId: `tsk_${"a".repeat(20)}`,
    turnId: `trn_${"a".repeat(20)}`, attemptId: `att_${"a".repeat(20)}`, toolCallId: `tc_a3h_${++n}`, taskKind, evaluationScope: null });
  return { store, profiles, clock, access, profileService, services, tools, record, retract, context };
}
export type Harness = ReturnType<typeof harness>;

export const observation = (recordId: string, assertion = `observed on ${RUN_A}`) => ({
  kind: "OBSERVATION", record_id: recordId, workspace_id: WS, alpha_id: ALPHA, run_id: RUN_A, session_id: null, assertion, value: null, method: null, scope: SCOPE,
  refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN_A }, receipt_read_at_utc_ms: 1_790_000_000_000 }],
  author: { actor_user_id: USER.actorUserId, source: "USER" }, review_status: "RECORDED", created_at_utc_ms: 1, check: null,
});
export const assessment = (recordId: string, hypothesis: string, status: string, observationIds: string[]) => ({
  kind: "ASSESSMENT", record_id: recordId, workspace_id: WS, alpha_id: ALPHA, hypothesis, rivals: ["the cost model explains it"], observation_ids: observationIds,
  evidence_status: status, review_status: "RECORDED", reasoning_summary: "stored for the test", scope: SCOPE, refs: [],
  author: { actor_user_id: USER.actorUserId, source: "USER" }, created_at_utc_ms: 1,
});

/** Two observations (one retracted), one pending assessment citing both. */
export async function seedSmall(h: Harness) {
  const ids = { o1: newAiNativeId("obs"), o2: newAiNativeId("obs"), a1: newAiNativeId("asm") };
  for (const id of [ids.o1, ids.o2]) await h.record({ record_id: id, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_A, session_id: null, body: observation(id) });
  await h.record({ record_id: ids.a1, alpha_id: ALPHA, kind: "ASSESSMENT", run_id: null, session_id: null,
    body: assessment(ids.a1, "the gate timing is the edge", "PENDING", [ids.o1, ids.o2]) });
  await h.retract(ids.o2);
  return ids;
}
