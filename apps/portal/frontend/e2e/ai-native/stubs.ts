/**
 * AI Native lane · `page.route` stubs (fixture lane, no listener).
 *
 * Every `/api/**` request of a browser context is answered here, in the test
 * process, from:
 *   - contract samples `packages/contracts/ai-native/**` (origin `SAMPLE …`),
 *   - the FE fixture builders `src/features/ai-native/__tests__/fixtures.ts`
 *     (origin `FE_FIXTURE …`, typed by the generated contract),
 *   - the session engine `world.ts` composing contract documents from the
 *     bridge transcripts (origin `ENGINE …`), or
 *   - a refusal built from the published error schema (origin `BUILT …`).
 * Every AI Native body served, and every body or query received, is parsed
 * with the control-api zod (`zodcheck.ts`); the specs assert zero failures.
 * Portal shell reads come from the registry fixtures and the contract
 * fixtures (`packages/contracts/fixtures/*.valid.json`).
 *
 * The bundle itself is served either by the operator's stub at the base URL
 * (route continues to the network) or, with `AI_NATIVE_E2E_DIST`, from that
 * build directory through this route (no port at all).
 *
 * What this file never does: run a model, a QuantBT run or an evidence read;
 * open a socket; mark a fixture result as real.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

import type { BrowserContext, Request, Route } from "@playwright/test";

import { CONTRACTS, REPO } from "./paths";
import { clone, digestOf, newId, now, World, type StubSession, type WorldOptions } from "./world";
import { AI_NATIVE_EMPTY_PREFERENCE_VALUES, AI_NATIVE_PREFERENCE_BUDGET_CEILINGS } from "../../../../control-api/src/ai-native/preferences/preferences.contract"; // A4 QA-02 (DX-482)
import { r3Sources } from "../../src/features/ai-native/__tests__/fixtures"; // A4 QA-03 (DX-482)
import { operationOf, ZodLedger } from "./zodcheck";

export const AN = "/api/v1/quantbt/ai-native";
export const NEUTRAL = "AI Native resource was not found.";
export const CSRF = "e2ecsrf-0123456789abcdef";

/* ------------------------------------------------------------------ net */

export interface NetEntry {
  method: string;
  path: string;
  search: string;
  op: string | null;
  status: number | null;
  write: boolean;
  startedAt: number;
  endedAt: number | null;
  origin: string | null;
  sse: boolean;
  screen: string | null;
}

export class NetLog {
  requests: NetEntry[] = [];
  screen: string | null = null;
  pending(): number {
    return this.requests.filter((r) => r.endedAt === null && !r.sse).length;
  }
  api(filter: (r: NetEntry) => boolean = () => true): NetEntry[] {
    return this.requests.filter((r) => r.path.startsWith("/api/") && filter(r));
  }
  writes(fragment = ""): NetEntry[] {
    return this.api((r) => r.write && r.path.includes(fragment));
  }
  count(method: string, fragment: string): number {
    return this.api((r) => r.method === method && r.path.includes(fragment)).length;
  }
  mark(): number {
    return this.requests.length;
  }
  since(mark: number): NetEntry[] {
    return this.requests.slice(mark).filter((r) => r.path.startsWith("/api/"));
  }
}

/* ---------------------------------------------------------------- reply */

export interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  origin: string;
  /** Skip the request-body check (a deliberately malformed body the screen must refuse). */
  raw?: boolean;
}

export interface RouteCtx {
  method: string;
  url: URL;
  path: string;
  /** Path after `/api/v1/quantbt/ai-native` (empty for other paths). */
  sub: string;
  body: unknown;
  headers: Record<string, string>;
  world: World;
  stub: Stub;
}

export interface Scenario {
  name: string;
  world?: Partial<WorldOptions>;
  setup?(world: World, stub: Stub): void;
  route?(ctx: RouteCtx): Reply | null | Promise<Reply | null>;
}

const rid = (): string => `req_e2e_${newId("x").slice(2, 12)}`;

export function ok(body: unknown, origin: string, status = 200, headers: Record<string, string> = {}): Reply {
  return { status, body, origin, headers };
}

export function refuse(status: number, code: string, message: string, origin = "BUILT AiNativeErrorSchema", details?: unknown, headers: Record<string, string> = {}): Reply {
  return { status, body: { error: { code, message }, request_id: rid(), ...(details === undefined ? {} : { details }) }, origin, headers };
}

/** 304 when the page revalidates the copy it holds, else the body with its validator. */
export function revalidate(ctx: RouteCtx, etag: string, body: unknown, origin: string): Reply {
  const inm = ctx.headers["if-none-match"];
  if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag.replace(/^W\//, ""))) {
    return { status: 304, origin, headers: { etag, "cache-control": "private, no-cache" } };
  }
  return { status: 200, body, origin, headers: { etag, "cache-control": "private, no-cache" } };
}

/** Idempotent write: the same key and body replays the first answer; another body is a 409. */
export function idempotent(ctx: RouteCtx, op: string, key: string, digestInput: unknown, produce: () => Reply): Reply {
  const k = `${op}:${key}`;
  const digest = digestOf(digestInput);
  const held = ctx.world.idem.get(k);
  if (held) {
    if (held.digest !== digest) return refuse(409, "AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for another request.");
    const body = held.body && typeof held.body === "object" && "replayed" in (held.body as object) ? { ...(held.body as object), replayed: true } : held.body;
    return { status: held.status, body, origin: "ENGINE idempotent replay" };
  }
  const out = produce();
  if (out.status < 300) ctx.world.idem.set(k, { digest, status: out.status, body: out.body });
  return out;
}

/* ------------------------------------------------------------- fixtures */

const readJson = <T = unknown>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const REGISTRY = join(REPO, "apps", "portal", "registry", "fixtures");
export const contractFixture = <T = unknown>(name: string): T => readJson<T>(join(CONTRACTS, "fixtures", `${name}.valid.json`));

export function sample<T = Record<string, unknown>>(family: string, name: string, op: string): T {
  const doc = readJson<{ responses: Record<string, unknown> }>(join(CONTRACTS, "ai-native", family, "samples", `${name}.json`));
  const body = doc.responses[op];
  if (body === undefined) throw new Error(`sample ${family}/${name} has no ${op}`);
  return clone(body) as T;
}

export function sampleError(family: string, name: string): { status: number; body: unknown } {
  const doc = readJson<{ error?: { status: number; body: unknown } }>(join(CONTRACTS, "ai-native", family, "samples", `${name}.json`));
  if (!doc.error) throw new Error(`sample ${family}/${name} has no error`);
  return clone(doc.error);
}

/* --------------------------------------------------------------- static */

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".txt": "text/plain",
  ".map": "application/json",
};

async function serveDist(route: Route, dist: string, pathname: string): Promise<void> {
  let rel = decodeURIComponent(pathname);
  let file = normalize(join(dist, rel));
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
    rel = "/index.html";
    file = join(dist, "index.html");
  }
  await route.fulfill({ status: 200, headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" }, body: readFileSync(file) }).catch(() => undefined);
}

/* ------------------------------------------------------------------ stub */

export interface StubOptions {
  scenario?: Scenario;
  baseURL: string;
}

export class Stub {
  readonly ledger = new ZodLedger();
  readonly net = new NetLog();
  readonly world: World;
  readonly scenario: Scenario | null;
  readonly origins: Record<string, number> = {};
  readonly unhandled: string[] = [];
  readonly received: Array<{ method: string; path: string; body: unknown }> = [];

  constructor(options: StubOptions) {
    this.scenario = options.scenario ?? null;
    this.world = new World(options.scenario?.world ?? {});
    options.scenario?.setup?.(this.world, this);
  }

  bodiesOf(method: string, fragment: string): unknown[] {
    return this.received.filter((r) => r.method === method && r.path.includes(fragment)).map((r) => r.body);
  }

  dispose(): void {
    this.world.dispose();
  }

  /* -------------------------------------------------------- AI Native */

  async aiNative(ctx: RouteCtx): Promise<Reply> {
    const { world } = ctx;
    if (!world.opts.aiNative) return refuse(404, "AI_NATIVE_NOT_ENABLED", NEUTRAL);
    const scenarioReply = (await this.scenario?.route?.(ctx)) ?? null;
    if (scenarioReply) return scenarioReply;
    return this.core(ctx);
  }

  private core(ctx: RouteCtx): Reply {
    const { world, method, sub, url } = ctx;
    const body = ctx.body as Record<string, unknown> | undefined;
    /* A4 QA-02 (DX-482): the shell's two reads the lane never answered — the module gate as data (S12-A3, every Research
       screen and the 00–06 header read it) and the actor's preferences (S12-P30, read on every screen). Answered as a server
       with the module on and an actor who never saved: AVAILABLE, and seq 0 with every value null under today's ceilings. */
    if (sub === "/availability" && method === "GET") {
      return ok({ schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state: "AVAILABLE", reason_code: null }, "BUILT AiNativeAvailability (module on)");
    }
    if (sub === "/preferences" && method === "GET") {
      const limits = { ...AI_NATIVE_PREFERENCE_BUDGET_CEILINGS };
      const preferences = {
        schema_version: "ai_native.user_preferences.v1", user_id: world.opts.principal, seq: 0, values: AI_NATIVE_EMPTY_PREFERENCE_VALUES,
        model_profile: { ref: null, state: "NOT_SET", reason: null }, budget_limits: limits,
        budget_effective: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null }, budget_clamped: [],
        grants: "NONE", updated_at_utc_ms: null, etag: '"prefs-never-saved"', as_of_utc_ms: now(),
      };
      return revalidate(ctx, '"prefs-never-saved"', preferences, "BUILT AiNativeUserPreferences (never saved)");
    }
    /* A4 QA-02 (DX-482): three more reads the shell makes since S12-P2A / S11-B5 that no scenario answers on its own —
       the Loop Map summary (00), the analysis list a session's 05 reads, and the batch runner of a continuation. Each is
       the neutral answer of a workspace with nothing running; a scenario that owns the state answers before this core. */
    if (sub === "/loop/summary" && method === "GET") {
      const sessions = [...world.sessions.values()];
      return ok({
        schema_version: "ai_native.loop_summary.v1", workspace_id: world.opts.workspace, scope: "ACTOR",
        sessions: { total: sessions.length, active: sessions.length }, jobs: { analyses: 0, previews: 0, experiment_nodes: 0, experiment_nodes_unobserved: 0 },
        approvals: { analysis_approvals: 0, plans_ready: 0 }, attention: { failed: 0, expired: 0, needs_action: 0 }, absent: [], as_of_utc_ms: now(),
      }, "BUILT AiNativeLoopSummary (nothing running)");
    }
    if ((sub === "/analyses" || sub.startsWith("/analyses?")) && method === "GET") {
      return ok({ schema_version: "ai_native.analysis_list.v1", session_id: url.searchParams.get("session_id") ?? "", items: [], as_of_utc_ms: now(), complete: true, continuation: null, etag: '"an-none"' }, "BUILT empty analysis list (AiNativeAnalysisListV1ResponseSchema)");
    }
    /* A4 QA-03 (DX-482): the source picker a wide 05 opens (`GET authoring/sources`, 1680 px) — no draft, no registered version. */
    if ((sub === "/authoring/sources" || sub.startsWith("/authoring/sources?")) && method === "GET") {
      const population = world.opts.registeredVersions;
      if (population <= 0) return ok(r3Sources([], []), "BUILT empty sources (AiNativeAuthoringSourcesListV1ResponseSchema)");
      /* ANPI-P7-UI-02: a registered population paged 200 at a time in id order; the last entry is the built-in example,
         the rest are labelled stress rows (`stress-alpha-NNN`). `registered_cursor` = `p<N>` names the page to read. */
      const PAGE = 200;
      const cursor = url.searchParams.get("registered_cursor");
      const pageNo = cursor && /^p\d+$/.test(cursor) ? Number(cursor.slice(1)) : 1;
      const from = (pageNo - 1) * PAGE;
      if (from >= population) return refuse(400, "AI_NATIVE_CURSOR_INVALID", "the registered cursor names no page");
      const entries = Array.from({ length: Math.min(PAGE, population - from) }, (_, k) => {
        const i = from + k;
        if (i === population - 1) return { alpha_id: "sma-regime-example", alpha_version_id: "av_sma-regime-example_1.0.0", version_label: "1.0.0", lifecycle_state: "DRAFT" };
        const id = `stress-alpha-${String(i).padStart(3, "0")}`;
        return { alpha_id: id, alpha_version_id: `av_${id}_1.0.0`, version_label: "1.0.0", lifecycle_state: i % 7 === 0 ? "REGISTERED" : "DRAFT" };
      });
      const body = r3Sources([], entries);
      body.registered.total = population;
      body.registered.next_cursor = from + entries.length < population ? `p${pageNo + 1}` : null;
      body.etag = `"src-reg-${population}-${pageNo}"`;
      return ok(body, `BUILT paged sources (${population} registered · page ${pageNo})`);
    }
    if (/^\/experiments\/[^/]+\/continuation\/runner$/.test(sub) && method === "GET") {
      return refuse(404, "AI_NATIVE_NEUTRAL_NOT_FOUND", NEUTRAL);
    }
    if (sub === "/sessions" && method === "GET") {
      const items = [...world.sessions.values()].sort((a, b) => b.last - a.last || (b.session_id > a.session_id ? 1 : -1)).slice(0, 50).map((s) => world.pubSession(s));
      const etag = `"list-${digestOf(items.map((i) => [i.session_id, i.snapshot_revision])).slice(7, 23)}"`;
      return revalidate(ctx, etag, { schema_version: "ai_native.session_list.v1", workspace_id: world.opts.workspace, items, next_cursor: null, coverage: "COMPLETE", etag, as_of_utc_ms: now() }, "ENGINE session list");
    }
    if (sub === "/sessions" && method === "POST") {
      return idempotent(ctx, "create", String(body?.idempotency_key), body, () => {
        const pinned = ((body?.initial_context as { refs?: unknown[] } | undefined)?.refs ?? []) as StubSession["pinned"];
        const s = world.newSession({ title: (body?.title as string | undefined) ?? null, mode: (body?.mode as "ASK" | "BUILD") ?? "ASK", pinned });
        return ok({ schema_version: "ai_native.session_create.v1", session: world.pubSession(s), replayed: false }, "ENGINE session create", 201);
      });
    }
    let m: RegExpMatchArray | null;
    if ((m = sub.match(/^\/sessions\/([^/]+)\/(snapshot|context|messages|usage|activity|exposures)$/))) {
      const s = world.byId.get(decodeURIComponent(m[1]));
      if (!s || s.session_id !== decodeURIComponent(m[1])) return refuse(404, "AI_NATIVE_SESSION_NOT_FOUND", NEUTRAL);
      const op = m[2];
      if (op === "snapshot") {
        const snap = world.snapshot(s, url);
        return revalidate(ctx, `"snap-${s.snapshot_revision}-${s.context_revision}-${digestOf(snap).slice(7, 19)}"`, snap, (s.ext.origin as string | undefined) ?? "ENGINE snapshot");
      }
      if (op === "usage") {
        const agg = world.usageAgg(s);
        const tasks = [...s.tasks.values()].map((t) => {
          const rows = s.usage.filter((u) => u.task_id === t.task_id);
          const sum = (k: string) => (rows.length ? rows.reduce((acc, u) => acc + Number(u.counters[k] ?? 0), 0) : null);
          const counters = { ordinary_input_tokens: sum("ordinary_input_tokens"), cache_read_input_tokens: sum("cache_read_input_tokens"), cache_write_input_tokens: sum("cache_write_input_tokens"), input_total_tokens: sum("input_total_tokens"), output_tokens: sum("output_tokens") };
          return {
            task_id: t.task_id,
            availability: rows.length ? "REPORTED" : "NOT_REPORTED",
            counters,
            attempts: rows.map((u) => ({ attempt_id: u.attempt_id, turn_id: u.turn_id, availability: "REPORTED", final: u.final, receipts: 1, counters: u.counters })),
          };
        });
        const total = (k: string) => (s.usage.length ? s.usage.reduce((acc, u) => acc + Number(u.counters[k] ?? 0), 0) : null);
        const out = {
          schema_version: "ai_native.usage_summary.v1",
          session_id: s.session_id,
          availability: agg.availability,
          counters: { ordinary_input_tokens: total("ordinary_input_tokens"), cache_read_input_tokens: total("cache_read_input_tokens"), cache_write_input_tokens: total("cache_write_input_tokens"), input_total_tokens: total("input_total_tokens"), output_tokens: total("output_tokens") },
          tasks,
          as_of_utc_ms: now(),
        };
        return revalidate(ctx, `"usage-${s.usage.length}"`, out, "ENGINE usage");
      }
      if (op === "activity") {
        const after = Number(url.searchParams.get("after_seq") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 100);
        const rest = s.events.filter((e) => e.sequence > after);
        const items = rest.slice(0, limit);
        const hasMore = rest.length > limit;
        const page = { schema_version: "ai_native.activity_page.v1", session_id: s.session_id, items, next_after_seq: hasMore ? items[items.length - 1].sequence : null, has_more: hasMore, event_cursor: s.events.length, as_of_utc_ms: now() };
        return revalidate(ctx, `"act-${after}-${limit}-${s.events.length}"`, page, "ENGINE activity");
      }
      if (op === "exposures") {
        const page = (s.ext.exposures as Record<string, unknown> | undefined) ?? { schema_version: "ai_native.exposure_page.v1", session_id: s.session_id, items: [], as_of_utc_ms: now(), complete: true, continuation: null, etag: `"exp-${s.session_id}-0"` };
        return revalidate(ctx, String((page as { etag?: string }).etag ?? `"exp-${s.session_id}"`), page, (s.ext.exposuresOrigin as string | undefined) ?? "ENGINE exposures");
      }
      if (op === "context" && method === "PATCH") {
        if (body?.expected_revision !== s.context_revision) return refuse(409, "AI_NATIVE_REVISION_CONFLICT", "The session context changed; reload it.");
        const key = (r: { ref_kind: string; ref: string }) => `${r.ref_kind}\u0000${r.ref}`;
        const un = new Set(((body.unpin as Array<{ ref_kind: string; ref: string }> | undefined) ?? []).map(key));
        const map = new Map(s.pinned.filter((r) => !un.has(key(r))).map((r) => [key(r), r]));
        for (const r of (body.pin as Array<{ ref_kind: string; ref: string }> | undefined) ?? []) map.set(key(r), { ref_kind: r.ref_kind, ref: r.ref } as StubSession["pinned"][number]);
        const prev = s.manifest;
        s.pinned = [...map.values()];
        if (body.mode) s.mode = body.mode as "ASK" | "BUILD";
        s.manifest = (s.ext.manifestFor as ((s: StubSession) => StubSession["manifest"]) | undefined)?.(s) ?? world.manifestFor(s.mode, s.pinned);
        const changed = Object.keys(s.manifest).filter((k) => JSON.stringify((s.manifest as unknown as Record<string, unknown>)[k]) !== JSON.stringify((prev as unknown as Record<string, unknown>)[k]));
        if (changed.length > 0) {
          s.context_revision += 1;
          world.append(s, { type: "context.updated", payload: { context_revision: s.context_revision, changed_components: changed } });
        }
        return ok({ schema_version: "ai_native.context_patch.v1", session_id: s.session_id, context_revision: s.context_revision, manifest: s.manifest, pinned_refs: s.pinned }, "ENGINE context patch");
      }
      if (op === "messages" && method === "POST") {
        return idempotent(ctx, "send", String(body?.idempotency_key), body, () => {
          const state = s.latestTask?.state;
          if (state && ["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"].includes(state)) return refuse(409, "AI_NATIVE_TASK_BUSY", "The agent is still answering; stop it or wait for the reply.");
          if (body?.context_revision !== s.context_revision) return refuse(409, "AI_NATIVE_REVISION_CONFLICT", "The session context changed; reload it.");
          if (state === "WAITING_INPUT") {
            let changed = false;
            for (const i of s.interactions.values()) {
              if (i.status === "AWAITING_USER") {
                i.status = "SUPERSEDED";
                changed = true;
              }
            }
            world.write(s, () => world.moveTask(s, s.latestTask!, "STOPPED", "SUPERSEDED_BY_MESSAGE"), changed);
          }
          return ok(world.startMessage(s, body as { client_message_id: string; text: string; mode: "ASK" | "BUILD" }), "ENGINE turn receipt", 202);
        });
      }
      return refuse(405, "AI_NATIVE_SESSION_INVALID", "Method not allowed.");
    }
    if ((m = sub.match(/^\/turns\/([^/]+)\/retry$/)) && method === "POST") {
      const tid = decodeURIComponent(m[1]);
      const s = world.byId.get(tid);
      if (!s) return refuse(404, "AI_NATIVE_TURN_NOT_FOUND", NEUTRAL);
      return idempotent(ctx, "retry", String(body?.idempotency_key), { tid, ...body }, () => {
        const c = s.ctx;
        if (!c || (c.agentTurn.turn_id !== tid && c.userTurn.turn_id !== tid)) return refuse(404, "AI_NATIVE_TURN_NOT_FOUND", NEUTRAL);
        if (!["FAILED", "CANCELLED"].includes(c.attempt.status)) return refuse(409, "AI_NATIVE_TURN_NOT_RETRYABLE", "The last attempt of this turn is not failed or cancelled.");
        return ok(world.retry(s), "ENGINE turn retry receipt", 202);
      });
    }
    if ((m = sub.match(/^\/tasks\/([^/]+)\/control$/)) && method === "POST") {
      const tid = decodeURIComponent(m[1]);
      const s = world.byId.get(tid);
      const task = s?.tasks.get(tid);
      if (!s || !task) return refuse(404, "AI_NATIVE_TASK_NOT_FOUND", NEUTRAL);
      return idempotent(ctx, "control", String(body?.idempotency_key), { tid, ...body }, () => {
        const controllable = ["RUNNING", "WAITING_INPUT", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"].includes(task.state);
        if (body?.control !== "STOP" || !controllable) {
          return ok({ schema_version: "ai_native.task_control.v1", task: world.pubTask(s, task), applied: false, reason_code: body?.control !== "STOP" ? "NOT_IN_PHASE" : "TASK_NOT_RUNNING", replayed: false }, "ENGINE task control");
        }
        const c = s.ctx!;
        world.cancel(s);
        c.attempt.status = "CANCELLED";
        c.attempt.ended = now();
        c.agentTurn.status = "CANCELLED";
        world.write(s, () => {
          world.append(s, { task_id: task.task_id, turn_id: c.agentTurn.turn_id, attempt_id: c.attempt.attempt_id, type: "turn.cancelled", payload: { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" } });
          world.moveTask(s, task, "STOPPED", "USER_STOP", c.attempt.attempt_id);
        });
        return ok({ schema_version: "ai_native.task_control.v1", task: world.pubTask(s, task), applied: true, reason_code: null, replayed: false }, "ENGINE task control");
      });
    }
    if ((m = sub.match(/^\/interactions\/([^/]+)\/reply$/)) && method === "POST") {
      const iid = decodeURIComponent(m[1]);
      const s = world.byId.get(iid);
      const i = s?.interactions.get(iid);
      if (!s || !i) return refuse(404, "AI_NATIVE_INTERACTION_NOT_FOUND", NEUTRAL);
      return idempotent(ctx, "reply", String(body?.idempotency_key), { iid, ...body }, () => {
        if (i.status !== "AWAITING_USER" || body?.revision !== i.revision) return refuse(409, "AI_NATIVE_INTERACTION_SUPERSEDED", "This question was already answered or replaced.");
        i.status = body?.skipped ? "SKIPPED" : "ANSWERED";
        i.answers = body?.skipped ? null : body?.answers;
        i.answered_at_utc_ms = now();
        const c = s.ctx;
        world.write(s, () => {
          world.append(s, { task_id: i.task_id, turn_id: i.turn_id, attempt_id: c?.attempt.attempt_id ?? null, type: "interaction.answered", payload: { interaction_id: i.interaction_id, revision: i.revision, status: i.status, answered_at_utc_ms: i.answered_at_utc_ms } });
          if (c && s.latestTask?.state === "WAITING_INPUT") world.moveTask(s, c.task, "RUNNING", "USER_ANSWERED", c.attempt.attempt_id);
        }, true);
        if (c?.rest) world.schedule(s, c, c.rest);
        return ok({ schema_version: "ai_native.interaction_reply.v1", interaction: i, turn: null, replayed: false }, "ENGINE interaction reply");
      });
    }
    if ((m = sub.match(/^\/sessions\/([^/]+)\/view-contexts\/([^/]+)\/selection$/)) && method === "POST") return this.selection(ctx, decodeURIComponent(m[1]), decodeURIComponent(m[2]));
    const wave2 = this.wave2(ctx); // S11-A1
    if (wave2) return wave2;
    this.unhandled.push(`${method} ${ctx.path}`);
    return refuse(404, "AI_NATIVE_SESSION_NOT_FOUND", NEUTRAL, "BUILT unhandled route");
  }

  // S11-A1
  /**
   * The S11 wave-2 reads every screen now makes, answered as the server does
   * on this lane when no scenario models them: the evaluation scope and the
   * branch list 404 with their flag codes (`FEATURE_AI_NATIVE_CONTEXT_V1` /
   * `FEATURE_AI_NATIVE_BRANCHES` off, the screens keep their S10 text); 02's
   * cold entry is the B1 sample re-keyed to the workspace; a latest-validation
   * or contract read of a draft no scenario holds is the neutral 404.
   * S11-F1: 01's brief read 404s with the context v1 code like the scope read.
   */
  private wave2(ctx: RouteCtx): Reply | null {
    const { method, sub, world } = ctx;
    if (method !== "GET") return null;
    if (/^\/sessions\/[^/]+\/evaluation-scope$/.test(sub)) return refuse(404, "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", NEUTRAL, "BUILT AiNativeErrorSchema · context v1 off on this lane");
    if (/^\/sessions\/[^/]+\/branches$/.test(sub)) return refuse(404, "AI_NATIVE_BRANCHES_NOT_ENABLED", NEUTRAL, "BUILT AiNativeErrorSchema · branches off on this lane");
    if (/^\/sessions\/[^/]+\/brief$/.test(sub)) return refuse(404, "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", NEUTRAL, "BUILT AiNativeErrorSchema · context v1 off on this lane"); // S11-F1 (01 brief read)
    if (sub === "/drafts/cold-entry") {
      const body: Record<string, unknown> = { ...readJson<Record<string, unknown>>(join(CONTRACTS, "ai-native", "drafts", "samples", "draft-cold-entry.json")), workspace_id: world.opts.workspace };
      return revalidate(ctx, String(body.etag), body, "SAMPLE drafts/draft-cold-entry re-keyed");
    }
    if (sub === "/authoring/validations" || /^\/drafts\/[^/]+\/revisions\/[^/]+\/contract$/.test(sub)) return refuse(404, "AI_NATIVE_NOT_READABLE", NEUTRAL, "BUILT AiNativeErrorSchema · no draft held");
    return null;
  }
  // end S11-A1

  /**
   * S10-A1 · `POST sessions/{sid}/view-contexts/{vc}/selection` (S10-B1
   * BR-78) for every stub session: the `live/view-selection.stored` sample
   * re-keyed to the request; the seq grows only when the selection changes,
   * with one `SELECTION_CHANGED` carrying the VIEW_SELECTION subject; a repeat
   * replays and announces nothing (`view-selection.service.ts`).
   */
  private selection(ctx: RouteCtx, sid: string, vc: string): Reply {
    const { world } = ctx;
    const s = world.byId.get(sid);
    if (!s || s.session_id !== sid) return refuse(404, "AI_NATIVE_SELECTION_NOT_FOUND", NEUTRAL);
    const body = (ctx.body ?? {}) as { experiment_id?: string | null; node_id?: string | null };
    const held = ((s.ext.selections as Record<string, Record<string, unknown>> | undefined) ?? {})[vc] ?? null;
    if (held && held.experiment_id === (body.experiment_id ?? null) && held.node_id === (body.node_id ?? null)) return ok({ ...held, replayed: true }, "SAMPLE live/view-selection.stored (replayed)");
    const sample = readJson<Record<string, unknown>>(join(CONTRACTS, "ai-native", "live", "samples", "view-selection.stored.json"));
    const seq = held ? Number(held.seq) + 1 : 1;
    const row = { ...sample, selection_id: newId("vsl"), session_id: s.session_id, view_context_id: vc, seq, experiment_id: body.experiment_id ?? null, node_id: body.node_id ?? null, selected_at_utc_ms: now(), replayed: false };
    s.ext.selections = { ...((s.ext.selections as Record<string, unknown> | undefined) ?? {}), [vc]: row };
    world.appendRaw(s, {
      type: "snapshot.invalidated",
      payload: { snapshot_revision: s.snapshot_revision + 1, reason_code: "SELECTION_CHANGED", subject: { kind: "VIEW_SELECTION", id: row.selection_id, parent_id: row.experiment_id, revision: seq, state: null } },
    });
    return ok(row, "SAMPLE live/view-selection.stored re-keyed");
  }

  /* --------------------------------------------------------- shell API */

  shell(ctx: RouteCtx): Reply | null {
    const { path, method } = ctx;
    const principal = this.world.opts.principal;
    if (path === "/api/auth/context") {
      return ok(
        {
          state: "AUTHENTICATED",
          principal: { principalId: principal, username: "e2e-alice", role: "researcher", sessionId: "e2esess", mustChangePassword: false, authnMethods: ["password"], issuedAt: new Date(now()).toISOString(), exp: Math.floor(now() / 1000) + 3600 },
          access_identity: { sub: "e2e-sub", email: null },
        },
        "SHELL auth context (pinned values)",
        200,
        /* the double-submit token the gateway sets with the session (`authApi.ts` reads it) */
        { "set-cookie": `__Host-portal_csrf=${CSRF}; Path=/; Secure; SameSite=Strict` },
      );
    }
    if (path === "/api/health" || path === "/api/control/healthz") return ok({ status: "ok", version: "e2e-stub" }, "SHELL health");
    if (path === "/api/admin/access/self") return ok({ user_id: principal, is_owner: false, owner_state: "NOT_OWNER", capabilities: [] }, "SHELL access self");
    if (path === "/api/v1/portal/registry") return revalidate(ctx, '"registry-e2e"', readJson(join(REGISTRY, "registry.public.json")), "REGISTRY fixtures/registry.public.json");
    if (path === "/api/v1/portal/links") return revalidate(ctx, '"links-e2e"', readJson(join(REGISTRY, "links.public.json")), "REGISTRY fixtures/links.public.json");
    if (path === "/api/v1/portal/summary") return ok(readJson(join(REGISTRY, "summary.healthy.json")), "REGISTRY fixtures/summary.healthy.json", 200, { "cache-control": "no-store" });
    if (path === "/api/v1/portal/capabilities") return ok({}, "SHELL capabilities (empty)");
    if (path === "/api/v1/research/datasets" && method === "GET") return ok(contractFixture("research-preflight.dataset-catalog"), "CONTRACT research-preflight.dataset-catalog");
    if (path === "/api/v1/research/datasets/catalog-v2") return refuse(404, "NOT_FOUND", "catalog-v2 is not published here", "KNOWN 404 catalog-v2 (F6-21)");
    if (path === "/api/v1/quantbt/runs" && method === "GET") return ok(readJson(join(REPO, "apps", "portal", "frontend", "e2e", "research-foundation", "run-library.json")), "REPO e2e/research-foundation/run-library.json", 200, { "cache-control": "no-store" });
    if (path === "/api/v1/research/quantbt/atlas") return revalidate(ctx, '"atlas-e2e"', contractFixture("research-foundation.atlas-current"), "CONTRACT research-foundation.atlas-current");
    return null;
  }

  /* ------------------------------------------------------- the router */

  async handle(route: Route, request: Request, dist: string | null): Promise<void> {
    const url = new URL(request.url());
    const path = url.pathname;
    if (!path.startsWith("/api/")) {
      if (dist) return serveDist(route, dist, path);
      await route.continue().catch(() => undefined);
      return;
    }
    const method = request.method();
    const write = method !== "GET" && method !== "HEAD";
    const op = path.startsWith(AN) ? operationOf(method, path) : null;
    const entry: NetEntry = { method, path, search: url.search, op, status: null, write, startedAt: now(), endedAt: null, origin: null, sse: op === "aiNativeSessionEventsStreamV1", screen: this.net.screen };
    this.net.requests.push(entry);
    let body: unknown;
    if (write) {
      try {
        body = request.postData() ? JSON.parse(request.postData()!) : undefined;
      } catch {
        body = null;
      }
      this.received.push({ method, path, body });
    }
    const headers = await request.allHeaders();
    const ctx: RouteCtx = { method, url, path, sub: path.startsWith(AN) ? path.slice(AN.length) : "", body, headers, world: this.world, stub: this };
    if (entry.sse) return this.events(route, ctx, entry);
    let reply: Reply | null = null;
    try {
      if (path.startsWith(AN)) {
        if (write && headers["x-portal-csrf"] !== CSRF) reply = refuse(403, "AI_NATIVE_CSRF_REJECTED", "The request was refused.");
        else reply = await this.aiNative(ctx);
      } else {
        reply = (await this.scenario?.route?.(ctx)) ?? this.shell(ctx);
      }
    } catch (error) {
      reply = refuse(500, "E2E_STUB_ERROR", String((error as Error).message ?? error).slice(0, 200), "BUILT stub exception");
      this.unhandled.push(`EXCEPTION ${method} ${path}: ${String((error as Error).stack ?? error).slice(0, 400)}`);
    }
    if (!reply) {
      this.unhandled.push(`${method} ${path}`);
      reply = refuse(404, "E2E_NOT_STUBBED", `the e2e stub has no route for ${path}`, "BUILT not stubbed");
    }
    if (op) {
      if (write && body !== undefined && !reply.raw) this.ledger.request(op, body);
      if (!write) {
        const query = Object.fromEntries(url.searchParams.entries());
        if (Object.keys(query).length > 0) this.ledger.request(op, query);
      }
      if (reply.status >= 200 && reply.status < 300 && reply.body !== undefined) this.ledger.response(op, reply.status, reply.body);
      if (reply.status >= 400) this.ledger.refusal(`${op} ${reply.status}`, reply.body);
    }
    this.origins[reply.origin] = (this.origins[reply.origin] ?? 0) + 1;
    entry.origin = reply.origin;
    entry.status = reply.status;
    try {
      await route.fulfill({
        status: reply.status,
        headers: { "content-type": "application/json", "x-request-id": rid(), ...(reply.headers ?? {}) },
        body: reply.status === 304 || reply.body === undefined ? "" : JSON.stringify(reply.body),
      });
    } catch {
      /* the page went away (navigation, close) */
    }
    entry.endedAt = now();
  }

  /**
   * The session stream: answered as soon as events after `after_seq` exist
   * (each frame `id` / `event: ai_native.event` / `data`), else held until
   * one arrives (at most 15 s, then one heartbeat). A route cannot keep a
   * response open, so each answer ends the stream and the FE reopens it from
   * its cursor (`eventStream.ts`, 1 s after a clean open): the stream still
   * carries every event exactly once, in order.
   */
  private async events(route: Route, ctx: RouteCtx, entry: NetEntry): Promise<void> {
    const sid = decodeURIComponent(ctx.sub.split("/")[2] ?? "");
    const s = this.world.byId.get(sid);
    if (!this.world.opts.aiNative || !s || s.session_id !== sid) {
      const r = refuse(404, "AI_NATIVE_SESSION_NOT_FOUND", NEUTRAL);
      entry.status = 404;
      entry.endedAt = now();
      await route.fulfill({ status: 404, headers: { "content-type": "application/json" }, body: JSON.stringify(r.body) }).catch(() => undefined);
      return;
    }
    const after = Number(ctx.url.searchParams.get("after_seq") ?? 0);
    this.ledger.request("aiNativeSessionEventsStreamV1", Object.fromEntries(ctx.url.searchParams.entries()));
    const pending = () => s.events.filter((e) => e.sequence > after);
    if (pending().length === 0 && !this.world.disposed) {
      await new Promise<void>((resolve) => {
        const done = () => {
          s.subs.delete(done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 15_000);
        s.subs.add(done);
      });
      /* let the rest of the same write land (one batch = several events) */
      await new Promise((r) => setTimeout(r, 30));
    }
    const frames = pending()
      .map((e) => {
        this.ledger.check("event frame", "AiNativeEventSchema", e);
        return `id: ${e.sequence}\nevent: ai_native.event\ndata: ${JSON.stringify(e)}\n\n`;
      })
      .join("");
    const heartbeat = frames ? "" : `event: ai_native.heartbeat\ndata: ${JSON.stringify({ schema_version: "ai_native.event_stream.v1", event_type: "ai_native.heartbeat", terminal: false })}\n\n`;
    entry.status = 200;
    entry.origin = "ENGINE event stream";
    this.origins[entry.origin] = (this.origins[entry.origin] ?? 0) + 1;
    try {
      await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: `: e2e stub\n\n${frames}${heartbeat}` });
    } catch {
      /* closed by the page */
    }
    entry.endedAt = now();
  }

  report() {
    const api = this.net.api();
    return {
      label: "PASS · fixture",
      zod: this.ledger.summary(),
      origins: this.origins,
      unhandled: this.unhandled,
      requests: api.length,
      writes: api.filter((r) => r.write).map((r) => `${r.method} ${r.path} ${r.status}`),
    };
  }
}

/** Installs the stubs on a context (call before the first navigation). */
export async function installStubs(context: BrowserContext, options: StubOptions): Promise<Stub> {
  const stub = new Stub(options);
  const dist = process.env.AI_NATIVE_E2E_DIST ? normalize(process.env.AI_NATIVE_E2E_DIST) : null;
  const origin = new URL(options.baseURL).origin;
  await context.route(
    (url) => url.origin === origin,
    (route, request) => stub.handle(route, request, dist),
  );
  /* nothing leaves the machine: any other origin is aborted and recorded */
  await context.route(
    (url) => url.origin !== origin && !url.protocol.startsWith("data") && !url.protocol.startsWith("blob"),
    async (route, request) => {
      stub.unhandled.push(`EXTERNAL ${request.method()} ${request.url()}`);
      await route.abort().catch(() => undefined);
    },
  );
  return stub;
}
