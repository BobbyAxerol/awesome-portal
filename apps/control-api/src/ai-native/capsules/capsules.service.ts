/**
 * S7-B2 capsule export (DX-220, Q-13): routes S7-7 `POST capsules/exports`
 * and S7-8 `GET capsules/exports/{capsuleId}`.
 *
 * An export resolves each selected ref under workspace membership, session
 * ownership and `AI_NATIVE_REF_ACCESS`; an unreadable, retracted or foreign
 * ref is left out and counted by reason. The stored manifest
 * (`ai_native.capsule_manifest.v1`) carries refs with kind / id / state / body
 * digest, source refs with digests, protocol kinds, the evidence scope (run,
 * lane, revision), plan revision ids with requested-spec digests, limit codes
 * and exposure policy counts — never a text body, a metric value, source
 * bytes or bars. `manifest_digest` is the canonical-JSON sha256 of the content
 * (without its id and clock), so the same scope in the same state has the
 * same digest. The target is WORKSPACE_DOWNLOAD only (409
 * `CAPSULE_TARGET_NOT_ENABLED` otherwise, nothing written, BR-83); egress is
 * NONE; the audit row names `EXPORT_NEW_PROVIDER`; only the creator reads it
 * back.
 *
 * What this service never does: call a provider or the bridge, write an
 * exposure row (nothing reaches a model), offer itself as a tool (HF-V1-09),
 * read an upstream service, or keep a Portal user past the response.
 *
 * S11-B4 (BR-116, BR-83): the scope-only capsule list of a session (creator
 * only, keyset pages, retention state against `AI_NATIVE_CAPSULE_RETENTION_MS`,
 * never deleted), the server-chosen selection a capsule of the scope may name
 * (bounded by the export request's own limits), and the import of a manifest
 * behind `FEATURE_AI_NATIVE_CAPSULE_IMPORT`: strict schema, recomputed digest,
 * every ref re-resolved for the importer (unreadable, retracted, foreign or
 * malformed refs redacted and counted), stored as UNTRUSTED_REFERENCE_DATA —
 * never pinned, never an instruction, never an exposure. A provider or
 * external target is refused typed with the gate it stopped at while
 * FEATURE_AI_NATIVE_PROVIDER is on (connection, egress rule, consent, then the
 * provider export transport, which no bridge operation offers); off, the S7
 * refusal byte for byte.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { audit, ownedSession, priorReceipt, requestDigest, storeReceipt } from "../commands";
import { jsonbTextBytes, sha256Digest } from "../context/canonical";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access";
import { refKey } from "../context/manifest";
import type { ExperimentRow } from "../experiments/experiments.store";
import { newAiNativeId } from "../ids";
import { etagOf } from "../session.service";
import { type AiNativeContextRef, AiNativeQuantbtRunIdSchema } from "../session.contract";
import type { ProfileRecordRow } from "../profile/profile.repository";
import {
  type AiNativeCapsuleExportReceipt,
  AiNativeCapsuleExportReceiptSchema,
  type AiNativeCapsuleExportRequest,
  type AiNativeCapsuleManifest,
  AiNativeCapsuleManifestSchema,
  type AiNativeCapsuleRedactionReason,
} from "./capsules.contract";
import { AI_NATIVE_CAPSULES_STORE, type AiNativeCapsulesStore, type AiNativeCapsulesUnit } from "./capsules.repository";
// S11-B4 (BR-116, BR-83)
import { z } from "zod";
import type { AiNativeMemoryErrorBody } from "../memory/memory.contract";
import { AiNativeMemoryError } from "../memory/memory.http";
import { AiNativeCapabilityService } from "../provider/capability.service";
import { validConsentsOf } from "../provider/gateway-hooks";
import type { AiNativeProviderStore } from "../provider/provider.store";
import { AI_NATIVE_PROVIDER_STORE } from "../provider/provider.tokens";
import { AiNativeExperimentIdSchema } from "../session.contract";
import {
  AI_NATIVE_CAPSULE_LIST_PAGE,
  AI_NATIVE_CAPSULE_SELECTION_LIMITS,
  type AiNativeCapsuleImport,
  type AiNativeCapsuleImportReceipt,
  AiNativeCapsuleImportReceiptSchema,
  type AiNativeCapsuleImportRedactionReason,
  type AiNativeCapsuleImportRequest,
  AiNativeCapsuleImportSchema,
  type AiNativeCapsuleList,
  AiNativeCapsuleListSchema,
  type AiNativeCapsuleSelection,
  AiNativeCapsuleSelectionSchema,
  type AiNativeCapsuleSummary,
} from "./capsules.contract";
import type { CapsuleImportRow, CapsuleListBoundary } from "./capsules.repository";

const OPERATION_ID = "aiNativeCapsuleExportCreateV1" as const;
/** Migration 154: `manifest` ≤ 256 KiB (measured as `jsonb::text`). */
export const CAPSULE_MANIFEST_MAX_BYTES = 262_144;
/** Decisions an `include_decisions` export adds (newest first). */
const INCLUDED_DECISIONS_MAX = 16;
const PLAN_REVISIONS_PER_EXPERIMENT = 8;
const HUB_REVISION = /^.{1,200}$/;

type RefKind = AiNativeCapsuleManifest["refs"][number]["kind"];
type ManifestRef = AiNativeCapsuleManifest["refs"][number];
const KIND_ORDER: readonly RefKind[] = ["ALPHA_VERSION", "WORKSPACE_DRAFT", "EXPERIMENT", "PLAN_REVISION", "RUN", "OBSERVATION", "ASSESSMENT", "DECISION"];

export type CapsulesConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CAPSULES" | "FEATURE_AI_NATIVE_READOUT" | "AI_NATIVE_CAPSULE_MAX_REFS">
  /* S11-B4 (BR-83, BR-116): the import flag and the retention window (absent = off / no policy). */
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CAPSULE_IMPORT" | "AI_NATIVE_CAPSULE_RETENTION_MS">>;

const isRunId = (value: string): boolean => AiNativeQuantbtRunIdSchema.safeParse(value).success;
/** S11-K3 (C-L2): a record's run that was not judged before the unit (it appeared in between) is treated as unreadable. Absent set → S11 behaviour. */
const runUnjudged = (runId: string | null, checked: ReadonlySet<string> | undefined): boolean => runId !== null && checked !== undefined && !checked.has(runId);

function stateCode(value: unknown): string | null {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : null;
}

class Redactions {
  readonly by_reason: Record<AiNativeCapsuleRedactionReason, number> = { NOT_READABLE: 0, RETRACTED: 0, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0 };
  add(reason: AiNativeCapsuleRedactionReason): void {
    this.by_reason[reason] += 1;
  }
  get count(): number {
    return Object.values(this.by_reason).reduce((sum, value) => sum + value, 0);
  }
}

// S11-B4 (BR-83, BR-116) · import redactions, ref grammar, list cursor and the import projection.

const IMPORT_OPERATION_ID = "aiNativeCapsuleImportCreateV1" as const;
type EgressGate = NonNullable<NonNullable<AiNativeMemoryErrorBody["details"]>["egress_gate"]>;

class ImportRedactions {
  readonly by_reason: Record<AiNativeCapsuleImportRedactionReason, number> = { NOT_READABLE: 0, RETRACTED: 0, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0, INVALID_REF: 0 };
  add(reason: AiNativeCapsuleImportRedactionReason): void {
    this.by_reason[reason] += 1;
  }
  get count(): number {
    return Object.values(this.by_reason).reduce((sum, value) => sum + value, 0);
  }
}

/** S11-B4 (BR-116): records of one kind a selection scans (4 × the limit); a fuller kind marks the selection truncated. */
const SELECTION_RECORD_SCAN = AI_NATIVE_CAPSULE_SELECTION_LIMITS.records * 4;

/** The id grammar of each manifest ref kind: an imported id outside it is redacted INVALID_REF (no free text is ever stored). */
const REF_GRAMMAR: Readonly<Record<RefKind, RegExp>> = {
  OBSERVATION: /^obs_[a-z2-7]{20}$/,
  ASSESSMENT: /^asm_[a-z2-7]{20}$/,
  DECISION: /^dcn_[a-z2-7]{20}$/,
  EXPERIMENT: /^xpt_[a-z2-7]{20}$/,
  PLAN_REVISION: /^pl_[a-z2-7]{20}$/,
  RUN: /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/,
  ALPHA_VERSION: /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/,
  WORKSPACE_DRAFT: /^dft_[a-z2-7]{20}$/,
};

const ListCursorSchema = z.object({
  v: z.literal(1),
  s: z.string().regex(/^ses_[a-z2-7]{20}$/),
  t: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  id: z.string().regex(/^cap_[a-z2-7]{20}$/),
}).strict();

function encodeListCursor(sessionId: string, boundary: CapsuleListBoundary): string {
  return Buffer.from(JSON.stringify({ v: 1, s: sessionId, t: boundary.createdAtUtcMs, id: boundary.capsuleId }), "utf8").toString("base64url");
}

/** A cursor of another session, or one that does not decode, is a typed 400. */
function decodeListCursor(sessionId: string, cursor: string | undefined): CapsuleListBoundary | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = ListCursorSchema.safeParse(raw);
  if (!parsed.success || parsed.data.s !== sessionId) throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "The capsule list cursor is not valid.", 400);
  return { createdAtUtcMs: parsed.data.t, capsuleId: parsed.data.id };
}

function importOf(row: CapsuleImportRow): AiNativeCapsuleImport {
  return {
    schema_version: "ai_native.capsule_import.v1",
    import_id: row.import_id,
    session_id: row.session_id,
    source_capsule_id: row.source_capsule_id,
    source_manifest_digest: row.source_manifest_digest,
    digest_verified: true,
    alpha_id: row.alpha_id,
    trust: "UNTRUSTED_REFERENCE_DATA",
    instructions: "NONE",
    refs: row.refs,
    ref_count: row.ref_count,
    redactions: { count: row.redacted_count, by_reason: { ...row.redactions } },
    actor_user_id: row.actor_user_id,
    created_at_utc_ms: row.created_at_utc_ms,
  };
}

@Injectable()
export class AiNativeCapsulesService {
  private readonly access: AiNativeRefAccess;

  constructor(
    @Inject(AI_NATIVE_CAPSULES_STORE) private readonly store: AiNativeCapsulesStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: CapsulesConfig,
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) access: AiNativeRefAccess | null = null,
    /* S11-B4 (BR-83): the provider capability memo and the provider store (preferences, consents); absent → the S7 target refusal. */
    @Optional() @Inject(AiNativeCapabilityService) private readonly capabilities: AiNativeCapabilityService | null = null,
    @Optional() @Inject(AI_NATIVE_PROVIDER_STORE) private readonly providers: AiNativeProviderStore | null = null,
  ) {
    this.access = access ?? new AdmitAllRefAccess();
  }

  /** DX-199: capsules need the readout flag too. */
  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE_CAPSULES === "true" && this.config.FEATURE_AI_NATIVE_READOUT === "true";
  }

  async create(actor: { actorUserId: string }, workspaceId: string, request: AiNativeCapsuleExportRequest): Promise<AiNativeCapsuleExportReceipt> {
    // Q-13: only the workspace download is enabled; nothing is resolved or written for another target.
    if (request.target !== "WORKSPACE_DOWNLOAD") {
      // S11-B4 (BR-83, BR-97): with the provider flag on, the typed gate the target stopped at; off, the S7 refusal byte for byte.
      if (this.capabilities?.enabled()) {
        // S11-K3 (C-L3): ownership first — a session the actor does not own answers the neutral 404, never its egress gate.
        await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
          const owned = await ownedSession(unit.session, actor.actorUserId, request.session_id);
          if (owned.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
        });
        await this.refuseEgress(actor, workspaceId, request);
      }
      throw new AiNativeError("CAPSULE_TARGET_NOT_ENABLED", "Only a workspace download capsule can be prepared; nothing was exported.", 409);
    }
    const selection = request.selection;
    const lists = [selection.experiment_ids, selection.run_ids, selection.record_ids];
    if (lists.some((list) => new Set(list).size !== list.length)
      || (selection.experiment_ids.length + selection.run_ids.length + selection.record_ids.length === 0 && !selection.include_decisions)) {
      throw new AiNativeError("CAPSULE_SELECTION_INVALID", "The capsule selection is empty or names an id twice; nothing was exported.", 422);
    }
    const digest = requestDigest(OPERATION_ID, request.session_id, { ...request, idempotency_key: undefined });
    // The ref access port answers from in-process facts (no network call inside the transaction).
    // S11-K3 (C-L2): the runs the selected records (and the included decisions) are linked to are judged too, by readability.
    const recordRuns = await this.recordRunsOf(actor.actorUserId, workspaceId, request.session_id, selection.record_ids,
      selection.include_decisions ? selection.alpha_id : null);
    const denied = await this.access.deniedRefs({
      actorUserId: actor.actorUserId,
      workspaceId,
      refs: [
        { ref_kind: "ALPHA", ref: selection.alpha_id },
        ...selection.experiment_ids.map((ref): AiNativeContextRef => ({ ref_kind: "EXPERIMENT", ref })),
        ...selection.run_ids.map((ref): AiNativeContextRef => ({ ref_kind: "RUN", ref })),
        ...recordRuns.map((ref): AiNativeContextRef => ({ ref_kind: "RUN", ref })), // S11-K3 (C-L2)
      ],
    });
    const checkedRuns = new Set([...selection.run_ids, ...recordRuns]); // S11-K3 (C-L2)
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, request.session_id, true);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const prior = await priorReceipt(unit.session, workspaceId, request.idempotency_key, OPERATION_ID, digest);
      if (prior) {
        await audit(unit.session, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION_ID,
          effect_class: "EXPORT_NEW_PROVIDER", target_ref: String(prior.capsule_id ?? request.session_id), outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return AiNativeCapsuleExportReceiptSchema.parse({ ...prior, replayed: true });
      }
      const now = this.clock.now();
      const capsuleId = newAiNativeId("cap");
      const manifest = await this.resolve(unit, { actorUserId: actor.actorUserId, workspaceId, sessionId: session.session_id, capsuleId, now, request, denied,
        checkedRuns /* S11-K3 (C-L2) */ });
      if (jsonbTextBytes(manifest) > CAPSULE_MANIFEST_MAX_BYTES) {
        throw new AiNativeError("CAPSULE_TOO_LARGE", "The capsule manifest is larger than 256 KiB; select fewer refs.", 422);
      }
      await unit.capsules.insertCapsule({
        capsule_id: capsuleId,
        workspace_id: workspaceId,
        session_id: session.session_id,
        actor_user_id: actor.actorUserId,
        target: "WORKSPACE_DOWNLOAD",
        selection,
        manifest,
        manifest_digest: manifest.manifest_digest,
        ref_count: manifest.refs.length,
        redacted_count: manifest.redactions.count,
        created_at_utc_ms: now,
      });
      const receipt = AiNativeCapsuleExportReceiptSchema.parse({
        schema_version: "ai_native.capsule_export.v1",
        capsule_id: capsuleId,
        manifest_digest: manifest.manifest_digest,
        ref_count: manifest.refs.length,
        redacted_count: manifest.redactions.count,
        target: "WORKSPACE_DOWNLOAD",
        egress: { provider_egress: "NONE" },
        actor_user_id: actor.actorUserId,
        created_at_utc_ms: now,
        replayed: false,
      });
      await storeReceipt(unit.session, { workspaceId, idempotencyKey: request.idempotency_key, operationId: OPERATION_ID, actorUserId: actor.actorUserId,
        digest, response: receipt, at: now });
      await audit(unit.session, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION_ID,
        effect_class: "EXPORT_NEW_PROVIDER", target_ref: capsuleId, outcome: "APPLIED", reason_code: null, at: now });
      return receipt;
    });
  }

  /** S7-8: the creator's manifest; anyone else (or a non-member) gets the one neutral 404. */
  async read(actor: { actorUserId: string }, workspaceId: string, capsuleId: string): Promise<{ body: AiNativeCapsuleManifest; etag: string }> {
    const row = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", (unit) => unit.capsules.getCapsule(capsuleId));
    if (!row || row.actor_user_id !== actor.actorUserId || row.workspace_id !== workspaceId) {
      throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
    }
    const body = AiNativeCapsuleManifestSchema.parse(row.manifest);
    return { body, etag: etagOf("capsule", [capsuleId, row.manifest_digest, actor.actorUserId]) };
  }

  // ---------------------------------------------------------------- S11-B4 · list, selection, import, egress (BR-116, BR-83)

  importsEnabled(): boolean {
    return this.enabled() && this.config.FEATURE_AI_NATIVE_CAPSULE_IMPORT === "true";
  }

  /** BR-116: the actor's capsules of one session they own, newest first; `retention` against the configured window (never deleted). */
  async list(actor: { actorUserId: string }, workspaceId: string, sessionId: string, cursor: string | undefined): Promise<{ body: AiNativeCapsuleList; etag: string }> {
    const before = decodeListCursor(sessionId, cursor);
    const rows = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, sessionId);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      return unit.capsules.listCapsules(sessionId, actor.actorUserId, before, AI_NATIVE_CAPSULE_LIST_PAGE + 1);
    });
    const now = this.clock.now();
    const window = this.config.AI_NATIVE_CAPSULE_RETENTION_MS ?? 0;
    const page = rows.slice(0, AI_NATIVE_CAPSULE_LIST_PAGE);
    const last = page[page.length - 1];
    const next = rows.length > AI_NATIVE_CAPSULE_LIST_PAGE && last ? encodeListCursor(sessionId, { createdAtUtcMs: last.created_at_utc_ms, capsuleId: last.capsule_id }) : null;
    const items: AiNativeCapsuleSummary[] = page.map((row) => ({
      capsule_id: row.capsule_id,
      session_id: row.session_id,
      alpha_id: row.selection.alpha_id,
      manifest_digest: row.manifest_digest,
      ref_count: row.ref_count,
      redacted_count: row.redacted_count,
      target: "WORKSPACE_DOWNLOAD",
      egress: { provider_egress: "NONE" },
      created_at_utc_ms: row.created_at_utc_ms,
      retention: window > 0
        ? { state: row.created_at_utc_ms + window < now ? "PAST_RETENTION" : "RETAINED", retained_until_utc_ms: row.created_at_utc_ms + window }
        : { state: "NO_POLICY", retained_until_utc_ms: null },
    }));
    const importOn = this.importsEnabled();
    const etag = etagOf("capsules", [sessionId, actor.actorUserId, cursor ?? null, items.map((item) => [item.capsule_id, item.retention.state]), importOn]);
    const body = AiNativeCapsuleListSchema.parse({
      schema_version: "ai_native.capsule_list.v1",
      session_id: sessionId,
      items,
      next_cursor: next,
      complete: cursor === undefined && next === null,
      imports_enabled: importOn,
      available_actions: [{
        action_id: "capsules.import",
        target_ref: sessionId,
        context_revision: 0,
        enabled: importOn,
        reason_code: importOn ? "AI_NATIVE_REASON_NONE" : "AI_NATIVE_REASON_FLAG_OFF",
        ...(importOn ? {} : { reason_detail: "capsule import is not enabled here" }),
        required_inputs: ["session_id", "manifest", "idempotency_key"],
        approval_requirement: "CONFIRMATION",
        effect_class: "APPLY_WORKSPACE",
        cost_summary: "refs only · re-resolved for you · untrusted data, never instructions",
        navigation_target: null,
      }],
      etag,
      as_of_utc_ms: now,
    });
    return { body, etag };
  }

  /** BR-116: the refs a capsule of this scope may name, chosen and bounded here (the export re-checks each ref anyway). */
  async selection(actor: { actorUserId: string }, workspaceId: string, sessionId: string, alphaId: string): Promise<{ body: AiNativeCapsuleSelection; etag: string }> {
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, sessionId);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const records: ProfileRecordRow[] = [];
      let scanFull = false;
      for (const kind of ["OBSERVATION", "ASSESSMENT", "DECISION"] as const) {
        // A bounded window per kind, wider than the limit, so retracted or unreadable rows do not starve the page.
        const page = await unit.profile.listRecords(workspaceId, alphaId, kind, null, SELECTION_RECORD_SCAN + 1);
        scanFull ||= page.length > SELECTION_RECORD_SCAN;
        records.push(...page.slice(0, SELECTION_RECORD_SCAN));
      }
      const retracted = new Set(records.length > 0 ? (await unit.profile.retractionsOf(records.map((row) => row.record_id))).map((row) => row.record_id) : []);
      const context = await unit.session.getContext(sessionId, session.context_revision);
      const exposures = await unit.session.listExposures(sessionId, null, 1_000);
      const experiments = await unit.experiments.listExperiments(workspaceId, { sessionId }, null, AI_NATIVE_CAPSULE_SELECTION_LIMITS.experiments + 1);
      return { records, scanFull, retracted, pins: context?.pinned_refs ?? [], exposures, experiments };
    });
    const live = read.records.filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId && !read.retracted.has(row.record_id));
    const linked = new Map<string, "PIN" | "LEDGER" | "RECORD">();
    for (const ref of read.pins) if (ref.ref_kind === "RUN" && isRunId(ref.ref) && !linked.has(ref.ref)) linked.set(ref.ref, "PIN");
    for (const row of read.exposures) if (typeof row.ref.run_id === "string" && isRunId(row.ref.run_id) && !linked.has(row.ref.run_id)) linked.set(row.ref.run_id, "LEDGER");
    for (const row of live) if (row.run_id !== null && isRunId(row.run_id) && !linked.has(row.run_id)) linked.set(row.run_id, "RECORD");
    // The access port answers from in-process facts, outside the unit.
    const denied = await this.access.deniedRefs({ actorUserId: actor.actorUserId, workspaceId, refs: [
      { ref_kind: "ALPHA", ref: alphaId },
      ...[...linked.keys()].map((ref): AiNativeContextRef => ({ ref_kind: "RUN", ref })),
      ...read.experiments.map((row): AiNativeContextRef => ({ ref_kind: "EXPERIMENT", ref: row.experiment_id })),
    ] });
    const alphaDenied = denied.has(refKey({ ref_kind: "ALPHA", ref: alphaId }));
    const runDenied = (runId: string) => denied.has(refKey({ ref_kind: "RUN", ref: runId }));
    const readable = alphaDenied ? [] : live.filter((row) => row.run_id === null || !runDenied(row.run_id))
      .sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (right.record_id > left.record_id ? 1 : -1));
    const runs = [...linked.entries()].filter(([runId]) => !runDenied(runId));
    const experiments = read.experiments.filter((row) => row.workspace_id === workspaceId && (row.owner_user_id === actor.actorUserId || row.session_id === sessionId)
      && !denied.has(refKey({ ref_kind: "EXPERIMENT", ref: row.experiment_id })));
    const notReadable = (alphaDenied ? live.length : live.length - readable.length) + (linked.size - runs.length) + (read.experiments.length - experiments.length);
    const records = readable.slice(0, AI_NATIVE_CAPSULE_SELECTION_LIMITS.records).map((row) => ({ record_id: row.record_id, kind: row.kind, run_id: row.run_id }));
    const body: Omit<AiNativeCapsuleSelection, "etag" | "as_of_utc_ms"> = {
      schema_version: "ai_native.capsule_selection.v1",
      session_id: sessionId,
      alpha_id: alphaId,
      records,
      runs: runs.slice(0, AI_NATIVE_CAPSULE_SELECTION_LIMITS.runs).map(([run_id, linked_by]) => ({ run_id, linked_by })),
      experiments: experiments.slice(0, AI_NATIVE_CAPSULE_SELECTION_LIMITS.experiments).map((row) => ({ experiment_id: row.experiment_id })),
      limits: { records: 32, runs: 9, experiments: 4 },
      truncated: {
        records: readable.length > AI_NATIVE_CAPSULE_SELECTION_LIMITS.records || read.scanFull,
        runs: runs.length > AI_NATIVE_CAPSULE_SELECTION_LIMITS.runs,
        experiments: experiments.length > AI_NATIVE_CAPSULE_SELECTION_LIMITS.experiments,
      },
      excluded: { retracted: read.records.filter((row) => read.retracted.has(row.record_id)).length, not_readable: notReadable },
    };
    const etag = etagOf("capsule-selection", [sessionId, actor.actorUserId, alphaId, body]);
    return { body: AiNativeCapsuleSelectionSchema.parse({ ...body, etag, as_of_utc_ms: this.clock.now() }), etag };
  }

  /** BR-83: import a manifest (strict schema, recomputed digest, refs re-resolved for the importer); untrusted reference data only. */
  async importCapsule(actor: { actorUserId: string }, workspaceId: string, request: AiNativeCapsuleImportRequest): Promise<AiNativeCapsuleImportReceipt> {
    if (!this.importsEnabled()) throw new AiNativeError("AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED", "AI Native resource was not found.", 404);
    const parsed = AiNativeCapsuleManifestSchema.safeParse(request.manifest);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new AiNativeMemoryError("AI_NATIVE_CAPSULE_IMPORT_INVALID", "The capsule manifest does not match ai_native.capsule_manifest.v1; nothing was imported.", 422,
        { field_path: ["manifest", ...(issue?.path ?? [])].join(".").slice(0, 160) });
    }
    const manifest = parsed.data;
    const { capsule_id: _id, created_at_utc_ms: _at, manifest_digest: claimed, ...content } = manifest;
    if (sha256Digest(content) !== claimed) {
      throw new AiNativeError("AI_NATIVE_CAPSULE_IMPORT_DIGEST_MISMATCH", "The manifest digest does not match its content; nothing was imported.", 422);
    }
    const digest = requestDigest(IMPORT_OPERATION_ID, request.session_id, { ...request, idempotency_key: undefined });
    const runs = manifest.refs.filter((ref) => ref.kind === "RUN" && isRunId(ref.id)).map((ref): AiNativeContextRef => ({ ref_kind: "RUN", ref: ref.id }));
    const experiments = manifest.refs.filter((ref) => ref.kind === "EXPERIMENT" && AiNativeExperimentIdSchema.safeParse(ref.id).success)
      .map((ref): AiNativeContextRef => ({ ref_kind: "EXPERIMENT", ref: ref.id }));
    // S11-K3 (C-L2): the runs of the manifest's records are judged by readability, listed in the manifest or not.
    const recordIds = manifest.refs.filter((ref) => (ref.kind === "OBSERVATION" || ref.kind === "ASSESSMENT" || ref.kind === "DECISION") && REF_GRAMMAR[ref.kind].test(ref.id))
      .map((ref) => ref.id);
    const recordRuns = await this.recordRunsOf(actor.actorUserId, workspaceId, request.session_id, recordIds, null);
    const denied = await this.access.deniedRefs({ actorUserId: actor.actorUserId, workspaceId, refs: [{ ref_kind: "ALPHA", ref: manifest.alpha_id }, ...runs, ...experiments,
      ...recordRuns.map((ref): AiNativeContextRef => ({ ref_kind: "RUN", ref }))] });
    const checkedRuns = new Set([...runs.map((ref) => ref.ref), ...recordRuns]); // S11-K3 (C-L2)
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, request.session_id, true);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const prior = await priorReceipt(unit.session, workspaceId, request.idempotency_key, IMPORT_OPERATION_ID, digest);
      if (prior) {
        await audit(unit.session, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: IMPORT_OPERATION_ID, effect_class: "APPLY_WORKSPACE",
          target_ref: String(prior.import_id ?? request.session_id), outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return AiNativeCapsuleImportReceiptSchema.parse({ ...prior, replayed: true });
      }
      const now = this.clock.now();
      const resolved = await this.resolveImport(unit, { workspaceId, actorUserId: actor.actorUserId, sessionId: session.session_id, manifest, denied,
        checkedRuns /* S11-K3 (C-L2) */ });
      const row: CapsuleImportRow = {
        import_id: newAiNativeId("cim"),
        workspace_id: workspaceId,
        session_id: session.session_id,
        actor_user_id: actor.actorUserId,
        source_capsule_id: manifest.capsule_id,
        source_manifest_digest: claimed,
        alpha_id: manifest.alpha_id,
        trust: "UNTRUSTED_REFERENCE_DATA",
        refs: resolved.refs,
        ref_count: resolved.refs.length,
        redacted_count: resolved.redactions.count,
        redactions: { ...resolved.redactions.by_reason },
        created_at_utc_ms: now,
      };
      await unit.capsules.insertImport(row);
      const receipt = AiNativeCapsuleImportReceiptSchema.parse({ ...importOf(row), replayed: false });
      await storeReceipt(unit.session, { workspaceId, idempotencyKey: request.idempotency_key, operationId: IMPORT_OPERATION_ID, actorUserId: actor.actorUserId,
        digest, response: receipt, at: now });
      await audit(unit.session, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: IMPORT_OPERATION_ID, effect_class: "APPLY_WORKSPACE",
        target_ref: row.import_id, outcome: "APPLIED", reason_code: null, at: now });
      return receipt;
    });
  }

  /** BR-83: the importer's stored import; anyone else (or a non-member) gets the one neutral 404. */
  async readImport(actor: { actorUserId: string }, workspaceId: string, importId: string): Promise<{ body: AiNativeCapsuleImport; etag: string }> {
    if (!this.importsEnabled()) throw new AiNativeError("AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED", "AI Native resource was not found.", 404);
    const row = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", (unit) => unit.capsules.getImport(importId));
    if (!row || row.actor_user_id !== actor.actorUserId || row.workspace_id !== workspaceId) {
      throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
    }
    return { body: AiNativeCapsuleImportSchema.parse(importOf(row)), etag: etagOf("capsule-import", [importId, actor.actorUserId, row.ref_count]) };
  }

  /** Each imported ref re-resolved now in this workspace for this actor; the stored state and digest are the server's, never the manifest's. */
  private async resolveImport(unit: AiNativeCapsulesUnit, input: {
    workspaceId: string; actorUserId: string; sessionId: string; manifest: AiNativeCapsuleManifest; denied: ReadonlySet<string>;
    /* S11-K3 (C-L2) */ checkedRuns?: ReadonlySet<string>;
  }): Promise<{ refs: CapsuleImportRow["refs"]; redactions: ImportRedactions }> {
    const redactions = new ImportRedactions();
    const refs: CapsuleImportRow["refs"] = [];
    const alphaDenied = input.denied.has(refKey({ ref_kind: "ALPHA", ref: input.manifest.alpha_id }));
    const limit = Math.min(this.config.AI_NATIVE_CAPSULE_MAX_REFS, 256);
    for (const ref of input.manifest.refs) {
      if (!REF_GRAMMAR[ref.kind].test(ref.id)) { redactions.add("INVALID_REF"); continue; }
      if (refs.length >= limit) { redactions.add("LIMIT_EXCEEDED"); continue; }
      if (ref.kind === "OBSERVATION" || ref.kind === "ASSESSMENT" || ref.kind === "DECISION") {
        const record = await unit.profile.getRecord(ref.id);
        if (record && record.workspace_id !== input.workspaceId) { redactions.add("OTHER_WORKSPACE"); continue; }
        if (!record || record.kind !== ref.kind || record.alpha_id !== input.manifest.alpha_id || alphaDenied
          || (record.run_id !== null && input.denied.has(refKey({ ref_kind: "RUN", ref: record.run_id })))
          || runUnjudged(record.run_id, input.checkedRuns) /* S11-K3 (C-L2) */) { redactions.add("NOT_READABLE"); continue; }
        if ((await unit.profile.retractionsOf([record.record_id])).length > 0) { redactions.add("RETRACTED"); continue; }
        const state = record.kind === "DECISION"
          ? (await unit.profile.decisionStates([record.record_id])).sort((left, right) => left.at_utc_ms - right.at_utc_ms).at(-1)?.state ?? "PROPOSED"
          : stateCode(record.body.review_status);
        refs.push({ kind: record.kind, id: record.record_id, state, body_digest: sha256Digest(record.body) });
      } else if (ref.kind === "EXPERIMENT") {
        const experiment = await unit.experiments.getExperiment(ref.id);
        if (experiment && experiment.workspace_id !== input.workspaceId) { redactions.add("OTHER_WORKSPACE"); continue; }
        if (!experiment || input.denied.has(refKey({ ref_kind: "EXPERIMENT", ref: ref.id }))
          || (experiment.owner_user_id !== input.actorUserId && experiment.session_id !== input.sessionId)) { redactions.add("NOT_READABLE"); continue; }
        refs.push({ kind: "EXPERIMENT", id: experiment.experiment_id, state: stateCode(experiment.origin),
          body_digest: sha256Digest({ question: experiment.question, hypothesis: experiment.hypothesis }) });
      } else if (ref.kind === "PLAN_REVISION") {
        const plan = await unit.experiments.getPlanRevision(ref.id);
        const experiment = plan ? await unit.experiments.getExperiment(plan.experiment_id) : null;
        if (plan && plan.workspace_id !== input.workspaceId) { redactions.add("OTHER_WORKSPACE"); continue; }
        if (!plan || !experiment || (experiment.owner_user_id !== input.actorUserId && experiment.session_id !== input.sessionId)) { redactions.add("NOT_READABLE"); continue; }
        refs.push({ kind: "PLAN_REVISION", id: plan.plan_revision_id, state: stateCode(plan.compilation_status), body_digest: plan.execution_manifest_digest ?? sha256Digest(plan.spec) });
      } else if (ref.kind === "RUN") {
        if (input.denied.has(refKey({ ref_kind: "RUN", ref: ref.id }))) { redactions.add("NOT_READABLE"); continue; }
        refs.push({ kind: "RUN", id: ref.id, state: null, body_digest: null });
      } else if (ref.kind === "ALPHA_VERSION") {
        if (alphaDenied) { redactions.add("NOT_READABLE"); continue; }
        // A registered version is read through research, not this unit: the id is kept, its digest is not vouched for.
        refs.push({ kind: "ALPHA_VERSION", id: ref.id, state: null, body_digest: null });
      } else {
        // WORKSPACE_DRAFT: drafts are not readable from this unit; never imported on the manifest's word.
        redactions.add("NOT_READABLE");
      }
    }
    return { refs, redactions };
  }

  /**
   * S11-K3 (C-L2): the run ids the given records (and, with an alpha, that alpha's included decisions) are linked to, read in a read
   * unit under session ownership before the access port is asked (the port is not called inside a write unit). A non-owner gets the
   * neutral 404 here, as the write unit would answer.
   */
  private async recordRunsOf(actorUserId: string, workspaceId: string, sessionId: string, recordIds: readonly string[], decisionsOf: string | null): Promise<string[]> {
    if (recordIds.length === 0 && decisionsOf === null) return [];
    return this.store.withActor({ actorUserId, workspaceId }, "read", async (unit) => {
      const session = await ownedSession(unit.session, actorUserId, sessionId);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const runs = new Set<string>();
      for (const recordId of [...new Set(recordIds)]) {
        const record = await unit.profile.getRecord(recordId);
        if (record && record.workspace_id === workspaceId && record.run_id !== null) runs.add(record.run_id);
      }
      if (decisionsOf !== null) {
        for (const record of await unit.profile.listRecords(workspaceId, decisionsOf, "DECISION", null, INCLUDED_DECISIONS_MAX)) if (record.run_id !== null) runs.add(record.run_id);
      }
      return [...runs].sort();
    });
  }

  /** BR-83 / BR-97: the gate a provider or external target stops at (always a refusal: no bridge operation exports a capsule). */
  private async refuseEgress(actor: { actorUserId: string }, workspaceId: string, request: AiNativeCapsuleExportRequest): Promise<never> {
    const refuse = (gate: EgressGate): never => {
      throw new AiNativeMemoryError("AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED",
        `A capsule leaves the workspace only through an allowed provider connection; stopped at ${gate}. Nothing was exported.`, 409,
        { egress_gate: gate, egress_class: "WORKSPACE_REFERENCE" });
    };
    if (request.target === "EXTERNAL_RECIPIENT") refuse("EXTERNAL_RECIPIENT_NOT_SUPPORTED");
    const capabilities = this.capabilities as AiNativeCapabilityService;
    // The actor's last capability read (no bridge call in a write path).
    const read = capabilities.lastRead(workspaceId, actor.actorUserId);
    if (!read || read.absence !== null) refuse("PROVIDER_NOT_CONNECTED");
    const preference = this.providers
      ? await this.providers.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", (unit) => unit.provider.latestPreference(request.session_id))
      : null;
    const selection = capabilities.select(read as NonNullable<typeof read>, preference?.model_profile_ref ?? null);
    if (!selection.ok) refuse("PROVIDER_NOT_CONNECTED");
    const entry = (selection as Extract<typeof selection, { ok: true }>).entry;
    // S11-C2 (BR-97): an external profile without a configured egress rule receives nothing, whatever the class rule says.
    if (!capabilities.policy.configuredFor(entry.profile)) refuse("EGRESS_DENIED");
    const rule = entry.rules.WORKSPACE_REFERENCE;
    if (rule === "DENIED") refuse("EGRESS_DENIED");
    if (rule === "CONSENT_REQUIRED") {
      const consents = this.providers
        ? await this.providers.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read",
          (unit) => validConsentsOf(unit.provider, workspaceId, actor.actorUserId, entry.profile.model_profile_ref, capabilities.policy.digest))
        : [];
      if (!consents.some((row) => row.classes.includes("WORKSPACE_REFERENCE"))) refuse("EGRESS_CONSENT_REQUIRED");
    }
    return refuse("PROVIDER_EXPORT_TRANSPORT_ABSENT");
  }

  private async resolve(unit: AiNativeCapsulesUnit, input: {
    actorUserId: string; workspaceId: string; sessionId: string; capsuleId: string; now: number; request: AiNativeCapsuleExportRequest; denied: ReadonlySet<string>;
    /* S11-K3 (C-L2): the run ids judged before the unit; a record linked to any other run is NOT_READABLE (fail closed). */ checkedRuns?: ReadonlySet<string>;
  }): Promise<AiNativeCapsuleManifest> {
    const { selection } = input.request;
    const redactions = new Redactions();
    const refs: ManifestRef[] = [];
    const sourceRefs = new Map<string, string>();
    const protocolKinds = new Set<"FIXED_WINDOW_PROBE" | "FIXED_WINDOW_BATCH">();
    const planRevisions: AiNativeCapsuleManifest["plan_revisions"] = [];
    const linkedRuns = new Set<string>();
    const alphaDenied = input.denied.has(refKey({ ref_kind: "ALPHA", ref: selection.alpha_id }));

    // Experiments: same workspace, created by the actor or bound to this session; ref access per experiment.
    const experiments: ExperimentRow[] = [];
    for (const experimentId of selection.experiment_ids) {
      const experiment = await unit.experiments.getExperiment(experimentId);
      if (experiment && experiment.workspace_id !== input.workspaceId) { redactions.add("OTHER_WORKSPACE"); continue; }
      if (!experiment || input.denied.has(refKey({ ref_kind: "EXPERIMENT", ref: experimentId }))
        || (experiment.owner_user_id !== input.actorUserId && experiment.session_id !== input.sessionId)) { redactions.add("NOT_READABLE"); continue; }
      experiments.push(experiment);
    }
    for (const experiment of experiments) {
      refs.push({ kind: "EXPERIMENT", id: experiment.experiment_id, state: stateCode(experiment.origin), body_digest: sha256Digest({ question: experiment.question, hypothesis: experiment.hypothesis }) });
      const plans = await unit.experiments.listPlanRevisions(experiment.experiment_id, PLAN_REVISIONS_PER_EXPERIMENT);
      const nodes = plans.length > 0 ? await unit.experiments.planNodes(plans.map((plan) => plan.plan_revision_id)) : [];
      for (const plan of plans) {
        refs.push({ kind: "PLAN_REVISION", id: plan.plan_revision_id, state: stateCode(plan.compilation_status), body_digest: plan.execution_manifest_digest ?? sha256Digest(plan.spec) });
        if (planRevisions.length < 8) {
          planRevisions.push({ plan_revision_id: plan.plan_revision_id,
            requested_spec_digests: nodes.filter((node) => node.plan_revision_id === plan.plan_revision_id).map((node) => node.requested_spec_digest).slice(0, 9) });
        }
        const spec = plan.spec as { kind?: string; source?: unknown; configs?: Array<{ source?: unknown }> };
        protocolKinds.add(spec.kind === "FIXED_WINDOW_BATCH" ? "FIXED_WINDOW_BATCH" : "FIXED_WINDOW_PROBE");
        for (const source of [spec.source, ...(spec.configs ?? []).map((config) => config.source)]) this.addSource(source, selection.alpha_id, refs, sourceRefs);
      }
      const approvals = await unit.experiments.approvalsOfExperiment(experiment.experiment_id, 8);
      const commands = approvals.length > 0 ? await unit.experiments.commandsOfApprovals(approvals.map((row) => row.approval_id)) : [];
      const states = commands.length > 0 ? await unit.experiments.commandStates(commands.map((row) => row.command_id)) : [];
      for (const state of states) if (state.run_id !== null && isRunId(state.run_id)) linkedRuns.add(state.run_id);
    }

    // Records: same workspace and alpha, not retracted; decisions only with include_decisions.
    const records: ProfileRecordRow[] = [];
    const named = new Set<string>();
    for (const recordId of selection.record_ids) {
      const record = await unit.profile.getRecord(recordId);
      if (record && record.workspace_id !== input.workspaceId) { redactions.add("OTHER_WORKSPACE"); continue; }
      if (!record || record.alpha_id !== selection.alpha_id || alphaDenied
        || (record.run_id !== null && input.denied.has(refKey({ ref_kind: "RUN", ref: record.run_id })))
        || runUnjudged(record.run_id, input.checkedRuns) /* S11-K3 (C-L2) */) { redactions.add("NOT_READABLE"); continue; }
      if (record.kind === "DECISION" && !selection.include_decisions) continue;
      named.add(record.record_id);
      records.push(record);
    }
    if (selection.include_decisions && !alphaDenied) {
      for (const record of await unit.profile.listRecords(input.workspaceId, selection.alpha_id, "DECISION", null, INCLUDED_DECISIONS_MAX)) {
        if (named.has(record.record_id)) continue;
        // S11-K3 (C-L2): an included decision linked to a run the actor cannot read is left out like a named one.
        if (record.run_id !== null && (input.denied.has(refKey({ ref_kind: "RUN", ref: record.run_id })) || runUnjudged(record.run_id, input.checkedRuns))) {
          redactions.add("NOT_READABLE");
          continue;
        }
        records.push(record);
      }
    }
    const retracted = new Set(records.length > 0 ? (await unit.profile.retractionsOf(records.map((row) => row.record_id))).map((row) => row.record_id) : []);
    const decisionStates = await unit.profile.decisionStates(records.filter((row) => row.kind === "DECISION").map((row) => row.record_id));
    for (const record of records) {
      if (retracted.has(record.record_id)) { redactions.add("RETRACTED"); continue; }
      const state = record.kind === "DECISION"
        ? decisionStates.filter((row) => row.decision_id === record.record_id).sort((left, right) => left.at_utc_ms - right.at_utc_ms).at(-1)?.state ?? "PROPOSED"
        : stateCode(record.body.review_status);
      refs.push({ kind: record.kind, id: record.record_id, state, body_digest: sha256Digest(record.body) });
      if (record.run_id !== null && isRunId(record.run_id)) linkedRuns.add(record.run_id);
    }

    // Runs: linked to this session (pins, ledger), a readable experiment's commands or a readable record; ref access per run.
    const context = await unit.session.getContext(input.sessionId, (await unit.session.getSession(input.sessionId))?.context_revision ?? 0);
    const exposures = await unit.session.listExposures(input.sessionId, null, 1_000);
    for (const ref of context?.pinned_refs ?? []) if (ref.ref_kind === "RUN" && isRunId(ref.ref)) linkedRuns.add(ref.ref);
    for (const row of exposures) if (typeof row.ref.run_id === "string" && isRunId(row.ref.run_id)) linkedRuns.add(row.ref.run_id);
    const runs: string[] = [];
    for (const runId of selection.run_ids) {
      if (!linkedRuns.has(runId) || input.denied.has(refKey({ ref_kind: "RUN", ref: runId }))) { redactions.add("NOT_READABLE"); continue; }
      runs.push(runId);
    }
    const evidenceScope: AiNativeCapsuleManifest["evidence_scope"] = runs.slice(0, 9).map((runId) => {
      const latest = exposures.find((row) => row.ref.run_id === runId);
      return { run_id: runId, lane: latest?.ref.lane ?? null, revision: latest?.ref.revision && HUB_REVISION.test(latest.ref.revision) ? latest.ref.revision : null };
    });
    for (const runId of runs) refs.push({ kind: "RUN", id: runId, state: null, body_digest: null });
    const scoped = new Set(runs);
    const counted = exposures.filter((row) => typeof row.ref.run_id === "string" && scoped.has(row.ref.run_id));

    // Cap (AI_NATIVE_CAPSULE_MAX_REFS): stable order, the rest counted LIMIT_EXCEEDED.
    const unique = new Map<string, ManifestRef>();
    for (const ref of refs) unique.set(`${ref.kind}\u0000${ref.id}`, ref);
    const ordered = [...unique.values()].sort((left, right) =>
      KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const limit = Math.min(this.config.AI_NATIVE_CAPSULE_MAX_REFS, 256);
    for (let index = limit; index < ordered.length; index += 1) redactions.add("LIMIT_EXCEEDED");
    const content = {
      schema_version: "ai_native.capsule_manifest.v1" as const,
      session_id: input.sessionId,
      alpha_id: selection.alpha_id,
      refs: ordered.slice(0, limit),
      source_refs: [...sourceRefs.entries()].sort(([left], [right]) => (left < right ? -1 : 1)).slice(0, 16).map(([ref, digest]) => ({ ref, digest })),
      protocol_kinds: [...protocolKinds].sort(),
      evidence_scope: evidenceScope,
      plan_revisions: planRevisions,
      limit_codes: ["HOLDOUT_NOT_TRACKED", "VALUES_NOT_INCLUDED"],
      exposure_policy_counts: {
        exposed: counted.filter((row) => row.policy === "EXPOSED").length,
        requires_review: counted.filter((row) => row.policy === "EXPOSURE_REQUIRES_REVIEW").length,
      },
      redactions: { count: redactions.count, by_reason: { ...redactions.by_reason } },
    };
    return AiNativeCapsuleManifestSchema.parse({ ...content, capsule_id: input.capsuleId, manifest_digest: sha256Digest(content), created_at_utc_ms: input.now });
  }

  /** A plan source as a ref + digest: a registered version of the selected alpha, or a workspace draft revision. */
  private addSource(source: unknown, alphaId: string, refs: ManifestRef[], sourceRefs: Map<string, string>): void {
    const value = source as { kind?: string; alpha_id?: string; alpha_version_id?: string; draft_id?: string; revision_id?: string; digest?: string } | undefined;
    if (!value || typeof value.digest !== "string") return;
    if (value.kind === "REGISTERED_ALPHA_VERSION" && value.alpha_id === alphaId && typeof value.alpha_version_id === "string") {
      refs.push({ kind: "ALPHA_VERSION", id: value.alpha_version_id, state: null, body_digest: value.digest });
      sourceRefs.set(value.alpha_version_id, value.digest);
    } else if (value.kind === "WORKSPACE_REVISION" && typeof value.draft_id === "string" && typeof value.revision_id === "string") {
      refs.push({ kind: "WORKSPACE_DRAFT", id: value.draft_id, state: null, body_digest: value.digest });
      sourceRefs.set(value.revision_id, value.digest);
    }
  }
}
