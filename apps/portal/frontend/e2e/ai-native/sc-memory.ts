/**
 * AI Native lane · VS-D: 05 readout → Request review → decision draft →
 * 06 accept / reject → child draft → Register → Prepare next experiment.
 *
 * Bodies: the S7-B1 memory samples verbatim (`readout-available`,
 * `review-attempt-receipt`, `review-attempt-stale` reshaped by `s7Attempt`,
 * `decision-proposed-pending`, `decision-rejected`, `lineage-child`,
 * `compaction-page`, `profile-retracted-strength` via `s7Profile`), the S7
 * child-draft builders (`s7aDraft`, `s7aRegistration`, `s7aValidation`) and
 * the S5 `ready-to-approve` experiment for the hand-off to 04. The 05 research
 * reads (Evidence Hub, requested spec) are the FE `readFixture("available")`
 * bodies (research contracts, not AI Native: not parsed by the AI Native zod).
 * The actor is the samples' `usr_memory_a`. A review never runs QuantBT; an
 * accepted decision only redirects research.
 */
import type { ActionReasonCode, AiNativeDecision, AiNativeReadout, SessionSnapshot } from "../../src/features/ai-native/api/types";
import {
  draftRevision,
  DR,
  RUN_A,
  r3Sources,
  S4_SOURCE_BASE,
  S4_SOURCE_CANDIDATE,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Snapshot,
  s7aAccepted,
  s7aCompactions,
  s7aDraft,
  s7aLineage,
  s7aProposed,
  s7aRegistration,
  s7aRevisions,
  s7aSnapshot,
  s7aValidation,
  s7Actions,
  s7Attempt,
  s7Fixture,
  s7Profile,
  s7Readout,
  s7Sample,
  S7A1_DFT,
  S7_ALPHA,
  S7_PARENT,
  S7_PROFILE_REVISION,
  S7_PROFILE_REVISION_NEXT,
  SID,
} from "../../src/features/ai-native/__tests__/fixtures";

import { latestValidationBody } from "./s11-bodies"; // S11-A1
import { idempotent, ok, refuse, revalidate, sampleError, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { now, overlaySnapshot, type StubSession, type World } from "./world";

const MEM = "SAMPLE memory/";

interface MemoryState {
  phase: "read" | "child" | "verify";
  readout: AiNativeReadout;
  reviewId: string | null;
  reviewReads: number;
  decisions: AiNativeDecision[];
  pending: string | null;
  profileRevision: string;
  draft: boolean;
  registered: boolean;
  /** VS-G: the profile carries one exposure unit of the parent run and, once the child exists, the same unit inherited by it. */
  exposure: boolean;
  fixture: ReturnType<typeof s7Fixture>;
}

export interface MemoryOptions {
  exposure?: boolean;
  /** "child": the session starts on 06 with the child draft already created (VS-G). */
  start?: "read" | "child";
  /** Recovery rows: a memory error sample answering this write ("accept" → decision-accept-conflict, "observation" → finding-value-mismatch). */
  refuse?: "accept" | "observation";
  /** Seed a PROPOSED decision (06 accept rows). */
  proposed?: boolean;
}

export function memoryState(s: StubSession): MemoryState {
  return s.ext.memory as MemoryState;
}

export function seedMemory(world: World, options: MemoryOptions = {}): StubSession {
  const fixture = s7Fixture("not-requested", { registered: S7_PARENT });
  const child = options.start === "child";
  const s = world.newSession({ id: SID, title: "RSI filter readout", mode: child ? "BUILD" : "ASK", pinned: fixture.snapshot.context.pinned_refs });
  for (const e of fixture.activity) world.appendRaw(s, { task_id: e.task_id, turn_id: e.turn_id, attempt_id: e.attempt_id, type: e.type, payload: e.payload });
  const x: MemoryState = {
    phase: child ? "child" : "read",
    readout: { ...s7Readout("not-requested"), session_id: SID } as AiNativeReadout,
    reviewId: null,
    reviewReads: 0,
    decisions: [],
    pending: null,
    profileRevision: S7_PROFILE_REVISION,
    draft: child,
    registered: false,
    exposure: options.exposure === true,
    fixture,
  };
  if (options.refuse === "observation") x.readout = { ...s7Readout("available"), session_id: SID } as AiNativeReadout;
  if (options.proposed) {
    const proposed = s7aProposed();
    x.decisions = [proposed];
    x.pending = proposed.record_id;
  }
  s.ext.memory = x;
  s.ext.memoryRefuse = options.refuse ?? null;
  s.ext.exposures = { ...fixture.exposures, session_id: SID };
  s.ext.exposuresOrigin = "FE_FIXTURE readFixture(available).exposures";
  s.ext.origin = "ENGINE snapshot + FE_FIXTURE s7Fixture / s7aSnapshot (SAMPLE memory/*)";
  return s;
}

function snapshotOf(x: MemoryState): SessionSnapshot {
  if (x.phase === "verify") return s5Snapshot();
  if (x.phase === "child") return s7aSnapshot({ registered: x.registered, decision: x.pending, run: true });
  const review: ActionReasonCode = x.readout.review.state === "GENERATING" ? "AI_NATIVE_REASON_REVIEW_IN_PROGRESS" : "AI_NATIVE_REASON_NONE";
  return {
    ...x.fixture.snapshot,
    axes: { ...x.fixture.snapshot.axes, review: x.readout.review.state },
    available_actions: s7Actions({ review, registered: S7_PARENT, decision: x.pending }),
  };
}

/** BUILT on the contract (`AiNativeExposureUnit`, zod-checked): the parent run's unit; the child inherits it, never reset. */
const EXPOSURE_UNIT = { run_id: RUN_A, lane: "HISTORICAL", rows: 120, policy: "EXPOSURE_REQUIRES_REVIEW", holdout: "NOT_TRACKED", inherited_from: null } as const;

function profile(x: MemoryState) {
  const base = { ...s7Profile({ decisions: x.decisions }), profile_revision: x.profileRevision };
  if (!x.exposure) return base;
  return {
    ...base,
    exposure_units: [EXPOSURE_UNIT],
    inherited_exposures: x.draft ? [{ ...EXPOSURE_UNIT, inherited_from: { alpha_id: S7_ALPHA, alpha_version_id: S7_PARENT, draft_id: S7A1_DFT } }] : [],
  };
}

export function memoryRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, path } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.memory) return null;
  const x = memoryState(s);
  const body = ctx.body as Record<string, unknown> | undefined;
  let m: RegExpMatchArray | null;
  /* ---------------------------------------------- 05 research reads (FE fixture) */
  if (method === "GET" && path.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return { status: x.fixture.currentSource.status, body: x.fixture.currentSource.body, origin: "FE_FIXTURE readFixture(available).currentSource (research contract)" };
  if (method === "GET" && path.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return { status: x.fixture.hub.status, body: x.fixture.hub.body, origin: "FE_FIXTURE evidenceHub(HUB_VALUES) (research contract)" };
  if (method === "GET" && path.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return { status: x.fixture.requestedSpec.status, body: x.fixture.requestedSpec.body, origin: "FE_FIXTURE requestedSpec() (research contract)" };
  if (!sub) return null;
  if (method === "GET") {
    if (sub === `/sessions/${SID}/readout`) return revalidate(ctx, `${x.readout.etag}-${x.readout.review.state}`, x.readout, `${MEM}readout-available (review state per attempt)`);
    if ((m = sub.match(/^\/reviews\/([^/]+)$/)) && decodeURIComponent(m[1]) === x.reviewId) {
      x.reviewReads += 1;
      const state = x.reviewReads >= 2 ? "READY" : "GENERATING";
      if (state === "READY" && x.readout.review.state !== "READY") {
        const available = s7Readout("available");
        x.readout = { ...available, session_id: SID, review: { ...available.review, review_id: x.reviewId } } as AiNativeReadout;
        world.invalidate(s, "REVIEW_CHANGED");
      }
      const attempt = { ...s7Attempt(state, x.reviewId!), session_id: SID };
      return revalidate(ctx, `"rvw-${state}"`, attempt, `${MEM}review-attempt-stale reshaped by s7Attempt(${state})`);
    }
    if (sub === `/profiles/${S7_ALPHA}`) {
      const origin = x.exposure ? `${MEM}profile-retracted-strength via s7Profile + BUILT exposure_units / inherited_exposures (AiNativeExposureUnit)` : `${MEM}profile-retracted-strength via s7Profile`;
      return revalidate(ctx, `"prf-${x.profileRevision}-${x.decisions.map((d) => `${d.record_id}:${d.state}`).join(",")}-${x.draft ? "c" : "p"}"`, profile(x), origin);
    }
    if (sub === `/profiles/${S7_ALPHA}/lineage`) {
      const lineage = s7aLineage();
      return revalidate(ctx, lineage.etag, lineage, `${MEM}lineage-child`);
    }
    if (sub === `/sessions/${SID}/compactions`) return ok({ ...s7aCompactions(), session_id: SID }, `${MEM}compaction-page`);
    if (sub.startsWith(`/drafts/${S7A1_DFT}/revisions/${DR(2)}`)) return ok(draftRevision({ revision_id: DR(2), seq: 2, kind: "SAVE", parent_revision_id: DR(1) }, S4_SOURCE_CANDIDATE), "FE_FIXTURE draftRevision DR(2)");
    if (sub.startsWith(`/drafts/${S7A1_DFT}/revisions/${DR(1)}`)) return ok(draftRevision({ revision_id: DR(1), seq: 1 }, S4_SOURCE_BASE), "FE_FIXTURE draftRevision DR(1)");
    if (sub === `/drafts/${S7A1_DFT}/revisions`) return ok(s7aRevisions(), "FE_FIXTURE s7aRevisions()");
    if (sub === `/drafts/${S7A1_DFT}/previews`) return ok({ schema_version: "ai_native.preview_list.v1", draft_id: S7A1_DFT, items: [], current_preview_id: null, running_preview_id: null, as_of_utc_ms: now(), complete: true, continuation: null, etag: '"pv-none"' }, "BUILT empty preview list (AiNativePreviewListPageSchema)");
    if (sub === `/drafts/${S7A1_DFT}`) return x.draft ? ok(s7aDraft({ registered: x.registered }), "FE_FIXTURE s7aDraft()") : refuse(404, "AI_NATIVE_NOT_READABLE", "AI Native resource was not found.");
    if (sub.startsWith("/authoring/validations/")) return ok(s7aValidation(), "FE_FIXTURE s7aValidation()");
    // S11-A1: the B1 latest validation (BR-61) of the child draft: s7aValidation on DR(2) (the head)
    if (sub === "/authoring/validations" && ctx.url.searchParams.get("draft_id") === S7A1_DFT && x.draft) {
      const head = s7aDraft({ registered: x.registered }).head;
      const revisionId = ctx.url.searchParams.get("revision_id") ?? head.revision_id;
      const digest = revisionId === DR(1) ? draftRevision({ revision_id: DR(1), seq: 1 }, S4_SOURCE_BASE).source_digest : head.source_digest;
      const body = latestValidationBody(S7A1_DFT, revisionId, digest, s7aValidation());
      return revalidate(ctx, String(body.etag), body, "FE_FIXTURE s7aValidation() as BUILT AiNativeValidationLatestSchema");
    }
    // end S11-A1
    if (sub.startsWith("/authoring/registrations/")) return x.registered ? ok(s7aRegistration(), "FE_FIXTURE s7aRegistration()") : refuse(404, "AI_NATIVE_NOT_READABLE", "AI Native resource was not found.");
    if (sub.startsWith("/authoring/sources")) return ok(r3Sources([], [{ alpha_id: S7_ALPHA, alpha_version_id: S7_PARENT, version_label: "1.1.0", lifecycle_state: "DRAFT" }]), "FE_FIXTURE r3Sources(registered parent)");
    if (sub === "/analyses" || sub.startsWith("/analyses?")) return ok({ schema_version: "ai_native.analysis_list.v1", session_id: ctx.url.searchParams.get("session_id") ?? SID, items: [], as_of_utc_ms: now(), complete: true, continuation: null, etag: '"an-none"' }, "BUILT empty analysis list (AiNativeAnalysisListV1ResponseSchema)");
    if (sub === "/experiments" && x.phase !== "verify") return ok({ schema_version: "ai_native.experiment_list.v1", workspace_id: s.workspace_id, items: [], as_of_utc_ms: now(), complete: true, continuation: null, etag: '"xl-none"' }, "BUILT empty experiment list (AiNativeExperimentListV1ResponseSchema)");
    if (x.phase === "verify") {
      const detail = s5ReadyDetail();
      if (sub === "/experiments") return ok({ schema_version: "ai_native.experiment_list.v1", workspace_id: s.workspace_id, items: [detail.experiment], as_of_utc_ms: now(), complete: true, continuation: null, etag: '"xl-next"' }, "SAMPLE experiments/ready-to-approve (experiment) in a list page");
      if (sub === `/experiments/${detail.experiment.experiment_id}`) return revalidate(ctx, detail.etag, detail, "SAMPLE experiments/ready-to-approve#aiNativeExperimentGetV1");
      const plan = s5ReadyPlan();
      if (sub === `/plans/${plan.plan_revision_id}`) return revalidate(ctx, plan.etag, plan, "SAMPLE experiments/ready-to-approve#aiNativePlanGetV1");
    }
    return null;
  }
  if (s.ext.memoryRefuse === "accept" && method === "POST" && /^\/decisions\/[^/]+\/accept$/.test(sub)) {
    const e = sampleError("memory", "decision-accept-conflict");
    return { status: e.status, body: e.body, origin: "SAMPLE memory/decision-accept-conflict (error)" };
  }
  if (s.ext.memoryRefuse === "observation" && method === "POST" && sub === "/observations") {
    const e = sampleError("memory", "finding-value-mismatch");
    return { status: e.status, body: e.body, origin: "SAMPLE memory/finding-value-mismatch (error)" };
  }
  if (sub === "/reviews" && method === "POST") {
    return idempotent(ctx, "review", String(body?.idempotency_key), body, () => {
      const receipt = s7Sample<{ review_id: string }>("review-attempt-receipt", "aiNativeReviewRequestV1");
      x.reviewId = receipt.review_id;
      x.readout = { ...x.readout, review: { ...x.readout.review, state: "GENERATING", review_id: receipt.review_id, ordinal: 1, output: null } } as AiNativeReadout;
      world.invalidate(s, "REVIEW_CHANGED");
      return ok(receipt, `${MEM}review-attempt-receipt#aiNativeReviewRequestV1`, 202);
    });
  }
  if (sub === "/decisions" && method === "POST") {
    return idempotent(ctx, "decision", String(body?.idempotency_key), body, () => {
      const proposed = s7aProposed();
      x.decisions = [proposed];
      x.pending = proposed.record_id;
      world.invalidate(s, "REVIEW_CHANGED");
      return ok(proposed, `${MEM}decision-proposed-pending#aiNativeDecisionCreateV1`, 201);
    });
  }
  if ((m = sub.match(/^\/decisions\/([^/]+)\/accept$/)) && method === "POST") {
    return idempotent(ctx, "accept", String(body?.idempotency_key), body, () => {
      const target = x.decisions.find((d) => d.record_id === decodeURIComponent(m![1]));
      if (!target || target.state !== "PROPOSED") return refuse(409, "DECISION_NOT_PROPOSED", "This decision is not waiting for a decision.", "BUILT AiNativeErrorSchema");
      if (body?.expected_profile_revision !== x.profileRevision) return refuse(409, "PROFILE_REVISION_CONFLICT", "The profile changed; reload and review.", "BUILT AiNativeErrorSchema");
      const result = s7aAccepted(target, S7_PROFILE_REVISION_NEXT);
      x.decisions = [result.decision];
      x.pending = null;
      x.profileRevision = S7_PROFILE_REVISION_NEXT;
      world.invalidate(s, "REVIEW_CHANGED");
      return ok(result, "FE_FIXTURE s7aAccepted(SAMPLE decision-proposed-pending)");
    });
  }
  if ((m = sub.match(/^\/decisions\/([^/]+)\/reject$/)) && method === "POST") {
    return idempotent(ctx, "reject", String(body?.idempotency_key), body, () => {
      const id = decodeURIComponent(m![1]);
      const rejected = { ...s7Sample<AiNativeDecision>("decision-rejected", "aiNativeDecisionRejectV1"), record_id: id } as AiNativeDecision;
      x.decisions = x.decisions.map((d) => (d.record_id === id ? rejected : d));
      x.pending = null;
      world.invalidate(s, "REVIEW_CHANGED");
      return ok(rejected, `${MEM}decision-rejected#aiNativeDecisionRejectV1 (record id of the proposal)`);
    });
  }
  if (sub === "/drafts" && method === "POST") {
    return idempotent(ctx, "child", String(body?.idempotency_key), body, () => {
      x.draft = true;
      x.phase = "child";
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(s7aDraft(), "FE_FIXTURE s7aDraft()", 201);
    });
  }
  if (sub === "/authoring/registrations" && method === "POST") {
    return idempotent(ctx, "register", String(body?.idempotency_key), body, () => {
      x.registered = true;
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(s7aRegistration(), "FE_FIXTURE s7aRegistration()", 201);
    });
  }
  if (sub === "/experiments" && method === "POST") {
    return idempotent(ctx, "experiment", String(body?.idempotency_key), body, () => {
      x.phase = "verify";
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok({ schema_version: "ai_native.experiment_create.v1", experiment: s5ReadyDetail().experiment, plan_revision: s5ReadyPlan(), replayed: false }, "SAMPLE experiments/ready-to-approve (experiment + plan) in a create result", 201);
    });
  }
  return null;
}

export function memoryScenario(options: MemoryOptions = {}): Scenario {
  return {
    name: options.refuse ? `recovery-${options.refuse}` : options.exposure ? "vs-g" : "vs-d",
    world: { workspace: "ws_memory_a", principal: "usr_memory_a" },
    setup(world) {
      seedMemory(world, options);
      world.exts.push({
        name: "memory",
        snapshot: (s, snap, url) => {
          const x = s.ext.memory as MemoryState | undefined;
          return x ? overlaySnapshot(s, snapshotOf(x), url) : snap;
        },
      });
    },
    route: (ctx) => memoryRoutes(ctx),
  };
}
