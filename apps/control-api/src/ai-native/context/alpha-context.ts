/**
 * S11-K1 (A: §4.3 "alpha/branch context", A: §4.4, R3) · the versioned
 * alpha / branch context block of a context v1 plan.
 *
 * One UNTRUSTED_REFERENCE_DATA block (`alpha_context:v1:<digest16>`,
 * PINNED_REVISION, USER_PRIVATE) right after the manifest block, carrying:
 * - the session's latest research brief revision (migration 167): the
 *   owner's own four fields, with its id and seq;
 * - per pinned alpha (≤ 4, readout flag on, the manifest `source` component
 *   not DENIED): the approved core (core idea and invariants of the current
 *   core revision, DX-295), the accepted decision ids, the profile
 *   revision, and the open hypothesis ids / untested rival count of the
 *   S11-K1 projection (ids only: the bodies stay behind `profiles.read`);
 * - the branch the session is the child of (branch id, parent session,
 *   depth) and the current evaluation scope (mode, scope id, seq).
 * Every text (the brief, a core entry) is a NOTE item through the one causal
 * admission rule (`admitItems`): refused, it is dropped from the payload and
 * listed as a ledger exclusion; ids are ids-only items. The block exists only
 * when there is something to carry (a brief, an alpha with a profile, or a
 * branch), so a plan without any of them is byte for byte what it was.
 *
 * User isolation: the brief is read for this session only and only when its
 * author is the session owner; another user's brief never appears. An alpha
 * switch rebuilds the block from the current pins: the previous alpha's
 * context is never carried. The materializer re-renders the block from the
 * payload recorded with the plan (`context_plan.alpha_context`).
 *
 * What it never does: write, call a reader or a model, resolve a ref beyond
 * the workspace profile tables, include another session's data, or put a
 * value without a data time into a causal task's context unchecked.
 */

import type { AiNativeContextManifest, AiNativeContextRef } from "../session.contract";
import type { AiNativeTx, BranchRow } from "../session.store";
import type { AiNativeProfileTx } from "../profile/profile.repository";
import { latestDecisionState, readCore } from "../profile/profile.service";
import { AI_NATIVE_HYPOTHESIS_LIMITS, projectHypotheses } from "../profile/hypotheses";
import { canonicalJson, sha256Digest } from "./canonical";
import { admitItems, type ContextItem, type ContextLedgerExclusion } from "./context-ledger";
import type { EffectiveScope, EvaluationScopeMode } from "./cutoff";
import { normalizePins } from "./manifest";

export const ALPHA_CONTEXT_SCHEMA_VERSION = "ai_native.alpha_context.v1";
export const ALPHA_CONTEXT_REF_PREFIX = "alpha_context:v1:";
/** Bounds of the block (pinned alphas, decision ids, open hypothesis ids per alpha). */
export const AI_NATIVE_ALPHA_CONTEXT_LIMITS = Object.freeze({ alphas: 4, decisions: 16, hypotheses: 16, decisionsScanned: 50 });

export interface AlphaContextAlpha {
  alpha_id: string;
  profile_revision: string | null;
  core: {
    core_revision: string | null;
    revision_seq: number | null;
    core_idea: { entry_id: string; text: string | null } | null;
    invariants: Array<{ entry_id: string; text: string | null }>;
    absence: "NOT_RECORDED" | null;
  };
  accepted_decision_ids: string[];
  open_hypothesis_ids: string[];
  untested_rivals: number;
}

export interface AlphaContextPayload {
  schema_version: typeof ALPHA_CONTEXT_SCHEMA_VERSION;
  brief: { brief_revision_id: string; seq: number; question: string | null; data: string | null; keep_unchanged: string | null; scope: string | null;
    /** NOT_ADMITTED when the causal rule refused the brief text (the fields are then null). */
    text: "ADMITTED" | "NOT_ADMITTED" } | null;
  branch: { branch_id: string; parent_session_id: string; depth: number } | null;
  scope: { mode: EvaluationScopeMode; scope_id: string | null; seq: number };
  alphas: AlphaContextAlpha[];
}

/** What the ledger records for the block (the revisions it depends on). */
export interface AlphaContextFacts {
  ref: string;
  brief_seq: number | null;
  core_revisions: string[];
  profile_revisions: string[];
  scope_seq: number;
  branch_id: string | null;
}

export interface AlphaContextResult {
  payload: AlphaContextPayload;
  block: { ref: string; digest: string; chars: number };
  facts: AlphaContextFacts;
  exclusions: ContextLedgerExclusion[];
}

/** The block of a payload: content = canonical JSON, digest = sha256 of it, ref = prefix + 16 hex of the digest. */
export function alphaContextBlock(payload: AlphaContextPayload): { ref: string; digest: string; chars: number } {
  const content = canonicalJson(payload);
  const digest = sha256Digest(content);
  return { ref: `${ALPHA_CONTEXT_REF_PREFIX}${digest.replace(/^sha256:/, "").slice(0, 16)}`, digest, chars: content.length };
}

/** The payload a stored plan recorded (`context_plan.alpha_context`), or null when absent / not a v1 payload. */
export function alphaContextOfPlan(contextPlan: unknown): AlphaContextPayload | null {
  const payload = (contextPlan as { alpha_context?: { schema_version?: unknown } } | null)?.alpha_context;
  return payload && payload.schema_version === ALPHA_CONTEXT_SCHEMA_VERSION ? payload as AlphaContextPayload : null;
}

export interface AlphaContextInput {
  session: { session_id: string; workspace_id: string; owner_user_id: string };
  pins: readonly AiNativeContextRef[];
  manifest: AiNativeContextManifest;
  scope: EffectiveScope;
  branch: BranchRow | null;
  /** The causal facts of the task (the same the context items use). */
  causal: { mode: EvaluationScopeMode; causalTask: boolean; cutoffUtcMs: number | null };
  /** FEATURE_AI_NATIVE_READOUT: the profile parts (core, decisions, hypotheses) are read only with it on. */
  profileEnabled: boolean;
}

/**
 * Reads and assembles the block in the planner's unit (the session owner's), or null when there is nothing to carry.
 */
export async function readAlphaContext(unit: { session: Pick<AiNativeTx, "briefRevisions">; profile: AiNativeProfileTx }, input: AlphaContextInput)
  : Promise<AlphaContextResult | null> {
  const { session } = input;
  const briefRow = unit.session.briefRevisions ? (await unit.session.briefRevisions(session.session_id, 1))[0] ?? null : null;
  const brief = briefRow && briefRow.session_id === session.session_id && briefRow.workspace_id === session.workspace_id
    && briefRow.author_user_id === session.owner_user_id ? briefRow : null;
  const alphaPins = input.profileEnabled && input.manifest.source?.state !== "DENIED"
    ? normalizePins(input.pins).filter((pin) => pin.ref_kind === "ALPHA").slice(0, AI_NATIVE_ALPHA_CONTEXT_LIMITS.alphas) : [];

  const items: Array<ContextItem & { apply: (admitted: boolean) => void }> = [];
  const alphas: AlphaContextAlpha[] = [];
  for (const pin of alphaPins) {
    const core = await readCore(unit.profile, session.workspace_id, pin.ref);
    const decisions = await unit.profile.listRecords(session.workspace_id, pin.ref, "DECISION", null, AI_NATIVE_ALPHA_CONTEXT_LIMITS.decisionsScanned);
    const decisionIds = decisions.map((row) => row.record_id);
    const states = decisionIds.length > 0 ? await unit.profile.decisionStates(decisionIds) : [];
    const retractedDecisions = new Set(decisionIds.length > 0 ? (await unit.profile.retractionsOf(decisionIds)).map((row) => row.record_id) : []);
    const accepted = decisionIds.filter((id) => !retractedDecisions.has(id) && latestDecisionState(states.filter((row) => row.decision_id === id)) === "ACCEPTED")
      .slice(0, AI_NATIVE_ALPHA_CONTEXT_LIMITS.decisions);
    const assessments = await unit.profile.listRecords(session.workspace_id, pin.ref, "ASSESSMENT", null, AI_NATIVE_HYPOTHESIS_LIMITS.assessments);
    const assessmentIds = assessments.map((row) => row.record_id);
    const hypotheses = projectHypotheses(assessments,
      new Set(assessmentIds.length > 0 ? (await unit.profile.retractionsOf(assessmentIds)).map((row) => row.record_id) : []),
      new Set(assessmentIds.length > 0 ? (await unit.profile.acceptancesOf(assessmentIds)).map((row) => row.record_id) : []));
    const revision = await unit.profile.currentRevision(session.workspace_id, pin.ref);
    if (core.absence !== null && accepted.length === 0 && hypotheses.open_hypotheses.length === 0 && hypotheses.rivals.length === 0 && revision === null) continue;
    const entry: AlphaContextAlpha = {
      alpha_id: pin.ref,
      profile_revision: revision?.profile_revision ?? null,
      core: {
        core_revision: core.core_revision,
        revision_seq: core.revision_seq,
        core_idea: core.core_idea ? { entry_id: core.core_idea.entry_id, text: core.core_idea.text } : null,
        invariants: core.invariants.map((item) => ({ entry_id: item.entry_id, text: item.text })),
        absence: core.absence,
      },
      accepted_decision_ids: accepted,
      open_hypothesis_ids: hypotheses.open_hypotheses.map((item) => item.hypothesis_id).slice(0, AI_NATIVE_ALPHA_CONTEXT_LIMITS.hypotheses),
      untested_rivals: hypotheses.rivals.filter((item) => item.state === "UNTESTED").length,
    };
    // Core texts are notes: one causal rule decides whether each text travels (a refused text leaves its id only).
    for (const target of [entry.core.core_idea, ...entry.core.invariants]) {
      if (target) items.push({ kind: "NOTE", ref: `core_entry:${target.entry_id}`, data_through_utc_ms: null, ids_only: false, apply: (admitted) => { if (!admitted) target.text = null; } });
    }
    alphas.push(entry);
  }

  const branch = input.branch && input.branch.child_session_id === session.session_id
    ? { branch_id: input.branch.branch_id, parent_session_id: input.branch.parent_session_id, depth: input.branch.depth } : null;
  if (!brief && alphas.length === 0 && !branch) return null;

  const payload: AlphaContextPayload = {
    schema_version: ALPHA_CONTEXT_SCHEMA_VERSION,
    brief: brief ? { brief_revision_id: brief.brief_revision_id, seq: brief.seq, question: brief.question, data: brief.data, keep_unchanged: brief.keep_unchanged,
      scope: brief.scope, text: "ADMITTED" } : null,
    branch,
    scope: { mode: input.scope.mode, scope_id: input.scope.scope_id, seq: input.scope.seq },
    alphas,
  };
  if (payload.brief) {
    const target = payload.brief;
    items.unshift({ kind: "NOTE", ref: `brief:${target.brief_revision_id}`, data_through_utc_ms: null, ids_only: false, apply: (admitted) => {
      if (admitted) return;
      target.question = null; target.data = null; target.keep_unchanged = null; target.scope = null; target.text = "NOT_ADMITTED";
    } });
  }
  const { admitted, exclusions } = admitItems(items, input.causal);
  const admittedSet = new Set(admitted);
  for (const item of items) item.apply(admittedSet.has(item));

  const block = alphaContextBlock(payload);
  return {
    payload,
    block,
    facts: {
      ref: block.ref,
      brief_seq: brief?.seq ?? null,
      core_revisions: alphas.map((item) => item.core.core_revision).filter((id): id is string => id !== null),
      profile_revisions: alphas.map((item) => item.profile_revision).filter((id): id is string => id !== null),
      scope_seq: input.scope.seq,
      branch_id: branch?.branch_id ?? null,
    },
    exclusions,
  };
}
