/**
 * Test-only payloads shaped by the generated contract types. Never imported by
 * product code (the boundary test checks that).
 */
import { createHash } from "node:crypto";
import { vi } from "vitest";

import type {
  ActionAffordance,
  AiNativeAnalysis,
  AiNativeAnalysisAttempt,
  AiNativeAnalysisListPage,
  AiNativeAnalysisReceipt,
  AiNativeArtifactManifest,
  AiNativeBar,
  AiNativeBarsPage,
  AiNativeMarketBinding,
  Interaction,
  AiNativeAlphaProfile,
  AiNativeAssessment,
  AiNativeDecision,
  AiNativeEvent,
  AiNativeEvidenceCard,
  AiNativeExposure,
  AiNativeExposurePage,
  AiNativeObservation,
  AiNativeReadReceipt,
  ContextRef,
  EvidenceSourceKind,
  Session,
  SessionListPage,
  SessionSnapshot,
} from "../api/types";

export const SID = "ses_aaaaaaaaaaaaaaaaaaaa";
export const TID = "tsk_aaaaaaaaaaaaaaaaaaaa";
export const TRN = "trn_aaaaaaaaaaaaaaaaaaaa";
export const ATT = "att_aaaaaaaaaaaaaaaaaaaa";
/** The AGENT turn of the same message (DX-35): never the user turn id. */
export const AGENT_TRN = "trn_bbbbbbbbbbbbbbbbbbbb";

const unbound = { state: "UNBOUND" as const, ref: null, digest: null, summary: null };

export function affordance(patch: Partial<ActionAffordance> = {}): ActionAffordance {
  return {
    action_id: "conversation.send",
    target_ref: null,
    context_revision: 1,
    enabled: true,
    reason_code: "AI_NATIVE_REASON_NONE",
    required_inputs: [],
    approval_requirement: "NONE",
    effect_class: "CHAT",
    cost_summary: null,
    navigation_target: null,
    ...patch,
  };
}

export function snapshot(patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    schema_version: "ai_native.session_snapshot.v1",
    session_id: SID,
    view_context_id: "view-1",
    snapshot_revision: 4,
    event_cursor: 0,
    server_time_utc_ms: 1760000000000,
    observed_at_utc_ms: 1760000000000,
    workspace_id: "ws1",
    context: {
      revision: 1,
      mode: "ASK",
      manifest: {
        actor: { state: "BOUND", ref: "actor-1", digest: null, summary: "signed-in actor" },
        intent: unbound,
        source: unbound,
        data: unbound,
        runtime: unbound,
        parameter: unbound,
        evaluation: unbound,
        evidence: unbound,
        ui: unbound,
        instruction: unbound,
      },
      pinned_refs: [],
    },
    selected: { task_id: null, turn_id: null, run_ref: null, lane: null, revision: null },
    axes: {
      task: "WAITING_INPUT",
      approval: "NONE",
      plan: null,
      node: null,
      run: null,
      evidence: "UNBOUND",
      review: "NOT_REQUESTED",
      proposal: null,
      draft_validation: "NOT_CHECKED",
    },
    counts: { turns: 0, tasks_active: 0, interactions_awaiting: 0 },
    available_actions: [affordance()],
    pending_attention: [],
    artifact_refs: [],
    usage_summary: { availability: "UNKNOWN", input_total_tokens: null, output_tokens: null },
    ...patch,
  };
}

export function session(patch: Partial<Session> = {}): Session {
  return {
    session_id: SID,
    workspace_id: "ws1",
    title: "Gate timing question",
    mode: "ASK",
    status: "ACTIVE",
    context_revision: 1,
    snapshot_revision: 4,
    event_cursor: 7,
    task_state: "WAITING_INPUT",
    counts: { turns: 3, tasks_active: 1, interactions_awaiting: 0 },
    created_at_utc_ms: 1760000000000,
    updated_at_utc_ms: 1760000000000,
    last_activity_at_utc_ms: 1760000900000,
    ...patch,
  };
}

export function listPage(items: Session[], patch: Partial<SessionListPage> = {}): SessionListPage {
  return {
    schema_version: "ai_native.session_list.v1",
    workspace_id: "ws1",
    items,
    next_cursor: null,
    coverage: "COMPLETE",
    etag: "\"list-1\"",
    as_of_utc_ms: 1760000900000,
    ...patch,
  };
}

/** The id alphabet of `ids.ts` `newAiNativeId` (base32, lowercase, digits 2-7). */
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A deterministic, contract-valid 20-character id body for a small number (`a…a` + base32 digits). */
export function idBody(n: number): string {
  let digits = "";
  let rest = Math.max(0, Math.floor(n));
  do {
    digits = BASE32[rest % 32] + digits;
    rest = Math.floor(rest / 32);
  } while (rest > 0);
  return digits.padStart(20, "a");
}

let seq = 0;
export function resetSeq(): void {
  seq = 0;
}

function envelope(sequence: number) {
  return {
    schema_version: "ai_native.event.v1" as const,
    event_id: `evt_${idBody(sequence)}`,
    session_id: SID,
    sequence,
    task_id: TID,
    turn_id: TRN,
    attempt_id: ATT,
    created_at_utc_ms: 1760000000000 + sequence * 1000,
  };
}

export function ev(type: AiNativeEvent["type"], payload: Record<string, unknown>, sequence?: number): AiNativeEvent {
  const s = sequence ?? (seq += 1);
  return { ...envelope(s), type, payload } as unknown as AiNativeEvent;
}

/** The receipt of an accepted send (S12-P29). */
export function turnReceipt() {
  return {
    schema_version: "ai_native.turn_receipt.v1",
    replayed: false,
    turn: { turn_id: "trn_cccccccccccccccccccc", task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-p29-00001", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
    task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
    attempt: { attempt_id: "att_cccccccccccccccccccc", turn_id: TRN, ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
  };
}

/** Holds every snapshot read of the stubbed fetch until the returned function releases them (S12-P29: the window after a receipt). */
export function holdSnapshotReads(): () => void {
  const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
  const waiting: (() => void)[] = [];
  let holding = true;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (holding && url.includes("/snapshot")) await new Promise<void>((resolve) => waiting.push(resolve));
    return stubbed(url, init);
  });
  return () => {
    holding = false;
    waiting.splice(0).forEach((release) => release());
  };
}

/** A Response for fetch mocks. */
export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(status === 304 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/* ------------------------------------------------------------ NA-05 slice */

export const RUN_A = "rrun_0123456789abcdef0123456789abcdef";
export const RUN_B = "rrun_fedcba9876543210fedcba9876543210";

/** S10-A1 (F5-35): the card's revision and etag as the contract writes them (`p13r1_<64 hex>`, `W/"p13h1_<64 hex>"`). */
export const CARD_REVISION = `p13r1_${"0123456789abcdef".repeat(4)}`;
export const CARD_ETAG = `W/"p13h1_${"fedcba9876543210".repeat(4)}"`;

/**
 * An evidence card as the gateway persists it on `tool.call.completed` (S1B_COMMON DX-64).
 * S10-A1 (F5-35): `revision` and `etag` now match the contract regexes (were readable placeholders below them).
 */
export function evidenceCard(patch: Partial<AiNativeEvidenceCard> = {}): AiNativeEvidenceCard {
  return {
    kind: "EVIDENCE",
    source_kind: "REAL",
    run_id: RUN_A,
    workspace_id: "ws1",
    revision: CARD_REVISION,
    etag: CARD_ETAG,
    readiness: "COMPLETE",
    availability: { state: "AVAILABLE", reason_code: null },
    as_of_utc_ms: 1760000000000,
    read_at_utc_ms: 1760000001000,
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", oos_observation_count: 0 },
    claims: "NOT_READ",
    open_path: `/research/quantbt/runs/${RUN_A}/evidence`,
    ...patch,
  };
}

/** One `tool.call.completed` of `research.read_evidence` carrying a card, on the AGENT turn. */
export function toolCompletedWithCard(sequence: number, card: AiNativeEvidenceCard = evidenceCard()): AiNativeEvent {
  return {
    ...ev(
      "tool.call.completed",
      {
        tool_call_id: "tc_read_evidence_1",
        name: "research.read_evidence",
        outcome: "SUCCEEDED",
        operation_receipt_ref: null,
        truncated: false,
        failure_code: null,
        summary: `evidence of ${card.run_id} read`,
        card,
      },
      sequence,
    ),
    turn_id: AGENT_TRN,
  } as AiNativeEvent;
}

/** A snapshot that says where the session's evidence comes from. */
export function snapshotWithEvidence(source: EvidenceSourceKind, patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return snapshot({ evidence_source: source, ...patch });
}

/* ------------------------------------------- S2-A1 · screen 05 fixture sets */

export const ALPHA = "av_sma_regime_example_1_1_0";
export const REVISION = "p13h1_0001";
export const HUB_OP = "researchEvidenceHubGetV1";
export const CURRENT_OP = "researchCurrentSourceEvidenceGetV1";

/** A read receipt as the gateway persists it on `tool.call.completed` (S2 DX-70). */
export function readReceipt(patch: Partial<AiNativeReadReceipt> = {}): AiNativeReadReceipt {
  return {
    kind: "READ_RECEIPT",
    operation_id: HUB_OP,
    group: "evidence_claims",
    source_kind: "REAL",
    ref: { run_id: RUN_A, revision: REVISION, etag: "\"ev-1\"" },
    read_at_utc_ms: 1760000002000,
    complete: true,
    continuation: null,
    truncated: false,
    ...patch,
  };
}

/** One `tool.call.completed` carrying a read receipt, on the AGENT turn. */
export function toolCompletedWithReceipt(
  sequence: number,
  receipt: AiNativeReadReceipt,
  options: { toolCallId?: string; name?: string; outcome?: "SUCCEEDED" | "FAILED" } = {},
): AiNativeEvent {
  return {
    ...ev(
      "tool.call.completed",
      {
        tool_call_id: options.toolCallId ?? `tc_receipt_${sequence}`,
        name: options.name ?? "research.read_evidence",
        outcome: options.outcome ?? "SUCCEEDED",
        operation_receipt_ref: null,
        truncated: receipt.truncated,
        failure_code: options.outcome === "FAILED" ? "READ_LANE_CONFLICT" : null,
        summary: `${receipt.operation_id} read`,
        card: receipt,
      },
      sequence,
    ),
    turn_id: AGENT_TRN,
  } as AiNativeEvent;
}

const author = { actor_user_id: "usr_1", source: "USER" as const };

/* Profile record ids in the `aiNativeId` grammar (prefix + 20 base32, session.contract.ts `aiNativeId`). */
export const OBS_ID = "obs_aaaaaaaaaaaaaaaaaab3";
export const OBS_SAVED_ID = "obs_aaaaaaaaaaaaaaaaaac2";
export const ASM_ID = "asm_aaaaaaaaaaaaaaaaaab2";
export const DCN_ID = "dcn_aaaaaaaaaaaaaaaaaab2";
export const EXP_ID = "exp_aaaaaaaaaaaaaaaaaab2";
export const EXP_CURRENT_ID = "exp_aaaaaaaaaaaaaaaaaab3";

export function observation(patch: Partial<AiNativeObservation> = {}): AiNativeObservation {
  return {
    kind: "OBSERVATION",
    record_id: OBS_ID,
    workspace_id: "ws1",
    alpha_id: ALPHA,
    run_id: RUN_A,
    session_id: SID,
    assertion: "the vol_len 24 gate opened a position regime on the probe window",
    value: null,
    method: null,
    scope: { lane: "HISTORICAL", window: null, fold: null },
    refs: [{ operation_id: HUB_OP, ref: { run_id: RUN_A, revision: REVISION }, receipt_read_at_utc_ms: 1760000002000 }],
    author,
    review_status: "RECORDED",
    created_at_utc_ms: 1760000003000,
    ...patch,
  };
}

export function assessment(patch: Partial<AiNativeAssessment> = {}): AiNativeAssessment {
  return {
    kind: "ASSESSMENT",
    record_id: ASM_ID,
    workspace_id: "ws1",
    alpha_id: ALPHA,
    hypothesis: "the gate changes entry timing",
    rivals: ["rival 1 · entry filter not varied"],
    observation_ids: [OBS_ID],
    evidence_status: "INCONCLUSIVE",
    review_status: "PROPOSED",
    reasoning_summary: "one window, no rival separated",
    scope: { lane: "HISTORICAL", window: null, fold: null },
    refs: [{ operation_id: HUB_OP, ref: { run_id: RUN_A, revision: REVISION }, receipt_read_at_utc_ms: 1760000002000 }],
    author: { actor_user_id: "usr_1", source: "AGENT" },
    created_at_utc_ms: 1760000004000,
    ...patch,
  };
}

export function decision(patch: Partial<AiNativeDecision> = {}): AiNativeDecision {
  return {
    kind: "DECISION",
    record_id: DCN_ID,
    workspace_id: "ws1",
    alpha_id: ALPHA,
    decision: "REVISE",
    rationale: "vary the entry filter on two fixed windows",
    refs: [],
    assessment_ids: [ASM_ID],
    state: "PROPOSED",
    proposed_by: { actor_user_id: "usr_1", source: "AGENT" },
    accepted_by: null,
    accepted_at_utc_ms: null,
    profile_revision: null,
    created_at_utc_ms: 1760000005000,
    ...patch,
  };
}

export function profilePage(patch: Partial<AiNativeAlphaProfile> = {}): AiNativeAlphaProfile {
  return {
    schema_version: "ai_native.alpha_profile.v1",
    workspace_id: "ws1",
    alpha_id: ALPHA,
    profile_revision: null,
    observations: [],
    assessments: [],
    decisions: [],
    exposures: [],
    as_of_utc_ms: 1760000006000,
    complete: true,
    continuation: null,
    etag: "\"prof-1\"",
    ...patch,
  };
}

export function exposure(patch: Partial<AiNativeExposure> = {}): AiNativeExposure {
  return {
    exposure_id: EXP_ID,
    workspace_id: "ws1",
    session_id: SID,
    task_id: TID,
    turn_id: AGENT_TRN,
    tool_call_id: "tc_receipt_3",
    channel: "TOOL",
    operation_id: HUB_OP,
    group: "evidence_claims",
    source_kind: "REAL",
    ref: { run_id: RUN_A, revision: REVISION },
    complete: true,
    truncated: false,
    lane_state: null,
    delivered_at_utc_ms: 1760000002500,
    policy: "EXPOSED",
    ...patch,
  };
}

export function exposurePage(items: AiNativeExposure[], patch: Partial<AiNativeExposurePage> = {}): AiNativeExposurePage {
  return {
    schema_version: "ai_native.exposure_page.v1",
    session_id: SID,
    items,
    as_of_utc_ms: 1760000006000,
    complete: true,
    continuation: null,
    etag: "\"exp-1\"",
    ...patch,
  };
}

export type ReadView = "historical" | "available" | "current-source" | "agent" | "recover";

export interface ReadFixture {
  snapshot: SessionSnapshot;
  activity: AiNativeEvent[];
  profile: AiNativeAlphaProfile;
  exposures: AiNativeExposurePage;
  /** The browser's own Research reads (F-01): Evidence Hub, current-source evidence, requested spec. */
  hub: { status: number; body: unknown };
  currentSource: { status: number; body: unknown };
  requestedSpec: { status: number; body: unknown };
}

/* --------------------------------------------- research reads (F-01 mocks) */

type Avail = { state: string; reason_code: string | null };
const AVAILABLE_STATE: Avail = { state: "AVAILABLE", reason_code: null };
const PENDING_STATE: Avail = { state: "NOT_PUBLISHED", reason_code: "PENDING_RUN_EVIDENCE" };
export const FIXED_WINDOWS = "P11_FIXED_WINDOWS_NO_FOLDS";
const FIXED_STATE: Avail = { state: "NOT_APPLICABLE", reason_code: FIXED_WINDOWS };

function metric(key: string, unit: string, value: string | null, availability: Avail) {
  return { key, label: key, unit, scope: "OOS", frequency: "RUN_FINAL", origin: value === null ? "NOT_PUBLISHED" : "ENGINE_DIRECT", definition_id: key, value, availability };
}

/**
 * An Evidence Hub read (`research.evidence-hub.v1`), trimmed to the fields
 * screen 05 reads. `values` null = every cell pending.
 */
export function evidenceHub(options: { values: { sharpe: string; mdd: string; trades: string } | null; fixedWindows?: boolean; revision?: string }) {
  const v = options.values;
  const cell = (value: string | undefined) => (value !== undefined ? AVAILABLE_STATE : PENDING_STATE);
  const decay = options.fixedWindows ? metric("OOS_SHARPE_DECAY", "RATIO", null, FIXED_STATE) : metric("OOS_SHARPE_DECAY", "RATIO", null, v ? { state: "NOT_PUBLISHED", reason_code: null } : PENDING_STATE);
  return {
    schema_version: "research.evidence-hub.v1",
    read_authority: "PORTAL_PERSISTED_RESEARCH",
    run_id: RUN_A,
    revision: options.revision ?? REVISION,
    etag: "\"hub-1\"",
    availability: v ? AVAILABLE_STATE : PENDING_STATE,
    readiness: v ? "COMPLETE" : "NOT_READY",
    as_of_utc_ms: 1760000000000,
    metric_registry_version: "research.metric-registry.v2",
    metrics: [
      { ...metric("MAX_DRAWDOWN_FRACTION", "FRACTION", v?.mdd ?? null, cell(v?.mdd)), scope: "IS_PLUS_OOS" },
      { ...metric("TRADE_COUNT", "COUNT", v?.trades ?? null, cell(v?.trades)), scope: "IS_PLUS_OOS", count_semantics: "POSITION_REGIMES_INCLUDING_INITIAL_STATE_NOT_EXECUTIONS" },
    ],
    oos_performance: {
      registry_version: "research.metric-registry.v3",
      availability: v ? AVAILABLE_STATE : PENDING_STATE,
      scope_locator: null,
      report_locator: null,
      return_sample: null,
      metrics: [metric("OOS_SHARPE", "RATIO", v?.sharpe ?? null, cell(v?.sharpe)), decay],
    },
    lifecycle: { vocabulary: "research.run-status-vocabulary.v1", durable_status: "READY", display_status: "COMPLETED", phase: "TERMINAL", terminal_outcome: "COMPLETED", availability: AVAILABLE_STATE },
    claim: {
      state: v ? "NOT_ISSUED" : "NOT_PUBLISHED",
      text: null,
      cursor: null,
      methodology_certificate: { state: "NOT_ISSUED", grade: null, issued_at_utc_ms: null, reason_code: "P13_CERTIFICATE_NOT_ISSUED" },
      availability: v ? AVAILABLE_STATE : PENDING_STATE,
    },
    stages: [],
    series: [{ kind: "EQUITY_OOS", availability: options.fixedWindows ? FIXED_STATE : v ? AVAILABLE_STATE : PENDING_STATE, href: null }],
    warnings: [],
    source_absences: {},
    core: { data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", oos_observation_count: null } },
  };
}

export const HUB_VALUES = { sharpe: "1.23", mdd: "0.081", trades: "7" };

/** The current-source 409 of RF-05 CG-P13-09: the lane state rides in `details`. */
export const CURRENT_SOURCE_CONFLICT = {
  status: 409,
  body: {
    error: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", message: "current-source lane is pending retention" },
    request_id: "req-cs-1",
    details: { lane_state: "PENDING_RETENTION" },
  },
};

/** The admitted requested spec (`research.run-requested-spec.v1`), read field by field by `walkForwardOf`. */
export function requestedSpec() {
  return {
    schema_version: "research.run-requested-spec.v1",
    run_id: RUN_A,
    requested_spec: {
      schema_version: "research.requested-spec.v1",
      protocol: "fixed_windows",
      walk_forward: { frequency: "1h", window_mode: "fixed", start: "2024-02-01T00:00:00Z", end_exclusive: "2024-04-01T00:00:00Z" },
    },
    requested_spec_digest: "sha256:spec",
    alpha_id: ALPHA,
    alpha_version_id: ALPHA,
    execution_profile_id: "p17",
    created_at_utc_ms: 1760000000000,
    clone: { intent_kind: "NEW", requires_fresh_preflight: true },
  };
}

const READS_PRESENT = {
  hub: { status: 200, body: evidenceHub({ values: HUB_VALUES }) },
  currentSource: { status: 404, body: { error: { code: "NOT_ASKED", message: "not asked" } } },
  requestedSpec: { status: 200, body: requestedSpec() },
};

const RUN_PINS: ContextRef[] = [
  { ref_kind: "RUN", ref: RUN_A },
  { ref_kind: "ALPHA", ref: ALPHA },
];

function pinned(pins: ContextRef[], patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  const base = snapshot();
  return snapshot({
    context: { ...base.context, pinned_refs: pins },
    available_actions: [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })],
    ...patch,
  });
}

function userAsk(text: string): AiNativeEvent {
  return {
    ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: `cm-read-${String(text.length).padStart(4, "0")}`, text, mode: "ASK", created_at_utc_ms: 1760000001000 }, 1),
    turn_id: TRN,
    attempt_id: null,
  } as AiNativeEvent;
}

const PENDING_RECEIPT = readReceipt({ absence: { code: "PENDING_RUN_EVIDENCE", detail: "terminal run · evidence not published yet" } });
/* S2-B3: the server accepts refs without a lane; this one names it so a lesson cites the lane it read. */
const AVAILABLE_RECEIPT = readReceipt({ ref: { run_id: RUN_A, lane: "HISTORICAL", revision: REVISION, etag: "\"ev-1\"" } });

/**
 * The five fixture views of spec 05 §8.3 (DX-84) as server payloads: each is
 * a snapshot, the Activity a reload reads, the alpha profile and the session's
 * exposure ledger. Test data only — product code has no switcher.
 */
export function readFixture(view: ReadView): ReadFixture {
  switch (view) {
    case "historical":
      return {
        snapshot: pinned(RUN_PINS, { event_cursor: 2 }),
        activity: [userAsk("Check replay first: did a position regime occur?"), toolCompletedWithReceipt(2, PENDING_RECEIPT)],
        profile: profilePage(),
        exposures: exposurePage([exposure({ policy: "EXPOSURE_REQUIRES_REVIEW" })]),
        ...READS_PRESENT,
        hub: { status: 200, body: evidenceHub({ values: null }) },
      };
    case "available":
      return {
        snapshot: pinned(RUN_PINS, { event_cursor: 2 }),
        activity: [userAsk("What does the published evidence say?"), toolCompletedWithReceipt(2, AVAILABLE_RECEIPT)],
        profile: profilePage({
          observations: [
            observation({
              value: { state: "PRESENT", metric_id: "TRADE_COUNT", value_decimal: "7", unit: "regimes", evidence_ref: `${RUN_A}@${REVISION}#HISTORICAL/metrics/TRADE_COUNT` },
            }),
          ],
          assessments: [assessment()],
        }),
        exposures: exposurePage([exposure()]),
        ...READS_PRESENT,
      };
    case "current-source":
      return {
        snapshot: pinned([...RUN_PINS, { ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }], { event_cursor: 3 }),
        activity: [
          userAsk("Read the current-source lane"),
          toolCompletedWithReceipt(2, AVAILABLE_RECEIPT),
          toolCompletedWithReceipt(
            3,
            readReceipt({
              operation_id: CURRENT_OP,
              ref: { run_id: RUN_A, lane: "CURRENT_SOURCE" },
              complete: false,
              absence: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", detail: "current-source lane refused", lane_state: "PENDING_RETENTION" },
            }),
            { outcome: "FAILED" },
          ),
        ],
        profile: profilePage(),
        exposures: exposurePage([
          exposure(),
          exposure({ exposure_id: EXP_CURRENT_ID, operation_id: CURRENT_OP, ref: { run_id: RUN_A, lane: "CURRENT_SOURCE" }, complete: false, lane_state: "PENDING_RETENTION", policy: "EXPOSURE_REQUIRES_REVIEW" }),
        ]),
        ...READS_PRESENT,
        currentSource: CURRENT_SOURCE_CONFLICT,
      };
    case "agent":
      return {
        snapshot: pinned(RUN_PINS, {
          event_cursor: 2,
          axes: { ...snapshot().axes, task: "RUNNING" },
          selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
          available_actions: [
            affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" }),
            affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" }),
            affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "TASK_CONTROL" }),
          ],
        }),
        activity: [userAsk("What did the batch tell us?"), toolCompletedWithReceipt(2, PENDING_RECEIPT)],
        profile: profilePage({ observations: [observation({ review_status: "PROPOSED", author: { actor_user_id: "usr_1", source: "AGENT" } })] }),
        exposures: exposurePage([exposure({ policy: "EXPOSURE_REQUIRES_REVIEW" })], { complete: false, continuation: "exp_cursor_1" }),
        /* D2 (spec 05 §8.3): the agent view reads evidence PENDING, so the reader's Hub read is pending too. */
        ...READS_PRESENT,
        hub: { status: 200, body: evidenceHub({ values: null }) },
      };
    case "recover":
      return {
        snapshot: pinned(RUN_PINS, {
          event_cursor: 3,
          axes: { ...snapshot().axes, task: "FAILED" },
          pending_attention: [{ kind: "PROVIDER_FAILED", ref: AGENT_TRN }],
        }),
        activity: [
          userAsk("The batch finished. What holds up?"),
          /* The upgrade path: the agent's receipt still says pending, the reader's own Hub read publishes the values. */
          toolCompletedWithReceipt(2, PENDING_RECEIPT),
          {
            ...ev("turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT", side_effect_state: "TOOL_RESULTS_COMMITTED", retry_after_seconds: null, message_safe: "The provider did not answer the review turn." }, 3),
            turn_id: AGENT_TRN,
          } as AiNativeEvent,
        ],
        profile: profilePage({ observations: [observation()], assessments: [assessment()], decisions: [decision()] }),
        exposures: exposurePage([exposure()]),
        ...READS_PRESENT,
        hub: { status: 200, body: evidenceHub({ values: HUB_VALUES, fixedWindows: true }) },
      };
  }
}

/* ------------------------------------------- S3-A1 · screen 02 fixture sets */

/** Contract-grammar ids (`<prefix>_` + 20 base32, S3_COMMON frozen contract). */
export const MKT = `mkt_${idBody(1)}`;
export const AN_STUDY = `an_${idBody(6)}`;
export const AN_AGENT = `an_${idBody(7)}`;
export const AN_RESCOPED = `an_${idBody(8)}`;
export const AN_TIMEOUT = `an_${idBody(9)}`;
export const ANA = (n: number) => `ana_${idBody(n)}`;
export const ART = (n: number) => `art_${idBody(n)}`;
export const RSV_1 = `rsv_${idBody(1)}`;
export const INT_APPROVAL = `int_${idBody(1)}`;
export const DIGEST = `sha256:${"3e9a".repeat(16)}`;
export const FIXTURE_SNAPSHOT = "fixture-600 · seed 20261008";
export const ANCHOR = 1706745600000;
export const HOUR = 3600000;
/** The test page: 24 hourly slots from the anchor, slots 10–12 missing (a known gap, like the server fixture). */
export const SLOTS = 24;
export const MISSING = [10, 11, 12];

function price(base: number): string {
  return `${Math.floor(base / 100)}.${String(base % 100).padStart(2, "0")}`;
}

export function fixtureBarsList(): AiNativeBar[] {
  const bars: AiNativeBar[] = [];
  for (let slot = 0; slot < SLOTS; slot += 1) {
    if (MISSING.includes(slot)) continue;
    const open = 4200000 + slot * 1700 - (slot % 3) * 2500;
    const close = open + (slot % 2 === 0 ? 1900 : -2300);
    bars.push({
      t_open_utc_ms: ANCHOR + slot * HOUR,
      open: price(open),
      high: price(Math.max(open, close) + 900),
      low: price(Math.min(open, close) - 1100),
      close: price(close),
      volume: `${100 + slot}.250`,
      source_kind: "FIXTURE",
    });
  }
  return bars;
}

export function marketBinding(patch: Partial<AiNativeMarketBinding> = {}): AiNativeMarketBinding {
  return {
    schema_version: "ai_native.market_binding.v1",
    binding_ref: MKT,
    workspace_id: "ws1",
    source_kind: "FIXTURE",
    venue: null,
    dataset_id: null,
    symbol: "BTCUSDT",
    timeframe: "1h",
    interval_ms: HOUR,
    range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + SLOTS * HOUR },
    clock: "UTC",
    cutoff_utc_ms: null,
    selection_label: null,
    snapshot: { ref: FIXTURE_SNAPSHOT, digest: DIGEST },
    availability: {
      state: "PARTIAL",
      first_available_utc_ms: ANCHOR,
      last_available_utc_ms: ANCHOR + (SLOTS - 1) * HOUR,
      expected_bars: SLOTS,
      gaps_known: true,
      gaps: [{ start_inclusive_utc_ms: ANCHOR + 10 * HOUR, end_exclusive_utc_ms: ANCHOR + 13 * HOUR, missing_bars: 3 }],
      reason_code: null,
    },
    resolver: { operation_ids: ["aiNativeMarketContextResolveV1"] },
    acl: { workspace_id: "ws1", actor_user_id: "usr_1" },
    resolved_at_utc_ms: 1760000000000,
    ...patch,
  };
}

export function barsPage(patch: Partial<AiNativeBarsPage> = {}): AiNativeBarsPage {
  return {
    schema_version: "ai_native.bars_page.v1",
    binding_ref: MKT,
    source_kind: "FIXTURE",
    symbol: "BTCUSDT",
    timeframe: "1h",
    interval_ms: HOUR,
    range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + SLOTS * HOUR },
    cursor: null,
    bars: fixtureBarsList(),
    coverage: "PARTIAL",
    next_cursor: null,
    sampling: "NONE",
    gaps: [{ start_inclusive_utc_ms: ANCHOR + 10 * HOUR, end_exclusive_utc_ms: ANCHOR + 13 * HOUR, missing_bars: 3 }],
    reason_code: null,
    as_of_utc_ms: 1760000000500,
    etag: "\"bars-1\"",
    ...patch,
  };
}

const ESTIMATE = { cpu_ms: 2000, wall_ms: 4000, memory_bytes: 134217728, output_bytes: 262144, bars: 21 };
const BUDGET = { cpu_ms: 30000, wall_ms: 60000, memory_bytes: 536870912, output_bytes: 16777216 };
const REPRO = {
  worker_package: "ai_native_analysis",
  worker_version: "0.1.0",
  worker_digest: DIGEST,
  job_digest: DIGEST,
  code_digest: DIGEST,
  definitions_version: "episodes.v1",
  seed: null,
  python_version: "3.11",
  numpy: null,
};

export function attempt(patch: Partial<AiNativeAnalysisAttempt> = {}): AiNativeAnalysisAttempt {
  return {
    attempt_id: ANA(1),
    ordinal: 1,
    runner: "IN_PROCESS_TS",
    status: "SUCCEEDED",
    terminal_reason: null,
    queue_position: null,
    reservation_ref: null,
    transitions: [
      { status: "QUEUED", at_utc_ms: 1760000010000, reason_code: null },
      { status: "RUNNING", at_utc_ms: 1760000010100, reason_code: null },
      { status: "SUCCEEDED", at_utc_ms: 1760000010400, reason_code: null },
    ],
    stdout_tail: "",
    stderr_tail: "",
    usage: { elapsed_ms: 300, cpu_ms: 200, rss_peak_bytes: 39845888, io_read_bytes: null, io_write_bytes: null },
    reproducibility: REPRO,
    coverage: { state: "COMPLETE", bars_scanned: 21, next_cursor: null },
    bars_digest: DIGEST,
    created_at_utc_ms: 1760000010000,
    started_at_utc_ms: 1760000010100,
    ended_at_utc_ms: 1760000010400,
    ...patch,
  };
}

export function artifact(patch: Partial<AiNativeArtifactManifest> = {}): AiNativeArtifactManifest {
  return {
    artifact_id: ART(1),
    attempt_id: ANA(1),
    artifact_key: "events",
    kind: "TABLE",
    schema_version: "ai_native.artifact.table.v1",
    title: "Matched events",
    state: "READY",
    columns: ["t_utc_ms", "index", "feature_value", "forward_return", "label_available"],
    rows_count: 2,
    digest: DIGEST,
    size_bytes: 512,
    inline_rows: [
      { t_utc_ms: ANCHOR + 2 * HOUR, index: 2, feature_value: "0.0153", forward_return: null, label_available: false },
      { t_utc_ms: ANCHOR + 4 * HOUR, index: 4, feature_value: "0.0161", forward_return: null, label_available: false },
    ],
    next_cursor: null,
    coverage: "COMPLETE",
    truncated: false,
    not_persisted_reason: null,
    created_at_utc_ms: 1760000010400,
    ...patch,
  };
}

const EPISODE_PREDICATE = { feature: "range_ratio" as const, op: ">=" as const, value: "0.015" };

/** Canonical JSON (sorted keys, no whitespace), as control-api `renderCode` builds `code.rendered` (S3-B1-F1). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** `code.rendered` of a spec: kind + definition_version + parameters. */
export function renderedCode(spec: AiNativeAnalysis["spec"]): string {
  return canonical({ kind: spec.kind, definition_version: spec.definition_version, parameters: spec.parameters });
}

/** The analysis `code` block carrying `rendered`; `digest` = sha256 of it, as the server computes. */
export function renderedCodeBlock(spec: AiNativeAnalysis["spec"]): AiNativeAnalysis["code"] {
  const rendered = renderedCode(spec);
  return { definition_version: spec.definition_version, digest: `sha256:${createHash("sha256").update(rendered, "utf8").digest("hex")}`, image: "ai_native_analysis 0.1.0", rendered };
}

/** The worker's EVENT_STUDY plot (`run_job.py` `mean_path_plot`): declarative, data in the sibling `mean_path` SERIES. */
export const MEAN_PATH_PLOT_ROW = {
  spec_version: "ai_native.plot.v1",
  mark: "line",
  data_ref: "mean_path",
  x_field: "k",
  x_title: "bars from event",
  y_field: "mean_rel_close",
  y_title: "mean close / event close - 1",
  rule_x: 0,
  null_policy: "gap",
  title: "Mean close path around matched events",
} as const;

export function meanPathPlot(attemptId: string, artifactId: string, patch: Partial<AiNativeArtifactManifest> = {}): AiNativeArtifactManifest {
  return artifact({
    artifact_id: artifactId,
    attempt_id: attemptId,
    artifact_key: "mean_path_plot",
    kind: "PLOT_SPEC",
    schema_version: "ai_native.artifact.plot_spec.v1",
    title: "Mean close path plot",
    columns: null,
    rows_count: 1,
    inline_rows: [{ ...MEAN_PATH_PLOT_ROW }],
    ...patch,
  });
}

/**
 * The worker's `mean_path` SERIES with pre_bars 3, horizon 4 on fixture bars:
 * k −2 has no event with a close (n 0 → null), forward k are label-gated
 * (labels not allowed → null). Two gaps split the line; nothing is 0 but the
 * anchor itself.
 */
export const MEAN_PATH_ROWS = [
  { k: -3, side: "PRE", n: 2, mean_rel_close: "-0.0021", label_gated: false, labels_allowed: true },
  { k: -2, side: "PRE", n: 0, mean_rel_close: null, label_gated: false, labels_allowed: true },
  { k: -1, side: "PRE", n: 2, mean_rel_close: "-0.0008", label_gated: false, labels_allowed: true },
  { k: 0, side: "ANCHOR", n: 2, mean_rel_close: "0", label_gated: false, labels_allowed: true },
  { k: 1, side: "FORWARD", n: 0, mean_rel_close: null, label_gated: true, labels_allowed: false },
  { k: 2, side: "FORWARD", n: 0, mean_rel_close: null, label_gated: true, labels_allowed: false },
  { k: 3, side: "FORWARD", n: 0, mean_rel_close: null, label_gated: true, labels_allowed: false },
  { k: 4, side: "FORWARD", n: 0, mean_rel_close: null, label_gated: true, labels_allowed: false },
];

export function meanPath(attemptId: string, artifactId: string, patch: Partial<AiNativeArtifactManifest> = {}): AiNativeArtifactManifest {
  return artifact({
    artifact_id: artifactId,
    attempt_id: attemptId,
    artifact_key: "mean_path",
    kind: "SERIES",
    schema_version: "ai_native.artifact.series.v1",
    title: "Mean close path around events",
    columns: ["k", "side", "n", "mean_rel_close", "label_gated", "labels_allowed"],
    rows_count: MEAN_PATH_ROWS.length,
    inline_rows: MEAN_PATH_ROWS.map((row) => ({ ...row })),
    ...patch,
  });
}

/** A data artifact the server could not keep (`not_persisted_reason` typed; no digest, rows or cursor). */
export function notPersisted(manifest: AiNativeArtifactManifest, reason: string): AiNativeArtifactManifest {
  return { ...manifest, state: "NOT_PERSISTED", not_persisted_reason: reason, digest: null, size_bytes: null, inline_rows: null, next_cursor: null, coverage: "PARTIAL" };
}

/** The worker-reported enforcement of a WORKER attempt (S3-B1-F1), each state once. */
export const WORKER_ENFORCEMENT = {
  rlimit_as: "ENFORCED",
  rlimit_cpu: "ENFORCED",
  wall_alarm: "ENFORCED",
  rlimit_core: "BEST_EFFORT",
  network: "NOT_ENFORCED",
  container: "NOT_APPLICABLE",
} as const;


export function analysisDoc(patch: Partial<AiNativeAnalysis> = {}): AiNativeAnalysis {
  return {
    schema_version: "ai_native.analysis.v1",
    analysis_id: AN_STUDY,
    workspace_id: "ws1",
    session_id: SID,
    task_id: null,
    origin: "USER",
    spec: {
      question: "hourly bars with range ≥ 1.5 % of the open · do they cluster",
      inputs: { binding_ref: MKT, cursor_from: null, max_bars: null, series: {}, scalars: {} },
      budget: BUDGET,
      seed: null,
      cutoff_utc_ms: null,
      labels_allowed: false,
      kind: "EPISODES",
      definition_version: "episodes.v1",
      parameters: { predicate: EPISODE_PREDICATE, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 3 },
    },
    spec_digest: DIGEST,
    code: { definition_version: "episodes.v1", digest: DIGEST, image: "ai_native_analysis 0.1.0" },
    source_kind: "FIXTURE",
    labels_allowed: false,
    status: "SUCCEEDED",
    attempts: [attempt()],
    artifacts: [artifact()],
    estimate: ESTIMATE,
    usage: { elapsed_ms: 300, cpu_ms: 200, rss_peak_bytes: 39845888, io_read_bytes: null, io_write_bytes: null },
    coverage: "COMPLETE",
    episode_set: {
      schema_version: "ai_native.episode_set.v1",
      binding_ref: MKT,
      definition_version: "episodes.v1",
      predicate: EPISODE_PREDICATE,
      overlap_policy: "NON_OVERLAPPING_FIRST_WINS",
      horizon_bars: 3,
      labels_allowed: false,
      /* eligible = matched − overlap_dropped (contract refinement). */
      counts: { candidate: 21, matched: 3, eligible: 2, labeled: 0, censored: 0, overlap_dropped: 1 },
      scanned_range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + SLOTS * HOUR, bars_scanned: 21 },
      excluded_gaps: [{ start_inclusive_utc_ms: ANCHOR + 10 * HOUR, end_exclusive_utc_ms: ANCHOR + 13 * HOUR, missing_bars: 3 }],
      /* every eligible event is listed; a gapped scan is never COMPLETE (contract refinements). */
      events: [
        { t_utc_ms: ANCHOR + 2 * HOUR, index: 2, feature_value: "0.0153" },
        { t_utc_ms: ANCHOR + 4 * HOUR, index: 4, feature_value: "0.0161" },
      ],
      coverage: "PARTIAL",
      next_cursor: null,
      analysis_id: AN_STUDY,
      as_of_utc_ms: 1760000010400,
    },
    cursor: null,
    created_at_utc_ms: 1760000010000,
    updated_at_utc_ms: 1760000010400,
    etag: "\"an-study-1\"",
    ...patch,
  };
}

export function analysisList(items: AiNativeAnalysis[]): AiNativeAnalysisListPage {
  return {
    schema_version: "ai_native.analysis_list.v1",
    session_id: SID,
    items: items.map((item) => ({
      analysis_id: item.analysis_id,
      kind: item.spec.kind,
      question: item.spec.question,
      status: item.status,
      attempts: item.attempts.length,
      binding_ref: item.spec.inputs.binding_ref,
      created_at_utc_ms: item.created_at_utc_ms,
      updated_at_utc_ms: item.updated_at_utc_ms,
    })),
    as_of_utc_ms: 1760000020000,
    complete: true,
    continuation: null,
    etag: "\"list-an-1\"",
  };
}

export function analysisReceipt(patch: Partial<AiNativeAnalysisReceipt> = {}): AiNativeAnalysisReceipt {
  return {
    kind: "ANALYSIS_RECEIPT",
    analysis_id: AN_AGENT,
    attempt_id: ANA(7),
    analysis_kind: "EVENT_STUDY",
    status: "SUCCEEDED",
    terminal_reason: null,
    source_kind: "FIXTURE",
    binding_ref: MKT,
    coverage: "COMPLETE",
    truncated: false,
    queue_position: null,
    artifacts: [{ artifact_id: ART(7), kind: "TABLE", state: "READY", rows_count: 2 }],
    estimate: ESTIMATE,
    usage: { elapsed_ms: 500, cpu_ms: 400, rss_peak_bytes: 63963136, io_read_bytes: null, io_write_bytes: null },
    read_at_utc_ms: 1760000030500,
    ...patch,
  };
}

/** One `tool.call.completed` carrying an analysis receipt, on the AGENT turn. */
export function toolCompletedWithAnalysis(sequence: number, receipt: AiNativeAnalysisReceipt, toolCallId = `tc_analysis_${sequence}`): AiNativeEvent {
  return {
    ...ev(
      "tool.call.completed",
      { tool_call_id: toolCallId, name: "analysis.execute", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: receipt.truncated, failure_code: null, summary: `${receipt.analysis_id} ${receipt.status}`, card: receipt },
      sequence,
    ),
    turn_id: AGENT_TRN,
  } as AiNativeEvent;
}

export function approvalInteraction(patch: Partial<Interaction> = {}): Interaction {
  return {
    schema_version: "ai_native.user_interaction.v1",
    interaction_id: INT_APPROVAL,
    task_id: TID,
    turn_id: AGENT_TRN,
    revision: 1,
    context_revision: 1,
    kind: "approval",
    status: "AWAITING_USER",
    title: "Approve one more analysis?",
    questions: [
      {
        id: "allowance",
        type: "single_choice",
        prompt: "This session's analysis allowance is spent. Approving runs exactly the analysis described here; nothing else.",
        options: [
          { id: "approve", label: "Approve this analysis", description: "EPISODES · counterexamples of the long-wick episode" },
          { id: "deny", label: "Deny" },
        ],
        allow_free_text: false,
        required: true,
      },
    ],
    effect: "GRANT_ONE_ANALYSIS",
    answers: null,
    answered_at_utc_ms: null,
    created_at_utc_ms: 1760000031000,
    approval: {
      subject: "ANALYSIS_ALLOWANCE",
      analysis_kind: "EPISODES",
      request_summary: "EPISODES · counterexamples of the long-wick episode",
      estimate: ESTIMATE,
      allowance: { analyses_used: 5, analyses_limit: 5, cpu_ms_used: 1400, cpu_ms_limit: 300000 },
    },
    ...patch,
  };
}

export type WriteView = "study" | "ask-region" | "agent" | "recover";

export interface WriteFixture {
  snapshot: SessionSnapshot;
  activity: AiNativeEvent[];
  binding: AiNativeMarketBinding;
  bars: AiNativeBarsPage;
  analyses: AiNativeAnalysis[];
  exposures: AiNativeExposurePage;
}

/** The asked range of `ask-region` (hours 2 → 6, four bars). */
export const ASKED = { start_inclusive_utc_ms: ANCHOR + 2 * HOUR, end_exclusive_utc_ms: ANCHOR + 6 * HOUR };
export const ASKED_REF = `range:${MKT}:${ASKED.start_inclusive_utc_ms}:${ASKED.end_exclusive_utc_ms}`;

const COMPUTE = { profile: "analysis_v1" as const, active: 0, queued: 0, budget: { analyses_remaining: 4, cpu_ms_remaining: 299800 } };

function writeSnapshot(pins: ContextRef[], patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  const base = snapshot();
  return snapshot({
    context: { ...base.context, pinned_refs: pins },
    axes: { ...base.axes, compute: COMPUTE },
    available_actions: [
      affordance(),
      affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" }),
      affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED" }),
      affordance({ action_id: "interactions.reply", effect_class: "CONTEXT_ONLY" }),
    ],
    ...patch,
  });
}

function writeAsk(text: string, sequence = 1): AiNativeEvent {
  return {
    ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: `cm-write-${String(sequence).padStart(4, "0")}`, text, mode: "ASK", created_at_utc_ms: 1760000001000 }, sequence),
    turn_id: TRN,
    attempt_id: null,
  } as AiNativeEvent;
}

const MARKET_PIN: ContextRef = { ref_kind: "MARKET", ref: MKT };

const EVENT_STUDY_PARAMETERS = { predicate: { feature: "lower_wick_ratio" as const, op: ">=" as const, value: "0.5", params: { window: 20 } }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS" as const, horizon_bars: 4, pre_bars: 3, price_definition: "CLOSE_TO_CLOSE" as const };

/**
 * The agent view's event study: forward labels not available (fixture bars),
 * the worker's `mean_path` SERIES + `mean_path_plot` PLOT_SPEC, the rendered
 * code and the worker's limit enforcement; alpha pinned (not required).
 */
export function agentAnalysis(): AiNativeAnalysis {
  return analysisDoc({
    analysis_id: AN_AGENT,
    origin: "AGENT",
    task_id: TID,
    spec: {
      question: "long lower wick + volume above 20-bar mean",
      inputs: { binding_ref: MKT, cursor_from: `t:${ASKED.start_inclusive_utc_ms}`, max_bars: 4, series: {}, scalars: {} },
      budget: BUDGET,
      seed: null,
      cutoff_utc_ms: null,
      labels_allowed: false,
      kind: "EVENT_STUDY",
      definition_version: "event_study.v1",
      parameters: EVENT_STUDY_PARAMETERS,
    },
    code: renderedCodeBlock({ ...analysisDoc().spec, kind: "EVENT_STUDY", definition_version: "event_study.v1", parameters: EVENT_STUDY_PARAMETERS }),
    attempts: [attempt({ attempt_id: ANA(7), runner: "WORKER", reservation_ref: RSV_1, enforcement: { ...WORKER_ENFORCEMENT } })],
    artifacts: [
      artifact({
        artifact_id: ART(7),
        attempt_id: ANA(7),
        title: "Event study",
        columns: ["t_utc_ms", "forward_return", "label_available", "mfe", "mae", "intrabar_order"],
        inline_rows: [
          { t_utc_ms: ANCHOR + 3 * HOUR, forward_return: null, label_available: false, mfe: "0.0042", mae: "-0.0031", intrabar_order: "UNKNOWN_NOT_ASSUMED" },
          { t_utc_ms: ANCHOR + 5 * HOUR, forward_return: null, label_available: false, mfe: "0.0018", mae: "-0.0050", intrabar_order: "UNKNOWN_NOT_ASSUMED" },
        ],
      }),
      meanPath(ANA(7), ART(27)),
      meanPathPlot(ANA(7), ART(17)),
    ],
    episode_set: null,
    usage: { elapsed_ms: 500, cpu_ms: 400, rss_peak_bytes: 63963136, io_read_bytes: null, io_write_bytes: null },
    created_at_utc_ms: 1760000030000,
    updated_at_utc_ms: 1760000030500,
    etag: "\"an-agent-1\"",
  });
}

/** The recover view: a timed-out year scan (no artifact) and the rescoped rerun, truncated with a persisted cursor. */
export function timedOutAnalysis(): AiNativeAnalysis {
  return analysisDoc({
    analysis_id: AN_TIMEOUT,
    spec: { ...analysisDoc().spec, question: "Scan the whole year for long lower wicks with volume above 1.2×" },
    status: "TIMED_OUT",
    attempts: [
      attempt({
        attempt_id: ANA(9),
        runner: "WORKER",
        status: "TIMED_OUT",
        terminal_reason: "WALL_TIME_LIMIT",
        transitions: [
          { status: "QUEUED", at_utc_ms: 1760000040000, reason_code: null },
          { status: "RUNNING", at_utc_ms: 1760000040100, reason_code: null },
          { status: "TIMED_OUT", at_utc_ms: 1760000100100, reason_code: "WALL_TIME_LIMIT" },
        ],
        stderr_tail: "limits: rlimit_as=ENFORCED rlimit_cpu=ENFORCED wall_alarm=ENFORCED network=BEST_EFFORT",
        enforcement: { rlimit_as: "ENFORCED", rlimit_cpu: "ENFORCED", wall_alarm: "ENFORCED", network: "BEST_EFFORT" },
        usage: { elapsed_ms: 60000, cpu_ms: 29000, rss_peak_bytes: 77594624, io_read_bytes: null, io_write_bytes: null },
        coverage: { state: "PARTIAL", bars_scanned: null, next_cursor: null },
      }),
    ],
    artifacts: [],
    usage: { elapsed_ms: 60000, cpu_ms: 29000, rss_peak_bytes: 77594624, io_read_bytes: null, io_write_bytes: null },
    coverage: "PARTIAL",
    episode_set: null,
    created_at_utc_ms: 1760000040000,
    updated_at_utc_ms: 1760000100100,
    etag: "\"an-timeout-1\"",
  });
}

export const ROWS_CURSOR = "rows_cursor_1";

const RESCOPED_SPEC: AiNativeAnalysis["spec"] = {
  ...analysisDoc().spec,
  question: "what follows a long lower wick with volume ≥ 1.2× its 20-bar median",
  kind: "EVENT_STUDY",
  definition_version: "event_study.v1",
  parameters: { ...EVENT_STUDY_PARAMETERS, predicate: { feature: "lower_wick_ratio", op: ">=", value: "0.5", params: { window: 20 } } },
};

/** The rescoped rerun: truncated events with a persisted cursor; the plot spec READY but its `mean_path` data NOT_PERSISTED. */
export function rescopedAnalysis(): AiNativeAnalysis {
  return analysisDoc({
    analysis_id: AN_RESCOPED,
    spec: RESCOPED_SPEC,
    code: renderedCodeBlock(RESCOPED_SPEC),
    status: "PARTIAL",
    attempts: [
      attempt({
        attempt_id: ANA(8),
        runner: "WORKER",
        status: "PARTIAL",
        terminal_reason: "OUTPUT_CAP",
        transitions: [
          { status: "QUEUED", at_utc_ms: 1760000110000, reason_code: null },
          { status: "RUNNING", at_utc_ms: 1760000110100, reason_code: null },
          { status: "PARTIAL", at_utc_ms: 1760000110700, reason_code: "OUTPUT_CAP" },
        ],
        /* an older row / control-side ingest: the server reports no enforcement (null). */
        enforcement: null,
        usage: { elapsed_ms: 700, cpu_ms: 600, rss_peak_bytes: 77594624, io_read_bytes: null, io_write_bytes: null },
      }),
    ],
    artifacts: [
      artifact({ artifact_id: ART(8), attempt_id: ANA(8), rows_count: 9, truncated: true, coverage: "PARTIAL", next_cursor: ROWS_CURSOR }),
      /* output cap: the control plane kept the plot spec but not its data (S3-B1-F1 ingest). */
      notPersisted(meanPath(ANA(8), ART(28)), "OUTPUT_CAP_EXCEEDED"),
      meanPathPlot(ANA(8), ART(18)),
    ],
    usage: { elapsed_ms: 700, cpu_ms: 600, rss_peak_bytes: 77594624, io_read_bytes: null, io_write_bytes: null },
    coverage: "PARTIAL",
    created_at_utc_ms: 1760000110000,
    updated_at_utc_ms: 1760000110700,
    etag: "\"an-rescoped-1\"",
  });
}

/**
 * The four Path B fixture views of spec 02 §8.3 (`study`, `ask-region`,
 * `agent`, `recover`) as server payloads. Test data only — product code has
 * no switcher.
 */
export function writeFixture(view: WriteView): WriteFixture {
  const binding = marketBinding();
  const bars = barsPage();
  switch (view) {
    case "study":
      return {
        snapshot: writeSnapshot([MARKET_PIN], { event_cursor: 1 }),
        activity: [writeAsk("How often do hourly bars range more than 1.5 % high to low here, and do they cluster?")],
        binding,
        bars,
        analyses: [analysisDoc()],
        exposures: exposurePage([]),
      };
    case "ask-region":
      return {
        snapshot: writeSnapshot([MARKET_PIN, { ref_kind: "UI_SELECTION", ref: ASKED_REF }], { event_cursor: 1 }),
        activity: [writeAsk("Why does the range stay this wide here?")],
        binding,
        bars,
        analyses: [],
        exposures: exposurePage([]),
      };
    case "agent":
      return {
        snapshot: writeSnapshot([MARKET_PIN, { ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "UI_SELECTION", ref: ASKED_REF }], {
          event_cursor: 4,
          axes: { ...snapshot().axes, task: "WAITING_INPUT", compute: { ...COMPUTE, budget: { analyses_remaining: 0, cpu_ms_remaining: 298600 } } },
          selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
        }),
        activity: [
          writeAsk("Does a long lower wick with above-average volume mean anything here?"),
          toolCompletedWithReceipt(2, readReceipt({ operation_id: "aiNativeMarketContextBarsV1", group: "market_context", source_kind: "FIXTURE", ref: { binding_ref: MKT }, row_count: 4 }), { name: "market.read_bars" }),
          toolCompletedWithAnalysis(3, analysisReceipt()),
          { ...ev("interaction.requested", { interaction: approvalInteraction() }, 4), turn_id: AGENT_TRN } as AiNativeEvent,
        ],
        binding,
        bars,
        analyses: [agentAnalysis()],
        exposures: exposurePage([
          exposure({ operation_id: "aiNativeMarketContextBarsV1", group: "market_context", source_kind: "FIXTURE", ref: { binding_ref: MKT }, tool_call_id: "tc_receipt_2" }),
          exposure({ exposure_id: EXP_CURRENT_ID, operation_id: "aiNativeAnalysisGetV1", group: "analysis_results", source_kind: "FIXTURE", ref: { analysis_id: AN_AGENT, binding_ref: MKT }, tool_call_id: "tc_analysis_3" }),
        ]),
      };
    case "recover":
      return {
        snapshot: writeSnapshot([MARKET_PIN], { event_cursor: 1, axes: { ...snapshot().axes, task: "COMPLETED", compute: COMPUTE } }),
        activity: [writeAsk("Scan the whole year for long lower wicks with volume above 1.2× and tell me what they precede.")],
        binding,
        bars,
        analyses: [timedOutAnalysis(), rescopedAnalysis()],
        exposures: exposurePage([]),
      };
  }
}

/* ------------------------------------------------------------ S4-A1 · Path A
 *
 * Screen 02 Path A business states (spec 02 §8.3 `proposal`, `applied`,
 * `example`) as S4-B1/B2 server payloads: a workspace draft with immutable
 * revisions, the open proposal (base refs + payload digest + candidate
 * text), TARGET previews with WARMUP points as null (never 0) and the
 * snapshot axes `proposal`, `draft`, `preview`. Digests are the sha256 of
 * the exact bytes.
 */
import type {
  AiNativeDraft as S4Draft,
  AiNativeDraftRevision as S4Revision,
  AiNativeDraftRevisionHeader as S4RevisionHeader,
  AiNativeDraftWriteReceipt as S4WriteReceipt,
  AiNativePlotBinding as S4PlotBinding,
  AiNativePreview as S4Preview,
  AiNativePreviewListPage as S4PreviewList,
  AiNativeProposalCard as S4ProposalCard,
  AiNativeProposalDetail as S4ProposalDetail,
} from "../api/types";

export const DFT = `dft_${idBody(1)}`;
export const DR = (n: number) => `dr_${idBody(n)}`;
export const PP = `pp_${idBody(1)}`;
export const PV = (n: number) => `pv_${idBody(n)}`;
export const S4_SOURCE_BASE = [
  'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v1", "version": "1.0.0"}',
  "",
  "def generate_signals(context):",
  '    close = context["history"]["close"]',
  "    known = close[:-1]",
  "    slow = 48",
  "    return {\"signal_notional\": 0.0}",
  "",
].join("\n");
export const S4_SOURCE_CANDIDATE = S4_SOURCE_BASE.replace('"version": "1.0.0"', '"version": "1.1.0"').replace("    slow = 48", "    slow = 48\n    vol_len = 24");

export function sha(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

export const S4_BINDING_DIGEST = `sha256:${"b1d0".repeat(16)}`;
export const S4_PAYLOAD_DIGEST = `sha256:5e1f${"0".repeat(60)}`;
export const S4_PINS_DIGEST = `sha256:${"9a1e".repeat(16)}`;

export function plotBindingDoc(): S4PlotBinding {
  return {
    schema_version: "ai_native.plot_binding.v1",
    layers: [
      {
        layer_id: "target",
        kind: "TARGET_PREVIEW",
        call_site: "entrypoint",
        output_field: "signal_notional",
        pane: 2,
        unit: "notional",
        timestamp_rule: "BAR_CLOSE",
        alignment: "SAME_BAR",
        presentation: { stroke: "solid", label: "signal_notional — target preview" },
      },
    ],
  };
}

export function revisionHeader(patch: Partial<S4RevisionHeader> = {}, text = S4_SOURCE_BASE): S4RevisionHeader {
  return {
    revision_id: DR(1),
    seq: 1,
    kind: "CREATE",
    source_digest: sha(text),
    byte_length: Buffer.byteLength(text, "utf8"),
    line_count: text.split("\n").length - 1,
    binding_digest: S4_BINDING_DIGEST,
    parent_revision_id: null,
    proposal_id: null,
    restored_from_revision_id: null,
    author: "USER",
    author_note: null,
    created_at_utc_ms: 1760000100000,
    ...patch,
  };
}

export function draftRevision(patch: Partial<S4RevisionHeader> = {}, text = S4_SOURCE_BASE): S4Revision {
  return { ...revisionHeader(patch, text), source_text: text, plot_binding: plotBindingDoc() };
}

export function draftDoc(head: S4RevisionHeader = revisionHeader(), patch: Partial<S4Draft> = {}): S4Draft {
  return {
    schema_version: "ai_native.draft.v1",
    draft_id: DFT,
    workspace_id: "ws1",
    owner_actor_user_id: "usr_1",
    alpha_id: "sma-regime-example",
    origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0", template_digest: sha(S4_SOURCE_BASE) },
    session_id: SID,
    head,
    registration: { state: "NOT_REGISTERED", alpha_version_id: null, registration_id: null },
    created_at_utc_ms: 1760000100000,
    etag: `"draft-${head.revision_id}"`,
    ...patch,
  };
}

export function proposalDetail(patch: Partial<S4ProposalDetail> = {}): S4ProposalDetail {
  return {
    schema_version: "ai_native.proposal.v1",
    proposal_id: PP,
    draft_id: DFT,
    base_revision_id: DR(1),
    base_digest: sha(S4_SOURCE_BASE),
    edits: [{ start_line: 6, end_line: 6, replacement: "    slow = 48\n    vol_len = 24\n" }],
    candidate_digest: sha(S4_SOURCE_CANDIDATE),
    payload_digest: S4_PAYLOAD_DIGEST,
    plot_binding_patch: null,
    summary: { title: "Own window for the gate", adds: ["vol_len · int_range 24–80 step 2"], keeps: ["SMA logic · notional 1000 · close[:-1]"] },
    supersedes_proposal_id: null,
    state: "PROPOSED",
    derived_stale: false,
    resulting_revision_id: null,
    created_by: { kind: "AGENT", task_id: TID, turn_id: AGENT_TRN },
    created_at_utc_ms: 1760000200000,
    candidate_text: S4_SOURCE_CANDIDATE,
    ...patch,
  };
}

export function proposalCard(patch: Partial<S4ProposalCard> = {}): S4ProposalCard {
  return {
    kind: "PROPOSAL",
    proposal_id: PP,
    draft_id: DFT,
    base_revision_id: DR(1),
    payload_digest: S4_PAYLOAD_DIGEST,
    title: "Own window for the gate",
    adds: ["vol_len · int_range 24–80 step 2"],
    keeps: ["SMA logic · notional 1000 · close[:-1]"],
    state: "PROPOSED",
    ...patch,
  };
}

/** Points on the fixture bars: the first `warmup` bars are WARMUP (value null, never 0). */
export function previewPoints(warmup: number, value: string) {
  return fixtureBarsList().map((bar, index) =>
    index < warmup
      ? { t_open_utc_ms: bar.t_open_utc_ms, index, value: null, state: "WARMUP" as const, history_spans_gap: null }
      : { t_open_utc_ms: bar.t_open_utc_ms, index, value, state: "VALUE" as const, history_spans_gap: false },
  );
}

export function previewDoc(
  n: number,
  target: { kind: "WORKSPACE_REVISION"; revision: number; text: string } | { kind: "PROPOSAL" },
  patch: Partial<S4Preview> = {},
): S4Preview {
  const terminal = (patch.status ?? "SUCCEEDED") === "SUCCEEDED";
  const spec: S4Preview["spec"] = {
    target: target.kind === "PROPOSAL" ? { kind: "PROPOSAL", proposal_id: PP, candidate_digest: sha(S4_SOURCE_CANDIDATE) } : { kind: "WORKSPACE_REVISION", draft_id: DFT, revision_id: DR(target.revision), digest: sha(target.text) },
    mode: "TARGET",
    baseline: null,
    pins: { fast: 12, slow: 48, gate: { decimal: "0.006" }, notional: 1000 },
    baseline_pins: null,
    binding_ref: MKT,
    window: { cursor_from: null, max_bars: 21, lead_in_bars: 0 },
    second_window: null,
    perturbation: null,
    seed: null,
    plot_binding_digest: S4_BINDING_DIGEST,
  };
  return {
    schema_version: "ai_native.preview.v1",
    preview_id: PV(n),
    draft_id: DFT,
    session_id: SID,
    origin: "USER",
    request_seq: n,
    mode: "TARGET",
    spec,
    source_digest: target.kind === "PROPOSAL" ? sha(S4_SOURCE_CANDIDATE) : sha(target.text),
    baseline_digest: null,
    pins_digest: S4_PINS_DIGEST,
    analysis_id: `an_${idBody(40 + n)}`,
    attempt_id: `ana_${idBody(40 + n)}`,
    reused_from_preview_id: null,
    status: "SUCCEEDED",
    terminal_reason: null,
    current: true,
    queue_position: null,
    contract: terminal
      ? {
          schema_version: "research.alpha-source.v1",
          version: target.kind === "WORKSPACE_REVISION" && target.text === S4_SOURCE_BASE ? "1.0.0" : "1.1.0",
          entrypoint: "generate_signals",
          parameter_space: {
            fast: { kind: "int_range", low: 5, high: 20, step: 1 },
            slow: { kind: "int_range", low: 24, high: 80, step: 2 },
            gate: { kind: "float_range", low: 0.002, high: 0.02, step: 0.002 },
            notional: { kind: "fixed", value: 1000 },
          },
        }
      : null,
    loader: terminal ? { strategy: "DEFINITION_FILE", files: [{ path: "services/research_alpha_definition.py", sha256: DIGEST }], python: "3.11" } : null,
    series: [
      {
        role: "CANDIDATE",
        state: terminal ? "READY" : "NOT_COMPUTED",
        points_page: terminal
          ? { points: previewPoints(4, n % 2 === 0 ? "1000.0" : "-1000.0"), offset: 0, rows_count: 21, next_cursor: null, coverage: "COMPLETE" }
          : { points: [], offset: 0, rows_count: null, next_cursor: null, coverage: "PARTIAL" },
      },
    ],
    e2: null,
    failure: null,
    usage: null,
    enforcement: null,
    label: "Preview — not a QuantBT result",
    created_at_utc_ms: 1760000300000 + n * 1000,
    updated_at_utc_ms: 1760000300000 + n * 1000,
    etag: `"pv-${n}-${patch.status ?? "SUCCEEDED"}"`,
    ...patch,
  };
}

export function previewList(items: S4Preview[], current: string | null, running: string | null): S4PreviewList {
  return {
    schema_version: "ai_native.preview_list.v1",
    draft_id: DFT,
    mode: "TARGET",
    items: [...items]
      .sort((a, b) => b.request_seq - a.request_seq)
      .map((item) => ({
        preview_id: item.preview_id,
        mode: item.mode,
        request_seq: item.request_seq,
        status: item.status,
        current: item.preview_id === current,
        target: item.spec.target,
        source_digest: item.source_digest,
        reused_from_preview_id: item.reused_from_preview_id,
        label: item.label,
        created_at_utc_ms: item.created_at_utc_ms,
      })),
    current_preview_id: current,
    running_preview_id: running,
    as_of_utc_ms: 1760000400000,
    complete: true,
    continuation: null,
    etag: `"pvlist-${current ?? "none"}-${running ?? "none"}-${items.length}"`,
  };
}

export function writeReceipt(revision: S4RevisionHeader, patch: Partial<S4WriteReceipt> = {}): S4WriteReceipt {
  return { draft_id: DFT, revision, replayed: false, ...patch };
}

export type PathAView = "proposal" | "applied" | "example";

export interface PathAFixture extends WriteFixture {
  draft: S4Draft;
  revisions: S4Revision[];
  proposal: S4ProposalDetail | null;
  previews: S4Preview[];
  list: S4PreviewList;
}

/** The snapshot of a Path A view: BUILD mode, MARKET pinned, the S4 affordances and the three axes. */
export function pathASnapshot(axes: Pick<SessionSnapshot["axes"], "proposal" | "draft" | "preview">, patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  const base = writeFixture("study").snapshot;
  return {
    ...base,
    context: { ...base.context, mode: "BUILD", pinned_refs: [{ ref_kind: "MARKET", ref: MKT }, { ref_kind: "DRAFT", ref: DFT }] },
    axes: { ...base.axes, ...axes },
    available_actions: [
      ...base.available_actions,
      affordance({ action_id: "drafts.create", effect_class: "APPLY_WORKSPACE" }),
      affordance({ action_id: "drafts.save_revision", target_ref: DFT, effect_class: "APPLY_WORKSPACE" }),
      affordance({ action_id: "draft.restore", target_ref: DFT, effect_class: "APPLY_WORKSPACE" }),
      affordance({ action_id: "proposal.apply", target_ref: axes.proposal?.proposal_id ?? null, effect_class: "APPLY_WORKSPACE", enabled: axes.proposal?.state === "PROPOSED", reason_code: axes.proposal?.state === "PROPOSED" ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_ALREADY_APPLIED" }),
      affordance({ action_id: "proposal.reject", target_ref: axes.proposal?.proposal_id ?? null, effect_class: "APPLY_WORKSPACE" }),
      affordance({ action_id: "preview.request", target_ref: DFT, effect_class: "PREVIEW_CANDIDATE" }),
    ],
    ...patch,
  };
}

function draftAxis(head: S4RevisionHeader, text: string) {
  return { draft_id: DFT, head_revision_id: head.revision_id, head_seq: head.seq, head_digest: sha(text), registration: { state: "NOT_REGISTERED" as const, alpha_version_id: null } };
}

/** `proposal`: pp on dr1 PROPOSED, its preview pv1 current (proposal digest); `applied`: dr2 head (APPLY), pv2 current; `example`: like `proposal`, the card's Apply drawn. */
export function pathAFixture(view: PathAView): PathAFixture {
  const s3 = writeFixture("study");
  const dr1 = draftRevision();
  if (view === "applied") {
    const dr2 = draftRevision({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1), proposal_id: PP, author: "AGENT_PROPOSAL", created_at_utc_ms: 1760000250000 }, S4_SOURCE_CANDIDATE);
    const { source_text: _t, plot_binding: _p, ...head } = dr2;
    const pv1 = previewDoc(1, { kind: "PROPOSAL" }, { current: false });
    const pv2 = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    return {
      ...s3,
      analyses: [],
      snapshot: pathASnapshot({ proposal: { proposal_id: PP, state: "ACCEPTED" }, draft: draftAxis(head, S4_SOURCE_CANDIDATE), preview: { current_preview_id: PV(2), running_preview_id: null, state: "SUCCEEDED" } }),
      draft: draftDoc(head),
      revisions: [dr1, dr2],
      proposal: proposalDetail({ state: "ACCEPTED", resulting_revision_id: DR(2) }),
      previews: [pv1, pv2],
      list: previewList([pv1, pv2], PV(2), null),
    };
  }
  const { source_text: _t, plot_binding: _p, ...head } = dr1;
  const pv1 = previewDoc(1, { kind: "PROPOSAL" });
  return {
    ...s3,
    analyses: [],
    snapshot: pathASnapshot({ proposal: { proposal_id: PP, state: "PROPOSED" }, draft: draftAxis(head, S4_SOURCE_BASE), preview: { current_preview_id: PV(1), running_preview_id: null, state: "SUCCEEDED" } }),
    draft: draftDoc(head),
    revisions: [dr1],
    proposal: proposalDetail(),
    previews: [pv1],
    list: previewList([pv1], PV(1), null),
  };
}
/* end S4-A1 */

/* ------------------------------------------------------------ S4-A2 · 03
 *
 * Screen 03 Refine candidate as S4-B2 server payloads, on top of the S4-A1
 * `applied` draft (head DR(2) APPLY on parent DR(1), PV(2) current, MARKET
 * pinned, BUILD): Check candidate records (PASS, FAIL at gate 2 with five
 * SKIPPED, REGISTERED_BYTES, expired PASS), upstream gate receipts verbatim,
 * Register DRAFT receipts (NEW / REUSED_EXISTING), the E2 refactor parity
 * `vt_`, the picker read and the snapshot axes / affordances.
 */
// S4-A2
import type {
  AiNativeAuthoringSources as R3Sources,
  AiNativeRegistrationReceipt as R3Receipt,
  AiNativeUpstreamGates as R3Gates,
  AiNativeValidation as R3Validation,
} from "../api/types";

export const R3_VAL = (n: number) => `val_${idBody(n)}`;
export const R3_REG = `reg_${idBody(1)}`;
export const R3_VT = `vt_${idBody(1)}`;
export const R3_GATE_RECEIPT = "rgate_7c41e9a0";
export const R3_SOURCE_REF = "rasrc_7c41e9a0";
export const R3_ALPHA_VERSION = "av_sma-regime-example_1.1.0";
export const R3_EXPIRES = 1760000700000;
export const R3_GATE_NAMES = [
  "contract-complete",
  "entrypoint-importable",
  "digest-unique",
  "parameter-space-sane",
  "determinism-declared",
  "data-contract-known",
  "no-lookahead-static-scan",
] as const;
export const R3_FAIL_MESSAGE = "restricted loader: Import is not allowed (line 3)";
const R3_SKIPPED_MESSAGE = "SKIPPED because a prior gate failed; no provisional registration is available.";

function r3Hex(text: string): string {
  return sha(text).slice(7);
}

/** An upstream gate receipt: names and order of `GATE_NAMES`, fail-closed after the first FAIL. */
export function r3Gates(states: readonly ("PASS" | "FAIL" | "SKIPPED")[], text = S4_SOURCE_CANDIDATE, patch: Partial<R3Gates> = {}): R3Gates {
  return {
    schema_version: "research.alpha-import-gates.v1",
    gate_receipt_id: R3_GATE_RECEIPT,
    source_file_ref: R3_SOURCE_REF,
    source_digest: r3Hex(text),
    analysis_digest: "a1".repeat(32),
    gates: states.map((state, index) => ({
      n: index + 1,
      name: R3_GATE_NAMES[index],
      state,
      message: state === "FAIL" ? R3_FAIL_MESSAGE : state === "SKIPPED" ? R3_SKIPPED_MESSAGE : "ok",
      ms: state === "SKIPPED" ? 0 : 3,
      ...(state === "FAIL" ? { quarantine_code: "QUARANTINED_ENTRYPOINT" } : {}),
    })),
    all_pass: states.every((state) => state === "PASS"),
    expires_at_utc_ms: R3_EXPIRES,
    static_scan_disclosure: "Static scan — runtime causality is proven per run at Stage 3/4.",
    ...patch,
  };
}

const R3_ALL_PASS = ["PASS", "PASS", "PASS", "PASS", "PASS", "PASS", "PASS"] as const;
const R3_FAIL_AT_2 = ["PASS", "FAIL", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED"] as const;

export function r3Validation(outcome: R3Validation["outcome"], patch: Partial<R3Validation> = {}, text = S4_SOURCE_CANDIDATE, revision = DR(2)): R3Validation {
  const gates = outcome === "PASS" ? r3Gates(R3_ALL_PASS, text) : outcome === "FAIL" ? r3Gates(R3_FAIL_AT_2, text) : null;
  const statement =
    outcome === "REGISTERED_BYTES"
      ? "registry already contains these bytes"
      : outcome === "PARSE_FAILED"
        ? "the source did not parse · no gate ran"
        : outcome === "FAIL"
          ? `gate 2 FAIL · ${R3_FAIL_MESSAGE}`
          : `gates pass · ${R3_GATE_RECEIPT} on these bytes`;
  return {
    schema_version: "ai_native.validation.v1",
    validation_id: R3_VAL(outcome === "PASS" ? 1 : outcome === "FAIL" ? 2 : outcome === "REGISTERED_BYTES" ? 3 : 4),
    draft_id: DFT,
    revision_id: revision,
    source_digest: sha(text),
    outcome,
    statement,
    upstream_parse: {
      schema_version: "research.alpha-source.v1",
      source_file_ref: R3_SOURCE_REF,
      source_digest: r3Hex(text),
      analysis_digest: "a1".repeat(32),
      parse_ok: outcome !== "PARSE_FAILED",
      expires_at_utc_ms: R3_EXPIRES,
      mirror: [
        { field: "version", state: "parsed", value: "1.1.0", check: "PASS", gate: "contract-complete", note: "declared in ALPHA_CONTRACT" },
        ...(outcome === "PARSE_FAILED" ? [{ field: "entrypoint", state: "missing", check: "FAIL", gate: "contract-complete", note: "no generate_signals definition" }] : []),
      ],
    },
    upstream_gates: gates,
    registry_match: outcome === "REGISTERED_BYTES" ? { alpha_version_id: R3_ALPHA_VERSION } : null,
    e2_preview_ids: [],
    expires_at_utc_ms: outcome === "REGISTERED_BYTES" ? null : R3_EXPIRES,
    expired: false,
    created_at_utc_ms: 1760000500000,
    etag: `"val-${outcome}"`,
    ...patch,
  };
}

export function r3Registration(patch: Partial<R3Receipt> = {}, text = S4_SOURCE_CANDIDATE): R3Receipt {
  const mode = patch.mode ?? "NEW";
  return {
    schema_version: "ai_native.registration.v1",
    registration_id: R3_REG,
    mode,
    alpha_id: "sma-regime-example",
    alpha_version_id: R3_ALPHA_VERSION,
    version_label: "1.1.0",
    lifecycle_state: "DRAFT",
    activation: "NOT_REQUESTED",
    source_digest: sha(text),
    validation_id: R3_VAL(1),
    gate_receipt_id: mode === "NEW" ? R3_GATE_RECEIPT : null,
    draft_id: DFT,
    revision_id: DR(2),
    replayed: false,
    recovered: false,
    upstream:
      mode === "NEW"
        ? {
            schema_version: "research.alpha-registration.v1",
            alpha_id: "sma-regime-example",
            alpha_version_id: R3_ALPHA_VERSION,
            version_label: "1.1.0",
            source_digest: r3Hex(text),
            lifecycle_state: "DRAFT",
            replayed: false,
          }
        : null,
    registered_at_utc_ms: 1760000600000,
    ...patch,
  };
}

/** The E2 refactor parity of DR(2) against DR(1) at the chart's pins: exact, 17 bars compared, 0 differ. */
export function r3Parity(patch: Partial<S4Preview> = {}): S4Preview {
  const base = previewDoc(3, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
  return {
    ...base,
    preview_id: R3_VT,
    mode: "REFACTOR_PARITY",
    current: false,
    spec: {
      ...base.spec,
      mode: "REFACTOR_PARITY",
      baseline: { kind: "WORKSPACE_REVISION", draft_id: DFT, revision_id: DR(1), digest: sha(S4_SOURCE_BASE) },
      baseline_pins: base.spec.pins,
    },
    baseline_digest: sha(S4_SOURCE_BASE),
    series: [
      { ...base.series[0], role: "BASELINE" },
      { ...base.series[0], role: "CANDIDATE" },
    ],
    e2: {
      mode: "REFACTOR_PARITY",
      scope: `${DR(1)} vs ${DR(2)} at the same pins · fixture bars · BTCUSDT 1h`,
      compared_bars: 17,
      differing_bars: 0,
      warmup_excluded: 4,
      first_difference: null,
      tolerance: "exact",
      inputs_identical: true,
      changed_after_cutoff: null,
      property: null,
      not_covered: ["HTF alignment", "hard-coded future knowledge", "selection leakage"],
    },
    etag: `"vt-1-${patch.status ?? "SUCCEEDED"}"`,
    ...patch,
  };
}

export function r3ParityList(items: S4Preview[]): S4PreviewList {
  return { ...previewList(items, null, null), mode: "REFACTOR_PARITY", etag: `"vtlist-${items.length}"` };
}

export function r3Sources(drafts: S4Draft[], registered: Record<string, unknown>[] = []): R3Sources {
  return {
    schema_version: "ai_native.authoring_sources.v1",
    workspace_id: "ws1",
    registered: { availability: "AVAILABLE", entries: registered, total: registered.length, next_cursor: null, absence: null },
    drafts: { entries: drafts, next_cursor: null },
    as_of_utc_ms: 1760000400000,
    etag: `"src-${drafts.length}-${registered.length}"`,
  };
}

/** The `applied` Path A snapshot with the 03 axis and the two S4-B2 affordances as the server words them. */
export function r3Snapshot(axis: SessionSnapshot["axes"]["draft_validation"], options: { validationId?: string | null; registered?: boolean; head?: S4RevisionHeader } = {}): SessionSnapshot {
  const base = pathAFixture("applied").snapshot;
  const head = options.head ?? pathAFixture("applied").draft.head;
  const registered = options.registered === true;
  const register =
    registered
      ? affordance({ action_id: "alpha.register_draft", target_ref: null, enabled: false, reason_code: "AI_NATIVE_REASON_HEAD_REGISTERED", reason_detail: `already registered · ${R3_ALPHA_VERSION}`, effect_class: "REGISTER_DRAFT", approval_requirement: "CONFIRMATION" })
      : axis === "PASS"
        ? affordance({ action_id: "alpha.register_draft", target_ref: options.validationId ?? R3_VAL(1), effect_class: "REGISTER_DRAFT", approval_requirement: "CONFIRMATION" })
        : affordance({
            action_id: "alpha.register_draft",
            target_ref: null,
            enabled: false,
            reason_code: axis === "STALE" ? "AI_NATIVE_REASON_VALIDATION_STALE" : "AI_NATIVE_REASON_VALIDATION_REQUIRED",
            reason_detail: axis === "FAIL" ? `gate 2 FAIL · ${R3_FAIL_MESSAGE}` : "gates required · Check candidate first",
            effect_class: "REGISTER_DRAFT",
            approval_requirement: "CONFIRMATION",
          });
  const check =
    axis === "PASS" || axis === "FAIL"
      ? affordance({ action_id: "authoring.validate", target_ref: head.revision_id, enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: `already checked · ${R3_GATE_RECEIPT} on these bytes`, effect_class: "PREVIEW_CANDIDATE" })
      : affordance({ action_id: "authoring.validate", target_ref: head.revision_id, effect_class: "PREVIEW_CANDIDATE" });
  return {
    ...base,
    axes: {
      ...base.axes,
      draft_validation: axis,
      draft: {
        draft_id: DFT,
        head_revision_id: head.revision_id,
        head_seq: head.seq,
        head_digest: head.source_digest,
        registration: registered ? { state: "DRAFT", alpha_version_id: R3_ALPHA_VERSION } : { state: "NOT_REGISTERED", alpha_version_id: null },
      },
    },
    available_actions: [...base.available_actions, check, register],
  };
}
// end S4-A2

/* ------------------------------------------------------------- S5-A1 · 04
 *
 * Screen 04 Verify with QuantBT: S5-B1's samples
 * (`packages/contracts/ai-native/experiments/samples/*.json`, validated
 * against the zod contract by B1) read verbatim, plus the session snapshot
 * of an experiment and the reconcile answers routes 7–9 would give (B2
 * builds the controller in parallel; these are test stubs of the frozen
 * contract only).
 */
// S5-A1
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  AiNativeApprovalReceipt,
  AiNativeCommandRead,
  AiNativeCommandReconcileResult,
  AiNativeCommandSummary,
  AiNativeExperimentDetail,
  AiNativePlanRevision,
  AiNativeReconcileReceipt,
} from "../api/types";

const S5_SAMPLES = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native", "experiments", "samples");

/** One operation's response of one B1 sample, verbatim (a fresh copy per call). */
export function s5Sample<T>(sample: string, operationId: string): T {
  const doc = JSON.parse(readFileSync(join(S5_SAMPLES, `${sample}.json`), "utf8")) as { responses: Record<string, unknown> };
  const body = doc.responses[operationId];
  if (body === undefined) throw new Error(`sample ${sample} has no ${operationId}`);
  return body as T;
}

export const S5_XPT = "xpt_sampleprobeaaaaaaaaa";
export const S5_PL = "pl_samplereadyaaaaaaaaa";
export const S5_PL_DRAFT = "pl_sampledraftaaaaaaaaa";
export const S5_NOD = "nod_sampleprobeaaaaaaaaa";
export const S5_CMD = "cmd_sampleprobeaaaaaaaaa";
export const S5_APV = "apv_sampleprobeaaaaaaaaa";
export const S5_RUN = "rrun_61654c8e009d282e538373bba3526fc8";
export const S5_DIGEST = "sha256:e31f6a123aa86932f10484b16423bb80fc7ade6fa42d1a679d9e7ffd5ff55da5";
export const S5_PROFILE = "p17.imported-signal-notional.v1";

export const s5ReadyDetail = () => s5Sample<AiNativeExperimentDetail>("ready-to-approve", "aiNativeExperimentGetV1");
export const s5ReadyPlan = () => s5Sample<AiNativePlanRevision>("ready-to-approve", "aiNativePlanGetV1");
export const s5IncompletePlan = () => s5Sample<AiNativePlanRevision>("incomplete", "aiNativePlanGetV1");
export const s5Receipt = () => s5Sample<AiNativeApprovalReceipt>("approved-intent", "aiNativeExperimentApproveV1");

export type S5CommandKind = "ready" | "admitted" | "unknown" | "waiting" | "failed";

/** The command read of one state: the B1 samples verbatim; READY is the outcome-unknown read before any attempt. */
export function s5Command(kind: S5CommandKind): AiNativeCommandRead {
  switch (kind) {
    case "admitted":
      return s5Sample<AiNativeCommandRead>("admitted-evidence-pending", "aiNativeCommandGetV1");
    case "waiting":
      return s5Sample<AiNativeCommandRead>("waiting-resource", "aiNativeCommandGetV1");
    case "failed":
      return s5Sample<AiNativeCommandRead>("failed-before-admission", "aiNativeCommandGetV1");
    case "unknown":
      /* The sample already carries one UNKNOWN reconcile; the screen's own reconciles start from none. */
      return { ...s5Sample<AiNativeCommandRead>("outcome-unknown", "aiNativeCommandGetV1"), reconciles: [] };
    case "ready": {
      const base = s5Sample<AiNativeCommandRead>("outcome-unknown", "aiNativeCommandGetV1");
      return { ...base, state: "READY", seq: 1, reason_code: null, retry_class: "IDEMPOTENT_COMMAND_RETRY", next_action_ids: [], attempts: [], reconciles: [], etag: "\"an-command-ready\"" };
    }
  }
}

/** The summary part of a command read (what approve / reconcile / retry answers carry). */
export function s5Summary(read: AiNativeCommandRead): AiNativeCommandSummary {
  const { schema_version: _s, approval: _a, attempts: _t, reconciles: _r, observation: _o, etag: _e, ...summary } = read;
  return summary;
}

/** The experiment read once the plan is approved: the approval and the command summary of `kind`. */
export function s5ApprovedDetail(kind: S5CommandKind): AiNativeExperimentDetail {
  const base = s5ReadyDetail();
  const read = s5Command(kind);
  return { ...base, approvals: [read.approval], commands: [s5Summary(read)], probe_allowance: { used: 1, limit: 3 }, etag: `"an-detail-${kind}"` };
}

let s5ReconcileSeq = 0;
/** A reconcile answer (route 8) of one outcome: FOUND links the run, UNKNOWN keeps OUTCOME_UNKNOWN (lookup unavailable · BR-14). */
export function s5Reconcile(answer: "FOUND" | "UNKNOWN"): AiNativeCommandReconcileResult {
  s5ReconcileSeq += 1;
  const unknown = s5Command("unknown");
  const found = s5Command("admitted");
  const reconcile: AiNativeReconcileReceipt = {
    reconcile_id: `rcl_screen${"a".repeat(13)}${String.fromCharCode(97 + (s5ReconcileSeq % 26))}`, // ^rcl_[a-z2-7]{20}$
    command_id: S5_CMD,
    method: answer === "FOUND" ? "SAME_INTENT_REPLAY" : "COMMAND_LOOKUP",
    answer,
    created_on_reconcile: false,
    attempt_id: null,
    run_id: answer === "FOUND" ? S5_RUN : null,
    reason_code: answer === "FOUND" ? null : "LOOKUP_UNAVAILABLE_BR14",
    at_utc_ms: 1790000160000 + s5ReconcileSeq,
  };
  return { schema_version: "ai_native.command_reconcile.v1", reconcile, command: s5Summary(answer === "FOUND" ? { ...found, seq: 4 } : unknown), replayed: false };
}

/** The session snapshot of an experiment: axes as S5-B1's reader projects them, the S5 affordances, a running task to Stop. */
export function s5Snapshot(options: {
  plan?: AiNativePlanRevision | null;
  approval?: SessionSnapshot["axes"]["approval"];
  command?: AiNativeCommandSummary | null;
  approve?: Partial<ActionAffordance>;
  prepare?: boolean;
} = {}): SessionSnapshot {
  const plan = options.plan === undefined ? s5ReadyPlan() : options.plan;
  const command = options.command ?? null;
  const runId = command && command.run_id ? command.run_id : null;
  const base = snapshot();
  const actions: ActionAffordance[] = [
    affordance(),
    affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "CHAT" }),
  ];
  if (options.prepare !== false) actions.push(affordance({ action_id: "experiments.prepare", target_ref: plan ? plan.experiment_id : null, effect_class: "PREPARE_EXPERIMENT" }));
  if (plan) {
    actions.push(
      affordance({ action_id: "experiments.approve", target_ref: plan.plan_revision_id, effect_class: "APPROVE_DISPATCH", approval_requirement: "APPROVAL", ...options.approve }),
      affordance({
        action_id: "commands.reconcile",
        target_ref: command?.command_id ?? null,
        enabled: command?.state === "OUTCOME_UNKNOWN",
        reason_code: command?.state === "OUTCOME_UNKNOWN" ? "AI_NATIVE_REASON_NONE" : command ? "AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE" : "AI_NATIVE_REASON_NO_COMMAND",
        effect_class: "READ_AUTHORIZED",
      }),
      affordance({
        action_id: "commands.retry_dispatch",
        target_ref: command?.command_id ?? null,
        enabled: false,
        reason_code: command?.state === "WAITING_RESOURCE" ? "AI_NATIVE_REASON_RETRY_NOT_YET" : "AI_NATIVE_REASON_NO_COMMAND",
        effect_class: "APPROVE_DISPATCH",
      }),
    );
  }
  if (runId) actions.push(affordance({ action_id: "navigation.resolve", target_ref: runId, effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "run_progress", ref: runId } }));
  return {
    ...base,
    selected: { ...base.selected, task_id: TID },
    axes: {
      ...base.axes,
      task: "RUNNING",
      approval: options.approval ?? "NONE",
      plan: plan ? { experiment_id: plan.experiment_id, plan_revision_id: plan.plan_revision_id, seq: plan.seq, compilation_status: plan.compilation_status, derived: "CURRENT" } : null,
      node: plan && plan.nodes[0] ? { node_id: plan.nodes[0].node_id, state: command ? (command.state === "OUTCOME_UNKNOWN" ? "OUTCOME_UNKNOWN" : command.state) : "READY", command_id: command?.command_id ?? null } : null,
      run: runId ? { run_id: runId, link_verified: true } : null,
      evidence: runId ? "NOT_OBSERVED" : "UNBOUND",
      experiment: plan
        ? {
            experiment_id: plan.experiment_id,
            counts: { planned_nodes: 1, reused_nodes: 0, admitted_new_runs: runId ? 1 : 0, not_started_nodes: runId ? 0 : 1, skipped_nodes: 0 },
            probe_allowance: { used: command ? 1 : 0, limit: 3 },
            runtime: "FIXTURE",
          }
        : undefined,
    },
    available_actions: actions,
  };
}
// end S5-A1

/* ------------------------------------------------------------- S6-A1 · 04
 *
 * Screen 04 batch: S6-B1's samples (`batch-*.json`, validated against the zod
 * contract by B1) read verbatim, re-keyed onto one another where a test walks
 * from one sample to the next (same experiment, same node keys), plus the
 * session snapshot and command reads those experiments project. Routes 12–15
 * are built by S6-B2 in parallel: their answers here are stubs of the frozen
 * contract only (no canonical cancel or COMPLETED fixture exists, BR-77).
 */
// S6-A1
import type {
  AiNativeApproval,
  AiNativeControlReceipt,
  AiNativeDispatchRemainingResult,
  AiNativeNodeView,
  AiNativeRunCancelReceipt,
} from "../api/types";

export type S6Sample = "batch-ready" | "batch-agent-waiting" | "batch-recover" | "batch-paused" | "batch-revoked";

export const s6Detail = (sample: S6Sample) => s5Sample<AiNativeExperimentDetail>(sample, "aiNativeExperimentGetV1");
export const s6ReadyPlan = () => s5Sample<AiNativePlanRevision>("batch-ready", "aiNativePlanGetV1");

/** One sample's body re-keyed onto another experiment read: experiment, head plan, session, approval and node ids by node key. */
export function s6Rebase<T>(body: T, from: AiNativeExperimentDetail, to: AiNativeExperimentDetail): T {
  let text = JSON.stringify(body);
  const pairs: [string, string][] = [
    [from.experiment.experiment_id, to.experiment.experiment_id],
    [from.experiment.session_id ?? "@none", to.experiment.session_id ?? "@none"],
  ];
  if (from.experiment.head_plan_revision_id && to.experiment.head_plan_revision_id) pairs.push([from.experiment.head_plan_revision_id, to.experiment.head_plan_revision_id]);
  if (from.approvals[0] && to.approvals[0]) pairs.push([from.approvals[0].approval_id, to.approvals[0].approval_id]);
  for (const node of from.head_nodes ?? []) {
    const target = (to.head_nodes ?? []).find((item) => item.node_key === node.node_key);
    if (target) pairs.push([node.node_id, target.node_id]);
  }
  for (const [a, b] of pairs) text = text.split(a).join(b);
  return JSON.parse(text) as T;
}

/** The head plan of an experiment read: the batch-ready plan re-keyed onto it, nodes from its head nodes. */
export function s6PlanOf(detail: AiNativeExperimentDetail, patch: Partial<AiNativePlanRevision> = {}): AiNativePlanRevision {
  const plan = s6Rebase(s6ReadyPlan(), s6Detail("batch-ready"), detail);
  const nodes = (detail.head_nodes ?? []).map(({ state: _s, reason_code: _r, command: _c, ...node }) => node);
  const approval = detail.approvals.find((item) => item.plan_revision_id === detail.experiment.head_plan_revision_id);
  return { ...plan, plan_revision_id: detail.experiment.head_plan_revision_id ?? plan.plan_revision_id, nodes, execution_manifest_digest: approval?.execution_manifest_digest ?? plan.execution_manifest_digest, ...patch };
}

/** The agent-waiting experiment (approved, first node deferred by pacing) on the batch-ready ids. */
export function s6WaitingOnReady(): { detail: AiNativeExperimentDetail; receipt: AiNativeApprovalReceipt } {
  const agent = s6Detail("batch-agent-waiting");
  const ready = s6Detail("batch-ready");
  const target = { ...ready, approvals: agent.approvals };
  const detail = s6Rebase(agent, agent, target);
  const receipt = s6Rebase(s5Sample<AiNativeApprovalReceipt>("batch-agent-waiting", "aiNativeExperimentApproveV1"), agent, target);
  return { detail: { ...detail, etag: "\"s6-waiting\"" }, receipt };
}

/** A command read of a batch node: the S5 read of that state, re-keyed onto the node's command summary (native status verbatim when admitted). */
export function s6Read(summary: AiNativeCommandSummary, approval: AiNativeApproval, kind: "admitted" | "unknown" | "dispatching"): AiNativeCommandRead {
  const base = kind === "admitted" ? s5Command("admitted") : s5Command("unknown");
  const read: AiNativeCommandRead = { ...base, ...summary, approval, etag: `"s6-${summary.command_id}-${summary.seq}"` };
  if (kind === "admitted" && summary.run_id) {
    const keyed = JSON.parse(JSON.stringify(read).split(S5_RUN).join(summary.run_id).split(S5_CMD).join(summary.command_id)) as AiNativeCommandRead;
    const progress = keyed.observation.progress;
    return { ...keyed, ...summary, observation: { ...keyed.observation, progress: "native" in progress ? { ...progress, native: { ...progress.native, status: "RUNNING" } } : progress } };
  }
  if (kind === "dispatching") return { ...read, attempts: [], reconciles: [] };
  return { ...read, reconciles: [] };
}

/** A node view with a patch (state, reason, command). */
export function s6Node(node: AiNativeNodeView, patch: Partial<AiNativeNodeView>): AiNativeNodeView {
  return { ...node, ...patch };
}

/** The session snapshot of a batch head: axes and affordances as S6-B1's reader projects them (batch flag on unless said otherwise). */
export function s6Snapshot(
  detail: AiNativeExperimentDetail,
  plan: AiNativePlanRevision,
  options: { nodeId?: string | null; explicit?: boolean; batchOn?: boolean; cancel?: Partial<ActionAffordance> | null; patch?: Partial<Record<string, Partial<ActionAffordance>>> } = {},
): SessionSnapshot {
  const base = snapshot();
  const nodes = detail.head_nodes ?? [];
  const approval = detail.approvals.find((item) => item.plan_revision_id === plan.plan_revision_id) ?? null;
  const axis = approval ? approval.effective : "NONE";
  const nodeId = options.nodeId ?? detail.attention?.[0]?.node_id ?? nodes.find((node) => (node.disposition ?? "EXECUTE") === "EXECUTE")?.node_id ?? null;
  const node = nodes.find((item) => item.node_id === nodeId) ?? null;
  const command = node?.command ?? null;
  const runId = command?.run_id ?? (node?.state === "REUSED" ? node.reuse?.run_id ?? null : null);
  const notStarted = detail.counts?.not_started_nodes ?? 0;
  const paused = detail.dispatch_control?.state === "PAUSED";
  const inFlight = nodes.some((item) => item.state === "DISPATCHING" || item.state === "OUTCOME_UNKNOWN");
  const dispatchable = nodes.filter((item) => (item.disposition ?? "EXECUTE") === "EXECUTE" && (item.command === null || item.command.state === "READY")).length;
  const off = (reason_code: ActionAffordance["reason_code"], reason_detail?: string) => ({ enabled: false, reason_code, ...(reason_detail ? { reason_detail } : {}) });
  const rows: ActionAffordance[] = [
    affordance(),
    affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "CHAT" }),
    affordance({ action_id: "experiments.prepare", target_ref: plan.experiment_id, effect_class: "PREPARE_EXPERIMENT" }),
    affordance({
      action_id: "experiments.approve",
      target_ref: plan.plan_revision_id,
      effect_class: "APPROVE_DISPATCH",
      approval_requirement: "APPROVAL",
      ...(axis === "VALID" ? off("AI_NATIVE_REASON_APPROVAL_VALID") : axis === "REVOKED" ? off("AI_NATIVE_REASON_APPROVAL_REVOKED") : axis !== "NONE" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED") : plan.compilation_status !== "READY_TO_APPROVE" ? off("AI_NATIVE_REASON_PLAN_INCOMPLETE") : {}),
    }),
    affordance({ action_id: "commands.reconcile", target_ref: command?.command_id ?? null, effect_class: "READ_AUTHORIZED", ...(command?.state === "OUTCOME_UNKNOWN" ? {} : off(command ? "AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE" : "AI_NATIVE_REASON_NO_COMMAND")) }),
    affordance({ action_id: "commands.retry_dispatch", target_ref: command?.command_id ?? null, effect_class: "APPROVE_DISPATCH", ...off("AI_NATIVE_REASON_NOT_IN_PHASE") }),
  ];
  if (command?.run_id) rows.push(affordance({ action_id: "navigation.resolve", target_ref: command.run_id, effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "run_progress", ref: command.run_id } }));
  if (options.batchOn !== false) {
    const approvalGate = axis === "REVOKED" ? off("AI_NATIVE_REASON_APPROVAL_REVOKED") : axis === "NONE" ? off("AI_NATIVE_REASON_NOT_IN_PHASE", "not approved yet") : axis !== "VALID" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED") : null;
    rows.push(
      affordance({ action_id: "experiments.steer", target_ref: plan.plan_revision_id, effect_class: "PREPARE_EXPERIMENT", ...(plan.compilation_status !== "READY_TO_APPROVE" || notStarted === 0 ? off("AI_NATIVE_REASON_STEER_NOT_APPLICABLE") : {}) }),
      affordance({ action_id: "experiments.review_remaining", target_ref: plan.plan_revision_id, effect_class: "PREPARE_EXPERIMENT", approval_requirement: "NEW_APPROVAL_BEFORE_DISPATCH", ...(approval === null ? off("AI_NATIVE_REASON_NOT_IN_PHASE") : notStarted === 0 ? off("AI_NATIVE_REASON_NOTHING_REMAINING") : {}) }),
      affordance({
        action_id: "experiments.dispatch_remaining",
        target_ref: plan.plan_revision_id,
        effect_class: "APPROVE_DISPATCH",
        ...(approvalGate ?? (paused ? off("AI_NATIVE_REASON_DISPATCH_PAUSED") : dispatchable === 0 ? off("AI_NATIVE_REASON_NOTHING_REMAINING") : inFlight ? off("AI_NATIVE_REASON_PACING_RUN_ACTIVE") : {})),
      }),
      affordance({ action_id: "experiments.pause_dispatch", target_ref: plan.experiment_id, effect_class: "TASK_CONTROL", approval_requirement: "CONFIRMATION", ...(paused ? off("AI_NATIVE_REASON_DISPATCH_PAUSED") : axis !== "VALID" ? off("AI_NATIVE_REASON_NOT_IN_PHASE") : {}) }),
      affordance({ action_id: "experiments.resume_dispatch", target_ref: plan.experiment_id, effect_class: "TASK_CONTROL", approval_requirement: "CONFIRMATION", ...(paused ? {} : off("AI_NATIVE_REASON_NOT_PAUSED")) }),
      affordance({ action_id: "approvals.revoke", target_ref: approval?.approval_id ?? null, effect_class: "APPROVE_DISPATCH", approval_requirement: "CONFIRMATION", ...(approval === null ? off("AI_NATIVE_REASON_NOT_IN_PHASE") : axis === "REVOKED" ? off("AI_NATIVE_REASON_APPROVAL_REVOKED") : axis !== "VALID" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED") : {}) }),
    );
  }
  if (options.cancel !== null) {
    rows.push(
      affordance({
        action_id: "research.cancel_run",
        target_ref: command?.command_id ?? null,
        effect_class: "RUN_CONTROL",
        approval_requirement: "CONFIRMATION",
        ...off("AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE", "cancel run · NOT_AVAILABLE · Run Progress only"),
        ...(options.cancel ?? {}),
      }),
    );
  }
  const actions = rows.map((row) => ({ ...row, ...(options.patch?.[row.action_id] ?? {}) }));
  return {
    ...base,
    selected: { ...base.selected, task_id: TID, experiment_id: plan.experiment_id, plan_revision_id: plan.plan_revision_id, ...(nodeId ? { node_id: nodeId } : {}), selection_source: options.explicit ? "EXPLICIT" : "LATEST_EXPERIMENT", selection_absence: null },
    axes: {
      ...base.axes,
      task: "RUNNING",
      approval: axis,
      plan: { experiment_id: plan.experiment_id, plan_revision_id: plan.plan_revision_id, seq: plan.seq, compilation_status: plan.compilation_status, derived: "CURRENT" },
      node: node ? { node_id: node.node_id, state: node.state, command_id: command?.command_id ?? null } : null,
      run: runId ? { run_id: runId, link_verified: true, link_kind: command?.run_id ? "COMMAND" : "REUSE" } : null,
      evidence: runId ? "NOT_OBSERVED" : "UNBOUND",
      experiment: {
        experiment_id: plan.experiment_id,
        counts: detail.counts ?? { planned_nodes: nodes.length, reused_nodes: 0, admitted_new_runs: 0, not_started_nodes: 0, skipped_nodes: 0 },
        probe_allowance: detail.probe_allowance,
        runtime: plan.runtime,
        ...(detail.run_budget ? { run_budget: detail.run_budget } : {}),
        ...(detail.dispatch_control ? { dispatch_control: detail.dispatch_control } : {}),
        task_state: detail.task_state ?? null,
        task_reason_code: detail.task_reason_code ?? null,
      },
    },
    available_actions: actions,
    pending_attention: (detail.attention ?? []).length > 0 ? [{ kind: "EXPERIMENT", ref: plan.experiment_id }] : [],
  };
}

// S10-A1 (C1 leftover, F9-01): routes 12, 13 and 15 read the S10-C1 samples (`experiments/samples/dispatch/*.json`,
// generated from the S6-B2 services) and rebase only the ids onto this screen's fixture; no body is built from zod any more.
const S10_DISPATCH_SAMPLES = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native", "experiments", "samples", "dispatch");

/** One operation's response of one C1 dispatch sample, verbatim (a fresh copy per call). */
export function s10DispatchSample<T>(sample: string, operationId: string): T {
  const doc = JSON.parse(readFileSync(join(S10_DISPATCH_SAMPLES, `${sample}.json`), "utf8")) as { responses: Record<string, unknown> };
  const body = doc.responses[operationId];
  if (body === undefined) throw new Error(`dispatch sample ${sample} has no ${operationId}`);
  return body as T;
}

/** Route 12's answer for one node: the `route12-accepted` sample, rebased on this approval, command and plan. */
export function s6DispatchResult(approval: AiNativeApproval, command: AiNativeCommandSummary, plan: AiNativePlanRevision): AiNativeDispatchRemainingResult {
  const sample = s10DispatchSample<AiNativeDispatchRemainingResult>("route12-accepted", "aiNativeExperimentDispatchRemainingV1");
  return {
    ...sample,
    approval,
    command,
    pacing: { ...sample.pacing, experiment_id: plan.experiment_id, plan_revision_id: plan.plan_revision_id, node_id: command.node_id, at_utc_ms: command.updated_at_utc_ms },
    replayed: false,
  };
}

/** Route 13's resume answer: the `route13-resume` sample (effective ACTIVE, nothing dispatched), rebased on the paused receipt. */
export function s6ResumeReceipt(paused: AiNativeControlReceipt, approvalAxis: AiNativeApproval["effective"]): AiNativeControlReceipt {
  const sample = s10DispatchSample<AiNativeControlReceipt>("route13-resume", "aiNativeExperimentControlV1");
  return {
    ...sample,
    control: { ...sample.control, experiment_id: paused.control.experiment_id, seq: paused.control.seq + 1, actor_user_id: paused.control.actor_user_id, at_utc_ms: paused.control.at_utc_ms + 1000 },
    in_flight: [],
    checks: { ...sample.checks, approval: approvalAxis, unresolved_command_ids: [] } as AiNativeControlReceipt["checks"],
    replayed: false,
  };
}

/** Route 15's answer: the `route15-accepted` sample (the upstream cancel body verbatim), rebased on this command. */
export function s6CancelReceipt(command: AiNativeCommandSummary): AiNativeRunCancelReceipt {
  const sample = s10DispatchSample<AiNativeRunCancelReceipt>("route15-accepted", "aiNativeCommandRunCancelV1");
  return {
    ...sample,
    command_id: command.command_id,
    run_id: command.run_id ?? sample.run_id,
    upstream: { ...sample.upstream, run_id: command.run_id ?? sample.run_id },
    command,
    replayed: false,
  };
}
// end S10-A1
// end S6-A1

// S7-A2
import type {
  ActionReasonCode,
  AiNativeDecision as S7Decision,
  AiNativeObservation as S7Observation,
  AiNativeReadout,
  AiNativeReviewAttempt,
  AiNativeReviewState,
} from "../api/types";

const S7_SAMPLES = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native", "memory", "samples");

/** One operation's response of one S7-B1 memory sample, verbatim (a fresh copy per call). */
export function s7Sample<T>(sample: string, operationId: string): T {
  const doc = JSON.parse(readFileSync(join(S7_SAMPLES, `${sample}.json`), "utf8")) as { responses: Record<string, unknown> };
  const body = doc.responses[operationId];
  if (body === undefined) throw new Error(`sample ${sample} has no ${operationId}`);
  return body as T;
}

/** The refusal a memory sample carries (status + body), verbatim. */
export function s7ErrorSample(sample: string): { status: number; body: unknown } {
  const doc = JSON.parse(readFileSync(join(S7_SAMPLES, `${sample}.json`), "utf8")) as { error?: { status: number; body: unknown } };
  if (!doc.error) throw new Error(`sample ${sample} has no error`);
  return doc.error;
}

/** The actor and alpha of the B1 memory samples. */
export const S7_ACTOR = "usr_memory_a";
export const S7_ALPHA = "a-memory";
export const S7_RETRACTABLE_OBS = "obs_i2dpnspo3xm4sbdw4hkp";
export const S7_ASSESSMENT = "asm_addwnfvuqp75335y6aql";
export const S7_REGISTERED = "av_a_memory_1_2_0";

export type S7View = "pending" | "available" | "recover" | "stale" | "not-requested" | "probe" | "no-experiment";

/** The S7 snapshot rows as B1's memory axis builds them (`memory.axis.ts`), with the reasons a view needs. */
export function s7Actions(options: { review?: ActionReasonCode; registered?: string | null; decision?: string | null; prepare?: boolean; assessment?: ActionReasonCode | null } = {}): ActionAffordance[] {
  const row = (action_id: ActionAffordance["action_id"], reason: ActionReasonCode, target: string | null, patch: Partial<ActionAffordance> = {}) =>
    affordance({ action_id, target_ref: target, enabled: reason === "AI_NATIVE_REASON_NONE", reason_code: reason, effect_class: "PROPOSE_CHANGE", ...patch });
  const review = options.review ?? "AI_NATIVE_REASON_NONE";
  const registered = options.registered === undefined ? null : options.registered;
  return [
    affordance(),
    affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" }),
    row("reviews.request", review, "xpt_i2y4daxjdm6jvxbaik3o", { effect_class: "ANALYZE_BOUNDED", cost_summary: "one model turn · no QuantBT run" }),
    row("observations.create", "AI_NATIVE_REASON_NONE", S7_ALPHA),
    row("decisions.create", "AI_NATIVE_REASON_NONE", S7_ALPHA),
    // S12-P10 (A2 §9.8): the person's assessment row; `assessment: null` leaves it out (an older server).
    ...(options.assessment === null ? [] : [row("assessments.create", options.assessment ?? "AI_NATIVE_REASON_NONE", S7_ALPHA)]),
    row("decisions.accept", options.decision ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_DECISION_NOT_PROPOSED", options.decision ?? null, { effect_class: "ACCEPT_DECISION", approval_requirement: "CONFIRMATION" }),
    row("decisions.reject", options.decision ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_DECISION_NOT_PROPOSED", options.decision ?? null, { effect_class: "ACCEPT_DECISION", approval_requirement: "CONFIRMATION" }),
    row("records.retract", "AI_NATIVE_REASON_NONE", null, { effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" }),
    row("capsules.prepare_export", "AI_NATIVE_REASON_FLAG_OFF", S7_ALPHA, { effect_class: "EXPORT_NEW_PROVIDER", approval_requirement: "CONFIRMATION" }),
    row("drafts.create", registered ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_NO_REGISTERED_VERSION", registered, {
      effect_class: "APPLY_WORKSPACE",
      navigation_target: { target_key: "ai_native_next", ref: S7_ALPHA },
    }),
    ...(options.prepare === false ? [] : [affordance({ action_id: "experiments.prepare", target_ref: "xpt_i2y4daxjdm6jvxbaik3o", effect_class: "PREPARE_EXPERIMENT" })]),
  ];
}

/** The readout of a view: the B1 samples verbatim, the review / scope variants derived from them. */
export function s7Readout(view: S7View): AiNativeReadout {
  const available = () => s7Sample<AiNativeReadout>("readout-available", "aiNativeReadoutGetV1");
  switch (view) {
    case "pending":
      return s7Sample<AiNativeReadout>("readout-pending", "aiNativeReadoutGetV1");
    case "available":
      return available();
    case "recover":
      return s7Sample<AiNativeReadout>("readout-batch-recover", "aiNativeReadoutGetV1");
    case "stale": {
      const base = available();
      return { ...base, review: { ...base.review, state: "STALE", state_reason_code: "EVIDENCE_REVISION_CHANGED", stale_reason: "EVIDENCE_REVISION_CHANGED" } };
    }
    case "not-requested": {
      const base = available();
      return { ...base, review: { state: "NOT_REQUESTED", review_id: null, ordinal: null, state_reason_code: null, stale_reason: null, budget: { used: 0, limit: 3 }, output: null } };
    }
    case "probe": {
      const base = available();
      return {
        ...base,
        scope: { experiment_id: "xpt_i2y4daxjdm6jvxbaik3o", plan_revision_id: "pl_kldbjlzhijecy3rrvhc3", node_id: null, run_ids: [RUN_A], lane: "HISTORICAL" },
        question: { absence: "NOT_RECORDED" },
        ran: {
          counts: null,
          nodes: [{ node_id: "nod_24h7mw7qi2mttnzl3aro", node_key: "probe", label: null, disposition: "EXECUTE", state: "ADMITTED", run_id: RUN_A, link_kind: "NEW" }],
          runs: [{ run_id: RUN_A, link_kind: "NEW", node_keys: ["probe"] }],
        },
        sourced: [],
        comparisons: { absence: "SINGLE_NODE_NO_COMPARATOR" },
        limits: ["FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM", "ONE_TRIAL_PER_NODE", "EVIDENCE_PENDING"],
        review: { state: "WAITING_EVIDENCE", review_id: null, ordinal: null, state_reason_code: "EVIDENCE_PENDING", stale_reason: null, budget: { used: 0, limit: 3 }, output: null },
      };
    }
    case "no-experiment": {
      const base = available();
      return {
        ...base,
        scope: { experiment_id: null, plan_revision_id: null, node_id: null, run_ids: [RUN_A], lane: null },
        selection_source: "PINNED_RUN",
        question: { absence: "NOT_RECORDED" },
        ran: { absence: "NO_EXPERIMENT", run_ids: [RUN_A] },
        sourced: [],
        comparisons: { absence: "NO_EXPERIMENT" },
        diagnosis: [],
        limits: [],
        review: { state: "NOT_REQUESTED", review_id: null, ordinal: null, state_reason_code: null, stale_reason: null, budget: { used: 0, limit: 3 }, output: null },
      };
    }
  }
}

/** The B1 profile sample (a STRENGTH with a checked value, a retracted LIMIT) plus the review's assessment and the decision samples. */
export function s7Profile(extra: { decisions?: S7Decision[]; observations?: S7Observation[]; assessments?: AiNativeAssessment[] } = {}): AiNativeAlphaProfile {
  const base = s7Sample<AiNativeAlphaProfile>("profile-retracted-strength", "aiNativeProfileGetV1");
  return {
    ...base,
    observations: [...(extra.observations ?? []), ...base.observations],
    assessments: [
      ...(extra.assessments ?? []), // S12-P10
      assessment({ record_id: S7_ASSESSMENT, workspace_id: base.workspace_id, alpha_id: S7_ALPHA, rivals: ["entry filter not varied"], observation_ids: ["obs_xgs25vkchk2i4ml4unpd"], author: { actor_user_id: S7_ACTOR, source: "AGENT" } }),
    ],
    decisions: extra.decisions ?? [],
  };
}

/** A review attempt (S7-2) of the readout's scope in a given state, from the stale sample. */
export function s7Attempt(state: AiNativeReviewState, reviewId: string): AiNativeReviewAttempt {
  const base = s7Sample<AiNativeReviewAttempt>("review-attempt-stale", "aiNativeReviewGetV1");
  const output = state === "READY" || state === "STALE" ? base.output : null;
  return { ...base, review_id: reviewId, state, state_reason_code: state === "STALE" ? "EVIDENCE_REVISION_CHANGED" : null, output };
}

/** One S7 view: the S2 `available` session (run + receipts) bound to the memory alpha, the S7 rows, the readout and the profile. */
export function s7Fixture(view: S7View, options: { review?: ActionReasonCode; registered?: string | null; profile?: AiNativeAlphaProfile; assessment?: ActionReasonCode | null } = {}): ReadFixture & { readout: AiNativeReadout } {
  const base = readFixture("available");
  const readout = s7Readout(view);
  const review = options.review ?? (readout.review.state === "WAITING_EVIDENCE" ? "AI_NATIVE_REASON_EVIDENCE_NOT_READY" : "AI_NATIVE_REASON_NONE");
  return {
    ...base,
    snapshot: snapshot({
      ...base.snapshot,
      context: { ...base.snapshot.context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }, { ref_kind: "ALPHA", ref: S7_ALPHA }] },
      axes: { ...base.snapshot.axes, review: readout.review.state },
      available_actions: s7Actions({ review, registered: options.registered, assessment: options.assessment }),
      ...(view === "recover" ? { pending_attention: [{ kind: "PROVIDER_FAILED", ref: AGENT_TRN }] } : {}),
    }),
    profile: options.profile ?? s7Profile(),
    readout,
  };
}
// end S7-A2

/* ------------------------------------------------------- S7-A1 · 06 Next
 *
 * Screen 06 Next version: the B1 memory samples (lineage, decision proposed /
 * rejected / accept conflict, capsule receipt, compaction page) read
 * verbatim, plus a child draft of the memory alpha built from the S4
 * fixtures (head = the S4 candidate bytes, origin = the registered parent)
 * and the session snapshot that offers its actions.
 */
// S7-A1
import type {
  AiNativeCapsuleExportReceipt as S7CapsuleReceipt,
  AiNativeCompactionPage as S7CompactionPage,
  AiNativeDecisionAcceptResult as S7AcceptResult,
  AiNativeDraftRevisionListPage as S7RevisionList,
  AiNativeResearchLineage as S7Lineage,
} from "../api/types";

export const S7_PARENT = "av_a-memory_1_1_0";
export const S7_CHILD_VERSION = "av_a-memory_1_2_0";
export const S7_PROFILE_REVISION = "prv_nextaaaaaaaaaaaaaaaa";
export const S7_PROFILE_REVISION_NEXT = "prv_nextbbbbbbbbbbbbbbbb";
export const S7A1_DFT = `dft_${idBody(41)}`;

/** The child draft of the memory alpha: origin = the registered parent, head DR(2) with the candidate bytes. */
export function s7aDraft(options: { registered?: boolean } = {}): S4Draft {
  const head = revisionHeader({ revision_id: DR(2), seq: 2, kind: "SAVE", parent_revision_id: DR(1) }, S4_SOURCE_CANDIDATE);
  return draftDoc(head, {
    draft_id: S7A1_DFT,
    alpha_id: S7_ALPHA,
    origin: { kind: "REGISTERED_VERSION", alpha_version_id: S7_PARENT },
    registration: options.registered ? { state: "DRAFT", alpha_version_id: S7_CHILD_VERSION, registration_id: R3_REG } : { state: "NOT_REGISTERED", alpha_version_id: null, registration_id: null },
  });
}

/** The child's revision headers, newest first: DR(2) (candidate) on DR(1) (the parent's bytes, seq 1). */
export function s7aRevisions(): S7RevisionList {
  return {
    schema_version: "ai_native.draft_revision_list.v1",
    draft_id: S7A1_DFT,
    head_revision_id: DR(2),
    items: [revisionHeader({ revision_id: DR(2), seq: 2, kind: "SAVE", parent_revision_id: DR(1) }, S4_SOURCE_CANDIDATE), revisionHeader({ revision_id: DR(1), seq: 1 }, S4_SOURCE_BASE)],
    as_of_utc_ms: 1760000400000,
    complete: true,
    continuation: null,
    etag: '"revs-2"',
  };
}

export const s7aValidation = () => r3Validation("PASS", { draft_id: S7A1_DFT, revision_id: DR(2) });
export const s7aRegistration = () => r3Registration({ draft_id: S7A1_DFT, alpha_id: S7_ALPHA, alpha_version_id: S7_CHILD_VERSION, version_label: "1.1.0" });
export const s7aLineage = () => s7Sample<S7Lineage>("lineage-child", "aiNativeResearchLineageGetV1");
export const s7aCompactions = () => s7Sample<S7CompactionPage>("compaction-page", "aiNativeCompactionListV1");
export const s7aCapsule = () => s7Sample<S7CapsuleReceipt>("capsule-export-receipt", "aiNativeCapsuleExportCreateV1");
export const s7aProposed = () => s7Sample<S7Decision>("decision-proposed-pending", "aiNativeDecisionCreateV1");

/** The accept receipt of a proposal: ACCEPTED by the actor at the next profile revision. */
export function s7aAccepted(decision: S7Decision, revision = S7_PROFILE_REVISION_NEXT): S7AcceptResult {
  return {
    schema_version: "ai_native.decision_accept.v1",
    decision: { ...decision, state: "ACCEPTED", accepted_by: { actor_user_id: S7_ACTOR, source: "USER" }, accepted_at_utc_ms: 1791000005000, profile_revision: revision, would_supersede_decision_id: null },
    profile_revision: revision,
  };
}

/**
 * The 06 snapshot: the memory alpha pinned (no run unless asked), the child
 * draft as the session draft (unless `draft: false`), the S7 rows with the
 * accept / reject target, register PASS on the validation, prepare and
 * capsules as asked.
 */
export function s7aSnapshot(options: { draft?: boolean; registered?: boolean; decision?: string | null; capsules?: boolean; run?: boolean; memory?: boolean; prepare?: boolean; alpha?: string } = {}): SessionSnapshot {
  const withDraft = options.draft !== false;
  const memory = options.memory !== false;
  const rows = memory
    ? s7Actions({ registered: S7_PARENT, decision: options.decision ?? null, prepare: options.prepare }).map((row) =>
        row.action_id === "capsules.prepare_export" && options.capsules ? { ...row, enabled: true, reason_code: "AI_NATIVE_REASON_NONE" as const } : row,
      )
    : [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" }), ...(options.prepare === false ? [] : [affordance({ action_id: "experiments.prepare", target_ref: null, effect_class: "PREPARE_EXPERIMENT" })])];
  const register = !withDraft
    ? []
    : options.registered
      ? [affordance({ action_id: "alpha.register_draft", target_ref: null, enabled: false, reason_code: "AI_NATIVE_REASON_HEAD_REGISTERED", effect_class: "REGISTER_DRAFT", approval_requirement: "CONFIRMATION" })]
      : [affordance({ action_id: "alpha.register_draft", target_ref: R3_VAL(1), effect_class: "REGISTER_DRAFT", approval_requirement: "CONFIRMATION" })];
  const draft = s7aDraft({ registered: options.registered });
  return snapshot({
    context: {
      ...snapshot().context,
      mode: "BUILD",
      pinned_refs: [{ ref_kind: "ALPHA", ref: options.alpha ?? S7_ALPHA }, ...(options.run ? [{ ref_kind: "RUN" as const, ref: RUN_A }] : [])],
    },
    axes: {
      ...snapshot().axes,
      draft_validation: "PASS",
      ...(withDraft
        ? {
            draft: {
              draft_id: draft.draft_id,
              head_revision_id: draft.head.revision_id,
              head_seq: draft.head.seq,
              head_digest: draft.head.source_digest,
              registration: options.registered ? { state: "DRAFT", alpha_version_id: S7_CHILD_VERSION } : { state: "NOT_REGISTERED", alpha_version_id: null },
            },
          }
        : {}),
    },
    available_actions: [...rows, ...register],
  });
}
// end S7-A1
