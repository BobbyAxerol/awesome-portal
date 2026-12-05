import { accessDigest } from "./access-digest";
import { managerPublicationDocumentDigest, type ManagerPublicationBody, type ManagerPublicationDocument } from "./edge-manager-publication-contract";
import { economicFacts, managerPartitionKey } from "./manager-model";
import { managerModelDocument, type ManagerModelDocument } from "./manager-model.contract";
import type { ManagerModelHead } from "./manager-model.store";
import type { DatasetPublication } from "./publication.contract";
import { sumExactDecimals } from "../research/exact-decimal";

/**
 * S6 pure mapper: a verified TS Manager publication document -> Core's `ManagerModelDocument` + head-bound `DatasetPublication`
 * (the pair `prepareManagerProjection` accepts). SOURCE-DARK: no I/O, no clock read (the caller passes `now_ms`), nothing registers it.
 *
 * Who stamps what (CORE_ANSWERS_TO_TS_A1_S1S2 + addenda):
 *  - `revision` = the TS `publication_revision`; `supersedes_revision` / `source_sequence` come ONLY from the stored head.
 *  - `stage_transitions[].source_revision` = `revision`, stamped after the revision is fixed.
 *  - `source_set_digest` = accessDigest(five-id tuples), computed here and compared with TS's echo.
 *  - `observed_at_ms` = `now_ms` (fetch time). An unchanged `publication_revision` short-circuits to the head's stored document.
 *  - seals, catalogue digest, epoch, generation and the four proof receipts come from the commissioning context, never from the wire;
 *    the wire echoes are COMPARED and a mismatch refuses.
 * Whole-read 503 traps (duplicate snapshot facts, unpaired INTERNAL_TRANSFER legs) and a census tuple without facts are refused here,
 * so the previous head keeps being served.
 *
 * Confirmed TS S6 answers (2026-11-29 `TS_REPLY_TO_NEON4_100PCT_CERTIFICATION_20261129.md`):
 *  - Q1 (`members[].owner_user_id`): opaque TS UUID (`public.ts_users.user_id`), NEVER joined to Portal `usr_*` IDs.
 *  - Q2 (`cut.source_epoch`): operator-set TS lineage label (`TS_PORTAL_MANAGER_PUBLICATION_SOURCE_EPOCH`); pinned via
 *    `expected_wire_source_epoch` so an epoch change refuses with `MANAGER_PUBLICATION_REBUILD_REQUIRED`.
 *  - Q4 (`ts-unpinned:*` -> pinned): `(alpha_id, alpha_version_id)` changes when pinned (1:1 map lives in
 *    `pm_registry.research_associations`); series/score history restarts on the new tuple key.
 */
export type ManagerPublicationErrorCode =
  | "MANAGER_PUBLICATION_SCOPE_MISMATCH" | "MANAGER_PUBLICATION_SEAL_MISMATCH" | "MANAGER_PUBLICATION_NOT_QUALIFIED"
  | "MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH" | "MANAGER_PUBLICATION_CUT_INVALID" | "MANAGER_PUBLICATION_DIGEST_BINDING_INVALID"
  | "MANAGER_PUBLICATION_CENSUS_INVALID" | "MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT" | "MANAGER_PUBLICATION_TRAP_TRANSFER_PAIR"
  | "MANAGER_PUBLICATION_FACT_CENSUS_INCOMPLETE" | "MANAGER_PUBLICATION_REBUILD_REQUIRED" | "MANAGER_PUBLICATION_REVISION_CONFLICT"
  | "MANAGER_PUBLICATION_STORED_HEAD_REQUIRED" | "MANAGER_PUBLICATION_CONTEXT_INVALID";
export class ManagerPublicationError extends Error {
  constructor(readonly code: ManagerPublicationErrorCode) { super(code); }
}
const refuse = (code: ManagerPublicationErrorCode): never => { throw new ManagerPublicationError(code); };

export interface ManagerPublicationContext {
  readonly scope: { workspace_id: string; environment: "paper" | "sandbox" | "live"; profile_id: string };
  /** Pinned by the owner-approved commissioning artifact. 64 lowercase hex, no prefix. */
  readonly seals: { catalogue_sha256: string; profile_sha256: string; field_policy_sha256: string };
  /** Core's own publication catalogue digest (EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest). */
  readonly catalogue_digest: string;
  /** Pinned constants of the commissioning artifact; a change is a rebuild path, never an in-place switch. */
  readonly source_epoch: string;
  readonly projection_generation: string;
  /** Optional S6 Q2 pin: when supplied, a TS cut.source_epoch change refuses as MANAGER_PUBLICATION_REBUILD_REQUIRED. */
  readonly expected_wire_source_epoch?: string;
  /** Optional S7 Option 2 pin: when supplied, wire document.workspace_id must match this exact value (not Portal workspace_id), mapped to ctx.scope.workspace_id on persist/publication output. */
  readonly expected_wire_workspace_id?: string;
  /** Optional authenticated field policy reference (`<dir>/serving-policy.json#<field_policy_sha256>`) for S7 SCOPED_V2 ordinary read-scope binding. */
  readonly field_policy_ref?: string;
  /** Receipt refs computed by Core from its own carrier evidence; never strings from the wire. */
  readonly proofs: { source_read: string; transport_trust: string; privacy: string; field_policy: string };
  readonly publication_ttl_ms: number;
  readonly maximum_age_ms: number;
}

export type ManagerPublicationAdapted =
  | { readonly state: "NEW" | "UNCHANGED"; readonly document: ManagerModelDocument; readonly publication: DatasetPublication; readonly digest: string };

const SNAPSHOT_KINDS = new Set(["current_nav", "balance_total", "equity_30d_end_value"]);
const tupleKey = (t: { alpha_id: string; alpha_version_id: string; portfolio_id: string; deployment_id: string; account_id: string }) =>
  accessDigest({ alpha_id: t.alpha_id, alpha_version_id: t.alpha_version_id, portfolio_id: t.portfolio_id,
    deployment_id: t.deployment_id, account_id: t.account_id });
const fivePlain = (t: { alpha_id: string; alpha_version_id: string; portfolio_id: string; deployment_id: string; account_id: string }) =>
  ({ alpha_id: t.alpha_id, alpha_version_id: t.alpha_version_id, portfolio_id: t.portfolio_id,
    deployment_id: t.deployment_id, account_id: t.account_id });

function checkIdentity(body: ManagerPublicationBody, ctx: ManagerPublicationContext): void {
  const wire = body.document, page = body.page;
  const expectedWireWorkspaceId = ctx.expected_wire_workspace_id ?? ctx.scope.workspace_id;
  if (wire.workspace_id !== expectedWireWorkspaceId || wire.profile_id !== ctx.scope.profile_id || wire.environment !== ctx.scope.environment)
    refuse("MANAGER_PUBLICATION_SCOPE_MISMATCH");
  if (wire.seals.catalogue_sha256 !== ctx.seals.catalogue_sha256 || wire.seals.profile_sha256 !== ctx.seals.profile_sha256 ||
    wire.seals.field_policy_sha256 !== ctx.seals.field_policy_sha256) refuse("MANAGER_PUBLICATION_SEAL_MISMATCH");
  // TEST_ONLY is never accepted here, on the document or on any lineage (the adapter never chooses allow_test_only).
  const lineages = [wire.census.strategy_lineage, wire.census.binding_lineage, wire.census.current_linkage];
  if (wire.qualification !== "SOURCE_VERIFIED" || wire.population_coverage !== "COMPLETE_FOR_DATASET_WINDOW" ||
    lineages.some(l => l !== null && l.qualification !== "SOURCE_VERIFIED")) refuse("MANAGER_PUBLICATION_NOT_QUALIFIED");
  if (wire.quality.completeness !== "COMPLETE" || wire.quality.freshness !== "FRESH")
    refuse("MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH");
  // Single-page v1 (D5): publication_revision == page_digest == document_digest, and Core recomputes the digest itself.
  const digest = managerPublicationDocumentDigest(wire);
  if (page.page_digest !== page.document_digest || page.document_digest !== page.publication_revision || digest !== page.document_digest ||
    page.cut_token.as_of_ms !== wire.cut.as_of_ms || page.cut_token.source_sequence !== wire.cut.source_sequence ||
    page.cut_token.source_set_digest !== wire.source_set_digest || page.cut_token.source_rows_digest !== wire.source_rows_digest)
    refuse("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID");
}

function checkCut(wire: ManagerPublicationDocument, ctx: ManagerPublicationContext, now: number): void {
  const c = wire.cut;
  if (c.as_of_ms > now || c.recorded_through_ms > now || now - c.as_of_ms > ctx.maximum_age_ms ||
    c.facts_through_ms !== null && c.facts_through_ms > c.as_of_ms) refuse("MANAGER_PUBLICATION_CUT_INVALID");
}

function checkCensus(wire: ManagerPublicationDocument) {
  const tuples = wire.census.tuples.map(fivePlain), keys = tuples.map(tupleKey);
  if (new Set(keys).size !== keys.length || tuples.length === 0) refuse("MANAGER_PUBLICATION_CENSUS_INVALID");
  if (accessDigest(tuples) !== wire.source_set_digest) refuse("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID");
  // alpha_version_sources: exactly one entry per tuple. DELIBERATELY NOT MAPPED further: Core's tuple/member are strict, and TS already
  // carries source_confidence PROVISIONAL on every fact of an UNPINNED alpha (answer 6). An UNPINNED row must say PROVISIONAL.
  const sourceKeys = wire.census.alpha_version_sources.map(v => tupleKey(v.tuple));
  if (new Set(sourceKeys).size !== sourceKeys.length || [...sourceKeys].sort().join() !== [...keys].sort().join() ||
    wire.census.alpha_version_sources.some(v => v.alpha_version_source === "UNPINNED" && v.source_confidence !== "PROVISIONAL"))
    refuse("MANAGER_PUBLICATION_CENSUS_INVALID");
  const memberKeys = wire.census.members.map(m => tupleKey(m.tuple));
  if (new Set(memberKeys).size !== memberKeys.length || [...memberKeys].sort().join() !== [...keys].sort().join())
    refuse("MANAGER_PUBLICATION_CENSUS_INVALID");
  // resources = the five ids per member plus BINDING(binding_ref); no extras, no duplicates (ordinary-manager-source.ts:204-212).
  const derived = new Map<string, { kind: "ALPHA" | "ALPHA_VERSION" | "PORTFOLIO" | "DEPLOYMENT" | "ACCOUNT" | "BINDING"; id: string }>();
  for (const m of wire.census.members) {
    const rows = [["ALPHA", m.tuple.alpha_id], ["ALPHA_VERSION", m.tuple.alpha_version_id], ["PORTFOLIO", m.tuple.portfolio_id],
      ["DEPLOYMENT", m.tuple.deployment_id], ["ACCOUNT", m.tuple.account_id],
      ...(m.binding_ref === null ? [] : [["BINDING", m.binding_ref] as const])] as const;
    for (const [kind, id] of rows) derived.set(accessDigest({ kind, id }), { kind, id });
  }
  const declared = wire.census.resources.map(r => accessDigest(r));
  if (new Set(declared).size !== declared.length || [...derived.keys()].sort().join() !== [...declared].sort().join())
    refuse("MANAGER_PUBLICATION_CENSUS_INVALID");
  return { tuples, keys: new Set(keys), resources: [...derived.values()] };
}

/** The two whole-read 503 traps and the census-without-facts refusal, before anything is stored. */
function checkFacts(wire: ManagerPublicationDocument, tupleKeys: Set<string>): void {
  const seenSnapshots = new Set<string>();
  for (const f of wire.facts) {
    if (!tupleKeys.has(tupleKey(f.tuple))) refuse("MANAGER_PUBLICATION_CENSUS_INVALID");
    if (SNAPSHOT_KINDS.has(f.kind) && f.classification !== "CUSTODY") {
      const key = JSON.stringify([managerPartitionKey(f.partition), f.kind, f.economic_account_ref, f.ownership_partition_ref]);
      // TS emits exactly one snapshot fact per key; even an identical duplicate is a producer defect here.
      if (seenSnapshots.has(key)) refuse("MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT");
      seenSnapshots.add(key);
    }
  }
  try { economicFacts(wire.facts); } catch { refuse("MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT"); }
  // Mirror of rootFlows() (manager-model.ts:307-322): every INTERNAL_TRANSFER fact needs an exact, balanced pair.
  const groups = new Map<string, typeof wire.facts>();
  for (const f of wire.facts.filter(f => f.classification === "INTERNAL_TRANSFER")) {
    if (!f.transfer_pair_ref) refuse("MANAGER_PUBLICATION_TRAP_TRANSFER_PAIR");
    const key = JSON.stringify([managerPartitionKey(f.partition), f.transfer_pair_ref]);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const [a, b, ...rest] of groups.values()) {
    const sem = (f: NonNullable<typeof a>) => accessDigest([f.metric.currency, f.metric.basis, f.metric.window, f.metric.methodology_ref, f.metric.policy_revision]);
    if (!a || !b || rest.length > 0 || a.tuple.portfolio_id !== b.counterpart_portfolio_id || b.tuple.portfolio_id !== a.counterpart_portfolio_id ||
      a.effective_at_ms !== b.effective_at_ms ||
      [a, b].some(f => f.metric.unit !== "MONEY" || f.metric.availability !== "AVAILABLE" || f.metric.quality.completeness !== "COMPLETE") ||
      sem(a) !== sem(b) || sumExactDecimals([a, b].map(f => f.metric.value ?? "INVALID")) !== "0")
      refuse("MANAGER_PUBLICATION_TRAP_TRANSFER_PAIR");
  }
  // A census tuple with zero facts is SOURCE_FACT_CENSUS_INCOMPLETE downstream (manager-model.ts:184); TS promises >= 1 per tuple and kind.
  const withFacts = new Set(wire.facts.map(f => tupleKey(f.tuple)));
  if ([...tupleKeys].some(k => !withFacts.has(k))) refuse("MANAGER_PUBLICATION_FACT_CENSUS_INCOMPLETE");
}

const FIELD_POLICY_REF = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*\/serving-policy\.json#[a-f0-9]{64}$/;

/** Validates that a pinned field_policy_ref follows `<dir>/serving-policy.json#<field_policy_sha256>` within bounded length. */
export function isValidManagerFieldPolicyRef(fieldPolicyRef: string, expectedSha256: string): boolean {
  return fieldPolicyRef.length <= 256 && FIELD_POLICY_REF.test(fieldPolicyRef) && fieldPolicyRef.endsWith(`#${expectedSha256}`);
}

export function adaptManagerPublication(body: ManagerPublicationBody, ctx: ManagerPublicationContext,
  head: ManagerModelHead | null, now_ms: number, stored?: ManagerModelDocument | null): ManagerPublicationAdapted {
  if (!Number.isSafeInteger(now_ms) || now_ms < 0 || !Number.isSafeInteger(ctx.publication_ttl_ms) || ctx.publication_ttl_ms < 1 ||
    !Number.isSafeInteger(ctx.maximum_age_ms) || ctx.maximum_age_ms < 1 || !/^[a-f0-9]{64}$/.test(ctx.seals.catalogue_sha256) ||
    !/^[a-f0-9]{64}$/.test(ctx.seals.profile_sha256) || !/^[a-f0-9]{64}$/.test(ctx.seals.field_policy_sha256) ||
    ctx.expected_wire_source_epoch !== undefined && ctx.expected_wire_source_epoch.length === 0 ||
    ctx.expected_wire_workspace_id !== undefined && (ctx.expected_wire_workspace_id.length === 0 || ctx.expected_wire_workspace_id.length > 256 || /[\u0000-\u001f\u007f]/.test(ctx.expected_wire_workspace_id)) ||
    ctx.field_policy_ref !== undefined && !isValidManagerFieldPolicyRef(ctx.field_policy_ref, ctx.seals.field_policy_sha256))
    refuse("MANAGER_PUBLICATION_CONTEXT_INVALID");
  const wire = body.document, page = body.page;
  checkIdentity(body, ctx);
  checkCut(wire, ctx, now_ms);
  if (ctx.expected_wire_source_epoch !== undefined && wire.cut.source_epoch !== ctx.expected_wire_source_epoch)
    refuse("MANAGER_PUBLICATION_REBUILD_REQUIRED");
  const census = checkCensus(wire);
  checkFacts(wire, census.keys);

  const revision = page.publication_revision;
  const newGeneration = head !== null && (head.source_epoch !== ctx.source_epoch || head.projection_generation !== ctx.projection_generation);
  if (newGeneration) refuse("MANAGER_PUBLICATION_REBUILD_REQUIRED");
  const unchanged = head !== null && head.revision === revision;
  const supersedes = head === null ? null : unchanged ? (stored ? stored.supersedes_revision : refuse("MANAGER_PUBLICATION_STORED_HEAD_REQUIRED")) : head.revision;
  const sequence = head === null ? "1" : unchanged ? head.source_sequence : (BigInt(head.source_sequence) + 1n).toString();

  const mapped: ManagerModelDocument = managerModelDocument.parse({
    schema_version: "portal.execution.manager-model-input.v1", workspace_id: ctx.scope.workspace_id, environment: ctx.scope.environment,
    profile_id: ctx.scope.profile_id, qualification: wire.qualification, family_id: "alpha_fleet_overview", revision,
    supersedes_revision: supersedes, source_epoch: ctx.source_epoch, source_sequence: sequence, projection_generation: ctx.projection_generation,
    catalogue_digest: ctx.catalogue_digest, source_set_digest: accessDigest(census.tuples),
    as_of_ms: wire.cut.as_of_ms, recorded_through_ms: wire.cut.recorded_through_ms, facts_through_ms: wire.cut.facts_through_ms,
    observed_at_ms: unchanged && stored ? stored.observed_at_ms : now_ms, // TS cut.observed_at_ms is volatile and ignored
    source_quality: wire.quality,
    // Q5: TS sends no health / source_state; null, never a guess.
    members: wire.census.members, // health / source_state are null from TS (answer 5)
    facts: wire.facts,
    ...(wire.census.identity_supersedes !== undefined ? { identity_supersedes: wire.census.identity_supersedes } : {}),
    stage_transitions: wire.census.stage_transitions.map(t => ({ ...t, source_revision: revision })),
  });

  let document = mapped;
  if (unchanged) {
    if (!stored) return refuse("MANAGER_PUBLICATION_STORED_HEAD_REQUIRED");
    // Same revision must be the same source content; the stored document may additionally hold Core-derived carriers.
    const { precomputed_scores: _s, precomputed_compositions: _c, precomputed_regimes: _r, precomputed_series: _p, ...source } = stored;
    const same = (x: ManagerModelDocument, y: ManagerModelDocument) => accessDigest({ ...x, observed_at_ms: 0 }) === accessDigest({ ...y, observed_at_ms: 0 });
    if (stored.revision !== revision || !same(source as ManagerModelDocument, mapped)) refuse("MANAGER_PUBLICATION_REVISION_CONFLICT");
    document = source as ManagerModelDocument;
  }

  const publication: DatasetPublication = {
    schema_version: "portal.execution.dataset-publication.v1", family_id: "alpha_fleet_overview", catalogue_digest: ctx.catalogue_digest,
    state: "ACTIVE", purpose: "BUSINESS", environment: ctx.scope.environment, profile_id: ctx.scope.profile_id,
    issued_at_ms: now_ms, expires_at_ms: now_ms + ctx.publication_ttl_ms, source_as_of_ms: document.as_of_ms,
    observed_at_ms: document.observed_at_ms, history_capability: "CURRENT_ONLY", barrier: null,
    source_read: { qualification: "SOURCE_VERIFIED", receipt_ref: ctx.proofs.source_read },
    transport_trust: { qualification: "SOURCE_VERIFIED", receipt_ref: ctx.proofs.transport_trust },
    privacy: { qualification: "SOURCE_VERIFIED", receipt_ref: ctx.proofs.privacy },
    field_policy: { qualification: "SOURCE_VERIFIED", receipt_ref: ctx.proofs.field_policy },
    authority: { ...ctx.scope, qualification: "SOURCE_VERIFIED", publication_revision: revision,
      binding: { dataset_id: "alpha_fleet_overview", source_revision: revision, projection_generation: ctx.projection_generation,
        catalogue_revision: ctx.catalogue_digest, window: null },
      population_coverage: "COMPLETE_FOR_DATASET_WINDOW", provenance_ref: `edge-manager-publication:${page.document_digest}`,
      current_linkage: wire.census.current_linkage, binding_lineage: wire.census.binding_lineage,
      strategy_lineage: wire.census.strategy_lineage, resources: census.resources, tuples: census.tuples },
  };
  return { state: unchanged ? "UNCHANGED" : "NEW", document, publication, digest: accessDigest(document) };
}
