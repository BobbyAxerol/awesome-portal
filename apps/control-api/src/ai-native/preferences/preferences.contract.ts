/**
 * S12-P2B · server-side user preferences (A2 §13.7 "Personalized UX không
 * biến thành quyền mới"; DX-P2B-05).
 *
 * Preferences belong to one user (the authenticated actor), not to a
 * workspace or a session: layout, chart view, a default model profile the
 * actor is admitted to, budget defaults inside today's limits, and display.
 * A save is a full replacement of `values` as a gapless append-only revision
 * against the revision read (`expected_seq`, CAS); a replay of the same key
 * and body answers the stored revision.
 *
 * What these shapes never carry or do: a grant, a role, a limit above the
 * deployment's, a provider selection applied server-side (the model profile
 * is a default the browser may pre-fill into the session provider preference,
 * re-checked there), another user's values, or a workspace invariant. The zod
 * schemas mirror the openapi components of `ai-native-session.openapi.json`
 * one to one.
 */

import { z } from "zod";

import { AI_NATIVE_ANALYSIS_LIMITS, AiNativeIdempotencyKeySchema } from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const SeqSchema = z.number().int().min(0).max(2_147_483_647);

export const AiNativeUserPreferenceRevisionIdSchema = z.string().length(24).regex(/^upr_[a-z2-7]{20}$/);

/** The model profile grammar of the deployment default (`AI_NATIVE_DEFAULT_MODEL_PROFILE`). */
export const AiNativePreferenceModelProfileRefSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/);

/** Hard ceilings of a budget default (the analysis_v1 profile caps and the batch node cap); a save is also bounded by today's settings. */
export const AI_NATIVE_PREFERENCE_BUDGET_CEILINGS = Object.freeze({
  analysis_cpu_ms: AI_NATIVE_ANALYSIS_LIMITS.cpuMs,
  analysis_wall_ms: AI_NATIVE_ANALYSIS_LIMITS.wallMs,
  analysis_max_bars: AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax,
  batch_max_nodes: 9,
});

export const AI_NATIVE_PREFERENCE_BUDGET_FIELDS = ["analysis_cpu_ms", "analysis_wall_ms", "analysis_max_bars", "batch_max_nodes"] as const;
export type AiNativePreferenceBudgetField = (typeof AI_NATIVE_PREFERENCE_BUDGET_FIELDS)[number];

const budgetOf = (max: number) => z.number().int().min(1).max(max).nullable();

export const AiNativeUserPreferenceValuesSchema = z.object({
  layout: z.object({
    context_panel: z.enum(["OPEN", "COLLAPSED"]).nullable(),
    details_drawer: z.enum(["OPEN", "CLOSED"]).nullable(),
    landing: z.enum(["LOOP_MAP", "LAST_SESSION"]).nullable(),
  }).strict(),
  chart_view: z.object({
    default_range: z.enum(["1D", "1W", "1M", "3M", "1Y", "ALL"]).nullable(),
    price_scale: z.enum(["LINEAR", "LOG"]).nullable(),
    volume_pane: z.enum(["SHOWN", "HIDDEN"]).nullable(),
  }).strict(),
  /** A default the browser may pre-fill into the session provider preference; never applied server-side by itself. */
  model_profile_ref: AiNativePreferenceModelProfileRefSchema.nullable(),
  budget_defaults: z.object({
    analysis_cpu_ms: budgetOf(AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.analysis_cpu_ms),
    analysis_wall_ms: budgetOf(AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.analysis_wall_ms),
    analysis_max_bars: budgetOf(AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.analysis_max_bars),
    batch_max_nodes: budgetOf(AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.batch_max_nodes),
  }).strict(),
  display: z.object({
    theme: z.enum(["SYSTEM", "LIGHT", "DARK"]).nullable(),
    density: z.enum(["COMFORTABLE", "COMPACT"]).nullable(),
    time_zone: z.enum(["UTC", "LOCAL"]).nullable(),
    language: z.enum(["en"]).nullable(),
  }).strict(),
}).strict();

/** Every value not set (a user who never saved). */
export const AI_NATIVE_EMPTY_PREFERENCE_VALUES: AiNativeUserPreferenceValues = Object.freeze({
  layout: { context_panel: null, details_drawer: null, landing: null },
  chart_view: { default_range: null, price_scale: null, volume_pane: null },
  model_profile_ref: null,
  budget_defaults: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null },
  display: { theme: null, density: null, time_zone: null, language: null },
}) as AiNativeUserPreferenceValues;

const BudgetNumbersSchema = z.object({
  analysis_cpu_ms: z.number().int().min(0).max(MAX_SAFE),
  analysis_wall_ms: z.number().int().min(0).max(MAX_SAFE),
  analysis_max_bars: z.number().int().min(0).max(MAX_SAFE),
  batch_max_nodes: z.number().int().min(0).max(MAX_SAFE),
}).strict();

const BudgetEffectiveSchema = z.object({
  analysis_cpu_ms: z.number().int().min(1).max(MAX_SAFE).nullable(),
  analysis_wall_ms: z.number().int().min(1).max(MAX_SAFE).nullable(),
  analysis_max_bars: z.number().int().min(1).max(MAX_SAFE).nullable(),
  batch_max_nodes: z.number().int().min(1).max(MAX_SAFE).nullable(),
}).strict();

/** `GET preferences`: the reading actor's own preferences, what they mean today, and that they grant nothing. */
export const AiNativeUserPreferencesSchema = z.object({
  schema_version: z.literal("ai_native.user_preferences.v1"),
  /** Always the reading actor. */
  user_id: z.string().min(1).max(256),
  /** 0 = never saved (every value null). */
  seq: SeqSchema,
  values: AiNativeUserPreferenceValuesSchema,
  /** The saved model profile against the actor's last capability read; a GET never calls the bridge. */
  model_profile: z.object({
    ref: AiNativePreferenceModelProfileRefSchema.nullable(),
    state: z.enum(["NOT_SET", "ADMITTED", "NOT_ADMITTED", "UNKNOWN"]),
    reason: z.enum(["PROVIDER_NOT_ENABLED", "CAPABILITIES_NOT_READ", "NOT_IN_ADMITTED_PROFILES"]).nullable(),
  }).strict(),
  /** Today's limits a budget default is bounded by. */
  budget_limits: BudgetNumbersSchema,
  /** min(saved, today's limit); null = not set. */
  budget_effective: BudgetEffectiveSchema,
  /** Saved budget defaults above today's limit (a limit was lowered after the save). */
  budget_clamped: z.array(z.enum(AI_NATIVE_PREFERENCE_BUDGET_FIELDS)).max(AI_NATIVE_PREFERENCE_BUDGET_FIELDS.length),
  /** Preferences never grant a permission, a role or a limit. */
  grants: z.literal("NONE"),
  updated_at_utc_ms: UtcMsSchema.nullable(),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if ((value.seq === 0) !== (value.updated_at_utc_ms === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["updated_at_utc_ms"], message: "a saved revision names its time; none saved names none" });
  }
  if ((value.model_profile.ref === null) !== (value.model_profile.state === "NOT_SET") || value.model_profile.ref !== value.values.model_profile_ref) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["model_profile"], message: "the model profile state mirrors the saved ref" });
  }
  if ((value.model_profile.state === "ADMITTED" || value.model_profile.state === "NOT_SET") !== (value.model_profile.reason === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["model_profile", "reason"], message: "only a profile that is not admitted or unknown names a reason" });
  }
});

export const AiNativeUserPreferencesSaveRequestSchema = z.object({
  /** The revision the user read (0 = never saved): a moved revision is 409 AI_NATIVE_PREFERENCES_REVISION_CONFLICT. */
  expected_seq: SeqSchema,
  values: AiNativeUserPreferenceValuesSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeUserPreferencesSaveResultSchema = z.object({
  schema_version: z.literal("ai_native.user_preferences_save.v1"),
  preferences: AiNativeUserPreferencesSchema,
  replayed: z.boolean(),
}).strict();

/** `GET preferences` takes no query. */
export const AiNativeUserPreferencesGetV1RequestSchema = z.object({}).strict();
export const AiNativeUserPreferencesGetV1ResponseSchema = AiNativeUserPreferencesSchema;
/** `POST preferences/revisions`. */
export const AiNativeUserPreferencesSaveV1RequestSchema = AiNativeUserPreferencesSaveRequestSchema;
export const AiNativeUserPreferencesSaveV1ResponseSchema = AiNativeUserPreferencesSaveResultSchema;

export type AiNativeUserPreferenceValues = z.infer<typeof AiNativeUserPreferenceValuesSchema>;
export type AiNativeUserPreferences = z.infer<typeof AiNativeUserPreferencesSchema>;
export type AiNativeUserPreferencesSaveRequest = z.infer<typeof AiNativeUserPreferencesSaveRequestSchema>;
export type AiNativeUserPreferencesSaveResult = z.infer<typeof AiNativeUserPreferencesSaveResultSchema>;
