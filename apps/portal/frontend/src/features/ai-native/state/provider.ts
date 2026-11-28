/**
 * AI Native Loop — provider axis, capability read, consents and usage cost →
 * words (S8-A1, DX-250; hi-fi `S01:118`, `S01:57-58`, `S06:123`).
 *
 * Pure functions, no fetching. Every line is a projection of one server
 * value at one revision:
 *
 *  - the Context `provider` row reads `axes.provider` (state, runtime label,
 *    model profile); a test adapter is labelled a test adapter and is never
 *    called a provider; the absence states (`NOT_OBSERVED`, `NOT_CONNECTED`,
 *    `ADAPTER_NOT_REGISTERED`, `INCOMPATIBLE`) are typed absences with their
 *    reason;
 *  - the `policy` row names the egress policy digest and the data classes
 *    still waiting for consent;
 *  - cost prints the server's decimal string and currency verbatim; PARTIAL
 *    prints `priced_attempts/attempts`, never an amount; UNKNOWN prints its
 *    reason; metrics print `numerator/denominator` as integers the server
 *    sent, no percent and no division here.
 *
 * What this module never does: format or add a number, infer that a switch
 * or a consent is possible (the server's affordances decide), name a cache
 * hit from a fingerprint, or suggest another provider after a failure.
 */

import type {
  AiNativeActorUsageSummary,
  AiNativeAttemptProvider,
  AiNativeEgressClass,
  AiNativeEgressConsent,
  AiNativeProviderAxis,
  AiNativeProviderCapabilities,
  AiNativeProviderConnection,
  AiNativeProviderProfile,
  AiNativeReceiptFacts,
  AiNativeUsageCost,
  AiNativeUsageMetric,
  AiNativeUsageMetrics,
  PendingAttention,
  TurnFailedPayload,
} from "../api/types";
import { failureLabel, unsupported, type ContextRowView } from "./axes";
import { digestHead } from "./drafts";

/* -------------------------------------------------------------------------
 * Copy. The hi-fi draws the `provider` / `policy` rows (S01:118), the
 * `Switch provider` note (S06:123) and `provider unavailable` (00_loop_map
 * :184); every other sentence below is `[SUY RA]` for Vuong's PV12 review.
 * ---------------------------------------------------------------------- */

export const PROVIDER_TEXT = {
  /** `[SUY RA]` the opener of the Details Provider section from 01's curated rows. */
  openDetails: "Provider ›",
  openDetailsTitle: "provider details · connections, profiles, contract, consents, usage · reads only while open",
  drawerLabel: "Provider",
  /** S06:123 `Switch provider`; the select only while `provider.select` is enabled (Q-17). */
  switchLabel: "Switch provider",
  /** `[SUY RA copy]` the S8-2 confirmation (DX-240, UXB-T093). */
  switchConfirm: (profile: string) => `Next turns use ${profile}; it needs its own egress consent`,
  switchGo: "Switch",
  switchKeep: "Keep current",
  /** `[SUY RA]` after the 200: the stored preference, never "selected" before the snapshot says so. */
  switchRecorded: (preferenceId: string, profile: string) => `switch recorded · ${preferenceId} · ${profile} · effective at the next attempt`,
  switchRefused: "not switched",
  /** `[SUY RA copy]` consent card (Q-16, D-7). */
  consentTitle: (classes: readonly string[], profile: string) => `Allow ${classes.join(" · ")} for ${profile}?`,
  consentBody: (digest16: string) => `egress policy ${digest16} · only future turns · nothing already sent is recalled`,
  consentAllow: "Allow for this provider",
  consentAllowTitle: "provider.consent · records your consent for these data classes under this policy · future turns only",
  consentNotNow: "Not now",
  consentNotNowTitle: "hides this card for this attempt · nothing is sent · the session still waits for consent",
  consentSent: "sent · waiting for the session to refresh",
  consentAllowed: (consentId: string) => `allowed · ${consentId}`,
  consentRefused: "not allowed",
  consentKind: "egress consent",
  /** `[SUY RA]` the revoke confirmation (DX-239: future egress only, never a recall claim). */
  revokeLabel: "Revoke",
  revokeKeep: "Keep consent",
  revokeLine: "blocks future turns only · nothing already sent is recalled",
  revokeRefused: "not revoked",
  /** `[SUY RA]` provider error states (DX-242; brief S8-A1). */
  authRevoked: "provider access revoked · reconnect in provider settings",
  quotaLimited: "quota limited",
  nothingSent: "nothing was sent to a provider",
  retryLabel: "Retry turn",
  retryDoes: "new attempt of the same turn · your message is not sent again · the same provider profile, no fallback",
  retryAbsent: "the session has not offered a retry for this turn yet",
  retryNotRetryable: "the provider marked this turn as not retryable",
  /** S9-F12 (F11-01): the screen's recover card, when the consent card owns the one Retry. */
  retryOnConsentCard: "Retry is on the consent card · it appears there once the data classes are allowed",
  /** `[SUY RA]` drawer typed absences. */
  readingCapabilities: "reading provider capabilities…",
  readingConsents: "reading consents…",
  readingUsage: "reading usage…",
  noConsents: "no consent recorded for you in this workspace",
  noAttempts: "no attempt yet · nothing reported",
  costNotPublished: "NOT_PUBLISHED · usage cost is not enabled here",
  metricsNotPublished: "NOT_PUBLISHED · usage metrics are not enabled here",
} as const;

/* -------------------------------------------------------------------------
 * Context rows
 * ---------------------------------------------------------------------- */

const AXIS_ABSENCE: Record<string, string> = {
  NOT_OBSERVED: "no attempt or capability read yet",
  NOT_CONNECTED: "no provider connection for you here",
  ADAPTER_NOT_REGISTERED: "no provider adapter in this deployment",
  INCOMPATIBLE: "provider contract not supported",
};

/** The runtime label in words: a test adapter is never a provider. */
export function runtimeWords(label: string | null): string {
  if (label === "TEST_ADAPTER") return "test adapter · scripted, in process";
  if (label === "REAL_PROVIDER") return "AI provider";
  if (label === "NOT_ENABLED") return "not enabled";
  return label === null ? "runtime not reported" : unsupported(label);
}

/** The Context `provider` row from `axes.provider` (S01:118, DX-241). Titles start with the value. */
export function providerRow(axis: AiNativeProviderAxis): ContextRowView {
  const reason = AXIS_ABSENCE[axis.state];
  if (reason) {
    const value = `${axis.state} · ${reason}`;
    return { key: "provider", value, absent: true, title: `${value} · nothing was sent to a provider` };
  }
  if (axis.state === "TEST_ADAPTER" || axis.state === "REAL_PROVIDER") {
    const value = `${axis.runtime_label ?? axis.state} · ${axis.model_profile_ref ?? "no model profile bound"}`;
    const source = axis.selection_source ? ` · selected by ${axis.selection_source}` : "";
    return { key: "provider", value, absent: axis.model_profile_ref === null, title: `${value} · ${runtimeWords(axis.runtime_label ?? axis.state)}${source}` };
  }
  const value = unsupported(axis.state);
  return { key: "provider", value, absent: true, title: value };
}

/** The Context `policy` row: the egress policy digest and the classes still waiting for consent (S01:118). */
export function policyRow(axis: AiNativeProviderAxis): ContextRowView {
  const head = `egress policy · ${digestHead(axis.egress_policy_digest, 16)}`;
  const missing = axis.consent_missing_classes;
  const value = missing.length > 0 ? `${head} · consent needed · ${missing.join(" · ")}` : head;
  return {
    key: "policy",
    value,
    absent: false,
    title: `${value} · ${axis.egress_policy_digest} · decided by the deployment policy · a consent covers future turns only`,
  };
}

/* -------------------------------------------------------------------------
 * Consent card and provider failures
 * ---------------------------------------------------------------------- */

export interface ConsentCardModel {
  profile: string;
  classes: AiNativeEgressClass[];
  digest: string;
  /** Local dismiss key: one attempt, one profile, one class set. */
  key: string;
}

/**
 * The egress consent card (Q-16): on attention `EGRESS_CONSENT`, or on a
 * failed attempt `EGRESS_CONSENT_REQUIRED`, while the axis lists missing
 * classes. Null otherwise — the browser never decides a consent is needed.
 */
export function consentCardModel(
  axis: AiNativeProviderAxis | undefined,
  attention: readonly PendingAttention[],
  failure: { attemptId: string | null; code: string } | null,
): ConsentCardModel | null {
  if (!axis || axis.consent_missing_classes.length === 0) return null;
  const asked = attention.find((item) => item.kind === "EGRESS_CONSENT") ?? null;
  const failed = failure?.code === "EGRESS_CONSENT_REQUIRED";
  if (!asked && !failed) return null;
  const profile = asked?.ref ?? axis.model_profile_ref;
  if (!profile) return null;
  const classes = [...axis.consent_missing_classes];
  return { profile, classes, digest: axis.egress_policy_digest, key: `${failure?.attemptId ?? "no-attempt"}|${profile}|${classes.join(",")}` };
}

/** The provider error states the shared card words (DX-242); EGRESS_CONSENT_REQUIRED has the consent card instead. */
export const PROVIDER_FAILURE_CODES: ReadonlySet<string> = new Set([
  "AUTH_REVOKED",
  "QUOTA_EXCEEDED",
  "EGRESS_POLICY_DENIED",
  "PROVIDER_PROFILE_UNAVAILABLE",
  "PROVIDER_CONTRACT_INCOMPATIBLE",
  "EGRESS_CLASS_UNKNOWN",
]);

/**
 * The line of a provider failure: `provider access revoked · reconnect in
 * provider settings`, `quota limited · retry after <n> s` (the server's
 * seconds verbatim), the consumer refusals with `nothing was sent`. Never a
 * fallback suggestion, never another provider.
 */
export function providerFailureLine(payload: Pick<TurnFailedPayload, "code" | "retry_after_seconds">): string | null {
  if (!PROVIDER_FAILURE_CODES.has(payload.code)) return null;
  if (payload.code === "AUTH_REVOKED") return PROVIDER_TEXT.authRevoked;
  if (payload.code === "QUOTA_EXCEEDED") {
    return payload.retry_after_seconds !== null ? `${PROVIDER_TEXT.quotaLimited} · retry after ${payload.retry_after_seconds} s` : PROVIDER_TEXT.quotaLimited;
  }
  return `${failureLabel(payload.code)} · ${PROVIDER_TEXT.nothingSent}`;
}

// S8-A-F1
/**
 * True when the S8 provider card words this failure (same attempt): the
 * screen's generic recover card then stays silent, so one failure is drawn
 * once with one Retry. Without the provider axis (flag off) never.
 */
export function providerOwnsFailure(axis: AiNativeProviderAxis | undefined, payload: Pick<TurnFailedPayload, "code" | "retry_after_seconds">): boolean {
  return axis !== undefined && providerFailureLine(payload) !== null;
}

/** The revoke receipt, verbatim ids (`revoked · egr_… · egc_…`). */
export function revokeReceiptLine(consent: AiNativeEgressConsent): string {
  return `revoked · ${consent.revoked?.revocation_id ?? "revocation id not published"} · ${consent.consent_id}`;
}
// end S8-A-F1

/* -------------------------------------------------------------------------
 * Capability read (Details · Provider)
 * ---------------------------------------------------------------------- */

const CAPABILITY_ABSENCE: Record<string, string> = {
  PROVIDER_NOT_CONNECTED: "no provider connection for you here",
  PROVIDER_ADAPTER_NOT_REGISTERED: "no provider adapter in this deployment",
  BRIDGE_UNAVAILABLE: "the provider bridge did not answer",
  PROVIDER_CONTRACT_INCOMPATIBLE: "provider contract not supported",
  CAPABILITY_REFUSED: "the bridge's capability was refused by policy",
};

/** The head line of the capability read: source and typed absence. */
export function capabilityHead(capabilities: AiNativeProviderCapabilities): { value: string; absent: boolean } {
  if (capabilities.absence) {
    return { value: `${capabilities.absence} · ${CAPABILITY_ABSENCE[capabilities.absence] ?? unsupported(capabilities.absence)}`, absent: true };
  }
  const admitted = capabilities.profiles.filter((profile) => profile.admitted).length;
  return { value: `${capabilities.source} · ${capabilities.bridge_version ?? "bridge version not published"} · admitted ${admitted} of ${capabilities.profiles.length}`, absent: false };
}

/** One connection by index (never a connection_ref); NOT_ENABLED is never "connected". */
export function connectionLine(connection: AiNativeProviderConnection): string {
  return `#${connection.index} · ${connection.state} · ${connection.auth_mode} · ${connection.billing_mode} · owner ${connection.connection_owner}`;
}

/** The contract line: version and compatibility as the server judged it. */
export function contractLine(capabilities: AiNativeProviderCapabilities): { value: string; absent: boolean } {
  const contract = capabilities.contract;
  if (!contract) return { value: "NOT_PUBLISHED · no contract read", absent: true };
  return {
    value: `${contract.contract_version} · ${contract.compatible ? "compatible" : `INCOMPATIBLE · ${contract.incompatibility ?? "reason not published"}`} · ${contract.exchange_loop_mode}`,
    absent: !contract.compatible,
  };
}

/** A capability limit: the bridge's integer verbatim, a typed absence when it publishes none (never 0). */
export function limitText(value: number | null): string {
  return value === null ? "not published" : String(value);
}

export interface ProfileView {
  ref: string;
  head: string;
  admitted: boolean;
  rows: { k: string; v: string; absent: boolean }[];
}

const NOT_ADMITTED_WORDS: Record<string, string> = {
  RUNTIME_NOT_ENABLED: "runtime not enabled",
  CONNECTION_NOT_CONNECTED: "no connected account for it",
  CONTRACT_INCOMPATIBLE: "provider contract not supported",
  EGRESS_NOT_ADMITTED: "the egress policy admits no conversation for it",
};

/** One profile of the capability read: admission with its reason, features, limits, cache, usage, egress rules. */
export function profileView(profile: AiNativeProviderProfile): ProfileView {
  const reason = profile.not_admitted_reason;
  const admission = profile.admitted
    ? "admitted"
    : `not admitted · ${reason ? `${reason} · ${NOT_ADMITTED_WORDS[reason] ?? unsupported(reason)}` : "reason not published"}`;
  const f = profile.features;
  const features = [
    f.streaming ? "streaming" : null,
    f.tool_calling ? "tool calling" : null,
    f.parallel_tool_calls ? "parallel tool calls" : null,
    f.images ? "images" : null,
    f.files ? "files" : null,
  ].filter((item): item is string => item !== null);
  return {
    ref: profile.model_profile_ref,
    head: `${profile.model_profile_ref} · ${runtimeWords(profile.runtime_label)}`,
    admitted: profile.admitted,
    rows: [
      { k: "admission", v: admission, absent: !profile.admitted },
      { k: "model", v: `${profile.provider} · ${profile.model} · ${profile.transport}`, absent: false },
      { k: "runtime", v: profile.runtime_label, absent: profile.runtime_label === "NOT_ENABLED" },
      { k: "account", v: `${profile.auth_mode} · ${profile.billing_mode} · owner ${profile.connection_owner}`, absent: false },
      { k: "features", v: `${features.length > 0 ? features.join(" · ") : "none declared"} · resume ${f.resume} · cancel ${f.cancel} · suspend ${f.max_suspend_seconds === null ? "not published" : `${f.max_suspend_seconds} s`}`, absent: false },
      {
        k: "limits",
        v: `context ${limitText(profile.limits.max_context_tokens)} · output ${limitText(profile.limits.max_output_tokens)} · tool calls per step ${limitText(profile.limits.max_tool_calls_per_step)}`,
        absent: false,
      },
      { k: "cache", v: `support ${profile.cache.support} · write ${profile.cache.write_category} · isolation ${profile.cache.isolation_scope}`, absent: profile.cache.support !== "SUPPORTED" },
      { k: "usage", v: `reporting ${profile.cache.usage_reporting} · mapping ${profile.usage.mapping_version} · cost ${profile.usage.cost_reported ? "reported" : "not reported"}`, absent: profile.cache.usage_reporting !== "REPORTED" },
      { k: "egress", v: Object.entries(profile.egress).map(([klass, rule]) => `${klass} ${rule}`).join(" · "), absent: false },
    ],
  };
}

/** Admitted profiles in bridge order: the only options the switch may offer. */
export function admittedProfiles(capabilities: AiNativeProviderCapabilities | null): AiNativeProviderProfile[] {
  return capabilities ? capabilities.profiles.filter((profile) => profile.admitted) : [];
}

/** The selected profile line of the capability read. */
export function selectedLine(capabilities: AiNativeProviderCapabilities): { value: string; absent: boolean } {
  const { model_profile_ref, selection_source } = capabilities.selected;
  return model_profile_ref
    ? { value: `${model_profile_ref} · ${selection_source}`, absent: false }
    : { value: `${selection_source} · no profile admitted`, absent: true };
}

/* -------------------------------------------------------------------------
 * Consents
 * ---------------------------------------------------------------------- */

export interface ConsentView {
  id: string;
  line: string;
  state: "VALID" | "REVOKED" | "STALE";
  detail: string;
  revocable: boolean;
}

/** One consent: VALID, REVOKED (terminal) or STALE (recorded under another policy digest, derived by the server's `valid`). */
export function consentView(consent: AiNativeEgressConsent): ConsentView {
  const state = consent.revoked ? "REVOKED" : consent.valid ? "VALID" : "STALE";
  const detail = consent.revoked
    ? `revoked ${consent.revoked.revocation_id} · ${consent.revoked.reason ?? "no reason given"} · future turns only`
    : `egress policy ${digestHead(consent.egress_policy_digest, 16)}${state === "STALE" ? " · the policy changed since · ask again" : ""}`;
  return {
    id: consent.consent_id,
    line: `${consent.consent_id} · ${state} · ${consent.classes.join(" · ")} · ${consent.model_profile_ref}`,
    state,
    detail,
    revocable: state === "VALID",
  };
}

/* -------------------------------------------------------------------------
 * Usage cost and metrics (DX-247, DX-248; Q-13)
 * ---------------------------------------------------------------------- */

/**
 * The cost line, verbatim: `PRICED · <amount> <currency>` with the server's
 * decimal string, `UNKNOWN · <reason>`, `SUBSCRIPTION_QUOTA_NOT_PRICED`,
 * `PARTIAL · <priced>/<attempts> priced` (never an amount). Absent cost
 * (usage v2 off) is a typed absence, never 0.
 */
export function costLine(cost: AiNativeUsageCost | undefined): { value: string; absent: boolean } {
  if (!cost) return { value: PROVIDER_TEXT.costNotPublished, absent: true };
  switch (cost.state) {
    case "PRICED":
      return cost.amount !== null && cost.currency !== null
        ? { value: `PRICED · ${cost.amount} ${cost.currency}`, absent: false }
        : { value: "PRICED · amount not published", absent: true };
    case "UNKNOWN":
      return { value: `UNKNOWN · ${cost.reason ?? "reason not published"}`, absent: true };
    case "SUBSCRIPTION_QUOTA_NOT_PRICED":
      return { value: "SUBSCRIPTION_QUOTA_NOT_PRICED", absent: true };
    case "PARTIAL":
      return cost.priced_attempts !== undefined && cost.attempts !== undefined
        ? { value: `PARTIAL · ${cost.priced_attempts}/${cost.attempts} priced`, absent: true }
        : { value: "PARTIAL · priced attempts not published", absent: true };
    default:
      return { value: unsupported(String((cost as { state: string }).state)), absent: true };
  }
}

/** One metric: `<state> · <numerator>/<denominator>` as the server sent them (no percent, no division). */
export function metricLine(metric: AiNativeUsageMetric): string {
  if (metric.numerator === null && metric.denominator === null) return metric.state;
  const numerator = metric.numerator === null ? "not reported" : String(metric.numerator);
  const denominator = metric.denominator === null ? "not reported" : String(metric.denominator);
  return `${metric.state} · ${numerator}/${denominator}`;
}

/** The three metrics in the server's key order, each named by its key. */
export function metricsRows(metrics: AiNativeUsageMetrics | undefined): { k: string; v: string; absent: boolean }[] {
  if (!metrics) return [{ k: "metrics", v: PROVIDER_TEXT.metricsNotPublished, absent: true }];
  return (["token_cache_read_rate", "request_cache_hit_rate", "usage_observability"] as const).map((key) => ({
    k: key,
    v: metricLine(metrics[key]),
    absent: metrics[key].state !== "MEASURED",
  }));
}

/** Which profile answered an attempt (its binding); null = no binding recorded. */
export function attemptProviderText(provider: AiNativeAttemptProvider | null | undefined): string {
  if (provider === undefined) return "provider not published";
  if (provider === null) return "no provider binding";
  return `${provider.model_profile_ref} · ${runtimeWords(provider.runtime_label)} · ${provider.selection_source}`;
}

/** The receipt facts of an attempt, verbatim (`cache WARM_READ` is the receipt's word, not a fingerprint guess). */
export function factsText(facts: AiNativeReceiptFacts | null | undefined): string {
  if (facts === undefined) return "receipt facts not published";
  if (facts === null) return "no receipt facts";
  return `cache ${facts.cache_outcome} · receipt ${facts.receipt_availability} · mapping ${facts.mapping_version}`;
}

/** The actor usage head: sessions and the server's window, completeness kept. */
export function actorUsageHead(summary: AiNativeActorUsageSummary): string {
  return `${summary.workspace_id} · sessions ${summary.sessions} · ${summary.availability}${summary.complete ? "" : " · incomplete · more sessions than one read holds"}`;
}
