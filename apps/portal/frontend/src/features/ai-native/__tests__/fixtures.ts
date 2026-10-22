/**
 * Test-only payloads shaped by the generated contract types. Never imported by
 * product code (the boundary test checks that).
 */
import type {
  ActionAffordance,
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
