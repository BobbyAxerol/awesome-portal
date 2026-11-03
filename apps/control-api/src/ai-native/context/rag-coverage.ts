/**
 * S11-C1 (A: §4.1, CA-16) · the RAG coverage registry and its three
 * measurements, pure.
 *
 * One row per V11 §12.6 group (the twelve A: §4.1 families): the gateway
 * tools that read it and the operations each one calls, the typed state of
 * every family the group cannot read (`NOT_PUBLISHED` placeholder,
 * `NOT_UNDERSTOOD` semantics pending, `PROTECTED_PRODUCER` no in-process
 * entry without a Portal user or no reader route, `COMMAND_NOT_A_READ` a
 * command a reader never calls, `DEPRECATED`), the provenance every read
 * receipt carries, the cutoff / exposure policy, the ACL (the tool's pin
 * scope plus workspace membership) and the pagination rule (a page is never
 * the whole history: `complete` / `truncated` / `continuation`).
 *
 * The three measurements stay apart (A: §4.1):
 * - catalog coverage: manifest fields with a consumer state (the S2 count);
 * - retrieval coverage: manifest fields a gateway tool can read in-process,
 *   per group, every other field carrying one typed state;
 * - prompt coverage: per task kind, the groups its tool subset reaches (the
 *   compiled prompt carries pinned ids only; values enter through tool
 *   results, untrusted).
 * `packages/contracts/ai-native/evals/rag-coverage.v1.json` is generated from
 * it (`S11_WRITE_RAG_COVERAGE=1 npx vitest run test/ai-native-s11-c1.spec.ts`)
 * and checked by the same spec.
 *
 * What it never does: call a reader, read a protected table, count a field
 * twice, or call a top-k page complete.
 */

import { sha256Digest } from "./canonical";

export type RagGroup =
  | "alpha_source_version" | "runtime_capabilities" | "data_requested_spec" | "run_library_progress" | "evidence_claims" | "split_folds"
  | "search_trials" | "freeze_selection" | "execution_replay_native" | "series_episodes" | "compare_lineage" | "reports_artifacts_metadata";

export const RAG_GROUPS: readonly RagGroup[] = Object.freeze([
  "alpha_source_version", "runtime_capabilities", "data_requested_spec", "run_library_progress", "evidence_claims", "split_folds",
  "search_trials", "freeze_selection", "execution_replay_native", "series_episodes", "compare_lineage", "reports_artifacts_metadata",
]);

/** The typed states of a field no in-process tool reads (A: §4.1 "explicit typed state"). */
export type RagTypedState = "NOT_PUBLISHED" | "NOT_UNDERSTOOD" | "PROTECTED_PRODUCER" | "COMMAND_NOT_A_READ" | "DEPRECATED";

/** Research read tools → the operations their executors call (read-tools-1/2/3.ts, readers/replay.ts, readers/run-progress.ts). */
export const RAG_TOOL_OPERATIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "research.read_alpha": ["researchAlphaRegistryListV1"],
  "research.read_capabilities": ["researchJourneyGetV1", "researchEngineAtlasGetV1"],
  "research.read_run_spec": ["researchRunRequestedSpecGetV1"],
  "research.list_runs": ["researchRunLibraryListV1"],
  "research.read_evidence": ["researchEvidenceHubGetV1"],
  "research.read_evidence_bundle": ["researchEvidenceHubGetV1", "researchCurrentSourceEvidenceGetV1"],
  "research.read_split": ["researchSplitDetailGetV1", "researchCurrentSourceSplitGetV1"],
  "research.read_search": ["researchSearchDetailGetV1", "researchCurrentSourceSearchGetV1"],
  "research.read_freeze": ["researchFreezeDetailGetV1", "researchCurrentSourceFreezeGetV1"],
  "research.read_replay": ["researchReplayDetailGetV1", "researchCurrentSourceReplayGetV1", "researchCurrentSourceReplayTransitionsGetV1",
    "researchCurrentSourceReplayChildAuditGetV1", "researchWindowObservationsGetV1", "researchNativeExecutionRecordsGetV1",
    "researchWindowAnalyticsGetV1", "researchWindowCompareGetV1", "researchChildAuditCompanionGetV1", "researchFixedReplayObservationsGetV1"],
  "research.read_series": ["researchEvidenceSeriesGetV1", "researchCurrentSourceEvidenceSeriesGetV1"],
  "research.read_compare": ["researchCompareGetV1"],
  "research.read_lineage": ["researchAttemptLineageGetV1"],
  "research.read_report": ["researchReportDetailGetV1"],
  "research.read_release_candidate": ["researchReleaseCandidateComposeGetV1", "researchReleaseCandidatePackGetV1"],
  "research.read_run_progress": ["researchProgressConsoleGetV1", "researchRunLibrarySparklineV1"],
});

/**
 * A3-C (C6, A3 §8.4): where a tool's result moves an upstream path (its reader view), as `[result prefix, upstream prefix]`
 * pairs, first match wins. A runtime field count compares a result's paths with the manifest only after this rebase:
 * `research.read_alpha` writes the registry page as `registry` and its entries as rows under `registry_entries` (`entries`
 * before S12-P30); `research.read_run_spec` writes the identity fields under `identity`. Every other tool keeps the
 * upstream paths (its receipt envelope keys are not manifest fields).
 */
export const RAG_TOOL_VIEW_PATHS: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>> = Object.freeze({
  "research.read_alpha": [["$.registry_entries", "$.entries"], ["$.registry", "$"]],
  "research.read_run_spec": [["$.identity", "$"]],
});

/** A3-C (C6): a tool result's path as the upstream path it stands for (`RAG_TOOL_VIEW_PATHS`); unchanged when no prefix matches. */
export function upstreamPathOf(tool: string, path: string): string {
  for (const [from, to] of RAG_TOOL_VIEW_PATHS[tool] ?? []) {
    if (path === from || path.startsWith(`${from}.`) || path.startsWith(`${from}[`)) return `${to}${path.slice(from.length)}`;
  }
  return path;
}

/**
 * Operations of the manifest a tool does not read in-process, each with its typed state and basis. A tool may name an
 * operation that is still PROTECTED_PRODUCER (its executor answers `NOT_AVAILABLE_IN_PROCESS` or a bounded summary, BR-20).
 */
export const RAG_OPERATION_STATES: Readonly<Record<string, { state: RagTypedState; basis: string }>> = Object.freeze({
  researchEngineAtlasGetV1: { state: "PROTECTED_PRODUCER", basis: "BR-20: research.read_capabilities reads foundation.atlas as the person and hands a summary; route, mode and claim facts are not handed" },
  researchProgressGetV1: { state: "PROTECTED_PRODUCER", basis: "BR-20: progress.read needs a Portal user; the console and sparkline are read" },
  researchProgressStreamV1: { state: "PROTECTED_PRODUCER", basis: "SSE of progress.service (Portal user); no in-process stream entry" },
  researchLinkedFinalAuditGetV1: { state: "PROTECTED_PRODUCER", basis: "BR-20: final_audit.read needs a Portal user" },
  researchPreflightGetV1: { state: "PROTECTED_PRODUCER", basis: "preflight.service takes a Portal user (BR-64)" },
  researchDatasetCatalogGetV1: { state: "PROTECTED_PRODUCER", basis: "dataset-catalog.client: an HTTP proxy, no in-process service (BR-64)" },
  researchDatasetCatalogGetV2: { state: "PROTECTED_PRODUCER", basis: "dataset-index.client: an HTTP proxy, no in-process service (BR-64)" },
  researchDatasetSymbolsGetV1: { state: "PROTECTED_PRODUCER", basis: "dataset-index.client: an HTTP proxy, no in-process service (BR-64)" },
  researchDatasetBarMetadataGetV1: { state: "PROTECTED_PRODUCER", basis: "dataset-index.client: an HTTP proxy, no in-process service (BR-64)" },
  researchDeclarationEstimatePostV1: { state: "PROTECTED_PRODUCER", basis: "dataset-index.client: an HTTP proxy, no in-process service (BR-64)" },
  researchRunSetupOptionsGetV1: { state: "PROTECTED_PRODUCER", basis: "BR-65: controller-private composition in run-setup.controller" },
  researchRunVersionOptionsGetV1: { state: "PROTECTED_PRODUCER", basis: "BR-65: controller-private composition in run-setup.controller" },
  researchRunWindowSuggestionPostV1: { state: "PROTECTED_PRODUCER", basis: "BR-65: controller-private composition in run-setup.controller" },
  researchAlphaVersionPublicationGetV1: { state: "PROTECTED_PRODUCER", basis: "release-candidate-publication.service takes a Portal user" },
  researchReleaseCandidatePublicationGetV1: { state: "PROTECTED_PRODUCER", basis: "release-candidate-publication.service takes a Portal user" },
  researchReportExportStatusGetV1: { state: "PROTECTED_PRODUCER", basis: "follows researchReportExportCreateV1, a user command readers never call" },
  researchReportExportDownloadGetV1: { state: "PROTECTED_PRODUCER", basis: "binary export of a user command; no reader" },
  researchAlphaImportParseV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list (BR-52)" },
  researchAlphaImportGatesV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list (BR-52)" },
  researchAlphaImportRegisterV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchAlphaActivateV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchFreezeVerifyPostV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchReportExportCreateV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchReleaseCandidateDraftPatchV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchReleaseCandidateLocalSealCreateV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchReleaseCandidatePublishV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchCurrentSourceWhatIfEvaluatePostV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list (a what-if evaluation computes; readers never ask)" },
  researchLinkedFinalAuditCreateV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchProgressCancelV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchRunCreateV1: { state: "COMMAND_NOT_A_READ", basis: "runs are created only through plan, approval and admission" },
  researchP04DeltaBindingInstallV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  researchPreflightCreateV1: { state: "COMMAND_NOT_A_READ", basis: "S2 never list" },
  // A3 U-R2: researchReportDetailGetV1 is read again by research.read_report, through the side-effect-free readStored (BR-21 closed).
});

export type RagCutoffPolicy = "RUN_EXPOSURE_LEDGER" | "NOT_TIME_INDEXED";
export type RagPagination = "SECTION_CONTINUATION" | "ROW_CONTINUATION" | "CURSOR_PAGES" | "SINGLE_DOCUMENT";

export interface RagGroupCoverage {
  group: RagGroup;
  /** The A: §4.1 family name. */
  label: string;
  tools: readonly string[];
  /** Families the source does not publish, by manifest placeholder id. */
  not_published: readonly { field_id: string; gap_ref: string }[];
  /** Provenance every read receipt of the group carries (`readers/receipt.ts`). */
  provenance: readonly string[];
  cutoff: RagCutoffPolicy;
  /** The tool pin scope kinds (plus workspace membership, always). */
  acl: readonly ("RUN" | "ALPHA" | "WORKSPACE" | "DRAFT")[];
  pagination: RagPagination;
  /** Diagnostic cases (`diagnostic-retrieval.v1.json`) that read this group. */
  diagnostics: readonly string[];
}

const RECEIPT_PROVENANCE = Object.freeze(["operation_id", "group", "source_kind", "ref.run_id", "ref.revision", "ref.etag", "read_at_utc_ms", "complete", "truncated", "absence"]);

export const RAG_GROUP_COVERAGE: readonly RagGroupCoverage[] = Object.freeze([
  { group: "alpha_source_version", label: "source / version / parameters", tools: ["research.read_alpha", "draft.read"],
    not_published: [{ field_id: "alpha_source_version.authorized_source_bytes_read.NOT_PUBLISHED", gap_ref: "GAP-A2-09" }],
    provenance: RECEIPT_PROVENANCE, cutoff: "NOT_TIME_INDEXED", acl: ["ALPHA", "DRAFT"], pagination: "SINGLE_DOCUMENT", diagnostics: [] },
  { group: "runtime_capabilities", label: "capabilities", tools: ["research.read_capabilities"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "NOT_TIME_INDEXED", acl: ["WORKSPACE"], pagination: "SECTION_CONTINUATION", diagnostics: ["DR-05"] },
  { group: "data_requested_spec", label: "requested spec / data / costs", tools: ["research.read_run_spec"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "SECTION_CONTINUATION", diagnostics: ["DR-01", "DR-02", "DR-03", "DR-05", "DR-06"] },
  { group: "run_library_progress", label: "run / progress / failures", tools: ["research.list_runs", "research.read_run_progress", "research.search_lexical"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["WORKSPACE", "RUN"], pagination: "CURSOR_PAGES", diagnostics: ["DR-01", "DR-03", "DR-05", "DR-06"] },
  { group: "evidence_claims", label: "claims / metrics", tools: ["research.read_evidence", "research.read_evidence_bundle"],
    not_published: [{ field_id: "evidence_claims.benchmark_return.NOT_PUBLISHED", gap_ref: "GAP-A2-08" }, { field_id: "evidence_claims.funding_total.NOT_PUBLISHED", gap_ref: "GAP-A2-08" },
      { field_id: "evidence_claims.oos_sharpe_decay.NOT_PUBLISHED", gap_ref: "GAP-A2-08" }],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "SECTION_CONTINUATION", diagnostics: ["DR-01", "DR-02", "DR-03", "DR-04"] },
  { group: "split_folds", label: "folds", tools: ["research.read_split"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "ROW_CONTINUATION", diagnostics: ["DR-04", "DR-05"] },
  { group: "search_trials", label: "trials / search", tools: ["research.read_search"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "ROW_CONTINUATION", diagnostics: ["DR-04"] },
  { group: "freeze_selection", label: "selection / freeze", tools: ["research.read_freeze"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "ROW_CONTINUATION", diagnostics: ["DR-04"] },
  { group: "execution_replay_native", label: "execution / replay", tools: ["research.read_replay"],
    not_published: [{ field_id: "execution_replay_native.audited_fills.NOT_PUBLISHED", gap_ref: "GAP-A2-07" },
      { field_id: "execution_replay_native.route_ledger.NOT_PUBLISHED", gap_ref: "GAP-A2-07" }],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "ROW_CONTINUATION", diagnostics: ["DR-03"] },
  { group: "series_episodes", label: "series / sampling", tools: ["research.read_series"],
    not_published: [{ field_id: "series_episodes.event_episodes.NOT_PUBLISHED", gap_ref: "GAP-A2-06" }, { field_id: "series_episodes.rolling_beta_63.NOT_PUBLISHED", gap_ref: "GAP-A2-08" }],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "ROW_CONTINUATION", diagnostics: [] },
  { group: "compare_lineage", label: "compare / lineage", tools: ["research.read_compare", "research.read_lineage"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "SECTION_CONTINUATION", diagnostics: ["DR-01", "DR-02", "DR-05", "DR-06"] },
  // A3 U-R2: research.read_report reads the stored report through readStored (no repair), so it is a read tool of this group again (BR-21).
  { group: "reports_artifacts_metadata", label: "reports / artifacts", tools: ["research.read_report", "research.read_release_candidate"], not_published: [],
    provenance: RECEIPT_PROVENANCE, cutoff: "RUN_EXPOSURE_LEDGER", acl: ["RUN"], pagination: "SECTION_CONTINUATION", diagnostics: [] },
] satisfies RagGroupCoverage[]);

// ------------------------------------------------------------------ measurements

/** The manifest fields the measurements need (`quantbt_rag_field_manifest.json`). */
export interface RagManifestField {
  field_id: string;
  consumer_state: string;
  reader_operation?: string | string[] | null;
  operation_kind?: string | null;
  placeholder?: boolean;
}

export interface RagManifest {
  mapping_version: string;
  source_commit: string;
  groups: ReadonlyArray<{ group: string; fields: readonly RagManifestField[] }>;
}

/** The state of one field for retrieval: read by a tool in-process, or one typed state (never both, never none). */
export type RagFieldRetrieval = "READ_IN_PROCESS" | RagTypedState;

const operationsOf = (field: RagManifestField): string[] => {
  const ops = field.reader_operation;
  return ops === null || ops === undefined ? [] : typeof ops === "string" ? [ops] : [...ops];
};

/** The operations a catalog tool reads in-process (a tool missing from the catalog reads nothing). */
export function inProcessOperations(catalogTools: ReadonlySet<string>): Set<string> {
  const read = new Set<string>();
  for (const [tool, operations] of Object.entries(RAG_TOOL_OPERATIONS)) {
    if (!catalogTools.has(tool)) continue;
    for (const operation of operations) if (RAG_OPERATION_STATES[operation]?.state !== "PROTECTED_PRODUCER") read.add(operation);
  }
  return read;
}

/** One field's retrieval state (precedence: placeholder, deprecated, read, the operations' typed state, artifact table). */
export function fieldRetrieval(field: RagManifestField, read: ReadonlySet<string>): RagFieldRetrieval | "UNCLASSIFIED" {
  if (field.placeholder || field.consumer_state === "NOT_PUBLISHED_IN_SCOPE") return "NOT_PUBLISHED";
  if (field.consumer_state === "DEPRECATED") return "DEPRECATED";
  const operations = operationsOf(field);
  if (operations.some((operation) => read.has(operation))) return field.consumer_state === "PUBLISHED_BUT_SEMANTICS_PENDING" ? "NOT_UNDERSTOOD" : "READ_IN_PROCESS";
  if (field.operation_kind === "artifact_internal" || operations.every((operation) => operation.startsWith("ARTIFACT_READER:"))) return "PROTECTED_PRODUCER";
  const states = operations.map((operation) => RAG_OPERATION_STATES[operation]?.state).filter((state): state is RagTypedState => state !== undefined);
  if (states.length === 0) return "UNCLASSIFIED";
  return states.includes("PROTECTED_PRODUCER") ? "PROTECTED_PRODUCER" : states[0];
}

export interface RagCoverageMeasure {
  catalog: { fields: number; classified: number; placeholders: number };
  retrieval: { per_group: Record<string, Record<RagFieldRetrieval | "UNCLASSIFIED", number> & { reachable_share: string }>; unclassified: string[] };
  prompt: { per_task_kind: Record<string, { groups: string[]; share: string }>; prompt_reference: "PINNED_IDS_ONLY" };
}

const share = (part: number, whole: number) => (whole === 0 ? "0/0" : `${part}/${whole}`);
const EMPTY = (): Record<RagFieldRetrieval | "UNCLASSIFIED", number> => ({ READ_IN_PROCESS: 0, NOT_UNDERSTOOD: 0, NOT_PUBLISHED: 0, PROTECTED_PRODUCER: 0, COMMAND_NOT_A_READ: 0, DEPRECATED: 0, UNCLASSIFIED: 0 });

/**
 * The three measurements, apart. `toolsOfTask` names the tools a task kind's subset offers (`toolsForTask` with every
 * flag on); a group counts for prompt coverage when one of its tools is offered.
 */
export function measureRagCoverage(manifest: RagManifest, catalogTools: ReadonlySet<string>, toolsOfTask: Readonly<Record<string, readonly string[]>>): RagCoverageMeasure {
  const read = inProcessOperations(catalogTools);
  const fields = manifest.groups.flatMap((group) => group.fields);
  const perGroup: RagCoverageMeasure["retrieval"]["per_group"] = {};
  const unclassified: string[] = [];
  for (const group of manifest.groups) {
    const counts = EMPTY();
    for (const field of group.fields) {
      const state = fieldRetrieval(field, read);
      counts[state] += 1;
      if (state === "UNCLASSIFIED") unclassified.push(field.field_id);
    }
    const reachable = counts.READ_IN_PROCESS + counts.NOT_UNDERSTOOD;
    perGroup[group.group] = { ...counts, reachable_share: share(reachable, group.fields.length) };
  }
  const perTask: RagCoverageMeasure["prompt"]["per_task_kind"] = {};
  for (const [kind, tools] of Object.entries(toolsOfTask)) {
    const offered = new Set(tools);
    const groups = RAG_GROUP_COVERAGE.filter((row) => row.tools.some((tool) => offered.has(tool))).map((row) => row.group);
    perTask[kind] = { groups, share: share(groups.length, RAG_GROUP_COVERAGE.length) };
  }
  return {
    catalog: { fields: fields.length, classified: fields.filter((field) => typeof field.consumer_state === "string" && field.consumer_state.length > 0).length,
      placeholders: fields.filter((field) => field.placeholder).length },
    retrieval: { per_group: perGroup, unclassified },
    prompt: { per_task_kind: perTask, prompt_reference: "PINNED_IDS_ONLY" },
  };
}

/**
 * The generated document (`rag-coverage.v1.json`): the registry and the measurements of one manifest field set. The
 * manifest is named by the digest of its field ids and states, not by its version label, so a rebuild that changes
 * no row (only `mapping_version` / `source_commit`) leaves the document byte-identical.
 */
export function ragCoverageDocument(manifest: RagManifest, catalogTools: ReadonlySet<string>, toolsOfTask: Readonly<Record<string, readonly string[]>>) {
  const rows = manifest.groups.flatMap((group) => group.fields.map((field) => `${field.field_id}\u0000${field.consumer_state}`)).sort();
  return {
    schema_version: "ai_native.rag_coverage.v1",
    manifest: { fields: rows.length, groups: manifest.groups.length, field_set_digest: sha256Digest(rows.join("\n")) },
    runtime: "NOT_RUN · catalog and code measurements; no read receipt of a real session",
    groups: RAG_GROUP_COVERAGE,
    tool_operations: RAG_TOOL_OPERATIONS,
    tool_view_paths: RAG_TOOL_VIEW_PATHS, // A3-C (C6)
    operation_states: RAG_OPERATION_STATES,
    measurements: measureRagCoverage(manifest, catalogTools, toolsOfTask),
  };
}
