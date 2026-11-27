/** S6 adapter + carrier. SYNTHETIC TEST_ONLY values on TS's real tuple/binding identities (see fixtures/manager-publication-fixtures.ts).
 * No network, no DB, no files except the TS vector copy. The persist gate under test is the real prepareManagerProjection. */
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { accessDigest } from "../src/execution-v2/access-digest";
import type { ManagerPublicationDocument } from "../src/execution-v2/edge-manager-publication-contract";
import type { EdgeManagerPublicationOutcome } from "../src/execution-v2/edge-manager-read-client";
import { adaptManagerPublication, ManagerPublicationError, type ManagerPublicationContext } from "../src/execution-v2/manager-publication-adapter";
import { createManagerPublicationSource, managerPublicationReadEnabled, ManagerPublicationSourceError } from "../src/execution-v2/manager-publication-source";
import type { ManagerModelDocument } from "../src/execution-v2/manager-model.contract";
import { prepareManagerProjection, type ManagerModelHead } from "../src/execution-v2/manager-model.store";
import { loadPublicationCommissioning } from "../src/execution-v2/publication-adapter";
import { EXECUTION_PUBLICATION_CATALOGUE } from "../src/execution-v2/publication-source.generated";
import { fact, NOW, publicationDocument, PUBLICATION_REVISION, SCOPE, SEALS, TS_SIMPLE_TUPLES, TS_UNPINNED_TUPLE, TS_VECTOR_DIGESTS,
  tupleFacts, TUPLES } from "./fixtures/manager-publication-fixtures";

const sha = (s: string) => `sha256:${createHash("sha256").update(s).digest("hex")}`;
const proofs = { source_read: sha("TEST_ONLY source read"), transport_trust: sha("TEST_ONLY transport"), privacy: sha("TEST_ONLY privacy"),
  field_policy: `sha256:${SEALS.field_policy_sha256}` };
const context: ManagerPublicationContext = { scope: SCOPE, seals: SEALS, catalogue_digest: EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest,
  source_epoch: "TEST_ONLY:core-epoch", projection_generation: "TEST_ONLY:g1", proofs, publication_ttl_ms: 60_000, maximum_age_ms: 3_600_000 };
const artifact = JSON.stringify({ schema_version: "portal.execution.publication-commissioning.v1", scope: SCOPE,
  catalogue_digest: context.catalogue_digest, adapter_id: "TEST_ONLY:adapter", family_ids: ["alpha_fleet_overview"], purposes: ["BUSINESS"],
  receipt_pins: proofs });
const commissioning = loadPublicationCommissioning(artifact, { artifact_sha256: sha(artifact), adapter_id: "TEST_ONLY:adapter",
  approval_ref: "TEST_ONLY:not-owner-approval", approved_at_ms: NOW - 1000, valid_until_ms: NOW + 10_000_000 }, NOW);
const gate = (a: { document: ManagerModelDocument; publication: never } | { document: unknown; publication: unknown }, at = NOW) =>
  prepareManagerProjection(a.document, a.publication as never, { commissioning, nowMs: at });
const headOf = (d: ManagerModelDocument): ManagerModelHead => ({ revision: d.revision, source_epoch: d.source_epoch, source_sequence: d.source_sequence,
  projection_generation: d.projection_generation, payload_digest: accessDigest(d), catalogue_digest: d.catalogue_digest });
const codeOf = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof ManagerPublicationError ? e.code : `OTHER:${String(e)}`; } return "NO_THROW"; };
const adapt = (wire: ManagerPublicationDocument, head: ManagerModelHead | null = null, at = NOW, stored?: ManagerModelDocument | null) =>
  adaptManagerPublication(wire, context, head, at, stored);

describe("TS vector identities", () => {
  it("Core's accessDigest reproduces TS's digests for the tuples used as fixtures", () => {
    expect(accessDigest(TS_SIMPLE_TUPLES)).toBe(TS_VECTOR_DIGESTS.simple_tuples);
    expect(accessDigest([TS_UNPINNED_TUPLE])).toBe(TS_VECTOR_DIGESTS.ts_unpinned_tuple);
  });
});

describe("mapping and the persist gate", () => {
  it("first revision: no head -> supersedes null, sequence 1, observed_at = fetch time, stamps after the revision, gate accepts", () => {
    const a = adapt(publicationDocument());
    expect(a.state).toBe("NEW");
    const d = a.document;
    expect(d).toMatchObject({ revision: PUBLICATION_REVISION, supersedes_revision: null, source_sequence: "1", observed_at_ms: NOW,
      source_epoch: context.source_epoch, projection_generation: context.projection_generation, workspace_id: SCOPE.workspace_id,
      source_set_digest: accessDigest(TUPLES), catalogue_digest: context.catalogue_digest, family_id: "alpha_fleet_overview" });
    expect(d.stage_transitions).toHaveLength(3);
    expect(d.stage_transitions!.every(t => t.source_revision === d.revision)).toBe(true);
    expect(d.members.every(m => m.health === null && m.source_state === null)).toBe(true);
    expect(d.precomputed_series).toBeUndefined();
    const prepared = gate(a);
    expect(prepared.digest).toBe(a.digest);
    expect(prepared.document.facts).toHaveLength(36);
    // alpha_version_source never reaches Core's tuple (the strict five-id shape).
    expect(JSON.stringify(a.publication.authority.tuples)).not.toContain("alpha_version_source");
  });

  it("publication is head-bound, derives resources itself and takes seals/proofs from the context only", () => {
    const a = adapt(publicationDocument());
    const p = a.publication;
    expect(p.authority.binding).toEqual({ dataset_id: "alpha_fleet_overview", source_revision: PUBLICATION_REVISION,
      projection_generation: context.projection_generation, catalogue_revision: context.catalogue_digest, window: null });
    expect(p.authority.resources).toHaveLength(17); // 3 alphas + 3 versions + 2 portfolios (one shared) + 3 deployments + 3 accounts + 3 bindings
    expect(p.authority.resources.filter(r => r.kind === "BINDING").map(r => r.id)).toContain(
      "va@v1@paper@okx@crossec-ema-pfl-v1@4f867c3e8d854e389d9568d65f2f9fda");
    expect(p.authority.manager_domain).toBeUndefined();
    expect(p.field_policy.receipt_ref).toBe(`sha256:${SEALS.field_policy_sha256}`);
    expect(p.source_as_of_ms).toBe(a.document.as_of_ms);
  });

  it("next revision: supersedes and sequence are stamped from the stored head, never from the wire", () => {
    const first = adapt(publicationDocument()).document;
    const next = publicationDocument(d => { d.publication_revision = `sha256:${"c".repeat(64)}`; d.page.page_digest = d.publication_revision;
      d.page.document_digest = d.publication_revision; d.cut.as_of_ms = NOW - 500; d.page.cut_token.as_of_ms = NOW - 500;
      d.facts = d.facts.map(f => ({ ...f, effective_at_ms: NOW - 500 })); });
    const a = adapt(next, headOf(first), NOW + 5);
    expect(a.state).toBe("NEW");
    expect(a.document).toMatchObject({ supersedes_revision: first.revision, source_sequence: "2", observed_at_ms: NOW + 5 });
    expect(a.document.stage_transitions!.every(t => t.source_revision === `sha256:${"c".repeat(64)}`)).toBe(true);
    gate(a, NOW + 5);
  });

  it("unchanged publication_revision returns the head's stored document (observed_at kept), the gate sees the same revision and digest", () => {
    const first = adapt(publicationDocument()).document;
    const a = adapt(publicationDocument(), headOf(first), NOW + 9_000, { ...first, precomputed_series: undefined });
    expect(a.state).toBe("UNCHANGED");
    expect(a.document).toEqual(first);
    expect(a.document.observed_at_ms).toBe(NOW);
    expect(a.digest).toBe(headOf(first).payload_digest);
    expect(gate(a, NOW + 9_000).digest).toBe(headOf(first).payload_digest);
    expect(codeOf(() => adapt(publicationDocument(), headOf(first), NOW + 9_000, null))).toBe("MANAGER_PUBLICATION_STORED_HEAD_REQUIRED");
    const tampered = { ...first, facts: first.facts.slice(1) };
    expect(codeOf(() => adapt(publicationDocument(), headOf(first), NOW + 9_000, tampered))).toBe("MANAGER_PUBLICATION_REVISION_CONFLICT");
  });

  it("a stored head in another epoch/generation is a rebuild, never an in-place stamp", () => {
    const first = adapt(publicationDocument()).document;
    expect(codeOf(() => adapt(publicationDocument(), { ...headOf(first), source_epoch: "TEST_ONLY:older-epoch" }))).toBe("MANAGER_PUBLICATION_REBUILD_REQUIRED");
  });

  it("mixed census: one alpha with every fact UNAVAILABLE stays in the census; peers' facts are byte-identical to the all-available document", () => {
    const healthy = adapt(publicationDocument()).document;
    const faulted = adapt(publicationDocument(d => {
      d.facts = d.facts.filter(f => f.tuple.deployment_id !== TUPLES[1]!.deployment_id).concat(tupleFacts(TUPLES[1]!, true));
    }));
    gate(faulted);
    const peers = (doc: ManagerModelDocument) => doc.facts.filter(f => f.tuple.deployment_id !== TUPLES[1]!.deployment_id);
    expect(accessDigest(peers(faulted.document))).toBe(accessDigest(peers(healthy)));
    const own = faulted.document.facts.filter(f => f.tuple.deployment_id === TUPLES[1]!.deployment_id);
    expect(own).toHaveLength(12);
    expect(own.every(f => f.metric.availability === "UNAVAILABLE" && f.metric.value === null && f.metric.reason_code !== null)).toBe(true);
    expect(faulted.document.members).toHaveLength(3);
  });

  it("a complete, balanced, crossed INTERNAL_TRANSFER pair is accepted by the adapter and the gate", () => {
    const leg = (i: number, other: number, value: string) => fact(TUPLES[i]!, "net_economic_assignments", value, {
      classification: "INTERNAL_TRANSFER", transfer_pair_ref: "TEST_ONLY:pair-1", counterpart_portfolio_id: TUPLES[other]!.portfolio_id,
      fact_id: `TEST_ONLY:leg:${i}`, effective_at_ms: NOW - 2000 });
    const a = adapt(publicationDocument(d => { d.facts.push(leg(0, 1, "5"), leg(1, 0, "-5")); }));
    gate(a);
  });
});

describe("refusals (previous head keeps serving)", () => {
  const refuses = (code: string, mutate: (d: ManagerPublicationDocument) => void, head: ManagerModelHead | null = null, at = NOW) =>
    expect(codeOf(() => adapt(publicationDocument(mutate), head, at))).toBe(code);
  it("scope, environment and each seal echo are compared, never copied", () => {
    refuses("MANAGER_PUBLICATION_SCOPE_MISMATCH", d => { d.profile_id = "PAPER_BINANCE_USDM"; });
    refuses("MANAGER_PUBLICATION_SCOPE_MISMATCH", d => { d.environment = "sandbox"; });
    refuses("MANAGER_PUBLICATION_SEAL_MISMATCH", d => { d.catalogue_sha256 = `sha256:${"9".repeat(64)}`; });
    refuses("MANAGER_PUBLICATION_SEAL_MISMATCH", d => { d.profile_sha256 = "9".repeat(64); });
    refuses("MANAGER_PUBLICATION_SEAL_MISMATCH", d => { d.field_policy_sha256 = "9".repeat(64); });
  });
  it("qualification, coverage and document quality must be SOURCE_VERIFIED / COMPLETE_FOR_DATASET_WINDOW / COMPLETE + FRESH", () => {
    refuses("MANAGER_PUBLICATION_NOT_QUALIFIED", d => { d.qualification = "TEST_ONLY"; });
    refuses("MANAGER_PUBLICATION_NOT_QUALIFIED", d => { d.population_coverage = "PARTIAL"; });
    refuses("MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH", d => { d.quality = { completeness: "PARTIAL", freshness: "FRESH", reasons: [] }; });
    refuses("MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH", d => { d.quality = { completeness: "COMPLETE", freshness: "STALE", reasons: [] }; });
  });
  it("digest bindings: page/document/revision, cut token, source_set_digest", () => {
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", d => { d.page.page_digest = `sha256:${"d".repeat(64)}`; });
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", d => { d.page.cut_token.as_of_ms = d.cut.as_of_ms - 1; });
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", d => { d.source_set_digest = `sha256:${"e".repeat(64)}`; d.page.cut_token.source_set_digest = d.source_set_digest; });
  });
  it("cut must not be in the future or older than the age bound", () => {
    refuses("MANAGER_PUBLICATION_CUT_INVALID", d => { d.cut.as_of_ms = NOW + 1; d.page.cut_token.as_of_ms = NOW + 1; });
    refuses("MANAGER_PUBLICATION_CUT_INVALID", d => { d.cut.recorded_through_ms = NOW + 1; });
    refuses("MANAGER_PUBLICATION_CUT_INVALID", () => undefined, null, NOW + 3_600_001 + 1000);
  });
  it("census: duplicate tuple, member/tuple mismatch, extra and missing resources, fact for an unpublished tuple", () => {
    refuses("MANAGER_PUBLICATION_CENSUS_INVALID", d => { d.census.tuples.push({ ...d.census.tuples[0]! }); });
    refuses("MANAGER_PUBLICATION_CENSUS_INVALID", d => { d.census.members.pop(); });
    refuses("MANAGER_PUBLICATION_CENSUS_INVALID", d => { d.census.resources.push({ kind: "USER", id: "TEST_ONLY:extra" }); });
    refuses("MANAGER_PUBLICATION_CENSUS_INVALID", d => { d.census.resources = d.census.resources.filter(r => r.kind !== "ALPHA_VERSION"); });
    refuses("MANAGER_PUBLICATION_CENSUS_INVALID", d => { d.census.resources = d.census.resources.filter(r => r.kind !== "BINDING"); });
    refuses("MANAGER_PUBLICATION_CENSUS_INVALID", d => { d.facts.push(fact({ ...TUPLES[0]!, account_id: "TEST_ONLY:unknown" }, "net_pnl", "1")); });
  });
  it("trap T2: two snapshot facts for one (partition, kind, account, ownership) are refused, identical or not", () => {
    refuses("MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT", d => { d.facts.push({ ...d.facts[0]!, fact_id: "TEST_ONLY:dup" }); });
    refuses("MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT", d => { d.facts.push({ ...d.facts[0]!, fact_id: "TEST_ONLY:dup", effective_at_ms: NOW - 900 }); });
  });
  it("trap T1: lone leg, wrong counterpart, unequal time, non-zero sum, unavailable leg and a missing pair ref are refused", () => {
    const leg = (i: number, other: number, value: string | null, extra = {}) => fact(TUPLES[i]!, "net_economic_assignments", value, {
      classification: "INTERNAL_TRANSFER", transfer_pair_ref: "TEST_ONLY:pair-1", counterpart_portfolio_id: TUPLES[other]!.portfolio_id,
      fact_id: `TEST_ONLY:leg:${i}`, effective_at_ms: NOW - 2000, ...extra });
    const T1 = "MANAGER_PUBLICATION_TRAP_TRANSFER_PAIR";
    refuses(T1, d => { d.facts.push(leg(0, 1, "5")); });
    refuses(T1, d => { d.facts.push(leg(0, 1, "5"), leg(1, 2, "-5")); });
    refuses(T1, d => { d.facts.push(leg(0, 1, "5"), leg(1, 0, "-5", { effective_at_ms: NOW - 1999 })); });
    refuses(T1, d => { d.facts.push(leg(0, 1, "5"), leg(1, 0, "-4")); });
    refuses(T1, d => { d.facts.push(leg(0, 1, "5"), leg(1, 0, null)); });
    refuses(T1, d => { d.facts.push(leg(0, 1, "5", { transfer_pair_ref: null }), leg(1, 0, "-5")); });
  });
  it("a census tuple without any fact is refused", () => {
    refuses("MANAGER_PUBLICATION_FACT_CENSUS_INCOMPLETE", d => { d.facts = d.facts.filter(f => f.tuple.deployment_id !== TUPLES[2]!.deployment_id); });
  });
  it("an unusable context is refused before any mapping", () => {
    expect(codeOf(() => adaptManagerPublication(publicationDocument(), { ...context, seals: { ...SEALS, profile_sha256: "short" } }, null, NOW))).toBe("MANAGER_PUBLICATION_CONTEXT_INVALID");
  });
});

describe("carrier (default OFF, double read, no wiring)", () => {
  const available = (data: ManagerPublicationDocument): EdgeManagerPublicationOutcome => ({ kind: "AVAILABLE", data, wire_bytes: 1,
    body_sha256: sha("x"), meta: { profile_id: SCOPE.profile_id, catalogue_sha256: data.catalogue_sha256 } });
  const input = (head: ManagerModelHead | null) => ({ scope: SCOPE, head, maximum_bytes: 8 * 1024 * 1024, maximum_rows: 30_000, signal: new AbortController().signal });
  const make = (reads: EdgeManagerPublicationOutcome[], repo: { document: ReturnType<typeof vi.fn> } = { document: vi.fn(async () => null) }) => {
    let last = reads[0]!;
    const port = { publication: vi.fn(async () => { last = reads.shift() ?? last; return last; }) };
    return { port, repo, ...createManagerPublicationSource({ enabled: true, context, port, repository: repo as never, now: () => NOW }) };
  };

  it("the flag helper is false unless exactly 'true' and a disabled source cannot even be constructed", () => {
    expect(managerPublicationReadEnabled({})).toBe(false);
    expect(managerPublicationReadEnabled({ FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "false" })).toBe(false);
    expect(managerPublicationReadEnabled({ FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" })).toBe(true);
    const port = { publication: vi.fn() };
    expect(() => createManagerPublicationSource({ enabled: false, context, port, repository: {} as never })).toThrow(ManagerPublicationSourceError);
    expect(port.publication).not.toHaveBeenCalled();
  });

  it("two reads with equal digests (volatile observed_at_ms differs) deliver a pair the gate accepts; publication() is head-bound", async () => {
    const a = publicationDocument(), b = publicationDocument(d => { d.cut.observed_at_ms = NOW - 1; });
    const { source, publication } = make([available(a), available(b)]);
    const delivery = await source.read(input(null));
    expect(delivery).not.toBeNull();
    gate(delivery as never);
    const request = { ...SCOPE, binding: (delivery!.publication.authority.binding) };
    expect(await publication(request as never, new AbortController().signal)).toEqual(delivery!.publication);
    expect(await publication({ ...request, binding: { ...request.binding, source_revision: "TEST_ONLY:other" } } as never, new AbortController().signal)).toBeNull();
  });

  it("a revision change between the two reads is not delivered", async () => {
    const other = publicationDocument(d => { d.publication_revision = `sha256:${"f".repeat(64)}`; d.page.page_digest = d.publication_revision; d.page.document_digest = d.publication_revision; });
    const { source } = make([available(publicationDocument()), available(other)]);
    await expect(source.read(input(null))).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_READ_UNSTABLE" });
  });

  it("a stored head with the same revision loads the stored document and returns it unchanged", async () => {
    const first = adapt(publicationDocument()).document;
    const repo = { document: vi.fn(async () => structuredClone(first)) };
    const { source } = make([available(publicationDocument())], repo);
    const delivery = await source.read(input(headOf(first)));
    expect(repo.document).toHaveBeenCalledWith(SCOPE.workspace_id, SCOPE.environment, SCOPE.profile_id, first.revision);
    expect(delivery!.document).toEqual(first);
  });

  it("Edge problems and absent grants are typed refusals, never a delivery; recheck needs the same revision; acknowledge is a no-op", async () => {
    const problem: EdgeManagerPublicationOutcome = { kind: "EDGE_PROBLEM", status: 503, code: "PUBLICATION_SIZE_BOUND", detail: {} };
    await expect(make([problem]).source.read(input(null))).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_SOURCE_REFUSED", detail: "PUBLICATION_SIZE_BOUND" });
    await expect(make([{ kind: "DENIED", reason: "PUBLICATION_AUTHORITY_NOT_GRANTED" }]).source.read(input(null))).rejects.toMatchObject({ detail: "PUBLICATION_AUTHORITY_NOT_GRANTED" });
    const doc = adapt(publicationDocument()).document;
    const ok = make([available(publicationDocument())]);
    await expect(ok.source.recheck({ scope: SCOPE, document: doc, publication: {} as never, signal: new AbortController().signal })).resolves.toEqual({});
    const moved = make([available(publicationDocument(d => { d.publication_revision = `sha256:${"f".repeat(64)}`; }))]);
    await expect(moved.source.recheck({ scope: SCOPE, document: doc, publication: {} as never, signal: new AbortController().signal })).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_READ_UNSTABLE" });
    await expect(ok.source.acknowledge({} as never, new AbortController().signal)).resolves.toBeUndefined();
  });

  it("the adapter refusal propagates and the document bound is enforced", async () => {
    const { source } = make([available(publicationDocument(d => { d.quality = { completeness: "PARTIAL", freshness: "FRESH", reasons: [] }; }))]);
    await expect(source.read(input(null))).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH" });
    const big = make([available(publicationDocument())]);
    await expect(big.source.read({ ...input(null), maximum_rows: 5 })).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_DOCUMENT_BOUND" });
  });
});
