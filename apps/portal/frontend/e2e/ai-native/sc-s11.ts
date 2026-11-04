/**
 * AI Native lane · S11 (S11-A1) scenarios on the wave-2 samples.
 *
 * Each scenario reuses a VS world and adds only the S11 reads and writes its
 * journey drives; every body served and received is parsed by the
 * control-api zod in `stubs.ts`:
 *   - 02 · `analysisScenario` + the S11-B4 evaluation scope (CAUSAL, then the
 *     user's retrospective switch: one revision, CAS on `expected_seq`).
 *   - 06 · `memoryScenario({ start: "child" })` + the B1 latest validation of
 *     the child draft (NOT_CHECKED until the user's Check, then the
 *     `s7aValidation` record), `authoring.validate` offered in the snapshot,
 *     the B4 branch list of a child session (one BRANCH_CHANGED event later
 *     names a new child) and the CAUSAL scope.
 *   - 05 · `seedEvidence` + a MARKET pin (the FE `marketBinding` / `barsPage`
 *     fixtures) for the read chart.
 *   - 01 · `providerScenario` + `provider/capabilities-absent` or
 *     `capabilities-incompatible`, usage v2 (`usage-v2-unknown`) and the B4
 *     usage totals (BUILT from `provider/actor-usage`).
 * Nothing here runs a model, a QuantBT run, a parse or a gate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ActionAffordance, SessionSnapshot } from "../../src/features/ai-native/api/types";
import { affordance, barsPage, draftRevision, marketBinding, MKT, revisionHeader, S4_SOURCE_BASE, S7A1_DFT, s7aDraft, s7aValidation, SID } from "../../src/features/ai-native/__tests__/fixtures";

import { CONTRACTS } from "./paths";
import { analysisRoutes, analysisScenario, analysisState } from "./sc-analysis";
import { evidenceRoutes, seedEvidence } from "./sc-evidence";
import { memoryRoutes, memoryScenario, memoryState } from "./sc-memory";
import { providerRoutes, providerScenario } from "./sc-provider";
import { latestValidationBody, noContractBody } from "./s11-bodies";
import { idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { newId, now, type StubSession, type World } from "./world";

const PROVIDER = join(CONTRACTS, "ai-native", "provider", "samples");
function providerSample<T = Record<string, unknown>>(name: string, op: string): T {
  const doc = JSON.parse(readFileSync(join(PROVIDER, `${name}.json`), "utf8")) as { responses: Record<string, unknown> };
  if (doc.responses[op] === undefined) throw new Error(`provider sample ${name} has no ${op}`);
  return structuredClone(doc.responses[op]) as T;
}

/* ================================================================ evaluation scope */

export interface ScopeState {
  seq: number;
  mode: "CAUSAL" | "RETROSPECTIVE";
  history: Array<Record<string, unknown>>;
  switches: number;
}

export function scopeState(s: StubSession): ScopeState {
  return s.ext.s11scope as ScopeState;
}

function seedScope(s: StubSession): void {
  s.ext.s11scope = { seq: 0, mode: "CAUSAL", history: [], switches: 0 } satisfies ScopeState;
}

function scopeBody(s: StubSession, x: ScopeState): Record<string, unknown> {
  const head = x.history[0] ?? null;
  return {
    schema_version: "ai_native.evaluation_scope.v1",
    session_id: s.session_id,
    mode: x.mode,
    scope_id: head ? head.scope_id : null,
    seq: x.seq,
    cutoff_rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF",
    causal_task_kinds: ["AUTHORING"],
    inherited_from_branch_id: null,
    exposure: "KEPT",
    history: x.history,
    available_actions:
      x.mode === "CAUSAL"
        ? [
            affordance({
              action_id: "evaluation_scope.switch_retrospective",
              target_ref: s.session_id,
              context_revision: s.context_revision,
              required_inputs: ["expected_seq", "reason", "idempotency_key"],
              approval_requirement: "CONFIRMATION",
              effect_class: "APPLY_WORKSPACE",
            }),
          ]
        : [],
    etag: `"scope-${s.session_id}-${x.seq}"`,
    as_of_utc_ms: now(),
  };
}

/** `GET` / `POST …/evaluation-scope[/retrospective]` for a session that holds a scope state. */
function scopeRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const m = sub.match(/^\/sessions\/([^/]+)\/evaluation-scope(\/retrospective)?$/);
  if (!m) return null;
  const s = world.byId.get(decodeURIComponent(m[1]));
  if (!s?.ext.s11scope || s.session_id !== decodeURIComponent(m[1])) return null;
  const x = scopeState(s);
  if (!m[2] && method === "GET") {
    const body = scopeBody(s, x);
    return revalidate(ctx, String(body.etag), body, "BUILT AiNativeEvaluationScopeSchema (S11-B4)");
  }
  if (m[2] && method === "POST") {
    const body = ctx.body as { expected_seq?: number; reason?: string; idempotency_key?: string } | undefined;
    return idempotent(ctx, "scope-switch", String(body?.idempotency_key), body, () => {
      if (body?.expected_seq !== x.seq) return refuse(409, "AI_NATIVE_SCOPE_REVISION_CONFLICT", "The evaluation scope changed; reload it.");
      const revision = { scope_id: newId("esc"), seq: x.seq + 1, mode: "RETROSPECTIVE", inherited_from_branch_id: null, reason: String(body?.reason ?? ""), actor_user_id: world.opts.principal, created_at_utc_ms: now() };
      x.seq += 1;
      x.mode = "RETROSPECTIVE";
      x.history = [revision, ...x.history];
      x.switches += 1; /* the server appends no event for a scope switch (branches.service: only a created branch does); the screen re-reads */
      return ok({ schema_version: "ai_native.evaluation_scope_switch.v1", revision, replayed: false }, "BUILT AiNativeEvaluationScopeSwitchResultSchema (S11-B4)");
    });
  }
  return null;
}

/* ================================================================ 02 write */

/** 02 on a seeded write view (writeFixture), the session's evaluation scope CAUSAL with the switch offered. */
export function s11WriteScenario(): Scenario {
  const base = analysisScenario({ seed: "study", title: "S11 write · scope" });
  return {
    ...base,
    name: "s11-write",
    setup(world, stub) {
      base.setup?.(world, stub);
      for (const s of world.sessions.values()) seedScope(s);
    },
    route: (ctx) => scopeRoutes(ctx) ?? analysisRoutes(ctx),
  };
}

/* ================================================================ 02 Path B */

export interface PathBState {
  created: Record<string, unknown> | null;
}

export function pathBState(s: StubSession): PathBState {
  return s.ext.s11pathB as PathBState;
}

/** `POST drafts` with an ANALYSIS origin: the B1 `draft.analysis-origin` sample re-keyed to this session and the cited attempt. */
function pathBRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  const s = [...world.sessions.values()].find((x) => x.ext.s11pathB);
  if (!s) return null;
  const x = pathBState(s);
  if (sub === "/drafts" && method === "POST") {
    const body = ctx.body as { origin?: { kind?: string; analysis_id?: string; attempt_ordinal?: number }; session_id?: string; idempotency_key?: string } | undefined;
    return idempotent(ctx, "s11-draft-from-analysis", String(body?.idempotency_key), body, () => {
      if (body?.origin?.kind !== "ANALYSIS") return refuse(422, "AI_NATIVE_REQUEST_INVALID", "Only an analysis origin is modelled on this lane.");
      const doc = analysisState(s).analyses.get(String(body.origin.analysis_id))?.doc ?? null;
      const attempt = doc?.attempts.find((a) => a.ordinal === body.origin?.attempt_ordinal) ?? null;
      if (!doc || !attempt) return refuse(404, "ANALYSIS_NOT_READABLE", "The analysis was not found.", "BUILT AiNativeAnalysisErrorSchema");
      const sample = JSON.parse(readFileSync(join(CONTRACTS, "ai-native", "drafts", "samples", "draft.analysis-origin.json"), "utf8")) as Record<string, unknown> & { origin: Record<string, unknown> };
      const head = revisionHeader({ revision_id: String((sample.head as { revision_id: string }).revision_id), created_at_utc_ms: now() }, S4_SOURCE_BASE);
      const created = { ...sample, draft_id: newId("dft"), workspace_id: s.workspace_id, session_id: s.session_id, origin: { ...sample.origin, analysis_id: doc.analysis_id, attempt_ordinal: attempt.ordinal, attempt_id: attempt.attempt_id }, head };
      x.created = created;
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(created, "SAMPLE drafts/draft.analysis-origin re-keyed (session, analysis, attempt) + FE_FIXTURE revisionHeader(S4_SOURCE_BASE) bytes", 201);
    });
  }
  const created = x.created;
  if (!created || method !== "GET") return null;
  const id = String(created.draft_id);
  const head = created.head as { revision_id: string; source_digest: string };
  if (sub === `/drafts/${id}`) return revalidate(ctx, String(created.etag), created, "SAMPLE drafts/draft.analysis-origin (created, re-keyed)");
  if (sub === `/drafts/${id}/revisions/${head.revision_id}`) return ok(draftRevision({ revision_id: head.revision_id, created_at_utc_ms: (created.head as { created_at_utc_ms: number }).created_at_utc_ms }, S4_SOURCE_BASE), "FE_FIXTURE draftRevision(S4_SOURCE_BASE) of the created head");
  if (sub === `/drafts/${id}/previews`) return ok({ schema_version: "ai_native.preview_list.v1", draft_id: id, mode: ctx.url.searchParams.get("mode"), items: [], current_preview_id: null, running_preview_id: null, as_of_utc_ms: now(), complete: true, continuation: null, etag: '"pv-none"' }, "BUILT empty preview list (AiNativePreviewListPageSchema)");
  if (sub === `/drafts/${id}/revisions/${head.revision_id}/contract`) {
    const body = noContractBody(id, head.revision_id, head.source_digest);
    return revalidate(ctx, String(body.etag), body, "SAMPLE drafts/draft-revision-contract.no-contract re-keyed");
  }
  if (sub === "/authoring/validations" && ctx.url.searchParams.get("draft_id") === id) {
    const body = latestValidationBody(id, ctx.url.searchParams.get("revision_id") ?? head.revision_id, head.source_digest, null);
    return revalidate(ctx, String(body.etag), body, "BUILT AiNativeValidationLatestSchema (NOT_CHECKED)");
  }
  return null;
}

/** 02 agent view (a SUCCEEDED analysis) with `drafts.create` offered: Path B `Draft a source from this`. */
export function s11PathBScenario(): Scenario {
  const base = analysisScenario({ seed: "agent", title: "S11 Path B" });
  return {
    ...base,
    name: "s11-path-b",
    setup(world, stub) {
      base.setup?.(world, stub);
      for (const s of world.sessions.values()) s.ext.s11pathB = { created: null } satisfies PathBState;
      world.exts.push({
        name: "s11-path-b",
        snapshot: (sess, snap) =>
          sess.ext.s11pathB
            ? ({
                ...snap,
                available_actions: [
                  ...snap.available_actions.filter((a) => a.action_id !== "drafts.create"),
                  affordance({ action_id: "drafts.create", target_ref: null, context_revision: sess.context_revision, required_inputs: ["origin", "idempotency_key"], effect_class: "APPLY_WORKSPACE" }),
                ],
              } as SessionSnapshot)
            : snap,
      });
    },
    route: (ctx) => pathBRoutes(ctx) ?? analysisRoutes(ctx),
  };
}

/* ================================================================ 06 next */

export interface NextS11 {
  checked: boolean;
  validations: number;
  parentSession: string;
  parentBranch: Record<string, unknown>;
  children: Array<Record<string, unknown>>;
  branchReads: number;
}

export function nextS11(s: StubSession): NextS11 {
  return s.ext.s11next as NextS11;
}

function settledTurn(s: StubSession): string | null {
  return s.events.find((e) => e.type === "turn.completed" && e.turn_id)?.turn_id ?? null;
}

function branchOf(s: StubSession, parent: string, child: string, depth: number, reason: string | null): Record<string, unknown> {
  return {
    schema_version: "ai_native.branch.v1",
    branch_id: newId("brn"),
    workspace_id: s.workspace_id,
    parent_session_id: parent,
    parent_turn_id: settledTurn(s) ?? `trn_${"a".repeat(20)}`,
    parent_checkpoint_id: null,
    parent_context_revision: 1,
    parent_through_utc_ms: now() - 60_000,
    child_session_id: child,
    root_session_id: parent,
    depth,
    created_by: s.world.opts.principal,
    reason,
    created_at_utc_ms: now() - 60_000,
  };
}

function branchList(s: StubSession, x: NextS11): Record<string, unknown> {
  const parent = x.parentBranch;
  const turn = settledTurn(s);
  return {
    schema_version: "ai_native.branch_list.v1",
    session_id: s.session_id,
    parent,
    lineage: [
      { session_id: s.session_id, branch_id: parent.branch_id, depth: 1, through_utc_ms: null },
      { session_id: x.parentSession, branch_id: null, depth: 0, through_utc_ms: parent.parent_through_utc_ms },
    ],
    items: x.children,
    complete: true,
    inherited_exposure: { sessions: 1, holdout_touch: "EXPOSURE_REQUIRES_REVIEW" },
    available_actions: [
      affordance({
        action_id: "branches.create",
        target_ref: turn,
        context_revision: s.context_revision,
        required_inputs: ["parent_turn_id", "reason", "idempotency_key"],
        approval_requirement: "CONFIRMATION",
        effect_class: "APPLY_WORKSPACE",
        cost_summary: "a new session · exposure carried, never reset · no QuantBT run",
      }),
    ],
    etag: `"brn-${s.session_id}-${x.children.length}"`,
    as_of_utc_ms: now(),
  };
}

/** A branch of this session created elsewhere: one BRANCH_CHANGED event (subject BRANCH) the screen must re-read on. */
export function announceChildBranch(world: World, s: StubSession): string {
  const x = nextS11(s);
  const child = branchOf(s, s.session_id, newId("ses"), 2, "compare the matched-fee window");
  x.children = [child, ...x.children];
  world.appendRaw(s, {
    type: "snapshot.invalidated",
    payload: { snapshot_revision: s.snapshot_revision + 1, reason_code: "BRANCH_CHANGED", subject: { kind: "BRANCH", id: child.branch_id, parent_id: child.child_session_id, revision: null, state: null } },
  });
  return String(child.branch_id);
}

function nextRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, url } = ctx;
  const s = world.byId.get(SID);
  if (!s?.ext.s11next) return null;
  const x = nextS11(s);
  if (sub === "/authoring/validations" && method === "GET" && url.searchParams.get("draft_id") === S7A1_DFT) {
    const head = s7aDraft({ registered: memoryState(s).registered }).head;
    const revisionId = url.searchParams.get("revision_id") ?? head.revision_id;
    const body = latestValidationBody(S7A1_DFT, revisionId, head.source_digest, x.checked ? s7aValidation() : null);
    return revalidate(ctx, String(body.etag), body, x.checked ? "FE_FIXTURE s7aValidation() as BUILT AiNativeValidationLatestSchema" : "BUILT AiNativeValidationLatestSchema (NOT_CHECKED)");
  }
  if (sub === "/authoring/validations" && method === "POST") {
    const body = ctx.body as { idempotency_key?: string } | undefined;
    return idempotent(ctx, "s11-validate", String(body?.idempotency_key), body, () => {
      x.checked = true;
      x.validations += 1;
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(s7aValidation(), "FE_FIXTURE s7aValidation() (r3Validation PASS on DR(2))", 201);
    });
  }
  if (sub === `/sessions/${SID}/branches` && method === "GET") {
    x.branchReads += 1;
    const body = branchList(s, x);
    return revalidate(ctx, String(body.etag), body, "BUILT AiNativeBranchListSchema (S11-B4)");
  }
  return null;
}

/** 06 on the VS-G child-draft session with S11's Check, branch list and scope reads. */
export function s11NextScenario(): Scenario {
  const base = memoryScenario({ start: "child" });
  return {
    ...base,
    name: "s11-next",
    setup(world, stub) {
      base.setup?.(world, stub);
      const s = world.byId.get(SID)!;
      seedScope(s);
      const parentSession = newId("ses");
      s.ext.s11next = { checked: false, validations: 0, parentSession, parentBranch: branchOf(s, parentSession, s.session_id, 1, "try the fee filter on a branch"), children: [], branchReads: 0 } satisfies NextS11;
      world.exts.push({
        name: "s11-next",
        snapshot: (sess, snap) => {
          const n = sess.ext.s11next as NextS11 | undefined;
          if (!n) return snap;
          const head = s7aDraft().head;
          const validate: ActionAffordance = n.checked
            ? affordance({ action_id: "authoring.validate", target_ref: head.revision_id, enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "already checked on these bytes", effect_class: "PREVIEW_CANDIDATE" })
            : affordance({ action_id: "authoring.validate", target_ref: head.revision_id, effect_class: "PREVIEW_CANDIDATE" });
          return { ...snap, available_actions: [...snap.available_actions.filter((a) => a.action_id !== "authoring.validate"), validate] } as SessionSnapshot;
        },
      });
    },
    route: (ctx) => nextRoutes(ctx) ?? scopeRoutes(ctx) ?? memoryRoutes(ctx),
  };
}

/* ================================================================ 05 read */

function marketRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub } = ctx;
  if (method !== "GET") return null;
  if (sub.startsWith(`/market-context/${MKT}/bars`)) return revalidate(ctx, '"bars-1"', barsPage(), "FE_FIXTURE barsPage()");
  if (sub === `/market-context/${MKT}`) return revalidate(ctx, '"mkt-1"', marketBinding(), "FE_FIXTURE marketBinding()");
  return null;
}

/** 05 on the VS-E evidence session with a MARKET pin next to the RUN pin. */
export function s11ReadScenario(): Scenario {
  return {
    name: "s11-read",
    world: { workspace: "ws1" },
    setup(world) {
      seedEvidence(world);
      const s = world.byId.get(SID)!;
      s.pinned = [...s.pinned, { ref_kind: "MARKET", ref: MKT } as StubSession["pinned"][number]];
      s.manifest = world.manifestFor(s.mode, s.pinned);
      s.ext.origin = `${String(s.ext.origin)} + MARKET pin (FE_FIXTURE marketBinding)`;
    },
    route: (ctx) => marketRoutes(ctx) ?? evidenceRoutes(ctx),
  };
}

/* ================================================================ 01 provider off */

export interface ProviderS11 {
  totals: Array<"ACTOR" | "WORKSPACE">;
}

export function providerS11(s: StubSession): ProviderS11 {
  return s.ext.s11provider as ProviderS11;
}

function totalsBody(workspaceId: string, requested: "ACTOR" | "WORKSPACE"): Record<string, unknown> {
  const actor = providerSample<Record<string, unknown>>("actor-usage", "aiNativeActorUsageGetV1");
  return {
    schema_version: "ai_native.usage_totals.v1",
    workspace_id: workspaceId,
    scope_requested: requested,
    scope_applied: "ACTOR",
    scope_reason: requested === "WORKSPACE" ? "WORKSPACE_TOTALS_NOT_PERMITTED" : null,
    from_utc_ms: actor.from_utc_ms,
    to_utc_ms: actor.to_utc_ms,
    sessions: actor.sessions,
    actors: 1,
    availability: actor.availability,
    counters: actor.counters,
    cost: actor.cost,
    metrics: actor.metrics,
    complete: true,
    as_of_utc_ms: actor.as_of_utc_ms,
  };
}

/** 01 with the provider adapter absent (or a bridge on an unsupported contract), usage v2 and the B4 totals. */
export function s11ProviderScenario(capabilities: "capabilities-absent" | "capabilities-incompatible"): Scenario {
  const base = providerScenario({ name: `s11-provider-${capabilities}` });
  return {
    ...base,
    setup(world, stub) {
      base.setup?.(world, stub);
      world.byId.get(SID)!.ext.s11provider = { totals: [] } satisfies ProviderS11;
    },
    route: (ctx) => {
      const { method, sub, world, url } = ctx;
      const s = world.byId.get(SID);
      if (method === "GET" && s?.ext.s11provider) {
        if (sub.startsWith("/provider/capabilities")) return ok(providerSample(capabilities, "aiNativeProviderCapabilitiesGetV1"), `SAMPLE provider/${capabilities}#aiNativeProviderCapabilitiesGetV1`);
        if (sub === `/sessions/${SID}/usage`) return ok({ ...providerSample<Record<string, unknown>>("usage-v2-unknown", "aiNativeUsageGetV1"), session_id: SID }, "SAMPLE provider/usage-v2-unknown#aiNativeUsageGetV1 (session id re-keyed)");
        if (sub === "/usage/totals") {
          const requested = url.searchParams.get("scope") === "WORKSPACE" ? "WORKSPACE" : "ACTOR";
          providerS11(s).totals.push(requested);
          return ok(totalsBody(url.searchParams.get("workspace_id") ?? s.workspace_id, requested), "BUILT AiNativeUsageTotalsSchema from SAMPLE provider/actor-usage (S11-B4)");
        }
      }
      return base.route?.(ctx) ?? providerRoutes(ctx);
    },
  };
}
