/**
 * S8-D1 (DX-246…DX-248) · usage v2 read model: the widening of
 * `GET sessions/{id}/usage` and route S8-6 `GET usage/actor`.
 *
 * Attempt rows gain `provider` (from the attempt's S8-B1 binding; none →
 * null), `facts` (the latest final receipt's facts, verbatim) and `cost`;
 * task and session rows gain `cost` and `metrics`. The actor summary sums the
 * actor's own sessions in one workspace within the window (≤ 200 sessions,
 * `complete` false beyond or past a read bound). Requests are keyed by
 * (attempt, provider request), so a reconnect replay is never counted twice
 * and two attempts never share a request.
 *
 * What it never does: change an S7 counter, price without the configured
 * snapshot, show 0 for an unknown counter, cost or metric, read another
 * actor's session (owner + membership, neutral 404), or call a bridge.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import type { AiNativeProviderStore, ProviderBindingRow } from "../provider/provider.store";
import { AI_NATIVE_PROVIDER_STORE } from "../provider/provider.tokens";
import type { AiNativeAttemptProvider, AiNativeReceiptFacts, AiNativeUsageSummary } from "../session.contract";
import {
  type AiNativeStore,
  type AiNativeTx,
  type SessionRow,
  type SessionUsageRow,
  USAGE_V2_READ_LIMITS,
  type UsageAttemptRow,
  type UsageReceiptFactsRow,
} from "../session.store";
import { type MetricRequest, usageMetrics } from "./metrics";
import { type AiNativePricingSource, AI_NATIVE_PRICING_SNAPSHOT, aggregateCost, attemptCost, type AttemptPrice, priceAttempt, priceReceipt, PRICING_ABSENT } from "./pricing";
import { aggregateUsage, coveredAvailability } from "./usage-consumer";
import type { AiNativeActorUsageSummary, AiNativeUsageTotals } from "./usage-v2.contract";
import type { AiNativeUsageV2Reader, UsageV2SessionFacts } from "./usage-v2.tokens";

type UsageV2Config = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_USAGE_V2" | "AI_NATIVE_USAGE_ACTOR_WINDOW_MS">;

/** Strong, opaque ETag (same format as the session service's). */
const etag = (kind: string, facts: unknown) => `"an-${kind}-${sha256Digest(facts).slice(7, 39)}"`;

// ------------------------------------------------------------------ pure core

/** Usage v2 of one attempt: its priced requests, metric requests and the receipt facts projection. */
export interface AttemptUsageV2 {
  attempt_id: string;
  price: AttemptPrice;
  requests: MetricRequest[];
  facts: AiNativeReceiptFacts | null;
}

const byRevision = (left: SessionUsageRow, right: SessionUsageRow) => left.usage_revision - right.usage_revision;
const newest = (left: SessionUsageRow, right: SessionUsageRow) =>
  right.created_at - left.created_at || right.usage_revision - left.usage_revision || (right.usage_id > left.usage_id ? 1 : -1);

/**
 * One attempt from its receipts (any order), the facts rows by usage id and
 * whether the bridge started it (an attempt started without any receipt is
 * one unobserved request; one never started made no model call).
 */
export function attemptUsageV2(
  attempt: { attempt_id: string; started: boolean; model_profile_ref: string | null },
  rows: readonly SessionUsageRow[],
  factsById: ReadonlyMap<string, UsageReceiptFactsRow>,
  source: AiNativePricingSource,
): AttemptUsageV2 {
  const groups = new Map<string, SessionUsageRow[]>();
  for (const row of rows) groups.set(row.provider_request_ref, [...(groups.get(row.provider_request_ref) ?? []), row]);
  const requests: MetricRequest[] = [];
  const prices = [...groups.entries()].map(([ref, group]) => {
    const ordered = [...group].sort(byRevision);
    const total = aggregateUsage(ordered);
    const latest = factsById.get(ordered[ordered.length - 1].usage_id) ?? null;
    let buckets: Map<string, number> | null = new Map();
    for (const row of ordered) {
      const facts = factsById.get(row.usage_id);
      if (!facts) {
        buckets = null;
        break;
      }
      if (row.cumulative) buckets = new Map(facts.cache_write_buckets.map((bucket) => [bucket.bucket_ref, bucket.tokens]));
      else for (const bucket of facts.cache_write_buckets) buckets.set(bucket.bucket_ref, (buckets.get(bucket.bucket_ref) ?? 0) + bucket.tokens);
    }
    const counters = total.counters;
    requests.push({
      attempt_id: attempt.attempt_id,
      provider_request_ref: ref,
      model_profile_ref: latest?.model_profile_ref ?? attempt.model_profile_ref,
      cache_read_input_tokens: counters.cache_read_input_tokens,
      input_total_tokens: counters.input_total_tokens,
      usable: total.availability === "REPORTED",
    });
    const bucketList = buckets ? [...buckets.entries()].map(([bucket_ref, tokens]) => ({ bucket_ref, tokens })) : [];
    return priceReceipt(buckets ? latest : null, counters, bucketList, source);
  });
  if (rows.length === 0 && attempt.started) {
    requests.push({ attempt_id: attempt.attempt_id, provider_request_ref: null, model_profile_ref: attempt.model_profile_ref,
      cache_read_input_tokens: null, input_total_tokens: null, usable: false });
  }
  const finals = rows.filter((row) => row.final);
  const pick = [...(finals.length > 0 ? finals : rows)].sort(newest)[0];
  const picked = pick ? factsById.get(pick.usage_id) ?? null : null;
  return {
    attempt_id: attempt.attempt_id,
    price: priceAttempt(prices, source),
    requests,
    facts: picked ? { mapping_version: picked.mapping_version, cache_outcome: picked.cache_outcome, receipt_availability: picked.receipt_availability } : null,
  };
}

/** The public provider projection of a binding (`connection_ref` never exists on it). */
export function attemptProvider(binding: ProviderBindingRow | undefined, bridgeVersion: string | null): AiNativeAttemptProvider | null {
  if (!binding) return null;
  return {
    model_profile_ref: binding.model_profile_ref,
    runtime_label: binding.runtime_label,
    selection_source: binding.selection_source,
    capability_revision: binding.capability_revision,
    bridge_version: bridgeVersion,
  };
}

/** Counters summed per (attempt, provider request); S8-D1-F1: S7 `aggregateUsage` keys that way itself now. */
export function countersByAttempt(rows: readonly SessionUsageRow[]) {
  return aggregateUsage(rows);
}

/** Widen an S7 usage body (pure; the counters and every S7 field stay as they are). */
export function widenUsageBody(
  body: AiNativeUsageSummary,
  rows: readonly SessionUsageRow[],
  read: UsageV2SessionFacts,
  bindings: readonly ProviderBindingRow[],
  source: AiNativePricingSource,
): AiNativeUsageSummary {
  const factsById = new Map(read.facts.map((row) => [row.usage_id, row]));
  const attemptsById = new Map(read.attempts.map((row) => [row.attempt_id, row]));
  const bindingsByAttempt = new Map(bindings.map((row) => [row.attempt_id, row]));
  const all: AttemptUsageV2[] = [];
  const tasks = body.tasks.map((task) => {
    const usages = task.attempts.map((row) => {
      const stored = attemptsById.get(row.attempt_id);
      const binding = bindingsByAttempt.get(row.attempt_id);
      const usage = attemptUsageV2(
        { attempt_id: row.attempt_id, started: stored?.bridge_version != null, model_profile_ref: binding?.model_profile_ref ?? null },
        rows.filter((receipt) => receipt.attempt_id === row.attempt_id), factsById, source);
      all.push(usage);
      return { row: { ...row, provider: attemptProvider(binding, stored?.bridge_version ?? null), facts: usage.facts, cost: attemptCost(usage.price, source) }, usage };
    });
    return {
      ...task,
      attempts: usages.map((item) => item.row),
      cost: aggregateCost(usages.map((item) => item.usage.price), source),
      metrics: usageMetrics(usages.flatMap((item) => item.usage.requests)),
    };
  });
  return {
    ...body,
    tasks,
    cost: aggregateCost(all.map((usage) => usage.price), source),
    metrics: usageMetrics(all.flatMap((usage) => usage.requests)),
  };
}

// ------------------------------------------------------------------ service

@Injectable()
export class AiNativeUsageV2Service implements AiNativeUsageV2Reader {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: UsageV2Config,
    @Optional() @Inject(AI_NATIVE_PRICING_SNAPSHOT) private readonly pricing: AiNativePricingSource | null = null,
    /* S8-B1's provider store (bindings by attempt); absent → every attempt `provider` null. */
    @Optional() @Inject(AI_NATIVE_PROVIDER_STORE) private readonly providers: AiNativeProviderStore | null = null,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_USAGE_V2 === "true";
  }

  private source(): AiNativePricingSource {
    return this.pricing ?? PRICING_ABSENT;
  }

  async readSession(tx: AiNativeTx, sessionId: string): Promise<UsageV2SessionFacts> {
    return { facts: await tx.usageFactsOfSessions([sessionId], 0), attempts: await tx.usageAttemptsOfSessions([sessionId]) };
  }

  async widen(actor: { actorUserId: string }, session: Pick<SessionRow, "session_id" | "workspace_id">, rows: readonly SessionUsageRow[], body: AiNativeUsageSummary,
    s7Etag: string, read: UsageV2SessionFacts): Promise<{ body: AiNativeUsageSummary; etag: string }> {
    const attemptIds = body.tasks.flatMap((task) => task.attempts.map((attempt) => attempt.attempt_id));
    // Bindings are immutable and written before the attempt's first bridge call, so a later read sees every binding of these attempts.
    const bindings = this.providers && attemptIds.length > 0
      ? await this.providers.withActor({ actorUserId: actor.actorUserId, workspaceId: session.workspace_id }, "read",
        (unit) => unit.provider.bindingsByAttempts(attemptIds.slice(0, 200)))
      : [];
    const source = this.source();
    const widened = widenUsageBody(body, rows, read, bindings, source);
    return {
      body: widened,
      etag: etag("usage-v2", [s7Etag, read.facts.length, read.attempts.map((row) => [row.attempt_id, row.bridge_version]), bindings.map((row) => row.binding_id).sort(),
        source.state === "CONFIGURED" ? [source.snapshot.pricing_ref, source.snapshot.version] : source.detail]),
    };
  }

  /**
   * S11-B4 (BR-101): totals by the existing capability. `mayReadWorkspaceTotals` is the controller's answer of the existing Portal ADMIN
   * predicate (no PortalUser reaches the service); without it a WORKSPACE request is the actor's own totals with a typed reason.
   */
  async totals(actor: { actorUserId: string }, workspaceId: string, fromUtcMs: number | undefined, scope: "ACTOR" | "WORKSPACE", mayReadWorkspaceTotals: boolean)
    : Promise<{ body: AiNativeUsageTotals; etag: string }> {
    const applied = scope === "WORKSPACE" && mayReadWorkspaceTotals ? "WORKSPACE" : "ACTOR";
    const now = this.clock.now();
    const floor = Math.max(0, now - this.config.AI_NATIVE_USAGE_ACTOR_WINDOW_MS);
    if (fromUtcMs !== undefined && fromUtcMs > now) throw new AiNativeError("AI_NATIVE_USAGE_INVALID", "The usage window starts in the future.", 400);
    const from = Math.max(fromUtcMs ?? floor, floor);
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      let sessions: Array<{ session_id: string; last_activity_at: number; owner_user_id: string }>;
      if (applied === "WORKSPACE") {
        if (!tx.workspaceUsageSessions) throw AiNativeError.unavailable("Workspace usage totals are not available in this deployment.");
        sessions = await tx.workspaceUsageSessions(workspaceId, from, USAGE_V2_READ_LIMITS.sessions + 1);
      } else {
        sessions = (await tx.actorUsageSessions(workspaceId, actor.actorUserId, from, USAGE_V2_READ_LIMITS.sessions + 1)).map((row) => ({ ...row, owner_user_id: actor.actorUserId }));
      }
      const ids = sessions.slice(0, USAGE_V2_READ_LIMITS.sessions).map((row) => row.session_id);
      if (ids.length === 0) return { sessions, ids, receipts: [], facts: [], attempts: [] };
      return { sessions, ids, receipts: await tx.usageReceiptsOfSessions(ids, from), facts: await tx.usageFactsOfSessions(ids, from), attempts: await tx.usageAttemptsOfSessions(ids) };
    });
    const summary = this.summarize(read, from);
    const body: AiNativeUsageTotals = {
      schema_version: "ai_native.usage_totals.v1",
      workspace_id: workspaceId,
      scope_requested: scope,
      scope_applied: applied,
      scope_reason: scope === "WORKSPACE" && applied === "ACTOR" ? "WORKSPACE_TOTALS_NOT_PERMITTED" : null,
      from_utc_ms: from,
      to_utc_ms: now,
      sessions: read.ids.length,
      actors: new Set(read.sessions.slice(0, USAGE_V2_READ_LIMITS.sessions).map((row) => row.owner_user_id)).size,
      ...summary,
      as_of_utc_ms: now,
    };
    const source = this.source();
    return {
      body,
      etag: etag("usage-totals", [workspaceId, actor.actorUserId, scope, applied, fromUtcMs ?? null, read.sessions.map((row) => [row.session_id, row.last_activity_at]),
        read.receipts.length, read.attempts.length, source.state === "CONFIGURED" ? [source.snapshot.pricing_ref, source.snapshot.version] : source.detail]),
    };
  }

  /** S11-B4: the counters, cost, metrics and completeness of a bounded usage read (the S8-6 computation, shared). */
  private summarize(read: { sessions: readonly unknown[]; receipts: SessionUsageRow[]; facts: UsageReceiptFactsRow[]; attempts: UsageAttemptRow[] }, from: number) {
    const source = this.source();
    const factsById = new Map(read.facts.map((row) => [row.usage_id, row]));
    const receiptsByAttempt = new Map<string, SessionUsageRow[]>();
    for (const row of read.receipts) receiptsByAttempt.set(row.attempt_id, [...(receiptsByAttempt.get(row.attempt_id) ?? []), row]);
    const inWindow = (row: UsageAttemptRow) => receiptsByAttempt.has(row.attempt_id) || (row.started_at !== null && row.started_at >= from);
    const usages = read.attempts.filter(inWindow).map((row) =>
      attemptUsageV2({ attempt_id: row.attempt_id, started: row.bridge_version !== null, model_profile_ref: null }, receiptsByAttempt.get(row.attempt_id) ?? [], factsById, source));
    const total = countersByAttempt(read.receipts);
    return {
      availability: coveredAvailability(total.availability, read.attempts.filter(inWindow).map((row) => row.attempt_id), read.receipts), // S12-P16 (DX-369 b)
      counters: total.counters,
      cost: aggregateCost(usages.map((usage) => usage.price), source),
      metrics: usageMetrics(usages.flatMap((usage) => usage.requests)),
      complete: read.sessions.length <= USAGE_V2_READ_LIMITS.sessions
        && read.receipts.length < USAGE_V2_READ_LIMITS.receipts && read.attempts.length < USAGE_V2_READ_LIMITS.attempts,
    };
  }

  /** S8-6: the actor's own sessions in `workspaceId` within the window. */
  async actorUsage(actor: { actorUserId: string }, workspaceId: string, fromUtcMs: number | undefined): Promise<{ body: AiNativeActorUsageSummary; etag: string }> {
    const now = this.clock.now();
    const floor = Math.max(0, now - this.config.AI_NATIVE_USAGE_ACTOR_WINDOW_MS);
    if (fromUtcMs !== undefined && fromUtcMs > now) throw new AiNativeError("AI_NATIVE_USAGE_INVALID", "The usage window starts in the future.", 400);
    const from = Math.max(fromUtcMs ?? floor, floor);
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      const sessions = await tx.actorUsageSessions(workspaceId, actor.actorUserId, from, USAGE_V2_READ_LIMITS.sessions + 1);
      const ids = sessions.slice(0, USAGE_V2_READ_LIMITS.sessions).map((row) => row.session_id);
      if (ids.length === 0) return { sessions, ids, receipts: [], facts: [], attempts: [] };
      return {
        sessions,
        ids,
        receipts: await tx.usageReceiptsOfSessions(ids, from),
        facts: await tx.usageFactsOfSessions(ids, from),
        attempts: await tx.usageAttemptsOfSessions(ids),
      };
    });
    const source = this.source();
    // S11-B4: the computation is shared with the totals read (same fields, same order).
    const summary = this.summarize(read, from);
    const body: AiNativeActorUsageSummary = {
      schema_version: "ai_native.actor_usage.v1",
      workspace_id: workspaceId,
      from_utc_ms: from,
      to_utc_ms: now,
      sessions: read.ids.length,
      availability: summary.availability,
      counters: summary.counters,
      cost: summary.cost,
      metrics: summary.metrics,
      complete: summary.complete,
      as_of_utc_ms: now,
    };
    return {
      body,
      etag: etag("actor-usage", [workspaceId, actor.actorUserId, fromUtcMs ?? null, read.sessions.map((row) => [row.session_id, row.last_activity_at]),
        read.receipts.length, read.attempts.length, source.state === "CONFIGURED" ? [source.snapshot.pricing_ref, source.snapshot.version] : source.detail]),
    };
  }
}
