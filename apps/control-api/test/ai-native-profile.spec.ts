/**
 * S2-B3 · Alpha Research Profile records, decisions and the exposure ledger
 * without a database (S2_W2_COMMON frozen contract, V11 §17.3–§17.6).
 *
 * Proves: the zod schemas and the OpenAPI components agree (keys, required,
 * enums, verdicts on valid and rejected samples); an unsourced PRESENT value,
 * an unresolvable ref and a SUPPORTED assessment without a PRESENT observation
 * are refused typed (422) and store nothing; a stale expected profile revision
 * is a 409 with a merge view, never last-write-wins; accepting moves the
 * profile to a new revision and supersedes the previous acceptance by a new
 * state row; missing, foreign and denied resources share one neutral 404;
 * pages are bounded with an honest complete / continuation; the exposure
 * policy is conservative; and the gateway writes one exposure row in the
 * transaction that persists a `tool.call.completed` card (DX-81).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import { sha256 } from "../src/auth/argon";
import { CSRF_COOKIE, CSRF_HEADER } from "../src/auth/cookies";
import type { ControlApiConfig } from "../src/config";
import { AiNativeProfileController, AiNativeProfileErrorFilter } from "../src/ai-native/profile/profile.controller";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { FixtureEvidenceReader } from "../src/ai-native/context/evidence-reader";
import { makeReadReceipt } from "../src/ai-native/context/readers/receipt";
import { AI_NATIVE_RUN_SPEC_READER } from "../src/ai-native/context/readers/run-spec";
import { DenyListRefAccess } from "../src/ai-native/context/ref-access";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import type { ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import {
  AiNativeExposureService,
  decodeExposureCursor,
  exposureFieldsOfCard,
  exposurePolicy,
  exposureRowsFor,
} from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AiNativeProfileConcurrentWrite, type AiNativeProfileTx } from "../src/ai-native/profile/profile.repository";
import {
  AiNativeProfileConflict,
  AiNativeProfileService,
  decodeProfileCursor,
  latestDecisionState,
  PROFILE_PAGE_LIMIT,
} from "../src/ai-native/profile/profile.service";
import * as contract from "../src/ai-native/session.contract";
import type {
  AiNativeContextRef,
  AiNativeEvent,
  AiNativeEvidenceCard,
  AiNativeObservationCreateRequest,
  AiNativeReadReceipt,
} from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { EventRow, ExposureRow } from "../src/ai-native/session.store";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const WS = "ws_profile_a";
const OTHER_WS = "ws_profile_b";
const USER = "usr_profile_a";
const OTHER_USER = "usr_profile_b";
const ALPHA = "alpha-demo";
const OTHER_ALPHA = "alpha-other";
const RUN = "rrun_0a05000000000000000000000000beef";
const SESSION = "ses_aaaaaaaaaaaaaaaaaaaa";
const FOREIGN_SESSION = "ses_bbbbbbbbbbbbbbbbbbbb";
const id = (prefix: string, tail = "abcdefghijklmnopqrst") => `${prefix}_${tail}`;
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

const receiptRef = (readAt: number | null = 1_790_500_000_000) => ({
  operation_id: "researchEvidenceHubGetV1",
  ref: { run_id: RUN, lane: "HISTORICAL" as const, revision: `p13r1_${"d".repeat(64)}` },
  receipt_read_at_utc_ms: readAt,
});
const scope = { lane: "HISTORICAL" as const, window: "w1", fold: null };
const present = { state: "PRESENT" as const, metric_id: "sharpe", value_decimal: "1.2300", unit: "ratio", evidence_ref: `ev_${RUN}` };
const pending = { state: "PENDING" as const, metric_id: "sharpe", native_reason_code: "PENDING_RUN_EVIDENCE", source_ref: `ev_${RUN}` };

function observationRequest(patch: Partial<AiNativeObservationCreateRequest> = {}): AiNativeObservationCreateRequest {
  return {
    alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "w1 Sharpe is the published value", value: present,
    method: "read from the Evidence Hub", scope, refs: [receiptRef()], ...patch,
  };
}

function harness(refAccess?: DenyListRefAccess) {
  const store = new AiNativeProfileMemoryStore();
  store.addMember(WS, USER);
  store.addMember(OTHER_WS, OTHER_USER);
  store.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER, pinned_refs: [{ ref_kind: "RUN", ref: RUN }, { ref_kind: "ALPHA", ref: ALPHA }] });
  store.addSession({ session_id: FOREIGN_SESSION, workspace_id: OTHER_WS, owner_user_id: OTHER_USER });
  const service = new AiNativeProfileService(store, new StepClock(), refAccess);
  return { store, service };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

function objectOf(schema: z.ZodTypeAny): z.AnyZodObject {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  if (!(current instanceof z.ZodObject)) throw new Error("not a zod object");
  return current;
}

// ---------------------------------------------------------------- samples

const author = { actor_user_id: USER, source: "USER" };
const observation = {
  kind: "OBSERVATION", record_id: id("obs"), workspace_id: WS, alpha_id: ALPHA, run_id: RUN, session_id: SESSION,
  assertion: "w1 Sharpe is the published value", value: present, method: null, scope, refs: [receiptRef()], author,
  review_status: "RECORDED", created_at_utc_ms: 1_790_600_000_001,
};
const assessment = {
  kind: "ASSESSMENT", record_id: id("asm"), workspace_id: WS, alpha_id: ALPHA, hypothesis: "the edge is the gate timing",
  rivals: ["entry timing"], observation_ids: [id("obs")], evidence_status: "SUPPORTED_IN_SCOPE", review_status: "RECORDED",
  reasoning_summary: "w1 and w2 agree in scope", scope, refs: [], author, created_at_utc_ms: 1_790_600_000_002,
};
const proposedDecision = {
  kind: "DECISION", record_id: id("dcn"), workspace_id: WS, alpha_id: ALPHA, decision: "CONTINUE", rationale: "keep testing w3",
  refs: [], assessment_ids: [id("asm")], state: "PROPOSED", proposed_by: author, accepted_by: null, accepted_at_utc_ms: null,
  profile_revision: null, created_at_utc_ms: 1_790_600_000_003,
};
const acceptedDecision = { ...proposedDecision, state: "ACCEPTED", accepted_by: author, accepted_at_utc_ms: 1_790_600_000_009, profile_revision: id("prv") };
const exposure = {
  exposure_id: id("exp"), workspace_id: WS, session_id: SESSION, task_id: id("tsk"), turn_id: id("trn"), tool_call_id: "tc_evidence_01",
  channel: "TOOL", operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL", ref: { run_id: RUN },
  complete: true, truncated: false, lane_state: null, delivered_at_utc_ms: 1_790_600_000_010, policy: "EXPOSED",
};
const profile = {
  schema_version: "ai_native.alpha_profile.v1", workspace_id: WS, alpha_id: ALPHA, profile_revision: id("prv"),
  observations: [observation], assessments: [assessment], decisions: [acceptedDecision], exposures: [exposure],
  as_of_utc_ms: 1_790_600_000_011, complete: true, continuation: null, etag: "\"an-profile-1\"",
};
const exposurePage = {
  schema_version: "ai_native.exposure_page.v1", session_id: SESSION, items: [exposure], as_of_utc_ms: 1, complete: false, continuation: "cur_2", etag: "\"e\"",
};
const conflict = {
  error: { code: "PROFILE_REVISION_CONFLICT", message: "moved" }, request_id: "req-1", current_profile_revision: id("prv"),
  merge_view: { accepted_since: [acceptedDecision] },
};

const SAMPLES: [component: string, schema: z.ZodTypeAny, sample: unknown][] = [
  ["AiNativeProfileRef", contract.AiNativeProfileRefSchema, receiptRef()],
  ["AiNativeProfileRef", contract.AiNativeProfileRefSchema, { operation_id: "researchAlphaImportListV1", ref: { alpha_id: ALPHA }, receipt_read_at_utc_ms: null }],
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, present],
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, { ...present, value_decimal: "0" }],
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, pending],
  ["AiNativeObservation", contract.AiNativeObservationSchema, observation],
  ["AiNativeObservation", contract.AiNativeObservationSchema, { ...observation, value: null, run_id: null, session_id: null, method: "manual" }],
  ["AiNativeAssessment", contract.AiNativeAssessmentSchema, assessment],
  ["AiNativeDecision", contract.AiNativeDecisionSchema, proposedDecision],
  ["AiNativeDecision", contract.AiNativeDecisionSchema, acceptedDecision],
  ["AiNativeDecision", contract.AiNativeDecisionSchema, { ...acceptedDecision, state: "SUPERSEDED" }],
  ["AiNativeExposure", contract.AiNativeExposureSchema, exposure],
  ["AiNativeExposure", contract.AiNativeExposureSchema, { ...exposure, complete: false, lane_state: "PENDING_RETENTION", policy: "EXPOSURE_REQUIRES_REVIEW" }],
  ["AiNativeAlphaProfile", contract.AiNativeAlphaProfileSchema, profile],
  ["AiNativeAlphaProfile", contract.AiNativeAlphaProfileSchema, { ...profile, profile_revision: null, decisions: [], complete: false, continuation: "c2" }],
  ["AiNativeExposurePage", contract.AiNativeExposurePageSchema, exposurePage],
  ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema, observationRequest()],
  ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema, { ...observationRequest(), idempotency_key: "save-lesson-0001" }],
  ["AiNativeAssessmentCreateRequest", contract.AiNativeAssessmentCreateRequestSchema, {
    alpha_id: ALPHA, hypothesis: "h", rivals: [], observation_ids: [id("obs")], evidence_status: "PENDING", reasoning_summary: "r", scope, refs: [],
  }],
  ["AiNativeDecisionCreateRequest", contract.AiNativeDecisionCreateRequestSchema, { alpha_id: ALPHA, decision: "PAUSE", rationale: "r", refs: [], assessment_ids: [] }],
  ["AiNativeDecisionAcceptRequest", contract.AiNativeDecisionAcceptRequestSchema, { expected_profile_revision: null }],
  ["AiNativeDecisionAcceptResult", contract.AiNativeDecisionAcceptResultSchema, { schema_version: "ai_native.decision_accept.v1", decision: acceptedDecision, profile_revision: id("prv") }],
  ["AiNativeProfileConflictError", contract.AiNativeProfileConflictErrorSchema, conflict],
  ["AiNativeProfileConflictError", contract.AiNativeProfileConflictErrorSchema, { error: { code: "DECISION_NOT_PROPOSED", message: "m" }, request_id: "req-2" }],
];

const REJECTED: [component: string, schema: z.ZodTypeAny, sample: unknown][] = [
  // C06: a number is never a value, a PENDING value carries no value, a decimal string is a decimal.
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, { ...present, value_decimal: 1.23 }],
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, { ...present, value_decimal: "1,23" }],
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, { ...pending, value_decimal: "0" }],
  ["AiNativeEvidenceValue", contract.AiNativeEvidenceValueSchema, { ...present, state: "ZERO" }],
  ["AiNativeObservation", contract.AiNativeObservationSchema, { ...observation, refs: [] }],
  ["AiNativeObservation", contract.AiNativeObservationSchema, { ...observation, record_id: id("asm") }],
  ["AiNativeObservation", contract.AiNativeObservationSchema, { ...observation, review_status: "APPROVED" }],
  ["AiNativeAssessment", contract.AiNativeAssessmentSchema, { ...assessment, evidence_status: "SUPPORTED" }],
  ["AiNativeAssessment", contract.AiNativeAssessmentSchema, { ...assessment, observation_ids: [] }],
  ["AiNativeDecision", contract.AiNativeDecisionSchema, { ...proposedDecision, accepted_by: author }],
  ["AiNativeDecision", contract.AiNativeDecisionSchema, { ...acceptedDecision, profile_revision: null }],
  ["AiNativeDecision", contract.AiNativeDecisionSchema, { ...proposedDecision, decision: "CERTIFY" }],
  ["AiNativeExposure", contract.AiNativeExposureSchema, { ...exposure, complete: false }],
  ["AiNativeExposure", contract.AiNativeExposureSchema, { ...exposure, truncated: true }],
  ["AiNativeExposure", contract.AiNativeExposureSchema, { ...exposure, policy: "EXPOSURE_REQUIRES_REVIEW", lane_state: "MAYBE" }],
  ["AiNativeAlphaProfile", contract.AiNativeAlphaProfileSchema, { ...profile, continuation: "c2" }],
  ["AiNativeExposurePage", contract.AiNativeExposurePageSchema, { ...exposurePage, complete: true }],
  // The browser never names the author, review status, record id or decision state.
  ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema, { ...observationRequest(), author }],
  ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema, { ...observationRequest(), review_status: "RECORDED" }],
  ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema, { ...observationRequest(), record_id: id("obs") }],
  ["AiNativeDecisionCreateRequest", contract.AiNativeDecisionCreateRequestSchema, { alpha_id: ALPHA, decision: "PAUSE", rationale: "r", refs: [], assessment_ids: [], state: "ACCEPTED" }],
  ["AiNativeDecisionAcceptRequest", contract.AiNativeDecisionAcceptRequestSchema, {}],
  ["AiNativeProfileConflictError", contract.AiNativeProfileConflictErrorSchema, { error: { code: "PROFILE_REVISION_CONFLICT", message: "m" }, request_id: "r" }],
  ["AiNativeProfileConflictError", contract.AiNativeProfileConflictErrorSchema, { ...conflict, error: { code: "DECISION_NOT_PROPOSED", message: "m" } }],
];

describe("S2-B3 contract · zod and OpenAPI agree", () => {
  it("gives the same verdict on valid and rejected samples", () => {
    for (const [component, schema, sample] of SAMPLES) {
      openApiValidator(DOCUMENT, component).assert(sample);
      const parsed = schema.safeParse(sample);
      expect(parsed.success, `${component}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
    }
    for (const [component, schema, sample] of REJECTED) {
      expect(openApiValidator(DOCUMENT, component).check(sample), `${component} openapi ${JSON.stringify(sample).slice(0, 120)}`).toBe(false);
      expect(schema.safeParse(sample).success, `${component} zod ${JSON.stringify(sample).slice(0, 120)}`).toBe(false);
    }
  });

  it("matches key for key and required for required", () => {
    const shapes: [string, z.ZodTypeAny][] = [
      ["AiNativeProfileRefTarget", contract.AiNativeProfileRefTargetSchema],
      ["AiNativeProfileRef", contract.AiNativeProfileRefSchema],
      ["AiNativeRecordScope", contract.AiNativeRecordScopeSchema],
      ["AiNativeRecordAuthor", contract.AiNativeRecordAuthorSchema],
      ["AiNativeObservation", contract.AiNativeObservationSchema],
      ["AiNativeAssessment", contract.AiNativeAssessmentSchema],
      ["AiNativeDecision", contract.AiNativeDecisionSchema],
      ["AiNativeExposure", contract.AiNativeExposureSchema],
      ["AiNativeAlphaProfile", contract.AiNativeAlphaProfileSchema],
      ["AiNativeExposurePage", contract.AiNativeExposurePageSchema],
      ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema],
      ["AiNativeAssessmentCreateRequest", contract.AiNativeAssessmentCreateRequestSchema],
      ["AiNativeDecisionCreateRequest", contract.AiNativeDecisionCreateRequestSchema],
      ["AiNativeDecisionAcceptRequest", contract.AiNativeDecisionAcceptRequestSchema],
      ["AiNativeDecisionAcceptResult", contract.AiNativeDecisionAcceptResultSchema],
      ["AiNativeProfileConflictError", contract.AiNativeProfileConflictErrorSchema],
    ];
    for (const [component, schema] of shapes) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      const required = Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([key]) => key).sort();
      expect([...(document.required ?? [])].sort(), component).toEqual(required);
    }
  });

  it("matches every new enum value for value, and names the frozen error codes", () => {
    const enums: [string, z.ZodEnum<[string, ...string[]]>][] = [
      ["RecordReviewStatus", contract.AiNativeRecordReviewStatusSchema],
      ["AssessmentEvidenceStatus", contract.AiNativeAssessmentEvidenceStatusSchema],
      ["DecisionKind", contract.AiNativeDecisionKindSchema],
      ["DecisionState", contract.AiNativeDecisionStateSchema],
      ["ExposureChannel", contract.AiNativeExposureChannelSchema],
      ["ExposurePolicy", contract.AiNativeExposurePolicySchema],
      ["AiNativeErrorCode", contract.AiNativeErrorCodeSchema],
    ];
    for (const [component, schema] of enums) expect(openapi.components.schemas[component].enum, component).toEqual(schema.options);
    for (const code of ["AI_NATIVE_NOT_READABLE", "PROFILE_REF_NOT_RESOLVABLE", "OBSERVATION_VALUE_UNSOURCED", "ASSESSMENT_EVIDENCE_INSUFFICIENT", "PROFILE_REVISION_CONFLICT", "DECISION_NOT_PROPOSED"]) {
      expect(contract.AI_NATIVE_ERROR_CODES).toContain(code);
    }
  });

  it("refuses an id of the wrong kind for every new id", () => {
    expect(contract.AiNativeObservationIdSchema.safeParse(id("obs")).success).toBe(true);
    expect(contract.AiNativeAssessmentIdSchema.safeParse(id("obs")).success).toBe(false);
    expect(contract.AiNativeDecisionIdSchema.safeParse(id("dcn")).success).toBe(true);
    expect(contract.AiNativeProfileRevisionIdSchema.safeParse(id("dcn")).success).toBe(false);
    expect(contract.AiNativeExposureIdSchema.safeParse(id("exp", "ABCDEFGHIJKLMNOPQRST")).success).toBe(false);
  });
});

describe("S2-B3 · observation guards", () => {
  it("records a user observation with the decimal string verbatim and the server-owned fields set by the server", async () => {
    const { store, service } = harness();
    const zero = await service.createObservation(actor, WS, observationRequest({ value: { ...present, value_decimal: "0" } }));
    const record = await service.createObservation(actor, WS, observationRequest({ session_id: SESSION }));
    expect(record).toMatchObject({ kind: "OBSERVATION", workspace_id: WS, alpha_id: ALPHA, review_status: "RECORDED", author: { actor_user_id: USER, source: "USER" } });
    expect(record.record_id).toMatch(/^obs_[a-z2-7]{20}$/);
    expect(record.value).toEqual(present);
    expect(typeof (record.value as { value_decimal: unknown }).value_decimal).toBe("string");
    expect((zero.value as { value_decimal: string }).value_decimal).toBe("0");
    expect(store.state.records.map((row) => row.record_id)).toEqual([zero.record_id, record.record_id]);
    expect(store.state.audit.map((row) => [row.operation_id, row.effect_class, row.outcome])).toEqual([
      ["aiNativeObservationCreateV1", "PROPOSE_CHANGE", "APPLIED"], ["aiNativeObservationCreateV1", "PROPOSE_CHANGE", "APPLIED"],
    ]);
  });

  it("blocks an unsourced number (OBSERVATION_VALUE_UNSOURCED) and stores nothing; a typed absence needs no receipt", async () => {
    const { store, service } = harness();
    const error = await rejection(service.createObservation(actor, WS, observationRequest({ refs: [receiptRef(null)] })));
    expect(error).toMatchObject({ code: "OBSERVATION_VALUE_UNSOURCED", status: 422 });
    expect(store.state.records).toEqual([]);
    const absent = await service.createObservation(actor, WS, observationRequest({ value: pending, refs: [receiptRef(null)] }));
    expect(absent.value).toEqual(pending);
  });

  it("refuses an unresolvable ref: nothing named, another alpha, a foreign session, or a run the ref-access port denies", async () => {
    const denied = new DenyListRefAccess([{ ref_kind: "RUN", ref: RUN }]);
    const cases: Array<[string, AiNativeObservationCreateRequest, DenyListRefAccess | undefined]> = [
      ["empty ref", observationRequest({ value: pending, refs: [{ operation_id: "researchRunLibraryListV1", ref: {}, receipt_read_at_utc_ms: null }] }), undefined],
      ["other alpha", observationRequest({ refs: [{ ...receiptRef(), ref: { alpha_id: OTHER_ALPHA } }] }), undefined],
      ["foreign session", observationRequest({ session_id: FOREIGN_SESSION }), undefined],
      ["denied run", observationRequest(), denied],
    ];
    for (const [label, request, access] of cases) {
      const { store, service } = harness(access);
      const error = await rejection(service.createObservation(actor, WS, request));
      expect(error, label).toMatchObject({ code: "PROFILE_REF_NOT_RESOLVABLE", status: 422 });
      expect(store.state.records, label).toEqual([]);
    }
    // A run pinned in the actor's own session resolves even where the port would deny it.
    const { service } = harness(denied);
    await expect(service.createObservation(actor, WS, observationRequest({ session_id: SESSION }))).resolves.toMatchObject({ session_id: SESSION });
  });

  it("replays an identical keyed write and refuses the same key with another body", async () => {
    const { store, service } = harness();
    const first = await service.createObservation(actor, WS, observationRequest({ idempotency_key: "save-lesson-0001" }));
    const again = await service.createObservation(actor, WS, observationRequest({ idempotency_key: "save-lesson-0001" }));
    expect(again).toEqual(first);
    expect(store.state.records).toHaveLength(1);
    expect(store.state.audit.map((row) => row.outcome)).toEqual(["APPLIED", "REPLAYED"]);
    const error = await rejection(service.createObservation(actor, WS, observationRequest({ idempotency_key: "save-lesson-0001", assertion: "other" })));
    expect(error).toMatchObject({ code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", status: 409 });
  });
});

describe("S2-B3 · assessment guard", () => {
  it("refuses SUPPORTED / CONTRADICTED without a PRESENT observation and accepts PENDING / INCONCLUSIVE", async () => {
    const { store, service } = harness();
    const absent = await service.createObservation(actor, WS, observationRequest({ value: pending, refs: [receiptRef(null)] }));
    const base = { alpha_id: ALPHA, hypothesis: "gate timing", rivals: ["entry timing"], observation_ids: [absent.record_id], reasoning_summary: "only pending evidence", scope, refs: [] };
    for (const evidence_status of ["SUPPORTED_IN_SCOPE", "CONTRADICTED_IN_SCOPE"] as const) {
      const error = await rejection(service.createAssessment(actor, WS, { ...base, evidence_status }));
      expect(error).toMatchObject({ code: "ASSESSMENT_EVIDENCE_INSUFFICIENT", status: 422 });
    }
    for (const evidence_status of ["PENDING", "INCONCLUSIVE"] as const) {
      await expect(service.createAssessment(actor, WS, { ...base, evidence_status })).resolves.toMatchObject({ evidence_status, review_status: "RECORDED" });
    }
    const sourced = await service.createObservation(actor, WS, observationRequest());
    await expect(service.createAssessment(actor, WS, { ...base, observation_ids: [absent.record_id, sourced.record_id], evidence_status: "SUPPORTED_IN_SCOPE" }))
      .resolves.toMatchObject({ evidence_status: "SUPPORTED_IN_SCOPE" });
    expect(store.state.records.filter((row) => row.kind === "ASSESSMENT")).toHaveLength(3);
  });

  it("refuses an observation of another alpha or one that does not exist", async () => {
    const { service } = harness();
    const other = await service.createObservation(actor, WS, observationRequest({ alpha_id: OTHER_ALPHA, refs: [{ ...receiptRef(), ref: { run_id: RUN } }] }));
    const base = { alpha_id: ALPHA, hypothesis: "h", rivals: [], reasoning_summary: "r", scope, refs: [], evidence_status: "PENDING" as const };
    for (const observation_ids of [[other.record_id], [id("obs", "zzzzzzzzzzzzzzzzzzzz")]]) {
      expect(await rejection(service.createAssessment(actor, WS, { ...base, observation_ids }))).toMatchObject({ code: "PROFILE_REF_NOT_RESOLVABLE", status: 422 });
    }
  });
});

describe("S2-B3 · decisions: expected revision, merge view, supersede", () => {
  async function seeded() {
    const h = harness();
    const decide = (decision: "CONTINUE" | "REVISE" | "PAUSE", rationale: string) =>
      h.service.createDecision(actor, WS, { alpha_id: ALPHA, decision, rationale, refs: [], assessment_ids: [] });
    return { ...h, decide };
  }

  it("creates PROPOSED, accepts against null, and a second accept against the stale revision is a 409 with the merge view", async () => {
    const { store, service, decide } = await seeded();
    const first = await decide("CONTINUE", "keep testing w3");
    const second = await decide("REVISE", "rewrite the gate");
    expect(first).toMatchObject({ state: "PROPOSED", accepted_by: null, profile_revision: null });
    const accepted = await service.acceptDecision(actor, WS, first.record_id, { expected_profile_revision: null });
    expect(accepted.decision).toMatchObject({ record_id: first.record_id, state: "ACCEPTED", accepted_by: { actor_user_id: USER, source: "USER" }, profile_revision: accepted.profile_revision });
    expect(accepted.profile_revision).toMatch(/^prv_[a-z2-7]{20}$/);

    const error = await rejection(service.acceptDecision(actor, WS, second.record_id, { expected_profile_revision: null }));
    expect(error).toBeInstanceOf(AiNativeProfileConflict);
    const typed = error as AiNativeProfileConflict;
    expect(typed).toMatchObject({ code: "PROFILE_REVISION_CONFLICT", status: 409, currentProfileRevision: accepted.profile_revision });
    expect(typed.acceptedSince.map((item) => [item.record_id, item.state])).toEqual([[first.record_id, "ACCEPTED"]]);
    // Nothing was written by the refused accept: still one revision, the second decision still PROPOSED.
    expect(store.state.revisions).toHaveLength(1);
    expect(latestDecisionState(store.state.states.filter((row) => row.decision_id === second.record_id))).toBe("PROPOSED");
  });

  it("accepting against the current revision supersedes the previous acceptance with a new state row; the projection shows both", async () => {
    const { store, service, decide } = await seeded();
    const first = await decide("CONTINUE", "keep testing w3");
    const second = await decide("REVISE", "rewrite the gate");
    const one = await service.acceptDecision(actor, WS, first.record_id, { expected_profile_revision: null });
    const two = await service.acceptDecision(actor, WS, second.record_id, { expected_profile_revision: one.profile_revision });
    expect(two.profile_revision).not.toBe(one.profile_revision);
    expect(store.state.revisions.map((row) => [row.decision_id, row.revision_seq])).toEqual([[first.record_id, 1], [second.record_id, 2]]);
    expect(store.state.states.map((row) => [row.decision_id === first.record_id ? "first" : "second", row.state])).toEqual([
      ["first", "PROPOSED"], ["second", "PROPOSED"], ["first", "ACCEPTED"], ["second", "ACCEPTED"], ["first", "SUPERSEDED"],
    ]);
    const { body } = await service.profile(actor, WS, ALPHA, undefined);
    expect(body.profile_revision).toBe(two.profile_revision);
    expect(body.decisions.map((item) => [item.record_id, item.state, item.profile_revision])).toEqual([
      [second.record_id, "ACCEPTED", two.profile_revision],
      // The superseded decision keeps the revision it was accepted under, its reason and refs.
      [first.record_id, "SUPERSEDED", one.profile_revision],
    ]);
    expect(body.decisions[1].rationale).toBe("keep testing w3");
    expect(contract.AiNativeAlphaProfileSchema.safeParse(body).success).toBe(true);

    // A stale client that last saw revision one gets the decision accepted since.
    const third = await decide("PAUSE", "pause until w4");
    const error = (await rejection(service.acceptDecision(actor, WS, third.record_id, { expected_profile_revision: one.profile_revision }))) as AiNativeProfileConflict;
    expect(error.acceptedSince.map((item) => item.record_id)).toEqual([second.record_id]);
    expect(error.currentProfileRevision).toBe(two.profile_revision);
  });

  it("refuses to accept a decision that is not PROPOSED (409 DECISION_NOT_PROPOSED) and never touches evidence", async () => {
    const { service, decide } = await seeded();
    const first = await decide("CONTINUE", "keep testing");
    const one = await service.acceptDecision(actor, WS, first.record_id, { expected_profile_revision: null });
    const error = await rejection(service.acceptDecision(actor, WS, first.record_id, { expected_profile_revision: one.profile_revision }));
    expect(error).toMatchObject({ code: "DECISION_NOT_PROPOSED", status: 409 });
    expect(error).not.toBeInstanceOf(AiNativeProfileConflict);
  });

  it("retries a unit of work once after a concurrent unique violation", async () => {
    const { store, service, decide } = await seeded();
    const first = await decide("CONTINUE", "keep testing");
    const original = store.withActor.bind(store);
    let failed = false;
    store.withActor = <T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeProfileTx) => Promise<T>) =>
      original(scope, mode, async (tx) => {
        if (!failed) {
          failed = true;
          throw new AiNativeProfileConcurrentWrite();
        }
        return work(tx);
      });
    await expect(service.acceptDecision(actor, WS, first.record_id, { expected_profile_revision: null })).resolves.toMatchObject({ decision: { state: "ACCEPTED" } });
    expect(failed).toBe(true);
  });

  it("refuses an assessment of another alpha in a decision", async () => {
    const { service } = await seeded();
    const error = await rejection(service.createDecision(actor, WS, { alpha_id: ALPHA, decision: "CONTINUE", rationale: "r", refs: [], assessment_ids: [id("asm", "zzzzzzzzzzzzzzzzzzzz")] }));
    expect(error).toMatchObject({ code: "PROFILE_REF_NOT_RESOLVABLE", status: 422 });
  });
});

describe("S2-B3 · one neutral answer for missing, foreign and denied (F-04)", () => {
  it("answers AI_NATIVE_NOT_READABLE 404 with the one neutral message", async () => {
    const { service } = harness();
    const decision = await service.createDecision(actor, WS, { alpha_id: ALPHA, decision: "CONTINUE", rationale: "r", refs: [], assessment_ids: [] });
    const answers = [
      // Not a member of the workspace.
      await rejection(service.profile({ actorUserId: OTHER_USER }, WS, ALPHA, undefined)),
      // A decision of another workspace, and one that does not exist.
      await rejection(service.acceptDecision({ actorUserId: OTHER_USER }, OTHER_WS, decision.record_id, { expected_profile_revision: null })),
      await rejection(service.acceptDecision(actor, WS, id("dcn", "zzzzzzzzzzzzzzzzzzzz"), { expected_profile_revision: null })),
      // An alpha the ref-access port refuses.
      await rejection(harness(new DenyListRefAccess([{ ref_kind: "ALPHA", ref: ALPHA }])).service.profile(actor, WS, ALPHA, undefined)),
      // Writes into a workspace the actor is not a member of.
      await rejection(service.createObservation({ actorUserId: OTHER_USER }, WS, observationRequest())),
    ];
    for (const error of answers) expect(error).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404, message: NEUTRAL });
  });
});

describe("S2-B3 · pagination: complete and continuation stay honest", () => {
  it("cuts at 50, continues with an alpha-bound cursor, and never calls a later page complete", async () => {
    const { store, service } = harness();
    for (let index = 0; index < PROFILE_PAGE_LIMIT + 1; index += 1) {
      await service.createObservation(actor, WS, observationRequest({ assertion: `observation ${index}` }));
    }
    await service.createDecision(actor, WS, { alpha_id: ALPHA, decision: "CONTINUE", rationale: "r", refs: [], assessment_ids: [] });
    const first = await service.profile(actor, WS, ALPHA, undefined);
    expect(first.body.observations).toHaveLength(PROFILE_PAGE_LIMIT);
    expect(first.body.observations[0].assertion).toBe(`observation ${PROFILE_PAGE_LIMIT}`);
    expect(first.body).toMatchObject({ complete: false });
    expect(first.body.continuation).not.toBeNull();
    expect(first.body.decisions).toHaveLength(1);
    const second = await service.profile(actor, WS, ALPHA, first.body.continuation ?? undefined);
    expect(second.body.observations.map((item) => item.assertion)).toEqual(["observation 0"]);
    // The decision list was exhausted on page one: page two does not repeat it.
    expect(second.body.decisions).toEqual([]);
    expect(second.body).toMatchObject({ complete: false, continuation: null });
    expect(contract.AiNativeAlphaProfileSchema.safeParse(second.body).success).toBe(true);
    expect(second.etag).not.toBe(first.etag);
    // A cursor of another alpha, or garbage, is a typed 400.
    expect(() => decodeProfileCursor(OTHER_ALPHA, first.body.continuation ?? undefined)).toThrow(expect.objectContaining({ code: "AI_NATIVE_PROFILE_INVALID", status: 400 }));
    expect(() => decodeProfileCursor(ALPHA, "not-a-cursor")).toThrow(expect.objectContaining({ code: "AI_NATIVE_PROFILE_INVALID" }));
    // A small alpha reads complete on the first page with a stable ETag.
    const small = harness();
    await small.service.createObservation(actor, WS, observationRequest());
    const a = await small.service.profile(actor, WS, ALPHA, undefined);
    const b = await small.service.profile(actor, WS, ALPHA, undefined);
    expect(a.body).toMatchObject({ complete: true, continuation: null });
    expect(a.etag).toBe(b.etag);
    expect(store.state.records.length).toBe(PROFILE_PAGE_LIMIT + 2);
  });

  it("lists only the actor's own exposures that name this alpha or a run its records cite", async () => {
    const { store, service } = harness();
    await service.createObservation(actor, WS, observationRequest());
    const row = (exposureId: string, patch: Partial<ExposureRow>): ExposureRow => ({ ...(exposure as ExposureRow), exposure_id: exposureId, ...patch });
    store.addExposure(row(id("exp", "aaaaaaaaaaaaaaaaaaaa"), { ref: { run_id: RUN }, delivered_at_utc_ms: 10 }));
    store.addExposure(row(id("exp", "bbbbbbbbbbbbbbbbbbbb"), { ref: { alpha_id: ALPHA }, delivered_at_utc_ms: 20 }));
    store.addExposure(row(id("exp", "cccccccccccccccccccc"), { ref: { run_id: "rrun_ffff000000000000000000000000ffff" }, delivered_at_utc_ms: 30 }));
    store.addExposure(row(id("exp", "dddddddddddddddddddd"), { session_id: FOREIGN_SESSION, workspace_id: OTHER_WS, ref: { run_id: RUN }, delivered_at_utc_ms: 40 }));
    const { body } = await service.profile(actor, WS, ALPHA, undefined);
    expect(body.exposures.map((item) => item.exposure_id)).toEqual([id("exp", "bbbbbbbbbbbbbbbbbbbb"), id("exp", "aaaaaaaaaaaaaaaaaaaa")]);
  });
});

// ------------------------------------------------------------- exposure ledger

const receipt = (patch: Partial<AiNativeReadReceipt> = {}): AiNativeReadReceipt => ({
  kind: "READ_RECEIPT", operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL",
  ref: { run_id: RUN }, read_at_utc_ms: 1_790_500_000_000, complete: true, continuation: null, truncated: false, ...patch,
});
const evidenceCard = (patch: Partial<AiNativeEvidenceCard> = {}): AiNativeEvidenceCard => ({
  kind: "EVIDENCE", source_kind: "FIXTURE", run_id: RUN, workspace_id: WS, revision: `p13r1_${"d".repeat(64)}`, etag: null, readiness: "COMPLETE",
  availability: { state: "AVAILABLE", reason_code: null }, as_of_utc_ms: 1, read_at_utc_ms: 2,
  data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null }, claims: "NOT_READ",
  open_path: `/research/quantbt/runs/${RUN}/evidence`, ...patch,
});

describe("S2-B3 · exposure policy mapping (V11 §17.6)", () => {
  it("is EXPOSED only for a complete, untruncated read with no absence", () => {
    expect(exposurePolicy({ complete: true, truncated: false, hasAbsence: false })).toBe("EXPOSED");
    expect(exposurePolicy({ complete: false, truncated: false, hasAbsence: false })).toBe("EXPOSURE_REQUIRES_REVIEW");
    expect(exposurePolicy({ complete: true, truncated: true, hasAbsence: false })).toBe("EXPOSURE_REQUIRES_REVIEW");
    expect(exposurePolicy({ complete: true, truncated: false, hasAbsence: true })).toBe("EXPOSURE_REQUIRES_REVIEW");
  });

  it("maps receipts and evidence cards conservatively and keeps the lane state as data", () => {
    const cases: Array<[string, contract.AiNativeToolCard, boolean, Partial<ExposureRow>]> = [
      ["complete receipt", receipt(), false, { policy: "EXPOSED", complete: true, truncated: false, lane_state: null }],
      ["paged receipt", receipt({ complete: false, continuation: "cur_2", row_count: 10 }), false, { policy: "EXPOSURE_REQUIRES_REVIEW", complete: false }],
      ["truncated receipt", receipt({ complete: false, truncated: true }), false, { policy: "EXPOSURE_REQUIRES_REVIEW", truncated: true }],
      ["event truncated", receipt(), true, { policy: "EXPOSURE_REQUIRES_REVIEW", truncated: true }],
      ["absent value", receipt({ complete: true, absence: { code: "NOT_PUBLISHED", detail: "source bytes not published" } }), false, { policy: "EXPOSURE_REQUIRES_REVIEW" }],
      ["lane conflict", receipt({ complete: false, ref: { run_id: RUN, lane: "CURRENT_SOURCE" }, absence: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", detail: "lane refused", lane_state: "PENDING_RETENTION" } }), false,
        { policy: "EXPOSURE_REQUIRES_REVIEW", lane_state: "PENDING_RETENTION", ref: { run_id: RUN, lane: "CURRENT_SOURCE" } }],
      ["evidence complete", evidenceCard(), false, { policy: "EXPOSED", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN, revision: `p13r1_${"d".repeat(64)}` } }],
      ["evidence not ready", evidenceCard({ readiness: "NOT_READY", availability: { state: "NOT_PUBLISHED", reason_code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" } }), false, { policy: "EXPOSURE_REQUIRES_REVIEW", complete: false }],
    ];
    for (const [label, card, eventTruncated, expected] of cases) {
      const fields = exposureFieldsOfCard(card, eventTruncated);
      expect(fields, label).toMatchObject(expected);
      const row = { exposure_id: id("exp"), workspace_id: WS, session_id: SESSION, task_id: null, turn_id: null, tool_call_id: null, channel: "TOOL", ...fields, delivered_at_utc_ms: 5 };
      expect(contract.AiNativeExposureSchema.safeParse(row).success, label).toBe(true);
      openApiValidator(DOCUMENT, "AiNativeExposure").assert(row);
    }
  });

  it("writes one row per persisted tool.call.completed that carries a card, and none otherwise", () => {
    const event = (type: EventRow["type"], payload: Record<string, unknown>, sequence: number): EventRow => ({
      event_id: id("evt"), session_id: SESSION, sequence, task_id: id("tsk"), turn_id: id("trn"), attempt_id: id("att"), type, payload,
      schema_version: "ai_native.event.v1", created_at: 1,
    });
    const rows = exposureRowsFor({ session_id: SESSION, workspace_id: WS }, [
      event("tool.call.requested", { tool_call_id: "tc_1" }, 1),
      event("tool.call.completed", { tool_call_id: "tc_1", outcome: "SUCCEEDED", truncated: false, card: receipt() }, 2),
      event("tool.call.completed", { tool_call_id: "tc_2", outcome: "DENIED", truncated: false }, 3),
      event("tool.call.completed", { tool_call_id: "tc_3", outcome: "SUCCEEDED", truncated: false, card: { kind: "SOMETHING" } }, 4),
      event("text.delta", { text: "x" }, 5),
    ], 99);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tool_call_id: "tc_1", task_id: id("tsk"), turn_id: id("trn"), channel: "TOOL", delivered_at_utc_ms: 99, policy: "EXPOSED" });
  });

  it("refuses an exposure cursor of another session", () => {
    expect(() => decodeExposureCursor(SESSION, Buffer.from(JSON.stringify({ v: 1, s: FOREIGN_SESSION, t: 1, id: id("exp") })).toString("base64url")))
      .toThrow(expect.objectContaining({ code: "AI_NATIVE_PROFILE_INVALID" }));
  });
});

// ---------------------------------------------------------------- gateway hook

function transcriptCalling(name: string | null, args: Record<string, unknown> | null): unknown[] {
  const items = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "transcript_read_evidence.json"), "utf8")) as Record<string, unknown>[];
  if (name === null) return items;
  return items.map((item) => item.type === "tool.call.completed"
    ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name, arguments: args } }
    : item);
}

function resolver(entries: [symbol, unknown][]): ToolReaderResolver {
  const map = new Map(entries);
  return { get: <T>(token: symbol) => (map.get(token) as T | undefined) ?? null };
}

async function runThroughGateway(transcript: unknown[], tools: AiNativeToolExecutor, pin: AiNativeContextRef[]) {
  const store = new AiNativeMemoryStore();
  store.addMember("ws_a", "usr_a");
  store.addMember("ws_a", "usr_b");
  const clock = new StepClock(1_790_400_000_000);
  const fanout = new AiNativeEventsFanout();
  const gateway = new AgentGateway(store, new FixtureBridge({ transcripts: { read_evidence: transcript } }), fanout, clock, tools);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  const user = { actorUserId: "usr_a" };
  const created = await sessions.create(user, { workspace_id: "ws_a", mode: "ASK", idempotency_key: "create-00000001" }, "ws_a");
  const sessionId = created.session.session_id;
  let revision = 1;
  if (pin.length > 0) {
    await sessions.patchContext(user, sessionId, { expected_revision: 1, pin });
    revision = 2;
  }
  await messages.send(user, sessionId, { client_message_id: "msg-00000001", idempotency_key: "send-00000001", text: "fixture:read_evidence", mode: "ASK", context_revision: revision });
  await worker.drain();
  const page = await sessions.activity(user, sessionId, { after_seq: 0, limit: 200 });
  const events = page.body.items as AiNativeEvent[];
  const completed = events.find((item) => item.type === "tool.call.completed");
  if (!completed || completed.type !== "tool.call.completed") throw new Error("no tool.call.completed");
  return { store, clock, sessionId, events, completed };
}

function runSpecReader(card: AiNativeReadReceipt) {
  return {
    kind: "REAL",
    read: async () => ({ receipt: card, data: { spec: null, progress: { state: "NOT_AVAILABLE_IN_PROCESS" } } }),
  };
}

describe("S2-B3 · the gateway ledgers a delivered card in the same transaction (DX-81)", () => {
  it("writes one EXPOSED row for a complete receipt and reads it back through the exposure service only for the owner", async () => {
    const card = makeReadReceipt({ operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL", ref: { run_id: RUN }, read_at_utc_ms: 1, complete: true });
    const tools = new AiNativeToolExecutor(null, resolver([[AI_NATIVE_RUN_SPEC_READER, runSpecReader(card)]]));
    const { store, clock, sessionId, completed } = await runThroughGateway(transcriptCalling("research.read_run_spec", { run_id: RUN }), tools, [{ ref_kind: "RUN", ref: RUN }]);
    expect(completed.payload.card).toMatchObject({ kind: "READ_RECEIPT", complete: true });
    const ledger = store.state.exposures ?? [];
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      session_id: sessionId, workspace_id: "ws_a", task_id: completed.task_id, turn_id: completed.turn_id, tool_call_id: completed.payload.tool_call_id,
      channel: "TOOL", operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", ref: { run_id: RUN }, policy: "EXPOSED",
      // Delivered at the commit clock of the event that carried the card.
      delivered_at_utc_ms: completed.created_at_utc_ms,
    });
    const exposures = new AiNativeExposureService(store, clock);
    const page = await exposures.list({ actorUserId: "usr_a" }, sessionId, undefined);
    expect(page.body).toMatchObject({ complete: true, continuation: null });
    expect(page.body.items).toEqual(ledger);
    expect(contract.AiNativeExposurePageSchema.safeParse(page.body).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeExposurePage").assert(page.body);
    // Another member of the workspace does not own the session: the one neutral answer.
    expect(await rejection(exposures.list({ actorUserId: "usr_b" }, sessionId, undefined))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404, message: NEUTRAL });
  });

  it("writes EXPOSURE_REQUIRES_REVIEW for an NA-05 evidence card that is not complete", async () => {
    const tools = new AiNativeToolExecutor(new FixtureEvidenceReader(), null);
    const { store, completed } = await runThroughGateway(transcriptCalling(null, null), tools, [{ ref_kind: "RUN", ref: RUN }]);
    const card = completed.payload.card;
    expect(card?.kind).toBe("EVIDENCE");
    const ledger = store.state.exposures ?? [];
    expect(ledger).toHaveLength(1);
    const complete = card?.kind === "EVIDENCE" && card.readiness === "COMPLETE" && card.availability.state === "AVAILABLE";
    expect(ledger[0]).toMatchObject({ operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", policy: complete ? "EXPOSED" : "EXPOSURE_REQUIRES_REVIEW" });
  });

  it("writes nothing for a DENIED call without a card", async () => {
    const tools = new AiNativeToolExecutor(null, resolver([]));
    const { store, completed } = await runThroughGateway(transcriptCalling("research.read_run_spec", { run_id: RUN }), tools, []);
    expect(completed.payload).toMatchObject({ outcome: "DENIED" });
    expect(store.state.exposures ?? []).toEqual([]);
  });
});

// ---------------------------------------------------------------- route wiring

const ROUTES: Array<[method: "GET" | "POST", url: string]> = [
  ["GET", "/api/v1/quantbt/ai-native/profiles/alpha-demo"],
  ["POST", "/api/v1/quantbt/ai-native/observations"],
  ["POST", "/api/v1/quantbt/ai-native/assessments"],
  ["POST", "/api/v1/quantbt/ai-native/decisions"],
  ["POST", "/api/v1/quantbt/ai-native/decisions/dcn_aaaaaaaaaaaaaaaaaaaa/accept"],
  ["GET", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/exposures"],
];

async function boot(flag: "true" | "false") {
  const config = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: flag });
  const pool = new Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(config, pool);
  return { app, pool };
}

describe("S2-B3 · the six routes are gated like the session routes", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot("false");
    on = await boot("true");
  });

  afterAll(async () => {
    for (const item of [off, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 AI_NATIVE_NOT_ENABLED when the flag is off and 401 without a Portal session when it is on", async () => {
    for (const [method, url] of ROUTES) {
      const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-b3-1" }, payload: method === "GET" ? undefined : {} });
      expect(gated.statusCode, `${method} ${url}`).toBe(404);
      expect(gated.json()).toEqual({ error: { code: "AI_NATIVE_NOT_ENABLED", message: NEUTRAL }, request_id: "req-b3-1" });
      const anonymous = await on.app.inject({ method, url, payload: method === "GET" ? undefined : {} });
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
      expect(anonymous.json().error.code).toBe("SESSION_REQUIRED");
    }
  });
});

// ------------------------------------------------- BR-35 · screen 05 Save lesson shape

/**
 * BR-35: screen 05 posts an observation whose PRESENT value carries an
 * `evidence_ref` composed in the browser with the wave-1 reader grammar
 * `<run_id>@<revision>#<lane>/metrics/<metric_id>` and whose refs are copied
 * from READ_RECEIPT cards. The request is built from the frontend fixture
 * "available" set (loaded by a runtime path so this package's typecheck never
 * follows it into the frontend) and sent through the controller: CSRF, zod,
 * service, then the HTTP status the decorator and the module filter give.
 */
const FRONTEND_FIXTURES = resolve(__dirname, "../../portal/frontend/src/features/ai-native/__tests__/fixtures.ts");

interface FrontendFixtures {
  RUN_A: string;
  ALPHA: string;
  REVISION: string;
  SID: string;
  readFixture(view: "available"): {
    activity: Array<{ type: string; payload: { card?: AiNativeReadReceipt } }>;
    hub: { body: { oos_performance: { metrics: Array<{ key: string; unit: string; value: string | null }> } } };
    profile: { observations: Array<{ value: unknown }> };
  };
}

const CSRF_TOKEN = "csrf-token-br35-0001";

function lessonRequestFromFixture(fixtures: FrontendFixtures, options: { lane?: "HISTORICAL" | "CURRENT_SOURCE"; readAt?: "receipt" | null } = {}) {
  const view = fixtures.readFixture("available");
  const receipt = view.activity.map((event) => event.payload.card).find((card): card is AiNativeReadReceipt => card?.kind === "READ_RECEIPT");
  if (!receipt) throw new Error("the available fixture has no READ_RECEIPT card");
  const sharpe = view.hub.body.oos_performance.metrics.find((metric) => metric.key === "OOS_SHARPE");
  if (!sharpe || sharpe.value === null) throw new Error("the available fixture has no published OOS_SHARPE");
  const lane = options.lane ?? "HISTORICAL";
  // Same copy as the browser's profileRefsOf: operation, the receipt ref keys that are present, read_at.
  const { run_id, alpha_id, lane: refLane, revision, etag } = receipt.ref;
  return {
    alpha_id: fixtures.ALPHA,
    run_id: fixtures.RUN_A,
    session_id: fixtures.SID,
    assertion: "the published OOS Sharpe of the probe window",
    value: {
      state: "PRESENT",
      metric_id: sharpe.key,
      value_decimal: sharpe.value,
      unit: sharpe.unit,
      evidence_ref: `${fixtures.RUN_A}@${fixtures.REVISION}#${lane}/metrics/${sharpe.key}`,
    },
    method: "read from the Evidence Hub card",
    scope: { lane, window: null, fold: null },
    refs: [{
      operation_id: receipt.operation_id,
      ref: {
        ...(run_id !== undefined ? { run_id } : {}),
        ...(alpha_id !== undefined ? { alpha_id } : {}),
        lane: refLane ?? lane,
        ...(revision !== undefined ? { revision } : {}),
        ...(etag !== undefined ? { etag } : {}),
      },
      receipt_read_at_utc_ms: options.readAt === null ? null : receipt.read_at_utc_ms,
    }],
    idempotency_key: `save-lesson-${lane.toLowerCase()}-0001`,
  };
}

function lessonController() {
  const { store, service } = harness();
  store.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const controller = new AiNativeProfileController(service, null as unknown as AiNativeExposureService, { PORTAL_PUBLIC_ORIGIN: "https://portal.primusspark.com" } as ControlApiConfig);
  const request = {
    headers: { origin: "https://portal.primusspark.com", [CSRF_HEADER]: CSRF_TOKEN, "x-request-id": "req-br35" },
    cookies: { [CSRF_COOKIE]: CSRF_TOKEN },
    portalUser: { userId: USER },
    portalWorkspaceId: WS,
    portalSession: { csrfSecretHash: sha256(CSRF_TOKEN) },
  };
  return { store, controller, request: request as unknown as Parameters<AiNativeProfileController["observe"]>[0] };
}

/** What the module filter would send for a typed refusal. */
function filtered(error: AiNativeError): { status: number; body: unknown } {
  const sent: { status: number; body: unknown } = { status: 0, body: null };
  const reply = { status(code: number) { sent.status = code; return this; }, send(body: unknown) { sent.body = body; return this; } };
  const host = { switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ headers: { "x-request-id": "req-br35" } }) }) };
  new AiNativeProfileErrorFilter().catch(error, host as never);
  return sent;
}

describe("S2-B3 · BR-35 screen 05 Save lesson with a browser-composed evidence_ref", () => {
  it("accepts the wave-1 evidence_ref grammar in zod and OpenAPI, including #CURRENT_SOURCE", () => {
    for (const evidenceRef of [
      `${RUN}@p13h1_0001#HISTORICAL/metrics/OOS_SHARPE`,
      `${RUN}@p13h1_0001#CURRENT_SOURCE/metrics/OOS_SHARPE`,
      `${RUN}@UNREVISIONED#HISTORICAL/oos_performance/OOS_SHARPE`,
    ]) {
      const value = { state: "PRESENT", metric_id: "OOS_SHARPE", value_decimal: "1.23", unit: "RATIO", evidence_ref: evidenceRef };
      expect(contract.AiNativeEvidenceValueSchema.safeParse(value).success, evidenceRef).toBe(true);
      openApiValidator(DOCUMENT, "AiNativeEvidenceValue").assert(value);
    }
  });

  it("POST observations with the fixture's PRESENT value and READ_RECEIPT refs answers 201 and echoes value and evidence_ref verbatim", async () => {
    const fixtures = (await import(FRONTEND_FIXTURES)) as FrontendFixtures;
    const { store, controller, request } = lessonController();
    expect(Reflect.getMetadata("__httpCode__", AiNativeProfileController.prototype.observe)).toBe(201);
    for (const lane of ["HISTORICAL", "CURRENT_SOURCE"] as const) {
      const body = lessonRequestFromFixture(fixtures, { lane });
      expect(contract.AiNativeObservationCreateV1RequestSchema.safeParse(body).success, lane).toBe(true);
      openApiValidator(DOCUMENT, "AiNativeObservationCreateRequest").assert(body);
      const record = await controller.observe(request, body);
      expect(record.value, lane).toEqual(body.value);
      expect((record.value as { evidence_ref: string }).evidence_ref).toBe(`${fixtures.RUN_A}@${fixtures.REVISION}#${lane}/metrics/OOS_SHARPE`);
      expect((record.value as { value_decimal: unknown }).value_decimal).toBe("1.23");
      expect(record.refs).toEqual(body.refs);
      expect(record).toMatchObject({ alpha_id: fixtures.ALPHA, run_id: fixtures.RUN_A, session_id: fixtures.SID, review_status: "RECORDED", author: { actor_user_id: USER, source: "USER" } });
      openApiValidator(DOCUMENT, "AiNativeObservation").assert(record);
    }
    // The fixture's own stored observation value (TRADE_COUNT) is the same grammar and parses as a record value.
    expect(contract.AiNativeEvidenceValueSchema.safeParse(fixtures.readFixture("available").profile.observations[0].value).success).toBe(true);
    expect(store.state.records).toHaveLength(2);
  });

  it("the same request with a ref whose receipt_read_at_utc_ms is null answers 422 OBSERVATION_VALUE_UNSOURCED and stores nothing", async () => {
    const fixtures = (await import(FRONTEND_FIXTURES)) as FrontendFixtures;
    const { store, controller, request } = lessonController();
    const body = lessonRequestFromFixture(fixtures, { readAt: null });
    expect(contract.AiNativeObservationCreateV1RequestSchema.safeParse(body).success).toBe(true);
    const error = await rejection(controller.observe(request, body));
    expect(error).toMatchObject({ code: "OBSERVATION_VALUE_UNSOURCED", status: 422 });
    expect(filtered(error)).toEqual({
      status: 422,
      body: { error: { code: "OBSERVATION_VALUE_UNSOURCED", message: "A present value must cite the read receipt it came from." }, request_id: "req-br35" },
    });
    expect(store.state.records).toEqual([]);
  });
});
