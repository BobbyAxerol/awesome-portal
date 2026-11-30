import { createHash } from "node:crypto";
import { accessDigest } from "./access-policy";
import { EXECUTION_PUBLICATION_CATALOGUE } from "./publication-source.generated";
import {
  loadPublicationCommissioning,
  type PublicationCommissioning,
  type PublicationCommissioningApproval,
} from "./publication-adapter";
import {
  loadApprovedManagerScorePolicy,
  managerScorePolicyHash,
  type ApprovedManagerScorePolicy,
  type ManagerScorePolicyApprovalPin,
  type ManagerScoreRuntimePolicyArtifact,
  type ManagerScoreRuntimeScope,
} from "./manager-score-runtime";
import { MANAGER_SCORE_FORMULA } from "./manager-score";
import {
  loadApprovedManagerRegimePolicy,
  managerRegimePolicyHash,
  type ApprovedManagerRegimePolicy,
  type ManagerRegimePolicyApprovalPin,
  type ManagerRegimePolicyArtifact,
} from "./manager-regime-runtime";
import { MANAGER_REGIME_FORMULA } from "./manager-regime";
import type { ManagerRegimeScope } from "./manager-regime-publication.contract";
import type { PortalRolePreset } from "../auth/owner-access.service";
import type { PortalCapability } from "../repos/owner-access";

/**
 * S7 Owner Policy Pack (owner decisions 2026-11-30, dark-by-default).
 *
 * Captures the approved Portal role preset matrix (`bobby` Owner, `stan` delegated Manager,
 * `thanhvuong` Custom) together with validated S7 builders for `qbts_prb_v1_1`,
 * `market_regime_robust_gaussian_v1_1`, `allocated_economic_capital`, and `PAPER_OKX_SWAP`
 * publication commissioning. Nothing here flips runtime flags, writes PG, or self-approves:
 * every policy builder routes through Core's existing pin-verified runtime loaders.
 */

export interface S7OwnerRolePresetSpec {
  readonly preset: PortalRolePreset;
  readonly displayName: string;
  readonly ownerAnchor: boolean;
  readonly defaultAccounts: readonly string[];
  readonly delegableByOwnerOnly: boolean;
  readonly grantedCapabilities: readonly PortalCapability[];
  readonly delegatedOperations: readonly string[];
  readonly hardRestrictions: readonly string[];
}

export const S7_OWNER_ROLE_PRESETS: Record<PortalRolePreset, S7OwnerRolePresetSpec> = {
  OWNER: {
    preset: "OWNER",
    displayName: "Owner",
    ownerAnchor: true,
    defaultAccounts: ["bobby"],
    delegableByOwnerOnly: false,
    grantedCapabilities: [
      "administration.users.manage",
      "administration.profile_access.manage",
      "governance.r1.read",
      "governance.r1.decide",
      "governance.r2.read",
      "governance.r2.decide",
      "governance.canary.read",
      "governance.canary.decide",
      "governance.live.read",
      "governance.live.decide",
    ],
    delegatedOperations: [
      "ALL_ADMINISTRATION_AND_GOVERNANCE",
      "DELEGATE_ADMIN_CAPABILITIES_WHEN_FLAG_ENABLED",
      "DESTRUCTIVE_ACCOUNT_LIFECYCLE",
    ],
    hardRestrictions: ["CANNOT_SELF_GRANT_VIA_MATRIX"],
  },
  MANAGER: {
    preset: "MANAGER",
    displayName: "Manager",
    ownerAnchor: false,
    defaultAccounts: ["stan"],
    delegableByOwnerOnly: true,
    grantedCapabilities: [
      "administration.profile_access.manage",
      "administration.users.manage",
    ],
    delegatedOperations: [
      "READ_ADMIN_ACCOUNTS_ROSTER_AND_DETAIL",
      "GRANT_OR_REVOKE_GOVERNANCE_CAPABILITIES_FOR_NON_OWNER_NON_SELF",
      "ISSUE_RENEW_OR_REVOKE_DR30_EXECUTION_GRANTS_FOR_NON_OWNER_NON_SELF",
    ],
    hardRestrictions: [
      "NO_DESTRUCTIVE_ACCOUNT_MUTATIONS",
      "CANNOT_DELEGATE_OR_REVOKE_ADMINISTRATION_CAPABILITIES",
      "CANNOT_SELF_GRANT_OR_SELF_REVOKE",
      "CANNOT_TARGET_OWNER_ANCHOR",
    ],
  },
  REVIEWER: {
    preset: "REVIEWER",
    displayName: "Reviewer",
    ownerAnchor: false,
    defaultAccounts: [],
    delegableByOwnerOnly: false,
    grantedCapabilities: [
      "governance.r1.read",
      "governance.r2.read",
      "governance.canary.read",
      "governance.live.read",
    ],
    delegatedOperations: ["READ_COMMISSIONED_GOVERNANCE_GATES"],
    hardRestrictions: ["NO_GOVERNANCE_DECIDE", "NO_ADMIN_ROUTES"],
  },
  CUSTOM: {
    preset: "CUSTOM",
    displayName: "Custom",
    ownerAnchor: false,
    defaultAccounts: ["thanhvuong"],
    delegableByOwnerOnly: false,
    grantedCapabilities: [],
    delegatedOperations: [
      "SCOPED_GOVERNANCE_OR_DR30_GRANTS_ASSIGNED_BY_OWNER_OR_MANAGER",
    ],
    hardRestrictions: ["NO_IMPLICIT_ADMIN_SURFACE"],
  },
  STANDARD_USER: {
    preset: "STANDARD_USER",
    displayName: "Standard user",
    ownerAnchor: false,
    defaultAccounts: [],
    delegableByOwnerOnly: false,
    grantedCapabilities: [],
    delegatedOperations: ["AUTHENTICATED_SELF_ACCESS_VIEW"],
    hardRestrictions: ["NO_ADMIN_OR_GOVERNANCE_GRANTS"],
  },
};

export const S7_QBTS_SCORE_POLICY_DEFAULT = {
  formula_id: MANAGER_SCORE_FORMULA,
  duration_key: "rolling_30d",
  observation_frequency: "1h",
  calendar: "CRYPTO_24X7",
  timezone: "UTC",
  currency: "USDT",
  cash_reference_id: "PORTFOLIO_NAV_USDT",
  cost_method: "NET_OF_FEES_FUNDING_SLIPPAGE",
  required_costs: ["fees", "funding", "slippage"] as const,
  stress_delta_bps: "5",
  anchors: {
    twr: ["-0.02", "0.08"] as const,
    sharpe: ["0", "0.15"] as const,
    mdd: ["0", "0.1"] as const,
    add: ["0", "0.04"] as const,
  },
  maturity: {
    minimum_samples: 24,
    minimum_complete_blocks: 4,
    minimum_duration_ms: 86_400_000,
  },
  canonical_decimal_places: 12,
  maximum_input_age_ms: 900_000,
  minimum_window_ms: 86_400_000,
  maximum_window_ms: 2_592_000_000,
} as const;

export const S7_REGIME_POLICY_DEFAULT = {
  formula_id: MANAGER_REGIME_FORMULA,
  horizon_ms: 86_400_000,
  min_neighbors: 12,
  min_effective_sample_size: "8",
  min_distinct_episodes: 4,
  max_distance: "3.5",
  max_feature_age_ms: 900_000,
  min_current_feature_coverage: "1",
  kernel_bandwidth: "0.75",
  max_reference_windows: 256,
  canonical_decimal_places: 12,
  empirical_quantiles: ["0.25", "0.75"] as const,
} as const;

export const S7_COMPOSITION_POLICY_DEFAULT = {
  weight_basis: "allocated_economic_capital" as const,
  partial_coverage_policy: "ALLOW_PARTIAL_COVERAGE" as const,
  idle_cash_policy: "INCLUDE_IDLE_CASH_IN_NAV_DENOMINATOR" as const,
  grouping_completeness_required: true,
  synthetic_weights_forbidden: true,
} as const;

const sha256Prefixed = (bytes: string | Uint8Array): string =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export interface S7ScorePolicyDraftInput {
  scope: ManagerScoreRuntimeScope;
  policy_id: string;
  approved_policy_id: string;
  policy_revision: string;
  approval_ref: string;
  calibration_snapshot_id: string;
  comparable_basis_id: string;
  block_manifest_id: string;
  stress_policy_id: string;
  formula_hash: string;
  calibration_cutoff_ms: number;
  issued_at_ms: number;
  approved_at_ms: number;
  valid_until_ms: number;
  as_of_ms: number;
  currency?: string;
}

/** Builds and pin-validates a `qbts_prb_v1_1` score policy draft through `loadApprovedManagerScorePolicy`. */
export function buildS7ScorePolicyDraft(input: S7ScorePolicyDraftInput): {
  artifact: ManagerScoreRuntimePolicyArtifact;
  artifact_bytes: string;
  approval_pin: ManagerScorePolicyApprovalPin;
  handle: ApprovedManagerScorePolicy;
} {
  const artifact: ManagerScoreRuntimePolicyArtifact = {
    schema_version: "portal.execution.manager-score-policy-runtime.v1",
    scope: input.scope,
    policy: {
      formula_id: S7_QBTS_SCORE_POLICY_DEFAULT.formula_id,
      qualification: "RUNTIME_APPROVED",
      policy_id: input.policy_id,
      policy_hash: sha256Prefixed("placeholder"),
      formula_hash: input.formula_hash,
      calibration_snapshot_id: input.calibration_snapshot_id,
      approved_policy_id: input.approved_policy_id,
      comparable_basis_id: input.comparable_basis_id,
      duration_key: S7_QBTS_SCORE_POLICY_DEFAULT.duration_key,
      observation_frequency: S7_QBTS_SCORE_POLICY_DEFAULT.observation_frequency,
      calendar: S7_QBTS_SCORE_POLICY_DEFAULT.calendar,
      timezone: S7_QBTS_SCORE_POLICY_DEFAULT.timezone,
      currency: input.currency ?? S7_QBTS_SCORE_POLICY_DEFAULT.currency,
      cash_reference_id: S7_QBTS_SCORE_POLICY_DEFAULT.cash_reference_id,
      cost_method: S7_QBTS_SCORE_POLICY_DEFAULT.cost_method,
      required_costs: [...S7_QBTS_SCORE_POLICY_DEFAULT.required_costs],
      block_manifest_id: input.block_manifest_id,
      stress_policy_id: input.stress_policy_id,
      stress_delta_bps: S7_QBTS_SCORE_POLICY_DEFAULT.stress_delta_bps,
      anchors: {
        twr: [...S7_QBTS_SCORE_POLICY_DEFAULT.anchors.twr] as [string, string],
        sharpe: [...S7_QBTS_SCORE_POLICY_DEFAULT.anchors.sharpe] as [string, string],
        mdd: [...S7_QBTS_SCORE_POLICY_DEFAULT.anchors.mdd] as [string, string],
        add: [...S7_QBTS_SCORE_POLICY_DEFAULT.anchors.add] as [string, string],
      },
      maturity: { ...S7_QBTS_SCORE_POLICY_DEFAULT.maturity },
      canonical_decimal_places: S7_QBTS_SCORE_POLICY_DEFAULT.canonical_decimal_places,
      issued_at_ms: input.issued_at_ms,
      calibration_cutoff_ms: input.calibration_cutoff_ms,
    },
    runtime_config: {
      maximum_input_age_ms: S7_QBTS_SCORE_POLICY_DEFAULT.maximum_input_age_ms,
      minimum_window_ms: S7_QBTS_SCORE_POLICY_DEFAULT.minimum_window_ms,
      maximum_window_ms: S7_QBTS_SCORE_POLICY_DEFAULT.maximum_window_ms,
      grid_method_ref: "method:hourly-utc-grid-v1",
      flow_adjustment_method_ref: "method:dietz-flow-adjusted-v1",
      ownership_method_ref: "method:partitioned-ownership-v1",
      fx_method_ref: "method:usdt-identity-v1",
    },
  };
  artifact.policy.policy_hash = managerScorePolicyHash(artifact.policy);
  const artifact_bytes = JSON.stringify(artifact);
  const approval_pin: ManagerScorePolicyApprovalPin = {
    artifact_sha256: sha256Prefixed(artifact_bytes),
    policy_id: artifact.policy.policy_id,
    policy_hash: artifact.policy.policy_hash,
    formula_hash: artifact.policy.formula_hash,
    approved_policy_id: input.approved_policy_id,
    policy_revision: input.policy_revision,
    approval_ref: input.approval_ref,
    approved_at_ms: input.approved_at_ms,
    valid_until_ms: input.valid_until_ms,
    scope: input.scope,
  };
  const loaded = loadApprovedManagerScorePolicy({
    artifact_bytes,
    approval_pin,
    scope: input.scope,
    as_of_ms: input.as_of_ms,
  });
  if (loaded.status !== "READY") {
    throw new Error(`S7_SCORE_POLICY_INVALID:${loaded.reason_codes.join(",")}`);
  }
  return { artifact, artifact_bytes, approval_pin, handle: loaded.handle };
}

export interface S7RegimePolicyDraftInput {
  scope: ManagerRegimeScope;
  policy_version: string;
  approved_policy_id: string;
  policy_revision: string;
  approval_ref: string;
  calibration_snapshot_id: string;
  calibration_hash: string;
  formula_hash: string;
  comparable_basis_id: string;
  feature_name: string;
  scaler_median: string;
  scaler_mad: string;
  venue?: string;
  currency?: string;
  calibration_cutoff_ms: number;
  frozen_at_ms: number;
  approved_at_ms: number;
  available_at_ms: number;
  valid_until_ms: number;
  as_of_ms: number;
}

/** Builds and pin-validates a `market_regime_robust_gaussian_v1_1` regime policy via `loadApprovedManagerRegimePolicy`. */
export function buildS7RegimePolicyDraft(input: S7RegimePolicyDraftInput): {
  artifact: ManagerRegimePolicyArtifact;
  artifact_bytes: string;
  approval_pin: ManagerRegimePolicyApprovalPin;
  handle: ApprovedManagerRegimePolicy;
} {
  const economic_domain =
    input.scope.environment === "live"
      ? "ACTUAL"
      : input.scope.environment === "sandbox"
        ? "SANDBOX"
        : "PAPER";
  const featureSchemaVersion = "price-only-regime-v1";
  const artifact: ManagerRegimePolicyArtifact = {
    schema_version: "portal.execution.manager-regime-policy-runtime.v1",
    scope: input.scope,
    policy: {
      formula_id: S7_REGIME_POLICY_DEFAULT.formula_id,
      qualification: "RUNTIME_APPROVED",
      policy_version: input.policy_version,
      policy_hash: sha256Prefixed("placeholder"),
      approved_policy_id: input.approved_policy_id,
      source_locator: `policy:${input.policy_version}`,
      feature_schema_version: featureSchemaVersion,
      features: [input.feature_name],
      calibration_snapshot_id: input.calibration_snapshot_id,
      calibration_hash: input.calibration_hash,
      calibration_cutoff_ms: input.calibration_cutoff_ms,
      frozen_at_ms: input.frozen_at_ms,
      scaler: [
        {
          feature: input.feature_name,
          median: input.scaler_median,
          mad: input.scaler_mad,
          source_locator: `scaler:${input.calibration_snapshot_id}`,
        },
      ],
      horizon_ms: S7_REGIME_POLICY_DEFAULT.horizon_ms,
      min_neighbors: S7_REGIME_POLICY_DEFAULT.min_neighbors,
      min_effective_sample_size: S7_REGIME_POLICY_DEFAULT.min_effective_sample_size,
      min_distinct_episodes: S7_REGIME_POLICY_DEFAULT.min_distinct_episodes,
      max_distance: S7_REGIME_POLICY_DEFAULT.max_distance,
      max_feature_age_ms: S7_REGIME_POLICY_DEFAULT.max_feature_age_ms,
      min_current_feature_coverage: S7_REGIME_POLICY_DEFAULT.min_current_feature_coverage,
      kernel_bandwidth: S7_REGIME_POLICY_DEFAULT.kernel_bandwidth,
      overlap_policy_id: "overlap:no-lookahead-v1",
      empirical_quantiles: [...S7_REGIME_POLICY_DEFAULT.empirical_quantiles],
      max_reference_windows: S7_REGIME_POLICY_DEFAULT.max_reference_windows,
      canonical_decimal_places: S7_REGIME_POLICY_DEFAULT.canonical_decimal_places,
    },
    feature_definition: {
      feature_schema_version: featureSchemaVersion,
      universe_id: `${input.venue ?? "OKX"}_SWAP`,
      venue: input.venue ?? "OKX",
      benchmark_ref: "benchmark:btc-usdt-swap",
      basket_construction_ref: "basket:equal-weight-major-v1",
      market_returns_ref: "returns:log-close-1h-v1",
      grid_ref: "grid:utc-closed-1h-v1",
      calendar_ref: "calendar:crypto-24x7-v1",
      timezone_ref: "UTC",
      closed_bar_rule_ref: "bars:closed-only-no-forward-leak-v1",
      missingness_ref: "missingness:strict-no-zero-fill-v1",
      overlap_policy_ref: "overlap:no-lookahead-v1",
      episode_policy_ref: "episodes:purged-regime-blocks-v1",
      features: [
        {
          feature: input.feature_name,
          unit: "log-vol",
          lookback_bars: 24,
          method_ref: "method:robust-mad-realized-vol-v1",
        },
      ],
    },
    economic_basis: {
      economic_domain,
      account_mode: "SINGLE_MARGIN_USDT",
      currency: input.currency ?? "USDT",
      comparable_basis_id: input.comparable_basis_id,
    },
    formula_hash: input.formula_hash,
    calculation_revision: "regime-calc-v1_1",
  };
  artifact.policy.policy_hash = managerRegimePolicyHash(artifact.policy);
  const artifact_bytes = JSON.stringify(artifact);
  const approval_pin: ManagerRegimePolicyApprovalPin = {
    artifact_sha256: sha256Prefixed(artifact_bytes),
    scope: input.scope,
    policy_version: artifact.policy.policy_version,
    policy_hash: artifact.policy.policy_hash,
    approved_policy_id: artifact.policy.approved_policy_id,
    policy_revision: input.policy_revision,
    calibration_snapshot_id: artifact.policy.calibration_snapshot_id,
    calibration_hash: artifact.policy.calibration_hash,
    feature_definition_hash: accessDigest(artifact.feature_definition),
    formula_hash: artifact.formula_hash,
    calculation_revision: artifact.calculation_revision,
    approval_ref: input.approval_ref,
    approved_at_ms: input.approved_at_ms,
    available_at_ms: input.available_at_ms,
    valid_until_ms: input.valid_until_ms,
  };
  const loaded = loadApprovedManagerRegimePolicy({
    artifact_bytes,
    approval_pin,
    scope: input.scope,
    as_of_ms: input.as_of_ms,
  });
  if (loaded.status !== "READY") {
    throw new Error(`S7_REGIME_POLICY_INVALID:${loaded.reason_codes.join(",")}`);
  }
  return { artifact, artifact_bytes, approval_pin, handle: loaded.handle };
}

export interface S7PaperOkxCommissioningInput {
  workspace_id: string;
  adapter_id: string;
  approval_ref: string;
  receipt_pins: {
    source_read: string;
    transport_trust: string;
    privacy: string;
    field_policy: string;
  };
  approved_at_ms: number;
  valid_until_ms: number;
  as_of_ms: number;
  profile_id?: string;
}

/**
 * Builds and validates the S7 `PAPER_OKX_SWAP` publication commissioning artifact
 * (`alpha_fleet_overview`, dark-by-default; never activates `FEATURE_EXECUTION_MANAGER_PUBLICATION_READ`).
 */
export function buildS7PaperOkxCommissioningDraft(input: S7PaperOkxCommissioningInput): {
  artifact: {
    schema_version: "portal.execution.publication-commissioning.v1";
    scope: { workspace_id: string; environment: "paper"; profile_id: string };
    catalogue_digest: string;
    adapter_id: string;
    family_ids: ["alpha_fleet_overview"];
    purposes: ["BUSINESS"];
    receipt_pins: S7PaperOkxCommissioningInput["receipt_pins"];
  };
  artifact_bytes: string;
  approval_pin: PublicationCommissioningApproval;
  handle: PublicationCommissioning;
  dark_flags_required: {
    readonly FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "false";
    readonly FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN: "false";
  };
} {
  const artifact = {
    schema_version: "portal.execution.publication-commissioning.v1" as const,
    scope: {
      workspace_id: input.workspace_id,
      environment: "paper" as const,
      profile_id: input.profile_id ?? "PAPER_OKX_SWAP",
    },
    catalogue_digest: EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest,
    adapter_id: input.adapter_id,
    family_ids: ["alpha_fleet_overview"] as ["alpha_fleet_overview"],
    purposes: ["BUSINESS"] as ["BUSINESS"],
    receipt_pins: input.receipt_pins,
  };
  const artifact_bytes = JSON.stringify(artifact);
  const approval_pin: PublicationCommissioningApproval = {
    artifact_sha256: sha256Prefixed(artifact_bytes),
    adapter_id: artifact.adapter_id,
    approval_ref: input.approval_ref,
    approved_at_ms: input.approved_at_ms,
    valid_until_ms: input.valid_until_ms,
  };
  const handle = loadPublicationCommissioning(artifact_bytes, approval_pin, input.as_of_ms);
  return {
    artifact,
    artifact_bytes,
    approval_pin,
    handle,
    dark_flags_required: {
      FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "false",
      FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN: "false",
    },
  };
}
