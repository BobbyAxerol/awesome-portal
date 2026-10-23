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

export type CapsulesConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CAPSULES" | "FEATURE_AI_NATIVE_READOUT" | "AI_NATIVE_CAPSULE_MAX_REFS">;

const isRunId = (value: string): boolean => AiNativeQuantbtRunIdSchema.safeParse(value).success;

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

@Injectable()
export class AiNativeCapsulesService {
  private readonly access: AiNativeRefAccess;

  constructor(
    @Inject(AI_NATIVE_CAPSULES_STORE) private readonly store: AiNativeCapsulesStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: CapsulesConfig,
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) access: AiNativeRefAccess | null = null,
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
    const denied = await this.access.deniedRefs({
      actorUserId: actor.actorUserId,
      workspaceId,
      refs: [
        { ref_kind: "ALPHA", ref: selection.alpha_id },
        ...selection.experiment_ids.map((ref): AiNativeContextRef => ({ ref_kind: "EXPERIMENT", ref })),
        ...selection.run_ids.map((ref): AiNativeContextRef => ({ ref_kind: "RUN", ref })),
      ],
    });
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
      const manifest = await this.resolve(unit, { actorUserId: actor.actorUserId, workspaceId, sessionId: session.session_id, capsuleId, now, request, denied });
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

  private async resolve(unit: AiNativeCapsulesUnit, input: {
    actorUserId: string; workspaceId: string; sessionId: string; capsuleId: string; now: number; request: AiNativeCapsuleExportRequest; denied: ReadonlySet<string>;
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
        || (record.run_id !== null && input.denied.has(refKey({ ref_kind: "RUN", ref: record.run_id })))) { redactions.add("NOT_READABLE"); continue; }
      if (record.kind === "DECISION" && !selection.include_decisions) continue;
      named.add(record.record_id);
      records.push(record);
    }
    if (selection.include_decisions && !alphaDenied) {
      for (const record of await unit.profile.listRecords(input.workspaceId, selection.alpha_id, "DECISION", null, INCLUDED_DECISIONS_MAX)) {
        if (!named.has(record.record_id)) records.push(record);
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
