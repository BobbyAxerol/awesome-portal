/**
 * Fixtures for the S6 Manager publication adapter. IDENTITIES come from TS's own access-digest vectors
 * (ts-access-digest-vectors-20261126.json: `simple_tuples`, `ts_unpinned_tuple`, `resources_with_binding`); the five-id tuples and
 * the BINDING id are verbatim. No TS sample publication DOCUMENT exists yet, so the document SHAPE follows TS design s6/s10.3 and every
 * VALUE below (money, ratios, times, digests, revisions) is a labelled TEST_ONLY placeholder, not a TS fact.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { accessDigest } from "../../src/execution-v2/access-digest";
import type { ManagerPublicationDocument } from "../../src/execution-v2/edge-manager-publication-contract";

type Tuple = { alpha_id: string; alpha_version_id: string; portfolio_id: string; deployment_id: string; account_id: string };
const vectors = JSON.parse(readFileSync(resolve(__dirname, "ts-access-digest-vectors-20261126.json"), "utf8")) as
  { vectors: Array<{ name: string; value: unknown; ts_digest: string }> };
const vector = (name: string) => vectors.vectors.find(v => v.name === name)!;
export const TS_VECTOR_DIGESTS = Object.fromEntries(vectors.vectors.map(v => [v.name, v.ts_digest]));
export const TS_SIMPLE_TUPLES = vector("simple_tuples").value as Tuple[];
export const TS_UNPINNED_TUPLE = (vector("ts_unpinned_tuple").value as Tuple[])[0]!;
const bindingResource = (vector("resources_with_binding").value as Array<{ kind: string; id: string }>).find(r => r.kind === "BINDING")!;

export const NOW = 1_800_000_000_000;
export const SCOPE = { workspace_id: "TEST_ONLY:workspace", environment: "paper" as const, profile_id: "PAPER_OKX_SWAP" };
export const SEALS = { catalogue_sha256: "1".repeat(64), profile_sha256: "2".repeat(64), field_policy_sha256: "3".repeat(64) };
/** TS_UNPINNED_TUPLE is the SAME instance as simple_tuples[0] (same deployment/account), so a third census row needs its own
 * TEST_ONLY instance ids; only its unpinned alpha_version_id pattern comes from TS. */
const THIRD: Tuple = { alpha_id: "alpha@v1@TEST_ONLY-third", alpha_version_id: "ts-unpinned:TEST_ONLY0third", portfolio_id: TS_SIMPLE_TUPLES[1]!.portfolio_id,
  deployment_id: "dep@v1@TEST_ONLYthird", account_id: "acct@v1@paper@okx@TEST_ONLY-third@TEST_ONLYthird" };
export const TUPLES: Tuple[] = [...TS_SIMPLE_TUPLES, THIRD];
export const PUBLICATION_REVISION = `sha256:${"a".repeat(64)}`;
const BINDINGS = [bindingResource.id, "TEST_ONLY:binding-2", "TEST_ONLY:binding-3"];

export const FACT_KINDS = ["current_nav", "net_pnl", "realized_pnl", "unrealized_pnl", "actual_fees", "funding", "initial_funds",
  "added_funds", "returned_capital", "return_30d_pct", "equity_30d_end_value", "max_drawdown_pct"] as const;
const partition = { economic_domain: "PAPER" as const, currency: "USDT", basis: "TS_PAPER_NATIVE_V1",
  native_profile_ref: "PAPER_OKX_SWAP", domain_proof_ref: "TEST_ONLY:profile-seal" };
export type WireFact = ManagerPublicationDocument["facts"][number];
export function metric(kind: string, value: string | null, extra: Partial<WireFact["metric"]> = {}): WireFact["metric"] {
  const pct = kind === "return_30d_pct" || kind === "max_drawdown_pct";
  return { value, unit: pct ? "PERCENT" : "MONEY", currency: pct ? null : "USDT", basis: "TS_PAPER_NATIVE_V1",
    window: pct ? { from_ms: NOW - 30 * 86_400_000, to_ms: NOW - 1000 } : null, denominator: null, methodology_ref: "TEST_ONLY:methodology",
    availability: value === null ? "UNAVAILABLE" : "AVAILABLE", reason_code: value === null ? "WINDOW_NOT_COVERED" : null,
    quality: { completeness: value === null ? "PARTIAL" : "COMPLETE", freshness: "FRESH", reasons: [] }, source_confidence: "VERIFIED",
    provenance_refs: ["TEST_ONLY:source-row"], calculation_revision: "TEST_ONLY:calc", policy_revision: "TEST_ONLY:policy", ...extra };
}
export function fact(tuple: Tuple, kind: string, value: string | null, extra: Partial<WireFact> = {}): WireFact {
  return { fact_id: `TEST_ONLY:${kind}:${tuple.deployment_id}`, revision: `TEST_ONLY:fact-rev:${kind}`, source_receipt_ref: "TEST_ONLY:receipt",
    tuple, partition, economic_account_ref: tuple.account_id, ownership_partition_ref: `pm-instance:${tuple.deployment_id}`,
    kind: kind as WireFact["kind"], metric: metric(kind, value), effective_at_ms: NOW - 1000, recorded_at_ms: NOW - 1000,
    classification: "ECONOMIC", transfer_pair_ref: null, counterpart_portfolio_id: null, ...extra };
}
export const tupleFacts = (tuple: Tuple, unavailable = false): WireFact[] =>
  FACT_KINDS.map(kind => fact(tuple, kind, unavailable || kind.endsWith("_pct") ? null : "100.5"));

export function publicationDocument(mutate: (d: ManagerPublicationDocument) => void = () => undefined): ManagerPublicationDocument {
  const doc: ManagerPublicationDocument = {
    schema_version: "trading-system.manager-publication.v1", dataset: "alpha_fleet_overview", profile_id: SCOPE.profile_id, environment: "paper",
    catalogue_sha256: `sha256:${SEALS.catalogue_sha256}`, profile_sha256: SEALS.profile_sha256, field_policy_sha256: SEALS.field_policy_sha256,
    qualification: "SOURCE_VERIFIED", population_coverage: "COMPLETE_FOR_DATASET_WINDOW",
    census: {
      tuples: TUPLES.map((t, i) => ({ ...t, alpha_version_source: i === 2 ? "UNPINNED" as const : "PORTAL_PINNED" as const })),
      resources: [...new Map(TUPLES.flatMap((t, i) => [["ALPHA", t.alpha_id], ["ALPHA_VERSION", t.alpha_version_id], ["PORTFOLIO", t.portfolio_id],
        ["DEPLOYMENT", t.deployment_id], ["ACCOUNT", t.account_id], ["BINDING", BINDINGS[i]!]] as const)
        .map(([kind, id]) => [`${kind}:${id}`, { kind, id }])).values()],
      strategy_lineage: null, binding_lineage: null, current_linkage: null,
      members: TUPLES.map((tuple, i) => ({ tuple, stage: "PAPER" as const, name: `TEST_ONLY member ${i}`, owner_user_id: null, lifecycle: "MATERIALIZED_HALTED",
        venue: "OKX", binding_ref: BINDINGS[i]!, assignment_revision: "2", owner_revision: "TEST_ONLY:owner-rev", binding_revision: "1",
        valid_from_ms: NOW - 86_400_000, valid_to_ms: null })),
      stage_transitions: TUPLES.map(t => ({ alpha_id: t.alpha_id, alpha_version_id: t.alpha_version_id, portfolio_id: t.portfolio_id,
        environment: "paper" as const, stage: "PAPER" as const, entered_at_ms: NOW - 86_400_000, exited_at_ms: null })),
    },
    facts: TUPLES.flatMap(t => tupleFacts(t)),
    quality: { completeness: "COMPLETE", freshness: "FRESH", reasons: [] },
    cut: { as_of_ms: NOW - 1000, recorded_through_ms: NOW - 1000, facts_through_ms: NOW - 1000, observed_at_ms: NOW - 500,
      source_epoch: "TEST_ONLY:ts-epoch", source_sequence: "41" },
    source_set_digest: accessDigest(TUPLES), source_rows_digest: `sha256:${"b".repeat(64)}`, publication_revision: PUBLICATION_REVISION,
    supersedes_revision: null,
    page: { page_index: 0, page_count: 1, page_digest: PUBLICATION_REVISION, document_digest: PUBLICATION_REVISION,
      cut_token: { as_of_ms: NOW - 1000, source_sequence: "41", source_set_digest: accessDigest(TUPLES), source_rows_digest: `sha256:${"b".repeat(64)}` } },
  };
  mutate(doc);
  return doc;
}
