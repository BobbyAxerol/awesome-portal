/** S6 adapter + carrier over TS's REAL sample page (10 tuples, 120 facts; TEST_ONLY values, see fixtures/manager-publication-fixtures.ts).
 * No network, no DB. The persist gate under test is the real prepareManagerProjection. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { accessDigest } from "../src/execution-v2/access-digest";
import { managerPublicationDocumentDigest, type ManagerPublicationBody } from "../src/execution-v2/edge-manager-publication-contract";
import type { EdgeManagerPublicationOutcome } from "../src/execution-v2/edge-manager-read-client";
import { adaptManagerPublication, ManagerPublicationError, type ManagerPublicationContext } from "../src/execution-v2/manager-publication-adapter";
import { createManagerPublicationSource, managerPublicationReadEnabled, ManagerPublicationSourceError } from "../src/execution-v2/manager-publication-source";
import type { ManagerModelDocument } from "../src/execution-v2/manager-model.contract";
import { prepareManagerProjection, type ManagerModelHead } from "../src/execution-v2/manager-model.store";
import { loadPublicationCommissioning } from "../src/execution-v2/publication-adapter";
import { EXECUTION_PUBLICATION_CATALOGUE } from "../src/execution-v2/publication-source.generated";
import { factsOf, make, NOW, sampleBody, SAMPLE_DOCUMENT_DIGEST, SAMPLE_FILE_SHA256, SCOPE, SEALS, TUPLES, unavailable, type WireFact } from "./fixtures/manager-publication-fixtures";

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
const gate = (a: { document: unknown; publication: unknown }, at = NOW) =>
  prepareManagerProjection(a.document, a.publication as never, { commissioning, nowMs: at });
const headOf = (d: ManagerModelDocument): ManagerModelHead => ({ revision: d.revision, source_epoch: d.source_epoch, source_sequence: d.source_sequence,
  projection_generation: d.projection_generation, payload_digest: accessDigest(d), catalogue_digest: d.catalogue_digest });
const codeOf = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof ManagerPublicationError ? e.code : `OTHER:${String(e)}`; } return "NO_THROW"; };
const adapt = (wire: ManagerPublicationBody, head: ManagerModelHead | null = null, at = NOW, stored?: ManagerModelDocument | null) =>
  adaptManagerPublication(wire, context, head, at, stored);

describe("the real TS sample", () => {
  it("is the file Edge/TS announced, and Core's accessDigest reproduces TS's digest vectors", () => {
    expect(SAMPLE_FILE_SHA256).toBe("7ef8cba6f17f892466d05a9d05d0be2069e2fed0e6bc1de44254992f6ac21c8f");
    const vectors = JSON.parse(readFileSync(resolve(__dirname, "fixtures/ts-access-digest-vectors-20261126.json"), "utf8")) as
      { vectors: Array<{ name: string; value: unknown; ts_digest: string }> };
    for (const v of vectors.vectors) expect(accessDigest(v.value), v.name).toBe(v.ts_digest);
  });
  it("Core recomputes document_digest in TypeScript and gets TS's value; the sample's own fields agree", () => {
    const sample = sampleBody();
    expect(managerPublicationDocumentDigest(sample.document)).toBe(SAMPLE_DOCUMENT_DIGEST);
    expect(sample.page).toMatchObject({ page_digest: SAMPLE_DOCUMENT_DIGEST, document_digest: SAMPLE_DOCUMENT_DIGEST, publication_revision: SAMPLE_DOCUMENT_DIGEST });
    expect(accessDigest(sample.document.census.tuples)).toBe(sample.document.source_set_digest);
    expect(sample.document.census.tuples).toHaveLength(10);
    expect(sample.document.facts).toHaveLength(120);
    expect(sample.document.census.stage_transitions[0]!.source_revision).toBe(SAMPLE_DOCUMENT_DIGEST);
  });
  it("as sent (qualification TEST_ONLY) the adapter refuses it: TEST_ONLY is never accepted", () => {
    expect(codeOf(() => adapt(sampleBody()))).toBe("MANAGER_PUBLICATION_NOT_QUALIFIED");
    // a lineage alone at TEST_ONLY is refused too
    expect(codeOf(() => adapt(make(d => { d.census.strategy_lineage!.qualification = "TEST_ONLY"; })))).toBe("MANAGER_PUBLICATION_NOT_QUALIFIED");
  });
  it("tampering with one fact of the sample breaks the recomputed digest", () => {
    const tampered = make(() => undefined, { keepTestOnly: false });
    tampered.document.facts[0]!.metric.value = "1";
    expect(codeOf(() => adapt(tampered))).toBe("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID");
  });
});

describe("mapping and the persist gate (real sample)", () => {
  it("first revision: supersedes null, sequence 1, observed_at = fetch time, stamps after the revision, the gate accepts all 10 tuples / 120 facts", () => {
    const a = adapt(make());
    expect(a.state).toBe("NEW");
    const d = a.document;
    expect(d).toMatchObject({ supersedes_revision: null, source_sequence: "1", observed_at_ms: NOW, source_epoch: context.source_epoch,
      projection_generation: context.projection_generation, workspace_id: SCOPE.workspace_id, source_set_digest: accessDigest(TUPLES),
      catalogue_digest: context.catalogue_digest, family_id: "alpha_fleet_overview" });
    expect(d.revision).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(d.stage_transitions).toHaveLength(10);
    expect(d.stage_transitions!.every(t => t.source_revision === d.revision)).toBe(true);
    expect(d.members.every(m => m.health === null && m.source_state === null)).toBe(true);
    expect(d.precomputed_series).toBeUndefined();
    const prepared = gate(a);
    expect(prepared.digest).toBe(a.digest);
    expect(prepared.document.facts).toHaveLength(120);
    expect(prepared.document.members).toHaveLength(10);
  });

  it("alpha_version_sources are validated and deliberately not mapped: UNPINNED tuples keep their PROVISIONAL fact confidence, nothing new reaches Core", () => {
    const sample = sampleBody();
    expect(sample.document.census.alpha_version_sources.every(v => v.alpha_version_source === "UNPINNED" && v.source_confidence === "PROVISIONAL")).toBe(true);
    const a = adapt(make());
    expect(a.document.facts.every(f => f.metric.source_confidence === "PROVISIONAL")).toBe(true);
    expect(JSON.stringify(a.document)).not.toContain("alpha_version_source");
    expect(JSON.stringify(a.publication)).not.toContain("alpha_version_source");
    // one entry per tuple, and an UNPINNED row must be PROVISIONAL
    expect(codeOf(() => adapt(make(d => { d.census.alpha_version_sources.pop(); })))).toBe("MANAGER_PUBLICATION_CENSUS_INVALID");
    expect(codeOf(() => adapt(make(d => { d.census.alpha_version_sources[0]!.source_confidence = "VERIFIED"; })))).toBe("MANAGER_PUBLICATION_CENSUS_INVALID");
  });

  it("publication is head-bound, derives resources itself (53, five kinds + BINDING) and takes seals/proofs from the context only", () => {
    const a = adapt(make());
    const p = a.publication;
    expect(p.authority.binding).toEqual({ dataset_id: "alpha_fleet_overview", source_revision: a.document.revision,
      projection_generation: context.projection_generation, catalogue_revision: context.catalogue_digest, window: null });
    expect(p.authority.resources).toHaveLength(53);
    expect(new Set(p.authority.resources.map(r => r.kind))).toEqual(new Set(["ALPHA", "ALPHA_VERSION", "PORTFOLIO", "DEPLOYMENT", "ACCOUNT", "BINDING"]));
    expect(p.authority.manager_domain).toBeUndefined();
    expect(p.authority.strategy_lineage!.pairs).toHaveLength(10);
    expect(p.authority.binding_lineage!.bindings).toHaveLength(10);
    expect(p.authority.current_linkage!.pairs).toHaveLength(10);
    expect(p.field_policy.receipt_ref).toBe(`sha256:${SEALS.field_policy_sha256}`);
    expect(p.source_as_of_ms).toBe(a.document.as_of_ms);
  });

  it("next revision: supersedes and sequence are stamped from the stored head, never from the wire", () => {
    const first = adapt(make()).document;
    const next = make(d => { d.cut.as_of_ms += 500; d.cut.recorded_through_ms += 500; d.cut.facts_through_ms = d.cut.as_of_ms; d.cut.source_sequence = "9000961";
      d.facts = d.facts.map(f => ({ ...f, effective_at_ms: f.effective_at_ms === sampleBody().document.cut.as_of_ms ? d.cut.as_of_ms : f.effective_at_ms,
        recorded_at_ms: f.recorded_at_ms + 500 })); });
    const a = adapt(next, headOf(first), NOW + 5);
    expect(a.state).toBe("NEW");
    expect(a.document).toMatchObject({ supersedes_revision: first.revision, source_sequence: "2", observed_at_ms: NOW + 5 });
    expect(a.document.revision).not.toBe(first.revision);
    expect(a.document.stage_transitions!.every(t => t.source_revision === a.document.revision)).toBe(true);
    gate(a, NOW + 5);
  });

  it("unchanged publication_revision returns the head's stored document (observed_at kept); the gate sees the same revision and digest", () => {
    const first = adapt(make()).document;
    const a = adapt(make(), headOf(first), NOW + 9_000, { ...first });
    expect(a.state).toBe("UNCHANGED");
    expect(a.document).toEqual(first);
    expect(a.document.observed_at_ms).toBe(NOW);
    expect(a.digest).toBe(headOf(first).payload_digest);
    expect(gate(a, NOW + 9_000).digest).toBe(headOf(first).payload_digest);
    expect(codeOf(() => adapt(make(), headOf(first), NOW + 9_000, null))).toBe("MANAGER_PUBLICATION_STORED_HEAD_REQUIRED");
    expect(codeOf(() => adapt(make(), headOf(first), NOW + 9_000, { ...first, facts: first.facts.slice(1) }))).toBe("MANAGER_PUBLICATION_REVISION_CONFLICT");
  });

  it("a stored head in another epoch/generation is a rebuild, never an in-place stamp", () => {
    const first = adapt(make()).document;
    expect(codeOf(() => adapt(make(), { ...headOf(first), source_epoch: "TEST_ONLY:older-epoch" }))).toBe("MANAGER_PUBLICATION_REBUILD_REQUIRED");
  });

  it("S6 Q2: optional expected_wire_source_epoch pins TS cut.source_epoch and refuses epoch shifts as REBUILD_REQUIRED", () => {
    const sample = make();
    const pinned = adaptManagerPublication(sample, { ...context, expected_wire_source_epoch: sample.document.cut.source_epoch }, null, NOW);
    expect(pinned.state).toBe("NEW");
    const bumped = make(d => { d.cut.source_epoch = "ts-epoch-2"; });
    expect(codeOf(() => adaptManagerPublication(bumped, { ...context, expected_wire_source_epoch: sample.document.cut.source_epoch }, null, NOW)))
      .toBe("MANAGER_PUBLICATION_REBUILD_REQUIRED");
    expect(codeOf(() => adaptManagerPublication(sample, { ...context, expected_wire_source_epoch: "" }, null, NOW)))
      .toBe("MANAGER_PUBLICATION_CONTEXT_INVALID");
  });

  it("S7 Option 2: commissioning-pinned expected_wire_workspace_id matches wire tenant exactly, maps persisted doc/publication to Portal scope, and refuses other or Portal workspace on wire", () => {
    const wireTenant = "portal-execution-edge-internal";
    const ctxOpt2: ManagerPublicationContext = { ...context, expected_wire_workspace_id: wireTenant };
    const wireBody = make(d => { d.workspace_id = wireTenant; });
    const rawWireBefore = wireBody.document.workspace_id;
    const adapted = adaptManagerPublication(wireBody, ctxOpt2, null, NOW);
    expect(wireBody.document.workspace_id).toBe(rawWireBefore);
    expect(adapted.state).toBe("NEW");
    expect(adapted.document.workspace_id).toBe(SCOPE.workspace_id);
    expect(adapted.publication.authority.workspace_id).toBe(SCOPE.workspace_id);
    gate(adapted);

    // Unchanged follow-up read with stored Portal head succeeds too
    const stored = adapted.document;
    const unchanged = adaptManagerPublication(make(d => { d.workspace_id = wireTenant; }), ctxOpt2, headOf(stored), NOW + 5_000, { ...stored });
    expect(unchanged.state).toBe("UNCHANGED");
    expect(unchanged.document.workspace_id).toBe(SCOPE.workspace_id);

    // Different wire workspace refused
    const wrongTenant = make(d => { d.workspace_id = "other-edge-tenant"; });
    expect(codeOf(() => adaptManagerPublication(wrongTenant, ctxOpt2, null, NOW))).toBe("MANAGER_PUBLICATION_SCOPE_MISMATCH");

    // Portal workspace on the wire is refused when expected_wire_workspace_id is pinned
    expect(codeOf(() => adaptManagerPublication(make(), ctxOpt2, null, NOW))).toBe("MANAGER_PUBLICATION_SCOPE_MISMATCH");

    // Invalid context pin refused fail-closed
    for (const bad of ["", "a".repeat(257), "bad\nws"]) {
      expect(codeOf(() => adaptManagerPublication(wireBody, { ...context, expected_wire_workspace_id: bad }, null, NOW)))
        .toBe("MANAGER_PUBLICATION_CONTEXT_INVALID");
    }
  });

  it("S6 Q1: opaque TS owner_user_id UUIDs (and null) are preserved on members and never mapped to Portal usr_* or resources", () => {
    const sample = sampleBody();
    const firstOwner = sample.document.census.members[0]!.owner_user_id;
    expect(firstOwner).toMatch(/^[0-9a-f-]{36}$/);
    const adapted = adapt(make(d => {
      d.census.members[1]!.owner_user_id = null;
    }));
    expect(adapted.document.members[0]!.owner_user_id).toBe(firstOwner);
    expect(adapted.document.members[1]!.owner_user_id).toBeNull();
    expect(adapted.document.members.some(m => typeof m.owner_user_id === "string" && m.owner_user_id.startsWith("usr_"))).toBe(false);
    expect(adapted.publication.authority.resources.some(r => r.kind === "USER")).toBe(false);
  });

  it("Wave D: accepts members[].owner_principal and census.identity_supersedes (populated & empty) on wire payloads while preserving legacy hashes when absent", () => {
    const legacyBody = make();
    const legacy = adapt(legacyBody);
    const waveDBody = make(d => {
      d.census.members[0]!.owner_principal = { issuer: "https://keycloak.primusspark.com/realms/main", subject: "sub-uuid-1" };
      d.census.members[1]!.owner_principal = null;
      d.census.identity_supersedes = [{
        from_tuple: { ...TUPLES[0]!, alpha_id: "inst-alpha-canonical", alpha_version_id: "ts-unpinned:tok-1" },
        to_tuple: TUPLES[0]!,
        association_id: "assoc-req-digest-1",
      }];
    });
    const waveDEmptyBody = make(d => {
      d.census.members[0]!.owner_principal = { issuer: "https://keycloak.primusspark.com/realms/main", subject: "sub-uuid-1" };
      d.census.members[1]!.owner_principal = null;
      d.census.identity_supersedes = [];
    });

    const legacyDigest = managerPublicationDocumentDigest(legacyBody.document);
    const waveDDigest = managerPublicationDocumentDigest(waveDBody.document);
    const waveDEmptyDigest = managerPublicationDocumentDigest(waveDEmptyBody.document);
    expect(waveDDigest).toBe(waveDBody.page.document_digest);
    expect(waveDEmptyDigest).toBe(waveDEmptyBody.page.document_digest);
    expect(waveDDigest).not.toBe(waveDEmptyDigest);
    expect(waveDEmptyDigest).not.toBe(legacyDigest);

    const waveD = adapt(waveDBody);
    const waveDEmpty = adapt(waveDEmptyBody);
    expect(waveD.state).toBe("NEW");
    expect(waveD.document.members[0]!.owner_principal).toEqual({ issuer: "https://keycloak.primusspark.com/realms/main", subject: "sub-uuid-1" });
    expect(waveD.document.members[1]!.owner_principal).toBeNull();
    expect(waveD.document.identity_supersedes).toHaveLength(1);
    expect(waveD.document.identity_supersedes![0]!.association_id).toBe("assoc-req-digest-1");
    expect(waveDEmpty.document.identity_supersedes).toEqual([]);
    expect(legacy.document).not.toHaveProperty("identity_supersedes");
    gate(waveD);
    gate(waveDEmpty);
  });

  it("S6 Q4: migrating a tuple (alpha_id + alpha_version_id) from ts-unpinned:* (PROVISIONAL) to Portal-pinned (VERIFIED) advances revision cleanly", () => {
    const first = adapt(make()).document;
    const oldTuple = TUPLES[0]!;
    const pinnedAlphaId = "TEST_ONLY:alpha_portal_pinned";
    const pinnedVersionId = "TEST_ONLY:av_pinned_v1";
    const migrated = make(d => {
      d.cut.as_of_ms += 1_000;
      d.cut.recorded_through_ms += 1_000;
      d.cut.facts_through_ms = d.cut.as_of_ms;
      d.cut.source_sequence = "9000962";
      const remapTuple = (t: typeof oldTuple) => t.deployment_id === oldTuple.deployment_id
        ? { ...t, alpha_id: pinnedAlphaId, alpha_version_id: pinnedVersionId }
        : t;
      d.census.tuples = d.census.tuples.map(remapTuple);
      d.census.alpha_version_sources = d.census.alpha_version_sources.map(v => v.tuple.deployment_id === oldTuple.deployment_id
        ? { alpha_version_source: "PORTAL_PINNED", source_confidence: "VERIFIED", tuple: remapTuple(v.tuple) } : v);
      d.census.members = d.census.members.map(m => m.tuple.deployment_id === oldTuple.deployment_id
        ? { ...m, tuple: remapTuple(m.tuple) } : m);
      d.census.stage_transitions = d.census.stage_transitions.map(s => s.alpha_id === oldTuple.alpha_id && s.alpha_version_id === oldTuple.alpha_version_id
        ? { ...s, alpha_id: pinnedAlphaId, alpha_version_id: pinnedVersionId } : s);
      const resources = new Map<string, { kind: typeof d.census.resources[number]["kind"]; id: string }>();
      for (const m of d.census.members) {
        const rows = [["ALPHA", m.tuple.alpha_id], ["ALPHA_VERSION", m.tuple.alpha_version_id], ["PORTFOLIO", m.tuple.portfolio_id],
          ["DEPLOYMENT", m.tuple.deployment_id], ["ACCOUNT", m.tuple.account_id],
          ...(m.binding_ref === null ? [] : [["BINDING", m.binding_ref] as const])] as const;
        for (const [kind, id] of rows) resources.set(accessDigest({ kind, id }), { kind, id });
      }
      d.census.resources = [...resources.values()];
      d.facts = d.facts.map(f => f.tuple.deployment_id === oldTuple.deployment_id
        ? { ...f, tuple: remapTuple(f.tuple), metric: { ...f.metric, source_confidence: "VERIFIED" as const } }
        : f);
      d.source_set_digest = accessDigest(d.census.tuples.map(t => ({ alpha_id: t.alpha_id, alpha_version_id: t.alpha_version_id,
        portfolio_id: t.portfolio_id, deployment_id: t.deployment_id, account_id: t.account_id })));
    });
    const next = adapt(migrated, headOf(first), NOW + 1_000);
    expect(next.state).toBe("NEW");
    expect(next.document.supersedes_revision).toBe(first.revision);
    expect(next.document.source_sequence).toBe("2");
    const pinnedFacts = next.document.facts.filter(f => f.tuple.deployment_id === oldTuple.deployment_id);
    expect(pinnedFacts.every(f => f.tuple.alpha_id === pinnedAlphaId && f.tuple.alpha_version_id === pinnedVersionId && f.metric.source_confidence === "VERIFIED")).toBe(true);
    expect(next.publication.authority.resources).toContainEqual({ kind: "ALPHA", id: pinnedAlphaId });
    expect(next.publication.authority.resources).toContainEqual({ kind: "ALPHA_VERSION", id: pinnedVersionId });
    expect(gate(next, NOW + 1_000).document.revision).toBe(next.document.revision);
  });

  it("the sample already is a mixed census (3 UNAVAILABLE kinds per alpha); a fully faulted alpha leaves peers byte-identical and the gate accepts", () => {
    const healthy = adapt(make()).document;
    expect(healthy.facts.filter(f => f.metric.availability === "UNAVAILABLE")).toHaveLength(30);
    const victim = TUPLES[3]!;
    const faulted = adapt(make(d => { d.facts = d.facts.map(f => f.tuple.deployment_id === victim.deployment_id ? unavailable(f) : f); }));
    gate(faulted);
    const peers = (doc: ManagerModelDocument) => doc.facts.filter(f => f.tuple.deployment_id !== victim.deployment_id);
    expect(accessDigest(peers(faulted.document))).toBe(accessDigest(peers(healthy)));
    const own = faulted.document.facts.filter(f => f.tuple.deployment_id === victim.deployment_id);
    expect(own).toHaveLength(12);
    expect(own.every(f => f.metric.availability === "UNAVAILABLE" && f.metric.value === null && f.metric.reason_code !== null)).toBe(true);
    expect(faulted.document.members).toHaveLength(10);
  });

  it("zero INTERNAL_TRANSFER facts is valid; a complete, balanced, crossed pair is accepted by the adapter and the gate", () => {
    expect(sampleBody().document.facts.some(f => f.classification === "INTERNAL_TRANSFER")).toBe(false);
    const portfolios = [...new Set(TUPLES.map(t => t.portfolio_id))];
    const [x, y] = [TUPLES.find(t => t.portfolio_id === portfolios[0])!, TUPLES.find(t => t.portfolio_id === portfolios[1])!];
    const template = sampleBody().document.facts.find(f => f.kind === "net_pnl" && f.tuple.deployment_id === x.deployment_id)!;
    const leg = (t: typeof x, other: typeof x, value: string, id: string): WireFact => ({ ...template, fact_id: id, tuple: t, economic_account_ref: t.account_id,
      ownership_partition_ref: `pm-instance:${t.deployment_id}`, kind: "net_economic_assignments", classification: "INTERNAL_TRANSFER", transfer_pair_ref: "TEST_ONLY:pair-1",
      counterpart_portfolio_id: other.portfolio_id, metric: { ...template.metric, value } });
    gate(adapt(make(d => { d.facts.push(leg(x, y, "5", "TEST_ONLY:leg-a"), leg(y, x, "-5", "TEST_ONLY:leg-b")); })));
  });
});

describe("refusals (previous head keeps serving)", () => {
  const refuses = (code: string, body: ManagerPublicationBody, head: ManagerModelHead | null = null, at = NOW) =>
    expect(codeOf(() => adapt(body, head, at))).toBe(code);
  it("workspace, profile, environment and each seal are compared, never copied", () => {
    refuses("MANAGER_PUBLICATION_SCOPE_MISMATCH", make(d => { d.workspace_id = "OTHER"; }));
    refuses("MANAGER_PUBLICATION_SCOPE_MISMATCH", make(d => { d.profile_id = "PAPER_BINANCE_USDM"; }));
    refuses("MANAGER_PUBLICATION_SCOPE_MISMATCH", make(d => { d.environment = "sandbox"; }));
    refuses("MANAGER_PUBLICATION_SEAL_MISMATCH", make(d => { d.seals.catalogue_sha256 = "9".repeat(64); }));
    refuses("MANAGER_PUBLICATION_SEAL_MISMATCH", make(d => { d.seals.profile_sha256 = "9".repeat(64); }));
    refuses("MANAGER_PUBLICATION_SEAL_MISMATCH", make(d => { d.seals.field_policy_sha256 = "9".repeat(64); }));
  });
  it("coverage and document quality must be COMPLETE_FOR_DATASET_WINDOW and COMPLETE + FRESH", () => {
    refuses("MANAGER_PUBLICATION_NOT_QUALIFIED", make(d => { d.population_coverage = "PARTIAL"; }));
    refuses("MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH", make(d => { d.quality = { completeness: "PARTIAL", freshness: "FRESH", reasons: [] }; }));
    refuses("MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH", make(d => { d.quality = { completeness: "COMPLETE", freshness: "STALE", reasons: [] }; }));
  });
  it("digest bindings: page fields, cut token, recomputed digest, source_set_digest", () => {
    const D = "sha256:" + "d".repeat(64);
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", make(() => undefined, { page: p => { p.page_digest = D; } }));
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", make(() => undefined, { page: p => { p.publication_revision = D; } }));
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", make(() => undefined, { page: p => { p.page_digest = D; p.document_digest = D; p.publication_revision = D; } }));
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", make(() => undefined, { page: p => { p.cut_token.as_of_ms -= 1; } }));
    refuses("MANAGER_PUBLICATION_DIGEST_BINDING_INVALID", make(d => { d.source_set_digest = D; }));
  });
  it("cut must not be in the future or older than the age bound", () => {
    refuses("MANAGER_PUBLICATION_CUT_INVALID", make(() => undefined), null, sampleBody().document.cut.as_of_ms - 1);
    refuses("MANAGER_PUBLICATION_CUT_INVALID", make(() => undefined), null, sampleBody().document.cut.as_of_ms + 3_600_001);
  });
  it("census: duplicate tuple, member/tuple mismatch, extra and missing resources, fact for an unpublished tuple", () => {
    const C = "MANAGER_PUBLICATION_CENSUS_INVALID";
    refuses(C, make(d => { d.census.tuples.push({ ...d.census.tuples[0]! }); }));
    refuses(C, make(d => { d.census.members.pop(); }));
    refuses(C, make(d => { d.census.resources.push({ kind: "USER", id: "TEST_ONLY:extra" }); }));
    refuses(C, make(d => { d.census.resources = d.census.resources.filter(r => r.kind !== "ALPHA_VERSION"); }));
    refuses(C, make(d => { d.census.resources = d.census.resources.filter(r => r.kind !== "BINDING"); }));
    refuses(C, make(d => { d.facts.push({ ...d.facts[0]!, fact_id: "TEST_ONLY:x", kind: "net_pnl", tuple: { ...d.facts[0]!.tuple, account_id: "TEST_ONLY:unknown" } }); }));
  });
  it("trap T2: two snapshot facts for one (partition, kind, account, ownership) are refused, identical or not", () => {
    const nav = (d: ManagerPublicationBody["document"]) => d.facts.find(f => f.kind === "current_nav")!;
    refuses("MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT", make(d => { d.facts.push({ ...nav(d), fact_id: "TEST_ONLY:dup" }); }));
    refuses("MANAGER_PUBLICATION_TRAP_DUPLICATE_SNAPSHOT", make(d => { d.facts.push({ ...nav(d), fact_id: "TEST_ONLY:dup", effective_at_ms: nav(d).effective_at_ms - 1 }); }));
  });
  it("trap T1: lone leg, wrong counterpart, unequal time, non-zero sum, unavailable leg and a missing pair ref are refused", () => {
    const T1 = "MANAGER_PUBLICATION_TRAP_TRANSFER_PAIR";
    const pf = [...new Set(TUPLES.map(t => t.portfolio_id))];
    const x = TUPLES.find(t => t.portfolio_id === pf[0])!, y = TUPLES.find(t => t.portfolio_id === pf[1])!;
    const leg = (d: ManagerPublicationBody["document"], t: typeof x, other: string, value: string | null, extra: Partial<WireFact> = {}): WireFact => {
      const tpl = d.facts.find(f => f.kind === "net_pnl" && f.tuple.deployment_id === t.deployment_id)!;
      return { ...tpl, fact_id: `TEST_ONLY:leg:${t.deployment_id}`, kind: "net_economic_assignments", classification: "INTERNAL_TRANSFER", transfer_pair_ref: "TEST_ONLY:pair-1",
        counterpart_portfolio_id: other, metric: value === null ? unavailable(tpl).metric : { ...tpl.metric, value }, ...extra };
    };
    refuses(T1, make(d => { d.facts.push(leg(d, x, y.portfolio_id, "5")); }));
    refuses(T1, make(d => { d.facts.push(leg(d, x, y.portfolio_id, "5"), leg(d, y, "TEST_ONLY:wrong", "-5")); }));
    refuses(T1, make(d => { d.facts.push(leg(d, x, y.portfolio_id, "5"), leg(d, y, x.portfolio_id, "-5", { effective_at_ms: 1 })); }));
    refuses(T1, make(d => { d.facts.push(leg(d, x, y.portfolio_id, "5"), leg(d, y, x.portfolio_id, "-4")); }));
    refuses(T1, make(d => { d.facts.push(leg(d, x, y.portfolio_id, "5"), leg(d, y, x.portfolio_id, null)); }));
    refuses(T1, make(d => { d.facts.push(leg(d, x, y.portfolio_id, "5", { transfer_pair_ref: null }), leg(d, y, x.portfolio_id, "-5")); }));
  });
  it("a census tuple without any fact is refused", () => {
    refuses("MANAGER_PUBLICATION_FACT_CENSUS_INCOMPLETE", make(d => { d.facts = d.facts.filter(f => f.tuple.deployment_id !== TUPLES[2]!.deployment_id); }));
  });
  it("an unusable context is refused before any mapping", () => {
    expect(codeOf(() => adaptManagerPublication(make(), { ...context, seals: { ...SEALS, profile_sha256: "short" } }, null, NOW))).toBe("MANAGER_PUBLICATION_CONTEXT_INVALID");
  });
});

describe("carrier (default OFF, double read, no wiring)", () => {
  const available = (data: ManagerPublicationBody): EdgeManagerPublicationOutcome => ({ kind: "AVAILABLE", data, wire_bytes: 1,
    body_sha256: sha("x"), meta: { profile_id: SCOPE.profile_id, catalogue_sha256: `sha256:${SEALS.catalogue_sha256}` } });
  const input = (head: ManagerModelHead | null) => ({ scope: SCOPE, head, maximum_bytes: 8 * 1024 * 1024, maximum_rows: 30_000, signal: new AbortController().signal });
  const make2 = (reads: EdgeManagerPublicationOutcome[], repo: { document: ReturnType<typeof vi.fn> } = { document: vi.fn(async () => null) }) => {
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
    const a = make(), b = make(d => { d.cut.observed_at_ms -= 1; });
    // observed_at_ms is excluded from the digest, so b's recomputed digest equals a's
    expect(b.page.document_digest).toBe(a.page.document_digest);
    const { source, publication } = make2([available(a), available(b)]);
    const delivery = await source.read(input(null));
    expect(delivery).not.toBeNull();
    gate(delivery as never);
    const request = { ...SCOPE, binding: delivery!.publication.authority.binding };
    expect(await publication(request as never, new AbortController().signal)).toEqual(delivery!.publication);
    expect(await publication({ ...request, binding: { ...request.binding, source_revision: "TEST_ONLY:other" } } as never, new AbortController().signal)).toBeNull();
  });

  it("a revision change between the two reads is not delivered", async () => {
    const other = make(d => { d.cut.source_sequence = "9000961"; });
    const { source } = make2([available(make()), available(other)]);
    await expect(source.read(input(null))).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_READ_UNSTABLE" });
  });

  it("a stored head with the same revision loads the stored document and returns it unchanged", async () => {
    const first = adapt(make()).document;
    const repo = { document: vi.fn(async () => structuredClone(first)) };
    const { source } = make2([available(make())], repo);
    const delivery = await source.read(input(headOf(first)));
    expect(repo.document).toHaveBeenCalledWith(SCOPE.workspace_id, SCOPE.environment, SCOPE.profile_id, first.revision);
    expect(delivery!.document).toEqual(first);
  });

  it("Edge problems, unavailable reasons and absent grants are typed refusals, never a delivery; recheck needs the same revision; acknowledge is a no-op", async () => {
    await expect(make2([{ kind: "EDGE_UNAVAILABLE", status: 503, reason_code: "PUBLICATION_SIZE_BOUND" }]).source.read(input(null)))
      .rejects.toMatchObject({ code: "MANAGER_PUBLICATION_SOURCE_REFUSED", detail: "PUBLICATION_SIZE_BOUND" });
    await expect(make2([{ kind: "EDGE_PROBLEM", status: 503, code: "N21_SHARED_ADMISSION_UNAVAILABLE" }]).source.read(input(null)))
      .rejects.toMatchObject({ detail: "N21_SHARED_ADMISSION_UNAVAILABLE" });
    await expect(make2([{ kind: "DENIED", reason: "PUBLICATION_AUTHORITY_NOT_GRANTED" }]).source.read(input(null))).rejects.toMatchObject({ detail: "PUBLICATION_AUTHORITY_NOT_GRANTED" });
    const doc = adapt(make()).document;
    const ok = make2([available(make())]);
    await expect(ok.source.recheck({ scope: SCOPE, document: doc, publication: {} as never, signal: new AbortController().signal })).resolves.toEqual({});
    const moved = make2([available(make(d => { d.cut.source_sequence = "9000961"; }))]);
    await expect(moved.source.recheck({ scope: SCOPE, document: doc, publication: {} as never, signal: new AbortController().signal })).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_READ_UNSTABLE" });
    await expect(ok.source.acknowledge({} as never, new AbortController().signal)).resolves.toBeUndefined();
  });

  it("the adapter refusal propagates and the document bound is enforced", async () => {
    const { source } = make2([available(make(d => { d.quality = { completeness: "PARTIAL", freshness: "FRESH", reasons: [] }; }))]);
    await expect(source.read(input(null))).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_QUALITY_NOT_COMPLETE_FRESH" });
    const big = make2([available(make())]);
    await expect(big.source.read({ ...input(null), maximum_rows: 5 })).rejects.toMatchObject({ code: "MANAGER_PUBLICATION_DOCUMENT_BOUND" });
  });
});
