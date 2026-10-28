# P2B contract delta (for the FE agent) · S12 P2B · draft 2 (corrected to the as-built)

Owner: P2B (backend). Source of truth after merge: `apps/control-api/src/ai-native/preferences/preferences.contract.ts` (zod) and
`packages/contracts/openapi/ai-native-session.openapi.json` (paths + components below), generated type
`packages/contracts/generated/ai-native-session.d.ts`. Everything here is additive; no existing field changes meaning.
If the as-built note (`S12_P2B_ASBUILT.md`) differs from this draft, the as-built wins.

## 1. Server-side user preferences (A2 §13.7)

Per **user** (keyed by the authenticated actor's user id, not by workspace). Preferences shape display and defaults only:
they never grant a permission, never widen a limit, never select a provider profile for a session by themselves, and are
never readable by another user. Gate: `FEATURE_AI_NATIVE` (404 `AI_NATIVE_NOT_ENABLED` when off); Portal session (401).
Responses carry `cache-control: private, no-store` and a strong `ETag` that includes the user id (a cached body of user A
can never validate for user B). The browser must drop its copy on logout / user switch (`auth.expired`, 401) and re-read.

### 1.1 Routes

| operationId | method + path | CSRF | success | refusals |
|---|---|---|---|---|
| `aiNativeUserPreferencesGetV1` | `GET /api/v1/quantbt/ai-native/preferences` | no | 200 `AiNativeUserPreferences` (304 on `If-None-Match`) | 401, 404 `AI_NATIVE_NOT_ENABLED`, 400 `AI_NATIVE_PREFERENCES_INVALID` (any query) |
| `aiNativeUserPreferencesSaveV1` | `POST /api/v1/quantbt/ai-native/preferences/revisions` | `x-portal-csrf` + Origin | 201 new revision, 200 replay (same `idempotency_key` + same body) → `AiNativeUserPreferencesSaveResult` | 400 `AI_NATIVE_PREFERENCES_INVALID` (invalid body); 403 origin/CSRF; 409 `AI_NATIVE_PREFERENCES_REVISION_CONFLICT` (details `{ current_preferences_seq }`); 409 `AI_NATIVE_IDEMPOTENCY_CONFLICT`; 422 `AI_NATIVE_PREFERENCE_OUT_OF_LIMIT` (details `{ field_path: "budget_defaults.<field>" (string), limit: number }`); 409 `PROVIDER_PROFILE_NOT_ADMITTED` (model profile not admitted for this actor now, or provider off) |

A save is a full replacement of `values` against the revision read (`expected_seq`, CAS; 0 = never saved).

### 1.2 Shapes (zod names; openapi components carry the same names)

```ts
AiNativeUserPreferenceValues = {
  layout: {
    context_panel: "OPEN" | "COLLAPSED" | null,
    details_drawer: "OPEN" | "CLOSED" | null,
    landing: "LOOP_MAP" | "LAST_SESSION" | null,
  },
  chart_view: {
    default_range: "1D" | "1W" | "1M" | "3M" | "1Y" | "ALL" | null,
    price_scale: "LINEAR" | "LOG" | null,
    volume_pane: "SHOWN" | "HIDDEN" | null,
  },
  /** A default the browser may pre-fill into the session provider preference; never applied server-side by itself. */
  model_profile_ref: string /* ^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$ */ | null,
  budget_defaults: {
    analysis_cpu_ms: int 1..30000 | null,
    analysis_wall_ms: int 1..60000 | null,
    analysis_max_bars: int 1..8192 | null,
    batch_max_nodes: int 1..9 | null,   // also ≤ AI_NATIVE_BATCH_MAX_NODES at save time
  },
  display: {
    theme: "SYSTEM" | "LIGHT" | "DARK" | null,
    density: "COMFORTABLE" | "COMPACT" | null,
    time_zone: "UTC" | "LOCAL" | null,
    language: "en" | null,
  },
}  // every object .strict(); null = not set (render "not set", never a default value as if chosen)

AiNativeUserPreferences = {
  schema_version: "ai_native.user_preferences.v1",
  user_id: string,                    // always the reading actor
  seq: int >= 0,                      // 0 = never saved (every value null)
  values: AiNativeUserPreferenceValues,
  model_profile: {
    ref: string | null,
    state: "NOT_SET" | "ADMITTED" | "NOT_ADMITTED" | "UNKNOWN",
    reason: "PROVIDER_NOT_ENABLED" | "CAPABILITIES_NOT_READ" | "NOT_IN_ADMITTED_PROFILES" | null,
  },                                  // from the last capability read of this actor; a GET never calls the bridge
  budget_limits: { analysis_cpu_ms: int, analysis_wall_ms: int, analysis_max_bars: int, batch_max_nodes: int },
  budget_effective: { analysis_cpu_ms: int|null, analysis_wall_ms: int|null, analysis_max_bars: int|null, batch_max_nodes: int|null }, // min(saved, today's limit)
  budget_clamped: Array<"analysis_cpu_ms" | "analysis_wall_ms" | "analysis_max_bars" | "batch_max_nodes">, // saved value above today's limit
  grants: "NONE",                     // literal: preferences never grant anything
  updated_at_utc_ms: int | null,
  etag: string,
  as_of_utc_ms: int,
}

AiNativeUserPreferencesSaveRequest = { expected_seq: int >= 0, values: AiNativeUserPreferenceValues, idempotency_key: AiNativeIdempotencyKey }
AiNativeUserPreferencesSaveResult  = { schema_version: "ai_native.user_preferences_save.v1", preferences: AiNativeUserPreferences, replayed: boolean }
```

New error codes (appended to `AI_NATIVE_ERROR_CODES`): `AI_NATIVE_PREFERENCES_INVALID`, `AI_NATIVE_PREFERENCES_REVISION_CONFLICT`, `AI_NATIVE_PREFERENCE_OUT_OF_LIMIT`.
Error body: `AiNativeMemoryError` (details gain optional `current_preferences_seq`, `limit`).

FE guidance: show `budget_effective` (not the saved value) as the default in forms, and a `clamped to today's limit` note for
names in `budget_clamped`; `model_profile.state` other than `ADMITTED` = show the saved ref with the reason, never pre-select it.

## 2. Other additive contract changes in P2B (FE-visible)

- Readout diagnosis `EXECUTION` row: new basis codes when native run status is read from the Run Library (`RUN_LIBRARY_STATUS`,
  `NATIVE_RUNS_COMPLETED`, `NATIVE_RUN_FAILED`, `NATIVE_RUN_CANCELLED`, `NATIVE_RUN_RECOVERY_REQUIRED`, `NATIVE_RUNS_IN_PROGRESS`).
  Basis is a free code list already; no schema change. `OK` is now possible for EXECUTION (all scoped native runs `COMPLETED`).
- Dispatch reconcile receipts may carry the existing outcome `OUTCOME_UNKNOWN` with new reason codes
  `PREFLIGHT_STALE_AFTER_TTL` / `INTENT_CONFLICT_COLLAPSED` (BR-14 consumer half). Reason codes are free strings; no schema change.
- **Schema addition** `AiNativeReconcileReceipt.candidate_run_ids?: QuantbtRunId[] (≤ 8)`: present only when a post-TTL reconcile
  scanned the Run Library (empty list = scanned, nothing matched). Unproven: answer stays `UNKNOWN`, `run_id` null, nothing linked.
  FE: show as "possible runs — open in Run Library", never as the command's run.
- **Schema addition** `AiNativeReuseVerification.native.authority?` `{ basis: "RUN_LIBRARY_STATUS_AND_HUB_CORE", hub_requested_spec_digest,
  hub_revision, engine_version, dataset_binding_digest, manifest_digest (all string|null), snapshot: "NOT_RE_RESOLVED" }` when a declared
  reuse was checked scope-only against the authority (BR-72).
- Readout `EVIDENCE` row may gain basis `EVIDENCE_READY_AT_AUTHORITY` (status unchanged).
- Analysis `market.resolve_context` / bars with `source_kind DATASET`: still the typed refusal (`MARKET_BINDING_NOT_RESOLVABLE` 422 on
  the agent path; bars page `reason_code DATASET_BARS_NOT_READABLE_IN_CONTROL_API`, no bars). Venue klines never substitute.
