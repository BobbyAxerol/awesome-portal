/**
 * S7-B1 · agent memory writes (DX-204, DX-206, BR-33): `reviews.submit`,
 * `observations.propose`, `decisions.propose`.
 *
 * Every write is `author AGENT`, `review_status PROPOSED` (a decision in
 * state PROPOSED), on behalf of the session owner, from the live turn (scope,
 * session, task, turn and attempt never come from arguments). Flow: one read
 * unit (attempt, session receipts, alpha records, protocol) → the pure checks
 * (1), (4), (5) → check (2) through the finding-check port (scope-only Hub
 * re-read, outside any transaction) → check (3) → one write unit that
 * re-checks the attempt has no output and writes every record, relation and
 * the output row together. A refusal anywhere writes nothing.
 *
 * What it never does: accept, reject or retract (user acts, never tools),
 * start a run, plan or approval, take a value from a card or the model's
 * prose, or keep a Portal user (it runs in the turn worker with ids only).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { newAiNativeId } from "../ids";
import { AiNativeFindingRefused, assertDecisionEvidence, profileRecordRow } from "../profile/profile.service";
// S10-B2 (BR-33): the S9 ref access and receipt read-time checks on agent writes.
import { receiptCardMatches } from "../profile/profile.service";
import { AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access";
import { refKey } from "../context/manifest";
import { AiNativeToolCardSchema, type AiNativeProfileRef } from "../session.contract";
import { AiNativeProfileConcurrentWrite } from "../profile/profile.repository";
import {
  AiNativeAssessmentSchema,
  AiNativeDecisionSchema,
  AiNativeMemoryProposalCardSchema,
  AiNativeObservationSchema,
  type AiNativeContextRef,
  type AiNativeMemoryProposalCard,
  type AiNativeObservation,
} from "../session.contract";
import type { TaskKind } from "../session.store";
import { AiNativeReviewOutputSchema, type AiNativeFindingCheckResult, type AiNativeReviewOutput } from "./memory.contract";
import { AI_NATIVE_FINDING_CHECK, type AiNativeFindingCheckPort } from "./memory.ports";
import { alphaRecordFacts, receiptRunIdsOf, recentSessionEvents, sessionHasExperiment, sourceAlphasOf } from "./memory.read";
import { AI_NATIVE_MEMORY_READ_LIMITS, AI_NATIVE_MEMORY_STORE, type AiNativeMemoryStore, type ReviewAttemptRow } from "./memory.store";
import { passedChecks, preCheck, supportCheck, valueCheck, type FindingFacts, type FindingRefusal, type FindingSubmission } from "./findings";
import type { DecisionsProposeArguments, MemoryObservationArgument, ObservationsProposeArguments, ReviewsSubmitArguments } from "./memory.tools.args";
import { AI_NATIVE_OPS_METRICS, observeReviewDelay } from "../metrics/ops-metrics"; // S11-C3 (BR-108)

// ------------------------------------------------------------ S10-B2 (BR-33) cited refs of an agent write

const AGENT_REF_REFUSED = "A cited reference is not readable here or its read time matches no receipt of this session; nothing was saved.";

/** One ref an agent write cites, with its argument path (and, for an observation's first ref, the observation's run). */
interface CitedRef {
  path: string;
  ref: AiNativeProfileRef;
  runId: string | null;
  runIdPath: string;
}

function citedRefsOf(observations: readonly MemoryObservationArgument[], decisionRefs: readonly AiNativeProfileRef[]): CitedRef[] {
  return [
    ...observations.flatMap((observation, index) => observation.refs.map((ref, position) => ({ path: `observations[${index}].refs[${position}]`, ref,
      runId: position === 0 ? observation.run_id : null, runIdPath: `observations[${index}].run_id` }))),
    ...decisionRefs.map((ref, position) => ({ path: `decision.refs[${position}]`, ref, runId: null, runIdPath: "" })),
  ];
}

/**
 * S10-B2 (BR-33, S9 BR-32): inside the write unit, every cited ref with a read time must match a READ_RECEIPT / EVIDENCE
 * card persisted in the live session (operation, read time, stated keys); otherwise the typed refusal and nothing is saved.
 */
async function assertReceiptsOfSession(unit: { profile: { persistedReceiptCards(sessionId: string, readAtUtcMs: readonly number[]): Promise<Array<Record<string, unknown>>> } },
  sessionId: string, cited: readonly CitedRef[]): Promise<void> {
  const timed = cited.filter((item) => item.ref.receipt_read_at_utc_ms !== null);
  if (timed.length === 0) return;
  const raw = await unit.profile.persistedReceiptCards(sessionId, [...new Set(timed.map((item) => item.ref.receipt_read_at_utc_ms as number))]);
  const cards = raw.map((item) => AiNativeToolCardSchema.safeParse(item)).flatMap((parsed) => (parsed.success ? [parsed.data] : []));
  const first = timed.find((item) => !cards.some((card) => receiptCardMatches(item.ref, card)));
  if (first) throw refused({ code: "FINDING_REF_NOT_RESOLVABLE", check: "REF_RESOLVABLE", field_path: first.path, message: AGENT_REF_REFUSED });
}

/** The live turn a memory tool runs in (from the gateway's tool context, never from arguments). */
export interface MemoryToolScope {
  actorUserId: string;
  workspaceId: string;
  sessionId: string;
  taskId: string;
  taskKind: TaskKind | null;
  turnId: string;
  pinnedRefs: readonly AiNativeContextRef[];
  signal?: AbortSignal;
}

export interface MemoryProposalOutcome {
  card: AiNativeMemoryProposalCard;
  review_id: string | null;
  output: AiNativeReviewOutput | null;
  record_ids: string[];
}

function refused(item: FindingRefusal): AiNativeFindingRefused {
  return new AiNativeFindingRefused(item.code, item.message, {
    check: item.check, field_path: item.field_path, metric_id: item.metric_id, expected_revision: item.expected_revision, read_revision: item.read_revision,
  });
}

function alreadySubmitted(): AiNativeError {
  return new AiNativeError("REVIEW_ALREADY_SUBMITTED", "This review attempt already stored its finding submission; request a new review to submit again.", 409);
}

@Injectable()
export class AiNativeMemoryProposalsService {
  constructor(
    @Inject(AI_NATIVE_MEMORY_STORE) private readonly store: AiNativeMemoryStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_FINDING_CHECK) private readonly findings: AiNativeFindingCheckPort | null = null,
    @Optional() @Inject(CONTROL_API_CONFIG)
    private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT" | "FEATURE_AI_NATIVE_REVIEWS"> | null = null,
    /* S10-B2 (BR-33): the S9 ref access binding (ReaderRefAccess under the readout flag); absent = the S7 checks only. */
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) private readonly refAccess: AiNativeRefAccess | null = null,
  ) {}

  readoutEnabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_READOUT === "true";
  }

  reviewsEnabled(): boolean {
    return this.readoutEnabled() && this.config?.FEATURE_AI_NATIVE_REVIEWS === "true";
  }

  // ------------------------------------------------------------ reviews.submit

  /** DX-204: one finding submission of the attempt bound to this REVIEW turn (409 `REVIEW_ALREADY_SUBMITTED` after the first). */
  async submitReview(scope: MemoryToolScope, args: ReviewsSubmitArguments): Promise<MemoryProposalOutcome> {
    if (!this.reviewsEnabled()) throw new AiNativeError("AI_NATIVE_REVIEWS_NOT_ENABLED", "Reviews are not enabled in this deployment; nothing was saved.", 404);
    if (scope.taskKind !== "REVIEW") throw new AiNativeError("REVIEW_SCOPE_INVALID", "A finding submission belongs to a review task; nothing was saved.", 422);
    const unitScope = { actorUserId: scope.actorUserId, workspaceId: scope.workspaceId };
    const read = await this.store.withActor(unitScope, "read", async (unit) => {
      const attempt = await unit.memory.reviewAttemptOfTurn(scope.turnId);
      if (!attempt || attempt.session_id !== scope.sessionId || attempt.task_id !== scope.taskId) {
        throw new AiNativeError("REVIEW_SCOPE_INVALID", "No review attempt is bound to this turn; nothing was saved.", 422);
      }
      if ((await unit.memory.reviewOutputsOf([attempt.review_id])).length > 0) throw alreadySubmitted();
      const plan = attempt.scope.plan_revision_id ? await unit.experiments.getPlanRevision(attempt.scope.plan_revision_id) : null;
      return { attempt, ...await this.factsIn(unit, scope, args.alpha_id, [attempt], plan ? sourceAlphasOf(plan) : [], attempt.scope.experiment_id !== null) };
    });
    const lineRefs = [
      ...args.keep.flatMap((line, index) => line.refs.map((ref, position) => ({ path: `keep[${index}].refs[${position}]`, ref }))),
      ...args.limits.flatMap((line, index) => line.refs.map((ref, position) => ({ path: `limits[${index}].refs[${position}]`, ref }))),
      ...(args.next_test?.refs ?? []).map((ref, position) => ({ path: `next_test.refs[${position}]`, ref })),
    ];
    const submission: FindingSubmission = { observations: args.observations, assessment: args.assessment, decision: args.decision, lineRefs };
    const { passed, checks } = await this.check(scope, submission, read.facts);
    const cited = citedRefsOf(args.observations, args.decision?.refs ?? []); // S10-B2 (BR-33)
    await this.assertRefsReadable(scope, args.alpha_id, cited);
    const now = this.clock.now();
    try {
      const outcome = await this.store.withActor(unitScope, "write", async (unit) => {
        const attempt = await unit.memory.getReviewAttempt(read.attempt.review_id);
        if (!attempt || (await unit.memory.reviewOutputsOf([attempt.review_id])).length > 0) throw alreadySubmitted();
        await assertReceiptsOfSession(unit, scope.sessionId, cited); // S10-B2 (BR-33)
        const written = await this.writeRecords(unit, scope, args.alpha_id, args.observations, passed, now);
        let assessmentId: string | null = null;
        if (args.assessment) {
          const assessment = AiNativeAssessmentSchema.parse({
            kind: "ASSESSMENT",
            record_id: newAiNativeId("asm"),
            workspace_id: scope.workspaceId,
            alpha_id: args.alpha_id,
            hypothesis: args.assessment.hypothesis,
            rivals: args.assessment.rivals,
            observation_ids: [...new Set(args.assessment.observation_refs.map((ref) => ("new_index" in ref ? written[ref.new_index].record_id : ref.observation_id)))],
            evidence_status: args.assessment.evidence_status,
            reasoning_summary: args.assessment.reasoning_summary,
            scope: args.assessment.scope,
            refs: [],
            review_status: "PROPOSED",
            author: { actor_user_id: scope.actorUserId, source: "AGENT" },
            created_at_utc_ms: now,
          });
          await unit.profile.insertRecord(profileRecordRow(assessment, null, scope.sessionId, now));
          assessmentId = assessment.record_id;
        }
        const decisionId = args.decision
          ? await this.writeDecision(unit, scope, { alpha_id: args.alpha_id, decision: args.decision.decision, rationale: args.decision.rationale, refs: args.decision.refs,
            assessment_ids: assessmentId ? [assessmentId] : [] }, now)
          : null;
        const resolveLine = (ref: string) => {
          const match = /^new:([0-7])$/.exec(ref);
          return match ? written[Number(match[1])].record_id : ref;
        };
        const output = AiNativeReviewOutputSchema.parse({
          observation_ids: written.map((item) => item.record_id),
          assessment_id: assessmentId,
          decision_id: decisionId,
          keep: args.keep.map((line) => ({ text: line.text, refs: line.refs.map(resolveLine) })),
          limits: args.limits.map((line) => ({ text: line.text, refs: line.refs.map(resolveLine) })),
          next_test: args.next_test ? { question: args.next_test.question, reason: args.next_test.reason, refs: args.next_test.refs.map(resolveLine) } : null,
          checks,
          prose: "UNVERIFIED",
        });
        await unit.memory.insertReviewOutput({ review_id: attempt.review_id, workspace_id: scope.workspaceId, body: output, created_at_utc_ms: now });
        const records = [
          ...written.map((item) => ({ record_id: item.record_id, kind: "OBSERVATION" as const, review_status: "PROPOSED" as const, state: null })),
          ...(assessmentId ? [{ record_id: assessmentId, kind: "ASSESSMENT" as const, review_status: "PROPOSED" as const, state: null }] : []),
          ...(decisionId ? [{ record_id: decisionId, kind: "DECISION" as const, review_status: "PROPOSED" as const, state: "PROPOSED" as const }] : []),
        ];
        return {
          card: AiNativeMemoryProposalCardSchema.parse({ kind: "MEMORY_PROPOSAL", records, review_id: attempt.review_id, checks }),
          review_id: attempt.review_id,
          output,
          record_ids: records.map((item) => item.record_id),
        };
      });
      observeReviewDelay(AI_NATIVE_OPS_METRICS, read.attempt.created_at_utc_ms, now); // S11-C3 (BR-108): after the commit only
      return outcome;
    } catch (error) {
      if (error instanceof AiNativeProfileConcurrentWrite) throw alreadySubmitted();
      throw error;
    }
  }

  // ----------------------------------------------------- observations.propose

  /** DX-206: one PROPOSED observation of a pinned alpha, checked like a submission ((1)–(5)). */
  async proposeObservation(scope: MemoryToolScope, args: ObservationsProposeArguments): Promise<MemoryProposalOutcome> {
    this.assertReadout();
    const unitScope = { actorUserId: scope.actorUserId, workspaceId: scope.workspaceId };
    const read = await this.store.withActor(unitScope, "read", async (unit) =>
      this.factsIn(unit, scope, args.alpha_id, await unit.memory.reviewAttemptsOfSession(scope.sessionId, AI_NATIVE_MEMORY_READ_LIMITS.attemptsPerSession), [],
        await sessionHasExperiment(unit.experiments, scope.workspaceId, scope.sessionId)));
    const submission: FindingSubmission = { observations: [args.observation], assessment: null, decision: null, lineRefs: [] };
    const { passed, checks } = await this.check(scope, submission, read.facts);
    const cited = citedRefsOf([args.observation], []); // S10-B2 (BR-33)
    await this.assertRefsReadable(scope, args.alpha_id, cited);
    const now = this.clock.now();
    return this.store.withActor(unitScope, "write", async (unit) => {
      await assertReceiptsOfSession(unit, scope.sessionId, cited); // S10-B2 (BR-33)
      const [written] = await this.writeRecords(unit, scope, args.alpha_id, [args.observation], passed, now);
      return {
        card: AiNativeMemoryProposalCardSchema.parse({ kind: "MEMORY_PROPOSAL", records: [{ record_id: written.record_id, kind: "OBSERVATION", review_status: "PROPOSED", state: null }],
          review_id: null, checks }),
        review_id: null,
        output: null,
        record_ids: [written.record_id],
      };
    });
  }

  // -------------------------------------------------------- decisions.propose

  /** DX-206: one PROPOSED decision of a pinned alpha; acceptance stays the user's click on its card. */
  async proposeDecision(scope: MemoryToolScope, args: DecisionsProposeArguments): Promise<MemoryProposalOutcome> {
    this.assertReadout();
    assertDecisionEvidence(args.decision, args.refs.length, args.assessment_ids.length);
    const unitScope = { actorUserId: scope.actorUserId, workspaceId: scope.workspaceId };
    const read = await this.store.withActor(unitScope, "read", async (unit) =>
      this.factsIn(unit, scope, args.alpha_id, await unit.memory.reviewAttemptsOfSession(scope.sessionId, AI_NATIVE_MEMORY_READ_LIMITS.attemptsPerSession), [], false));
    for (const [index, id] of args.assessment_ids.entries()) {
      if (read.facts.records.get(id)?.kind !== "ASSESSMENT") throw refused({ code: "FINDING_REF_NOT_RESOLVABLE", check: "REF_RESOLVABLE", field_path: `assessment_ids[${index}]`,
        message: "A cited assessment is not a record of this alpha; nothing was saved." });
    }
    const submission: FindingSubmission = { observations: [], assessment: null, decision: { decision: args.decision, rationale: args.rationale, refs: args.refs }, lineRefs: [] };
    const pre = preCheck(submission, read.facts);
    if (pre.refusal) throw refused(pre.refusal);
    const cited = citedRefsOf([], args.refs); // S10-B2 (BR-33)
    await this.assertRefsReadable(scope, args.alpha_id, cited);
    const now = this.clock.now();
    return this.store.withActor(unitScope, "write", async (unit) => {
      await assertReceiptsOfSession(unit, scope.sessionId, cited); // S10-B2 (BR-33)
      const decisionId = await this.writeDecision(unit, scope, args, now);
      return {
        card: AiNativeMemoryProposalCardSchema.parse({ kind: "MEMORY_PROPOSAL", records: [{ record_id: decisionId, kind: "DECISION", review_status: "PROPOSED", state: "PROPOSED" }],
          review_id: null, checks: pre.checks }),
        review_id: null,
        output: null,
        record_ids: [decisionId],
      };
    });
  }

  // ------------------------------------------------------------------ helpers

  /**
   * S10-B2 (BR-33, S9 BR-29): every run / alpha an agent write cites that is not pinned in the live turn must pass the
   * ref access port now (scope-only readers, outside any transaction); a denied ref is the existing typed refusal, nothing saved.
   */
  private async assertRefsReadable(scope: MemoryToolScope, alphaId: string, cited: readonly CitedRef[]): Promise<void> {
    if (!this.refAccess) return;
    const pinned = new Set(scope.pinnedRefs.map(refKey));
    const open = [{ path: "alpha_id", ref: { ref_kind: "ALPHA" as const, ref: alphaId } }, ...cited.flatMap((item) => [
      ...(item.ref.ref.run_id !== undefined ? [{ path: item.path, ref: { ref_kind: "RUN" as const, ref: item.ref.ref.run_id } }] : []),
      ...(item.ref.ref.alpha_id !== undefined ? [{ path: item.path, ref: { ref_kind: "ALPHA" as const, ref: item.ref.ref.alpha_id } }] : []),
    ]), ...cited.flatMap((item) => (item.runId ? [{ path: item.runIdPath, ref: { ref_kind: "RUN" as const, ref: item.runId } }] : []))]
      .filter((item) => !pinned.has(refKey(item.ref)));
    if (open.length === 0) return;
    const denied = await this.refAccess.deniedRefs({ actorUserId: scope.actorUserId, workspaceId: scope.workspaceId,
      refs: [...new Map(open.map((item) => [refKey(item.ref), item.ref])).values()] });
    const first = open.find((item) => denied.has(refKey(item.ref)));
    if (first) throw refused({ code: "FINDING_REF_NOT_RESOLVABLE", check: "REF_RESOLVABLE", field_path: first.path, message: AGENT_REF_REFUSED });
  }

  private assertReadout(): void {
    if (!this.readoutEnabled()) throw new AiNativeError("AI_NATIVE_READOUT_NOT_ENABLED", "The readout and agent proposals are not enabled in this deployment; nothing was saved.", 404);
  }

  /** The finding facts of a submission, read in the caller's unit; the alpha must be pinned or a source of the reviewed plan. */
  private async factsIn(
    unit: Parameters<Parameters<AiNativeMemoryStore["withActor"]>[2]>[0],
    scope: MemoryToolScope,
    alphaId: string,
    attempts: readonly ReviewAttemptRow[],
    sourceAlphas: readonly string[],
    fixedWindow: boolean,
  ): Promise<{ facts: FindingFacts }> {
    const pinned = scope.pinnedRefs.some((ref) => ref.ref_kind === "ALPHA" && ref.ref === alphaId);
    if (!pinned && !sourceAlphas.includes(alphaId)) {
      throw refused({ code: "FINDING_REF_NOT_RESOLVABLE", check: "REF_RESOLVABLE", field_path: "alpha_id", message: "The alpha is neither pinned nor a source of the reviewed plan; nothing was saved." });
    }
    const { events } = await recentSessionEvents(unit.session, scope.sessionId);
    return {
      facts: {
        alphaId,
        receiptRunIds: receiptRunIdsOf(events, attempts),
        records: await alphaRecordFacts(unit.profile, scope.workspaceId, alphaId),
        fixedWindow,
      },
    };
  }

  /** Checks (1)–(5) in order; returns the passed values by observation index and the PASS rows. */
  private async check(scope: MemoryToolScope, submission: FindingSubmission, facts: FindingFacts): Promise<{ passed: Map<number, { revision: string; checked_at_utc_ms: number }>; checks: AiNativeFindingCheckResult[] }> {
    const pre = preCheck(submission, facts);
    if (pre.refusal) throw refused(pre.refusal);
    let passed = new Map<number, { revision: string; checked_at_utc_ms: number }>();
    if (pre.values.length > 0) {
      if (!this.findings) throw AiNativeError.unavailable("The Evidence Hub check is not available here; nothing was saved.");
      const verdicts = await this.findings.checkValues({ actorUserId: scope.actorUserId, workspaceId: scope.workspaceId }, pre.values.map((item) => item.value), pre.citedRunIds, scope.signal);
      const verdict = valueCheck(pre.values, verdicts);
      if (verdict.unavailable) throw AiNativeError.unavailable("The Evidence Hub could not be read to check this value; nothing was saved.");
      if (verdict.refusal) throw refused(verdict.refusal);
      passed = verdict.passed;
    }
    const support = supportCheck(submission, facts, passed);
    if (support) throw refused(support);
    return { passed, checks: passedChecks(pre, pre.values.length > 0, submission.assessment !== null) };
  }

  /** PROPOSED AGENT observations with their stored value check, and their stated motivations (one relation each). */
  private async writeRecords(
    unit: Parameters<Parameters<AiNativeMemoryStore["withActor"]>[2]>[0],
    scope: MemoryToolScope,
    alphaId: string,
    observations: readonly MemoryObservationArgument[],
    passed: ReadonlyMap<number, { revision: string; checked_at_utc_ms: number }>,
    now: number,
  ): Promise<AiNativeObservation[]> {
    const written: AiNativeObservation[] = [];
    for (const [index, item] of observations.entries()) {
      const check = passed.get(index);
      const record = AiNativeObservationSchema.parse({
        kind: "OBSERVATION",
        record_id: newAiNativeId("obs"),
        workspace_id: scope.workspaceId,
        alpha_id: alphaId,
        run_id: item.run_id,
        session_id: scope.sessionId,
        assertion: item.assertion,
        value: item.value,
        method: item.method,
        scope: item.scope,
        refs: item.refs,
        author: { actor_user_id: scope.actorUserId, source: "AGENT" },
        review_status: "PROPOSED",
        created_at_utc_ms: now,
        role: item.role ?? "FINDING",
        check: check ? { method: "HUB_REVISION_MATCH", revision: check.revision, checked_at_utc_ms: check.checked_at_utc_ms } : null,
      });
      await unit.profile.insertRecord(profileRecordRow(record, record.run_id, scope.sessionId, now));
      if (item.motivated_by_observation_id) {
        await unit.profile.insertRelation({ relation_id: newAiNativeId("rel"), workspace_id: scope.workspaceId, kind: "MOTIVATED_BY_OBSERVATION", from_kind: "OBSERVATION",
          from_id: record.record_id, to_kind: "OBSERVATION", to_id: item.motivated_by_observation_id, actor_user_id: scope.actorUserId, author_source: "AGENT", created_at_utc_ms: now });
      }
      written.push(record);
    }
    return written;
  }

  private async writeDecision(
    unit: Parameters<Parameters<AiNativeMemoryStore["withActor"]>[2]>[0],
    scope: MemoryToolScope,
    args: Pick<DecisionsProposeArguments, "alpha_id" | "decision" | "rationale" | "refs" | "assessment_ids">,
    now: number,
  ): Promise<string> {
    const record = AiNativeDecisionSchema.parse({
      kind: "DECISION",
      record_id: newAiNativeId("dcn"),
      workspace_id: scope.workspaceId,
      alpha_id: args.alpha_id,
      decision: args.decision,
      rationale: args.rationale,
      refs: args.refs,
      assessment_ids: args.assessment_ids,
      state: "PROPOSED",
      proposed_by: { actor_user_id: scope.actorUserId, source: "AGENT" },
      accepted_by: null,
      accepted_at_utc_ms: null,
      profile_revision: null,
      created_at_utc_ms: now,
    });
    await unit.profile.insertRecord(profileRecordRow(record, null, scope.sessionId, now));
    await unit.profile.insertDecisionState({ decision_id: record.record_id, state: "PROPOSED", profile_revision: null, actor: scope.actorUserId, at_utc_ms: now });
    return record.record_id;
  }
}
