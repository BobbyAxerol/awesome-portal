/**
 * S11-K1 (A: §5.2 "budget refs", audit 5.3) · the budget ref a bridge request
 * names, derived and resolvable.
 *
 * DX-310 stays: there is no second budget. Each budget has one authority at
 * its execution service (analysis allowance / governor, preview allowance,
 * probe allowance, batch run budget, review attempts per scope) and the
 * context budget is the ledger's estimate (reported, never used to truncate
 * silently, DX-S11-C1-9). The ref only names that set of authorities as a
 * versioned document: `budget:v1:<16 hex>` = the first 16 hex of the sha256
 * of the canonical `ai_native.budget_authority.v1` document. The planner
 * records the document with the plan (`context_plan.budget_authority`) and
 * the ref in the ledger (`budget.budget_ref`), so the ref resolves from the
 * attempt it was sent for, and `resolveBudgetRef` re-verifies it.
 *
 * Model token / cost enforcement is provider-native and not here (P, BR-99):
 * the document says so (`model_tokens.enforcement`). A plan without a
 * recorded document (ANX-01, or a context v1 plan before S11-K1) keeps
 * `budget:anx01_default` byte for byte.
 *
 * What it never does: count, reserve or refuse anything, read a store, or
 * invent a cap a service does not hold (an absent setting is null).
 */

import type { ControlApiConfig } from "../../config";
import { canonicalJson, sha256Digest } from "./canonical";

export const BUDGET_AUTHORITY_SCHEMA_VERSION = "ai_native.budget_authority.v1";
export const ANX01_BUDGET_REF = "budget:anx01_default";
export const BUDGET_REF_PREFIX = "budget:v1:";

export type BudgetCapsConfig = Partial<Pick<ControlApiConfig,
  | "AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES" | "AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS" | "AI_NATIVE_PREVIEW_ALLOWANCE" | "AI_NATIVE_PROBE_ALLOWANCE"
  | "AI_NATIVE_BATCH_RUN_BUDGET" | "AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE">>;

export interface BudgetAuthority {
  schema_version: typeof BUDGET_AUTHORITY_SCHEMA_VERSION;
  context: { limit_tokens: number; method: "CHARS_DIV_4"; estimate: true; enforcement: "REPORTED_IN_LEDGER" };
  /** One row per budget, named by the service that holds it; the value is that service's configured cap (null = not configured here). */
  services: Array<{ budget: string; authority: string; caps: Record<string, number | null> }>;
  model_tokens: { enforcement: "PROVIDER_NATIVE"; owner: "P" };
}

const capOf = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The authority document of this deployment and its ref (deterministic for the same caps and context budget). */
export function budgetAuthorityOf(config: BudgetCapsConfig, contextLimitTokens: number): { ref: string; authority: BudgetAuthority } {
  const authority: BudgetAuthority = {
    schema_version: BUDGET_AUTHORITY_SCHEMA_VERSION,
    context: { limit_tokens: contextLimitTokens, method: "CHARS_DIV_4", estimate: true, enforcement: "REPORTED_IN_LEDGER" },
    services: [
      { budget: "ANALYSIS_ALLOWANCE", authority: "analysis/governor.service",
        caps: { analyses: capOf(config.AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES), cpu_ms: capOf(config.AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS) } },
      { budget: "PREVIEW_ALLOWANCE", authority: "authoring/preview", caps: { previews: capOf(config.AI_NATIVE_PREVIEW_ALLOWANCE) } },
      { budget: "PROBE_ALLOWANCE", authority: "experiments/experiments.service", caps: { probes: capOf(config.AI_NATIVE_PROBE_ALLOWANCE) } },
      { budget: "BATCH_RUN_BUDGET", authority: "experiments/batch", caps: { runs: capOf(config.AI_NATIVE_BATCH_RUN_BUDGET) } },
      { budget: "REVIEW_ATTEMPTS", authority: "memory/reviews.service", caps: { attempts_per_scope: capOf(config.AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE) } },
    ],
    model_tokens: { enforcement: "PROVIDER_NATIVE", owner: "P" },
  };
  return { ref: budgetRefOf(authority), authority };
}

export function budgetRefOf(authority: BudgetAuthority): string {
  return `${BUDGET_REF_PREFIX}${sha256Digest(canonicalJson(authority)).replace(/^sha256:/, "").slice(0, 16)}`;
}

export type BudgetRefResolution =
  | { state: "RESOLVED"; ref: string; authority: BudgetAuthority }
  | { state: "ANX01_DEFAULT"; ref: typeof ANX01_BUDGET_REF }
  | { state: "DIGEST_MISMATCH"; ref: typeof ANX01_BUDGET_REF };

/** The budget ref of a stored plan: the recorded document when it verifies against its ref, else the ANX-01 constant. */
export function resolveBudgetRef(contextPlan: unknown): BudgetRefResolution {
  const recorded = (contextPlan as { budget_authority?: { ref?: unknown; authority?: unknown } } | null)?.budget_authority;
  if (!recorded || typeof recorded.ref !== "string" || !recorded.authority || typeof recorded.authority !== "object") return { state: "ANX01_DEFAULT", ref: ANX01_BUDGET_REF };
  const authority = recorded.authority as BudgetAuthority;
  if (authority.schema_version !== BUDGET_AUTHORITY_SCHEMA_VERSION || budgetRefOf(authority) !== recorded.ref) return { state: "DIGEST_MISMATCH", ref: ANX01_BUDGET_REF };
  return { state: "RESOLVED", ref: recorded.ref, authority };
}
