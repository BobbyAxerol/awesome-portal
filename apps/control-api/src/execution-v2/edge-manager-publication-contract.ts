import { z } from "zod";
import { accessDigest } from "./access-digest";
import { accessResource } from "./access.contract";
import { executionEnvironment, financialStage, utcMilliseconds, opaqueRevision } from "./foundation.contract";
import { managerFact, managerIdentitySupersede, managerMember, managerQuality, managerTuple } from "./manager-model.contract";
import { currentReadLinkage, readBindingLineage, readStrategyLineage } from "./read-publication";

/**
 * Strict mirror of the TS Manager publication as the Edge extension route would carry it:
 * `GET /internal/v2/manager/publication` (no query). Pure module: no I/O, no environment, no Nest decorator.
 *
 * SOURCE-DARK, DEFAULT OFF. Nothing registers this; the only consumer is `EdgeManagerReadClient.publication()`
 * (granted explicitly) and `manager-publication-adapter.ts`.
 *
 * FROZEN by EDGE_TS_ANSWERS_CORE_S6_QUESTIONS_20261127 and checked against ts_sample_publication_page.json (10 tuples, 120 facts,
 * sha256 7ef8cba6...; its document_digest is recomputed by Core in `managerPublicationDocumentDigest`). The sample contradicts answer 7:
 * its lineages DO carry qualification / revision / provenance_ref, so Core's own read-publication lineage shapes are kept.
 *
 * Edge side FROZEN 2026-11-27 (EDGE_TS_REPLY_TO_CORE_CERTIFICATION_REQUESTS item 1). Sources (ELP2-10): TS_MANAGER_PUBLICATION_PRODUCER_DESIGN s10.3 + amendments, EDGE_CARRIER design Revision 4,
 * CORE_ANSWERS_TO_TS_A1_S1S2. No TS or Edge sample publication DOCUMENT exists yet (only access-digest vectors),
 * so every LAYOUT choice below that the designs do not pin literally is listed in
 * CORE_S6_OPEN_QUESTIONS_20261127.md (Q-numbers in the comments). A change there is a change of THIS file only.
 */
export const EDGE_MANAGER_PUBLICATION_PATH = "/internal/v2/manager/publication";
export const EDGE_MANAGER_PUBLICATION_SCHEMA = "trading-system.manager-publication.v1";
/** TS/Edge wire cap (D5): 768 KiB. Core's client cap lives between this and 1 MiB (Core answer, Revision 3 addendum). */
export const EDGE_MANAGER_PUBLICATION_WIRE_BYTES = 786_432;
export const EDGE_MANAGER_PUBLICATION_MAXIMUM_RESPONSE_BYTES = 1_048_576;

/** Edge/TS typed problems on this route. Closed set: anything else is unverified (fail closed). */
export const EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS = Object.freeze({
  MANAGER_PUBLICATION_QUERY_INVALID: 400,
  MANAGER_PUBLICATION_RESPONSE_TOO_LARGE: 502,
  MANAGER_V2_SOURCE_RESPONSE_TOO_LARGE: 413,
  MANAGER_V2_SOURCE_CONTRACT_REJECTED: 502,
  MANAGER_V2_RESPONSE_LIMIT_EXCEEDED: 502,
  MANAGER_V2_RESPONSE_SERIALIZATION_FAILED: 502,
  MANAGER_EXTENSION_UNEXPECTED_PAYLOAD: 502,
  MANAGER_V2_SOURCE_UNAVAILABLE: 503,
  MANAGER_V2_SOURCE_DB_IDENTITY_MISMATCH: 502,
  MANAGER_EXTENSION_READ_DISABLED: 503,
  N21_SHARED_CONCURRENCY_EXHAUSTED: 503,
  N21_SHARED_RATE_BUDGET_EXHAUSTED: 503,
  N21_SHARED_ADMISSION_UNAVAILABLE: 503,
  // Edge relays the TS-declared refusals as reason_code (below); both shapes are accepted (answer 3).
  PUBLICATION_SIZE_BOUND: 503,
  PUBLICATION_NOT_QUALIFIED: 503,
} as const);
export type EdgeManagerPublicationProblemCode = keyof typeof EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS;
/** 503 unavailable envelope (not `{error}`): v1 relays only the reason code, never tuple_count/fact_count/bytes. */
export const EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS = ["PUBLICATION_SIZE_BOUND", "PUBLICATION_NOT_QUALIFIED",
  "PUBLICATION_SOURCE_ROUTE_ABSENT"] as const;
export type EdgeManagerPublicationUnavailableReason = (typeof EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS)[number];

const text = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$(?![\s\S])/);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$(?![\s\S])/);
const profileId = z.string().regex(/^[A-Z0-9_]{3,128}$/);
const counter = z.string().regex(/^(?:0|[1-9]\d{0,18})$(?![\s\S])/);

export const edgeManagerPublicationProblemSchema = z.object({
  error: z.object({
    code: z.enum(Object.keys(EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS) as [EdgeManagerPublicationProblemCode, ...EdgeManagerPublicationProblemCode[]]),
    message: z.string().min(1).max(512),
    // MANAGER_V2_SOURCE_DB_IDENTITY_MISMATCH only (main.rs:2805-2814). Parsed to stay strict, never surfaced: database names do not leave the decoder.
    reason: z.string().min(1).max(512).optional(),
    pinned_database_name: z.string().min(1).max(256).optional(),
    observed_database_name: z.string().min(1).max(256).optional(),
  }).strict().refine(e => e.code === "MANAGER_V2_SOURCE_DB_IDENTITY_MISMATCH" ||
    (e.reason === undefined && e.pinned_database_name === undefined && e.observed_database_name === undefined), "UNEXPECTED_DETAIL"),
}).strict();
export const edgeManagerPublicationUnavailableSchema = z.union([
  z.object({
    authority: z.literal("EXECUTION_CELL"),
    profile_id: profileId,
    availability: z.literal("UNAVAILABLE"),
    reason_code: z.enum(EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS),
  }).strict(),
  z.object({
    profile_id: profileId,
    reason_code: z.enum(EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS),
  }).strict(),
]);

export const publicationLineageResource = accessResource;
/** `census.alpha_version_sources[]` (answer 6): one entry per tuple; UNPINNED rows carry source_confidence PROVISIONAL. */
export const publicationAlphaVersionSource = z.object({
  alpha_version_source: z.enum(["PORTAL_PINNED", "UNPINNED"]),
  source_confidence: z.enum(["VERIFIED", "PROVISIONAL", "UNKNOWN"]),
  tuple: managerTuple,
}).strict();
/** TS stamps source_revision on transitions after the digest (excluded from it); Core overwrites it with the revision. */
export const publicationStageTransition = z.object({
  alpha_id: text, alpha_version_id: text, portfolio_id: text, environment: executionEnvironment, stage: financialStage,
  entered_at_ms: utcMilliseconds, exited_at_ms: utcMilliseconds.nullable(), source_revision: opaqueRevision.optional(),
}).strict();
export const publicationCensus = z.object({
  tuples: z.array(managerTuple).max(2000),
  alpha_version_sources: z.array(publicationAlphaVersionSource).max(2000),
  resources: z.array(accessResource).max(2000),
  strategy_lineage: readStrategyLineage.nullable(),
  binding_lineage: readBindingLineage.nullable(),
  current_linkage: currentReadLinkage.nullable(),
  members: z.array(managerMember).max(10_000),
  stage_transitions: z.array(publicationStageTransition).max(10_000),
  /** Wave D (`document.py:254`): TS places identity_supersedes inside `document.census` and hashes it into `document_digest` when enabled. */
  identity_supersedes: z.array(managerIdentitySupersede).max(10_000).optional(),
}).strict();

const bareSeal = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
export const managerPublicationDocument = z.object({
  schema_version: z.literal(EDGE_MANAGER_PUBLICATION_SCHEMA),
  dataset_id: z.literal("alpha_fleet_overview"),
  workspace_id: text,
  environment: executionEnvironment,
  profile_id: profileId,
  seals: z.object({ catalogue_sha256: bareSeal, profile_sha256: bareSeal, field_policy_sha256: bareSeal }).strict(),
  qualification: z.enum(["SOURCE_VERIFIED", "TEST_ONLY"]),
  population_coverage: z.enum(["COMPLETE_FOR_DATASET_WINDOW", "PARTIAL"]),
  census: publicationCensus,
  facts: z.array(managerFact).max(20_000),
  quality: managerQuality,
  cut: z.object({ as_of_ms: utcMilliseconds, facts_through_ms: utcMilliseconds.nullable(), observed_at_ms: utcMilliseconds,
    recorded_through_ms: utcMilliseconds, source_epoch: text, source_sequence: counter }).strict(),
  source_set_digest: digest,
  source_rows_digest: digest,
  /** TS sends null; Core stamps the real value from the stored head. */
  supersedes_revision: z.null(),
}).strict();
export const managerPublicationPage = z.object({
  page_index: z.literal(0), page_count: z.literal(1), page_digest: digest, document_digest: digest, publication_revision: digest,
  cut_token: z.object({ as_of_ms: utcMilliseconds, source_sequence: counter, source_set_digest: digest, source_rows_digest: digest }).strict(),
}).strict();
/** The TS body, exactly `{document, page}` (answer 10). Kept under this name for the client/adapter. */
export const managerPublicationBody = z.object({ document: managerPublicationDocument, page: managerPublicationPage }).strict();
export type ManagerPublicationDocument = z.infer<typeof managerPublicationDocument>;
export type ManagerPublicationBody = z.infer<typeof managerPublicationBody>;

/**
 * document_digest = sha256(canonical(document minus cut.observed_at_ms and census.stage_transitions[].source_revision)) (answer 9).
 * accessDigest sorts keys by UTF-16 code units, the TS page canonical by code point: identical for ASCII keys (all of them).
 */
export function managerPublicationDocumentDigest(document: ManagerPublicationDocument): string {
  const body = structuredClone(document) as unknown as { cut: Record<string, unknown>; census: { stage_transitions: Array<Record<string, unknown>> } };
  delete body.cut.observed_at_ms;
  for (const t of body.census.stage_transitions) delete t.source_revision;
  return accessDigest(body);
}

/**
 * Edge extension envelope (EDGE_TS_ANSWERS items 1-2): contract_revision, authority, profile_id, availability, freshness,
 * completeness, as_of_ms (the existing extension decoder requires them, lib.rs:378-384) + catalogue_sha256 (prefixed) +
 * schema_version + the TS body under `data`. freshness/completeness are copied from document.quality and as_of_ms from
 * document.cut.as_of_ms: Core checks the copies.
 */
export const EDGE_MANAGER_PUBLICATION_CONTRACT_REVISION = "trading-system.portal-execution.manager-publication.v1";
export const EDGE_MANAGER_PUBLICATION_ENVELOPE_SCHEMA = "trading-system.portal-execution.manager-publication-envelope.v1";
export const edgeManagerPublicationEnvelopeSchema = z.object({
  contract_revision: z.literal(EDGE_MANAGER_PUBLICATION_CONTRACT_REVISION),
  schema_version: z.literal(EDGE_MANAGER_PUBLICATION_ENVELOPE_SCHEMA),
  authority: z.literal("EXECUTION_CELL"),
  profile_id: profileId,
  availability: z.literal("AVAILABLE"),
  freshness: z.enum(["FRESH", "AGING", "DEGRADED", "STALE"]),
  completeness: z.enum(["COMPLETE", "PARTIAL", "POLL_BOUNDED"]),
  as_of_ms: utcMilliseconds,
  catalogue_sha256: digest,
  data: managerPublicationBody,
}).strict().refine(e => e.as_of_ms === e.data.document.cut.as_of_ms && e.freshness === e.data.document.quality.freshness &&
  e.completeness === e.data.document.quality.completeness && e.profile_id === e.data.document.profile_id &&
  e.catalogue_sha256 === `sha256:${e.data.document.seals.catalogue_sha256}`, "ENVELOPE_COPIES_DISAGREE");
export type EdgeManagerPublicationEnvelope = z.infer<typeof edgeManagerPublicationEnvelopeSchema>;

/**
 * Compact private JSON (the pattern of manager-current-publication.ts): refuses empty or oversize bodies, malformed
 * UTF-8, duplicate keys and escaped aliases (the body must equal its own compact re-serialisation). Q8: this also
 * refuses a pretty-printed or differently ordered Edge re-serialisation; if Edge cannot promise compact bytes this
 * check has to move to a canonical re-encode.
 */
export function parsePublicationBody(body: Uint8Array, limit: number): unknown {
  if (body.byteLength === 0 || body.byteLength > limit) throw new Error("PUBLICATION_BODY_BOUND");
  const raw = Buffer.from(body);
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw));
  if (!Buffer.from(JSON.stringify(value), "utf8").equals(raw)) throw new Error("PUBLICATION_BODY_NOT_COMPACT");
  return value;
}
