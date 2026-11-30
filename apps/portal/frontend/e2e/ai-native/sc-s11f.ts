/**
 * AI Native lane · S11-F1 scenarios on the published samples.
 *
 * Each scenario reuses a VS world and adds only the reads and writes its
 * journey drives; every body served and received is parsed by the
 * control-api zod in `stubs.ts`:
 *   - 04 inputs · `experiments/samples/incomplete` (a WORKSPACE_REVISION
 *     source of the `drafts/samples/draft-revision-contract.template`
 *     revision) → the person's plan inputs → one compile → the
 *     `ready-to-approve` plan re-keyed as the next revision (spec = the
 *     request) → READY_TO_APPROVE from the re-read.
 *   - 04 continuation · the S6 waiting batch (`s6WaitingOnReady`) with the
 *     `continuation/continuation-stop-stopped` sample re-keyed → Continue the
 *     rest (`continuation-start-active` re-keyed) → the open page steps each
 *     approved node (route 12 answered like `continuation-step-accepted`)
 *     until the server says DONE.
 *   - 06 capsules · `memoryScenario({ start: "child" })` with capsule export
 *     offered; the list and the bounded selection BUILT from the
 *     `memory/samples/capsule-manifest-redacted` + `capsule-export-receipt`
 *     samples; the import of that published manifest answered as a receipt on
 *     the contract (refs and redactions of the manifest, digest checked).
 *   - 01 / 05 brief + baseline · `memoryScenario()` with the S11-F1
 *     `briefs/samples` (save, conflict) and `baseline/samples` reads.
 * Nothing here runs a model, a QuantBT run, a parse or a gate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  ActionAffordance,
  AiNativeBatchContinuation,
  AiNativeCommandRead,
  AiNativeCommandSummary,
  AiNativeExperimentDetail,
  AiNativePlanRevision,
  SessionSnapshot,
} from "../../src/features/ai-native/api/types";
import {
  affordance,
  r3Sources,
  s5IncompletePlan,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Snapshot,
  s6DispatchResult,
  s6Read,
  s6ReadyPlan,
  s6Snapshot,
  s6WaitingOnReady,
  SID,
} from "../../src/features/ai-native/__tests__/fixtures";

import { AI_SAMPLES } from "./paths";
import { memoryRoutes, memoryScenario } from "./sc-memory";
import { idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { newId, now, overlaySnapshot, type StubSession } from "./world";

const NEUTRAL = "AI Native resource was not found.";
type Doc = { responses: Record<string, unknown>; error?: { status: number; body: unknown } };
const doc = (family: string, name: string): Doc => JSON.parse(readFileSync(join(AI_SAMPLES, family, "samples", `${name}.json`), "utf8")) as Doc;
const response = <T>(family: string, name: string, op: string): T => {
  const body = doc(family, name).responses[op];
  if (body === undefined) throw new Error(`sample ${family}/${name} has no ${op}`);
  return structuredClone(body) as T;
};

/* ================================================================ 04 plan inputs → READY */

export interface InputsS11F {
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  head: string;
  compiles: number;
}

export function inputsS11F(s: StubSession): InputsS11F {
  return s.ext.s11fInputs as InputsS11F;
}

/** The drafts samples are bare bodies (no `responses` map). */
const CONTRACT = JSON.parse(readFileSync(join(AI_SAMPLES, "drafts", "samples", "draft-revision-contract.template.json"), "utf8")) as Record<string, unknown> & {
  draft_id: string; revision_id: string; source_digest: string; etag: string;
};

/** The `incomplete` sample with its source moved to the template revision (the WORKSPACE_REVISION path BR-71 / B5-F15-02 reads). */
function incompleteOnRevision(): AiNativePlanRevision {
  const plan = s5IncompletePlan();
  return {
    ...plan,
    spec: { ...plan.spec, source: { kind: "WORKSPACE_REVISION", draft_id: CONTRACT.draft_id, revision_id: CONTRACT.revision_id, digest: CONTRACT.source_digest } },
  } as unknown as AiNativePlanRevision;
}

function inputsSnapshot(x: InputsS11F): SessionSnapshot {
  const plan = x.plans[x.head];
  return plan.compilation_status === "READY_TO_APPROVE" ? s5Snapshot({ plan }) : s5Snapshot({ plan, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } });
}

function inputsRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.s11fInputs) return null;
  const x = inputsS11F(s);
  const xpt = x.detail.experiment.experiment_id;
  let m: RegExpMatchArray | null;
  if (method === "GET") {
    if (sub.startsWith("/authoring/sources")) return ok(r3Sources([], []), "FE_FIXTURE r3Sources([], [])");
    if (sub === "/experiments") {
      const etag = `"xl-${x.detail.etag}"`;
      return revalidate(ctx, etag, { schema_version: "ai_native.experiment_list.v1", workspace_id: s.workspace_id, items: [x.detail.experiment], as_of_utc_ms: now(), complete: true, continuation: null, etag }, "SAMPLE experiments/ready-to-approve (experiment, head moved) in a list page");
    }
    if (sub === `/experiments/${xpt}`) return revalidate(ctx, x.detail.etag, x.detail, "SAMPLE experiments/ready-to-approve (head = the held plan revision)");
    if ((m = sub.match(/^\/plans\/([^/]+)$/))) {
      const plan = x.plans[decodeURIComponent(m[1])];
      return plan ? revalidate(ctx, plan.etag, plan, "SAMPLE experiments/incomplete (WORKSPACE_REVISION source) | ready-to-approve re-keyed") : refuse(404, "PLAN_NOT_READABLE", NEUTRAL, "BUILT AiNativeExperimentsErrorSchema");
    }
    if (sub === `/drafts/${CONTRACT.draft_id}/revisions/${CONTRACT.revision_id}/contract`) return revalidate(ctx, CONTRACT.etag, CONTRACT, "SAMPLE drafts/draft-revision-contract.template");
    return null;
  }
  if (sub === `/experiments/${xpt}/plans` && method === "POST") {
    const body = ctx.body as { expected_head_plan_revision_id?: string | null; spec?: Record<string, unknown>; idempotency_key?: string } | undefined;
    return idempotent(ctx, "s11f-compile", String(body?.idempotency_key), body, () => {
      if (body?.expected_head_plan_revision_id !== x.head) return refuse(409, "PLAN_HEAD_CONFLICT", "The plan head moved; reload it.", "BUILT AiNativeExperimentsErrorSchema");
      const head = x.plans[x.head];
      const ready = s5ReadyPlan();
      const plan = { ...ready, plan_revision_id: newId("pl"), parent_plan_revision_id: head.plan_revision_id, seq: head.seq + 1, author: { kind: "USER" }, spec: body.spec, created_at_utc_ms: now(), etag: `"an-plan-s11f-${head.seq + 1}"` } as unknown as AiNativePlanRevision;
      x.plans[plan.plan_revision_id] = plan;
      x.head = plan.plan_revision_id;
      x.compiles += 1;
      x.detail = { ...x.detail, experiment: { ...x.detail.experiment, head_plan_revision_id: plan.plan_revision_id }, etag: `"s11f-detail-${plan.seq}"` };
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok(plan, "SAMPLE experiments/ready-to-approve#aiNativePlanGetV1 re-keyed (new id, parent, seq, spec = the request)", 201);
    });
  }
  return null;
}

/** 04 on an INCOMPLETE single probe whose source is a workspace revision: the person's plan inputs compile it, no model. */
export function s11fInputsScenario(): Scenario {
  return {
    name: "s11f-verify-inputs",
    world: { workspace: "ws1" },
    setup(world) {
      const s = world.newSession({ id: SID, title: "Imported RSI probe", mode: "BUILD" });
      const plan = incompleteOnRevision();
      const base = s5ReadyDetail();
      s.ext.s11fInputs = {
        detail: { ...base, experiment: { ...base.experiment, head_plan_revision_id: plan.plan_revision_id }, etag: '"s11f-detail-2"' },
        plans: { [plan.plan_revision_id]: plan },
        head: plan.plan_revision_id,
        compiles: 0,
      } satisfies InputsS11F;
      s.ext.origin = "ENGINE snapshot + FE_FIXTURE s5Snapshot(SAMPLE experiments/incomplete, WORKSPACE_REVISION source)";
      world.exts.push({
        name: "s11f-inputs",
        snapshot: (sess, snap, url) => (sess.ext.s11fInputs ? overlaySnapshot(sess, inputsSnapshot(inputsS11F(sess)), url) : snap),
      });
    },
    route: (ctx) => inputsRoutes(ctx),
  };
}

/* ================================================================ 04 continuation */

export interface ContinuationS11F {
  detail: AiNativeExperimentDetail;
  plan: AiNativePlanRevision;
  commands: Record<string, AiNativeCommandRead>;
  continuation: AiNativeBatchContinuation;
  starts: number;
  steps: string[];
}

export function continuationS11F(s: StubSession): ContinuationS11F {
  return s.ext.s11fContinuation as ContinuationS11F;
}

/** A continuation sample re-keyed to this batch (experiment, approval, plan); the state, reason and seq are the sample's unless patched. */
function continuationOf(name: string, x: Pick<ContinuationS11F, "detail" | "plan">, patch: Partial<AiNativeBatchContinuation> = {}): AiNativeBatchContinuation {
  const sample = response<{ continuation: AiNativeBatchContinuation }>("experiments", `continuation/${name}`, "aiNativeExperimentContinuationV1").continuation;
  return { ...sample, experiment_id: x.detail.experiment.experiment_id, approval_id: x.detail.approvals[0]?.approval_id ?? null, plan_revision_id: x.plan.plan_revision_id, ...patch };
}

/** The approved nodes still waiting to be sent, in plan order. */
function waitingNodes(x: ContinuationS11F) {
  return (x.detail.head_nodes ?? []).filter((node) => node.disposition === "EXECUTE" && node.command && node.command.state === "READY" && !x.steps.includes(node.node_id));
}

function continuationSnapshot(s: StubSession, x: ContinuationS11F, url: URL): SessionSnapshot {
  const active = x.continuation.state === "ACTIVE";
  const snap = s6Snapshot({ ...x.detail, continuation: x.continuation }, x.plan);
  const start: ActionAffordance = active
    ? affordance({ action_id: "experiments.start_continuation", target_ref: x.plan.plan_revision_id, effect_class: "APPROVE_DISPATCH", approval_requirement: "CONFIRMATION", enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "already continuing · ACTIVE" })
    : affordance({ action_id: "experiments.start_continuation", target_ref: x.plan.plan_revision_id, effect_class: "APPROVE_DISPATCH", approval_requirement: "CONFIRMATION", enabled: waitingNodes(x).length > 0, reason_code: waitingNodes(x).length > 0 ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_NOT_IN_PHASE" });
  const stop = affordance({ action_id: "experiments.stop_continuation", target_ref: x.plan.plan_revision_id, effect_class: "TASK_CONTROL", enabled: active, reason_code: active ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_NOT_IN_PHASE" });
  return overlaySnapshot(s, { ...snap, available_actions: [...snap.available_actions, start, stop] }, url);
}

function continuationRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.s11fContinuation) return null;
  const x = continuationS11F(s);
  const xpt = x.detail.experiment.experiment_id;
  const detail = (): AiNativeExperimentDetail => ({ ...x.detail, continuation: x.continuation });
  let m: RegExpMatchArray | null;
  if (method === "GET") {
    if (sub.startsWith("/authoring/sources")) return ok(r3Sources([], []), "FE_FIXTURE r3Sources([], [])");
    if (sub === "/experiments") {
      const etag = `"xl-${x.detail.etag}-${x.continuation.seq}"`;
      return revalidate(ctx, etag, { schema_version: "ai_native.experiment_list.v1", workspace_id: s.workspace_id, items: [x.detail.experiment], as_of_utc_ms: now(), complete: true, continuation: null, etag }, "SAMPLE experiments/batch-* (experiment) in a list page");
    }
    if (sub === `/experiments/${xpt}`) return revalidate(ctx, `${x.detail.etag}-c${x.continuation.seq}-${x.continuation.state}`, detail(), "FE_FIXTURE s6WaitingOnReady (SAMPLE batch-agent-waiting + batch-ready) + SAMPLE continuation/* re-keyed");
    if ((m = sub.match(/^\/plans\/([^/]+)$/))) {
      return decodeURIComponent(m[1]) === x.plan.plan_revision_id ? revalidate(ctx, x.plan.etag, x.plan, "SAMPLE experiments/batch-ready (plan)") : refuse(404, "PLAN_NOT_READABLE", NEUTRAL, "BUILT AiNativeExperimentsErrorSchema");
    }
    if ((m = sub.match(/^\/commands\/([^/]+)$/))) {
      const read = x.commands[decodeURIComponent(m[1])];
      return read ? revalidate(ctx, read.etag, read, "SAMPLE experiments/admitted-evidence-pending via s6Read") : refuse(404, "COMMAND_NOT_READABLE", NEUTRAL, "BUILT AiNativeExperimentsErrorSchema");
    }
    return null;
  }
  const body = ctx.body as { action?: "START" | "STOP"; plan_revision_id?: string; expected_continuation_seq?: number; continuation_id?: string; idempotency_key?: string } | undefined;
  if (sub === `/experiments/${xpt}/continuation` && method === "POST") {
    return idempotent(ctx, "s11f-continuation", String(body?.idempotency_key), body, () => {
      if (body?.expected_continuation_seq !== x.continuation.seq) {
        const error = doc("experiments", "continuation/continuation-seq-conflict").error!;
        return { status: error.status, body: { ...(error.body as object), details: { current_control_seq: x.continuation.seq } }, origin: "SAMPLE continuation/continuation-seq-conflict (current seq re-keyed)" };
      }
      if (body.action === "START") {
        const next = waitingNodes(x)[0];
        if (!next) return refuse(409, "CONTROL_NOT_APPLICABLE", "Nothing is left to continue.", "BUILT AiNativeExperimentsErrorSchema");
        x.starts += 1;
        x.continuation = continuationOf("continuation-start-active", x, { continuation_id: x.continuation.continuation_id, seq: x.continuation.seq + 1, next_node_id: next.node_id, started_at_utc_ms: now(), stopped_at_utc_ms: null });
      } else {
        x.continuation = continuationOf("continuation-stop-stopped", x, { continuation_id: x.continuation.continuation_id, seq: x.continuation.seq + 1, stopped_at_utc_ms: now() });
      }
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok({ schema_version: "ai_native.batch_continuation.v1", continuation: x.continuation, replayed: false }, `SAMPLE continuation/continuation-${body.action === "START" ? "start-active" : "stop-stopped"} re-keyed`);
    });
  }
  if (sub === `/experiments/${xpt}/dispatch` && method === "POST") {
    return idempotent(ctx, "s11f-step", String(body?.idempotency_key), body, () => {
      const c = x.continuation;
      if (c.state !== "ACTIVE" || body?.continuation_id !== c.continuation_id || body.idempotency_key !== `continue:${c.continuation_id}:${c.next_node_id}`) {
        return refuse(409, "CONTROL_NOT_APPLICABLE", "The continuation is not active for this node.", "BUILT AiNativeExperimentsErrorSchema");
      }
      const node = (x.detail.head_nodes ?? []).find((item) => item.node_id === c.next_node_id)!;
      const approval = x.detail.approvals[0];
      const sent: AiNativeCommandSummary = { ...(node.command as AiNativeCommandSummary), state: "ADMITTED", seq: (node.command?.seq ?? 1) + 2, run_id: `rrun_${String(x.steps.length + 1).padStart(2, "0").repeat(16)}`, link_verified: true, next_action_ids: [], updated_at_utc_ms: now() };
      x.steps.push(node.node_id);
      x.commands[sent.command_id] = s6Read(sent, approval, "admitted");
      x.detail = {
        ...x.detail,
        commands: x.detail.commands.map((command) => (command.command_id === sent.command_id ? sent : command)),
        head_nodes: (x.detail.head_nodes ?? []).map((item) => (item.node_id === node.node_id ? { ...item, state: "ADMITTED", reason_code: null, command: sent } : item)),
        etag: `"s11f-step-${x.steps.length}"`,
      } as AiNativeExperimentDetail;
      const after = waitingNodes(x)[0];
      x.continuation = after
        ? { ...c, next_node_id: after.node_id }
        : { ...c, state: "DONE", reason_code: "NOTHING_REMAINING", next_node_id: null, stopped_at_utc_ms: now() };
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok({ ...s6DispatchResult(approval, sent, x.plan), continuation: x.continuation }, "FE_FIXTURE s6DispatchResult (SAMPLE dispatch/route12-accepted) + continuation, shape of continuation/continuation-step-accepted", 202);
    });
  }
  return null;
}

/** 04 on the approved S6 batch with a STOPPED continuation: Continue the rest, then the page steps each approved node until DONE. */
export function s11fContinuationScenario(): Scenario {
  return {
    name: "s11f-verify-continuation",
    world: { workspace: "ws1" },
    setup(world) {
      const s = world.newSession({ id: SID, title: "Three filters, two windows", mode: "BUILD" });
      const waiting = s6WaitingOnReady();
      const plan = s6ReadyPlan();
      const x: ContinuationS11F = { detail: waiting.detail, plan, commands: {}, continuation: null as unknown as AiNativeBatchContinuation, starts: 0, steps: [] };
      x.continuation = continuationOf("continuation-stop-stopped", x);
      s.ext.s11fContinuation = x;
      s.ext.origin = "ENGINE snapshot + FE_FIXTURE s6Snapshot(s6WaitingOnReady) + SAMPLE continuation/continuation-stop-stopped";
      world.exts.push({
        name: "s11f-continuation",
        snapshot: (sess, snap, url) => (sess.ext.s11fContinuation ? continuationSnapshot(sess, continuationS11F(sess), url) : snap),
      });
    },
    route: (ctx) => continuationRoutes(ctx),
  };
}

/* ================================================================ 06 capsule list / import */

export interface CapsulesS11F {
  lists: number;
  imports: Array<Record<string, unknown>>;
}

export function capsulesS11F(s: StubSession): CapsulesS11F {
  return s.ext.s11fCapsules as CapsulesS11F;
}

type Manifest = {
  capsule_id: string;
  alpha_id: string;
  manifest_digest: string;
  created_at_utc_ms: number;
  refs: Array<{ kind: string; id: string; state: string | null; body_digest: string | null }>;
  redactions: { count: number; by_reason: Record<string, number> };
};

/** The published redacted manifest (S7-8), as the person pastes it. */
export function publishedManifest(): Manifest & Record<string, unknown> {
  return response<Manifest & Record<string, unknown>>("memory", "capsule-manifest-redacted", "aiNativeCapsuleExportGetV1");
}

function capsuleList(s: StubSession): Record<string, unknown> {
  const manifest = publishedManifest();
  const receipt = response<{ ref_count: number; redacted_count: number }>("memory", "capsule-export-receipt", "aiNativeCapsuleExportCreateV1");
  return {
    schema_version: "ai_native.capsule_list.v1",
    session_id: s.session_id,
    items: [{ capsule_id: manifest.capsule_id, session_id: s.session_id, alpha_id: manifest.alpha_id, manifest_digest: manifest.manifest_digest, ref_count: receipt.ref_count,
      redacted_count: receipt.redacted_count, target: "WORKSPACE_DOWNLOAD", egress: { provider_egress: "NONE" }, created_at_utc_ms: manifest.created_at_utc_ms,
      retention: { state: "NO_POLICY", retained_until_utc_ms: null } }],
    next_cursor: null,
    complete: true,
    imports_enabled: true,
    available_actions: [affordance({ action_id: "capsules.import", target_ref: s.session_id, context_revision: s.context_revision, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })],
    etag: `"capsules-${s.session_id}-1"`,
    as_of_utc_ms: now(),
  };
}

function capsuleSelection(s: StubSession, alphaId: string): Record<string, unknown> {
  const manifest = publishedManifest();
  return {
    schema_version: "ai_native.capsule_selection.v1",
    session_id: s.session_id,
    alpha_id: alphaId,
    records: manifest.refs.filter((ref) => ref.kind === "OBSERVATION" || ref.kind === "ASSESSMENT").map((ref) => ({ record_id: ref.id, kind: ref.kind, run_id: null })),
    runs: manifest.refs.filter((ref) => ref.kind === "RUN").map((ref) => ({ run_id: ref.id, linked_by: "RECORD" })),
    experiments: manifest.refs.filter((ref) => ref.kind === "EXPERIMENT").map((ref) => ({ experiment_id: ref.id })),
    limits: { records: 32, runs: 9, experiments: 4 },
    truncated: { records: false, runs: false, experiments: false },
    excluded: { retracted: manifest.redactions.by_reason.RETRACTED ?? 0, not_readable: manifest.redactions.by_reason.NOT_READABLE ?? 0 },
    etag: `"selection-${s.session_id}"`,
    as_of_utc_ms: now(),
  };
}

function capsuleRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, url } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.s11fCapsules) return null;
  const x = capsulesS11F(s);
  if (method === "GET" && sub === "/capsules/exports" && url.searchParams.get("session_id") === s.session_id) {
    x.lists += 1;
    const body = capsuleList(s);
    return revalidate(ctx, String(body.etag), body, "BUILT AiNativeCapsuleListSchema from SAMPLE memory/capsule-manifest-redacted + capsule-export-receipt");
  }
  if (method === "GET" && sub === "/capsules/selection" && url.searchParams.get("session_id") === s.session_id) {
    const body = capsuleSelection(s, url.searchParams.get("alpha_id") ?? "");
    return revalidate(ctx, String(body.etag), body, "BUILT AiNativeCapsuleSelectionSchema from SAMPLE memory/capsule-manifest-redacted refs");
  }
  if (method === "POST" && sub === "/capsules/imports") {
    const body = ctx.body as { session_id?: string; manifest?: Record<string, unknown>; idempotency_key?: string } | undefined;
    return idempotent(ctx, "s11f-capsule-import", String(body?.idempotency_key), body, () => {
      const manifest = publishedManifest();
      if (body?.session_id !== s.session_id) return refuse(404, "AI_NATIVE_SESSION_NOT_FOUND", NEUTRAL);
      if (body.manifest?.capsule_id !== manifest.capsule_id || body.manifest?.manifest_digest !== manifest.manifest_digest || body.manifest?.schema_version !== "ai_native.capsule_manifest.v1") {
        return refuse(422, "AI_NATIVE_CAPSULE_IMPORT_DIGEST_MISMATCH", "The manifest does not match its digest.", "BUILT AiNativeMemoryErrorSchema");
      }
      const receipt = {
        schema_version: "ai_native.capsule_import.v1",
        import_id: newId("cim"),
        session_id: s.session_id,
        source_capsule_id: manifest.capsule_id,
        source_manifest_digest: manifest.manifest_digest,
        digest_verified: true,
        alpha_id: manifest.alpha_id,
        trust: "UNTRUSTED_REFERENCE_DATA",
        instructions: "NONE",
        refs: manifest.refs,
        ref_count: manifest.refs.length,
        redactions: { count: manifest.redactions.count, by_reason: { NOT_READABLE: 0, RETRACTED: 0, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0, ...manifest.redactions.by_reason, INVALID_REF: 0 } },
        actor_user_id: world.opts.principal,
        created_at_utc_ms: now(),
        replayed: false,
      };
      x.imports.push(receipt);
      return ok(receipt, "BUILT AiNativeCapsuleImportReceiptSchema (refs and redactions of SAMPLE memory/capsule-manifest-redacted)", 201);
    });
  }
  return null;
}

/** 06 on the VS-G child-draft session with capsule export offered: the capsule history in Details and an import of the published manifest. */
export function s11fCapsulesScenario(): Scenario {
  const base = memoryScenario({ start: "child" });
  return {
    ...base,
    name: "s11f-next-capsules",
    setup(world, stub) {
      base.setup?.(world, stub);
      world.byId.get(SID)!.ext.s11fCapsules = { lists: 0, imports: [] } satisfies CapsulesS11F;
      world.exts.push({
        name: "s11f-capsules",
        snapshot: (sess, snap) =>
          sess.ext.s11fCapsules
            ? ({ ...snap, available_actions: snap.available_actions.map((row) => (row.action_id === "capsules.prepare_export" ? { ...row, enabled: true, reason_code: "AI_NATIVE_REASON_NONE" } : row)) } as SessionSnapshot)
            : snap,
      });
    },
    route: (ctx) => capsuleRoutes(ctx) ?? memoryRoutes(ctx),
  };
}

/* ================================================================ 01 brief · 05 compare with baseline */

export interface BriefS11F {
  seq: number;
  history: Array<Record<string, unknown>>;
  saves: number;
  conflicts: number;
  baselineReads: Array<Record<string, string | null>>;
}

export function briefS11F(s: StubSession): BriefS11F {
  return s.ext.s11fBrief as BriefS11F;
}

function briefBody(s: StubSession, x: BriefS11F): Record<string, unknown> {
  const sample = response<Record<string, unknown> & { available_actions: ActionAffordance[] }>("briefs", "brief-empty", "aiNativeSessionBriefGetV1");
  return {
    ...sample,
    session_id: s.session_id,
    seq: x.seq,
    head: x.history[0] ?? null,
    history: x.history,
    available_actions: sample.available_actions.map((row) => ({ ...row, target_ref: s.session_id, context_revision: s.context_revision })),
    etag: `"an-brief-${s.session_id}-${x.seq}"`,
    as_of_utc_ms: now(),
  };
}

/** A revision saved elsewhere (another tab): the head moves without this page knowing. */
export function saveBriefElsewhere(s: StubSession, fields: Record<string, string | null>): number {
  const x = briefS11F(s);
  x.seq += 1;
  x.history = [{ brief_revision_id: newId("sbr"), seq: x.seq, fields, author_user_id: s.world.opts.principal, created_at_utc_ms: now() }, ...x.history].slice(0, 20);
  return x.seq;
}

function briefRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, url } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.s11fBrief) return null;
  const x = briefS11F(s);
  if (sub === `/sessions/${SID}/brief` && method === "GET") {
    const body = briefBody(s, x);
    return revalidate(ctx, String(body.etag), body, "SAMPLE briefs/brief-empty re-keyed (seq, head, history from the held revisions)");
  }
  if (sub === `/sessions/${SID}/brief/revisions` && method === "POST") {
    const body = ctx.body as { expected_seq?: number; fields?: Record<string, string | null>; idempotency_key?: string } | undefined;
    return idempotent(ctx, "s11f-brief", String(body?.idempotency_key), body, () => {
      if (body?.expected_seq !== x.seq) {
        x.conflicts += 1;
        const error = doc("briefs", "brief-two-revisions").error!;
        return { status: error.status, body: { ...(error.body as object), details: { current_brief_seq: x.seq } }, origin: "SAMPLE briefs/brief-two-revisions (error, current seq re-keyed)" };
      }
      saveBriefElsewhere(s, body.fields ?? {});
      x.saves += 1;
      return ok({ schema_version: "ai_native.session_brief_save.v1", revision: x.history[0], replayed: false }, "SAMPLE briefs/brief-two-revisions#aiNativeSessionBriefSaveV1 shape (the held revision)", 201);
    });
  }
  if (sub === `/sessions/${SID}/baseline-comparability` && method === "GET") {
    const experimentId = url.searchParams.get("experiment_id");
    const nodeId = url.searchParams.get("node_id");
    x.baselineReads.push({ experiment_id: experimentId, node_id: nodeId });
    const sample = response<Record<string, unknown> & { scope: Record<string, unknown>; etag: string }>("baseline", "baseline-probe-not-comparable", "aiNativeBaselineComparabilityGetV1");
    const etag = `${sample.etag.slice(0, -1)}-${experimentId ?? "none"}"`;
    const body = { ...sample, session_id: s.session_id, scope: { ...sample.scope, ...(experimentId ? { experiment_id: experimentId } : {}), node_id: nodeId }, etag, as_of_utc_ms: now() };
    return revalidate(ctx, etag, body, "SAMPLE baseline/baseline-probe-not-comparable re-keyed (session, scope, etag)");
  }
  return null;
}

/** 01 brief (context v1 on for the brief only) and 05 Compare with baseline on the VS-D readout session. */
export function s11fBriefScenario(): Scenario {
  const base = memoryScenario();
  return {
    ...base,
    name: "s11f-brief-baseline",
    setup(world, stub) {
      base.setup?.(world, stub);
      world.byId.get(SID)!.ext.s11fBrief = { seq: 0, history: [], saves: 0, conflicts: 0, baselineReads: [] } satisfies BriefS11F;
      world.exts.push({
        name: "s11f-brief",
        snapshot: (sess, snap) =>
          sess.ext.s11fBrief && !sess.latestTask
            ? ({ ...snap, axes: { ...snap.axes, effort_level: { level: null, label: null, source: null, task_id: null, task_kind: null, plan_revision_id: null, absence: "NO_TASK" } } } as SessionSnapshot)
            : snap,
      });
    },
    route: (ctx) => briefRoutes(ctx) ?? memoryRoutes(ctx),
  };
}
