import { z } from "zod";
import { accessResource } from "./access.contract";
import { executionEnvironment, financialStage, utcMilliseconds, opaqueRevision } from "./foundation.contract";
import { managerFact, managerMember, managerQuality, managerTuple } from "./manager-model.contract";
import { currentReadLinkage, readBindingLineage, readStrategyLineage } from "./read-publication";

/**
 * Strict mirror of the TS Manager publication as the Edge extension route would carry it:
 * `GET /internal/v2/manager/publication` (no query). Pure module: no I/O, no environment, no Nest decorator.
 *
 * SOURCE-DARK, DEFAULT OFF. Nothing registers this; the only consumer is `EdgeManagerReadClient.publication()`
 * (granted explicitly) and `manager-publication-adapter.ts`.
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
  PUBLICATION_SIZE_BOUND: 503,
  PUBLICATION_NOT_QUALIFIED: 503,
} as const);
export type EdgeManagerPublicationProblemCode = keyof typeof EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS;

const text = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$(?![\s\S])/);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$(?![\s\S])/);
/** Q7: the three seal echoes may or may not carry the `sha256:` prefix; compared with the prefix stripped. */
const seal = z.string().regex(/^(?:sha256:)?[a-f0-9]{64}$(?![\s\S])/);
const profileId = z.string().regex(/^[A-Z0-9_]{3,128}$/);
const counter = z.string().regex(/^(?:0|[1-9]\d{0,18})$(?![\s\S])/);

export const edgeManagerPublicationProblemSchema = z.object({
  error: z.object({
    code: z.enum(Object.keys(EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS) as [EdgeManagerPublicationProblemCode, ...EdgeManagerPublicationProblemCode[]]),
    message: z.string().min(1).max(512),
    /** Q3: optional detail fields of PUBLICATION_SIZE_BOUND / PUBLICATION_NOT_QUALIFIED (names taken from TS s10.2 / s8.1). */
    reason: z.string().min(1).max(256).optional(),
    tuple_count: z.number().int().nonnegative().safe().optional(),
    fact_count: z.number().int().nonnegative().safe().optional(),
    bytes: z.number().int().nonnegative().safe().optional(),
  }).strict(),
}).strict();

/** Q4: alpha_version_source rides on each census tuple entry (TS s10.3 says "per tuple"). */
export const publicationCensusTuple = managerTuple.extend({
  alpha_version_source: z.enum(["PORTAL_PINNED", "UNPINNED"]),
}).strict();
/** TS s10.3 member fields. `health` and `source_state` are NOT sent (Q5): the adapter maps them to null. */
export const publicationMember = managerMember.omit({ health: true, source_state: true }).strict();
/** TS sends transitions WITHOUT source_revision; the Core adapter stamps it (Core answer 2). */
export const publicationStageTransition = z.object({
  alpha_id: text, alpha_version_id: text, portfolio_id: text, environment: executionEnvironment, stage: financialStage,
  entered_at_ms: utcMilliseconds, exited_at_ms: utcMilliseconds.nullable(),
}).strict();

export const publicationCensus = z.object({
  tuples: z.array(publicationCensusTuple).max(2000),
  resources: z.array(accessResource).max(2000),
  /** Q6: lineage objects are Core's own read-publication shapes (qualification, revision, provenance_ref, pairs/bindings). */
  strategy_lineage: readStrategyLineage.nullable(),
  binding_lineage: readBindingLineage.nullable(),
  current_linkage: currentReadLinkage.nullable(),
  members: z.array(publicationMember).max(10_000),
  stage_transitions: z.array(publicationStageTransition).max(10_000),
}).strict();

export const managerPublicationDocument = z.object({
  schema_version: z.literal(EDGE_MANAGER_PUBLICATION_SCHEMA),
  dataset: z.literal("alpha_fleet_overview"),
  profile_id: profileId,
  environment: executionEnvironment,
  catalogue_sha256: digest,
  profile_sha256: seal,
  field_policy_sha256: seal,
  qualification: z.enum(["SOURCE_VERIFIED", "TEST_ONLY"]),
  population_coverage: z.enum(["COMPLETE_FOR_DATASET_WINDOW", "PARTIAL"]),
  census: publicationCensus,
  facts: z.array(managerFact).max(20_000),
  quality: managerQuality,
  cut: z.object({
    as_of_ms: utcMilliseconds, recorded_through_ms: utcMilliseconds, facts_through_ms: utcMilliseconds.nullable(),
    /** TS sends it but it is excluded from the digest; Core overwrites it at fetch time. */
    observed_at_ms: utcMilliseconds.optional(),
    source_epoch: text.optional(), source_sequence: counter.optional(),
  }).strict(),
  source_set_digest: digest,
  source_rows_digest: digest,
  publication_revision: opaqueRevision,
  /** Revision 2 item 7: TS sends null; Core stamps the real value from the stored head. */
  supersedes_revision: z.null(),
  page: z.object({
    page_index: z.literal(0), page_count: z.literal(1), page_digest: digest, document_digest: digest,
    cut_token: z.object({ as_of_ms: utcMilliseconds, source_sequence: counter, source_set_digest: digest,
      source_rows_digest: digest }).strict(),
  }).strict(),
}).strict();
export type ManagerPublicationDocument = z.infer<typeof managerPublicationDocument>;

/**
 * Edge-frozen envelope (EDGE_TS_REPLY_TO_CORE_CERTIFICATION_REQUESTS_20261127 item 1): the existing extension envelope shape
 * (contract_revision, authority EXECUTION_CELL, profile_id, availability) + catalogue_sha256 + schema
 * trading-system.manager-publication.v1 + the TS document verbatim. Q1: the VALUE of contract_revision and the NAME of the
 * schema key (`schema_version` assumed) are not stated; `data` as the document key is assumed (Q2).
 */
export const edgeManagerPublicationEnvelopeSchema = z.object({
  contract_revision: z.string().min(1).max(256),
  authority: z.literal("EXECUTION_CELL"),
  profile_id: profileId,
  availability: z.literal("AVAILABLE"),
  catalogue_sha256: digest,
  schema_version: z.literal(EDGE_MANAGER_PUBLICATION_SCHEMA),
  data: managerPublicationDocument,
}).strict();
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
