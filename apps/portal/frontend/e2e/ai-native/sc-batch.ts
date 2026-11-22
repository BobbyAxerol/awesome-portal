/**
 * AI Native lane · VS-C on screen 04 batch: a.w1 OUTCOME_UNKNOWN → the
 * screen's own reconciles (UNKNOWN, then FOUND) → the same run everywhere →
 * approval EXPIRED → Review remaining work → re-approve; carried and reused
 * keys unchanged.
 *
 * Bodies: the S6-B1 samples verbatim (`batch-recover`, `batch-remaining`,
 * `batch-ready` plan) through the FE builders `s6Detail`, `s6PlanOf`,
 * `s6Read`, `s6Snapshot`; the reconcile answers and the re-approval receipt
 * are composed on the frozen contract exactly as `verifyBatch.test.tsx`
 * composes them (no sample exists for route 8 answers or a remaining-plan
 * approval) and parsed by the control-api zod. Nothing dispatches by itself.
 */
import type {
  AiNativeApproval,
  AiNativeCommandReconcileResult,
  AiNativeCommandRead,
  AiNativeCommandSummary,
  AiNativeExperimentDetail,
  AiNativePlanRevision,
} from "../../src/features/ai-native/api/types";
import { r3Sources, s5Sample, s6Detail, s6Node, s6PlanOf, s6Read, s6ReadyPlan, s6Snapshot, SID } from "../../src/features/ai-native/__tests__/fixtures";
import { sampleError } from "./stubs";

import { idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { newId, now, overlaySnapshot, type StubSession, type World } from "./world";

interface BatchState {
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  commands: Record<string, AiNativeCommandRead>;
  rec: AiNativeExperimentDetail;
  admitted: AiNativeCommandSummary;
  unknown: AiNativeCommandSummary;
  reconciles: number;
  /** answer of each reconcile in order; the screen must stop once FOUND */
  answers: Array<"UNKNOWN" | "FOUND">;
  remaining: AiNativePlanRevision | null;
  /** Recovery rows: the approvals POST answers this contract error sample. */
  approvalsRefusal: { status: number; body: unknown; origin: string } | null;
}

export interface BatchOptions {
  /** "ready": the `batch-ready` sample, nothing run yet (recovery rows). */
  start?: "recover" | "ready";
  /** An experiments error sample name answering the approvals POST. */
  refuseApprovals?: string;
}

const nodeOf = (detail: AiNativeExperimentDetail, key: string) => (detail.head_nodes ?? []).find((node) => node.node_key === key)!;

function recoverBefore(): Pick<BatchState, "detail" | "rec" | "admitted" | "unknown"> & { plan: AiNativePlanRevision; valid: AiNativeApproval } {
  const rec = s6Detail("batch-recover");
  const admitted = rec.commands[0];
  const valid: AiNativeApproval = { ...rec.approvals[0], effective: "VALID" };
  const unknown: AiNativeCommandSummary = { ...admitted, state: "OUTCOME_UNKNOWN", run_id: null, link_verified: false, seq: 3, retry_class: "RECONCILE_FIRST", next_action_ids: ["commands.reconcile"] };
  const aw1 = nodeOf(rec, "a.w1");
  const detail: AiNativeExperimentDetail = {
    ...rec,
    approvals: [valid],
    commands: [unknown],
    head_nodes: (rec.head_nodes ?? []).map((node) =>
      node.node_key === "a.w1" ? s6Node(node, { state: "OUTCOME_UNKNOWN", command: unknown }) : node.disposition === "EXECUTE" ? s6Node(node, { state: "READY", reason_code: null }) : node,
    ),
    counts: { ...(rec.counts as NonNullable<typeof rec.counts>), admitted_new_runs: 0, unresolved_nodes: 1 },
    task_state: "RUNNING",
    task_reason_code: null,
    attention: [{ node_id: aw1.node_id, reason_code: "OUTCOME_UNKNOWN", next_action_ids: ["commands.reconcile"] }],
    etag: '"s6-recover-before"',
  };
  return { rec, admitted, valid, unknown, detail, plan: s6PlanOf(rec) };
}

function reconcileAnswer(command: AiNativeCommandSummary, answer: "FOUND" | "UNKNOWN", n: number): AiNativeCommandReconcileResult {
  return {
    schema_version: "ai_native.command_reconcile.v1",
    reconcile: {
      reconcile_id: newId("rcl"),
      command_id: command.command_id,
      method: answer === "FOUND" ? "SAME_INTENT_REPLAY" : "COMMAND_LOOKUP",
      answer,
      created_on_reconcile: false,
      attempt_id: null,
      run_id: answer === "FOUND" ? command.run_id : null,
      reason_code: answer === "FOUND" ? null : "LOOKUP_UNAVAILABLE_BR14",
      at_utc_ms: now(),
    },
    command,
    replayed: false,
  } as AiNativeCommandReconcileResult;
}

export function batchState(s: StubSession): BatchState {
  return s.ext.batch as BatchState;
}

export function seedBatch(world: World, options: BatchOptions = {}): StubSession {
  const s = world.newSession({ id: SID, title: "Three filters, two windows", mode: "BUILD" });
  const refusal = options.refuseApprovals ? { ...sampleError("experiments", options.refuseApprovals), origin: `SAMPLE experiments/${options.refuseApprovals} (error)` } : null;
  if (options.start === "ready") {
    const ready = s6Detail("batch-ready");
    const plan = s6ReadyPlan();
    s.ext.batch = { detail: ready, plans: { [plan.plan_revision_id]: plan }, commands: {}, rec: ready, admitted: ready.commands[0], unknown: ready.commands[0], reconciles: 0, answers: [], remaining: null, approvalsRefusal: refusal } satisfies BatchState;
    s.ext.origin = "ENGINE snapshot + FE_FIXTURE s6Snapshot(SAMPLE batch-ready)";
    return s;
  }
  const before = recoverBefore();
  const x: BatchState = {
    detail: before.detail,
    plans: { [before.plan.plan_revision_id]: before.plan },
    commands: { [before.unknown.command_id]: s6Read(before.unknown, before.valid, "unknown") },
    rec: before.rec,
    admitted: before.admitted,
    unknown: before.unknown,
    reconciles: 0,
    answers: [],
    remaining: null,
    approvalsRefusal: refusal,
  };
  s.ext.batch = x;
  s.ext.origin = "ENGINE snapshot + FE_FIXTURE s6Snapshot(SAMPLE batch-*)";
  return s;
}

function head(x: BatchState): AiNativePlanRevision {
  return x.plans[x.detail.experiment.head_plan_revision_id as string];
}

export function batchRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.batch) return null;
  const x = batchState(s);
  const body = ctx.body as Record<string, unknown> | undefined;
  const xpt = x.detail.experiment.experiment_id;
  let m: RegExpMatchArray | null;
  if (method === "GET") {
    if (sub.startsWith("/authoring/sources")) return ok(r3Sources([], []), "FE_FIXTURE r3Sources([], [])");
    if (sub === "/experiments") {
      const etag = `"xl-${x.detail.etag}"`;
      return revalidate(ctx, etag, { schema_version: "ai_native.experiment_list.v1", workspace_id: s.workspace_id, items: [x.detail.experiment], as_of_utc_ms: now(), complete: true, continuation: null, etag }, "SAMPLE experiments/batch-recover (experiment) in a list page");
    }
    if (sub === `/experiments/${xpt}`) return revalidate(ctx, x.detail.etag, x.detail, "SAMPLE experiments/batch-recover (re-keyed by s6Node / remaining plan)");
    if ((m = sub.match(/^\/plans\/([^/]+)$/))) {
      const plan = x.plans[decodeURIComponent(m[1])];
      return plan ? revalidate(ctx, plan.etag, plan, "SAMPLE experiments/batch-ready|batch-remaining (plan)") : refuse(404, "PLAN_NOT_READABLE", "AI Native resource was not found.", "BUILT AiNativeExperimentsErrorSchema");
    }
    if ((m = sub.match(/^\/commands\/([^/]+)$/))) {
      const read = x.commands[decodeURIComponent(m[1])];
      return read ? revalidate(ctx, read.etag, read, "SAMPLE experiments/outcome-unknown|admitted-evidence-pending via s6Read") : refuse(404, "COMMAND_NOT_READABLE", "AI Native resource was not found.", "BUILT AiNativeExperimentsErrorSchema");
    }
    return null;
  }
  if ((m = sub.match(/^\/commands\/([^/]+)\/reconcile$/)) && method === "POST") {
    if (decodeURIComponent(m[1]) !== x.unknown.command_id) return refuse(409, "RECONCILE_NOT_APPLICABLE", "This command has nothing to reconcile.", "BUILT AiNativeExperimentsErrorSchema");
    x.reconciles += 1;
    const n = x.reconciles;
    if (n === 1) {
      x.answers.push("UNKNOWN");
      return ok(reconcileAnswer(x.unknown, "UNKNOWN", n), "BUILT reconcile answer (contract shape of verifyBatch.test.tsx)");
    }
    x.answers.push("FOUND");
    const found = reconcileAnswer(x.admitted, "FOUND", n);
    x.detail = x.rec;
    x.commands[x.admitted.command_id] = { ...s6Read(x.admitted, x.rec.approvals[0], "admitted"), reconciles: [found.reconcile] };
    world.invalidate(s, "EXPERIMENT_CHANGED");
    return ok(found, "BUILT reconcile answer (contract shape of verifyBatch.test.tsx)");
  }
  if (sub === `/experiments/${xpt}/remaining-plan` && method === "POST") {
    return idempotent(ctx, "remaining", String(body?.idempotency_key), body, () => {
      if (body?.expected_head_plan_revision_id !== head(x).plan_revision_id) return refuse(409, "PLAN_HEAD_CONFLICT", "The plan head moved; reload it.", "BUILT AiNativeExperimentsErrorSchema");
      const remaining = s5Sample<AiNativePlanRevision>("batch-remaining", "aiNativeRemainingPlanV1");
      x.remaining = remaining;
      x.plans[remaining.plan_revision_id] = remaining;
      x.detail = {
        ...x.rec,
        experiment: { ...x.rec.experiment, head_plan_revision_id: remaining.plan_revision_id },
        head_nodes: remaining.nodes.map((node) => ({
          ...node,
          state: node.disposition === "CARRIED" ? "ADMITTED" : node.disposition === "REUSE" ? "REUSED" : "PLANNED",
          reason_code: null,
          command: node.disposition === "CARRIED" ? x.admitted : null,
        })),
        task_state: "WAITING_APPROVAL",
        task_reason_code: null,
        attention: [],
        etag: '"s6-remaining"',
      } as AiNativeExperimentDetail;
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok(remaining, "SAMPLE experiments/batch-remaining#aiNativeRemainingPlanV1", 201);
    });
  }
  if (sub === `/experiments/${xpt}/approvals` && method === "POST" && x.approvalsRefusal) {
    return { status: x.approvalsRefusal.status, body: x.approvalsRefusal.body, origin: x.approvalsRefusal.origin };
  }
  if (sub === `/experiments/${xpt}/approvals` && method === "POST" && x.remaining) {
    return idempotent(ctx, "reapprove", String(body?.idempotency_key), body, () => {
      const remaining = x.remaining!;
      const approval: AiNativeApproval = { ...x.rec.approvals[0], approval_id: newId("apv"), plan_revision_id: remaining.plan_revision_id, node_ids: body?.node_ids as string[], effective: "VALID" };
      const bw1 = remaining.nodes.find((node) => node.node_key === "b.w1")!;
      const commandId = newId("cmd");
      const command: AiNativeCommandSummary = { ...x.admitted, command_id: commandId, node_id: bw1.node_id, approval_id: approval.approval_id, client_intent_id: `ainl.${commandId}`, state: "READY", seq: 1, run_id: null, link_verified: false, next_action_ids: [] };
      x.detail = {
        ...x.detail,
        approvals: [...x.rec.approvals, approval],
        commands: [x.admitted, command],
        head_nodes: (x.detail.head_nodes ?? []).map((node) => (node.node_id === bw1.node_id ? { ...node, state: "READY", command } : node.disposition === "EXECUTE" ? { ...node, state: "READY" } : node)),
        etag: '"s6-reapproved"',
      } as AiNativeExperimentDetail;
      world.invalidate(s, "EXPERIMENT_CHANGED");
      return ok(
        { schema_version: "ai_native.approval_receipt.v1", label: "202 · dispatch intent · not a run", approval, command, run: null, dispatch: { outcome: "NOT_STARTED", reason_code: null }, replayed: false, batch: { executable_nodes: 3, dispatched_node_ids: [], deferred: [] } },
        "BUILT approval receipt on the remaining plan (contract shape of verifyBatch.test.tsx)",
        202,
      );
    });
  }
  return null;
}

export function batchScenario(options: BatchOptions = {}): Scenario {
  return {
    name: options.refuseApprovals ? `recovery-${options.refuseApprovals}` : "vs-c",
    world: { workspace: "ws1" },
    setup(world) {
      seedBatch(world, options);
      world.exts.push({
        name: "batch",
        snapshot: (s, snap, url) => {
          const x = s.ext.batch as BatchState | undefined;
          if (!x) return snap;
          const nodeId = url.searchParams.get("node_id");
          return overlaySnapshot(s, s6Snapshot(x.detail, head(x), nodeId ? { nodeId, explicit: true } : {}), url);
        },
      });
    },
    route: (ctx) => batchRoutes(ctx),
  };
}
