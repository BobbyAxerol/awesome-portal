/**
 * AI Native lane · VS-B fixture path: 03 Check → Register DRAFT → Prepare
 * experiment → 04 Approve & run on the FIXTURE run authority.
 *
 * Bodies: the FE fixture builders of S4-A2 (`pathAFixture("applied")`,
 * `r3Snapshot`, `r3Validation`, `r3Registration`, `r3Sources`) and the S5-B1
 * experiment samples (`ready-to-approve`, `approved-intent`,
 * `admitted-evidence-pending`, read verbatim through `s5*`). The run is
 * admitted by the scripted FIXTURE authority a few seconds after approval:
 * every run id the screen shows must carry `· FIXTURE`. This is the
 * "fixture path" of VS-B; the real VS-B (real parse / gates / register /
 * preflight / run) stays NOT_RUN (BR-04, BR-66).
 */
import type { AiNativeCommandRead, AiNativeExperimentDetail, SessionSnapshot } from "../../src/features/ai-native/api/types";
import {
  affordance,
  barsPage,
  DFT,
  draftRevision,
  marketBinding,
  MKT,
  pathAFixture,
  r3ParityList,
  r3Registration,
  r3Snapshot,
  r3Sources,
  r3Validation,
  S4_SOURCE_CANDIDATE,
  s5ApprovedDetail,
  s5Command,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Receipt,
  s5Snapshot,
  s5Summary,
  S5_CMD,
  S5_XPT,
  SID,
} from "../../src/features/ai-native/__tests__/fixtures";

import { idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { latestValidationBody, noContractBody } from "./s11-bodies"; // S11-A1
import { now, overlaySnapshot, type StubSession, type World } from "./world";

const FX = "FE_FIXTURE";

interface AuthoringState {
  phase: "refine" | "verify";
  validationId: string | null;
  registered: boolean;
  detail: AiNativeExperimentDetail | null;
  command: AiNativeCommandRead | null;
  admitAfterMs: number;
}

export function authoringState(s: StubSession): AuthoringState {
  return s.ext.authoring as AuthoringState;
}

function refineSnapshot(x: AuthoringState): SessionSnapshot {
  if (!x.validationId) return r3Snapshot("NOT_CHECKED");
  const snap = r3Snapshot("PASS", { validationId: x.validationId, registered: x.registered });
  if (!x.registered) return snap;
  return { ...snap, available_actions: [...snap.available_actions, affordance({ action_id: "experiments.prepare", target_ref: null, effect_class: "PREPARE_EXPERIMENT" })] };
}

function verifySnapshot(x: AuthoringState): SessionSnapshot {
  if (!x.command) return s5Snapshot();
  return s5Snapshot({ approval: "VALID", command: s5Summary(x.command), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
}

export function seedAuthoring(world: World, options: { admitAfterMs?: number } = {}): StubSession {
  const s = world.newSession({ id: SID, title: "Own window for the gate", mode: "BUILD" });
  const x: AuthoringState = { phase: "refine", validationId: null, registered: false, detail: null, command: null, admitAfterMs: options.admitAfterMs ?? 2500 };
  s.ext.authoring = x;
  s.ext.origin = "ENGINE snapshot + FE_FIXTURE r3Snapshot / s5Snapshot";
  return s;
}

function draft(x: AuthoringState) {
  const applied = pathAFixture("applied");
  if (!x.registered) return applied.draft;
  const receipt = r3Registration();
  return { ...applied.draft, registration: { state: "DRAFT" as const, alpha_version_id: receipt.alpha_version_id, registration_id: receipt.registration_id } };
}

export function authoringRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, url } = ctx;
  const s = world.byId.get(SID);
  if (!s) return null;
  const x = authoringState(s);
  const body = ctx.body as Record<string, unknown> | undefined;
  let m: RegExpMatchArray | null;
  /* ------------------------------------------------------------- 03 reads */
  if (method === "GET") {
    if (sub.startsWith(`/market-context/${MKT}/bars`)) return revalidate(ctx, '"bars-1"', barsPage(), `${FX} barsPage()`);
    if (sub === `/market-context/${MKT}`) return revalidate(ctx, '"mkt-1"', marketBinding(), `${FX} marketBinding()`);
    if (sub.startsWith("/authoring/sources")) {
      return ok(r3Sources([draft(x)], [{ alpha_id: "sma-regime-example", alpha_version_id: "av_sma-regime-example_1.0.0", version_label: "1.0.0", lifecycle_state: "DRAFT" }]), `${FX} r3Sources(…)`);
    }
    if ((m = sub.match(/^\/authoring\/validations\/([^/]+)$/))) {
      return x.validationId && decodeURIComponent(m[1]) === x.validationId ? ok(r3Validation("PASS"), `${FX} r3Validation(PASS)`) : refuse(404, "AI_NATIVE_NOT_READABLE", "AI Native resource was not found.");
    }
    // S11-A1: the B1 latest validation (BR-61) and static contract read (BR-60) of the fixture draft
    if (sub === "/authoring/validations" && url.searchParams.get("draft_id") === DFT) {
      const head = draft(x).head;
      const revisionId = url.searchParams.get("revision_id") ?? head.revision_id;
      const revision = pathAFixture("applied").revisions.find((r) => r.revision_id === revisionId) ?? null;
      const digest = revisionId === head.revision_id ? head.source_digest : revision?.source_digest ?? head.source_digest;
      const body = latestValidationBody(DFT, revisionId, digest, x.validationId ? r3Validation("PASS") : null);
      return revalidate(ctx, String(body.etag), body, `${FX} r3Validation(PASS) as BUILT AiNativeValidationLatestSchema`);
    }
    if ((m = sub.match(/^\/drafts\/([^/]+)\/revisions\/([^/]+)\/contract$/)) && decodeURIComponent(m[1]) === DFT) {
      const id = decodeURIComponent(m[2]);
      const head = draft(x).head;
      const revision = pathAFixture("applied").revisions.find((r) => r.revision_id === id) ?? null;
      const body = noContractBody(DFT, id, id === head.revision_id ? head.source_digest : revision?.source_digest ?? head.source_digest);
      return revalidate(ctx, String(body.etag), body, "SAMPLE drafts/draft-revision-contract.no-contract re-keyed");
    }
    // end S11-A1
    if ((m = sub.match(/^\/authoring\/registrations\/([^/]+)$/))) {
      return x.registered ? ok(r3Registration(), `${FX} r3Registration()`) : refuse(404, "AI_NATIVE_NOT_READABLE", "AI Native resource was not found.");
    }
    if ((m = sub.match(/^\/drafts\/([^/]+)\/revisions\/([^/]+)$/)) && decodeURIComponent(m[1]) === DFT) {
      const id = decodeURIComponent(m[2]);
      const applied = pathAFixture("applied");
      const doc = applied.revisions.find((r) => r.revision_id === id) ?? draftRevision({ revision_id: id }, S4_SOURCE_CANDIDATE);
      return ok(doc, `${FX} pathAFixture(applied).revisions`);
    }
    if ((m = sub.match(/^\/drafts\/([^/]+)\/previews$/)) && decodeURIComponent(m[1]) === DFT) {
      const applied = pathAFixture("applied");
      return ok(url.searchParams.get("mode") === "REFACTOR_PARITY" ? r3ParityList([]) : applied.list, `${FX} previews list`);
    }
    if ((m = sub.match(/^\/drafts\/([^/]+)$/)) && decodeURIComponent(m[1]) === DFT) {
      const doc = draft(x);
      return revalidate(ctx, `${doc.etag}${x.registered ? "-reg" : ""}`, doc, `${FX} pathAFixture(applied).draft`);
    }
    if ((m = sub.match(/^\/previews\/([^/?]+)$/))) {
      const doc = pathAFixture("applied").previews.find((p) => p.preview_id === decodeURIComponent(m![1]));
      return doc ? revalidate(ctx, doc.etag, doc, `${FX} previewDoc`) : refuse(404, "PREVIEW_NOT_READABLE", "AI Native resource was not found.", "BUILT AiNativeDraftsErrorSchema");
    }
    /* ----------------------------------------------------------- 04 reads */
    if (sub === "/experiments" && x.detail) {
      const etag = `"xl-${x.detail.etag}"`;
      return revalidate(ctx, etag, { schema_version: "ai_native.experiment_list.v1", workspace_id: s.workspace_id, items: [x.detail.experiment], as_of_utc_ms: now(), complete: true, continuation: null, etag }, "SAMPLE experiments/ready-to-approve (experiment) in a list page");
    }
    if (sub === `/experiments/${S5_XPT}` && x.detail) return revalidate(ctx, x.detail.etag, x.detail, "SAMPLE experiments/* via s5ReadyDetail / s5ApprovedDetail");
    if ((m = sub.match(/^\/plans\/([^/]+)$/))) {
      const plan = s5ReadyPlan();
      return decodeURIComponent(m[1]) === plan.plan_revision_id ? revalidate(ctx, plan.etag, plan, "SAMPLE experiments/ready-to-approve#aiNativePlanGetV1") : refuse(404, "PLAN_NOT_READABLE", "AI Native resource was not found.", "BUILT AiNativeExperimentsErrorSchema");
    }
    if (sub === `/commands/${S5_CMD}` && x.command) return revalidate(ctx, x.command.etag, x.command, "SAMPLE experiments/outcome-unknown|admitted-evidence-pending via s5Command");
    return null;
  }
  /* ---------------------------------------------------------------- writes */
  if (sub === "/authoring/validations" && method === "POST") {
    return idempotent(ctx, "validate", String(body?.idempotency_key), body, () => {
      const record = r3Validation("PASS");
      x.validationId = record.validation_id;
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(record, `${FX} r3Validation(PASS)`, 201);
    });
  }
  if (sub === "/authoring/registrations" && method === "POST") {
    return idempotent(ctx, "register", String(body?.idempotency_key), body, () => {
      x.registered = true;
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(r3Registration(), `${FX} r3Registration()`, 201);
    });
  }
  if (sub === "/experiments" && method === "POST") {
    return idempotent(ctx, "experiment", String(body?.idempotency_key), body, () => {
      x.phase = "verify";
      x.detail = s5ReadyDetail();
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok({ schema_version: "ai_native.experiment_create.v1", experiment: s5ReadyDetail().experiment, plan_revision: s5ReadyPlan(), replayed: false }, "SAMPLE experiments/ready-to-approve (experiment + plan) in a create result", 201);
    });
  }
  if (sub === `/experiments/${S5_XPT}/approvals` && method === "POST") {
    return idempotent(ctx, "approve", String(body?.idempotency_key), body, () => {
      x.detail = s5ApprovedDetail("ready");
      x.command = s5Command("ready");
      world.invalidate(s, "EXPERIMENT_CHANGED");
      world.later(x.admitAfterMs, () => {
        /* the scripted FIXTURE run authority admits the run */
        x.command = s5Command("admitted");
        x.detail = s5ApprovedDetail("admitted");
        world.invalidate(s, "EXPERIMENT_CHANGED");
      }, s);
      return ok(s5Receipt(), "SAMPLE experiments/approved-intent#aiNativeExperimentApproveV1", 202);
    });
  }
  return null;
}

export function authoringScenario(options: { admitAfterMs?: number } = {}): Scenario {
  return {
    name: "vs-b-fixture",
    world: { workspace: "ws1" },
    setup(world) {
      seedAuthoring(world, options);
      world.exts.push({
        name: "authoring",
        snapshot: (s, snap, url) => {
          const x = s.ext.authoring as AuthoringState | undefined;
          if (!x) return snap;
          return overlaySnapshot(s, x.phase === "refine" ? refineSnapshot(x) : verifySnapshot(x), url);
        },
      });
    },
    route: (ctx) => authoringRoutes(ctx),
  };
}
