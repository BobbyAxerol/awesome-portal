/**
 * S7-B1 · research lineage (S7-6 `GET profiles/{alphaId}/lineage`, DX-210)
 * and the profile ancestry port (DX-212).
 *
 * Research edges are derived on read, never stored twice: DERIVED_FROM_SOURCE
 * from a draft's origin (DX-118), REGISTERED_AS from the AI Native
 * registration of a draft head, TESTED_BY_RUN from a command's run link or an
 * observation's `run_id`; MOTIVATED_BY_* are the stored relations a user or a
 * tool stated. The registry lifecycle comes from the S2 lineage reader
 * verbatim, as its own section: a registry `supersedes` is never turned into
 * a research edge (UXB-T072). Supports / contradicts edges do not exist.
 *
 * What it never does: write, read another workspace, hold a Portal user (the
 * lineage reader is scope-only), or give a child its parent's evidence (the
 * ancestry port only names ancestor sources; their exposure units are
 * labelled `inherited_from`).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeClock } from "../clock";
import { refKey } from "../context/manifest";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access";
import { AI_NATIVE_LINEAGE_READER, type AiNativeLineageReader } from "../context/readers/compare-lineage";
import { AiNativeReadError } from "../context/readers/receipt";
import { AI_NATIVE_DRAFT_REGISTRATION_LOOKUP, type AiNativeDraftRegistrationLookup, type DraftRegistrationFacts } from "../drafts/drafts.ports";
import { AI_NATIVE_DRAFTS_STORE, type AiNativeDraftsStore, type DraftRow } from "../drafts/drafts.store";
import { approvalWithRevocation, batchViewOf, readBatchNodeFacts } from "../experiments/batch.read";
import { isBatchSpec } from "../experiments/batch.logic";
import { notReadable } from "../profile/exposure.service";
import { readoutNotEnabled } from "../profile/profile.service";
import {
  AI_NATIVE_MEMORY_LIMITS,
  AiNativeResearchLineageSchema,
  type AiNativeRegistryLifecycle,
  type AiNativeResearchEdge,
  type AiNativeResearchLineage,
  type AiNativeResearchLineageNode,
} from "./memory.contract";
import type { AiNativeProfileAncestryPort, AncestorSource, FindingCheckScope } from "./memory.ports";
import { memoryEtag } from "./memory.read";
import { AI_NATIVE_MEMORY_STORE, type AiNativeMemoryStore } from "./memory.store";

const DRAFTS_READ = 64;
const EXPERIMENTS_READ = 32;
const OBSERVATIONS_READ = 200;

@Injectable()
export class AiNativeLineageService implements AiNativeProfileAncestryPort {
  private readonly refAccess: AiNativeRefAccess;

  constructor(
    @Inject(AI_NATIVE_MEMORY_STORE) private readonly store: AiNativeMemoryStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_DRAFTS_STORE) private readonly drafts: AiNativeDraftsStore | null = null,
    @Optional() @Inject(AI_NATIVE_DRAFT_REGISTRATION_LOOKUP) private readonly registrations: AiNativeDraftRegistrationLookup | null = null,
    @Optional() @Inject(AI_NATIVE_LINEAGE_READER) private readonly lineage: AiNativeLineageReader | null = null,
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) refAccess: AiNativeRefAccess | null = null,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT"> | null = null,
  ) {
    this.refAccess = refAccess ?? new AdmitAllRefAccess();
  }

  enabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_READOUT === "true";
  }

  /** DX-212: the ancestor sources of an alpha through its drafts' origins (one level per draft, ≤ 8). */
  async ancestors(scope: FindingCheckScope, alphaId: string): Promise<AncestorSource[]> {
    if (!this.drafts) return [];
    const drafts = await this.draftsOf(scope, alphaId);
    const out = new Map<string, AncestorSource>();
    for (const { draft, parentDraft } of drafts) {
      if (draft.origin.kind === "REGISTERED_VERSION" && this.registrations) {
        const source = await this.registrations.byAlphaVersion(scope, draft.origin.alpha_version_id);
        if (source) out.set(`v:${source.alpha_version_id}`, { alpha_id: source.alpha_id, alpha_version_id: source.alpha_version_id, draft_id: draft.draft_id });
      } else if (draft.origin.kind === "PARENT_REVISION" && parentDraft) {
        out.set(`d:${parentDraft.draft_id}`, { alpha_id: parentDraft.alpha_id, alpha_version_id: null, draft_id: parentDraft.draft_id });
      }
    }
    return [...out.values()].slice(0, 8);
  }

  /** S7-6: the research lineage of an alpha with the registry lifecycle beside it (never mixed). */
  async read(actor: { actorUserId: string }, workspaceId: string, alphaId: string, cursor?: string): Promise<{ body: AiNativeResearchLineage; etag: string }> {
    if (!this.enabled()) throw readoutNotEnabled();
    const scope = { actorUserId: actor.actorUserId, workspaceId };
    const alphaRef = { ref_kind: "ALPHA" as const, ref: alphaId };
    if ((await this.refAccess.deniedRefs({ ...scope, refs: [alphaRef] })).has(refKey(alphaRef))) throw notReadable();
    const now = this.clock.now();
    const nodes = new Map<string, AiNativeResearchLineageNode>();
    const edges: AiNativeResearchEdge[] = [];
    let truncated = false;
    const node = (item: AiNativeResearchLineageNode) => {
      if (!nodes.has(`${item.kind}:${item.id}`)) nodes.set(`${item.kind}:${item.id}`, item);
    };
    const edge = (item: AiNativeResearchEdge) => {
      if (!edges.some((row) => row.kind === item.kind && row.from.id === item.from.id && row.to.id === item.to.id)) edges.push(item);
    };

    // Drafts of the alpha: origins (DERIVED_FROM_SOURCE) and registrations of their heads (REGISTERED_AS).
    const drafts = this.drafts ? await this.draftsOf(scope, alphaId) : [];
    if (drafts.length >= DRAFTS_READ) truncated = true;
    const versionNode = (facts: DraftRegistrationFacts) => node({ kind: "REGISTERED_VERSION", id: facts.alpha_version_id, label: null, digest: facts.source_digest, registration_state: null });
    for (const { draft, head, parentDraft, registered } of drafts) {
      node({ kind: "WORKSPACE_DRAFT", id: draft.draft_id, label: null, digest: head?.source_digest ?? null, registration_state: registered ? "DRAFT" : "NOT_REGISTERED" });
      if (draft.origin.kind === "REGISTERED_VERSION" && this.registrations) {
        const source = await this.registrations.byAlphaVersion(scope, draft.origin.alpha_version_id);
        if (source) {
          versionNode(source);
          edge({ kind: "DERIVED_FROM_SOURCE", from: { kind: "WORKSPACE_DRAFT", id: draft.draft_id }, to: { kind: "REGISTERED_VERSION", id: source.alpha_version_id }, basis: "DRAFT_ORIGIN" });
        }
      } else if (draft.origin.kind === "PARENT_REVISION" && parentDraft) {
        node({ kind: "WORKSPACE_DRAFT", id: parentDraft.draft_id, label: null, digest: null, registration_state: null });
        edge({ kind: "DERIVED_FROM_SOURCE", from: { kind: "WORKSPACE_DRAFT", id: draft.draft_id }, to: { kind: "WORKSPACE_DRAFT", id: parentDraft.draft_id }, basis: "DRAFT_ORIGIN" });
      }
      if (registered) {
        versionNode(registered);
        edge({ kind: "REGISTERED_AS", from: { kind: "WORKSPACE_DRAFT", id: draft.draft_id }, to: { kind: "REGISTERED_VERSION", id: registered.alpha_version_id }, basis: "REGISTRATION_RECEIPT" });
      }
    }
    const draftIds = new Set(drafts.map((item) => item.draft.draft_id));

    // One read unit: stated relations, observation runs, command run links of experiments testing this alpha.
    await this.store.withActor(scope, "read", async (unit) => {
      for (const relation of await unit.profile.relationsFrom(workspaceId, [...draftIds])) {
        edge({ kind: relation.kind, from: { kind: "WORKSPACE_DRAFT", id: relation.from_id }, to: { kind: relation.to_kind, id: relation.to_id }, basis: "STORED_RELATION" });
      }
      const observations = await unit.profile.listRecords(workspaceId, alphaId, "OBSERVATION", null, OBSERVATIONS_READ);
      if (observations.length >= OBSERVATIONS_READ) truncated = true;
      const retracted = new Set((observations.length > 0 ? await unit.profile.retractionsOf(observations.map((row) => row.record_id)) : []).map((row) => row.record_id));
      for (const row of observations) {
        if (row.run_id === null || retracted.has(row.record_id)) continue;
        node({ kind: "RUN", id: row.run_id, label: null, digest: null, registration_state: null });
        edge({ kind: "TESTED_BY_RUN", from: { kind: "OBSERVATION", id: row.record_id }, to: { kind: "RUN", id: row.run_id }, basis: "OBSERVATION_RUN" });
      }
      const experiments = await unit.experiments.listExperiments(workspaceId, {}, null, EXPERIMENTS_READ);
      if (experiments.length >= EXPERIMENTS_READ) truncated = true;
      for (const experiment of experiments) {
        const head = await unit.experiments.headPlanRevision(experiment.experiment_id);
        if (!head) continue;
        const batch = isBatchSpec(head.spec);
        const sourceOf = (configKey: string | null) => (isBatchSpec(head.spec) ? head.spec.configs.find((config) => config.config_key === configKey)?.source : head.spec.source);
        const facts = await readBatchNodeFacts(unit.experiments, head);
        if (!facts.nodes.some((item) => {
          const source = sourceOf(batch ? item.config_key : null);
          return source && ((source.kind === "REGISTERED_ALPHA_VERSION" && source.alpha_id === alphaId) || (source.kind === "WORKSPACE_REVISION" && draftIds.has(source.draft_id)));
        })) continue;
        const revoked = await approvalWithRevocation(unit.experiments, head.plan_revision_id);
        const view = batchViewOf({ plan: head, facts, approval: revoked.approval, revokedAtUtcMs: revoked.revokedAtUtcMs, controls: [], nowUtcMs: now });
        for (const item of view.views) {
          const runId = item.command?.run_id;
          const source = sourceOf(batch ? item.config_key ?? null : null);
          if (!runId || !source) continue;
          const from = source.kind === "REGISTERED_ALPHA_VERSION"
            ? (source.alpha_id === alphaId ? { kind: "REGISTERED_VERSION" as const, id: source.alpha_version_id } : null)
            : (draftIds.has(source.draft_id) ? { kind: "WORKSPACE_DRAFT" as const, id: source.draft_id } : null);
          if (!from) continue;
          if (from.kind === "REGISTERED_VERSION") node({ kind: "REGISTERED_VERSION", id: from.id, label: null, digest: source.digest, registration_state: null });
          node({ kind: "RUN", id: runId, label: null, digest: null, registration_state: null });
          edge({ kind: "TESTED_BY_RUN", from, to: { kind: "RUN", id: runId }, basis: "COMMAND_RUN_LINK" });
        }
      }
    });

    // The registry lifecycle, verbatim and apart (UXB-T072).
    let registry: AiNativeRegistryLifecycle;
    let sourceKind: AiNativeResearchLineage["source_kind"] = null;
    let continuation: string | null = null;
    if (!this.lineage) {
      registry = { absence: "LINEAGE_READER_NOT_BOUND", detail: "The registry lineage reader is not available here." };
    } else {
      try {
        const read = await this.lineage.read({ ...scope, nowUtcMs: now, alphaId, query: cursor ? { cursor } : {} });
        registry = { receipt: read.receipt, body: read.data.body };
        sourceKind = read.receipt.source_kind;
        continuation = read.receipt.continuation;
      } catch (error) {
        if (!(error instanceof AiNativeReadError)) throw error;
        registry = { absence: error.absence?.code && /^[A-Z][A-Z0-9_]{2,159}$/.test(error.absence.code) ? error.absence.code : error.reason,
          detail: (error.absence?.detail ?? "The registry lineage could not be read.").slice(0, 500) };
      }
    }
    const nodeList = [...nodes.values()];
    if (nodeList.length > AI_NATIVE_MEMORY_LIMITS.lineageNodes || edges.length > AI_NATIVE_MEMORY_LIMITS.lineageEdges) truncated = true;
    const facts = {
      schema_version: "ai_native.research_lineage.v1" as const,
      alpha_id: alphaId,
      nodes: nodeList.slice(0, AI_NATIVE_MEMORY_LIMITS.lineageNodes),
      research_edges: edges.slice(0, AI_NATIVE_MEMORY_LIMITS.lineageEdges),
      registry_lifecycle: registry,
      source_kind: sourceKind,
      complete: !truncated && continuation === null,
      continuation,
    };
    const etag = memoryEtag("lineage", [actor.actorUserId, facts]);
    return { body: AiNativeResearchLineageSchema.parse({ ...facts, as_of_utc_ms: now, etag }), etag };
  }

  /** The alpha's drafts with their head, origin parent draft and head registration (≤ 64). */
  private async draftsOf(scope: FindingCheckScope, alphaId: string): Promise<Array<{
    draft: DraftRow;
    head: { source_digest: string } | null;
    parentDraft: DraftRow | null;
    registered: DraftRegistrationFacts | null;
  }>> {
    if (!this.drafts) return [];
    const rows = await this.drafts.withActor(scope, "read", async (tx) => {
      const drafts = await tx.listDrafts(scope.workspaceId, { alphaId }, null, DRAFTS_READ);
      const heads = drafts.length > 0 ? await tx.headRevisions(drafts.map((row) => row.draft_id)) : [];
      const out = [];
      for (const draft of drafts) {
        let parentDraft: DraftRow | null = null;
        if (draft.origin.kind === "PARENT_REVISION") {
          const parent = await tx.getRevision(draft.origin.parent_revision_id);
          const owner = parent ? await tx.getDraft(parent.draft_id) : null;
          parentDraft = owner && owner.workspace_id === scope.workspaceId ? owner : null;
        }
        out.push({ draft, head: heads.find((row) => row.draft_id === draft.draft_id) ?? null, parentDraft });
      }
      return out;
    });
    const withRegistration = [];
    for (const row of rows) {
      const registered = row.head && this.registrations ? await this.registrations.byDigest(scope, row.head.source_digest) : null;
      withRegistration.push({ ...row, registered: registered && registered.draft_id === row.draft.draft_id ? registered : registered && registered.draft_id === null ? registered : null });
    }
    return withRegistration;
  }
}
