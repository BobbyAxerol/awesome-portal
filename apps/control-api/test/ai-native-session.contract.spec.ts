/**
 * ANX-01 P0 · AI Native session contract tests.
 *
 * Pure contract checks (no database): zod bounds, enums and strictness, the
 * operationId ↔ zod export rule, and agreement between the zod schemas and the
 * OpenAPI components (same keys, same required set, same enums, and the same
 * verdict on canonical valid / invalid samples).
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import * as contract from "../src/ai-native/session.contract";
// S4-B1: the drafts API zod lives in its own contract file (it imports session.contract, never the reverse).
import * as draftsContract from "../src/ai-native/drafts/drafts.contract";
import * as authoringContract from "../src/ai-native/authoring/authoring.contract";
// S5-B1: the experiments API zod (routes 1–9).
import * as experimentsContract from "../src/ai-native/experiments/experiments.contract";
// S7-B1: the memory, capsule and compaction operations' Request / Response schemas.
import * as capsulesContract from "../src/ai-native/capsules/capsules.contract";
import * as contextContract from "../src/ai-native/context/context.contract";
import * as memoryContract from "../src/ai-native/memory/memory.contract";
// S8-B1: the provider and usage v2 zod.
import * as providerContract from "../src/ai-native/provider/provider.contract";
import * as usageV2Contract from "../src/ai-native/usage/usage-v2.contract";
// S11-B4: the research branch and evaluation scope zod.
import * as branchesContract from "../src/ai-native/branches/branches.contract";
// S11-E1: the scope-only ops metrics read zod.
import * as opsMetricsContract from "../src/ai-native/metrics/ops-metrics.contract";
// S11-F1: the session brief and baseline comparability zod.
import * as briefsContract from "../src/ai-native/briefs/briefs.contract";
import * as baselineContract from "../src/ai-native/memory/baseline.contract";
// S12-P2B: user preferences.
import * as preferencesContract from "../src/ai-native/preferences/preferences.contract";
import {
  BRIDGE_EVENT_TYPES,
  BRIDGE_SCHEMA_VERSIONS,
  CONTEXT_BLOCK_ORDER,
} from "../src/ai-native/bridge/contract";
import { openApiValidator } from "./research-rf05-openapi";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const DOCUMENT = "ai-native-session.openapi.json";
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string; parameters?: { $ref: string }[] }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }>; parameters: Record<string, { name: string }> };
};

const id = (prefix: string, tail = "abcdefghijklmnopqrst") => `${prefix}_${tail}`;
const DIGEST = `sha256:${"a".repeat(64)}`;

type ComponentSample = { state: string; ref: string | null; digest: string | null; summary: string | null };
const unbound: ComponentSample = { state: "UNBOUND", ref: null, digest: null, summary: null };
const manifest: Record<string, ComponentSample> = Object.fromEntries(contract.AI_NATIVE_CONTEXT_COMPONENT_KEYS.map((key) => [key, unbound]));
manifest.actor = { state: "BOUND", ref: "actor_ctx_1", digest: DIGEST, summary: "workspace ws-main" };

const session = {
  session_id: id("ses"), workspace_id: "ws-main", title: null, mode: "ASK", status: "ACTIVE",
  context_revision: 1, snapshot_revision: 4, event_cursor: 0, task_state: null,
  counts: { turns: 0, tasks_active: 0, interactions_awaiting: 0 },
  created_at_utc_ms: 1_760_000_000_000, updated_at_utc_ms: 1_760_000_000_000, last_activity_at_utc_ms: 1_760_000_000_000,
};
const task = {
  task_id: id("tsk"), session_id: id("ses"), kind: "CHAT", state: "RUNNING", state_reason: null,
  binding: { context_revision: 1, context_manifest_id: id("ctx"), mode: "ASK", pinned_refs: [] },
  created_at_utc_ms: 1, updated_at_utc_ms: 2, stopped_at_utc_ms: null,
};
const turn = {
  turn_id: id("trn"), task_id: id("tsk"), session_id: id("ses"), role: "USER", client_message_id: "cmsg-0001",
  text: "Is the gate late or the entry?", context_manifest_id: id("ctx"), status: "PENDING",
  created_at_utc_ms: 1, completed_at_utc_ms: null,
};
const attempt = {
  attempt_id: id("att"), turn_id: id("trn"), ordinal: 1, bridge_version: "bridge_test_0.1.0", status: "PENDING",
  terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null,
};
const interaction = {
  schema_version: "ai_native.user_interaction.v1", interaction_id: id("int"), task_id: id("tsk"), turn_id: id("trn"),
  revision: 1, context_revision: 1, kind: "clarification", status: "AWAITING_USER", title: "Choose what to check first",
  questions: [{
    id: "research_focus", type: "single_choice", allow_free_text: true, required: false,
    options: [{ id: "gate_timing", label: "Gate timing" }, { id: "entry_timing", label: "Entry timing" }],
  }],
  effect: "CONTEXT_ONLY", answers: null, answered_at_utc_ms: null, created_at_utc_ms: 3,
};
const counters = { ordinary_input_tokens: 1250, cache_read_input_tokens: 0, cache_write_input_tokens: 0, input_total_tokens: 1250, output_tokens: 70 };
const nullCounters = { ordinary_input_tokens: null, cache_read_input_tokens: null, cache_write_input_tokens: null, input_total_tokens: null, output_tokens: null };
const envelope = (sequence: number, type: string, payload: unknown) => ({
  schema_version: "ai_native.event.v1", event_id: id("evt"), session_id: id("ses"), sequence,
  task_id: id("tsk"), turn_id: id("trn"), attempt_id: id("att"), type, created_at_utc_ms: 10 + sequence, payload,
});
const EVIDENCE_RUN = `rrun_0a05${"0".repeat(24)}beef`;
/** NA-05 evidence card: typed absence kept (no revision, no OOS count), claims not read. */
const evidenceCard = {
  kind: "EVIDENCE", source_kind: "FIXTURE", run_id: EVIDENCE_RUN, workspace_id: "ws-main",
  revision: null, etag: `W/"p13h1_${"c".repeat(64)}"`, readiness: "NOT_READY",
  availability: { state: "NOT_PUBLISHED", reason_code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" },
  as_of_utc_ms: 1_790_282_644_815, read_at_utc_ms: 1_790_282_700_000,
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", oos_observation_count: null },
  claims: "NOT_READ", open_path: `/research/quantbt/runs/${EVIDENCE_RUN}/evidence`,
};
/** S2 read receipt (DX-70): a second page of the Run Library, never complete while a continuation exists. */
const readReceipt = {
  kind: "READ_RECEIPT", operation_id: "researchRunLibraryListV1", group: "run_library_progress", source_kind: "REAL",
  ref: {}, read_at_utc_ms: 1_790_282_700_000, complete: false, continuation: "cur_page_2", truncated: false, row_count: 10,
};
/** S2 lane conflict carried as data: the current-source lane refused with its lane state. */
const laneReceipt = {
  kind: "READ_RECEIPT", operation_id: "researchCurrentSourceSplitGetV1", group: "split_folds", source_kind: "REAL",
  ref: { run_id: EVIDENCE_RUN, lane: "CURRENT_SOURCE" }, read_at_utc_ms: 1_790_282_700_000, complete: false, continuation: null, truncated: false,
  absence: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", detail: "current-source lane refused: lane_state PENDING_RETENTION", lane_state: "PENDING_RETENTION" },
};
const events = [
  envelope(1, "turn.started", { step_index: 0, model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0", continuation_of: "NONE" }),
  envelope(2, "text.delta", { step_index: 0, block_index: 0, text: "Reading the session context." }),
  envelope(3, "tool.call.requested", { tool_call_id: "call_1", name: "research.read_session_context", effect_class: "READ_AUTHORIZED", arguments_complete: true, checkpoint_id: id("chk"), summary: null }),
  envelope(4, "tool.call.completed", { tool_call_id: "call_1", name: "research.read_session_context", outcome: "SUCCEEDED", operation_receipt_ref: "rcpt_1", truncated: false, failure_code: null, summary: "3 refs" }),
  envelope(5, "interaction.requested", { interaction }),
  envelope(6, "interaction.answered", { interaction_id: id("int"), revision: 1, status: "SKIPPED", answered_at_utc_ms: 20 }),
  envelope(7, "usage.updated", { usage_id: id("usg"), usage_revision: 1, final: true, availability: "REPORTED", counters }),
  envelope(8, "turn.completed", { terminal_reason: "END_TURN", pending_interaction_id: null, notices: [] }),
  envelope(9, "turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "RETRY_SAME_ATTEMPT", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: "provider unavailable" }),
  envelope(10, "turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" }),
  envelope(11, "task.state_changed", { task_id: id("tsk"), from: "RUNNING", to: "STOPPED", reason_code: "STOPPED_BY_USER" }),
  envelope(12, "context.updated", { context_revision: 2, changed_components: ["data"] }),
  envelope(13, "snapshot.invalidated", { snapshot_revision: 9, reason_code: "CONTEXT_UPDATED", components: ["data"] }),
  { ...envelope(14, "turn.accepted", { turn_id: id("trn", "bbbbbbbbbbbbbbbbbbbb"), task_id: id("tsk"), client_message_id: "cmsg-0002", text: "And the exit?", mode: "ASK", created_at_utc_ms: 24 }), turn_id: id("trn", "bbbbbbbbbbbbbbbbbbbb"), attempt_id: null },
  envelope(15, "tool.call.completed", { tool_call_id: "call_2", name: "research.read_evidence", outcome: "SUCCEEDED", operation_receipt_ref: id("chk"), truncated: false, failure_code: null, summary: `Read FIXTURE evidence of ${EVIDENCE_RUN}`, card: evidenceCard }),
];
const snapshot = {
  schema_version: "ai_native.session_snapshot.v1", session_id: id("ses"), view_context_id: "tab-1", snapshot_revision: 4,
  event_cursor: 13, server_time_utc_ms: 100, observed_at_utc_ms: 99, workspace_id: "ws-main",
  context: { revision: 1, mode: "ASK", manifest, pinned_refs: [{ ref_kind: "DATASET", ref: "binance_um_btcusdt_1m" }] },
  selected: { task_id: id("tsk"), turn_id: null, run_ref: null, lane: null, revision: null },
  axes: { task: "IDLE", approval: "NONE", plan: null, node: null, run: null, evidence: "UNBOUND", review: "NOT_REQUESTED", proposal: null, draft_validation: "NOT_CHECKED" },
  counts: { turns: 2, tasks_active: 0, interactions_awaiting: 1 },
  available_actions: [
    { action_id: "conversation.send", target_ref: null, context_revision: 1, enabled: true, reason_code: "AI_NATIVE_REASON_NONE", required_inputs: ["text"], approval_requirement: "NONE", effect_class: "CHAT", cost_summary: null, navigation_target: null },
    { action_id: "tasks.control", target_ref: id("tsk"), context_revision: 1, enabled: false, reason_code: "AI_NATIVE_REASON_TASK_NOT_RUNNING", reason_detail: "task COMPLETED", required_inputs: [], approval_requirement: "NONE", effect_class: "TASK_CONTROL", cost_summary: null, navigation_target: null },
  ],
  pending_attention: [{ kind: "INTERACTION", ref: id("int") }],
  artifact_refs: [],
  usage_summary: { availability: "PARTIAL", input_total_tokens: null, output_tokens: 70 },
};

/** Canonical valid sample per OpenAPI component, paired with its zod schema. */
const SAMPLES: [component: string, schema: z.ZodTypeAny, sample: unknown][] = [
  ["Session", contract.AiNativeSessionSchema, session],
  ["SessionListPage", contract.AiNativeSessionListPageSchema, { schema_version: "ai_native.session_list.v1", workspace_id: "ws-main", items: [session], next_cursor: null, coverage: "COMPLETE", etag: "\"w1\"", as_of_utc_ms: 5 }],
  // A3 §9.3 (Resume summary): READ and NOT_READ parts on a list row.
  ["SessionListPage", contract.AiNativeSessionListPageSchema, { schema_version: "ai_native.session_list.v1", workspace_id: "ws-main", next_cursor: null, coverage: "COMPLETE", etag: "\"w2\"", as_of_utc_ms: 5,
    items: [{ ...session, summary: { schema_version: "ai_native.session_summary.v1", pins: { alpha: "a_x", run: null, dataset: null },
      draft: { state: "READ", draft: { draft_id: id("dft"), head_revision_id: `dr_${"a".repeat(20)}`, head_seq: 2, registration_state: "NOT_REGISTERED", validation: "STALE" } },
      plan: { state: "READ", plan: { experiment_id: id("xpt"), plan_revision_id: `pl_${"b".repeat(20)}`, seq: 1, compilation_status: "READY_TO_APPROVE", derived: null, approval: "VALID" } },
      analyses: { state: "NOT_READ", reason_code: "UNAVAILABLE" } } }] }],
  ["SessionSummary", contract.AiNativeSessionSummarySchema, { schema_version: "ai_native.session_summary.v1", pins: { alpha: null, run: null, dataset: null },
    draft: { state: "NOT_READ", reason_code: "NOT_ENABLED" }, plan: { state: "READ", plan: null }, analyses: { state: "READ", count: 0, newest_status: null } }],
  ["SessionCreateRequest", contract.AiNativeSessionCreateRequestSchema, { workspace_id: "ws-main", mode: "ASK", idempotency_key: "idem-0001", initial_context: { refs: [{ ref_kind: "RUN", ref: "run_p17_probe_7f2a" }] } }],
  ["SessionCreateResult", contract.AiNativeSessionCreateResultSchema, { schema_version: "ai_native.session_create.v1", session, replayed: false }],
  ["SessionSnapshot", contract.AiNativeSessionSnapshotSchema, snapshot],
  ["SessionSnapshot", contract.AiNativeSessionSnapshotSchema, { ...snapshot, evidence_source: "REAL" }],
  ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, evidenceCard],
  ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, source_kind: "REAL", revision: `p13r1_${"d".repeat(64)}`, etag: null, readiness: "COMPLETE", availability: { state: "AVAILABLE", reason_code: null }, data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: 2_000_000 } }],
  ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, readReceipt],
  ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, laneReceipt],
  ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...readReceipt, complete: true, continuation: null, ref: { run_id: EVIDENCE_RUN, lane: "HISTORICAL", revision: `p13r1_${"d".repeat(64)}`, etag: `W/"p13h1_${"c".repeat(64)}"` } }],
  ["ContextPatchRequest", contract.AiNativeContextPatchRequestSchema, { expected_revision: 1, pin: [{ ref_kind: "DATASET", ref: "ds_1" }] }],
  ["ContextPatchResult", contract.AiNativeContextPatchResultSchema, { schema_version: "ai_native.context_patch.v1", session_id: id("ses"), context_revision: 2, manifest, pinned_refs: [] }],
  ["MessageSendRequest", contract.AiNativeMessageSendRequestSchema, { client_message_id: "cmsg-0001", idempotency_key: "idem-0002", text: "hello", mode: "ASK", context_revision: 1 }],
  ["TurnReceipt", contract.AiNativeTurnReceiptSchema, { schema_version: "ai_native.turn_receipt.v1", turn, task, attempt, replayed: true }],
  ["TurnRetryRequest", contract.AiNativeTurnRetryRequestSchema, { idempotency_key: "idem-0005" }],
  ["TaskControlRequest", contract.AiNativeTaskControlRequestSchema, { control: "STOP", idempotency_key: "idem-0003" }],
  ["TaskControlResult", contract.AiNativeTaskControlResultSchema, { schema_version: "ai_native.task_control.v1", task: { ...task, state: "STOPPED", stopped_at_utc_ms: 9 }, applied: true, reason_code: null, replayed: false }],
  ["Interaction", contract.AiNativeInteractionSchema, interaction],
  ["InteractionReplyRequest", contract.AiNativeInteractionReplyRequestSchema, { revision: 1, answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }], idempotency_key: "idem-0004" }],
  ["InteractionReplyResult", contract.AiNativeInteractionReplyResultSchema, { schema_version: "ai_native.interaction_reply.v1", interaction: { ...interaction, status: "ANSWERED", answers: [{ question_id: "research_focus", option_ids: [], free_text: "w1 only" }], answered_at_utc_ms: 7 }, turn: null, replayed: false }],
  ["UsageSummary", contract.AiNativeUsageSummarySchema, { schema_version: "ai_native.usage_summary.v1", session_id: id("ses"), availability: "PARTIAL", counters: nullCounters, tasks: [{ task_id: id("tsk"), availability: "REPORTED", counters, attempts: [{ attempt_id: id("att"), turn_id: id("trn"), availability: "REPORTED", final: true, receipts: 2, counters }] }], as_of_utc_ms: 8 }],
  ["ActivityPage", contract.AiNativeActivityPageSchema, { schema_version: "ai_native.activity_page.v1", session_id: id("ses"), items: events, next_after_seq: null, has_more: false, event_cursor: 13, as_of_utc_ms: 9 }],
  ["StreamTerminalFrame", contract.AiNativeStreamTerminalFrameSchema, { schema_version: "ai_native.event_stream.v1", event_type: "ai_native.gap", terminal: true, reconnect_required: false, reason_code: "EVENT_RANGE_EXPIRED", last_sequence: 13 }],
  ["StreamHeartbeat", contract.AiNativeStreamHeartbeatSchema, { schema_version: "ai_native.event_stream.v1", event_type: "ai_native.heartbeat", terminal: false }],
  ["AiNativeError", contract.AiNativeErrorSchema, { error: { code: "AI_NATIVE_REVISION_CONFLICT", message: "Context changed; reload." }, request_id: "req-1" }],
  // S11-E1 (C3 leftover): the ops metrics read, admin (typed absence) and non-admin (no values).
  ["AiNativeOpsMetricsRead", opsMetricsContract.AiNativeOpsMetricsReadSchema, { schema_version: "ai_native.ops_metrics_read.v1", lane: "IN_PROCESS", scope: "PROCESS",
    access: { state: "PERMITTED", reason_code: null }, metrics: { observations: 1, dropped_series: 0,
      measures: [{ measure: "ttft_ms", unit: "ms", state: "NOT_OBSERVED", count: null, reason: null }, { measure: "tool_latency_ms", unit: "ms", state: "MEASURED", count: 1, reason: null }],
      series: [{ measure: "tool_latency_ms", unit: "ms", labels: { tool: "research.read_evidence", outcome: "SUCCEEDED" }, count: 1, sum: 12, min: 12, max: 12, p50: 12, p95: 12, retained: 1 }],
      counters: [{ measure: "db_write_rate", unit: "writes_per_s", labels: { store: "session" }, writes: 2, window_ms: 400, rate_milli_per_s: null, rate_state: "WINDOW_TOO_SHORT" }] } }],
  ["AiNativeOpsMetricsRead", opsMetricsContract.AiNativeOpsMetricsReadSchema, { schema_version: "ai_native.ops_metrics_read.v1", lane: "IN_PROCESS", scope: "PROCESS",
    access: { state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" }, metrics: null }],
  // S11-K2 (A: 5.5): an expired question card and its typed expiry.
  ["Interaction", contract.AiNativeInteractionSchema, { ...interaction, status: "EXPIRED", expiry: { reason_code: "INTERACTION_TTL_ELAPSED", expired_at_utc_ms: 9 } }],
  ["InteractionExpiry", contract.AiNativeInteractionExpirySchema, { reason_code: "INTERACTION_TTL_ELAPSED", expired_at_utc_ms: 9 }],
  ...events.map((event): [string, z.ZodTypeAny, unknown] => ["AiNativeEvent", contract.AiNativeEventSchema, event]),
];

/** Strict object components whose keys must match the zod shape one to one. */
const SHAPES: [component: string, schema: z.ZodTypeAny][] = [
  ["InteractionExpiry", contract.AiNativeInteractionExpirySchema], // S11-K2 (A: 5.5)
  ["ContextRef", contract.AiNativeContextRefSchema],
  ["ContextComponent", contract.AiNativeContextComponentSchema],
  ["ContextManifest", contract.AiNativeContextManifestSchema],
  ["SessionContext", contract.AiNativeSessionContextSchema],
  ["SessionCounts", contract.AiNativeSessionCountsSchema],
  ["NavigationTarget", contract.AiNativeNavigationTargetSchema],
  ["ActionAffordance", contract.AiNativeActionAffordanceSchema],
  ["Selected", contract.AiNativeSelectedSchema],
  ["SnapshotAxes", contract.AiNativeSnapshotAxesSchema],
  ["PendingAttention", contract.AiNativePendingAttentionSchema],
  ["UsageSummaryLine", contract.AiNativeUsageSummaryLineSchema],
  ["TaskBinding", contract.AiNativeTaskBindingSchema],
  ["Task", contract.AiNativeTaskSchema],
  ["Turn", contract.AiNativeTurnSchema],
  ["TurnAttempt", contract.AiNativeTurnAttemptSchema],
  ["InteractionOption", contract.AiNativeInteractionOptionSchema],
  ["InteractionQuestion", contract.AiNativeInteractionQuestionSchema],
  ["InteractionAnswer", contract.AiNativeInteractionAnswerSchema],
  ["UsageCounters", contract.AiNativeUsageCountersSchema],
  ["AttemptUsage", contract.AiNativeAttemptUsageSchema],
  ["TaskUsage", contract.AiNativeTaskUsageSchema],
  ["EvidenceAvailability", contract.AiNativeEvidenceAvailabilitySchema],
  ...Object.entries(contract.AI_NATIVE_EVENT_PAYLOAD_SCHEMAS).map(([type, schema]): [string, z.ZodTypeAny] => [
    `${type.split(/[._]/).map((part) => part[0].toUpperCase() + part.slice(1)).join("")}Payload`,
    schema,
  ]),
  ...SAMPLES.filter(([component]) => component !== "AiNativeEvent").map(([component, schema]): [string, z.ZodTypeAny] => [component, schema]),
];

const ENUMS: [component: string, schema: z.ZodEnum<[string, ...string[]]>][] = [
  ["SessionMode", contract.AiNativeSessionModeSchema],
  ["SessionStatus", contract.AiNativeSessionStatusSchema],
  ["TaskKind", contract.AiNativeTaskKindSchema],
  ["TaskState", contract.AiNativeTaskStateSchema],
  ["TurnRole", contract.AiNativeTurnRoleSchema],
  ["TurnStatus", contract.AiNativeTurnStatusSchema],
  ["AttemptStatus", contract.AiNativeAttemptStatusSchema],
  ["TaskControl", contract.AiNativeTaskControlSchema],
  ["EffectClass", contract.AiNativeEffectClassSchema],
  ["UsageAvailability", contract.AiNativeUsageAvailabilitySchema],
  ["RuntimeLabel", contract.AiNativeRuntimeLabelSchema],
  ["ContextComponentKey", contract.AiNativeContextComponentKeySchema],
  ["ContextComponentState", contract.AiNativeContextComponentStateSchema],
  ["ContextRefKind", contract.AiNativeContextRefKindSchema],
  ["ActionId", contract.AiNativeActionIdSchema],
  ["ActionReasonCode", contract.AiNativeActionReasonCodeSchema],
  ["InvalidationReason", contract.AiNativeInvalidationReasonSchema],
  ["EventType", contract.AiNativeEventTypeSchema],
  ["AiNativeErrorCode", contract.AiNativeErrorCodeSchema],
  ["EvidenceSourceKind", contract.AiNativeEvidenceSourceKindSchema],
  ["ReadGroup", contract.AiNativeReadGroupSchema],
  ["ReadLane", contract.AiNativeReadLaneSchema],
  ["ReadLaneState", contract.AiNativeReadLaneStateSchema],
];

function objectOf(schema: z.ZodTypeAny): z.AnyZodObject {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  if (!(current instanceof z.ZodObject)) throw new Error("not a zod object");
  return current;
}

describe("AI Native session contract · primitives", () => {
  it("accepts only server-shaped ids with the right prefix and base32 tail", () => {
    expect(contract.AiNativeSessionIdSchema.safeParse(id("ses")).success).toBe(true);
    expect(contract.AiNativeSessionIdSchema.safeParse(id("ses", "abcdefghij2345672345")).success).toBe(true);
    expect(contract.AiNativeSessionIdSchema.safeParse(id("tsk")).success).toBe(false);
    expect(contract.AiNativeSessionIdSchema.safeParse(id("ses", "ABCDEFGHIJKLMNOPQRST")).success).toBe(false);
    expect(contract.AiNativeSessionIdSchema.safeParse(id("ses", "abcdefghijklmnopqrs0")).success).toBe(false);
    expect(contract.AiNativeSessionIdSchema.safeParse(id("ses", "abcdefghijklmnopqrs")).success).toBe(false);
    expect(contract.AiNativeSessionIdSchema.safeParse("ses_abcdefghijklmnopqrst_x").success).toBe(false);
    for (const prefix of ["ses", "tsk", "trn", "att", "evt", "int", "ctx", "chk", "usg"]) {
      expect(id(prefix)).toMatch(contract.AiNativeIdPattern);
    }
  });

  it("keeps refs opaque: no URL, path or whitespace", () => {
    expect(contract.AiNativeRefSchema.safeParse("run_p17_probe_7f2a").success).toBe(true);
    expect(contract.AiNativeRefSchema.safeParse("https://example.com/x").success).toBe(false);
    expect(contract.AiNativeRefSchema.safeParse("../etc/passwd").success).toBe(false);
    expect(contract.AiNativeRefSchema.safeParse("a b").success).toBe(false);
    expect(contract.AiNativeRefSchema.safeParse("a".repeat(201)).success).toBe(false);
  });
});

describe("AI Native session contract · requests", () => {
  it("bounds and normalizes the list and activity queries", () => {
    expect(contract.AiNativeSessionListV1RequestSchema.parse({})).toEqual({ limit: 20 });
    expect(contract.AiNativeSessionListV1RequestSchema.parse({ limit: "50", cursor: "c1" })).toEqual({ limit: 50, cursor: "c1" });
    expect(contract.AiNativeSessionListV1RequestSchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(contract.AiNativeSessionListV1RequestSchema.safeParse({ owner_user_id: "u1" }).success).toBe(false);
    expect(contract.AiNativeActivityListV1RequestSchema.parse({})).toEqual({ after_seq: 0, limit: 100 });
    expect(contract.AiNativeActivityListV1RequestSchema.safeParse({ limit: "201" }).success).toBe(false);
    expect(contract.AiNativeActivityListV1RequestSchema.safeParse({ after_seq: "-1" }).success).toBe(false);
    expect(contract.AiNativeSessionEventsStreamV1RequestSchema.parse({ after_seq: "7" })).toEqual({ after_seq: 7 });
    expect(contract.AiNativeUsageGetV1RequestSchema.safeParse({ task_id: id("tsk") }).success).toBe(false);
    expect(contract.AiNativeLastEventIdSchema.safeParse("12").success).toBe(true);
    expect(contract.AiNativeLastEventIdSchema.safeParse("12a").success).toBe(false);
  });

  it("rejects unknown keys and out-of-range values on session create", () => {
    const base = { workspace_id: "ws-main", mode: "BUILD", idempotency_key: "idem-0001" };
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse(base).success).toBe(true);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ ...base, owner_user_id: "u1" }).success).toBe(false);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ ...base, session_id: id("ses") }).success).toBe(false);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ ...base, mode: "AUTO" }).success).toBe(false);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ ...base, idempotency_key: "short" }).success).toBe(false);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ ...base, title: "t".repeat(201) }).success).toBe(false);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ ...base, initial_context: { refs: Array(33).fill({ ref_kind: "RUN", ref: "r1" }) } }).success).toBe(false);
  });

  it("bounds a message and never accepts actor or provider fields from the browser", () => {
    const base = { client_message_id: "cmsg-0001", idempotency_key: "idem-0002", text: "hi", mode: "ASK", context_revision: 0 };
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse(base).success).toBe(true);
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse({ ...base, text: "" }).success).toBe(false);
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse({ ...base, text: "x".repeat(16_001) }).success).toBe(false);
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse({ ...base, attachments: Array(9).fill({ ref_kind: "RUN", ref: "r1" }) }).success).toBe(false);
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse({ ...base, actor_context_ref: "a" }).success).toBe(false);
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse({ ...base, model_profile_ref: "p" }).success).toBe(false);
    expect(contract.AiNativeMessageSendV1RequestSchema.safeParse({ ...base, context_revision: -1 }).success).toBe(false);
  });

  it("defaults the create workspace to the session (DX-28) and publishes it on the list page", () => {
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ mode: "ASK", idempotency_key: "idem-0001" }).success).toBe(true);
    expect(contract.AiNativeSessionCreateV1RequestSchema.safeParse({ workspace_id: "", mode: "ASK", idempotency_key: "idem-0001" }).success).toBe(false);
    const page = { schema_version: "ai_native.session_list.v1", workspace_id: "ws-main", items: [], next_cursor: null, coverage: "COMPLETE", etag: "\"w\"", as_of_utc_ms: 1 };
    expect(contract.AiNativeSessionListPageSchema.safeParse(page).success).toBe(true);
    const { workspace_id: _workspace, ...withoutWorkspace } = page;
    expect(contract.AiNativeSessionListPageSchema.safeParse(withoutWorkspace).success).toBe(false);
  });

  it("takes only an idempotency key on a turn retry (DX-30)", () => {
    expect(contract.AiNativeTurnRetryV1RequestSchema.safeParse({ idempotency_key: "idem-0005" }).success).toBe(true);
    expect(contract.AiNativeTurnRetryV1RequestSchema.safeParse({}).success).toBe(false);
    expect(contract.AiNativeTurnRetryV1RequestSchema.safeParse({ idempotency_key: "idem-0005", text: "again" }).success).toBe(false);
    expect(contract.AiNativeTurnRetryV1RequestSchema.safeParse({ idempotency_key: "idem-0005", attempt_id: id("att") }).success).toBe(false);
    expect(contract.AiNativeTurnRetryV1ResponseSchema).toBe(contract.AiNativeTurnReceiptSchema);
  });

  it("pins clock and range as context refs (DX-32)", () => {
    for (const ref_kind of ["CLOCK", "RANGE"]) {
      expect(contract.AiNativeSessionContextPatchV1RequestSchema.safeParse({ expected_revision: 1, pin: [{ ref_kind, ref: "1h" }] }).success).toBe(true);
    }
    expect(contract.AiNativeContextRefKindSchema.options.slice(-2)).toEqual(["CLOCK", "RANGE"]);
  });

  it("allows the five task controls only, and no run cancellation", () => {
    for (const control of ["STOP", "PAUSE", "RESUME", "BRANCH", "STEER"]) {
      expect(contract.AiNativeTaskControlV1RequestSchema.safeParse({ control, idempotency_key: "idem-0003" }).success).toBe(true);
    }
    expect(contract.AiNativeTaskControlV1RequestSchema.safeParse({ control: "CANCEL_RUN", idempotency_key: "idem-0003" }).success).toBe(false);
    expect(contract.AiNativeTaskControlV1RequestSchema.safeParse({ control: "STOP", idempotency_key: "idem-0003", run_id: "r1" }).success).toBe(false);
    expect(contract.AiNativeTaskControlV1RequestSchema.safeParse({ control: "STEER", idempotency_key: "idem-0003", note: "n".repeat(2_001) }).success).toBe(false);
  });

  it("requires a real context change and refuses contradictory pins", () => {
    expect(contract.AiNativeSessionContextPatchV1RequestSchema.safeParse({ expected_revision: 1 }).success).toBe(false);
    expect(contract.AiNativeSessionContextPatchV1RequestSchema.safeParse({ expected_revision: 1, mode: "BUILD" }).success).toBe(true);
    expect(contract.AiNativeSessionContextPatchV1RequestSchema.safeParse({ expected_revision: 1, pin: [] }).success).toBe(false);
    const ref = { ref_kind: "DATASET", ref: "ds_1" };
    expect(contract.AiNativeSessionContextPatchV1RequestSchema.safeParse({ expected_revision: 1, pin: [ref], unpin: [ref] }).success).toBe(false);
    expect(contract.AiNativeSessionContextPatchV1RequestSchema.safeParse({ expected_revision: 1, pin: [{ ...ref, ref_kind: "TABLE" }] }).success).toBe(false);
  });

  it("accepts option, free text or skip on a question reply, and nothing that looks like approval", () => {
    const key = { revision: 1, idempotency_key: "idem-0004" };
    const parse = (body: unknown) => contract.AiNativeInteractionReplyV1RequestSchema.safeParse(body);
    expect(parse({ ...key, answers: [{ question_id: "q1", option_ids: ["o1"], free_text: null }] }).success).toBe(true);
    expect(parse({ ...key, answers: [{ question_id: "q1", option_ids: [], free_text: "w1 only" }] }).success).toBe(true);
    expect(parse({ ...key, skipped: true })).toMatchObject({ success: true, data: { skipped: true } });
    expect(parse({ ...key })).toMatchObject({ success: false });
    expect(parse({ ...key, skipped: true, answers: [{ question_id: "q1", option_ids: ["o1"], free_text: null }] }).success).toBe(false);
    expect(parse({ ...key, answers: [{ question_id: "q1", option_ids: [], free_text: null }] }).success).toBe(false);
    expect(parse({ ...key, answers: [{ question_id: "q1", option_ids: ["o1", "o1"], free_text: null }] }).success).toBe(false);
    expect(parse({ ...key, answers: [{ question_id: "q1", option_ids: ["o1"], free_text: null }, { question_id: "q1", option_ids: ["o2"], free_text: null }] }).success).toBe(false);
    expect(parse({ ...key, skipped: true, approve: true }).success).toBe(false);
    expect(parse({ revision: 0, idempotency_key: "idem-0004", skipped: true }).success).toBe(false);
  });
});

describe("AI Native session contract · responses and events", () => {
  it("pins every ANX-01 snapshot axis except task", () => {
    const parse = (axes: object) => contract.AiNativeSessionSnapshotSchema.safeParse({ ...snapshot, axes: { ...snapshot.axes, ...axes } }).success;
    expect(parse({})).toBe(true);
    expect(parse({ task: "WAITING_INPUT" })).toBe(true);
    // S5-B1 (DX-154): approval is the computed effective state now; a value outside it is still refused.
    expect(parse({ approval: "VALID" })).toBe(true);
    expect(parse({ approval: "APPROVED" })).toBe(false);
    // S11-C4 (BR-34, F5-30): the evidence axis widened additively (AVAILABLE is a derived readout value now); a value outside it is still refused.
    expect(parse({ evidence: "AVAILABLE" })).toBe(true);
    expect(parse({ evidence: "COMPLETE" })).toBe(false);
    expect(parse({ run: "COMPLETED" })).toBe(false);
    // S4-B1 (DX-124): draft_validation is the derived enum now; a value outside it is still refused.
    expect(parse({ draft_validation: "PASS" })).toBe(true);
    expect(parse({ draft_validation: "MAYBE" })).toBe(false);
  });

  it("carries the persisted Ask / Build mode in the snapshot context (F2-05) and typed invalidation components (F2-04)", () => {
    const { mode: _mode, ...noMode } = snapshot.context;
    expect(contract.AiNativeSessionSnapshotSchema.safeParse({ ...snapshot, context: noMode }).success).toBe(false);
    expect(contract.AiNativeSessionSnapshotSchema.safeParse({ ...snapshot, context: { ...snapshot.context, mode: "BUILD" } }).success).toBe(true);
    const invalidated = (payload: object) => contract.AiNativeEventSchema.safeParse(envelope(1, "snapshot.invalidated", payload)).success;
    expect(invalidated({ snapshot_revision: 3, reason_code: "TASK_STATE_CHANGED" })).toBe(true);
    expect(invalidated({ snapshot_revision: 3, reason_code: "CONTEXT_UPDATED", components: ["data", "source"] })).toBe(true);
    expect(invalidated({ snapshot_revision: 3, reason_code: "CONTEXT_UPDATED", components: ["data", "data"] })).toBe(false);
    expect(invalidated({ snapshot_revision: 3, reason_code: "CONTEXT_UPDATED", components: [] })).toBe(false);
    expect(invalidated({ snapshot_revision: 3, reason_code: "CONTEXT_UPDATED", components: ["chart"] })).toBe(false);
    // F3 N3: the reason is closed and names interaction changes.
    expect(invalidated({ snapshot_revision: 3, reason_code: "INTERACTION_CHANGED" })).toBe(true);
    expect(invalidated({ snapshot_revision: 3, reason_code: "ATTEMPT_ENDED" })).toBe(true);
    expect(invalidated({ snapshot_revision: 3, reason_code: "SOMETHING_ELSE" })).toBe(false);
    // S4-B1 (DX-127) appends AUTHORING_CHANGED; no new event type.
    // S5-B1 (DX-154) appends EXPERIMENT_CHANGED; S7-B1 (DX-221) appends REVIEW_CHANGED.
    expect(contract.AI_NATIVE_INVALIDATION_REASONS).toEqual(["CONTEXT_UPDATED", "INTERACTION_CHANGED", "TASK_STATE_CHANGED", "ATTEMPT_ENDED", "AUTHORING_CHANGED",
      "EXPERIMENT_CHANGED", "REVIEW_CHANGED", /* S8-B1 */ "PROVIDER_CHANGED", "CONSENT_CHANGED", /* S10-B1 */ "ANALYSIS_CHANGED", "SELECTION_CHANGED",
      /* S11-C2 */ "BRANCH_CHANGED"]);
  });

  it("names the retry action turns.retry with effect CHAT, apart from conversation.send (DX-52)", () => {
    expect(contract.AiNativeActionIdSchema.options).toEqual([
      "conversation.send", "context.update", "tasks.control", "interactions.reply", "navigation.resolve", "turns.retry",
      // S4-B1 (DX-127): the authoring Portal actions.
      "drafts.create", "drafts.save_revision", "proposal.apply", "proposal.reject", "draft.restore", "preview.request", "authoring.validate", "alpha.register_draft",
      // S7-B1 (DX-221): the memory actions, after alpha.register_draft and before the S6 block.
      "reviews.request", "observations.create", "decisions.create", "decisions.accept", "decisions.reject", "records.retract", "capsules.prepare_export",
      // S8-B1 (DX-S8-B1-1): the provider actions, after capsules.prepare_export.
      "provider.select", "provider.consent", "provider.consent_revoke",
      // S10-B2 (DX-295): accept an agent proposal, approve the core idea / invariants, after the provider actions.
      "records.accept", "profile_core.approve",
      // S11-B2 (BR-114): the non-CHAT send actions as affordances, after the S10-B2 actions.
      "analysis.request", "authoring.request", "experiment.request",
      // S11-B4 (BR-85, BR-112, BR-83): branch, retrospective switch, capsule import, after the S10-B2 actions.
      "branches.create", "evaluation_scope.switch_retrospective", "capsules.import",
      // S6-B1 (DX-186): the batch actions, placed before the S5 block (DX-S6-B1-2).
      "experiments.steer", "experiments.review_remaining", "experiments.dispatch_remaining", "experiments.pause_dispatch", "experiments.resume_dispatch",
      "approvals.revoke", "research.cancel_run",
      // S11-B5 (BR-76): start / stop the consented continuation, after the batch actions.
      "experiments.start_continuation", "experiments.stop_continuation",
      // S11-F1 (01 Edit brief): save a brief revision, after the continuation actions and before the S5 block.
      "brief.save",
      // S11-F2 (A 3.4): Find counterexamples, after brief.save and before the S5 block.
      "analysis.find_counterexamples",
      // S12-P10 (A2 §9.8): the person's assessment on 05, after the S11-F2 action and before the S5 block.
      "assessments.create",
      // S5-B1 (DX-154): the experiment actions.
      "experiments.prepare", "experiments.approve", "commands.reconcile", "commands.retry_dispatch",
    ]);
    const retry = {
      action_id: "turns.retry", target_ref: "trn_aaaaaaaaaaaaaaaaaaaa", context_revision: 1, enabled: true, reason_code: "AI_NATIVE_REASON_NONE",
      required_inputs: ["idempotency_key"], approval_requirement: "NONE", effect_class: "CHAT", cost_summary: null, navigation_target: null,
    };
    expect(contract.AiNativeActionAffordanceSchema.safeParse(retry).success).toBe(true);
    expect(contract.AiNativeActionAffordanceSchema.safeParse({ ...retry, action_id: "turns.resend" }).success).toBe(false);
  });

  it("always carries the ten typed context components", () => {
    const { actor: _actor, ...nine } = manifest;
    expect(contract.AiNativeContextManifestSchema.safeParse(nine).success).toBe(false);
    expect(contract.AiNativeContextManifestSchema.safeParse({ ...manifest, extra: unbound }).success).toBe(false);
    expect(contract.AiNativeContextComponentSchema.safeParse({ state: "UNBOUND" }).success).toBe(false);
    expect(contract.AiNativeContextComponentSchema.safeParse({ ...unbound, digest: "a".repeat(64) }).success).toBe(false);
  });

  it("keeps missing usage as null, never coerced, and token counts as integers", () => {
    expect(contract.AiNativeUsageCountersSchema.safeParse(nullCounters).success).toBe(true);
    expect(contract.AiNativeUsageCountersSchema.safeParse({ ...counters, output_tokens: -1 }).success).toBe(false);
    expect(contract.AiNativeUsageCountersSchema.safeParse({ ...counters, output_tokens: 1.5 }).success).toBe(false);
    expect(contract.AiNativeUsageCountersSchema.safeParse({ ...counters, output_tokens: "70" }).success).toBe(false);
    const { output_tokens: _omit, ...missing } = counters;
    expect(contract.AiNativeUsageCountersSchema.safeParse(missing).success).toBe(false);
  });

  it("narrows events by type and refuses partial tool arguments, run effects and unknown types", () => {
    for (const event of events) expect(contract.AiNativeEventSchema.safeParse(event).success).toBe(true);
    const bad = (type: string, payload: object) => contract.AiNativeEventSchema.safeParse(envelope(1, type, payload)).success;
    const requested = events[2].payload as object;
    expect(bad("tool.call.requested", { ...requested, arguments_complete: false })).toBe(false);
    expect(bad("tool.call.requested", { ...requested, arguments: { partial: true } })).toBe(false);
    expect(bad("turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "RUN_CANCELLED" })).toBe(false);
    expect(bad("turn.failed", { ...(events[8].payload as object), auto_fallback: true })).toBe(false);
    expect(bad("approval.granted", {})).toBe(false);
    expect(bad("text.delta", { step_index: 0, block_index: 0, text: "" })).toBe(false);
    expect(contract.AiNativeEventSchema.safeParse({ ...events[1], sequence: 0 }).success).toBe(false);
    expect(contract.AiNativeEventSchema.safeParse({ ...events[1], provider_continuation: "x" }).success).toBe(false);
    expect(contract.AI_NATIVE_EVENT_TYPES).toEqual(contract.AiNativeEventTypeSchema.options);
  });

  it("closes the affordance reason enum: NONE exactly when enabled, detail optional and bounded (DX-31)", () => {
    const base = snapshot.available_actions[1];
    const parse = (patch: object) => contract.AiNativeActionAffordanceSchema.safeParse({ ...base, ...patch }).success;
    expect(parse({})).toBe(true);
    expect(parse({ reason_detail: undefined })).toBe(true);
    expect(parse({ reason_code: "NO_RUNNING_TASK" })).toBe(false);
    expect(parse({ reason_code: null })).toBe(false);
    expect(parse({ reason_code: "AI_NATIVE_REASON_NONE" })).toBe(false);
    expect(parse({ enabled: true })).toBe(false);
    expect(parse({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" })).toBe(true);
    expect(parse({ reason_detail: "" })).toBe(false);
    expect(parse({ reason_detail: "d".repeat(241) })).toBe(false);
    expect(contract.AI_NATIVE_ACTION_REASON_CODES).toContain("AI_NATIVE_REASON_TASK_BUSY");
  });

  it("carries the user turn text in turn.accepted, bounded like a message (DX-29)", () => {
    const accepted = events[13];
    expect(contract.AiNativeEventSchema.safeParse(accepted).success).toBe(true);
    const payload = accepted.payload as Record<string, unknown>;
    const parse = (patch: object) => contract.AiNativeEventSchema.safeParse({ ...accepted, payload: { ...payload, ...patch } }).success;
    expect(parse({ text: "" })).toBe(false);
    expect(parse({ text: "x".repeat(16_001) })).toBe(false);
    expect(parse({ client_message_id: null })).toBe(false);
    expect(parse({ attempt_id: id("att") })).toBe(false);
    expect(contract.AI_NATIVE_EVENT_TYPES[0]).toBe("turn.accepted");
  });

  it("names the busy and retry refusals (DX-37, DX-30)", () => {
    for (const code of ["AI_NATIVE_TASK_BUSY", "AI_NATIVE_TURN_INVALID", "AI_NATIVE_TURN_NOT_FOUND", "AI_NATIVE_TURN_NOT_RETRYABLE"]) {
      expect(contract.AI_NATIVE_ERROR_CODES).toContain(code);
    }
  });

  it("keeps the interaction effect CONTEXT_ONLY and the card bounded", () => {
    const parse = (patch: object) => contract.AiNativeInteractionSchema.safeParse({ ...interaction, ...patch }).success;
    expect(parse({ effect: "APPROVAL" })).toBe(false);
    expect(parse({ kind: "approval" })).toBe(false);
    expect(parse({ questions: [] })).toBe(false);
    expect(parse({ questions: Array(6).fill(interaction.questions[0]) })).toBe(false);
    expect(parse({ status: "ANSWERED", answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }] })).toBe(true);
  });
});

describe("AI Native session contract · OpenAPI agreement", () => {
  const operations = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));

  it("publishes the eleven operationIds of API_AND_TOOL §3", () => {
    expect(operations.sort()).toEqual([
      "aiNativeActivityListV1",
      // S2-B3 (S2_W2_COMMON): profile records, decisions and the exposure ledger add six operations.
      "aiNativeAssessmentCreateV1",
      "aiNativeDecisionAcceptV1",
      "aiNativeDecisionCreateV1",
      "aiNativeExposureListV1",
      "aiNativeInteractionReplyV1",
      "aiNativeMessageSendV1",
      "aiNativeObservationCreateV1",
      "aiNativeProfileGetV1",
      "aiNativeSessionContextPatchV1",
      "aiNativeSessionCreateV1",
      "aiNativeSessionEventsStreamV1",
      "aiNativeSessionListV1",
      "aiNativeSessionSnapshotGetV1",
      "aiNativeTaskControlV1",
      "aiNativeTurnRetryV1",
      "aiNativeUsageGetV1",
      // S3-B1 (S3_COMMON): market context and analysis jobs add nine operations.
      "aiNativeAnalysisCreateV1",
      "aiNativeAnalysisGetV1",
      "aiNativeAnalysisListV1",
      "aiNativeAnalysisRerunV1",
      "aiNativeAnalysisRowsV1",
      "aiNativeMarketContextBarsV1",
      "aiNativeMarketContextEpisodesV1",
      "aiNativeMarketContextGetV1",
      "aiNativeMarketContextResolveV1",
      // S4-B1 (S4_COMMON routes 1-11): drafts, revisions, restore, proposals.
      "aiNativeDraftCreateV1",
      "aiNativeDraftGetV1",
      "aiNativeDraftListV1",
      "aiNativeDraftRestoreV1",
      "aiNativeDraftRevisionCreateV1",
      "aiNativeDraftRevisionGetV1",
      "aiNativeDraftRevisionListV1",
      "aiNativeProposalApplyV1",
      "aiNativeProposalGetV1",
      "aiNativeProposalListV1",
      "aiNativeProposalRejectV1",
      // S4-B2 (S4_COMMON routes 12-19): previews, Check candidate, Register as draft, sources.
      "aiNativeAuthoringRegistrationCreateV1",
      "aiNativeAuthoringRegistrationGetV1",
      "aiNativeAuthoringSourcesListV1",
      "aiNativeAuthoringValidationCreateV1",
      "aiNativeAuthoringValidationGetV1",
      "aiNativePreviewCreateV1",
      "aiNativePreviewGetV1",
      "aiNativePreviewListV1",
      // S5-B1 (S5_COMMON routes 1-9): experiments, plan revisions, approval, commands.
      "aiNativeCommandGetV1",
      "aiNativeCommandReconcileV1",
      "aiNativeCommandRetryDispatchV1",
      "aiNativeExperimentApproveV1",
      "aiNativeExperimentCreateV1",
      "aiNativeExperimentGetV1",
      "aiNativeExperimentListV1",
      "aiNativePlanCompileV1",
      "aiNativePlanGetV1",
      // S6-B1 (S6_COMMON routes 10-15): remaining plan, steer, dispatch remaining, control, revoke, cancel run.
      "aiNativeApprovalRevokeV1",
      "aiNativeCommandRunCancelV1",
      "aiNativeExperimentControlV1",
      "aiNativeExperimentDispatchRemainingV1",
      "aiNativePlanSteerV1",
      "aiNativeRemainingPlanV1",
      // S7-B1 (S7_COMMON routes S7-1…S7-9): reviews, readout, reject, retract, lineage, capsules, compactions.
      "aiNativeCapsuleExportCreateV1",
      "aiNativeCapsuleExportGetV1",
      "aiNativeCompactionListV1",
      "aiNativeDecisionRejectV1",
      "aiNativeProfileRecordRetractV1",
      "aiNativeReadoutGetV1",
      "aiNativeResearchLineageGetV1",
      "aiNativeReviewGetV1",
      "aiNativeReviewRequestV1",
      // S8-B1 (S8_COMMON routes S8-1…S8-6): capabilities, preference, consents, actor usage.
      "aiNativeActorUsageGetV1",
      "aiNativeEgressConsentCreateV1",
      "aiNativeEgressConsentListV1",
      "aiNativeEgressConsentRevokeV1",
      "aiNativeProviderCapabilitiesGetV1",
      "aiNativeSessionProviderSetV1",
      // S10-B1 (BR-43, BR-78): analysis attempt cancel and the persisted view-context selection.
      "aiNativeAnalysisCancelV1",
      "aiNativeViewSelectionSetV1",
      // S10-B2 (DX-295, BR-33, BR-84): record acceptance, core entries, core approval.
      "aiNativeProfileCoreApproveV1",
      "aiNativeProfileCoreEntryCreateV1",
      "aiNativeProfileRecordAcceptV1",
      // S11-B5 (BR-76): the consented continuation of a finite approved batch.
      "aiNativeExperimentContinuationV1",
      // A3 W2D (A3 §7.1, §7.6): the full verification an experiment records for its probe run.
      "aiNativeExperimentFullVerificationRecordV1",
      // S11-B1 (BR-49, BR-60, BR-61): cold-entry affordances, revision contract, latest validation of a revision.
      "aiNativeDraftColdEntryGetV1",
      "aiNativeDraftRevisionContractGetV1",
      "aiNativeAuthoringValidationLatestGetV1",
      // S11-B4 (BR-85, BR-112, BR-116, BR-83, BR-101): branches, evaluation scope, capsule list / selection / import, usage totals.
      "aiNativeCapsuleExportListV1",
      "aiNativeCapsuleImportCreateV1",
      "aiNativeCapsuleImportGetV1",
      "aiNativeCapsuleSelectionGetV1",
      "aiNativeEvaluationScopeGetV1",
      "aiNativeEvaluationScopeSwitchV1",
      "aiNativeSessionBranchCreateV1",
      "aiNativeSessionBranchListV1",
      "aiNativeUsageTotalsGetV1",
      // S11-E1 (C3 leftover): the scope-only ops metrics read.
      "aiNativeOpsMetricsGetV1",
      // A4-D (QA-07, QE-J10): the ADMIN read of the worker instances and the claim fence ledger.
      "aiNativeOpsWorkersGetV1",
      // S11-F1: the session brief read / save and the baseline comparability read.
      "aiNativeSessionBriefGetV1",
      "aiNativeSessionBriefSaveV1",
      "aiNativeBaselineComparabilityGetV1",
      // S12-P2A: the batch continuation runner status, the Loop Map summary, the interaction cancel.
      "aiNativeExperimentContinuationRunnerGetV1",
      "aiNativeLoopSummaryGetV1",
      "aiNativeInteractionCancelV1",
      // S12-P2B (A2 §13.7): the actor's own preferences read / keyed save.
      "aiNativeUserPreferencesGetV1",
      "aiNativeUserPreferencesSaveV1",
      // A3-G (B4, B1): the shell's availability read and the Run Library's run origins.
      "aiNativeAvailabilityGetV1",
      "aiNativeRunOriginsGetV1",
      // A3 U-R3 (BR-11): the registered source of a version for the read-only editor.
      "aiNativeRegisteredSourceGetV1",
    ].sort());
  });

  it("has a zod <OperationId>RequestSchema and ResponseSchema export for every operation", () => {
    const exports = { ...contract, ...draftsContract, ...authoringContract, ...experimentsContract,
      /* S7-B1 */ ...memoryContract, ...capsulesContract, ...contextContract,
      /* S8-B1 */ ...providerContract, ...usageV2Contract, /* S11-B4 */ ...branchesContract, /* S11-E1 */ ...opsMetricsContract,
      /* S11-F1 */ ...briefsContract, ...baselineContract, /* S12-P2B */ ...preferencesContract } as unknown as Record<string, unknown>;
    for (const operationId of operations) {
      const name = operationId[0].toUpperCase() + operationId.slice(1);
      expect(exports[`${name}RequestSchema`], `${name}RequestSchema`).toBeInstanceOf(z.ZodType);
      expect(exports[`${name}ResponseSchema`], `${name}ResponseSchema`).toBeInstanceOf(z.ZodType);
    }
  });

  it("requires the x-portal-csrf header on every write and nowhere else", () => {
    for (const methods of Object.values(openapi.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        const refs = (operation.parameters ?? []).map((parameter) => parameter.$ref);
        expect(refs.includes("#/components/parameters/PortalCsrf"), operation.operationId).toBe(method !== "get");
      }
    }
    expect(openapi.components.parameters.PortalCsrf.name).toBe("x-portal-csrf");
  });

  it("matches the zod shapes key for key and required for required", () => {
    for (const [component, schema] of SHAPES) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      const required = Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([key]) => key).sort();
      expect([...(document.required ?? [])].sort(), component).toEqual(required);
    }
  });

  it("matches every enum value for value", () => {
    for (const [component, schema] of ENUMS) {
      expect(openapi.components.schemas[component].enum, component).toEqual(schema.options);
    }
  });

  it("gives the same verdict as the OpenAPI document on canonical samples", () => {
    for (const [component, schema, sample] of SAMPLES) {
      openApiValidator(DOCUMENT, component).assert(sample);
      const parsed = schema.safeParse(sample);
      expect(parsed.success, `${component}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
    }
    const rejected: [string, z.ZodTypeAny, unknown][] = [
      ["Session", contract.AiNativeSessionSchema, { ...session, session_id: "ses_1" }],
      ["Session", contract.AiNativeSessionSchema, { ...session, owner_user_id: "u1" }],
      ["SessionSummary", contract.AiNativeSessionSummarySchema, { schema_version: "ai_native.session_summary.v1", pins: { alpha: null, run: null, dataset: null }, // A3 §9.3: a count is never null
        draft: { state: "READ", draft: null }, plan: { state: "READ", plan: null }, analyses: { state: "READ", count: null, newest_status: null } }],
      ["SessionSnapshot", contract.AiNativeSessionSnapshotSchema, { ...snapshot, axes: { ...snapshot.axes, approval: "APPROVED" } }],
      ["UsageCounters", contract.AiNativeUsageCountersSchema, { ...counters, input_total_tokens: "1250" }],
      ["AiNativeEvent", contract.AiNativeEventSchema, envelope(1, "turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "RUN_CANCELLED" })],
      ["AiNativeEvent", contract.AiNativeEventSchema, envelope(1, "approval.granted", {})],
      ["Interaction", contract.AiNativeInteractionSchema, { ...interaction, effect: "APPROVAL" }],
      ["AiNativeError", contract.AiNativeErrorSchema, { error: { code: "X", message: "m" } }],
      ["SessionSnapshot", contract.AiNativeSessionSnapshotSchema, { ...snapshot, evidence_source: "MIXED" }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, claims: "READ" }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, run_id: "run_p17_probe_7f2a" }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, data: { ...evidenceCard.data, oos_observation_count: 0 } }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, data: { ...evidenceCard.data, oos_observation_count: "12" } }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, metrics: [] }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, open_path: "https://example.com/research" }],
      ["AiNativeEvidenceCard", contract.AiNativeEvidenceCardSchema, { ...evidenceCard, read_at_utc_ms: "2026-10-22T00:00:00Z" }],
      ["AiNativeEvent", contract.AiNativeEventSchema, envelope(16, "tool.call.completed", { ...(events[14].payload as object), card: { ...evidenceCard, source_kind: "MIXED" } })],
      ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...readReceipt, complete: true }],
      ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...readReceipt, continuation: null, complete: true, truncated: true }],
      ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...readReceipt, operation_id: "GET /api/v1/research/runs" }],
      ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...readReceipt, group: "anything" }],
      ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...laneReceipt, absence: { ...laneReceipt.absence, lane_state: "MAYBE" } }],
      ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema, { ...readReceipt, workspace_id: "ws-main" }],
      ["AiNativeEvent", contract.AiNativeEventSchema, envelope(16, "tool.call.completed", { ...(events[14].payload as object), card: { ...readReceipt, complete: true } })],
    ];
    for (const [component, schema, sample] of rejected) {
      expect(openApiValidator(DOCUMENT, component).check(sample), component).toBe(false);
      expect(schema.safeParse(sample).success, component).toBe(false);
    }
  });

  it("types every timestamp as *_utc_ms integer and keeps no float field", () => {
    const text = JSON.stringify(openapi.components.schemas);
    expect(text).not.toMatch(/"type":\s*"number"/);
    expect(text).not.toMatch(/"format":\s*"date-time"/);
    for (const schema of Object.values(openapi.components.schemas)) {
      for (const key of Object.keys(schema.properties ?? {})) {
        if (/_at$|_time$|^as_of$/.test(key)) throw new Error(`timestamp ${key} must be *_utc_ms`);
      }
    }
  });
});

describe("AI Native session contract · NA-05 evidence card", () => {
  it("keeps the card data object key for key with the OpenAPI document and both additions optional", () => {
    const card = openapi.components.schemas.AiNativeEvidenceCard as { properties: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
    const data = objectOf(contract.AiNativeEvidenceCardSchema).shape.data as z.AnyZodObject;
    expect(Object.keys(card.properties.data.properties ?? {}).sort()).toEqual(Object.keys(data.shape).sort());
    expect([...(card.properties.data.required ?? [])].sort()).toEqual(Object.keys(data.shape).sort());
    expect(openapi.components.schemas.SessionSnapshot.required).not.toContain("evidence_source");
    expect(openapi.components.schemas.ToolCallCompletedPayload.required).not.toContain("card");
    const { card: _card, ...withoutCard } = events[14].payload as Record<string, unknown>;
    expect(contract.AiNativeEventSchema.safeParse({ ...events[14], payload: withoutCard }).success).toBe(true);
  });
});

describe("AI Native bridge contract mirror", () => {
  const bridgeDir = resolve(contractsRoot, "ai-native/bridge");
  const files = readdirSync(bridgeDir).filter((file) => file.endsWith(".v1.json")).sort();

  it("ships the eight bridge schemas and names them as the TypeScript mirror does", () => {
    expect(files).toEqual([
      "capabilities.v1.json",
      "context_delivery_plan.v1.json",
      "error.v1.json",
      "event.v1.json",
      "interaction_result.v1.json",
      "request.v1.json",
      "tool_result.v1.json",
      "usage_receipt.v1.json",
    ]);
    const titles = files.map((file) => JSON.parse(readFileSync(resolve(bridgeDir, file), "utf8")).title as string);
    const mirrored = new Set<string>(Object.values(BRIDGE_SCHEMA_VERSIONS));
    for (const title of titles) expect(mirrored.has(title), title).toBe(true);
  });

  it("mirrors the bridge event tags and the stable-first block order", () => {
    const event = JSON.parse(readFileSync(resolve(bridgeDir, "event.v1.json"), "utf8"));
    expect(event.properties.type.enum).toEqual(BRIDGE_EVENT_TYPES);
    const plan = JSON.parse(readFileSync(resolve(bridgeDir, "context_delivery_plan.v1.json"), "utf8"));
    expect(plan.properties.blocks.items.properties.kind.enum).toEqual(CONTEXT_BLOCK_ORDER);
  });
});
