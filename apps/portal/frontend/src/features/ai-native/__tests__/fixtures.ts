/**
 * Test-only payloads shaped by the generated contract types. Never imported by
 * product code (the boundary test checks that).
 */
import { createHash } from "node:crypto";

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

/**
 * An evidence card as the gateway persists it on `tool.call.completed` (S1B_COMMON DX-64).
 * `revision` and `etag` are readable placeholders below the contract regexes
 * (`p13r1_<64 hex>`, `W/"p13h1_<64 hex>"`, session.contract.ts lines 370-371);
 * wave-1 tests assert these exact strings, so they stay.
 */
export function evidenceCard(patch: Partial<AiNativeEvidenceCard> = {}): AiNativeEvidenceCard {
  return {
    kind: "EVIDENCE",
    source_kind: "REAL",
    run_id: RUN_A,
    workspace_id: "ws1",
    revision: "p13h1_0001",
    etag: "\"ev-1\"",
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
