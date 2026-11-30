/**
 * AI Native lane · S10 (S10-A1) scenarios on the wave-1 samples.
 *
 * Bodies:
 *   - `live/samples/analysis-cancel.*` (S10-B1 BR-40): the queued analysis a
 *     cancel targets and the CANCELLED answer, re-keyed to the stub session;
 *     the sample file names are swapped in the bundle (the `cancelled` file
 *     carries CANCEL_REQUESTED on a QUEUED attempt, the `cancel-requested`
 *     file carries CANCELLED), so each is picked by its `outcome`.
 *   - `live/samples/event.snapshot-invalidated.analysis.json` (BR-68): the
 *     ANALYSIS_ATTEMPT subject the cancel announces, re-keyed.
 *   - (the BR-78 view selection is answered for every session by `stubs.ts`).
 *   - S10-B2 memory shapes (`AiNativeRecordAcceptanceSchema`,
 *     `AiNativeCoreEntrySchema`, `AiNativeProfileCoreSchema`, BUILT and
 *     zod-checked) over the S7 memory scenario.
 * Every body served and received is parsed by the control-api zod in
 * `stubs.ts`. Nothing here runs a model, a QuantBT run or an analysis.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { AiNativeAnalysis, AiNativeObservation } from "../../src/features/ai-native/api/types";
import { affordance, S7_ALPHA, s7Profile, SID } from "../../src/features/ai-native/__tests__/fixtures";

import { CONTRACTS } from "./paths";
import { analysisScenario, analysisState } from "./sc-analysis";
import { memoryRoutes, memoryScenario, memoryState } from "./sc-memory";
import { idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { clone, digestOf, newId, now, type StubSession, type World } from "./world";

const LIVE = join(CONTRACTS, "ai-native", "live", "samples");
const liveSample = <T = Record<string, unknown>>(name: string): T => JSON.parse(readFileSync(join(LIVE, `${name}.json`), "utf8")) as T;

interface CancelSample {
  schema_version: string;
  analysis_id: string;
  attempt_id: string;
  attempt_ordinal: number;
  outcome: "CANCELLED" | "CANCEL_REQUESTED" | "ALREADY_CANCELLED";
  replayed: boolean;
  analysis: AiNativeAnalysis;
}

/** The B1 cancel sample with this outcome (the file names are swapped; the body decides). */
function cancelSample(outcome: CancelSample["outcome"]): CancelSample {
  for (const name of ["analysis-cancel.cancelled", "analysis-cancel.cancel-requested"]) {
    const body = liveSample<CancelSample>(name);
    if (body.outcome === outcome) return body;
  }
  throw new Error(`no live analysis-cancel sample with outcome ${outcome}`);
}

/** Re-keys one sample analysis document to a stub session (ids of the analysis and its attempt kept consistent). */
function rekeyAnalysis(doc: AiNativeAnalysis, s: StubSession, ids: { analysis: string; attempt: string }): AiNativeAnalysis {
  const out = clone(doc) as AiNativeAnalysis;
  const fromAttempt = out.attempts[0]?.attempt_id;
  return {
    ...out,
    analysis_id: ids.analysis,
    workspace_id: s.workspace_id,
    session_id: s.session_id,
    attempts: out.attempts.map((a) => ({ ...a, attempt_id: a.attempt_id === fromAttempt ? ids.attempt : a.attempt_id })),
    artifacts: out.artifacts.map((a) => ({ ...a, attempt_id: a.attempt_id === fromAttempt ? ids.attempt : a.attempt_id })),
  } as AiNativeAnalysis;
}

/* ================================================================ 02 cancel + events */

export interface CancelState {
  analysisId: string;
  attemptId: string;
  queued: AiNativeAnalysis;
  cancelled: AiNativeAnalysis | null;
  /** Each read of the analysis after the cancel answer: the validator the page sent and the status served. */
  rereads: Array<{ inm: string | null; status: number }>;
  eventSeq: number | null;
}

export function cancelState(s: StubSession): CancelState {
  return s.ext.s10cancel as CancelState;
}

function seedCancel(world: World): StubSession {
  const s = [...world.sessions.values()][0];
  const queuedSample = cancelSample("CANCEL_REQUESTED").analysis;
  const ids = { analysis: newId("an"), attempt: newId("ana") };
  const queued = { ...rekeyAnalysis(queuedSample, s, ids), etag: `W/"an-${ids.analysis}-q"` } as AiNativeAnalysis;
  const st = analysisState(s);
  st.analyses.set(ids.analysis, { id: ids.analysis, stages: null, doc: queued, gets: 0 });
  st.order.push(ids.analysis);
  s.ext.s10cancel = { analysisId: ids.analysis, attemptId: ids.attempt, queued, cancelled: null, rereads: [], eventSeq: null } satisfies CancelState;
  return s;
}

function cancelRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const s = [...world.sessions.values()].find((x) => x.ext.s10cancel);
  if (!s) return null;
  const x = cancelState(s);
  let m: RegExpMatchArray | null;
  if ((m = sub.match(/^\/analyses\/([^/]+)\/attempts\/(\d+)\/cancel$/)) && method === "POST") {
    if (decodeURIComponent(m[1]) !== x.analysisId) return refuse(404, "ANALYSIS_NOT_READABLE", "The analysis was not found.", "BUILT AiNativeAnalysisErrorSchema");
    if (Number(m[2]) !== 1) return refuse(404, "ANALYSIS_NOT_READABLE", "The analysis was not found.", "BUILT AiNativeAnalysisErrorSchema");
    const sample = cancelSample("CANCELLED");
    if (x.cancelled) {
      return ok({ ...sample, analysis_id: x.analysisId, attempt_id: x.attemptId, attempt_ordinal: 1, outcome: "ALREADY_CANCELLED", replayed: false, analysis: x.cancelled }, "SAMPLE live/analysis-cancel (CANCELLED body) · ALREADY_CANCELLED re-keyed");
    }
    const cancelled = { ...rekeyAnalysis(sample.analysis, s, { analysis: x.analysisId, attempt: x.attemptId }), spec: x.queued.spec, spec_digest: x.queued.spec_digest, etag: `W/"an-${x.analysisId}-c"` } as AiNativeAnalysis;
    x.cancelled = cancelled;
    analysisState(s).analyses.set(x.analysisId, { id: x.analysisId, stages: null, doc: cancelled, gets: 0 });
    const event = liveSample<{ payload: { subject: Record<string, unknown> } }>("event.snapshot-invalidated.analysis");
    /* The server appends the event with the write; here it lands just after the answer so the lane checks one order deterministically (answer, then event → conditional re-read). */
    setTimeout(() => {
      if (world.disposed) return;
      const appended = world.appendRaw(s, {
        type: "snapshot.invalidated",
        payload: { snapshot_revision: s.snapshot_revision + 1, reason_code: "ANALYSIS_CHANGED", subject: { ...event.payload.subject, id: x.attemptId, parent_id: x.analysisId } },
      });
      x.eventSeq = appended.sequence;
    }, 300);
    return ok({ ...sample, analysis_id: x.analysisId, attempt_id: x.attemptId, attempt_ordinal: 1, replayed: false, analysis: cancelled }, "SAMPLE live/analysis-cancel (outcome CANCELLED) re-keyed");
  }
  if ((m = sub.match(/^\/analyses\/([^/]+)$/)) && method === "GET" && decodeURIComponent(m[1]) === x.analysisId) {
    const doc = x.cancelled ?? x.queued;
    const reply = revalidate(ctx, String(doc.etag), doc, x.cancelled ? "SAMPLE live/analysis-cancel CANCELLED analysis (re-keyed)" : "SAMPLE live/analysis-cancel QUEUED analysis (re-keyed)");
    if (x.cancelled) x.rereads.push({ inm: ctx.headers["if-none-match"] ?? null, status: reply.status });
    return reply;
  }
  return null;
}

/** 02 with one queued analysis from the B1 sample (nothing advances it): Cancel, the CANCELLED answer, one ANALYSIS_ATTEMPT event. */
export function cancelScenario(): Scenario {
  const base = analysisScenario({ seed: "agent", title: "Cancel a queued analysis" });
  return {
    ...base,
    name: "s10-cancel",
    setup(world, stub) {
      base.setup?.(world, stub);
      seedCancel(world);
    },
    route: (ctx) => cancelRoutes(ctx) ?? base.route?.(ctx) ?? null,
  };
}

/* ================================================================ 05 proposals, retract, core */

export interface ProfileS10 {
  proposalId: string;
  retractId: string;
  accepted: { acceptance_id: string; actor_user_id: string; at_utc_ms: number } | null;
  retracted: { retraction_id: string; actor_user_id: string; reason: string; at_utc_ms: number } | null;
  core: {
    core_revision: string | null;
    revision_seq: number | null;
    core_idea: Record<string, unknown> | null;
    invariants: Array<Record<string, unknown>>;
    approved_by: string | null;
    approved_at_utc_ms: number | null;
    drafts: Array<Record<string, unknown>>;
    absence: "NOT_RECORDED" | null;
  };
}

export function profileS10(s: StubSession): ProfileS10 {
  return s.ext.s10profile as ProfileS10;
}

const ACTOR = "usr_memory_a";

function proposals(p: ProfileS10): AiNativeObservation[] {
  const template = s7Profile().observations.find((o) => !o.retracted) as AiNativeObservation;
  const agent = (id: string, assertion: string) =>
    ({ ...clone(template), record_id: id, assertion, review_status: "PROPOSED", author: { actor_user_id: ACTOR, source: "AGENT" }, retracted: null, accepted: null }) as AiNativeObservation;
  const first = agent(p.proposalId, "gate timing shifts entries by one bar on this window");
  const second = agent(p.retractId, "the fee model is the dominant driver of the gap");
  return [
    p.accepted ? ({ ...first, review_status: "RECORDED", accepted: p.accepted } as AiNativeObservation) : first,
    p.retracted ? ({ ...second, retracted: p.retracted } as AiNativeObservation) : second,
  ];
}

function profileBody(s: StubSession) {
  const x = memoryState(s);
  const p = profileS10(s);
  const base = s7Profile({ decisions: x.decisions });
  return { ...base, profile_revision: x.profileRevision, observations: [...proposals(p), ...base.observations], core: p.core };
}

function coreEntry(s: StubSession, kind: "CORE_IDEA" | "INVARIANT", text: string, sessionId: string | null) {
  return { entry_id: newId("cor"), workspace_id: s.workspace_id, alpha_id: S7_ALPHA, kind, text, refs: [], author: { actor_user_id: ACTOR, source: "USER" }, session_id: sessionId, created_at_utc_ms: now() };
}

function profileRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.s10profile) return null;
  const p = profileS10(s);
  const body = ctx.body as Record<string, unknown> | undefined;
  let m: RegExpMatchArray | null;
  if (sub === `/profiles/${S7_ALPHA}` && method === "GET") {
    const doc = profileBody(s);
    return revalidate(ctx, `"prf-s10-${digestOf(doc).slice(7, 23)}"`, doc, "SAMPLE memory/profile-retracted-strength via s7Profile + BUILT S10-B2 proposals / acceptance / core (zod)");
  }
  if ((m = sub.match(/^\/profile-records\/([^/]+)\/accept$/)) && method === "POST") {
    const id = decodeURIComponent(m[1]);
    return idempotent(ctx, "record-accept", String(body?.idempotency_key), { id, ...body }, () => {
      if (id !== p.proposalId || p.accepted) return refuse(409, "RECORD_NOT_ACCEPTABLE", "This record is not an open agent proposal.", "BUILT AiNativeMemoryErrorSchema");
      p.accepted = { acceptance_id: newId("rac"), actor_user_id: ACTOR, at_utc_ms: now() };
      world.invalidate(s, "REVIEW_CHANGED");
      return ok({ schema_version: "ai_native.record_acceptance.v1", acceptance_id: p.accepted.acceptance_id, record_id: id, actor_user_id: ACTOR, at_utc_ms: p.accepted.at_utc_ms }, "BUILT AiNativeRecordAcceptanceSchema (S10-B2)");
    });
  }
  if ((m = sub.match(/^\/profile-records\/([^/]+)\/retract$/)) && method === "POST") {
    const id = decodeURIComponent(m[1]);
    return idempotent(ctx, "record-retract", String(body?.idempotency_key), { id, ...body }, () => {
      if (id !== p.retractId || p.retracted) return refuse(409, "RECORD_NOT_RETRACTABLE", "This record cannot be retracted.", "BUILT AiNativeMemoryErrorSchema");
      p.retracted = { retraction_id: newId("rtr"), actor_user_id: ACTOR, reason: String(body?.reason ?? ""), at_utc_ms: now() };
      world.invalidate(s, "REVIEW_CHANGED");
      return ok({ schema_version: "ai_native.record_retraction.v1", record_id: id, ...p.retracted }, "BUILT AiNativeRecordRetractionSchema (S7-5)");
    });
  }
  if (sub === `/profiles/${S7_ALPHA}/core-entries` && method === "POST") {
    return idempotent(ctx, "core-entry", String(body?.idempotency_key), body, () => {
      const entry = coreEntry(s, body?.kind === "INVARIANT" ? "INVARIANT" : "CORE_IDEA", String(body?.text ?? ""), (body?.session_id as string | null | undefined) ?? null);
      p.core = { ...p.core, drafts: [...p.core.drafts, entry] };
      world.invalidate(s, "REVIEW_CHANGED");
      return ok(entry, "BUILT AiNativeCoreEntrySchema (S10-B2)", 201);
    });
  }
  if (sub === `/profiles/${S7_ALPHA}/core/approve` && method === "POST") {
    return idempotent(ctx, "core-approve", String(body?.idempotency_key), body, () => {
      if ((body?.expected_core_revision ?? null) !== p.core.core_revision) {
        return refuse(409, "CORE_REVISION_CONFLICT", "The core changed; reload it.", "BUILT AiNativeMemoryErrorSchema", { current_core_revision: p.core.core_revision });
      }
      const all = [...(p.core.core_idea ? [p.core.core_idea] : []), ...p.core.invariants, ...p.core.drafts];
      const byId = new Map(all.map((e) => [String(e.entry_id), e]));
      const idea = body?.core_idea_entry_id ? byId.get(String(body.core_idea_entry_id)) ?? null : null;
      const invariants = ((body?.invariant_entry_ids as string[] | undefined) ?? []).map((id) => byId.get(id)).filter((e): e is Record<string, unknown> => e !== undefined);
      const chosen = new Set([idea?.entry_id, ...invariants.map((e) => e.entry_id)]);
      const seq = (p.core.revision_seq ?? 0) + 1;
      p.core = { core_revision: newId("crv"), revision_seq: seq, core_idea: idea, invariants, approved_by: ACTOR, approved_at_utc_ms: now(), drafts: p.core.drafts.filter((e) => !chosen.has(e.entry_id)), absence: null };
      world.invalidate(s, "REVIEW_CHANGED");
      return ok({ schema_version: "ai_native.profile_core_approve.v1", core: p.core }, "BUILT AiNativeCoreApproveResultSchema (S10-B2)");
    });
  }
  return null;
}

/** 05 on the S7 memory session with two AGENT proposals, `records.accept` and `profile_core.approve` offered, no approved core yet. */
export function proposalScenario(): Scenario {
  const base = memoryScenario();
  return {
    ...base,
    name: "s10-proposals",
    setup(world, stub) {
      base.setup?.(world, stub);
      const s = world.byId.get(SID)!;
      s.ext.s10profile = {
        proposalId: newId("obs"),
        retractId: newId("obs"),
        accepted: null,
        retracted: null,
        core: { core_revision: null, revision_seq: null, core_idea: null, invariants: [], approved_by: null, approved_at_utc_ms: null, drafts: [], absence: "NOT_RECORDED" },
      } satisfies ProfileS10;
      world.exts.push({
        name: "s10-profile",
        snapshot: (_s, snap) => ({
          ...snap,
          available_actions: [
            ...snap.available_actions.filter((a) => a.action_id !== "records.accept" && a.action_id !== "profile_core.approve"),
            affordance({ action_id: "records.accept", target_ref: null, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" }),
            affordance({ action_id: "profile_core.approve", target_ref: S7_ALPHA, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" }),
          ],
        }),
      });
    },
    route: (ctx) => profileRoutes(ctx) ?? memoryRoutes(ctx),
  };
}
