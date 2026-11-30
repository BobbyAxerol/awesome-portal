/**
 * AI Native lane · screen 02 Path B (E1 analysis) scenario for VS-A.
 *
 * Bodies: the FE fixture builders of the S3 contract (`marketBinding`,
 * `barsPage`, `analysisDoc`, `agentAnalysis`, `writeFixture`) re-keyed per
 * request, each served body parsed by the control-api zod in `stubs.ts`.
 * The analysis lifecycle moves only on reads, the way the polled server
 * document moves: 202 QUEUED (position 1) → the same document again (304) →
 * RUNNING → the terminal document of the posted spec. Nothing here imports a
 * source, creates an experiment or a QuantBT run.
 */
import type { AiNativeAnalysis, ContextRef } from "../../src/features/ai-native/api/types";
import {
  agentAnalysis,
  analysisDoc,
  barsPage,
  marketBinding,
  MKT,
  observation,
  writeFixture,
  type WriteView,
} from "../../src/features/ai-native/__tests__/fixtures";

import { idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { clone, digestOf, newId, now, type StubSession, type World } from "./world";

const ORIGIN = "FE_FIXTURE analysis (marketBinding / barsPage / analysisDoc)";
const COMPUTE = { profile: "analysis_v1" as const, budget: { analyses_remaining: 4, cpu_ms_remaining: 299800 } };

interface AnalysisRecord {
  id: string;
  stages: AiNativeAnalysis[] | null;
  doc: AiNativeAnalysis;
  gets: number;
}

interface AnalysisState {
  analyses: Map<string, AnalysisRecord>;
  order: string[];
  served: Array<{ id: string; status: string }>;
}

export function analysisState(s: StubSession): AnalysisState {
  if (!s.ext.analysis) s.ext.analysis = { analyses: new Map(), order: [], served: [] } satisfies AnalysisState;
  return s.ext.analysis as AnalysisState;
}

const stamp = (doc: AiNativeAnalysis, label: string): AiNativeAnalysis => ({ ...doc, etag: `"an-${doc.analysis_id}-${label}"` });

function current(rec: AnalysisRecord): AiNativeAnalysis {
  if (!rec.stages) return rec.doc;
  return rec.stages[Math.min(rec.gets, rec.stages.length - 1)];
}

/** The staged documents of one posted spec: QUEUED, QUEUED (same ETag), RUNNING, terminal. */
function stagedAnalysis(s: StubSession, spec: AiNativeAnalysis["spec"], origin: AiNativeAnalysis["origin"]): AnalysisRecord {
  const id = newId("an");
  const attemptId = newId("ana");
  const t0 = now();
  const tpl = spec.kind === "EVENT_STUDY" ? agentAnalysis() : analysisDoc();
  const tplAttempt = tpl.attempts[0];
  const artifacts = tpl.artifacts.filter((a) => a.attempt_id === tplAttempt.attempt_id).map((a) => ({ ...a, artifact_id: newId("art"), attempt_id: attemptId }));
  const base: AiNativeAnalysis = {
    ...tpl,
    analysis_id: id,
    workspace_id: s.workspace_id,
    session_id: s.session_id,
    task_id: null,
    origin,
    spec,
    spec_digest: digestOf(spec),
    labels_allowed: spec.labels_allowed,
    code: { definition_version: spec.definition_version, digest: digestOf(`${spec.kind}${spec.definition_version}${JSON.stringify(spec.parameters)}`), image: tpl.code.image },
    created_at_utc_ms: t0,
    updated_at_utc_ms: t0,
  };
  const queuedAttempt = { ...tplAttempt, attempt_id: attemptId, status: "QUEUED" as const, terminal_reason: null, queue_position: 1, transitions: [{ status: "QUEUED" as const, at_utc_ms: t0, reason_code: null }], usage: null, coverage: null, started_at_utc_ms: null, ended_at_utc_ms: null, created_at_utc_ms: t0 };
  const runningAttempt = { ...queuedAttempt, status: "RUNNING" as const, queue_position: null, transitions: [...queuedAttempt.transitions, { status: "RUNNING" as const, at_utc_ms: t0 + 1500, reason_code: null }], started_at_utc_ms: t0 + 1500 };
  const doneAttempt = { ...tplAttempt, attempt_id: attemptId, queue_position: null, transitions: [...runningAttempt.transitions, { status: "SUCCEEDED" as const, at_utc_ms: t0 + 3000, reason_code: null }], created_at_utc_ms: t0, started_at_utc_ms: t0 + 1500, ended_at_utc_ms: t0 + 3000 };
  const parameters = spec.parameters as { predicate?: unknown; overlap_policy?: string; horizon_bars?: number | null };
  const episodeSet = tpl.episode_set && spec.kind === "EPISODES" ? { ...tpl.episode_set, analysis_id: id, predicate: parameters.predicate, overlap_policy: parameters.overlap_policy ?? tpl.episode_set.overlap_policy, horizon_bars: parameters.horizon_bars ?? null } : null;
  const queued = stamp({ ...base, status: "QUEUED", attempts: [queuedAttempt], artifacts: [], usage: null, coverage: null, episode_set: null, cursor: null } as AiNativeAnalysis, "1q");
  const running = stamp({ ...queued, status: "RUNNING", attempts: [runningAttempt], updated_at_utc_ms: t0 + 1500 } as AiNativeAnalysis, "1r");
  const done = stamp({ ...base, status: "SUCCEEDED", attempts: [doneAttempt], artifacts, usage: tpl.usage, coverage: tpl.coverage, episode_set: episodeSet, cursor: null, updated_at_utc_ms: t0 + 3000 } as AiNativeAnalysis, "1t");
  return { id, stages: [queued, queued, running, done], doc: queued, gets: 0 };
}

// S11-K4 (F2 leftover, DX-304): the analysis read carries the server's per-analysis `analysis.find_counterexamples` row; this mirrors
// the gate of `apps/control-api/src/ai-native/analysis/counterexamples.logic.ts` (finished, a single negation, the session's last MARKET pin).
const NEGATED_OP: Record<string, string | null> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">", "==": null };
const COUNTER_FROM = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);

function withCounterRow(s: StubSession, doc: AiNativeAnalysis): AiNativeAnalysis {
  const predicate = doc.spec.kind === "EPISODES" || doc.spec.kind === "EVENT_STUDY" ? (doc.spec.parameters as { predicate?: { op: string } }).predicate : undefined;
  const binding = doc.spec.inputs.binding_ref;
  const markets = s.pinned.filter((pin) => pin.ref_kind === "MARKET");
  const pinned = markets.length > 0 ? markets[markets.length - 1].ref : null;
  const finished = COUNTER_FROM.has(doc.status);
  const gate = !finished || !predicate || NEGATED_OP[predicate.op] == null || binding === null
    ? { enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS" as const,
      reason_detail: `${doc.analysis_id} · ${finished ? "no predicate with a single negation" : `${doc.status} · not finished`}` }
    : pinned === null
      ? { enabled: false, reason_code: "AI_NATIVE_REASON_NO_MARKET_BINDING" as const, reason_detail: "the session pins no market context" }
      : pinned !== binding
        ? { enabled: false, reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE" as const,
          reason_detail: `${doc.analysis_id} ran on ${binding} · the session pins ${pinned} · align the binding first`.slice(0, 240) }
        : { enabled: true, reason_code: "AI_NATIVE_REASON_NONE" as const };
  const row = { action_id: "analysis.find_counterexamples" as const, target_ref: doc.analysis_id, context_revision: s.context_revision, ...gate,
    required_inputs: ["predicate", "scan", "idempotency_key"], approval_requirement: "NONE" as const, effect_class: "ANALYZE_BOUNDED" as const, cost_summary: null,
    navigation_target: null };
  return { ...doc, available_actions: [row], etag: `${doc.etag.replace(/"$/, "")}-k4${gate.enabled ? "e" : "d"}${s.context_revision}"` };
}
// end S11-K4

function analysisSnapshot(s: StubSession, snap: Parameters<NonNullable<import("./world").Extension["snapshot"]>>[1]) {
  const st = analysisState(s);
  const docs = [...st.analyses.values()].map(current);
  return {
    ...snap,
    axes: {
      ...snap.axes,
      compute: { ...COMPUTE, active: docs.filter((d) => d.status === "RUNNING").length, queued: docs.filter((d) => d.status === "QUEUED").length },
    },
  };
}

/** Seeds one session from a `writeFixture` view (activity re-keyed to the session). */
export function seedWriteView(world: World, view: WriteView, title: string): StubSession {
  const fx = writeFixture(view);
  const s = world.newSession({ title, mode: fx.snapshot.context.mode, pinned: fx.snapshot.context.pinned_refs as ContextRef[] });
  for (const e of fx.activity) world.appendRaw(s, { task_id: e.task_id, turn_id: e.turn_id, attempt_id: e.attempt_id, type: e.type, payload: e.payload });
  const st = analysisState(s);
  for (const a of fx.analyses) {
    const doc = { ...clone(a), session_id: s.session_id };
    st.analyses.set(a.analysis_id, { id: a.analysis_id, stages: null, doc, gets: 0 });
    st.order.push(a.analysis_id);
  }
  s.ext.exposures = { ...clone(fx.exposures), session_id: s.session_id, items: fx.exposures.items.map((e) => ({ ...e, session_id: s.session_id })) };
  s.ext.exposuresOrigin = `FE_FIXTURE writeFixture(${view}).exposures`;
  s.ext.origin = `ENGINE snapshot + FE_FIXTURE writeFixture(${view})`;
  return s;
}

export function analysisRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, url } = ctx;
  const body = ctx.body as Record<string, unknown> | undefined;
  let m: RegExpMatchArray | null;
  if (sub === "/market-context/resolve" && method === "POST") {
    const binding = marketBinding();
    const range = body?.range as { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number } | undefined;
    const inside = !!range && range.start_inclusive_utc_ms >= binding.range.start_inclusive_utc_ms && range.end_exclusive_utc_ms <= binding.range.end_exclusive_utc_ms;
    if (body?.source_kind !== "FIXTURE" || body?.symbol !== "BTCUSDT" || body?.timeframe !== "1h" || !inside) {
      return refuse(409, "MARKET_RANGE_UNAVAILABLE", "The requested range is not available for this source.", "BUILT AiNativeAnalysisErrorSchema", { available_range: binding.range });
    }
    return idempotent(ctx, "resolve", String(body.idempotency_key), body, () => ok(binding, `${ORIGIN} · resolve`, 201));
  }
  if ((m = sub.match(/^\/market-context\/([^/]+)(\/bars)?$/)) && method === "GET") {
    if (decodeURIComponent(m[1]) !== MKT) return refuse(404, "MARKET_BINDING_NOT_RESOLVABLE", "The market context was not found.", "BUILT AiNativeAnalysisErrorSchema");
    if (m[2]) return revalidate(ctx, '"bars-1"', barsPage(), `${ORIGIN} · bars`);
    return revalidate(ctx, '"mkt-1"', marketBinding(), `${ORIGIN} · binding`);
  }
  if (sub === "/analyses" && method === "GET") {
    const s = world.byId.get(url.searchParams.get("session_id") ?? "");
    if (!s) return refuse(404, "ANALYSIS_NOT_READABLE", "The analyses were not found.", "BUILT AiNativeAnalysisErrorSchema");
    const st = analysisState(s);
    const items = st.order
      .map((id) => current(st.analyses.get(id)!))
      .map((d) => ({ analysis_id: d.analysis_id, kind: d.spec.kind, question: d.spec.question, status: d.status, attempts: d.attempts.length, binding_ref: d.spec.inputs.binding_ref, created_at_utc_ms: d.created_at_utc_ms, updated_at_utc_ms: d.updated_at_utc_ms }))
      .reverse();
    const etag = `"list-an-${digestOf(items).slice(7, 19)}"`;
    return revalidate(ctx, etag, { schema_version: "ai_native.analysis_list.v1", session_id: s.session_id, items, as_of_utc_ms: now(), complete: true, continuation: null, etag }, `${ORIGIN} · list`);
  }
  if ((m = sub.match(/^\/analyses\/([^/]+)$/)) && method === "GET") {
    const id = decodeURIComponent(m[1]);
    const s = [...world.sessions.values()].find((x) => analysisState(x).analyses.has(id));
    if (!s) return refuse(404, "ANALYSIS_NOT_READABLE", "The analysis was not found.", "BUILT AiNativeAnalysisErrorSchema");
    const st = analysisState(s);
    const rec = st.analyses.get(id)!;
    const doc = current(rec);
    if (rec.stages) rec.gets += 1;
    st.served.push({ id, status: doc.status });
    const read = withCounterRow(s, doc); // S11-K4
    return revalidate(ctx, read.etag, read, `${ORIGIN} · staged read`);
  }
  if (sub === "/analyses" && method === "POST") {
    const s = world.byId.get(String(body?.session_id ?? ""));
    if (!s) return refuse(404, "ANALYSIS_NOT_READABLE", "The session was not found.", "BUILT AiNativeAnalysisErrorSchema");
    return idempotent(ctx, "analysis", String(body?.idempotency_key), body, () => {
      const rec = stagedAnalysis(s, body!.spec as AiNativeAnalysis["spec"], "USER");
      const st = analysisState(s);
      st.analyses.set(rec.id, rec);
      st.order.push(rec.id);
      st.served.push({ id: rec.id, status: rec.stages![0].status });
      return ok(rec.stages![0], `${ORIGIN} · 202 QUEUED`, 202);
    });
  }
  if ((m = sub.match(/^\/market-context\/([^/]+)\/episodes$/)) && method === "POST") {
    const s = world.byId.get(String(body?.session_id ?? ""));
    const tpl = analysisDoc();
    const scan = body?.scan as { binding_ref: string; cursor_from?: string | null; max_bars?: number | null };
    const set = { ...clone(tpl.episode_set!), predicate: body?.predicate, overlap_policy: (body?.overlap_policy as string | undefined) ?? "NON_OVERLAPPING_FIRST_WINS", horizon_bars: (body?.horizon_bars as number | undefined) ?? null, labels_allowed: false, as_of_utc_ms: now(), analysis_id: null as string | null };
    if (s) {
      const predicate = body?.predicate as { feature: string; op: string; value: string };
      const spec = { ...tpl.spec, question: `counterexamples · ${predicate.feature} ${predicate.op} ${predicate.value}`, inputs: { ...tpl.spec.inputs, binding_ref: scan.binding_ref, cursor_from: scan.cursor_from ?? null, max_bars: scan.max_bars ?? null }, labels_allowed: false, parameters: { predicate, overlap_policy: set.overlap_policy, horizon_bars: set.horizon_bars } } as AiNativeAnalysis["spec"];
      const id = newId("an");
      const attemptId = newId("ana");
      const doc = stamp({ ...tpl, analysis_id: id, workspace_id: s.workspace_id, session_id: s.session_id, origin: "USER", spec, spec_digest: digestOf(spec), attempts: [{ ...tpl.attempts[0], attempt_id: attemptId }], artifacts: tpl.artifacts.map((a) => ({ ...a, artifact_id: newId("art"), attempt_id: attemptId })), episode_set: { ...set, analysis_id: id }, created_at_utc_ms: now(), updated_at_utc_ms: now() } as AiNativeAnalysis, "1");
      const st = analysisState(s);
      st.analyses.set(id, { id, stages: null, doc, gets: 0 });
      st.order.push(id);
      set.analysis_id = id;
    }
    return ok(set, `${ORIGIN} · episode set`);
  }
  if (sub === "/observations" && method === "POST") {
    const rest = { ...(body ?? {}) };
    delete rest.idempotency_key;
    return idempotent(ctx, "observation", String(body?.idempotency_key), body, () =>
      ok(
        observation({
          record_id: newId("obs"),
          workspace_id: world.opts.workspace,
          alpha_id: rest.alpha_id as string,
          run_id: (rest.run_id as string | null | undefined) ?? null,
          session_id: (rest.session_id as string | null | undefined) ?? null,
          assertion: rest.assertion as string,
          value: (rest.value as null | undefined) ?? null,
          method: (rest.method as string | null | undefined) ?? null,
          scope: rest.scope as never,
          refs: rest.refs as never,
          author: { actor_user_id: world.opts.principal, source: "USER" },
          created_at_utc_ms: now(),
        }),
        "FE_FIXTURE observation(…) re-keyed from the request",
        201,
      ),
    );
  }
  return null;
}

/** VS-A: every session of this world is an analysis session (compute axis published). */
export function analysisScenario(options: { seed?: WriteView; title?: string } = {}): Scenario {
  return {
    name: `analysis${options.seed ? `-${options.seed}` : ""}`,
    world: { workspace: "ws1" },
    setup(world) {
      world.exts.push({ name: "analysis", snapshot: (s, snap) => analysisSnapshot(s, snap) });
      if (options.seed) seedWriteView(world, options.seed, options.title ?? `02 ${options.seed}`);
    },
    route: (ctx) => analysisRoutes(ctx),
  };
}
