/**
 * S2-B3 Alpha Research Profile (V11 §17.3–§17.5, S2_W2_COMMON DX-80):
 * append-only observation / assessment / decision records, the decision state
 * log with an expected profile revision, and the profile projection.
 *
 * Write guards (422 unless noted): a cited ref must name a run or the record's
 * own alpha and resolve for the actor (pinned in the cited session, or
 * admitted by the `AI_NATIVE_REF_ACCESS` port) → `PROFILE_REF_NOT_RESOLVABLE`;
 * a PRESENT value must cite at least one receipt-backed ref →
 * `OBSERVATION_VALUE_UNSOURCED`; SUPPORTED / CONTRADICTED needs a PRESENT
 * observation → `ASSESSMENT_EVIDENCE_INSUFFICIENT`; accepting against a moved
 * profile → 409 `PROFILE_REVISION_CONFLICT` with a merge view; accepting a
 * decision that is not PROPOSED → 409 `DECISION_NOT_PROPOSED`. Workspace
 * membership is re-checked in every transaction; a missing, foreign or
 * unreadable alpha / decision is the one neutral 404 `AI_NATIVE_NOT_READABLE`.
 *
 * What this service never does: update or delete a record (a state change is
 * a new `decision_states` row, the profile is a projection), last-write-wins
 * on a research decision, change an evidence or claim state on acceptance,
 * parse `value_decimal`, accept an author, review status or decision state
 * from the browser, or hold a transaction across a network call.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { refKey } from "../context/manifest";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access";
import { newAiNativeId } from "../ids";
import {
  AiNativeAssessmentSchema,
  AiNativeDecisionAcceptResultSchema,
  AiNativeDecisionSchema,
  AiNativeExposureSchema,
  AiNativeObservationSchema,
  type AiNativeAlphaProfile,
  type AiNativeAssessment,
  type AiNativeAssessmentCreateRequest,
  type AiNativeContextRef,
  type AiNativeDecision,
  type AiNativeDecisionAcceptRequest,
  type AiNativeDecisionAcceptResult,
  type AiNativeDecisionCreateRequest,
  type AiNativeExposure,
  type AiNativeObservation,
  type AiNativeObservationCreateRequest,
  type AiNativeProfileRef,
} from "../session.contract";
import type { ExposureBoundary } from "../session.store";
import { EXPOSURE_PAGE_LIMIT, notReadable } from "./exposure.service";
import {
  AI_NATIVE_PROFILE_STORE,
  AiNativeProfileConcurrentWrite,
  type AiNativeProfileStore,
  type AiNativeProfileTx,
  type DecisionStateRow,
  type ProfileBoundary,
  type ProfileRecordRow,
} from "./profile.repository";
// S7-B1 (DX-205, DX-207…DX-209, DX-212): readout-flag widenings of the profile.
import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import {
  AI_NATIVE_FINDING_CHECK,
  AI_NATIVE_PROFILE_ANCESTRY,
  type AiNativeFindingCheckPort,
  type AiNativeProfileAncestryPort,
  type FindingValueVerdict,
} from "../memory/memory.ports";
import type { AiNativeDecisionRejectRequest, AiNativeRecordRetraction, AiNativeRecordRetractRequest } from "../memory/memory.contract";
import { AiNativeRecordRetractionSchema } from "../memory/memory.contract";
import type { AiNativeExposureUnit, AiNativeRecordRetracted, AiNativeValueCheck } from "../session.contract";
// S9-F12 (BR-32, F5-28, F5-36): the receipt-time check and the evidence_ref grammar of a readout-flag write.
import { EVIDENCE_HUB_OPERATION_ID } from "../context/readers/evidence";
import { AiNativeEvidenceRefSchema, AiNativeToolCardSchema, type AiNativeToolCard } from "../session.contract";
import type { ExposureRow } from "../session.store";
import type { RecordRetractionRow } from "./profile.repository";

/** At most 50 items per list per page (frozen contract). */
export const PROFILE_PAGE_LIMIT = 50;

export type AiNativeProfileOperationId =
  | "aiNativeObservationCreateV1"
  | "aiNativeAssessmentCreateV1"
  | "aiNativeDecisionCreateV1"
  | "aiNativeDecisionAcceptV1"
  /* S7-B1 (S7-4, S7-5) */
  | "aiNativeDecisionRejectV1"
  | "aiNativeProfileRecordRetractV1";

export interface AiNativeProfileActor {
  actorUserId: string;
}

/** 409 PROFILE_REVISION_CONFLICT carrying the merge view (V11 §17.5); the filter adds both fields to the envelope. */
export class AiNativeProfileConflict extends AiNativeError {
  constructor(readonly currentProfileRevision: string | null, readonly acceptedSince: AiNativeDecision[]) {
    super("PROFILE_REVISION_CONFLICT", "The profile moved since this decision was reviewed; read the decisions accepted since and decide again.", 409);
    this.name = "AiNativeProfileConflict";
  }
}

function unresolvable(): AiNativeError {
  return new AiNativeError("PROFILE_REF_NOT_RESOLVABLE", "A cited reference could not be resolved for this actor.", 422);
}

// ------------------------------------------------------------------ cursor

const BoundarySchema = z.object({
  t: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  id: z.string().regex(/^[a-z]{3}_[a-z2-7]{20}$/),
}).strict();

/** An absent list key means that list is exhausted; the first page has no cursor at all. */
const ProfileCursorPayloadSchema = z.object({
  v: z.literal(1),
  a: z.string().min(1).max(200),
  o: BoundarySchema.optional(),
  s: BoundarySchema.optional(),
  d: BoundarySchema.optional(),
  e: BoundarySchema.optional(),
}).strict();
type ProfileCursorPayload = z.infer<typeof ProfileCursorPayloadSchema>;
type ListKey = "o" | "s" | "d" | "e";

export function encodeProfileCursor(payload: ProfileCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** A cursor of another alpha, or one that does not decode, is a typed 400. */
export function decodeProfileCursor(alphaId: string, cursor: string | undefined): ProfileCursorPayload | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = ProfileCursorPayloadSchema.safeParse(raw);
  if (!parsed.success || parsed.data.a !== alphaId) throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "The profile cursor is not valid.", 400);
  return parsed.data;
}

// -------------------------------------------------------------- projection

/* S7-B1 (DX-207): REJECTED is terminal from PROPOSED and never coexists with ACCEPTED (migration 153 outcome index). */
const STATE_RANK: Record<DecisionStateRow["state"], number> = { PROPOSED: 0, ACCEPTED: 1, SUPERSEDED: 2, REJECTED: 1 };

/** The latest state of one decision: the highest of the monotonic PROPOSED → ACCEPTED → SUPERSEDED log. */
export function latestDecisionState(rows: readonly DecisionStateRow[]): DecisionStateRow["state"] | null {
  let latest: DecisionStateRow["state"] | null = null;
  for (const row of rows) if (latest === null || STATE_RANK[row.state] > STATE_RANK[latest]) latest = row.state;
  return latest;
}

/** Overlay the state log on the immutable PROPOSED body; null when the stored rows do not form a valid decision. */
export function projectDecision(record: ProfileRecordRow, states: readonly DecisionStateRow[],
  /* S7-B1 (DX-207, DX-208): the readout-flag fields (rejection, derived effects, would-supersede, retraction); absent = the S2 projection. */
  extras?: { currentAcceptedDecisionId: string | null; retracted: AiNativeRecordRetracted | null }): AiNativeDecision | null {
  const own = states.filter((row) => row.decision_id === record.record_id);
  const accepted = own.find((row) => row.state === "ACCEPTED");
  const state = latestDecisionState(own) ?? "PROPOSED";
  const rejected = own.find((row) => row.state === "REJECTED");
  const parsed = AiNativeDecisionSchema.safeParse({
    ...record.body,
    state,
    // Acceptance is a user route only (V11 §7.1 ACCEPT_DECISION by an authorized actor).
    accepted_by: accepted ? { actor_user_id: accepted.actor, source: "USER" } : null,
    accepted_at_utc_ms: accepted ? accepted.at_utc_ms : null,
    profile_revision: accepted ? accepted.profile_revision : null,
    ...(extras ? decisionExtras(record.record_id, state, rejected ?? null, extras) : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** S7-B1 (DX-207, C07 G:2373-2378): read-only constants; never accepted from a client (I14). */
export const DECISION_PROPOSED_EFFECTS = Object.freeze({
  update_research_priority: true as const,
  mark_hypothesis_rejected: false as const,
  mutate_alpha_source: false as const,
  start_new_runs: false as const,
});

/** S7-B1: the readout-flag fields of a decision (derived on read, never stored). */
export function decisionExtras(decisionId: string, state: DecisionStateRow["state"], rejected: DecisionStateRow | null,
  extras: { currentAcceptedDecisionId: string | null; retracted: AiNativeRecordRetracted | null }): Record<string, unknown> {
  return {
    rejected: rejected ? { actor_user_id: rejected.actor, reason: rejected.reason ?? null, at_utc_ms: rejected.at_utc_ms } : null,
    proposed_effects: { ...DECISION_PROPOSED_EFFECTS },
    would_supersede_decision_id: state === "PROPOSED" && extras.currentAcceptedDecisionId !== null && extras.currentAcceptedDecisionId !== decisionId
      ? extras.currentAcceptedDecisionId : null,
    retracted: extras.retracted,
  };
}

/** S7-B1 (DX-208): the user projection's retraction of a record. */
export function retractedOf(row: RecordRetractionRow | undefined): AiNativeRecordRetracted | null {
  return row ? { retraction_id: row.retraction_id, actor_user_id: row.actor_user_id, reason: row.reason, at_utc_ms: row.at_utc_ms } : null;
}

/** S7-B1 (DX-205): how a stored PRESENT value was admitted; an S2 record (no stored check) was admitted by its receipt time. */
export function valueCheckOf(body: Record<string, unknown>): AiNativeValueCheck | null {
  const stored = body.check as AiNativeValueCheck | null | undefined;
  if (stored) return stored;
  const value = body.value as { state?: string } | null | undefined;
  if (value?.state !== "PRESENT") return null;
  const refs = (body.refs as Array<{ ref?: { revision?: string }; receipt_read_at_utc_ms?: number | null }> | undefined) ?? [];
  const read = refs.find((ref) => typeof ref.receipt_read_at_utc_ms === "number");
  return { method: "RECEIPT_READ_AT", revision: read?.ref?.revision ?? null, checked_at_utc_ms: read?.receipt_read_at_utc_ms ?? null };
}

/**
 * S7-B1 (DX-212): one evaluation unit per (run, lane) of the ledger rows;
 * REQUIRES_REVIEW if any row of the unit requires it; holdout NOT_TRACKED.
 */
export function exposureUnitsOf(rows: readonly ExposureRow[], inheritedFrom: AiNativeExposureUnit["inherited_from"] = null, limit = 64): AiNativeExposureUnit[] {
  const units = new Map<string, AiNativeExposureUnit>();
  for (const row of rows) {
    const runId = row.ref.run_id;
    if (runId === undefined) continue;
    const lane = row.ref.lane ?? null;
    const key = `${runId}\u0000${lane ?? ""}`;
    const unit = units.get(key);
    if (unit) {
      unit.rows += 1;
      if (row.policy === "EXPOSURE_REQUIRES_REVIEW") unit.policy = "EXPOSURE_REQUIRES_REVIEW";
    } else {
      units.set(key, { run_id: runId, lane, rows: 1, policy: row.policy, holdout: "NOT_TRACKED", inherited_from: inheritedFrom });
    }
  }
  return [...units.values()].slice(0, limit);
}

/** S7-B1 (DX-208): the tombstone every model-facing read shows instead of a retracted body (G:1247). */
export function tombstoneOf(row: Pick<ProfileRecordRow, "record_id" | "kind">): { record_id: string; kind: ProfileRecordRow["kind"]; retracted: true } {
  return { record_id: row.record_id, kind: row.kind, retracted: true };
}

/** S7-B1 (DX-205): a refused value check as the typed 422 / 409 of the S7 contract (details for the memory envelope). */
export class AiNativeFindingRefused extends AiNativeError {
  constructor(
    code: "FINDING_REVISION_STALE" | "FINDING_VALUE_MISMATCH" | "FINDING_VALUE_UNSOURCED" | "FINDING_REF_NOT_RESOLVABLE" | "FINDING_SCOPE_INVALID"
      | "STRENGTH_EVIDENCE_REQUIRED" | "DECISION_EVIDENCE_REQUIRED" | "ASSESSMENT_EVIDENCE_INSUFFICIENT",
    message: string,
    readonly details: { check?: string; field_path?: string; metric_id?: string; expected_revision?: string | null; read_revision?: string | null } = {},
  ) {
    super(code, message, code === "FINDING_REVISION_STALE" ? 409 : 422);
    this.name = "AiNativeFindingRefused";
  }
}

const FINDING_MESSAGES: Record<string, string> = {
  FINDING_REVISION_STALE: "The evidence revision moved since this value was read; read the lane again and cite the new revision.",
  FINDING_VALUE_MISMATCH: "The value or unit differs from the Evidence Hub at the cited revision; nothing was saved.",
  FINDING_VALUE_UNSOURCED: "The Evidence Hub does not publish this value at the cited reference; nothing was saved.",
  FINDING_REF_NOT_RESOLVABLE: "A cited reference could not be resolved for this actor; nothing was saved.",
};

/** S7-B1: the first refusal of a value check batch as a typed error (null when every value passed). */
export function valueRefusalOf(verdicts: readonly FindingValueVerdict[], fieldPath: (index: number) => string): AiNativeError | null {
  for (const [index, verdict] of verdicts.entries()) {
    if (verdict.outcome === "UNAVAILABLE") return AiNativeError.unavailable("The Evidence Hub could not be read to check this value; nothing was saved.");
    if (verdict.outcome === "REFUSED") {
      return new AiNativeFindingRefused(verdict.code, FINDING_MESSAGES[verdict.code] ?? "The value could not be checked.", {
        check: verdict.check, field_path: fieldPath(index), metric_id: verdict.metric_id, expected_revision: verdict.expected_revision, read_revision: verdict.read_revision,
      });
    }
  }
  return null;
}

export function readoutNotEnabled(): AiNativeError {
  return new AiNativeError("AI_NATIVE_READOUT_NOT_ENABLED", "AI Native resource was not found.", 404);
}

function boundaryOf(item: { created_at_utc_ms: number; record_id: string }): { t: number; id: string } {
  return { t: item.created_at_utc_ms, id: item.record_id };
}

@Injectable()
export class AiNativeProfileService {
  constructor(
    @Inject(AI_NATIVE_PROFILE_STORE) private readonly store: AiNativeProfileStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) private readonly refAccess: AiNativeRefAccess = new AdmitAllRefAccess(),
    /* S7-B1 (DX-199): the readout flag; absent (tests of S2) = off, the S2 behaviour byte for byte. */
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT"> | null = null,
    /* S7-B1 (DX-205): the Hub value check of a saved lesson (scope-only evidence reader). */
    @Optional() @Inject(AI_NATIVE_FINDING_CHECK) private readonly findings: AiNativeFindingCheckPort | null = null,
    /* S7-B1 (DX-212): ancestor sources for inherited exposure units (bound to the lineage service). */
    @Optional() @Inject(AI_NATIVE_PROFILE_ANCESTRY) private readonly ancestry: AiNativeProfileAncestryPort | null = null,
  ) {}

  /** S7-B1 (DX-199): FEATURE_AI_NATIVE_READOUT (needs FEATURE_AI_NATIVE). */
  readoutEnabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_READOUT === "true";
  }

  // ------------------------------------------------------------------ read

  /** `GET /profiles/{alpha_id}`: newest first, ≤ 50 per list; `complete` only for a first page that cut nothing. */
  async profile(actor: AiNativeProfileActor, workspaceId: string, alphaId: string, cursor: string | undefined): Promise<{ body: AiNativeAlphaProfile; etag: string }> {
    const position = decodeProfileCursor(alphaId, cursor);
    const take = (key: ListKey) => position === null || position[key] !== undefined;
    const recordBoundary = (key: "o" | "s" | "d"): ProfileBoundary | null => {
      const boundary = position?.[key];
      return boundary ? { createdAtUtcMs: boundary.t, recordId: boundary.id } : null;
    };
    const exposureBoundary: ExposureBoundary | null = position?.e ? { deliveredAtUtcMs: position.e.t, exposureId: position.e.id } : null;
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      await this.assertAlphaReadable(actor.actorUserId, workspaceId, alphaId);
      const observations = take("o") ? await tx.listRecords(workspaceId, alphaId, "OBSERVATION", recordBoundary("o"), PROFILE_PAGE_LIMIT + 1) : [];
      const assessments = take("s") ? await tx.listRecords(workspaceId, alphaId, "ASSESSMENT", recordBoundary("s"), PROFILE_PAGE_LIMIT + 1) : [];
      const decisions = take("d") ? await tx.listRecords(workspaceId, alphaId, "DECISION", recordBoundary("d"), PROFILE_PAGE_LIMIT + 1) : [];
      const exposures = take("e") ? await tx.listAlphaExposures(workspaceId, alphaId, actor.actorUserId, exposureBoundary, EXPOSURE_PAGE_LIMIT + 1) : [];
      const states = await tx.decisionStates(decisions.slice(0, PROFILE_PAGE_LIMIT).map((row) => row.record_id));
      const revision = await tx.currentRevision(workspaceId, alphaId);
      // S7-B1 (DX-208, DX-212): retractions of the listed records and every exposure of the alpha for the units (readout flag only).
      const widened = this.readoutEnabled();
      const listed = [...observations, ...assessments, ...decisions].map((row) => row.record_id);
      const retractions = widened ? await tx.retractionsOf(listed) : [];
      const unitRows = widened ? await tx.listAlphaExposures(workspaceId, alphaId, actor.actorUserId, null, 256) : [];
      return { observations, assessments, decisions, exposures, states, revision, retractions, unitRows };
    });
    const widened = this.readoutEnabled();
    const retractionOf = (recordId: string) => retractedOf(read.retractions.find((row) => row.record_id === recordId));

    let dropped = 0;
    const keep = <T>(value: T | null): value is T => {
      if (value === null) dropped += 1;
      return value !== null;
    };
    const parseOr = <T>(schema: z.ZodType<T>, body: unknown): T | null => {
      const parsed = schema.safeParse(body);
      return parsed.success ? parsed.data : null;
    };
    const observationRows = read.observations.slice(0, PROFILE_PAGE_LIMIT);
    const assessmentRows = read.assessments.slice(0, PROFILE_PAGE_LIMIT);
    const decisionRows = read.decisions.slice(0, PROFILE_PAGE_LIMIT);
    const exposureRows = read.exposures.slice(0, EXPOSURE_PAGE_LIMIT);
    // S7-B1: the readout flag adds role / check / retracted to observations, retracted to assessments, and the derived decision fields.
    const observations = observationRows.map((row) => parseOr(AiNativeObservationSchema, widened
      ? { ...row.body, role: row.body.role ?? "FINDING", check: valueCheckOf(row.body), retracted: retractionOf(row.record_id) } : row.body)).filter(keep) as AiNativeObservation[];
    const assessments = assessmentRows.map((row) => parseOr(AiNativeAssessmentSchema, widened
      ? { ...row.body, retracted: retractionOf(row.record_id) } : row.body)).filter(keep) as AiNativeAssessment[];
    const currentAccepted = read.revision?.decision_id ?? null;
    const decisions = decisionRows.map((row) => projectDecision(row, read.states,
      widened ? { currentAcceptedDecisionId: currentAccepted, retracted: retractionOf(row.record_id) } : undefined)).filter(keep) as AiNativeDecision[];
    const exposures = exposureRows.map((row) => parseOr(AiNativeExposureSchema, row)).filter(keep) as AiNativeExposure[];

    const next: ProfileCursorPayload = { v: 1, a: alphaId };
    const lastRecord = (rows: ProfileRecordRow[]) => rows[rows.length - 1];
    if (read.observations.length > PROFILE_PAGE_LIMIT) next.o = boundaryOf(lastRecord(observationRows));
    if (read.assessments.length > PROFILE_PAGE_LIMIT) next.s = boundaryOf(lastRecord(assessmentRows));
    if (read.decisions.length > PROFILE_PAGE_LIMIT) next.d = boundaryOf(lastRecord(decisionRows));
    if (read.exposures.length > EXPOSURE_PAGE_LIMIT) {
      const last = exposureRows[exposureRows.length - 1];
      next.e = { t: last.delivered_at_utc_ms, id: last.exposure_id };
    }
    const cut = next.o !== undefined || next.s !== undefined || next.d !== undefined || next.e !== undefined;
    const continuation = cut ? encodeProfileCursor(next) : null;
    const facts = {
      workspace_id: workspaceId,
      alpha_id: alphaId,
      profile_revision: read.revision?.profile_revision ?? null,
      observations,
      assessments,
      decisions,
      exposures,
      continuation,
      cursor: cursor ?? null,
      actor: actor.actorUserId,
    };
    const etag = `"an-profile-${sha256Digest(facts).slice(7, 39)}"`;
    const body: AiNativeAlphaProfile = {
      schema_version: "ai_native.alpha_profile.v1",
      workspace_id: workspaceId,
      alpha_id: alphaId,
      profile_revision: facts.profile_revision,
      observations,
      assessments,
      decisions,
      exposures,
      as_of_utc_ms: this.clock.now(),
      // A later page holds only the rest, and a row that no longer parses is a gap: neither is complete (V11 §12.7).
      complete: position === null && !cut && dropped === 0,
      continuation,
      etag,
    };
    if (!widened) return { body, etag };
    // S7-B1 (DX-209, DX-212): strengths / limits of the live observations, own units, inherited units of every ancestor source.
    const live = observations.filter((item) => !item.retracted);
    const inherited = await this.inheritedUnits(actor, workspaceId, alphaId);
    const widenedBody: AiNativeAlphaProfile = {
      ...body,
      strengths: live.filter((item) => item.role === "STRENGTH").map((item) => item.record_id),
      limits: live.filter((item) => item.role === "LIMIT").map((item) => item.record_id),
      exposure_units: exposureUnitsOf(read.unitRows),
      inherited_exposures: inherited,
    };
    const widenedEtag = `"an-profile-${sha256Digest([facts, read.retractions.map((row) => row.retraction_id), widenedBody.exposure_units, inherited]).slice(7, 39)}"`;
    return { body: { ...widenedBody, etag: widenedEtag }, etag: widenedEtag };
  }

  /** S7-B1 (DX-212): units of every ancestor source reached through draft origins / registrations; nothing is copied. */
  async inheritedUnits(actor: AiNativeProfileActor, workspaceId: string, alphaId: string): Promise<AiNativeExposureUnit[]> {
    if (!this.ancestry) return [];
    const ancestors = (await this.ancestry.ancestors({ actorUserId: actor.actorUserId, workspaceId }, alphaId))
      .filter((item) => item.alpha_id !== null && item.alpha_id !== alphaId).slice(0, 8);
    if (ancestors.length === 0) return [];
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      const units: AiNativeExposureUnit[] = [];
      for (const ancestor of ancestors) {
        const rows = await tx.listAlphaExposures(workspaceId, ancestor.alpha_id as string, actor.actorUserId, null, 256);
        units.push(...exposureUnitsOf(rows, ancestor));
      }
      return units.slice(0, 64);
    });
  }

  // ----------------------------------------------------------------- writes

  /** `POST /observations` (spec 05 `Save lesson`): RECORDED by the user, refs resolved, PRESENT values sourced. */
  async createObservation(actor: AiNativeProfileActor, workspaceId: string, request: AiNativeObservationCreateRequest): Promise<AiNativeObservation> {
    // S7-B1 (DX-199): a role is a readout-flag field; while the flag is off the S2 rule below stays byte for byte.
    if (request.role !== undefined && !this.readoutEnabled()) throw readoutNotEnabled();
    // S9-F12 (F5-36): with the readout flag a PRESENT value cites its cell in the published grammar; a stored row is never re-checked.
    if (this.readoutEnabled() && request.value?.state === "PRESENT" && !AiNativeEvidenceRefSchema.safeParse(request.value.evidence_ref).success) {
      throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "Invalid AI Native request.", 400);
    }
    // DX-83 server side: a number without a receipt it was read from is refused before anything is stored.
    if (request.value?.state === "PRESENT" && !request.refs.some((ref) => ref.receipt_read_at_utc_ms !== null)) {
      throw new AiNativeError("OBSERVATION_VALUE_UNSOURCED", "A present value must cite the read receipt it came from.", 422);
    }
    // S7-B1 (DX-205, DX-209): STRENGTH needs a PRESENT value; a PRESENT value is re-read from the Hub at the cited revision (scope-only, bounded, before the transaction).
    const widened = this.readoutEnabled();
    if (widened && request.role === "STRENGTH" && request.value?.state !== "PRESENT") {
      throw new AiNativeFindingRefused("STRENGTH_EVIDENCE_REQUIRED", "A strength needs a present value read from the evidence.", { field_path: "role" });
    }
    let check: AiNativeValueCheck | null = null;
    if (widened && request.value?.state === "PRESENT") {
      if (!this.findings) throw AiNativeError.unavailable("The Evidence Hub check is not available here; nothing was saved.");
      const cited = [...new Set([request.run_id, ...request.refs.map((ref) => ref.ref.run_id)].filter((id): id is string => typeof id === "string"))];
      const verdicts = await this.findings.checkValues({ actorUserId: actor.actorUserId, workspaceId }, [request.value], cited);
      const refusal = valueRefusalOf(verdicts, () => "value");
      if (refusal) throw refusal;
      const passed = verdicts[0];
      if (passed?.outcome === "PASS") check = { method: "HUB_REVISION_MATCH", revision: passed.revision, checked_at_utc_ms: passed.checked_at_utc_ms };
    }
    const { idempotency_key: key, ...body } = request;
    return this.command(actor, workspaceId, "aiNativeObservationCreateV1", body.alpha_id, body, key, AiNativeObservationSchema, async (tx, now) => {
      await this.resolveRefs(tx, actor.actorUserId, workspaceId, { alphaId: body.alpha_id, runId: body.run_id, sessionId: body.session_id, refs: body.refs });
      // S9-F12 (BR-32, F5-28): with the readout flag a cited read time must be one the cited session persisted; none from the browser is trusted.
      if (widened && body.value?.state === "PRESENT") await assertReceiptsPersisted(tx, body.session_id, body.refs);
      const record = AiNativeObservationSchema.parse({
        kind: "OBSERVATION",
        record_id: newAiNativeId("obs"),
        workspace_id: workspaceId,
        ...body,
        author: { actor_user_id: actor.actorUserId, source: "USER" },
        review_status: "RECORDED",
        created_at_utc_ms: now,
        // S7-B1 (DX-205, DX-209): stored only while the readout flag is on (a role defaults to FINDING).
        ...(widened ? { role: body.role ?? "FINDING", check } : {}),
      });
      await tx.insertRecord(this.recordRow(record, record.run_id, record.session_id, now));
      return { result: record, target: record.record_id };
    });
  }

  /** `POST /assessments`: SUPPORTED / CONTRADICTED only with a PRESENT observation of the same alpha (V11 §17.4). */
  async createAssessment(actor: AiNativeProfileActor, workspaceId: string, request: AiNativeAssessmentCreateRequest): Promise<AiNativeAssessment> {
    const { idempotency_key: key, ...body } = request;
    return this.command(actor, workspaceId, "aiNativeAssessmentCreateV1", body.alpha_id, body, key, AiNativeAssessmentSchema, async (tx, now) => {
      const rows = await tx.recordsByIds(workspaceId, body.alpha_id, "OBSERVATION", body.observation_ids);
      if (rows.length !== body.observation_ids.length) throw unresolvable();
      const observations = rows.map((row) => AiNativeObservationSchema.safeParse(row.body));
      if (observations.some((item) => !item.success)) throw unresolvable();
      const decisive = body.evidence_status === "SUPPORTED_IN_SCOPE" || body.evidence_status === "CONTRADICTED_IN_SCOPE";
      if (decisive && !observations.some((item) => item.success && item.data.value?.state === "PRESENT")) {
        throw new AiNativeError("ASSESSMENT_EVIDENCE_INSUFFICIENT", "Supported or contradicted needs at least one observation with a present value.", 422);
      }
      await this.resolveRefs(tx, actor.actorUserId, workspaceId, { alphaId: body.alpha_id, runId: null, sessionId: null, refs: body.refs });
      const record = AiNativeAssessmentSchema.parse({
        kind: "ASSESSMENT",
        record_id: newAiNativeId("asm"),
        workspace_id: workspaceId,
        ...body,
        review_status: "RECORDED",
        author: { actor_user_id: actor.actorUserId, source: "USER" },
        created_at_utc_ms: now,
      });
      await tx.insertRecord(this.recordRow(record, null, null, now));
      return { result: record, target: record.record_id };
    });
  }

  /** `POST /decisions`: always PROPOSED; acceptance is its own operation with an expected profile revision. */
  async createDecision(actor: AiNativeProfileActor, workspaceId: string, request: AiNativeDecisionCreateRequest): Promise<AiNativeDecision> {
    // S7-B1 (DX-207, Q-05): without refs or assessments only PAUSE / DEPRIORITIZE with a rationale (readout flag; S2 rule otherwise).
    if (this.readoutEnabled()) assertDecisionEvidence(request.decision, request.refs.length, request.assessment_ids.length);
    const { idempotency_key: key, ...body } = request;
    return this.command(actor, workspaceId, "aiNativeDecisionCreateV1", body.alpha_id, body, key, AiNativeDecisionSchema, async (tx, now) => {
      const rows = await tx.recordsByIds(workspaceId, body.alpha_id, "ASSESSMENT", body.assessment_ids);
      if (rows.length !== body.assessment_ids.length) throw unresolvable();
      await this.resolveRefs(tx, actor.actorUserId, workspaceId, { alphaId: body.alpha_id, runId: null, sessionId: null, refs: body.refs });
      const record = AiNativeDecisionSchema.parse({
        kind: "DECISION",
        record_id: newAiNativeId("dcn"),
        workspace_id: workspaceId,
        ...body,
        state: "PROPOSED",
        proposed_by: { actor_user_id: actor.actorUserId, source: "USER" },
        accepted_by: null,
        accepted_at_utc_ms: null,
        profile_revision: null,
        created_at_utc_ms: now,
      });
      await tx.insertRecord(this.recordRow(record, null, null, now));
      await tx.insertDecisionState({ decision_id: record.record_id, state: "PROPOSED", profile_revision: null, actor: actor.actorUserId, at_utc_ms: now });
      // S7-B1 (DX-207): the derived fields while the readout flag is on (the stored body stays the S2 PROPOSED form).
      if (!this.readoutEnabled()) return { result: record, target: record.record_id };
      const current = await tx.currentRevision(workspaceId, record.alpha_id);
      const derived = AiNativeDecisionSchema.parse({ ...record, ...decisionExtras(record.record_id, "PROPOSED", null, { currentAcceptedDecisionId: current?.decision_id ?? null, retracted: null }) });
      return { result: derived, target: record.record_id };
    });
  }

  /**
   * `POST /decisions/{id}/accept` (V11 §17.5): accepts only a PROPOSED decision
   * and only against the current profile revision; the newly accepted decision
   * moves the profile to a new revision and the previously accepted one of the
   * same alpha becomes SUPERSEDED (a new state row; its reason and refs stay).
   */
  async acceptDecision(actor: AiNativeProfileActor, workspaceId: string, decisionId: string, request: AiNativeDecisionAcceptRequest): Promise<AiNativeDecisionAcceptResult> {
    const { idempotency_key: key, ...body } = request;
    return this.command(actor, workspaceId, "aiNativeDecisionAcceptV1", decisionId, body, key, AiNativeDecisionAcceptResultSchema, async (tx, now) => {
      const record = await tx.getRecord(decisionId);
      if (!record || record.kind !== "DECISION" || record.workspace_id !== workspaceId) throw notReadable();
      const states = await tx.decisionStates([decisionId]);
      const decision = projectDecision(record, states);
      if (!decision) throw AiNativeError.unavailable("The stored decision could not be read; nothing was accepted.");
      if (decision.state !== "PROPOSED") {
        throw new AiNativeError("DECISION_NOT_PROPOSED", "Only a proposed decision can be accepted.", 409);
      }
      const current = await tx.currentRevision(workspaceId, record.alpha_id);
      const currentId = current?.profile_revision ?? null;
      if (body.expected_profile_revision !== currentId) {
        throw new AiNativeProfileConflict(currentId, await this.acceptedSince(tx, workspaceId, record.alpha_id, body.expected_profile_revision));
      }
      const profileRevision = newAiNativeId("prv");
      await tx.insertRevision({
        profile_revision: profileRevision,
        workspace_id: workspaceId,
        alpha_id: record.alpha_id,
        decision_id: decisionId,
        revision_seq: (current?.revision_seq ?? 0) + 1,
        created_at_utc_ms: now,
      });
      const acceptedRow: DecisionStateRow = { decision_id: decisionId, state: "ACCEPTED", profile_revision: profileRevision, actor: actor.actorUserId, at_utc_ms: now };
      await tx.insertDecisionState(acceptedRow);
      if (current && latestDecisionState(await tx.decisionStates([current.decision_id])) === "ACCEPTED") {
        await tx.insertDecisionState({ decision_id: current.decision_id, state: "SUPERSEDED", profile_revision: profileRevision, actor: actor.actorUserId, at_utc_ms: now });
      }
      // S7-B1 (DX-207): the derived fields while the readout flag is on; an AGENT proposal is accepted by the USER like any other.
      const accepted = projectDecision(record, [...states, acceptedRow], this.readoutEnabled() ? { currentAcceptedDecisionId: decisionId, retracted: null } : undefined);
      if (!accepted) throw AiNativeError.unavailable("The accepted decision could not be projected; nothing was accepted.");
      const result = AiNativeDecisionAcceptResultSchema.parse({ schema_version: "ai_native.decision_accept.v1", decision: accepted, profile_revision: profileRevision });
      return { result, target: decisionId };
    }, "ACCEPT_DECISION");
  }

  // ------------------------------------------------------------ S7-B1 writes

  /**
   * S7-4 `POST /decisions/{id}/reject` (DX-207): PROPOSED only (409
   * `DECISION_NOT_REJECTABLE`); a REJECTED state row with the optional reason
   * and no profile revision. Nothing about an assessment or a hypothesis
   * changes; "edit proposal" = reject + a new proposal (D-8).
   */
  async rejectDecision(actor: AiNativeProfileActor, workspaceId: string, decisionId: string, request: AiNativeDecisionRejectRequest): Promise<AiNativeDecision> {
    if (!this.readoutEnabled()) throw readoutNotEnabled();
    const { idempotency_key: key, ...body } = request;
    return this.command(actor, workspaceId, "aiNativeDecisionRejectV1", decisionId, body, key, AiNativeDecisionSchema, async (tx, now) => {
      const record = await tx.getRecord(decisionId);
      if (!record || record.kind !== "DECISION" || record.workspace_id !== workspaceId) throw notReadable();
      await this.assertAlphaReadable(actor.actorUserId, workspaceId, record.alpha_id);
      const states = await tx.decisionStates([decisionId]);
      const decision = projectDecision(record, states);
      if (!decision) throw AiNativeError.unavailable("The stored decision could not be read; nothing was rejected.");
      if (decision.state !== "PROPOSED") throw new AiNativeError("DECISION_NOT_REJECTABLE", "Only a proposed decision can be rejected.", 409);
      const row: DecisionStateRow = { decision_id: decisionId, state: "REJECTED", profile_revision: null, actor: actor.actorUserId, at_utc_ms: now, reason: body.reason ?? null };
      await tx.insertDecisionState(row);
      const current = await tx.currentRevision(workspaceId, record.alpha_id);
      const retraction = (await tx.retractionsOf([decisionId]))[0];
      const rejected = projectDecision(record, [...states, row], { currentAcceptedDecisionId: current?.decision_id ?? null, retracted: retractedOf(retraction) });
      if (!rejected) throw AiNativeError.unavailable("The rejected decision could not be projected; nothing was rejected.");
      return { result: rejected, target: decisionId };
    }, "ACCEPT_DECISION");
  }

  /**
   * S7-5 `POST /profile-records/{id}/retract` (DX-208): the actor's USER
   * records and the AGENT PROPOSED records of the actor's sessions; an
   * ACCEPTED or SUPERSEDED decision is never retracted (supersession keeps
   * history) and a record is retracted once (409 `RECORD_NOT_RETRACTABLE`).
   */
  async retractRecord(actor: AiNativeProfileActor, workspaceId: string, recordId: string, request: AiNativeRecordRetractRequest): Promise<AiNativeRecordRetraction> {
    if (!this.readoutEnabled()) throw readoutNotEnabled();
    const { idempotency_key: key, ...body } = request;
    return this.command(actor, workspaceId, "aiNativeProfileRecordRetractV1", recordId, body, key, AiNativeRecordRetractionSchema, async (tx, now) => {
      const record = await tx.getRecord(recordId);
      if (!record || record.workspace_id !== workspaceId) throw notReadable();
      await this.assertAlphaReadable(actor.actorUserId, workspaceId, record.alpha_id);
      const notRetractable = () => new AiNativeError("RECORD_NOT_RETRACTABLE", "This record cannot be retracted.", 409);
      // The record is readable in the workspace profile; only its own author (or the owner of the agent's session) may retract it.
      if (record.author_source === "USER" && record.author_user_id !== actor.actorUserId) throw notRetractable();
      if (record.author_source === "AGENT") {
        const session = record.session_id ? await tx.sessionFacts(record.session_id) : null;
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== workspaceId) throw notRetractable();
        if (record.body.review_status !== "PROPOSED" && record.kind !== "DECISION") throw notRetractable();
      }
      if (record.kind === "DECISION") {
        const state = latestDecisionState(await tx.decisionStates([recordId])) ?? "PROPOSED";
        if (state === "ACCEPTED" || state === "SUPERSEDED") throw notRetractable();
      }
      if ((await tx.retractionsOf([recordId])).length > 0) throw notRetractable();
      const retraction = AiNativeRecordRetractionSchema.parse({
        schema_version: "ai_native.record_retraction.v1",
        retraction_id: newAiNativeId("rtr"),
        record_id: recordId,
        actor_user_id: actor.actorUserId,
        reason: body.reason,
        at_utc_ms: now,
      });
      await tx.insertRetraction({ retraction_id: retraction.retraction_id, workspace_id: workspaceId, record_id: recordId, actor_user_id: actor.actorUserId,
        reason: body.reason, at_utc_ms: now });
      return { result: retraction, target: recordId };
    });
  }

  /**
   * S7-B1 (DX-206, DX-208) `profiles.read`: the model-facing profile of a
   * pinned alpha. Retracted records are tombstones (id, kind, retracted)
   * without a body; `present_values` says whether a PRESENT value reached the
   * model (its exposure then requires review, BR-31).
   */
  async readForTool(actor: AiNativeProfileActor, workspaceId: string, alphaId: string): Promise<{
    profile_revision: string | null;
    records: Array<Record<string, unknown>>;
    present_values: boolean;
    truncated: boolean;
  }> {
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      await this.assertAlphaReadable(actor.actorUserId, workspaceId, alphaId);
      const rows = [
        ...await tx.listRecords(workspaceId, alphaId, "OBSERVATION", null, PROFILE_PAGE_LIMIT + 1),
        ...await tx.listRecords(workspaceId, alphaId, "ASSESSMENT", null, PROFILE_PAGE_LIMIT + 1),
        ...await tx.listRecords(workspaceId, alphaId, "DECISION", null, PROFILE_PAGE_LIMIT + 1),
      ];
      const truncated = ["OBSERVATION", "ASSESSMENT", "DECISION"].some((kind) => rows.filter((row) => row.kind === kind).length > PROFILE_PAGE_LIMIT);
      const kept = ["OBSERVATION", "ASSESSMENT", "DECISION"].flatMap((kind) => rows.filter((row) => row.kind === kind).slice(0, PROFILE_PAGE_LIMIT));
      const retracted = new Set((await tx.retractionsOf(kept.map((row) => row.record_id))).map((row) => row.record_id));
      const states = await tx.decisionStates(kept.filter((row) => row.kind === "DECISION").map((row) => row.record_id));
      const revision = await tx.currentRevision(workspaceId, alphaId);
      let present = false;
      const records = kept.map((row): Record<string, unknown> => {
        if (retracted.has(row.record_id)) return tombstoneOf(row);
        if (row.kind === "DECISION") {
          const decision = projectDecision(row, states, { currentAcceptedDecisionId: revision?.decision_id ?? null, retracted: null });
          return decision ? { ...decision } : tombstoneOf(row);
        }
        if (row.kind === "OBSERVATION" && (row.body.value as { state?: string } | null)?.state === "PRESENT") present = true;
        return row.kind === "OBSERVATION" ? { ...row.body, role: row.body.role ?? "FINDING", check: valueCheckOf(row.body) } : { ...row.body };
      });
      return { profile_revision: revision?.profile_revision ?? null, records, present_values: present, truncated };
    });
  }

  // ---------------------------------------------------------------- helpers

  /** Decisions accepted after the revision the user decided against (all of them when it is null or unknown), newest first. */
  private async acceptedSince(tx: AiNativeProfileTx, workspaceId: string, alphaId: string, expected: string | null): Promise<AiNativeDecision[]> {
    const base = expected === null ? null : await tx.getRevision(workspaceId, alphaId, expected);
    const revisions = await tx.revisionsAfter(workspaceId, alphaId, base?.revision_seq ?? 0, PROFILE_PAGE_LIMIT);
    const records = await tx.recordsByIds(workspaceId, alphaId, "DECISION", revisions.map((row) => row.decision_id));
    const states = await tx.decisionStates(records.map((row) => row.record_id));
    const out: AiNativeDecision[] = [];
    for (const revision of revisions) {
      const record = records.find((row) => row.record_id === revision.decision_id);
      const projected = record ? projectDecision(record, states) : null;
      if (projected) out.push(projected);
    }
    return out;
  }

  /** The cited session (when named) must be the actor's own in this workspace; every cited run / alpha must resolve. */
  private async resolveRefs(
    tx: AiNativeProfileTx,
    actorUserId: string,
    workspaceId: string,
    input: { alphaId: string; runId: string | null; sessionId: string | null; refs: readonly AiNativeProfileRef[] },
  ): Promise<void> {
    let pinned: readonly AiNativeContextRef[] = [];
    if (input.sessionId !== null) {
      const session = await tx.sessionFacts(input.sessionId);
      if (!session || session.owner_user_id !== actorUserId || session.workspace_id !== workspaceId) throw unresolvable();
      pinned = session.pinned_refs;
    }
    const needed: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: input.alphaId }];
    if (input.runId !== null) needed.push({ ref_kind: "RUN", ref: input.runId });
    for (const item of input.refs) {
      const { run_id: runId, alpha_id: alphaId } = item.ref;
      if (runId === undefined && alphaId === undefined) throw unresolvable();
      // A record cites its own alpha only; another alpha's evidence is not this profile's.
      if (alphaId !== undefined && alphaId !== input.alphaId) throw unresolvable();
      if (runId !== undefined) needed.push({ ref_kind: "RUN", ref: runId });
    }
    const pinnedKeys = new Set(pinned.map(refKey));
    const open = [...new Map(needed.map((ref) => [refKey(ref), ref])).values()].filter((ref) => !pinnedKeys.has(refKey(ref)));
    if (open.length === 0) return;
    const denied = await this.refAccess.deniedRefs({ actorUserId, workspaceId, refs: open });
    if (open.some((ref) => denied.has(refKey(ref)))) throw unresolvable();
  }

  private async assertAlphaReadable(actorUserId: string, workspaceId: string, alphaId: string): Promise<void> {
    const ref: AiNativeContextRef = { ref_kind: "ALPHA", ref: alphaId };
    const denied = await this.refAccess.deniedRefs({ actorUserId, workspaceId, refs: [ref] });
    if (denied.has(refKey(ref))) throw notReadable();
  }

  private recordRow(record: AiNativeObservation | AiNativeAssessment | AiNativeDecision, runId: string | null, sessionId: string | null, now: number): ProfileRecordRow {
    const author = record.kind === "DECISION" ? record.proposed_by : record.author;
    return {
      record_id: record.record_id,
      workspace_id: record.workspace_id,
      alpha_id: record.alpha_id,
      kind: record.kind,
      run_id: runId,
      session_id: sessionId,
      body: record as unknown as Record<string, unknown>,
      author_user_id: author.actor_user_id,
      author_source: author.source,
      created_at_utc_ms: now,
    };
  }

  /**
   * One keyed write in one transaction: replay an identical earlier command
   * (same key, operation and digest) without re-running it, refuse the same
   * key with another body (409), run `work`, store the receipt, audit. A unique
   * violation from a concurrent writer is retried once, then answered 409.
   */
  private async command<T>(
    actor: AiNativeProfileActor,
    workspaceId: string,
    operationId: AiNativeProfileOperationId,
    target: string,
    body: unknown,
    idempotencyKey: string | undefined,
    schema: z.ZodType<T>,
    work: (tx: AiNativeProfileTx, now: number) => Promise<{ result: T; target: string }>,
    effectClass = "PROPOSE_CHANGE",
  ): Promise<T> {
    const digest = sha256Digest({ operation_id: operationId, target, body });
    const attempt = () => this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (tx) => {
      const now = this.clock.now();
      if (idempotencyKey !== undefined) {
        const prior = await tx.findCommandReceipt(workspaceId, idempotencyKey);
        if (prior) {
          if (prior.operation_id !== operationId || prior.request_digest !== digest) {
            throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
          }
          const replay = schema.safeParse(prior.response);
          if (!replay.success) throw AiNativeError.unavailable("The stored receipt could not be read; retry with a new key.");
          await this.audit(tx, actor.actorUserId, workspaceId, operationId, effectClass, target, "REPLAYED", now);
          return replay.data;
        }
      }
      const { result, target: applied } = await work(tx, now);
      if (idempotencyKey !== undefined) {
        await tx.insertCommandReceipt({
          workspace_id: workspaceId,
          idempotency_key: idempotencyKey,
          operation_id: operationId,
          actor_user_id: actor.actorUserId,
          request_digest: digest,
          response: result as unknown as Record<string, unknown>,
          created_at_utc_ms: now,
        });
      }
      await this.audit(tx, actor.actorUserId, workspaceId, operationId, effectClass, applied, "APPLIED", now);
      return result;
    });
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof AiNativeProfileConcurrentWrite)) throw error;
      return attempt();
    }
  }

  private async audit(
    tx: AiNativeProfileTx,
    actorUserId: string,
    workspaceId: string,
    operationId: AiNativeProfileOperationId,
    effectClass: string,
    target: string,
    outcome: "APPLIED" | "REPLAYED",
    at: number,
  ): Promise<void> {
    await tx.insertAudit({
      audit_id: newAiNativeId("aud"),
      workspace_id: workspaceId,
      actor_user_id: actorUserId,
      operation_id: operationId,
      effect_class: effectClass,
      target_ref: target.slice(0, 200),
      outcome,
      reason_code: null,
      created_at: at,
    });
  }
}

/**
 * S7-B1 (DX-207, Q-05, S06:218): a decision with zero refs and zero
 * assessments is a note-based PAUSE / DEPRIORITIZE with its rationale; any
 * other kind needs evidence (422 `DECISION_EVIDENCE_REQUIRED`). A decision
 * never changes a claim, so with refs any kind is allowed.
 */
export function assertDecisionEvidence(kind: AiNativeDecision["decision"], refs: number, assessments: number): void {
  if (refs === 0 && assessments === 0 && kind !== "PAUSE" && kind !== "DEPRIORITIZE") {
    throw new AiNativeFindingRefused("DECISION_EVIDENCE_REQUIRED", "Without evidence a decision can only pause or deprioritize, with a reason.", { field_path: "decision" });
  }
}

/** S7-B1 (BR-33): the stored row of a record the agent proposed (author AGENT, the session owner as actor). */
export function profileRecordRow(record: AiNativeObservation | AiNativeAssessment | AiNativeDecision, runId: string | null, sessionId: string | null, now: number): ProfileRecordRow {
  const author = record.kind === "DECISION" ? record.proposed_by : record.author;
  return {
    record_id: record.record_id,
    workspace_id: record.workspace_id,
    alpha_id: record.alpha_id,
    kind: record.kind,
    run_id: runId,
    session_id: sessionId,
    body: record as unknown as Record<string, unknown>,
    author_user_id: author.actor_user_id,
    author_source: author.source,
    created_at_utc_ms: now,
  };
}

/** S9-F12 (BR-32): the 422 of a PRESENT value whose cited read time matches no persisted receipt (existing code). */
function receiptNotPersisted(): AiNativeError {
  return new AiNativeError("OBSERVATION_VALUE_UNSOURCED", "A cited read time matches no receipt persisted in the cited session; nothing was saved.", 422);
}

/**
 * S9-F12 (BR-32, F5-28): does one cited ref name this persisted card? Same
 * read time, same operation, and every ref key the citation states equal to
 * the card's (an EVIDENCE card is the Hub read of one run: it has no lane or
 * alpha, so a citation that states one of those is checked on the run,
 * revision and etag only).
 */
export function receiptCardMatches(ref: AiNativeProfileRef, card: AiNativeToolCard): boolean {
  if (ref.receipt_read_at_utc_ms === null) return false;
  if (card.kind === "READ_RECEIPT") {
    if (card.operation_id !== ref.operation_id || card.read_at_utc_ms !== ref.receipt_read_at_utc_ms) return false;
    const cited = ref.ref as Record<string, string | undefined>;
    const read = card.ref as Record<string, string | undefined>;
    return Object.entries(cited).every(([key, value]) => value === undefined || read[key] === value);
  }
  if (card.kind === "EVIDENCE") {
    return ref.operation_id === EVIDENCE_HUB_OPERATION_ID && card.read_at_utc_ms === ref.receipt_read_at_utc_ms && ref.ref.run_id === card.run_id
      && (ref.ref.revision === undefined || ref.ref.revision === card.revision) && (ref.ref.etag === undefined || ref.ref.etag === card.etag);
  }
  return false;
}

/**
 * S9-F12 (BR-32, F5-28): inside the record write transaction, a PRESENT
 * value needs a cited session (already proved the actor's own by
 * `resolveRefs`) and every ref carrying a read time must match a
 * `READ_RECEIPT` / `EVIDENCE` card that session persisted; otherwise 422
 * `OBSERVATION_VALUE_UNSOURCED` and nothing is stored.
 */
export async function assertReceiptsPersisted(tx: Pick<AiNativeProfileTx, "persistedReceiptCards">, sessionId: string | null, refs: readonly AiNativeProfileRef[]): Promise<void> {
  const timed = refs.filter((ref) => ref.receipt_read_at_utc_ms !== null);
  if (sessionId === null || timed.length === 0) throw receiptNotPersisted();
  const raw = await tx.persistedReceiptCards(sessionId, [...new Set(timed.map((ref) => ref.receipt_read_at_utc_ms as number))]);
  const cards = raw.map((item) => AiNativeToolCardSchema.safeParse(item)).flatMap((parsed) => (parsed.success ? [parsed.data] : []));
  if (!timed.every((ref) => cards.some((card) => receiptCardMatches(ref, card)))) throw receiptNotPersisted();
}
