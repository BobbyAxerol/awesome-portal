/**
 * S4-B1 · workspace drafts, immutable revisions, head CAS, structured
 * proposals and Undo (S4_COMMON DX-111…DX-118, frozen contract; guide v1.1
 * `G:208-220`, `G:750-759`; status PROPOSED, baseline 7818d563).
 *
 * The zod schemas mirror the `ai-native-session` OpenAPI components of the
 * same names (routes 1–11 of S4_COMMON) one to one; the shared ids, cards and
 * axes live in `session.contract.ts` (this file imports it, never the
 * reverse). `test/ai-native-drafts.spec.ts` checks both agree.
 *
 * What these shapes never do: let the browser choose an id, a seq, an author,
 * a digest or a proposal state; carry a registered version's bytes that were
 * not authored in AI Native (BR-11); call a draft an alpha version (`dr_*` is
 * never shown as `av_*`); carry a metric, a link or a QuantBT result
 * (HF-V1-21); or describe STALE as a stored state (it is derived at read).
 */

import { z } from "zod";

import {
  /* S11-B1 (BR-49, BR-60, BR-115) */ AiNativeActionAffordanceSchema,
  AiNativeAlphaIdSchema,
  /* S11-B1 */ AiNativeAnalysisAttemptIdSchema,
  /* S11-B1 */ AiNativeAnalysisIdSchema,
  /* S11-B1 */ AiNativeAnalysisKindSchema,
  /* S11-B1 */ AiNativeAnyPreviewIdSchema,
  AiNativeDecisionIdSchema,
  /* S11-B1 */ AiNativeDecimalStringSchema,
  AiNativeDigestSchema,
  AiNativeDraftIdSchema,
  AiNativeDraftRevisionIdSchema,
  AiNativeIdempotencyKeySchema,
  AiNativeObservationIdSchema,
  AiNativeProposalAxisStateSchema,
  AiNativeProposalIdSchema,
  AiNativeProposalStateSchema,
  AiNativeSessionIdSchema,
  AiNativeTaskIdSchema,
  AiNativeTurnIdSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const INT32 = 2_147_483_647;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const SeqSchema = z.number().int().min(1).max(INT32);
const PageCursorSchema = z.string().min(1).max(512);
const EtagSchema = z.string().min(1).max(160);

/** DX-112 / DX-114 bounds, shared by the services, the migration and the tests. */
export const AI_NATIVE_DRAFT_LIMITS = Object.freeze({
  sourceBytesMax: 262_144,
  proposalHunksMax: 64,
  proposalReplacementBytesMax: 65_536,
  plotLayersMax: 8,
  authorNoteMax: 500,
  rejectReasonMax: 500,
  draftPageMax: 50,
  revisionPageMax: 100,
  proposalPageMax: 50,
});

/** Upstream alpha id grammar (`alpha-import.contract.ts:30`); a draft's optional `alpha_id`. */
export const AiNativeDraftAlphaIdSchema = z.string().regex(/^[a-z][a-z0-9-]{2,63}$/);
/** An upstream alpha version id, carried verbatim (`av_<alpha_id>_<semver>`, built-in `av_delta_rsi_polynomial_alpha_1_0_0`). */
export const AiNativeAlphaVersionIdSchema = z.string().regex(/^av_[A-Za-z0-9][A-Za-z0-9_.-]{0,190}$/);
/** `packages/contracts/ai-native/templates/index.json` key: `<name>@<semver>`. */
export const AiNativeTemplateIdSchema = z.string().regex(/^[a-z][a-z0-9-]{1,63}@[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/);
export const AiNativeRegistrationRefSchema = z.string().regex(/^reg_[a-z2-7]{20}$/);

// ------------------------------------------------------------- source ref

/** Guide `G:11.5 SourceRef`: a workspace revision or a registered upstream version, never both. */
export const AiNativeSourceRefSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("WORKSPACE_REVISION"),
    draft_id: AiNativeDraftIdSchema,
    revision_id: AiNativeDraftRevisionIdSchema,
    digest: AiNativeDigestSchema,
  }).strict(),
  z.object({
    kind: z.literal("REGISTERED_ALPHA_VERSION"),
    alpha_id: AiNativeAlphaIdSchema,
    alpha_version_id: AiNativeAlphaVersionIdSchema,
    digest: AiNativeDigestSchema,
  }).strict(),
]);

// ------------------------------------------------------------ plot binding

const LayerIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
/** A presentation token name (`series-1`), never a colour value: colours live in the browser's tokens. */
const StrokeTokenSchema = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const PresentationSchema = z.object({
  stroke: StrokeTokenSchema,
  label: z.string().min(1).max(80),
}).strict();

/**
 * A3 U-R6 (BR-51): one argument of a bound helper call, exactly as the source
 * writes it (the preview worker proves the entrypoint makes this call):
 * HISTORY = `context["history"][column][start:stop]` (`stop: -1` is
 * `close[:-1]`); PIN = `context["parameters"][name]` with the source's own
 * `int(...)` / `float(...)` cast; LITERAL = a decimal number in the source.
 */
export const AiNativeHelperArgSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("HISTORY"), column: z.enum(["open", "high", "low", "close", "volume"]),
    start: z.number().int().min(-100_000).max(100_000).nullable(), stop: z.number().int().min(-100_000).max(100_000).nullable() }).strict(),
  z.object({ kind: z.literal("PIN"), name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), cast: z.enum(["int", "float"]).nullable() }).strict(),
  z.object({ kind: z.literal("LITERAL"), value: z.string().regex(/^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/).max(64) }).strict(),
]);
export type AiNativeHelperArg = z.infer<typeof AiNativeHelperArgSchema>;
/** A declared helper: a module function or `Class.method` of a helper class (the restricted loader's symbols). */
const HelperSymbolSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63})?$/);

/**
 * DX-117 Plot Binding V1 layer (`ai_native.plot_binding.v1`, outside source
 * v1, `G:1274`): the entrypoint's `signal_notional` at bar close on the same
 * bar, or (A3 U-R6, BR-51) a HELPER layer: the return value of one declared
 * helper with `helper_args`, in the source's own units, at bar close on the
 * same bar. `binding_digest` covers every field except `presentation`, so a
 * colour or label change never changes it (02-A20); a change of helper or
 * arguments does.
 */
export const AiNativePlotBindingLayerSchema = z.object({
  layer_id: LayerIdSchema,
  kind: z.enum(["TARGET_PREVIEW", "HELPER"]),
  call_site: z.union([z.literal("entrypoint"), HelperSymbolSchema]),
  output_field: z.enum(["signal_notional", "return"]),
  pane: z.number().int().min(0).max(7),
  unit: z.enum(["notional", "source"]),
  timestamp_rule: z.literal("BAR_CLOSE"),
  alignment: z.literal("SAME_BAR"),
  helper_args: z.array(AiNativeHelperArgSchema).max(8).optional(),
  presentation: PresentationSchema,
}).strict().superRefine((layer, context) => {
  const target = layer.kind === "TARGET_PREVIEW";
  if (target && (layer.call_site !== "entrypoint" || layer.output_field !== "signal_notional" || layer.unit !== "notional" || layer.helper_args !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["kind"], message: "a TARGET_PREVIEW layer is the entrypoint's signal_notional in notional units, with no helper_args" });
  }
  if (!target && (layer.call_site === "entrypoint" || layer.output_field !== "return" || layer.unit !== "source" || layer.helper_args === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["kind"], message: "a HELPER layer names a declared helper, output return, unit source and its helper_args" });
  }
});

const uniqueLayerIds = (layers: readonly { layer_id: string }[]) => new Set(layers.map((layer) => layer.layer_id)).size === layers.length;

export const AiNativePlotBindingSchema = z.object({
  schema_version: z.literal("ai_native.plot_binding.v1"),
  layers: z.array(AiNativePlotBindingLayerSchema).min(1).max(8).refine(uniqueLayerIds, "layer ids must not repeat"),
}).strict();

/**
 * What a request may name as a layer. A helper call site or another output is
 * parsed so the refusal is typed (422 `BINDING_HELPER_NOT_SUPPORTED`, BR-51),
 * never a silent drop; the stored binding is always `AiNativePlotBinding`.
 */
export const AiNativePlotBindingLayerInputSchema = z.object({
  layer_id: LayerIdSchema,
  kind: z.enum(["TARGET_PREVIEW", "HELPER"]),
  call_site: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]{0,127}$/),
  output_field: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
  pane: z.number().int().min(0).max(7),
  unit: z.enum(["notional", "source"]), // A3 U-R6: a helper layer is in the source's own units
  /* A3 U-R6 (BR-51): the exact arguments of the bound helper call (HELPER layers only). */
  helper_args: z.array(AiNativeHelperArgSchema).max(8).optional(),
  timestamp_rule: z.literal("BAR_CLOSE"),
  alignment: z.literal("SAME_BAR"),
  presentation: PresentationSchema,
}).strict();

export const AiNativePlotBindingInputSchema = z.object({
  schema_version: z.literal("ai_native.plot_binding.v1"),
  layers: z.array(AiNativePlotBindingLayerInputSchema).min(1).max(8).refine(uniqueLayerIds, "layer ids must not repeat"),
}).strict();

// ---------------------------------------------------------------- revision

export const AiNativeDraftRevisionKindSchema = z.enum(["CREATE", "SAVE", "APPLY", "RESTORE"]);
export const AiNativeDraftRevisionAuthorSchema = z.enum(["USER", "AGENT_PROPOSAL"]);

/* S11-B1 (BR-59): the static read of `ALPHA_CONTRACT` (`contract-parse.ts`); NOT_PARSED = a revision stored before migration 159 whose bytes were not read here. */
export const AiNativeDraftContractParseStateSchema = z.enum(["PARSED", "NO_CONTRACT", "PARSE_FAILED", "NOT_PARSED"]);
export const AiNativeDraftContractParseReasonSchema = z.enum(["CONTRACT_NOT_DECLARED", "CONTRACT_AMBIGUOUS", "CONTRACT_NOT_LITERAL", "CONTRACT_NOT_A_DICT",
  "CONTRACT_TOO_LARGE", "CONTRACT_STRING_UNSUPPORTED", "CONTRACT_NUMBER_UNSUPPORTED", "CONTRACT_NOT_PARSED"]);
/** S11-B1 (BR-59): the parse outcome a revision header carries (state + typed reason, never source bytes). */
export const AiNativeDraftContractParseSummarySchema = z.object({
  state: AiNativeDraftContractParseStateSchema,
  reason_code: AiNativeDraftContractParseReasonSchema.nullable(),
}).strict().superRefine((value, context) => {
  if ((value.state === "PARSED") !== (value.reason_code === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["reason_code"], message: "a parsed contract has no reason; every other state names one" });
  }
});
/** S11-B1 (BR-59): `ALPHA_CONTRACT["version"]` as the draft declares it; a declared label, never a registered version (`av_…`). */
export const AiNativeDraftVersionLabelSchema = z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/);

/**
 * One immutable checkpoint (DX-112). The head of a draft is its highest
 * `seq`; `parent_revision_id` is the previous head (or, for CREATE from a
 * parent revision, that revision); APPLY names its proposal, RESTORE the
 * revision whose bytes and binding it copied.
 */
export const AiNativeDraftRevisionHeaderSchema = z.object({
  revision_id: AiNativeDraftRevisionIdSchema,
  seq: SeqSchema,
  kind: AiNativeDraftRevisionKindSchema,
  source_digest: AiNativeDigestSchema,
  byte_length: z.number().int().min(0).max(262_144),
  line_count: z.number().int().min(0).max(262_145),
  binding_digest: AiNativeDigestSchema,
  parent_revision_id: AiNativeDraftRevisionIdSchema.nullable(),
  proposal_id: AiNativeProposalIdSchema.nullable(),
  restored_from_revision_id: AiNativeDraftRevisionIdSchema.nullable(),
  author: AiNativeDraftRevisionAuthorSchema,
  author_note: z.string().min(1).max(500).nullable(),
  created_at_utc_ms: UtcMsSchema,
  /* S11-B1 (BR-59): optional so receipts stored before S11 still replay; every S11 read and write carries both. */
  version_label: AiNativeDraftVersionLabelSchema.nullable().optional(),
  contract_parse: AiNativeDraftContractParseSummarySchema.optional(),
}).strict();

export const AiNativeDraftRevisionSchema = AiNativeDraftRevisionHeaderSchema.extend({
  /** The exact UTF-8 source (≤ 262 144 bytes); the digest is sha256 of these bytes. */
  source_text: z.string().max(262_144),
  plot_binding: AiNativePlotBindingSchema,
}).strict();

// ------------------------------------------------------------------- draft

export const AiNativeDraftOriginKindSchema = z.enum(["BLANK", "TEMPLATE", "PARENT_REVISION", "REGISTERED_VERSION", /* S11-B1 (BR-115) */ "ANALYSIS"]);

/** DX-118 origin as requested. */
export const AiNativeDraftOriginRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("BLANK") }).strict(),
  z.object({ kind: z.literal("TEMPLATE"), template_id: AiNativeTemplateIdSchema }).strict(),
  z.object({ kind: z.literal("PARENT_REVISION"), parent_revision_id: AiNativeDraftRevisionIdSchema }).strict(),
  z.object({ kind: z.literal("REGISTERED_VERSION"), alpha_version_id: AiNativeAlphaVersionIdSchema }).strict(),
  /* S11-B1 (BR-115): a draft started from one terminal attempt of an analysis the actor may read (readout flag not required; analysis flag required). */
  z.object({ kind: z.literal("ANALYSIS"), analysis_id: AiNativeAnalysisIdSchema, attempt_ordinal: z.number().int().min(1).max(1_000) }).strict(),
]);

/* S11-B1 (BR-115): the lines of the created source that carry the cited analysis definition (1-based, inclusive). */
const SourceLineSpanSchema = z.object({
  start_line: z.number().int().min(1).max(262_145),
  end_line: z.number().int().min(1).max(262_145),
}).strict().refine((value) => value.end_line >= value.start_line, "end_line is at least start_line");

/** DX-118 origin as stored: a template carries the digest of the bytes it copied. */
export const AiNativeDraftOriginSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("BLANK") }).strict(),
  z.object({ kind: z.literal("TEMPLATE"), template_id: AiNativeTemplateIdSchema, template_digest: AiNativeDigestSchema }).strict(),
  z.object({ kind: z.literal("PARENT_REVISION"), parent_revision_id: AiNativeDraftRevisionIdSchema }).strict(),
  z.object({ kind: z.literal("REGISTERED_VERSION"), alpha_version_id: AiNativeAlphaVersionIdSchema }).strict(),
  /* S11-B1 (BR-115): the attempt the draft cites and the source mapping written with it (digests verbatim from the analysis read). */
  z.object({
    kind: z.literal("ANALYSIS"),
    analysis_id: AiNativeAnalysisIdSchema,
    attempt_ordinal: z.number().int().min(1).max(1_000),
    attempt_id: AiNativeAnalysisAttemptIdSchema,
    analysis_kind: AiNativeAnalysisKindSchema,
    spec_digest: AiNativeDigestSchema,
    code_digest: AiNativeDigestSchema,
    source_map: z.object({ definition: SourceLineSpanSchema }).strict(),
  }).strict(),
]);

/**
 * Registration of the head bytes, read through the S4-B2 registration port
 * (NOT_REGISTERED until that port is bound). A registered head locks the draft
 * (DX-118): the next version is a child draft.
 */
export const AiNativeDraftRegistrationStateSchema = z.object({
  state: z.enum(["NOT_REGISTERED", "DRAFT"]),
  alpha_version_id: AiNativeAlphaVersionIdSchema.nullable(),
  registration_id: AiNativeRegistrationRefSchema.nullable(),
  /**
   * S12-P9 (DX-338): true only for the draft that registered these bytes (the lock DX-118 enforces). A head is read by digest, so another
   * draft with the same bytes (a Branch-to-edit child, an unedited template) reads DRAFT and stays editable. Optional for older producers.
   */
  locked: z.boolean().optional(),
}).strict().superRefine((value, context) => {
  const registered = value.state === "DRAFT";
  if (!registered && value.locked === true) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["locked"], message: "an unregistered head is never locked" });
  }
  if (registered !== (value.alpha_version_id !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["alpha_version_id"], message: "a DRAFT registration names its version and only it does" });
  }
  if (!registered && value.registration_id !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["registration_id"], message: "an unregistered head has no registration" });
  }
});

export const AiNativeDraftSchema = z.object({
  schema_version: z.literal("ai_native.draft.v1"),
  draft_id: AiNativeDraftIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  owner_actor_user_id: z.string().min(1).max(256),
  alpha_id: AiNativeDraftAlphaIdSchema.nullable(),
  origin: AiNativeDraftOriginSchema,
  session_id: AiNativeSessionIdSchema.nullable(),
  head: AiNativeDraftRevisionHeaderSchema,
  registration: AiNativeDraftRegistrationStateSchema,
  created_at_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict();

// ---------------------------------------------------------------- proposal

/**
 * DX-114 line edit on the exact base bytes: lines are 1-based and inclusive.
 * `end_line = start_line - 1` inserts before `start_line` (`start_line` may be
 * `line_count + 1` to append). `replacement` is a block of whole lines (one
 * trailing newline is ignored; an empty string deletes the range).
 */
export const AiNativeProposalEditSchema = z.object({
  start_line: z.number().int().min(1).max(262_145),
  end_line: z.number().int().min(0).max(262_145),
  replacement: z.string().max(65_536),
}).strict().superRefine((value, context) => {
  if (value.end_line < value.start_line - 1) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["end_line"], message: "end_line is at least start_line - 1" });
  }
});

export const AiNativeProposalSummarySchema = z.object({
  title: z.string().min(1).max(200),
  adds: z.array(z.string().min(1).max(200)).max(16),
  keeps: z.array(z.string().min(1).max(200)).max(16),
}).strict();

export const AiNativeProposalCreatedBySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("AGENT"), task_id: AiNativeTaskIdSchema.nullable(), turn_id: AiNativeTurnIdSchema.nullable() }).strict(),
  z.object({ kind: z.literal("USER") }).strict(),
]);

const ProposalShape = {
  schema_version: z.literal("ai_native.proposal.v1"),
  proposal_id: AiNativeProposalIdSchema,
  draft_id: AiNativeDraftIdSchema,
  base_revision_id: AiNativeDraftRevisionIdSchema,
  base_digest: AiNativeDigestSchema,
  edits: z.array(AiNativeProposalEditSchema).min(1).max(64),
  candidate_digest: AiNativeDigestSchema,
  /** sha256 of canonical { base_revision_id, base_digest, edits, candidate_digest, plot_binding_patch } (DX-114). */
  payload_digest: AiNativeDigestSchema,
  /** The whole binding the applied revision carries; null keeps the base revision's binding. */
  plot_binding_patch: AiNativePlotBindingSchema.nullable(),
  summary: AiNativeProposalSummarySchema,
  supersedes_proposal_id: AiNativeProposalIdSchema.nullable(),
  state: AiNativeProposalStateSchema,
  /** Derived at read: a PROPOSED proposal whose base is no longer the draft head. Never stored. */
  derived_stale: z.boolean(),
  resulting_revision_id: AiNativeDraftRevisionIdSchema.nullable(),
  created_by: AiNativeProposalCreatedBySchema,
  created_at_utc_ms: UtcMsSchema,
};

function proposalRules(value: { state: string; derived_stale: boolean; resulting_revision_id: string | null }, context: z.RefinementCtx): void {
  if ((value.state === "ACCEPTED") !== (value.resulting_revision_id !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["resulting_revision_id"], message: "an ACCEPTED proposal names the revision it created and only it does" });
  }
  if (value.derived_stale && value.state !== "PROPOSED") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["derived_stale"], message: "only a PROPOSED proposal can be stale" });
  }
}

export const AiNativeProposalSchema = z.object(ProposalShape).strict().superRefine(proposalRules);

/** `GET proposals/{id}`: the proposal plus the candidate source it would apply. */
export const AiNativeProposalDetailSchema = z.object({
  ...ProposalShape,
  candidate_text: z.string().max(262_144),
}).strict().superRefine(proposalRules);

// --------------------------------------------------------------- requests

/**
 * S7-B1 (DX-211): the research context a child draft is motivated by; the
 * relations are written in the drafts create transaction (same key). The
 * child receives no run, evidence, claim, grant or exposure of its parent.
 */
export const AiNativeDraftResearchContextSchema = z.object({
  decision_id: AiNativeDecisionIdSchema.optional(),
  observation_ids: z.array(AiNativeObservationIdSchema).min(1).max(8)
    .refine((ids) => new Set(ids).size === ids.length, "observation_ids must not repeat").optional(),
}).strict().refine((value) => value.decision_id !== undefined || value.observation_ids !== undefined, "a research context names a decision or observations");

export const AiNativeDraftCreateRequestSchema = z.object({
  origin: AiNativeDraftOriginRequestSchema,
  alpha_id: AiNativeDraftAlphaIdSchema.optional(),
  session_id: AiNativeSessionIdSchema.optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
  /* S7-B1 (DX-211): refused 404 AI_NATIVE_READOUT_NOT_ENABLED while the readout flag is off. */
  research_context: AiNativeDraftResearchContextSchema.optional(),
}).strict();

/** `source_text` ≤ 262 144 UTF-8 bytes (checked in bytes by the service: 413 `DRAFT_SOURCE_TOO_LARGE`). */
export const AiNativeDraftRevisionCreateRequestSchema = z.object({
  expected_head_revision_id: AiNativeDraftRevisionIdSchema,
  source_text: z.string().max(262_144),
  plot_binding: AiNativePlotBindingInputSchema.optional(),
  author_note: z.string().min(1).max(500).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeDraftRestoreRequestSchema = z.object({
  restore_revision_id: AiNativeDraftRevisionIdSchema,
  expected_head_revision_id: AiNativeDraftRevisionIdSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeProposalApplyRequestSchema = z.object({
  expected_head_revision_id: AiNativeDraftRevisionIdSchema,
  payload_digest: AiNativeDigestSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeProposalRejectRequestSchema = z.object({
  reason: z.string().min(1).max(500).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** The receipt of every write that moves a head (create, save, restore, apply). */
export const AiNativeDraftWriteReceiptSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  revision: AiNativeDraftRevisionHeaderSchema,
  proposal_id: AiNativeProposalIdSchema.optional(),
  replayed: z.boolean(),
  /** The session snapshot revision the write's `snapshot.invalidated` produced; absent when the draft names no session. */
  snapshot_revision: z.number().int().nonnegative().max(MAX_SAFE).optional(),
}).strict();

// ------------------------------------------------------------------ pages

function pageRules(value: { complete: boolean; continuation: string | null }, context: z.RefinementCtx): void {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
}

export const AiNativeDraftListPageSchema = z.object({
  schema_version: z.literal("ai_native.draft_list.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  items: z.array(AiNativeDraftSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: PageCursorSchema.nullable(),
  etag: EtagSchema,
}).strict().superRefine(pageRules);

export const AiNativeDraftRevisionListPageSchema = z.object({
  schema_version: z.literal("ai_native.draft_revision_list.v1"),
  draft_id: AiNativeDraftIdSchema,
  head_revision_id: AiNativeDraftRevisionIdSchema,
  items: z.array(AiNativeDraftRevisionHeaderSchema).max(100),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: PageCursorSchema.nullable(),
  etag: EtagSchema,
}).strict().superRefine(pageRules);

export const AiNativeProposalListPageSchema = z.object({
  schema_version: z.literal("ai_native.proposal_list.v1"),
  draft_id: AiNativeDraftIdSchema,
  head_revision_id: AiNativeDraftRevisionIdSchema,
  items: z.array(AiNativeProposalSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: PageCursorSchema.nullable(),
  etag: EtagSchema,
}).strict().superRefine(pageRules);

// ------------------------------------------------------------------ errors

/**
 * The module envelope plus the typed `details` of a drafts refusal: the
 * current head on 409 `DRAFT_HEAD_CONFLICT`; the current head and the
 * proposal's base on 409 `PROPOSAL_BASE_STALE`; the registered version on 409
 * `DRAFT_HEAD_REGISTERED`. Never a database text, a path or source bytes.
 */
export const AiNativeDraftsErrorSchema = z.object({
  error: z.object({ code: z.string().min(1).max(160), message: z.string().min(1).max(1_024) }).strict(),
  request_id: z.string().min(1).max(128),
  details: z.object({
    current_head_revision_id: AiNativeDraftRevisionIdSchema.optional(),
    current_head_seq: SeqSchema.optional(),
    current_head_digest: AiNativeDigestSchema.optional(),
    proposal_base_revision_id: AiNativeDraftRevisionIdSchema.optional(),
    proposal_base_digest: AiNativeDigestSchema.optional(),
    registered_alpha_version_id: AiNativeAlphaVersionIdSchema.nullable().optional(),
  }).strict().optional(),
}).strict().superRefine((value, context) => {
  const details = value.details ?? {};
  const head = details.current_head_revision_id !== undefined && details.current_head_seq !== undefined && details.current_head_digest !== undefined;
  const base = details.proposal_base_revision_id !== undefined && details.proposal_base_digest !== undefined;
  const code = value.error.code;
  if ((code === "DRAFT_HEAD_CONFLICT" || code === "PROPOSAL_BASE_STALE") && !head) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["details"], message: "a head conflict names the current head" });
  }
  if ((code === "PROPOSAL_BASE_STALE") !== base) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["details"], message: "the proposal base rides on PROPOSAL_BASE_STALE only" });
  }
});

// ------------------------------------------- per-operation request / response

/** `POST /drafts`. */
export const AiNativeDraftCreateV1RequestSchema = AiNativeDraftCreateRequestSchema;
export const AiNativeDraftCreateV1ResponseSchema = AiNativeDraftSchema;
/** `GET /drafts?session_id&alpha_id&cursor`. */
export const AiNativeDraftListV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema.optional(),
  alpha_id: AiNativeDraftAlphaIdSchema.optional(),
  cursor: PageCursorSchema.optional(),
}).strict();
export const AiNativeDraftListV1ResponseSchema = AiNativeDraftListPageSchema;
/** `GET /drafts/{draftId}` takes no query. */
export const AiNativeDraftGetV1RequestSchema = z.object({}).strict();
export const AiNativeDraftGetV1ResponseSchema = AiNativeDraftSchema;
/** `GET /drafts/{draftId}/revisions?cursor`. */
export const AiNativeDraftRevisionListV1RequestSchema = z.object({ cursor: PageCursorSchema.optional() }).strict();
export const AiNativeDraftRevisionListV1ResponseSchema = AiNativeDraftRevisionListPageSchema;
/** `GET /drafts/{draftId}/revisions/{revisionId}` takes no query. */
export const AiNativeDraftRevisionGetV1RequestSchema = z.object({}).strict();
export const AiNativeDraftRevisionGetV1ResponseSchema = AiNativeDraftRevisionSchema;
/** `POST /drafts/{draftId}/revisions`. */
export const AiNativeDraftRevisionCreateV1RequestSchema = AiNativeDraftRevisionCreateRequestSchema;
export const AiNativeDraftRevisionCreateV1ResponseSchema = AiNativeDraftWriteReceiptSchema;
/** `POST /drafts/{draftId}/restore`. */
export const AiNativeDraftRestoreV1RequestSchema = AiNativeDraftRestoreRequestSchema;
export const AiNativeDraftRestoreV1ResponseSchema = AiNativeDraftWriteReceiptSchema;
/** `GET /drafts/{draftId}/proposals?state&cursor`; `state` PROPOSED means open and not stale. */
export const AiNativeProposalListV1RequestSchema = z.object({
  state: AiNativeProposalAxisStateSchema.optional(),
  cursor: PageCursorSchema.optional(),
}).strict();
export const AiNativeProposalListV1ResponseSchema = AiNativeProposalListPageSchema;
/** `GET /proposals/{proposalId}` takes no query. */
export const AiNativeProposalGetV1RequestSchema = z.object({}).strict();
export const AiNativeProposalGetV1ResponseSchema = AiNativeProposalDetailSchema;
/** `POST /proposals/{proposalId}/apply`. */
export const AiNativeProposalApplyV1RequestSchema = AiNativeProposalApplyRequestSchema;
export const AiNativeProposalApplyV1ResponseSchema = AiNativeDraftWriteReceiptSchema;
/** `POST /proposals/{proposalId}/reject`. */
export const AiNativeProposalRejectV1RequestSchema = AiNativeProposalRejectRequestSchema;
export const AiNativeProposalRejectV1ResponseSchema = AiNativeProposalSchema;

// ------------------------------------------------ S11-B1 · contract read, cold entry

/** S11-B1 (BR-60): one pin value as a preview spec carries it (mirror of `AiNativePreviewPinValueSchema`; drafts never imports authoring). */
export const AiNativeDraftPinValueSchema = z.union([
  z.number().int().min(-MAX_SAFE).max(MAX_SAFE),
  z.string().max(256),
  z.object({ decimal: AiNativeDecimalStringSchema }).strict(),
]);
/** A declared scalar on the wire: no float (DX-S4-B2-5), so a non-integer number is `{ decimal }` spelling it. */
const DeclaredScalarSchema = z.union([z.string().max(4_096), z.number().int().min(-MAX_SAFE).max(MAX_SAFE), z.boolean(), z.null(),
  z.object({ decimal: AiNativeDecimalStringSchema }).strict()]);
const SafeIntSchema = z.number().int().min(-MAX_SAFE).max(MAX_SAFE);
const LineSpanSchema = SourceLineSpanSchema;
const ParameterNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);

/** S11-B1 (BR-60): one declaration of the Import vocabulary (`research.alpha-version-declaration.v1`), never widened. */
export const AiNativeDraftParameterDeclarationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), value: DeclaredScalarSchema }).strict(),
  z.object({ kind: z.literal("int_range"), low: SafeIntSchema, high: SafeIntSchema, step: SafeIntSchema }).strict(),
  /* No float on the wire: float bounds are decimal strings spelling the declared numbers. */
  z.object({ kind: z.literal("float_range"), low: AiNativeDecimalStringSchema, high: AiNativeDecimalStringSchema, step: AiNativeDecimalStringSchema }).strict(),
  z.object({ kind: z.literal("categorical"), values: z.array(DeclaredScalarSchema).min(1).max(64) }).strict(),
]);

/** S11-B1 (BR-60): a pin value with the preview it was read from. */
export const AiNativeDraftPinProvenanceSchema = z.object({
  value: AiNativeDraftPinValueSchema,
  preview_id: AiNativeAnyPreviewIdSchema,
}).strict();

/**
 * S11-B1 (BR-60): one declared parameter with its four value sources kept
 * apart: `fixed` (declared, kind fixed), `default` (the V1 vocabulary
 * declares none, so always NOT_DECLARED: a range never gets an invented
 * default), `suggested` (the newest agent preview of these bytes) and
 * `user_selected` (the newest user preview of these bytes).
 */
export const AiNativeDraftContractParameterSchema = z.object({
  name: ParameterNameSchema,
  declaration: AiNativeDraftParameterDeclarationSchema,
  role: z.enum(["FIXED", "RANGE", "CATEGORICAL"]),
  fixed: z.object({ value: DeclaredScalarSchema }).strict().nullable(),
  default: z.object({ state: z.literal("NOT_DECLARED") }).strict(),
  suggested: AiNativeDraftPinProvenanceSchema.nullable(),
  user_selected: AiNativeDraftPinProvenanceSchema.nullable(),
  span: LineSpanSchema.nullable(),
}).strict();

/**
 * S11-B1 (BR-60, BR-59, F7-18): `GET drafts/{draftId}/revisions/{revisionId}/contract`.
 * The static read of the revision's `ALPHA_CONTRACT` (never executed), its
 * Import projection, every declared parameter with its value sources, the
 * pins a preview must carry, and line spans located by this parse (never by
 * the upstream analyser). `pins_source` NOT_READ = previews are off here.
 */
export const AiNativeDraftRevisionContractSchema = z.object({
  schema_version: z.literal("ai_native.draft_revision_contract.v1"),
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema,
  source_digest: AiNativeDigestSchema,
  parse: z.object({
    state: z.enum(["PARSED", "NO_CONTRACT", "PARSE_FAILED"]),
    reason_code: AiNativeDraftContractParseReasonSchema.nullable(),
    message: z.string().min(1).max(500).nullable(),
    line: z.number().int().min(1).max(262_145).nullable(),
  }).strict(),
  version_label: AiNativeDraftVersionLabelSchema.nullable(),
  declaration: z.object({
    state: z.enum(["VALID", "INVALID"]),
    reason: z.string().min(1).max(500).nullable(),
    schema_version: z.string().min(1).max(120).nullable(),
    entrypoint: z.string().min(1).max(160).nullable(),
    timeframes: z.array(z.string().min(1).max(32)).max(12),
    required_columns: z.array(z.enum(["open", "high", "low", "close", "volume"])).max(5),
    warmup_bars: z.number().int().min(0).max(100_000).nullable(),
    seed_required: z.boolean().nullable(),
  }).strict().nullable(),
  parameters: z.array(AiNativeDraftContractParameterSchema).max(12),
  required_pins: z.array(ParameterNameSchema).max(12),
  pins_source: z.enum(["PREVIEWS", "NOT_READ"]),
  spans: z.object({
    contract: LineSpanSchema.nullable(),
    keys: z.record(z.string().min(1).max(64), LineSpanSchema),
    entrypoint: LineSpanSchema.nullable(),
    located_by: z.literal("AI_NATIVE_PARSE"),
  }).strict(),
  as_of_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict();

/**
 * S11-B1 (BR-49): `GET drafts/cold-entry`, the session-less affordances of
 * screen 02's cold entry for the authenticated member (Import source as a
 * `navigation.resolve` to `alpha_import`, and `drafts.create`). Membership is
 * checked server side (neutral 404); the Import routes check again when used.
 * `context_revision` is 0: no session exists yet.
 */
export const AiNativeDraftColdEntrySchema = z.object({
  schema_version: z.literal("ai_native.draft_cold_entry.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  available_actions: z.array(AiNativeActionAffordanceSchema).max(8),
  as_of_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict();

/** S11-B1 (BR-60): `GET /drafts/{draftId}/revisions/{revisionId}/contract` takes no query. */
export const AiNativeDraftRevisionContractGetV1RequestSchema = z.object({}).strict();
export const AiNativeDraftRevisionContractGetV1ResponseSchema = AiNativeDraftRevisionContractSchema;
/**
 * A3 U-R3 (BR-11): `GET /alpha-versions/{alpha_version_id}/source?alpha_id=` —
 * the registered bytes of one version for the 02 / 03 read-only editor, also
 * for a version registered outside AI Native. `state` AVAILABLE carries the
 * exact text and its digest; NOT_PUBLISHED / REFUSED carry the reason and no
 * text. Registered bytes are never edited: a change is a child draft.
 */
export const AiNativeRegisteredSourceGetV1RequestSchema = z.object({ alpha_id: AiNativeDraftAlphaIdSchema }).strict();
const RegisteredSourceIdsSchema = { alpha_id: AiNativeDraftAlphaIdSchema, alpha_version_id: AiNativeAlphaVersionIdSchema };
export const AiNativeRegisteredSourceSchema = z.discriminatedUnion("state", [
  z.object({
    schema_version: z.literal("ai_native.registered_source.v1"),
    state: z.literal("AVAILABLE"),
    ...RegisteredSourceIdsSchema,
    source_digest: AiNativeDigestSchema,
    byte_length: z.number().int().min(1).max(AI_NATIVE_DRAFT_LIMITS.sourceBytesMax),
    line_count: z.number().int().nonnegative(),
    source_text: z.string().max(AI_NATIVE_DRAFT_LIMITS.sourceBytesMax),
    entrypoint: z.string().min(1).max(128),
    lifecycle_state: z.enum(["DRAFT", "ACTIVE", "SUPERSEDED", "ABANDONED", "ARCHIVED", "RETIRED"]),
    registered_at_utc_ms: z.number().int().nonnegative(),
    origin: z.literal("ALPHA_IMPORT"),
    retention: z.literal("RETAINED_WITH_VERSION"),
    etag: z.string().min(1).max(160),
  }).strict(),
  z.object({
    schema_version: z.literal("ai_native.registered_source.v1"),
    state: z.enum(["NOT_PUBLISHED", "REFUSED"]),
    ...RegisteredSourceIdsSchema,
    code_digest: AiNativeDigestSchema,
    reason_code: z.enum(["SOURCE_NOT_STORED", "SOURCE_RETENTION_GONE", "SOURCE_DIGEST_MISMATCH", "SOURCE_TOO_LARGE", "SOURCE_NOT_UTF8"]),
    byte_length: z.number().int().nonnegative().optional(),
    max_bytes: z.number().int().positive().optional(),
    etag: z.string().min(1).max(160),
  }).strict(),
]);
export type AiNativeRegisteredSource = z.infer<typeof AiNativeRegisteredSourceSchema>;
export const AiNativeRegisteredSourceGetV1ResponseSchema = AiNativeRegisteredSourceSchema;
/** S11-B1 (BR-49): `GET /drafts/cold-entry` takes no query. */
export const AiNativeDraftColdEntryGetV1RequestSchema = z.object({}).strict();
export const AiNativeDraftColdEntryGetV1ResponseSchema = AiNativeDraftColdEntrySchema;

// --------------------------------------------------------------- templates

/** `packages/contracts/ai-native/templates/index.json` (DX-118): each entry names its bytes file and their digest. */
export const AiNativeTemplateIndexSchema = z.object({
  schema_version: z.literal("ai_native.template_index.v1"),
  templates: z.array(z.object({
    template_id: AiNativeTemplateIdSchema,
    title: z.string().min(1).max(200),
    file: z.string().regex(/^[a-z][a-z0-9_]{0,63}\.py$/),
    source_digest: AiNativeDigestSchema,
    byte_length: z.number().int().min(1).max(262_144),
    origin_path: z.string().min(1).max(256),
  }).strict()).min(1).max(32),
}).strict();

// ------------------------------------------------------------------- types

export type AiNativeSourceRef = z.infer<typeof AiNativeSourceRefSchema>;
export type AiNativePlotBinding = z.infer<typeof AiNativePlotBindingSchema>;
export type AiNativePlotBindingInput = z.infer<typeof AiNativePlotBindingInputSchema>;
export type AiNativeDraftRevisionKind = z.infer<typeof AiNativeDraftRevisionKindSchema>;
export type AiNativeDraftRevisionHeader = z.infer<typeof AiNativeDraftRevisionHeaderSchema>;
export type AiNativeDraftRevision = z.infer<typeof AiNativeDraftRevisionSchema>;
export type AiNativeDraftOrigin = z.infer<typeof AiNativeDraftOriginSchema>;
export type AiNativeDraftOriginRequest = z.infer<typeof AiNativeDraftOriginRequestSchema>;
export type AiNativeDraftRegistrationState = z.infer<typeof AiNativeDraftRegistrationStateSchema>;
export type AiNativeDraft = z.infer<typeof AiNativeDraftSchema>;
export type AiNativeProposalEdit = z.infer<typeof AiNativeProposalEditSchema>;
export type AiNativeProposalSummary = z.infer<typeof AiNativeProposalSummarySchema>;
export type AiNativeProposal = z.infer<typeof AiNativeProposalSchema>;
export type AiNativeProposalDetail = z.infer<typeof AiNativeProposalDetailSchema>;
export type AiNativeDraftCreateRequest = z.infer<typeof AiNativeDraftCreateRequestSchema>;
/* S7-B1 (DX-211) */
export type AiNativeDraftResearchContext = z.infer<typeof AiNativeDraftResearchContextSchema>;
export type AiNativeDraftRevisionCreateRequest = z.infer<typeof AiNativeDraftRevisionCreateRequestSchema>;
export type AiNativeDraftRestoreRequest = z.infer<typeof AiNativeDraftRestoreRequestSchema>;
export type AiNativeProposalApplyRequest = z.infer<typeof AiNativeProposalApplyRequestSchema>;
export type AiNativeProposalRejectRequest = z.infer<typeof AiNativeProposalRejectRequestSchema>;
export type AiNativeDraftWriteReceipt = z.infer<typeof AiNativeDraftWriteReceiptSchema>;
export type AiNativeDraftListPage = z.infer<typeof AiNativeDraftListPageSchema>;
export type AiNativeDraftRevisionListPage = z.infer<typeof AiNativeDraftRevisionListPageSchema>;
export type AiNativeProposalListPage = z.infer<typeof AiNativeProposalListPageSchema>;
export type AiNativeDraftsErrorBody = z.infer<typeof AiNativeDraftsErrorSchema>;
export type AiNativeTemplateIndex = z.infer<typeof AiNativeTemplateIndexSchema>;
/* S11-B1 */
export type AiNativeDraftContractParseSummary = z.infer<typeof AiNativeDraftContractParseSummarySchema>;
export type AiNativeDraftRevisionContract = z.infer<typeof AiNativeDraftRevisionContractSchema>;
export type AiNativeDraftContractParameter = z.infer<typeof AiNativeDraftContractParameterSchema>;
export type AiNativeDraftPinValue = z.infer<typeof AiNativeDraftPinValueSchema>;
export type AiNativeDraftColdEntry = z.infer<typeof AiNativeDraftColdEntrySchema>;
