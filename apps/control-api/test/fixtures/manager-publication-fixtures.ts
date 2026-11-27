/**
 * Fixtures for the S6 Manager publication adapter, built on TS's REAL sample page (ts-sample-publication-page-20261127.json:
 * 10 tuples, 120 facts, produced by the TS producer from its TEST_ONLY fixture; real id shapes, placeholder values, qualification
 * TEST_ONLY). The pristine sample is never edited: `make()` clones it, applies a mutation, and re-derives the digest fields so a test
 * can reach each Core refusal; `keepTestOnly` leaves the qualification as TS sent it.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { accessDigest } from "../../src/execution-v2/access-digest";
import { managerPublicationBody, managerPublicationDocumentDigest, type ManagerPublicationBody } from "../../src/execution-v2/edge-manager-publication-contract";

const bytes = readFileSync(resolve(__dirname, "ts-sample-publication-page-20261127.json"));
export const SAMPLE_FILE_SHA256 = createHash("sha256").update(bytes).digest("hex");
export const SAMPLE_DOCUMENT_DIGEST = "sha256:88923fe7a987adaee30c8b82f62efb5b5814c7ad4919b1b4b9322795943027de";
export const sampleBody = (): ManagerPublicationBody => managerPublicationBody.parse(JSON.parse(bytes.toString("utf8")));
export const sampleBytes = (): Buffer => Buffer.from(bytes);

const base = sampleBody();
export const TUPLES = base.document.census.tuples;
export const SCOPE = { workspace_id: base.document.workspace_id, environment: base.document.environment, profile_id: base.document.profile_id };
export const SEALS = { ...base.document.seals };
export const NOW = base.document.cut.as_of_ms + 90_000;
export type WireFact = ManagerPublicationBody["document"]["facts"][number];

/** Re-derive page digests (and the cut token) after a mutation of the document. */
export function rederive(body: ManagerPublicationBody): ManagerPublicationBody {
  const d = body.document, digest = managerPublicationDocumentDigest(d);
  body.page = { ...body.page, page_digest: digest, document_digest: digest, publication_revision: digest,
    cut_token: { as_of_ms: d.cut.as_of_ms, source_sequence: d.cut.source_sequence, source_set_digest: d.source_set_digest, source_rows_digest: d.source_rows_digest } };
  return body;
}
export function make(mutate: (d: ManagerPublicationBody["document"]) => void = () => undefined,
  options: { keepTestOnly?: boolean; page?: (p: ManagerPublicationBody["page"]) => void } = {}): ManagerPublicationBody {
  const body = sampleBody(), d = body.document;
  if (!options.keepTestOnly) {
    d.qualification = "SOURCE_VERIFIED";
    for (const l of [d.census.strategy_lineage, d.census.binding_lineage, d.census.current_linkage]) if (l) l.qualification = "SOURCE_VERIFIED";
  }
  mutate(d);
  rederive(body);
  options.page?.(body.page);
  return body;
}
export const tupleKeyOf = (t: object) => accessDigest(t);
export const factsOf = (d: ManagerPublicationBody["document"], tuple: (typeof TUPLES)[number]) =>
  d.facts.filter(f => f.tuple.deployment_id === tuple.deployment_id);
export function unavailable(fact: WireFact, reason = "SOURCE_STALE"): WireFact {
  return { ...fact, metric: { ...fact.metric, value: null, availability: "UNAVAILABLE", reason_code: reason,
    quality: { completeness: "UNRESOLVED", freshness: "UNKNOWN", reasons: [reason] } } };
}
