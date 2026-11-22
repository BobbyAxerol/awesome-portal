/**
 * S11-K1 (A: §4.2, R2) · open hypotheses and rivals of an alpha, pure.
 *
 * A hypothesis is stored once, as an assessment record (S2 `assessments`:
 * hypothesis, rivals, observation ids, refs, evidence status, scope, author,
 * review status). This projection groups the live assessments by
 * (hypothesis text, scope) and reads the newest one of each group:
 * - open when its evidence is PENDING (`EVIDENCE_PENDING`) or INCONCLUSIVE
 *   (`INCONCLUSIVE`), or when it says SUPPORTED / CONTRADICTED in scope but
 *   is a proposal nobody recorded or accepted (`PROPOSAL_NOT_RECORDED`:
 *   pending evidence never becomes a fact);
 * - settled in its scope otherwise (a RECORDED SUPPORTED_IN_SCOPE /
 *   CONTRADICTED_IN_SCOPE assessment), and listed nowhere as open.
 * Every open hypothesis carries its sources: all assessment ids of the
 * group, the observation ids and the refs they cite. A retracted assessment
 * is a tombstone and counts for nothing.
 *
 * Rivals come from the assessments' `rivals` lists. A supported hypothesis
 * never refutes its rivals and a test not run (for budget or anything else)
 * never refutes anything: a rival stays UNTESTED until an assessment of its
 * own text exists in the same scope, and then reads that assessment's
 * status (ASSESSED). Nothing here writes, so the S10 profile write rules
 * (DX-295: the agent proposes, the user records / accepts / retracts) stay
 * the only way a hypothesis changes. The profile is keyed by alpha, so a
 * branch child reads the same hypotheses and rivals as its parent (nothing
 * is copied or reset; exposure stays the inherited ledger's).
 *
 * What it never does: read a store, parse prose beyond whitespace / case
 * folding of the grouping key, infer a status the record does not state, or
 * turn an absence into a verdict.
 */

import type { AiNativeOpenHypothesis, AiNativeProfileRef, AiNativeRival } from "../session.contract";
import { canonicalJson } from "../context/canonical";
import type { ProfileRecordRow } from "./profile.repository";

/** Bounds of the projection (the profile contract's array bounds). */
export const AI_NATIVE_HYPOTHESIS_LIMITS = Object.freeze({ assessments: 50, open: 50, rivals: 64, observations: 64, refs: 32, sources: 50 });

type EvidenceStatus = AiNativeOpenHypothesis["evidence_status"];
type Scope = AiNativeOpenHypothesis["scope"];

interface AssessmentFacts {
  record_id: string;
  hypothesis: string;
  rivals: string[];
  observation_ids: string[];
  refs: AiNativeProfileRef[];
  evidence_status: EvidenceStatus;
  review_status: "RECORDED" | "PROPOSED";
  scope: Scope;
  author_source: "USER" | "AGENT";
  created_at_utc_ms: number;
}

const STATUSES: ReadonlySet<string> = new Set(["PENDING", "INCONCLUSIVE", "SUPPORTED_IN_SCOPE", "CONTRADICTED_IN_SCOPE"]);

/** The grouping key of a text: whitespace collapsed, case folded (a rival and a hypothesis name the same claim by the same words). */
export function hypothesisKey(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

const scopeKey = (scope: Scope): string => canonicalJson({ lane: scope.lane ?? null, window: scope.window ?? null, fold: scope.fold ?? null });

function factsOf(row: ProfileRecordRow, accepted: ReadonlySet<string>): AssessmentFacts | null {
  const body = row.body as Record<string, unknown>;
  if (row.kind !== "ASSESSMENT" || typeof body.hypothesis !== "string" || body.hypothesis.trim() === "" || !STATUSES.has(String(body.evidence_status))) return null;
  const scope = (body.scope ?? null) as Scope | null;
  if (scope === null || typeof scope !== "object") return null;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "") : []);
  return {
    record_id: row.record_id,
    hypothesis: body.hypothesis,
    rivals: strings(body.rivals),
    observation_ids: strings(body.observation_ids),
    refs: Array.isArray(body.refs) ? body.refs as AiNativeProfileRef[] : [],
    evidence_status: body.evidence_status as EvidenceStatus,
    review_status: accepted.has(row.record_id) ? "RECORDED" : body.review_status === "RECORDED" ? "RECORDED" : "PROPOSED",
    scope: { lane: scope.lane ?? null, window: scope.window ?? null, fold: scope.fold ?? null },
    author_source: row.author_source,
    created_at_utc_ms: row.created_at_utc_ms,
  };
}

/** Why the newest assessment of a group leaves the hypothesis open; null when it is settled in its scope. */
export function openReasonOf(facts: Pick<AssessmentFacts, "evidence_status" | "review_status">): AiNativeOpenHypothesis["open_reason"] | null {
  if (facts.evidence_status === "PENDING") return "EVIDENCE_PENDING";
  if (facts.evidence_status === "INCONCLUSIVE") return "INCONCLUSIVE";
  return facts.review_status === "PROPOSED" ? "PROPOSAL_NOT_RECORDED" : null;
}

const newestFirst = (left: AssessmentFacts, right: AssessmentFacts) =>
  right.created_at_utc_ms - left.created_at_utc_ms || (left.record_id < right.record_id ? 1 : left.record_id > right.record_id ? -1 : 0);

export interface HypothesisProjection {
  open_hypotheses: AiNativeOpenHypothesis[];
  rivals: AiNativeRival[];
}

/**
 * Open hypotheses and rivals of the given assessment rows (any order; at most the newest 50 are read). `retracted`
 * and `accepted` are record ids of the rows' retractions and acceptances.
 */
export function projectHypotheses(rows: readonly ProfileRecordRow[], retracted: ReadonlySet<string>, accepted: ReadonlySet<string>): HypothesisProjection {
  const live = rows.filter((row) => !retracted.has(row.record_id)).map((row) => factsOf(row, accepted))
    .filter((item): item is AssessmentFacts => item !== null).sort(newestFirst).slice(0, AI_NATIVE_HYPOTHESIS_LIMITS.assessments);
  const groups = new Map<string, AssessmentFacts[]>();
  for (const item of live) {
    const key = `${hypothesisKey(item.hypothesis)}\u0000${scopeKey(item.scope)}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const open: AiNativeOpenHypothesis[] = [];
  const rivals: AiNativeRival[] = [];
  for (const members of groups.values()) {
    const head = members[0];
    const reason = openReasonOf(head);
    if (reason !== null && open.length < AI_NATIVE_HYPOTHESIS_LIMITS.open) {
      const refs = new Map<string, AiNativeProfileRef>();
      for (const ref of members.flatMap((item) => item.refs)) if (refs.size < AI_NATIVE_HYPOTHESIS_LIMITS.refs) refs.set(canonicalJson(ref), ref);
      open.push({
        hypothesis_id: head.record_id,
        hypothesis: head.hypothesis,
        scope: head.scope,
        evidence_status: head.evidence_status,
        review_status: head.review_status,
        open_reason: reason,
        sources: {
          assessment_ids: members.map((item) => item.record_id).slice(0, AI_NATIVE_HYPOTHESIS_LIMITS.sources),
          observation_ids: [...new Set(members.flatMap((item) => item.observation_ids))].slice(0, AI_NATIVE_HYPOTHESIS_LIMITS.observations),
          refs: [...refs.values()],
        },
        author_source: head.author_source,
        created_at_utc_ms: head.created_at_utc_ms,
      });
    }
    // Rivals of the group, first mention first; the same rival named twice is one row with both sources.
    const byRival = new Map<string, { text: string; sources: string[] }>();
    for (const item of members) {
      for (const text of item.rivals) {
        const key = hypothesisKey(text);
        const entry = byRival.get(key) ?? { text, sources: [] };
        if (!entry.sources.includes(item.record_id)) entry.sources.push(item.record_id);
        byRival.set(key, entry);
      }
    }
    for (const [key, entry] of byRival) {
      if (rivals.length >= AI_NATIVE_HYPOTHESIS_LIMITS.rivals) break;
      const assessed = groups.get(`${key}\u0000${scopeKey(head.scope)}`)?.[0] ?? null;
      rivals.push({
        rival: entry.text,
        of_hypothesis_id: head.record_id,
        scope: head.scope,
        state: assessed ? "ASSESSED" : "UNTESTED",
        assessed_hypothesis_id: assessed?.record_id ?? null,
        assessed_evidence_status: assessed?.evidence_status ?? null,
        sources: { assessment_ids: entry.sources.slice(0, AI_NATIVE_HYPOTHESIS_LIMITS.sources) },
      });
    }
  }
  return { open_hypotheses: open, rivals };
}
