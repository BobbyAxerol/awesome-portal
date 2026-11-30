/**
 * AI Native session reads and session-level writes: create, list (00 Resume
 * rows), snapshot, context patch, usage totals and the Activity page.
 *
 * The snapshot is one projection per session + view context built from
 * persisted facts in one read transaction; `available_actions` come from the
 * policy table, never from the browser. What this service never does: it
 * never lists or reads another user's session (owner + membership, neutral
 * 404), never retargets a running task when the context changes (tasks keep
 * their immutable binding), never resolves a pinned ref against Research,
 * and never fills an unknown counter with 0.
 *
 * Context component states (F2-07): a pin the access port refuses turns its
 * component `DENIED`; `invalidateRefs` — a system entry point, never a
 * browser route — turns the components holding changed refs `STALE` in a new
 * context revision, announced by `context.updated` and `snapshot.invalidated`.
 * The Ask / Build mode is part of the context revision (F2-05).
 */

import type { AiNativeRequestAuthority } from "./authority/session-authority"; // A3-E
import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import { AiNativeError } from "./ai-native.error";
import { AI_NATIVE_STORE } from "./ai-native.tokens";
import { AiNativeClock } from "./clock";
import { AI_NATIVE_COMPUTE_AXIS, type AiNativeComputeAxisReader } from "./analysis/analysis.ports";
import { AI_NATIVE_DRAFT_AXIS } from "./drafts/drafts.ports";
import { AI_NATIVE_EXPERIMENT_AXIS, type AiNativeExperimentAxisReader } from "./experiments/experiments.ports";
import type { AiNativeDraftAxisReader } from "./drafts/drafts.service";
import { audit, ownedSession, priorReceipt, requestDigest, storeReceipt } from "./commands";
import { sha256Digest } from "./context/canonical";
import { buildManifest, changedComponents, markStale, normalizePins, refKey, staleComponents } from "./context/manifest";
// S7-B2-F1 (BR-93): the instruction pack a send uses, on the stored manifest and the snapshot.
import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import { type InstructionPackFacts, withInstructionPack } from "./context/manifest";
import { selectPacks } from "./context/packs/select";
import { AI_NATIVE_EVIDENCE_READER, type AiNativeEvidenceReader } from "./context/evidence-reader";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "./context/ref-access";
import { settleVersionPins } from "./context/version-pins"; // A3-W2C (B3)
import { AiNativeEventsFanout } from "./events.fanout";
import { newAiNativeId } from "./ids";
import { buildSnapshot, toPublicEvent, toPublicSession, toPublicSessionListItem } from "./projection";
import { evidenceScopeOf, laneOfPins, lanePinEdit, type EvidenceScope } from "./projection"; // S11-C4 (BR-34, F5-30)
import { recentSessionEvents } from "./memory/memory.read"; // S11-C4 (BR-34, F5-30)
import type {
  AiNativeActivityListQuery,
  AiNativeActivityPage,
  AiNativeContextComponentKey,
  AiNativeContextPatchRequest,
  AiNativeContextRef,
  AiNativeContextPatchResult,
  AiNativeEvent,
  AiNativeEvidenceSourceKind,
  AiNativeSessionCreateRequest,
  AiNativeSessionCreateResult,
  AiNativeSessionListPage,
  AiNativeSessionListQuery,
  AiNativeSessionSnapshot,
  AiNativeSessionSummary, // A3 §9.3
  AiNativeUsageSummary,
} from "./session.contract";
import type { AiNativeStore, SessionListBoundary, SessionListRow, SessionRow } from "./session.store";
import type { TaskKind } from "./session.store"; // S11-F1
// S7-B1 (DX-213)
import { AI_NATIVE_MEMORY_AXIS, type AiNativeMemoryAxisReader } from "./memory/memory.axis";
import { aggregateUsage, coveredAvailability } from "./usage/usage-consumer";
// S8-B1 (DX-241)
import type { AiNativeProviderAxisReader } from "./provider/provider.axis";
import { AI_NATIVE_PROVIDER_AXIS } from "./provider/provider.tokens";
// S8-D1 (DX-248)
import { AI_NATIVE_USAGE_V2, type AiNativeUsageV2Reader } from "./usage/usage-v2.tokens";
// S10-B1 (BR-78)
import { AI_NATIVE_VIEW_SELECTION_READER, type AiNativeViewSelectionReader } from "./experiments/view-selection.service";
import { sendKindAffordances } from "./gateway/policy"; // S11-B2 (BR-114)
import { AI_NATIVE_EFFORT_PLAN, type AiNativeEffortPlanPort, effortLevelOf } from "./context/effort-level"; // S11-F1

export interface AiNativeActor {
  actorUserId: string;
  /** A3-E (A3 §10.1): the Portal session the request came in with; absent for an in-process caller (its work stays unbound). */
  authority?: AiNativeRequestAuthority;
}

const CursorSchema = z.object({ t: z.number().int().nonnegative(), s: z.string().regex(/^ses_[a-z2-7]{20}$/) }).strict();

export function encodeSessionCursor(boundary: SessionListBoundary): string {
  return Buffer.from(JSON.stringify({ t: boundary.lastActivityAt, s: boundary.sessionId }), "utf8").toString("base64url");
}

export function decodeSessionCursor(cursor: string | undefined): SessionListBoundary | null {
  if (cursor === undefined) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = CursorSchema.safeParse(raw);
  if (!parsed.success) throw new AiNativeError("AI_NATIVE_SESSION_INVALID", "The session list cursor is not valid.", 400);
  return { lastActivityAt: parsed.data.t, sessionId: parsed.data.s };
}

/** Strong, opaque ETag over the facts a representation depends on. */
export function etagOf(kind: string, facts: unknown): string {
  return `"an-${kind}-${sha256Digest(facts).slice(7, 39)}"`;
}

/**
 * S12-P2B (DX-P2B-06, P1-C D5): the one workspace binding of every AI Native
 * resource is the Portal session's workspace (`request.portalWorkspaceId`,
 * the actor's current human workspace that SessionGuard resolved). Drafts,
 * analysis, capsules, profile rows and every session-addressed route already
 * use it; a session create or list naming another workspace is refused with
 * the neutral 404 (`AI_NATIVE_SESSION_NOT_FOUND`) instead of creating a
 * session no other AI Native route could serve. Membership of the bound
 * workspace is still checked by the store unit (`withActor`).
 */
export function boundWorkspaceId(requested: string | undefined, sessionWorkspaceId: string): string {
  if (requested !== undefined && requested !== sessionWorkspaceId) throw AiNativeError.notFound();
  return sessionWorkspaceId;
}

@Injectable()
export class AiNativeSessionService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) access?: AiNativeRefAccess | null,
    @Optional() @Inject(AI_NATIVE_EVIDENCE_READER) evidence?: AiNativeEvidenceReader | null,
    /* S3-B1 (DX-96): the `compute` snapshot axis reader; absent (or analysis off) → no axis. */
    @Optional() @Inject(AI_NATIVE_COMPUTE_AXIS) private readonly compute: AiNativeComputeAxisReader | null = null,
    /* S4-B1 (DX-127): the draft axes and authoring affordances; absent (or drafts off) → the placeholders stay. */
    @Optional() @Inject(AI_NATIVE_DRAFT_AXIS) private readonly draftAxis: AiNativeDraftAxisReader | null = null,
    /* S5-B1 (DX-154): plan / approval / node / run / evidence axes and experiment affordances; absent (or experiments off) → placeholders. */
    @Optional() @Inject(AI_NATIVE_EXPERIMENT_AXIS) private readonly experimentAxis: AiNativeExperimentAxisReader | null = null,
    /* S7-B1 (DX-213): the review axis and the S7 affordances; absent (or the readout flag off) → the S6 snapshot byte for byte. */
    @Optional() @Inject(AI_NATIVE_MEMORY_AXIS) private readonly memoryAxis: AiNativeMemoryAxisReader | null = null,
    /* S7-B2-F1 (BR-93): the context v1 flag; absent → manifests exactly as before. */
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly contextConfig: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1">
      /* S11-B2 (BR-114): the family flags of the send-kind affordances (absent = off, like `classifySendAction`). */
      & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_ANALYSIS" | "FEATURE_AI_NATIVE_DRAFTS" | "FEATURE_AI_NATIVE_EXPERIMENTS">>
      /* S11-C4 (BR-34): the readout flag gates `lane` on the context patch (absent = off). */
      & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_READOUT">> | null = null,
    /* S8-B1 (DX-241): the provider axis, affordances and attention; absent (or the provider flag off) → the S7 snapshot byte for byte. */
    @Optional() @Inject(AI_NATIVE_PROVIDER_AXIS) private readonly providerAxis: AiNativeProviderAxisReader | null = null,
    /* S8-D1 (DX-248): usage facts, cost and metrics on the usage read; absent (or FEATURE_AI_NATIVE_USAGE_V2 off) → the S7 body and ETag byte for byte. */
    @Optional() @Inject(AI_NATIVE_USAGE_V2) private readonly usageV2: AiNativeUsageV2Reader | null = null,
    /* S10-B1 (BR-78): the persisted view-context selection; absent (or FEATURE_AI_NATIVE_CONTEXT_V1 off) → the S9 snapshot byte for byte. */
    @Optional() @Inject(AI_NATIVE_VIEW_SELECTION_READER) private readonly viewSelections: AiNativeViewSelectionReader | null = null,
    /* S11-F1: the head plan kind of an EXPERIMENT task's experiment (the effort level); absent → an EXPERIMENT task reads PLAN_NOT_STORED. */
    @Optional() @Inject(AI_NATIVE_EFFORT_PLAN) private readonly effortPlan: AiNativeEffortPlanPort | null = null,
  ) {
    this.access = access ?? new AdmitAllRefAccess();
    this.evidenceSource = evidence?.kind ?? null;
  }

  private readonly access: AiNativeRefAccess;

  /** S7-B2-F1 (BR-93): core-policy:0.2.0 under FEATURE_AI_NATIVE_CONTEXT_V1, core-policy:0.1.0 when off; null without config (unchanged). */
  private instructionPack(): InstructionPackFacts | null {
    if (!this.contextConfig) return null;
    const pack = selectPacks({ contextV1: this.contextConfig.FEATURE_AI_NATIVE_CONTEXT_V1 === "true", taskKind: "CHAT", route: null, hasOutcomeUnknownCommand: false }).instruction;
    return { ref: pack.ref, digest: pack.digest, label: `${pack.name}@${pack.version}` };
  }
  /** NA-05: the bound evidence reader's kind, published on every snapshot as `evidence_source`. */
  private readonly evidenceSource: AiNativeEvidenceSourceKind | null;

  /**
   * `workspace_id` absent → the Portal session's workspace (DX-28), the same
   * default every research read uses; membership is checked either way.
   * S12-P2B (DX-P2B-06, P1-C D5): a named `workspace_id` must be the Portal
   * session's workspace (`boundWorkspaceId`), so a session lives where its
   * drafts, analysis, capsules and profile rows live; any other is the
   * neutral 404, nothing written.
   */
  async create(actor: AiNativeActor, request: AiNativeSessionCreateRequest, sessionWorkspaceId: string): Promise<AiNativeSessionCreateResult> {
    const operationId = "aiNativeSessionCreateV1" as const;
    const workspaceId = boundWorkspaceId(request.workspace_id, sessionWorkspaceId);
    const digest = requestDigest(operationId, workspaceId, { ...request, workspace_id: workspaceId, idempotency_key: undefined });
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (tx) => {
      const prior = await priorReceipt(tx, workspaceId, request.idempotency_key, operationId, digest);
      if (prior) {
        await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: operationId,
          effect_class: "APPLY_WORKSPACE", target_ref: null, outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return { ...(prior as AiNativeSessionCreateResult), replayed: true };
      }
      const now = this.clock.now();
      // A3-W2C (B3): a version pin carries the alpha the registry confirms; an unconfirmed claimed pair writes nothing.
      const pinned = normalizePins(await settleVersionPins(this.access, { actorUserId: actor.actorUserId, workspaceId,
        requested: request.initial_context?.refs ?? [], held: [], invalidCode: "AI_NATIVE_CONTEXT_INVALID" }));
      const denied = await this.access.deniedRefs({ actorUserId: actor.actorUserId, workspaceId, refs: pinned });
      const session: SessionRow = {
        session_id: newAiNativeId("ses"),
        workspace_id: workspaceId,
        owner_user_id: actor.actorUserId,
        title: request.title ?? null,
        mode: request.mode,
        status: "ACTIVE",
        context_revision: 1,
        snapshot_revision: 1,
        created_at: now,
        updated_at: now,
        last_activity_at: now,
      };
      await tx.insertSession(session);
      await tx.insertContext({
        session_id: session.session_id,
        context_revision: 1,
        context_manifest_ref: newAiNativeId("ctx"),
        mode: request.mode,
        manifest: withInstructionPack(buildManifest({ actorUserId: actor.actorUserId, workspaceId, mode: request.mode, pinnedRefs: pinned, deniedRefKeys: denied }),
          this.instructionPack()), // S7-B2-F1
        pinned_refs: pinned,
        created_by: actor.actorUserId,
        created_at: now,
      });
      const result: AiNativeSessionCreateResult = {
        schema_version: "ai_native.session_create.v1",
        session: toPublicSession(session, { turns: 0, tasks_active: 0, interactions_awaiting: 0, event_cursor: 0 }, null),
        replayed: false,
      };
      await storeReceipt(tx, { workspaceId, idempotencyKey: request.idempotency_key, operationId,
        actorUserId: actor.actorUserId, digest, response: result, at: now });
      await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "APPLY_WORKSPACE", target_ref: session.session_id, outcome: "APPLIED", reason_code: null, at: now });
      return result;
    });
  }

  async list(actor: AiNativeActor, workspaceId: string, query: AiNativeSessionListQuery): Promise<AiNativeSessionListPage> {
    const before = decodeSessionCursor(query.cursor);
    const rows = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read",
      (tx) => tx.listSessions({ workspaceId, ownerUserId: actor.actorUserId, before, limit: query.limit + 1 }));
    const page = rows.slice(0, query.limit);
    const summaries = await this.listSummaries(actor, workspaceId, page); // A3 §9.3: one batch per module, after the list's own read
    const items = page.map((row) => ({ ...toPublicSessionListItem(row), summary: summaries.get(row.session_id)! }));
    const last = items[items.length - 1];
    const next_cursor = rows.length > query.limit && last
      ? encodeSessionCursor({ lastActivityAt: last.last_activity_at_utc_ms, sessionId: last.session_id })
      : null;
    return {
      schema_version: "ai_native.session_list.v1",
      workspace_id: workspaceId,
      items,
      next_cursor,
      coverage: next_cursor === null ? "COMPLETE" : "PARTIAL", // S12-P20: a page with a cursor has more sessions behind it
      etag: etagOf("list", {
        workspaceId,
        actor: actor.actorUserId,
        cursor: query.cursor ?? null,
        limit: query.limit,
        items: items.map((item) => [item.session_id, item.snapshot_revision, item.event_cursor, item.task_state, item.summary]), // A3 §9.3: a summary change is a new representation
      }),
      as_of_utc_ms: this.clock.now(),
    };
  }

  // A3 §9.3 (Resume summary)
  /**
   * The Resume summary of a list page: the draft, plan and analyses readers'
   * batch reads over the page's session ids (a fixed number of statements per
   * module, never one per row), after the list's own transaction. A reader
   * that is absent or switched off is NOT_ENABLED for every row; one that
   * fails is UNAVAILABLE for every row. Nothing is stored or derived here.
   */
  private async listSummaries(actor: AiNativeActor, workspaceId: string, rows: readonly SessionListRow[]): Promise<Map<string, AiNativeSessionSummary>> {
    const ids = rows.map((row) => row.session_id);
    type Part<T> = { map: ReadonlyMap<string, T> } | { notRead: "NOT_ENABLED" | "UNAVAILABLE" };
    const part = async <T>(read: (() => Promise<ReadonlyMap<string, T> | null>) | null): Promise<Part<T>> => {
      if (read === null || ids.length === 0) return read === null ? { notRead: "NOT_ENABLED" } : { map: new Map() };
      try {
        const map = await read();
        return map === null ? { notRead: "NOT_ENABLED" } : { map };
      } catch {
        return { notRead: "UNAVAILABLE" };
      }
    };
    const drafts = this.draftAxis?.summaries;
    const plans = this.experimentAxis?.summaries;
    const analyses = this.compute?.summaries;
    const [draftPart, planPart, analysisPart] = await Promise.all([
      part(drafts ? () => drafts.call(this.draftAxis, actor.actorUserId, workspaceId, rows.map((row) => ({ session_id: row.session_id, pinned_refs: row.pinned_refs ?? [] }))) : null),
      part(plans ? () => plans.call(this.experimentAxis, actor.actorUserId, workspaceId, ids) : null),
      part(analyses ? () => analyses.call(this.compute, actor.actorUserId, workspaceId, ids) : null),
    ]);
    const notRead = (reason: "NOT_ENABLED" | "UNAVAILABLE") => ({ state: "NOT_READ" as const, reason_code: reason });
    const firstPin = (row: SessionListRow, kind: AiNativeContextRef["ref_kind"]) => row.pinned_refs?.find((ref) => ref.ref_kind === kind)?.ref ?? null;
    return new Map(rows.map((row): [string, AiNativeSessionSummary] => [row.session_id, {
      schema_version: "ai_native.session_summary.v1",
      pins: { alpha: firstPin(row, "ALPHA"), run: firstPin(row, "RUN"), dataset: firstPin(row, "DATASET") },
      draft: "map" in draftPart ? { state: "READ", draft: draftPart.map.get(row.session_id) ?? null } : notRead(draftPart.notRead),
      plan: "map" in planPart ? { state: "READ", plan: planPart.map.get(row.session_id) ?? null } : notRead(planPart.notRead),
      analyses: "map" in analysisPart
        ? (() => { const facts = analysisPart.map.get(row.session_id); return facts ? { state: "READ" as const, ...facts } : notRead("UNAVAILABLE"); })()
        : notRead(analysisPart.notRead),
    }]));
  }
  // end A3 §9.3

  async snapshot(actor: AiNativeActor, sessionId: string, viewContextId: string | null,
    /* S6-B1 (DX-184): the snapshot query selection (strict-parsed by the controller; never persisted, BR-78). */
    selection: { experimentId?: string; nodeId?: string } = {}): Promise<{ body: AiNativeSessionSnapshot; etag: string }> {
    let latestTaskFacts: { task_id: string; kind: TaskKind } | null = null; // S11-F1
    const body = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (tx) => {
      const session = await ownedSession(tx, actor.actorUserId, sessionId);
      const context = await tx.getContext(sessionId, session.context_revision);
      if (!context) throw AiNativeError.unavailable("The session context is not readable right now.");
      const latestTask = await tx.latestTask(sessionId);
      latestTaskFacts = latestTask ? { task_id: latestTask.task_id, kind: latestTask.kind } : null; // S11-F1
      return buildSnapshot({
        session,
        context: { ...context, manifest: withInstructionPack(context.manifest, this.instructionPack()) }, // S7-B2-F1
        tallies: await tx.sessionTallies(sessionId),
        latestTask,
        latestAgentTurn: latestTask ? await tx.agentTurnOfTask(latestTask.task_id) : null,
        latestAttempt: latestTask ? await tx.latestAttemptOfTask(latestTask.task_id) : null,
        awaiting: await tx.awaitingInteractions(sessionId),
        usage: await tx.sessionUsage(sessionId),
        attempts: await tx.sessionAttempts(sessionId), // S12-P16 (DX-369 b)
        viewContextId,
        now: this.clock.now(),
        evidenceSource: this.evidenceSource,
      });
    });
    // S11-B2 (BR-114): the send kinds as affordances, context v1 only (off or no config → the S10 snapshot byte for byte).
    const sendKinds = this.contextConfig?.FEATURE_AI_NATIVE_CONTEXT_V1 === "true"
      ? sendKindAffordances({ contextRevision: body.context.revision, taskState: body.axes.task === "IDLE" ? null : body.axes.task }, this.contextConfig)
      : null;
    if (sendKinds) body.available_actions = [...body.available_actions, ...sendKinds].slice(0, 64);
    // S10-B1 (BR-78): with no selection in the query, the view context's persisted selection (read after the session transaction; never fails the snapshot).
    const persisted = viewContextId !== null && selection.experimentId === undefined && selection.nodeId === undefined && this.viewSelections
      ? await this.viewSelections.read(actor.actorUserId, body.workspace_id, sessionId, viewContextId)
      : null;
    if (persisted) selection = persisted;
    // S3-B1: the compute axis is read after the session transaction (its own store); it never fails the snapshot.
    const compute = this.compute ? await this.compute.axis(actor.actorUserId, body.workspace_id, sessionId) : null;
    if (compute) body.axes = { ...body.axes, compute };
    // S11-F2 (A 3.4, C-M2): `analysis.find_counterexamples` from the analysis reader (analysis off or no reader → the snapshot as before).
    const counterexamples = this.compute?.counterexamples
      ? await this.compute.counterexamples(actor.actorUserId, body.workspace_id, sessionId, body.context.revision, body.context.pinned_refs)
      : null;
    if (counterexamples) body.available_actions = [...body.available_actions, counterexamples].slice(0, 64);
    // S4-B1: read after the session transaction (its own store); it never fails the snapshot.
    const authoring = this.draftAxis
      ? await this.draftAxis.read(actor.actorUserId, body.workspace_id, sessionId, body.context.pinned_refs, body.context.revision)
      : null;
    if (authoring) {
      body.axes = { ...body.axes, ...authoring.axes };
      body.available_actions = [...body.available_actions, ...authoring.actions].slice(0, 64);
    }
    // S5-B1: read after the session transaction (its own store, database only); it never fails the snapshot.
    const experiments = this.experimentAxis
      ? await this.experimentAxis.read(actor.actorUserId, body.workspace_id, sessionId, body.context.revision, selection)
      : null;
    if (experiments) {
      body.axes = { ...body.axes, ...experiments.axes };
      body.available_actions = [...body.available_actions, ...experiments.actions].slice(0, 64);
      // S6-B1 (DX-184, DX-186): the selected experiment scope and an EXPERIMENT attention row (additive).
      if (experiments.selected) body.selected = { ...body.selected, ...experiments.selected };
      if (experiments.attention && experiments.attention.length > 0) body.pending_attention = [...body.pending_attention, ...experiments.attention].slice(0, 32);
    }
    // S7-B1 (DX-213): read after the session transaction (its own unit, database only); it never fails the snapshot.
    const memory = this.memoryAxis ? await this.memoryAxis.read(actor.actorUserId, body.workspace_id, sessionId, body.context.revision, selection) : null;
    if (memory) {
      body.axes = { ...body.axes, review: memory.axes.review };
      body.available_actions = [...body.available_actions, ...memory.actions].slice(0, 64);
    }
    // S11-C4 (BR-34, F5-30): readout on (the memory axis answered) — the evidence axis of the run in scope and its lane, from persisted cards only.
    const evidenceScope = memory ? await this.evidenceScope(actor, sessionId, body) : null;
    if (evidenceScope) {
      body.selected = { ...body.selected, run_ref: evidenceScope.run_id, lane: evidenceScope.lane, revision: evidenceScope.revision };
      body.axes = { ...body.axes, evidence: evidenceScope.state, ...(evidenceScope.detail ? { evidence_detail: evidenceScope.detail } : {}) };
    }
    // A3 W2D (A3 §7.6): readout on — the experiment's full verification reads its evidence the same way, from persisted cards of its run and recorded lane.
    const verification = memory ? body.axes.experiment?.full_verification : undefined;
    if (verification && body.axes.experiment) {
      const read = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", (tx) => recentSessionEvents(tx, sessionId)).catch(() => null);
      if (read) {
        const scope = evidenceScopeOf(read.events, verification.run_id, verification.lane);
        body.axes = { ...body.axes, experiment: { ...body.axes.experiment, full_verification: { ...verification, evidence: scope.state, evidence_revision: scope.revision } } };
      }
    }
    // S8-B1 (DX-241): persisted rows and the capability memo only (no bridge call); it never fails the snapshot.
    const provider = this.providerAxis ? await this.providerAxis.read(actor.actorUserId, body.workspace_id, sessionId, body.context.revision) : null;
    if (provider) {
      body.axes = { ...body.axes, provider: provider.axis };
      body.available_actions = provider.adjust([...body.available_actions, ...provider.actions]).slice(0, 64);
      if (provider.attention.length > 0) body.pending_attention = [...body.pending_attention, ...provider.attention].slice(0, 32);
    }
    // S11-F1: the effort level from stored facts only (context v1 on; off or no config → the snapshot as before); it never fails the snapshot.
    const effort = this.contextConfig?.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" ? await this.effortLevel(actor, sessionId, body, latestTaskFacts) : null;
    if (effort) body.axes = { ...body.axes, effort_level: effort };
    return {
      body,
      etag: etagOf("snap", [body.session_id, body.snapshot_revision, body.event_cursor, body.view_context_id, actor.actorUserId, body.evidence_source ?? null,
        ...(compute ? [compute] : []), ...(authoring ? [authoring] : []), ...(experiments ? [experiments] : []), ...(memory ? [memory] : []),
        ...(evidenceScope ? [{ evidence_scope: evidenceScope }] : []), // S11-C4 (BR-34)
        ...(provider ? [{ axis: provider.axis, actions: body.available_actions, attention: provider.attention }] : []),
        ...(persisted ? [{ persisted_selection: persisted }] : []), // S10-B1 (BR-78)
        ...(sendKinds ? [{ send_kinds: sendKinds }] : []), // S11-B2 (BR-114)
        ...(effort ? [{ effort_level: effort }] : []), // S11-F1
        ...(counterexamples ? [{ counterexamples }] : [])]), // S11-F2
    };
  }

  /** S11-F1: the latest task's level; an EXPERIMENT task reads the head plan kind of the selected (else the axis') experiment. */
  private async effortLevel(actor: AiNativeActor, sessionId: string, body: AiNativeSessionSnapshot, task: { task_id: string; kind: TaskKind } | null) {
    const experimentId = body.selected.experiment_id ?? body.axes.plan?.experiment_id ?? null;
    const plan = task?.kind === "EXPERIMENT" && experimentId && this.effortPlan
      ? await this.effortPlan.planKind({ actorUserId: actor.actorUserId, workspaceId: body.workspace_id }, sessionId, experimentId)
      : null;
    return effortLevelOf({ task, plan });
  }

  /**
   * S11-C4 (BR-34, F5-30): the run in scope (the first RUN pin, else the
   * experiment axis's linked run) and the pinned lane, scored from the
   * session's newest persisted cards (`evidenceScopeOf`); null without a run.
   */
  private async evidenceScope(actor: AiNativeActor, sessionId: string, body: AiNativeSessionSnapshot): Promise<EvidenceScope | null> {
    const runId = body.context.pinned_refs.find((ref) => ref.ref_kind === "RUN")?.ref ?? body.axes.run?.run_id ?? null;
    if (runId === null) return null;
    const lane = laneOfPins(body.context.pinned_refs);
    const { events } = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", (tx) => recentSessionEvents(tx, sessionId));
    return evidenceScopeOf(events, runId, lane);
  }

  async patchContext(actor: AiNativeActor, sessionId: string, request: AiNativeContextPatchRequest): Promise<AiNativeContextPatchResult> {
    const operationId = "aiNativeSessionContextPatchV1" as const;
    // S11-C4 (BR-34): `lane` is a readout field; with the readout off it is the strict-parse 400 it was before.
    if (request.lane !== undefined && this.contextConfig?.FEATURE_AI_NATIVE_READOUT !== "true") {
      throw new AiNativeError("AI_NATIVE_CONTEXT_INVALID", "Invalid AI Native request.", 400);
    }
    const { result, events } = await this.store.withActor({ actorUserId: actor.actorUserId }, "write", async (tx) => {
      const session = await ownedSession(tx, actor.actorUserId, sessionId, true);
      if (request.expected_revision !== session.context_revision) {
        throw new AiNativeError("AI_NATIVE_REVISION_CONFLICT", "The context changed in another tab; reload the current revision.", 409);
      }
      const current = await tx.getContext(sessionId, session.context_revision);
      if (!current) throw AiNativeError.unavailable("The session context is not readable right now.");
      const laneEdit = request.lane !== undefined ? lanePinEdit(current.pinned_refs, request.lane) : { pin: [], unpin: [] }; // S11-C4 (BR-34)
      const removed = new Set([...(request.unpin ?? []), ...laneEdit.unpin].map(refKey));
      // A3-W2C (B3): requested version pins with their confirmed alpha (a held one keeps its own); an unconfirmed claimed pair writes nothing.
      const requested = await settleVersionPins(this.access, { actorUserId: actor.actorUserId, workspaceId: session.workspace_id,
        requested: request.pin ?? [], held: current.pinned_refs, invalidCode: "AI_NATIVE_CONTEXT_INVALID" });
      const pinned = normalizePins([...current.pinned_refs.filter((ref) => !removed.has(refKey(ref))), ...requested, ...laneEdit.pin]);
      if (pinned.length > 32) throw new AiNativeError("AI_NATIVE_CONTEXT_INVALID", "A session can pin at most 32 refs.", 400);
      const mode = request.mode ?? current.mode;
      const denied = await this.access.deniedRefs({ actorUserId: actor.actorUserId, workspaceId: session.workspace_id, refs: pinned });
      const manifest = withInstructionPack(buildManifest({
        actorUserId: actor.actorUserId, workspaceId: session.workspace_id, mode, pinnedRefs: pinned, deniedRefKeys: denied, previous: current.manifest,
      }), this.instructionPack()); // S7-B2-F1
      const changed = changedComponents(current.manifest, manifest);
      const now = this.clock.now();
      if (changed.length === 0 && mode === current.mode) {
        return {
          result: { schema_version: "ai_native.context_patch.v1" as const, session_id: sessionId, context_revision: current.context_revision, manifest: current.manifest, pinned_refs: current.pinned_refs },
          events: [] as AiNativeEvent[],
        };
      }
      const revision = current.context_revision + 1;
      await tx.insertContext({
        session_id: sessionId,
        context_revision: revision,
        context_manifest_ref: newAiNativeId("ctx"),
        mode,
        manifest,
        pinned_refs: pinned,
        created_by: actor.actorUserId,
        created_at: now,
      });
      await tx.updateSession(sessionId, { context_revision: revision, mode, updated_at: now, last_activity_at: now });
      const appended = await tx.appendEvents(sessionId, [{
        task_id: null, turn_id: null, attempt_id: null,
        type: "context.updated",
        payload: { context_revision: revision, changed_components: changed },
      }], now);
      await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "READ_AUTHORIZED", target_ref: sessionId, outcome: "APPLIED", reason_code: null, at: now });
      return {
        result: { schema_version: "ai_native.context_patch.v1" as const, session_id: sessionId, context_revision: revision, manifest, pinned_refs: pinned },
        events: appended.map(toPublicEvent),
      };
    });
    this.fanout.publish(sessionId, events);
    return result;
  }

  /**
   * F2-07 STALE: an upstream change to `refs` (a dataset re-imported, a run
   * superseded…) marks every BOUND component holding one of them STALE in a
   * new context revision. Tasks keep their binding; nothing is re-read. A
   * system unit of work: no browser route reaches it. Returns the components
   * marked, or an empty list when the session pins none of the refs.
   */
  async invalidateRefs(sessionId: string, refs: readonly AiNativeContextRef[]): Promise<AiNativeContextComponentKey[]> {
    const outcome = await this.store.withSystem(async (tx) => {
      const session = await tx.lockSession(sessionId);
      if (!session) return { keys: [] as AiNativeContextComponentKey[], events: [] as AiNativeEvent[] };
      const current = await tx.getContext(sessionId, session.context_revision);
      if (!current) return { keys: [] as AiNativeContextComponentKey[], events: [] as AiNativeEvent[] };
      const keys = staleComponents(current.manifest, current.pinned_refs, refs);
      if (keys.length === 0) return { keys, events: [] as AiNativeEvent[] };
      const now = this.clock.now();
      const revision = current.context_revision + 1;
      await tx.insertContext({
        session_id: sessionId,
        context_revision: revision,
        context_manifest_ref: newAiNativeId("ctx"),
        mode: current.mode,
        manifest: withInstructionPack(markStale(current.manifest, keys), this.instructionPack()), // S7-B2-F1
        pinned_refs: current.pinned_refs,
        created_by: current.created_by,
        created_at: now,
      });
      await tx.updateSession(sessionId, { context_revision: revision, updated_at: now });
      const appended = await tx.appendEvents(sessionId, [{
        task_id: null, turn_id: null, attempt_id: null,
        type: "context.updated",
        payload: { context_revision: revision, changed_components: keys },
      }], now);
      return { keys, events: appended.map(toPublicEvent) };
    });
    this.fanout.publish(sessionId, outcome.events);
    return outcome.keys;
  }

  async usage(actor: AiNativeActor, sessionId: string): Promise<{ body: AiNativeUsageSummary; etag: string }> {
    const { rows, attempts, revision, v2 } = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (tx) => {
      const session = await ownedSession(tx, actor.actorUserId, sessionId);
      const read = { rows: await tx.sessionUsage(sessionId), attempts: await tx.sessionAttempts(sessionId), revision: session.snapshot_revision };
      // S8-D1 (DX-248): the facts and attempt starts in the same read transaction; null while usage v2 is off.
      return { ...read, v2: this.usageV2?.enabled() ? { session, facts: await this.usageV2.readSession(tx, sessionId) } : null };
    });
    const taskOrder: string[] = [];
    const byTask = new Map<string, { attempt_id: string; turn_id: string }[]>();
    for (const attempt of attempts) {
      if (!byTask.has(attempt.task_id)) {
        byTask.set(attempt.task_id, []);
        taskOrder.push(attempt.task_id);
      }
      byTask.get(attempt.task_id)!.push(attempt);
    }
    const total = aggregateUsage(rows);
    const body: AiNativeUsageSummary = {
      schema_version: "ai_native.usage_summary.v1",
      session_id: sessionId,
      availability: coveredAvailability(total.availability, attempts.map((attempt) => attempt.attempt_id), rows), // S12-P16 (DX-369 b)
      counters: total.counters,
      tasks: taskOrder.slice(0, 200).map((taskId) => {
        const taskRows = rows.filter((row) => row.task_id === taskId);
        const taskTotal = aggregateUsage(taskRows);
        return {
          task_id: taskId,
          availability: coveredAvailability(taskTotal.availability, byTask.get(taskId)!.map((attempt) => attempt.attempt_id), taskRows), // S12-P16 (DX-369 b)
          counters: taskTotal.counters,
          attempts: byTask.get(taskId)!.slice(0, 200).map((attempt) => {
            const attemptTotal = aggregateUsage(taskRows.filter((row) => row.attempt_id === attempt.attempt_id));
            return {
              attempt_id: attempt.attempt_id,
              turn_id: attempt.turn_id,
              availability: attemptTotal.availability,
              final: attemptTotal.final,
              receipts: attemptTotal.receipts,
              counters: attemptTotal.counters,
            };
          }),
        };
      }),
      as_of_utc_ms: this.clock.now(),
    };
    const result = { body, etag: etagOf("usage", [sessionId, revision, rows.length, actor.actorUserId]) };
    // S8-D1 (DX-248): attempt provider / facts / cost, task and session cost / metrics; the S7 counters stay as computed above.
    return v2 && this.usageV2 ? this.usageV2.widen(actor, v2.session, rows, result.body, result.etag, v2.facts) : result;
  }

  async activity(actor: AiNativeActor, sessionId: string, query: AiNativeActivityListQuery): Promise<{ body: AiNativeActivityPage; etag: string }> {
    const { events, cursor } = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (tx) => {
      await ownedSession(tx, actor.actorUserId, sessionId);
      return {
        events: await tx.listEvents(sessionId, query.after_seq, query.limit + 1),
        cursor: (await tx.sessionTallies(sessionId)).event_cursor,
      };
    });
    const items = events.slice(0, query.limit).map(toPublicEvent);
    const body: AiNativeActivityPage = {
      schema_version: "ai_native.activity_page.v1",
      session_id: sessionId,
      items,
      next_after_seq: items.length > 0 ? items[items.length - 1].sequence : null,
      has_more: events.length > query.limit,
      event_cursor: cursor,
      as_of_utc_ms: this.clock.now(),
    };
    return { body, etag: etagOf("activity", [sessionId, query.after_seq, query.limit, cursor, actor.actorUserId]) };
  }

  /** SSE: authorize the viewer once, then page persisted events after a cursor. */
  async eventsAfter(actor: AiNativeActor, sessionId: string, afterSequence: number, limit: number): Promise<AiNativeEvent[]> {
    return this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (tx) => {
      await ownedSession(tx, actor.actorUserId, sessionId);
      return (await tx.listEvents(sessionId, afterSequence, limit)).map(toPublicEvent);
    });
  }

  async canRead(actor: AiNativeActor, sessionId: string): Promise<boolean> {
    try {
      await this.store.withActor({ actorUserId: actor.actorUserId }, "read", (tx) => ownedSession(tx, actor.actorUserId, sessionId));
      return true;
    } catch (error) {
      if (error instanceof AiNativeError && error.status === 404) return false;
      throw error;
    }
  }
}
