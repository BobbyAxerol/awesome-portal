/**
 * S2-B3 exposure ledger (V11 §17.6, S2_W2_COMMON DX-81).
 *
 * `recordExposures` is the write hook: the gateway calls it inside the one
 * transaction that appends a `tool.call.completed` event, so a card that
 * reached the model context and its exposure row commit or roll back
 * together. One row per persisted event that carries a card (an NA-05
 * `EVIDENCE` card or an S2 `READ_RECEIPT`), channel `TOOL`, delivered at the
 * commit clock. The policy is conservative: `EXPOSURE_REQUIRES_REVIEW`
 * whenever the read was incomplete, truncated or carried a typed absence;
 * `EXPOSED` only for a complete, untruncated read with no absence.
 *
 * `AiNativeExposureService.list` is the only read of a session's ledger for
 * the browser: owner + current membership, otherwise the one neutral
 * `AI_NATIVE_NOT_READABLE` answer (F-04). What this file never does: write
 * an exposure from a browser request, infer `holdout_untouched` for an alpha,
 * drop a delivery because the UI did not open its card, or parse a value.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { EVIDENCE_HUB_OPERATION_ID } from "../context/readers/evidence";
import { newAiNativeId } from "../ids";
import {
  AiNativeToolCardSchema,
  type AiNativeExposurePage,
  type AiNativeExposurePolicy,
  type AiNativeProfileRefTarget,
  type AiNativeToolCard,
} from "../session.contract";
import type { AiNativeStore, AiNativeTx, EventRow, ExposureBoundary, ExposureRow } from "../session.store";
// S10-B2 (BR-30, BR-31)
import { PROMPT_LAYOUT_VERSION_V1 } from "../context/compiler";
import { toolOperationId } from "../context/compaction";
import { AI_NATIVE_TOOL_CATALOG } from "../gateway/policy";
import type { AiNativeExposureFacts, AiNativeExposurePurposeSchema, AiNativeExposureInformationSetSchema } from "../session.contract";
// S11-B4 (BR-85)
import { inheritedSessions, type InheritedSession } from "../branches/branches.read";

/** S3-B1: the operation an `ANALYSIS_RECEIPT` exposure names (the analysis read the receipt summarises). */
export const ANALYSIS_RECEIPT_OPERATION_ID = "aiNativeAnalysisGetV1";

/** Page size of every exposure list (the profile uses the same bound). */
export const EXPOSURE_PAGE_LIMIT = 50;

/** The facts the policy reads; nothing else decides it. */
export interface ExposureFacts {
  complete: boolean;
  truncated: boolean;
  hasAbsence: boolean;
}

/** V11 §17.6: an incomplete, truncated or absent read is never confirmed as plainly exposed. */
export function exposurePolicy(facts: ExposureFacts): AiNativeExposurePolicy {
  return facts.complete && !facts.truncated && !facts.hasAbsence ? "EXPOSED" : "EXPOSURE_REQUIRES_REVIEW";
}

/**
 * S4-B1: the cards that describe a read delivered to the model. A `PROPOSAL`
 * or `PREVIEW_RECEIPT` card is a write the model asked for (a proposal, a
 * preview job), not a read, so it is not an exposure (V11 §17.6).
 */
/* S5-B1: an `EXPERIMENT_PLAN` card is a plan the agent wrote (a write), not a read; it is not an exposure either. */
/* S7-B1 (DX-206): a `MEMORY_PROPOSAL` card names records the agent proposed (a write), not a read; it is not an exposure. */
export type ExposedToolCard = Exclude<AiNativeToolCard, { kind: "PROPOSAL" | "PREVIEW_RECEIPT" | "EXPERIMENT_PLAN" | "MEMORY_PROPOSAL" }>;

/** The ledger fields one card yields; `truncated` also counts the event's own truncation flag. */
export function exposureFieldsOfCard(card: AiNativeToolCard, eventTruncated: boolean): Pick<
  ExposureRow,
  "operation_id" | "group" | "source_kind" | "ref" | "complete" | "truncated" | "lane_state" | "policy"
> {
  // S4-B1: callers skip these kinds first (`exposureRowsFor`); reaching here is a programming error, never a ledger row.
  if (card.kind === "PROPOSAL" || card.kind === "PREVIEW_RECEIPT" || card.kind === "EXPERIMENT_PLAN" || /* S7-B1 */ card.kind === "MEMORY_PROPOSAL") {
    throw new Error(`a ${card.kind} card is not an exposure`);
  }
  if (card.kind === "READ_RECEIPT") {
    const truncated = card.truncated || eventTruncated;
    const ref: AiNativeProfileRefTarget = { ...card.ref };
    return {
      operation_id: card.operation_id,
      group: card.group,
      source_kind: card.source_kind,
      ref,
      complete: card.complete,
      truncated,
      lane_state: card.absence?.lane_state ?? null,
      // S7-B1 (DX-206, BR-31): a profile / readout read that carried a PRESENT value is indirect evidence and always requires review.
      policy: card.indirect_evidence === true
        ? "EXPOSURE_REQUIRES_REVIEW"
        : exposurePolicy({ complete: card.complete, truncated, hasAbsence: card.absence !== undefined }),
    };
  }
  if (card.kind === "ANALYSIS_RECEIPT") {
    // S3-B1: an analysis result reached the model; complete only for a SUCCEEDED, COMPLETE, untruncated attempt.
    const truncated = card.truncated || eventTruncated;
    const complete = card.status === "SUCCEEDED" && card.coverage === "COMPLETE";
    const ref: AiNativeProfileRefTarget = {
      analysis_id: card.analysis_id,
      ...(card.binding_ref !== null ? { binding_ref: card.binding_ref } : {}),
    };
    return {
      operation_id: ANALYSIS_RECEIPT_OPERATION_ID,
      group: "analysis_results",
      source_kind: card.source_kind,
      ref,
      complete,
      truncated,
      lane_state: null,
      policy: exposurePolicy({ complete, truncated, hasAbsence: card.terminal_reason !== null }),
    };
  }
  // NA-05 evidence card: complete only when the Hub said COMPLETE and AVAILABLE; claims are NOT_READ.
  const complete = card.readiness === "COMPLETE" && card.availability.state === "AVAILABLE";
  const ref: AiNativeProfileRefTarget = {
    run_id: card.run_id,
    ...(card.revision !== null ? { revision: card.revision } : {}),
    ...(card.etag !== null ? { etag: card.etag } : {}),
  };
  return {
    operation_id: EVIDENCE_HUB_OPERATION_ID,
    group: "evidence_claims",
    source_kind: card.source_kind,
    ref,
    complete,
    truncated: eventTruncated,
    lane_state: null,
    policy: exposurePolicy({ complete, truncated: eventTruncated, hasAbsence: card.availability.state !== "AVAILABLE" }),
  };
}

// ------------------------------------------------------------ S10-B2 · §17.6 facts and uncarded outputs (BR-30, BR-31)

export type ExposurePurpose = z.infer<typeof AiNativeExposurePurposeSchema>;
export type ExposureInformationSet = z.infer<typeof AiNativeExposureInformationSetSchema>;

const FACT_ABSENT = Object.freeze({ value: null, absence: "NOT_PUBLISHED_BY_READER" as const });

/**
 * S10-B2 (BR-31): the guide §17.6 facts of one row. The evaluation unit is the
 * (run, lane) its ref names (null when it names no run); coverage, source
 * availability and branch are typed absences (no reader publishes them, no
 * branch object exists, BR-85), so the holdout touch is the conservative
 * `EXPOSURE_REQUIRES_REVIEW`. Pure; nothing is inferred from a value.
 */
export function exposureFactsOf(ref: AiNativeProfileRefTarget, purpose: ExposurePurpose, informationSet: ExposureInformationSet,
  /* S11-B4 (BR-85): the branch of the delivering session when it is a branch child; absent → NO_BRANCH_OBJECT (the S10 facts byte for byte). */
  branchId: string | null = null): AiNativeExposureFacts {
  return {
    schema_version: "ai_native.exposure_facts.v1",
    purpose,
    information_set: informationSet,
    evaluation_unit: ref.run_id !== undefined ? { run_id: ref.run_id, lane: ref.lane ?? null } : null,
    dataset_coverage: { ...FACT_ABSENT },
    window_coverage: { ...FACT_ABSENT },
    label_coverage: { ...FACT_ABSENT },
    source_availability: { ...FACT_ABSENT },
    branch: branchId !== null ? { ref: branchId, absence: null } : { ref: null, absence: "NO_BRANCH_OBJECT" },
    holdout_touch: "EXPOSURE_REQUIRES_REVIEW",
  };
}

/** S10-B2: the purpose of a delivery = the task kind its attempt was compiled for (UNKNOWN when the plan does not say). */
export function exposurePurposeOf(taskKind: unknown): ExposurePurpose {
  return taskKind === "CHAT" || taskKind === "ANALYSIS" || taskKind === "AUTHORING" || taskKind === "EXPERIMENT" || taskKind === "REVIEW" ? taskKind : "UNKNOWN";
}

/** S10-B2 (BR-30): what an attempt compiled under context v1 says about its deliveries (task kind, the deployment's source kind). */
export interface ExposureAttemptFacts {
  purpose: ExposurePurpose;
  sourceKind: "REAL" | "FIXTURE";
}

/** S10-B2 (BR-30): the v1 facts of a stored context plan, or null for an ANX-01 plan (no row of such an attempt changes). */
export function exposureAttemptFactsOf(contextPlan: unknown): ExposureAttemptFacts | null {
  const plan = contextPlan as { plan?: { prompt_layout_version?: unknown }; task_kind?: unknown; exposure_source_kind?: unknown } | null;
  if (plan?.plan?.prompt_layout_version !== PROMPT_LAYOUT_VERSION_V1) return null;
  return { purpose: exposurePurposeOf(plan.task_kind), sourceKind: plan.exposure_source_kind === "FIXTURE" ? "FIXTURE" : "REAL" };
}

/** S10-B2 (BR-30): the read tools whose output reached the model as content; a write tool's own receipt is not an exposure (S4-B1 rule). */
const READ_TOOLS: ReadonlySet<string> = new Set(AI_NATIVE_TOOL_CATALOG.filter((tool) => tool.effect_class === "READ_AUTHORIZED").map((tool) => tool.name));

/**
 * Pure mapping from appended events to ledger rows: one row per
 * `tool.call.completed` whose payload carries a card that parses. A card that
 * does not parse cannot name its operation and is not ledgered (it is never
 * persisted by the gateway either).
 *
 * S10-B2 (BR-30, BR-31): for an attempt compiled under context v1 (`v1` names
 * it) every row also carries its §17.6 facts, and a SUCCEEDED read tool
 * whose output reached the model without a card gets one TOOL row of its own
 * (`aiNativeTool<Name>`, group `context_checkpoint`, ref `{}`, incomplete:
 * no receipt says what it covered, so it always requires review).
 */
export function exposureRowsFor(
  session: { session_id: string; workspace_id: string },
  events: readonly EventRow[],
  deliveredAtUtcMs: number,
  v1: ReadonlyMap<string, ExposureAttemptFacts> = new Map(),
  /* S11-B4 (BR-85): the branch the session is the child of (stamped into the facts of v1 rows). */
  branchId: string | null = null,
): ExposureRow[] {
  const rows: ExposureRow[] = [];
  for (const event of events) {
    if (event.type !== "tool.call.completed") continue;
    const attempt = event.attempt_id !== null ? v1.get(event.attempt_id) ?? null : null;
    if (event.payload.card === undefined) {
      // S10-B2 (BR-30): an uncarded read output of a v1 attempt.
      const name = typeof event.payload.name === "string" ? event.payload.name : null;
      if (attempt === null || event.payload.outcome !== "SUCCEEDED" || name === null || !READ_TOOLS.has(name)) continue;
      rows.push({
        exposure_id: newAiNativeId("exp"),
        workspace_id: session.workspace_id,
        session_id: session.session_id,
        task_id: event.task_id,
        turn_id: event.turn_id,
        tool_call_id: typeof event.payload.tool_call_id === "string" ? event.payload.tool_call_id : null,
        channel: "TOOL",
        operation_id: toolOperationId(name),
        group: "context_checkpoint",
        source_kind: attempt.sourceKind,
        ref: {},
        complete: false,
        truncated: event.payload.truncated === true,
        lane_state: null,
        delivered_at_utc_ms: deliveredAtUtcMs,
        policy: "EXPOSURE_REQUIRES_REVIEW",
        facts: exposureFactsOf({}, attempt.purpose, "TOOL_OUTPUT", branchId),
      });
      continue;
    }
    const card = AiNativeToolCardSchema.safeParse(event.payload.card);
    if (!card.success) continue;
    // S4-B1: a proposal or preview card is not a read delivered to the model; it is never ledgered.
    if (card.data.kind === "PROPOSAL" || card.data.kind === "PREVIEW_RECEIPT" || card.data.kind === "EXPERIMENT_PLAN") continue;
    // S7-B1 (DX-206): an agent proposal card is a write, never ledgered.
    if (card.data.kind === "MEMORY_PROPOSAL") continue;
    const exposed: ExposedToolCard = card.data;
    const toolCallId = typeof event.payload.tool_call_id === "string" ? event.payload.tool_call_id : null;
    const fields = exposureFieldsOfCard(exposed, event.payload.truncated === true);
    rows.push({
      exposure_id: newAiNativeId("exp"),
      workspace_id: session.workspace_id,
      session_id: session.session_id,
      task_id: event.task_id,
      turn_id: event.turn_id,
      tool_call_id: toolCallId,
      channel: "TOOL",
      ...fields,
      delivered_at_utc_ms: deliveredAtUtcMs,
      // S10-B2 (BR-31): the facts only for a v1 attempt (an ANX-01 attempt's row stays the S2 row byte for byte).
      ...(attempt !== null ? { facts: exposureFactsOf(fields.ref, attempt.purpose, "READ_RESULT", branchId) } : {}),
    });
  }
  return rows;
}

/**
 * DX-81 write hook: call inside the transaction that appended `events`, never after its commit.
 * S10-B2 (BR-30, BR-31): with `getAttempt` the stored plan of each delivering attempt says whether it was compiled
 * under context v1 (keyed on the stored plan, like BR-91); without it, or for an ANX-01 plan, the S2 rows only.
 */
export async function recordExposures(
  tx: Pick<AiNativeTx, "insertExposure"> & Partial<Pick<AiNativeTx, "getAttempt" | /* S11-B4 */ "branchOfSession">>,
  session: { session_id: string; workspace_id: string },
  events: readonly EventRow[],
  deliveredAtUtcMs: number,
): Promise<void> {
  const v1 = new Map<string, ExposureAttemptFacts>();
  if (tx.getAttempt) {
    const attemptIds = [...new Set(events.filter((event) => event.type === "tool.call.completed" && event.attempt_id !== null).map((event) => event.attempt_id as string))];
    for (const attemptId of attemptIds) {
      const facts = exposureAttemptFactsOf((await tx.getAttempt(attemptId))?.context_plan ?? null);
      if (facts) v1.set(attemptId, facts);
    }
  }
  // S11-B4 (BR-85): a v1 row written in a branch child names its branch (a session that is no child keeps NO_BRANCH_OBJECT).
  const branchId = v1.size > 0 && tx.branchOfSession ? (await tx.branchOfSession(session.session_id))?.branch_id ?? null : null;
  for (const row of exposureRowsFor(session, events, deliveredAtUtcMs, v1, branchId)) await tx.insertExposure(row);
}

/** S10-B2 (BR-31): the facts key of a row as a read shows it: emitted only with context v1 on (null when the row has none). */
export function projectExposureFacts<T extends ExposureRow>(row: T, contextV1: boolean): T {
  const { facts, ...rest } = row;
  return (contextV1 ? { ...rest, facts: facts ?? null } : rest) as T;
}

const ExposureCursorSchema = z.object({
  v: z.literal(1),
  s: z.string().regex(/^ses_[a-z2-7]{20}$/),
  t: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  id: z.string().regex(/^exp_[a-z2-7]{20}$/),
}).strict();

export function encodeExposureCursor(sessionId: string, boundary: ExposureBoundary): string {
  return Buffer.from(JSON.stringify({ v: 1, s: sessionId, t: boundary.deliveredAtUtcMs, id: boundary.exposureId }), "utf8").toString("base64url");
}

/** A cursor of another session, or one that does not decode, is a typed 400. */
export function decodeExposureCursor(sessionId: string, cursor: string | undefined): ExposureBoundary | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = ExposureCursorSchema.safeParse(raw);
  if (!parsed.success || parsed.data.s !== sessionId) {
    throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "The exposure cursor is not valid.", 400);
  }
  return { deliveredAtUtcMs: parsed.data.t, exposureId: parsed.data.id };
}

/** The neutral refusal of every S2-B3 route (403 and 404 alike, F-04). */
export function notReadable(): AiNativeError {
  return new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
}

/** S11-B4: the greatest exposure id at an instant (ids are 20 base32 characters), so a bound at `through` admits every row of that instant. */
const LAST_EXPOSURE_ID = `exp_${"z".repeat(20)}`;

/** S11-B4: the stricter of two keyset boundaries (a row must be before both). */
function earlier(left: ExposureBoundary | null, right: ExposureBoundary): ExposureBoundary {
  if (!left) return right;
  return left.deliveredAtUtcMs < right.deliveredAtUtcMs || (left.deliveredAtUtcMs === right.deliveredAtUtcMs && left.exposureId <= right.exposureId) ? left : right;
}

/** S11-B4: an inherited row as the child's page shows it (an `ExposureRow` plus where it came from). */
export type InheritedExposureRow = ExposureRow & { inherited_from_branch?: { branch_id: string; parent_session_id: string } };

/**
 * S11-B4 (BR-85): one page of a branch child's ledger = its own rows plus each
 * ancestor's rows delivered at or before the bound of its branch, newest
 * first, one keyset for all (a row is never dropped or reset by a branch).
 * Own rows are already read; each ancestor adds at most one page.
 */
async function inheritedPage(tx: Pick<AiNativeTx, "listExposures" | "branchOfSession">, sessionId: string, before: ExposureBoundary | null, own: ExposureRow[])
  : Promise<{ rows: InheritedExposureRow[]; chain: InheritedSession[] }> {
  const chain = await inheritedSessions(tx, sessionId);
  if (chain.length === 0) return { rows: own, chain };
  const merged: InheritedExposureRow[] = [...own];
  for (const step of chain) {
    const bound = earlier(before, { deliveredAtUtcMs: step.through_utc_ms, exposureId: LAST_EXPOSURE_ID });
    for (const row of await tx.listExposures(step.session_id, bound, EXPOSURE_PAGE_LIMIT + 1)) {
      merged.push({ ...row, inherited_from_branch: { branch_id: step.branch_id, parent_session_id: step.session_id } });
    }
  }
  merged.sort((left, right) => right.delivered_at_utc_ms - left.delivered_at_utc_ms || (right.exposure_id > left.exposure_id ? 1 : right.exposure_id < left.exposure_id ? -1 : 0));
  return { rows: merged.slice(0, EXPOSURE_PAGE_LIMIT + 1), chain };
}

@Injectable()
export class AiNativeExposureService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    /* S10-B2 (BR-31): the facts key is projected only with FEATURE_AI_NATIVE_CONTEXT_V1 on; absent = off, the S2 page byte for byte.
       S11-B4 (BR-85): FEATURE_AI_NATIVE_BRANCHES (with context v1) adds the inherited rows of a branch child. */
    @Optional() @Inject(CONTROL_API_CONFIG)
    private readonly config: (Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1"> & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_BRANCHES">>) | null = null,
  ) {}

  /** One page of the session's ledger, newest first; a later page is never `complete` (it holds the rest only). */
  async list(actor: { actorUserId: string }, sessionId: string, cursor: string | undefined): Promise<{ body: AiNativeExposurePage; etag: string }> {
    const before = decodeExposureCursor(sessionId, cursor);
    const branchesOn = this.config?.FEATURE_AI_NATIVE_BRANCHES === "true" && this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true"; // S11-B4
    const { rows, chain } = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (tx) => {
      const session = await tx.getSession(sessionId);
      if (!session || session.owner_user_id !== actor.actorUserId || !(await tx.isMember(session.workspace_id, actor.actorUserId))) {
        throw notReadable();
      }
      const own = await tx.listExposures(sessionId, before, EXPOSURE_PAGE_LIMIT + 1);
      if (!branchesOn) return { rows: own, chain: [] as InheritedSession[] };
      return inheritedPage(tx, sessionId, before, own);
    });
    const items = rows.slice(0, EXPOSURE_PAGE_LIMIT).map((row) => projectExposureFacts(row, this.config?.FEATURE_AI_NATIVE_CONTEXT_V1 === "true")); // S10-B2
    const cut = rows.length > EXPOSURE_PAGE_LIMIT;
    const last = items[items.length - 1];
    const continuation = cut && last ? encodeExposureCursor(sessionId, { deliveredAtUtcMs: last.delivered_at_utc_ms, exposureId: last.exposure_id }) : null;
    // S10-B2: the facts projection is part of the tag only with context v1 on (off = the S2 tag byte for byte).
    const facts = this.config?.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" ? ["facts.v1"] : [];
    // S11-B4 (BR-85): a branch child's chain is part of the tag only when it has one (every other page keeps the S10 tag byte for byte).
    const lineage = chain.length > 0 ? [chain.map((step) => [step.session_id, step.through_utc_ms])] : [];
    const etag = `"an-exposures-${sha256Digest([sessionId, cursor ?? null, items.map((item) => item.exposure_id), actor.actorUserId, ...facts, ...lineage]).slice(7, 39)}"`;
    const body: AiNativeExposurePage = {
      schema_version: "ai_native.exposure_page.v1",
      session_id: sessionId,
      items,
      as_of_utc_ms: this.clock.now(),
      complete: cursor === undefined && !cut,
      continuation,
      etag,
    };
    return { body, etag };
  }
}
