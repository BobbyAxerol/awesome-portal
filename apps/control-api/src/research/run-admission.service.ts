/**
 * P10's single server-owned run-admission predicate.
 *
 * The predicate is intentionally reusable by the P08 read response and the
 * P10 write transaction.  A browser can display its boolean, but neither a
 * browser-held token nor an ACTIVE AlphaVersion is authority to create work.
 */

import { Inject, Injectable } from "@nestjs/common";
import { earlyStoppingRefusal } from "./early-stopping";
import { executionRecipe, executionRecipeActivationReason, isCompatibleCryptoDataset, isCompatibleEngineRelease, wfoExecutionRecipe } from "./execution-recipes";
import { Q130_EXECUTABLE_IMPORTED_ROUTES } from "./portal-admission";
import { DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_ID, DELTA_PER_FOLD_DECAY_PROFILE_ID } from "./full02.profiles";
import {isIndexedDeltaBinding as isFull03DeltaBinding} from "./full06-delta.binding";
import {executionRecipes, preferredIntakeRecipes, recipeTrialCountAdmitted} from "./execution-recipes";
import {bindImportedSearch,importedSearchRecipe,type ImportedSearchBinding} from "./imported-search.binding";

import { ControlApiConfig } from "../config";
import { PortalUser } from "../domain";
import { CONTROL_API_CONFIG } from "../tokens";
import type { ResearchPreflightManifestRecord, ResearchScope } from "./contracts";
import { FixedUtcProvenanceSchema, ResearchRequestedSpecSchema, type ResearchRequestedSpec } from "./preflight.contract";
import { sha256ResearchJson } from "./preflight.service";
import type { SetupRefusal } from "./run-setup.contract";

export function hasNonQ130OptimizationConfig(spec: ResearchRequestedSpec): boolean {
  const keys = Object.keys(spec.optimization_config ?? {});
  if (keys.length === 0) return false;
  return !(spec.client.engine_release_id === "er_quantbt_130" && keys.every((k) => k.startsWith("q130_")));
}

const Q130_EXECUTABLE_MODES = new Set(["standard", "mode5_fullset", "single_pass_replay", "portfolio_multi_symbol"]);
const Q130_MODE5_SELECTORS = new Set(["full_dro_cvar", "full_sam_basin", "full_pareto_chebyshev", "full_alpha_adaptive_invariant"]);
const Q130_ROUTE_PARAM_KEY: Record<string, string | undefined> = {
  intrabar_bracket: "intrabar",
  portfolio: "portfolio",
  dca_ladder: "dca",
  basket: "basket",
  arbitrage: "arbitrage",
};
const Q130_EXECUTABLE_ROUTE_SET = new Set<string>(Q130_EXECUTABLE_IMPORTED_ROUTES);

function decimalPlaces(value: number): number {
  const text = String(value);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(10, text.length - dot - 1);
}

/** Deterministic step-aligned midpoint inside declared range bounds for Mode 5 unpinned/swept defaults. */
export function snapQ130RangeMidpoint(
  low: number,
  high: number,
  step: number,
  integral: boolean,
  anchorLow: number = low,
): number {
  const kLow = Math.max(0, Math.round((low - anchorLow) / step));
  const kHigh = Math.max(kLow, Math.round((high - anchorLow) / step));
  const kMid = Math.floor((kLow + kHigh) / 2);
  const raw = anchorLow + kMid * step;
  if (integral) return Math.round(raw);
  const scale = Math.max(decimalPlaces(anchorLow), decimalPlaces(step), 0);
  return Number(raw.toFixed(scale));
}
import {
  DELTA_WFO_PROFILE,
  DELTA_WFO_PROFILE_DIGEST,
  DELTA_WFO_PROFILE_ID,
  DELTA_WFO_PREVIEW_LONG_LIMITS,
  P04_FIXED_QUALIFICATION_PROFILE_ID,
  deltaWfoPreviewLongEnabled,
  type ResearchExecutionProfileId,
} from "./delta-wfo.profile";
import {
  P04_DELTA_ADAPTER_CONTRACT_DIGEST,
  P04_DELTA_ADAPTER_ID,
  P04_DELTA_ALPHA_ID,
  P04_DELTA_ALPHA_VERSION_ID,
  P04_DELTA_DECLARED_CONTRACT,
  P04_DELTA_FIXED_PARAMETERS,
} from "./p04-delta.binding";
import { ResearchMetadataRepository } from "./repository";
import { DELTA_WFO_V2_PROFILE, DELTA_WFO_V2_PROFILE_ID, DELTA_WFO_V2_PROFILE_DIGEST } from "./delta-wfo-v2.profile";
import { DELTA_CAUSAL_INNER_PROFILE, DELTA_CAUSAL_INNER_PROFILE_ID, DELTA_CAUSAL_INNER_PROFILE_DIGEST } from "./delta-causal-inner.profile";
import { parseDecimal } from "./whatif.grid";
import { WHATIF_PROFILE } from "./whatif.profile";
import { ResearchRunCreateError } from "./run-create.error";
import { engine110QualificationEnabled } from "./engine-qualification.profile";
import { researchRunVersionPrecheck } from "./version-admission";
import {nativeDeltaRecipe} from './native-delta.binding';
import { VN_OBSERVED_FIXED_PROFILE, VN_OBSERVED_FIXED_PROFILE_ID, VN_OBSERVED_FIXED_PROFILE_DIGEST, vnObservedSourceDateMs } from "./vn-observed-fixed.profile";
import {
  IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
  IMPORTED_ALPHA_ADAPTER_ID,
  IMPORTED_ALPHA_PROFILE,
  IMPORTED_ALPHA_PROFILE_DIGEST,
  IMPORTED_ALPHA_PROFILE_ID,
} from "./imported-alpha.profile";

export interface ResearchRunAdmission {
  allowed: boolean;
  code: ResearchRunCreateError["code"] | null;
  message: string | null;
  manifest: ResearchPreflightManifestRecord | null;
  requestedSpec: ResearchRequestedSpec | null;
  alpha: {
    alphaId: string;
    alphaVersionId: string;
    adapterId: "p04.delta-rsi.v1" | "p17.imported-signal-notional.v1" | "full03.delta-rsi.v1";
    adapterContractDigest: string;
    /** P04 fixed map; null for the WFO profile, which searches its parameters. */
    fixedParameters: Readonly<Record<string, number>> | null;
    /** Exact declaration-bound pins for E17; never browser-selected source bytes. */
    importedParameters: Readonly<Record<string, string | number | boolean>> | null;
    importedSearchBinding?: ImportedSearchBinding;
    sourceDigest: string | null;
    entrypoint: string;
  } | null;
  /** W1 execution profile selected by the server predicate; null when denied. */
  profile: {
    id: ResearchExecutionProfileId;
    /** NULL exactly for the P04 fixed qualification. */
    digest: string | null;
  } | null;
}

@Injectable()
export class ResearchRunAdmissionService {
  constructor(
    private readonly repository: ResearchMetadataRepository,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** P08 reads this boolean; known denials stay truthful rather than throwing. */
  async mayCreate(
    user: PortalUser,
    scope: ResearchScope,
    preflightToken: string,
  ): Promise<boolean> {
    return (await this.admissionFacts(user, scope, preflightToken)).allowed;
  }

  /**
   * CG-P08-03: the same predicate, with the typed reason when it says no.
   * Only the predicate's own code and sentence are exposed; a failure to
   * even load the manifest stays an opaque "no" exactly as before.
   */
  async admissionFacts(
    user: PortalUser,
    scope: ResearchScope,
    preflightToken: string,
  ): Promise<{ allowed: boolean; code: ResearchRunCreateError["code"] | null; message: string | null }> {
    try {
      const manifest = await this.repository.loadPreflightManifest(scope, preflightToken);
      const result = await this.evaluate(user, scope, manifest);
      return { allowed: result.allowed, code: result.code, message: result.message };
    } catch {
      // P08 owns detailed preflight errors. A capability indicator must not
      // become a second oracle for token ownership, data state or internals.
      return { allowed: false, code: null, message: null };
    }
  }

  /**
   * A3 U-R1 (BR-63): the account and flag part of `evaluate`, for a same-intent replay of an already accepted intent
   * (no manifest is re-read: the intent's own producer row is the evidence). Null when the account may act now.
   */
  actorRefusal(user: PortalUser): { code: ResearchRunCreateError["code"]; message: string } | null {
    if (this.config.FEATURE_RESEARCH_RUN_PRODUCER !== "true") {
      return { code: "RESEARCH_RUN_PRODUCER_UNAVAILABLE", message: "Research run creation is not enabled in this environment." };
    }
    if (user.role !== "ADMIN" || user.status !== "ACTIVE" || user.mustChangePassword) {
      return { code: "RESEARCH_RUN_CREATE_FORBIDDEN", message: "The current account is not eligible to create a Research run." };
    }
    return null;
  }

  /** P10 calls this after pinning the token to the exact submitted spec. */
  async require(
    user: PortalUser,
    scope: ResearchScope,
    preflightToken: string,
    requestedSpec: ResearchRequestedSpec,
  ): Promise<ResearchRunAdmission> {
    const manifest = await this.repository.assertPreflightManifestFresh(
      scope,
      preflightToken,
      sha256ResearchJson(requestedSpec),
    );
    const result = await this.evaluate(user, scope, manifest);
    if (!result.allowed || !result.manifest || !result.requestedSpec || !result.alpha) {
      throw new ResearchRunCreateError(
        result.code ?? "RESEARCH_RUN_PREFLIGHT_NOT_READY",
        result.message ?? "Research run admission is not currently available.",
        this.statusFor(result.code),
      );
    }
    return result;
  }

  private async evaluate(
    user: PortalUser,
    scope: ResearchScope,
    manifest: ResearchPreflightManifestRecord,
  ): Promise<ResearchRunAdmission> {
    const denied = (
      code: ResearchRunCreateError["code"],
      message: string,
    ): ResearchRunAdmission => ({
      allowed: false, code, message, manifest: null, requestedSpec: null, alpha: null, profile: null,
    });

    if (this.config.FEATURE_RESEARCH_RUN_PRODUCER !== "true") {
      return denied("RESEARCH_RUN_PRODUCER_UNAVAILABLE", "Research run creation is not enabled in this environment.");
    }
    const actor = this.actorRefusal(user); // A3 U-R1: the same predicate a bound replay re-checks
    if (actor) return denied(actor.code, actor.message);
    const parsed = ResearchRequestedSpecSchema.safeParse(manifest.requestedSpec);
    if (!parsed.success || sha256ResearchJson(parsed.data) !== manifest.requestedSpecDigest) {
      return denied("RESEARCH_RUN_PREFLIGHT_NOT_READY", "The immutable preflight specification is no longer valid.");
    }
    const requestedSpec = parsed.data;
    const stopping = earlyStoppingRefusal(requestedSpec, requestedSpec.optuna_trials > 1 ? "OPTIONAL" : "FORBIDDEN");
    if (stopping) return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", stopping.message);
    if (requestedSpec.alpha_binding === null || requestedSpec.not_publishable) {
      return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "Scratch specifications have no installed execution adapter.");
    }
    const reqQ130Mode = (requestedSpec.optimization_config as Record<string, unknown> | undefined)?.q130_mode;
    const isQ130Exec = this.isQ130ImportedExecution(requestedSpec);
    const eligibility = await this.repository.loadRunAdapterEligibility(
      scope,
      requestedSpec.alpha_binding.alpha_id,
      requestedSpec.alpha_binding.alpha_version_id,
    );
    if (!eligibility) {
      return denied("RESEARCH_RUN_PREFLIGHT_NOT_READY", "The preflight AlphaVersion is no longer available in this workspace.");
    }
    const versionPrecheck = researchRunVersionPrecheck(user, this.config, eligibility);
    if (!versionPrecheck.may_create_run) {
      return denied(versionPrecheck.code!, versionPrecheck.message!);
    }
    // An immutable imported declaration identifies the missing executor, not
    // permission to execute. Preserve the legacy lifecycle denial when the
    // imported lane is off; when it is on, report the actual absent binding.
    if (this.config.FEATURE_RESEARCH_IMPORTED_EXECUTION === "true" &&
        eligibility.binding === null && eligibility.sourceDigest !== null &&
        (eligibility.declaredContract.schema_version === IMPORTED_ALPHA_PROFILE.source_contract ||
          eligibility.declaredContract.schema_version === "research.alpha-source.v2") &&
        (eligibility.lifecycleState === "DRAFT" || eligibility.lifecycleState === "ACTIVE")) {
      return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "The imported AlphaVersion has no installed execution adapter binding.");
    }
    if (eligibility.binding?.adapterId === IMPORTED_ALPHA_ADAPTER_ID) {
      if (eligibility.lifecycleState !== "DRAFT" && eligibility.lifecycleState !== "ACTIVE") {
        return denied("RESEARCH_RUN_ALPHA_NOT_ACTIVE", "The bound imported AlphaVersion is neither DRAFT nor active.");
      }
      if (this.config.FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL === "true" && eligibility.lifecycleState === "DRAFT") {
        return denied(
          "RESEARCH_RUN_ALPHA_NOT_ACTIVE",
          "ALPHA_ADMISSION_APPROVAL_REQUIRED: This DRAFT imported AlphaVersion requires Bobby or Stan admission approval before running.",
        );
      }
      if (this.config.FEATURE_RESEARCH_IMPORTED_EXECUTION !== "true") {
        return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "Imported Alpha execution is not enabled in this environment.");
      }
      if (eligibility.binding.contractDigest !== IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST || eligibility.sourceDigest === null) {
        return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "The imported AlphaVersion is not bound to the installed restricted adapter contract.");
      }
      if (requestedSpec.protocol === "advanced" || (requestedSpec.optuna_trials > 1 && !isQ130Exec)) {
        const row=importedSearchRecipe(requestedSpec,this.config);
        if(!row)return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE","No exact imported search recipe matches this request.");
        const activation=executionRecipeActivationReason(row,this.config,{engine_release_id:requestedSpec.client.engine_release_id,verified:true});
        const result=bindImportedSearch(requestedSpec,eligibility.declaredContract,eligibility.sourceDigest,eligibility.entrypoint);
        if(activation||result.refusal||!result.binding)return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE",
          `The imported search recipe is not admitted: ${activation??result.refusal?.reason_code}.`);
        const reason=this.importedSearchUnsupportedReason(requestedSpec,manifest,row,result.binding);
        if(reason)return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE",reason);
        return {allowed:true,code:null,message:null,manifest,requestedSpec,profile:{id:row.profile_id,digest:row.profile_digest},
          alpha:{alphaId:eligibility.alphaId,alphaVersionId:eligibility.alphaVersionId,adapterId:eligibility.binding.adapterId,
            adapterContractDigest:eligibility.binding.contractDigest,fixedParameters:null,importedParameters:null,
            importedSearchBinding:result.binding,sourceDigest:eligibility.sourceDigest,entrypoint:eligibility.entrypoint}};
      }
      const imported = this.importedUnsupportedReason(requestedSpec, eligibility.declaredContract, eligibility.entrypoint);
      if (imported.reason !== null) {
        return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", imported.reason);
      }
      return {
        allowed: true,
        code: null,
        message: null,
        manifest,
        requestedSpec,
        alpha: {
          alphaId: eligibility.alphaId,
          alphaVersionId: eligibility.alphaVersionId,
          adapterId: eligibility.binding.adapterId,
          adapterContractDigest: eligibility.binding.contractDigest,
          fixedParameters: null,
          importedParameters: imported.parameters,
          sourceDigest: eligibility.sourceDigest,
          entrypoint: eligibility.entrypoint,
        },
        profile: { id: IMPORTED_ALPHA_PROFILE_ID, digest: IMPORTED_ALPHA_PROFILE_DIGEST },
      };
    }
    if (eligibility.lifecycleState !== "ACTIVE") {
      return denied("RESEARCH_RUN_ALPHA_NOT_ACTIVE", "The bound AlphaVersion is not active.");
    }
    if (!isFull03DeltaBinding(eligibility) && (!eligibility.binding || eligibility.binding.adapterId !== P04_DELTA_ADAPTER_ID ||
        eligibility.binding.contractDigest !== P04_DELTA_ADAPTER_CONTRACT_DIGEST ||
        eligibility.alphaId !== P04_DELTA_ALPHA_ID ||
        eligibility.alphaVersionId !== P04_DELTA_ALPHA_VERSION_ID)) {
      return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "No installed durable executor is bound to this active AlphaVersion.");
    }
    // W1 profile selection. An `advanced` request is the only shape the WFO
    // profile can own, and only while its flag is on; every other request
    // (including `advanced` with the flag off) takes the unchanged P04 branch,
    // so P04 admission, wording and bytes are identical to the pre-W1 release.
    const native = nativeDeltaRecipe(requestedSpec,this.config);
    const wfo = requestedSpec.protocol === "advanced" && this.config.FEATURE_RESEARCH_WFO_PROFILE === "true";
    const optimized = requestedSpec.protocol === "three_window_decay" && requestedSpec.optuna_trials > 1;
    const vnObserved = requestedSpec.data.dataset_id === VN_OBSERVED_FIXED_PROFILE.dataset_id;
    const unsupported = native ? this.nativeUnsupportedReason(requestedSpec,manifest,native) : vnObserved
      ? this.vnObservedUnsupportedReason(requestedSpec, manifest)
      : wfo
      ? this.deltaWfoUnsupportedReason(requestedSpec, manifest)
      : optimized
      ? this.optimizedThreeWindowUnsupportedReason(requestedSpec, manifest)
      : this.p04UnsupportedReason(requestedSpec, manifest);
    if (unsupported) {
      return denied("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", unsupported);
    }
    return {
      allowed: true,
      code: null,
      message: null,
      manifest,
      requestedSpec,
      alpha: {
        alphaId: eligibility.alphaId,
        alphaVersionId: eligibility.alphaVersionId,
        adapterId: eligibility.binding!.adapterId as NonNullable<ResearchRunAdmission["alpha"]>["adapterId"],
        adapterContractDigest: eligibility.binding!.contractDigest,
        // Native optimization carries these as the pinned initial trial, not
        // as the selected result. The child publishes its own selected params.
        fixedParameters: (wfo || optimized) && !vnObserved && !native ? null : P04_DELTA_FIXED_PARAMETERS,
        importedParameters: null,
        sourceDigest: null,
        entrypoint: eligibility.entrypoint,
      },
      profile: native ? {id:native.profile_id,digest:native.profile_digest} : vnObserved
        ? { id: VN_OBSERVED_FIXED_PROFILE_ID, digest: VN_OBSERVED_FIXED_PROFILE_DIGEST }
        : wfo
        ? this.wfoProfileIdentity(requestedSpec)
        : optimized
        ? this.optimizedThreeRecipeIdentity(requestedSpec)
        : { id: P04_FIXED_QUALIFICATION_PROFILE_ID, digest: null },
    };
  }

  private nativeUnsupportedReason(spec:ResearchRequestedSpec,manifest:ResearchPreflightManifestRecord,
    row:ReturnType<typeof executionRecipe>):string|null {
    if(row.descriptor.schema_version!=='research.native-route-profile.v1')return 'Exact native Delta recipe required.';
    const p=row.descriptor;
    const optimized=p.native_input.optimizer==='PINNED_QUANTBT_NATIVE_IS_SHARPE_V1';
    const reason=executionRecipeActivationReason(row,this.config,{engine_release_id:spec.client.engine_release_id,verified:true});
    if(reason)return `Native route is unavailable: ${reason}.`;
    if(spec.schema_version!=='research.requested-spec.v1'||spec.protocol!=='three_window_decay'||spec.walk_forward
      ||spec.execution_route!==p.execution_route||!isCompatibleCryptoDataset(spec.data.dataset_id,p.dataset_id)||spec.data.timeframe!=='1h'
      ||!['BTCUSDT','ETHUSDT','SOLUSDT'].includes(spec.data.symbol)||!recipeTrialCountAdmitted(row,spec.optuna_trials,this.config)
      ||spec.optimization_mode!==(optimized?'mode_4_is_only_robust':'mode_1_decay')||spec.optimization_schedule!=='global'||spec.random_seed!==(optimized?42:null)
      ||!optimized&&spec.early_stopping!==null||Object.keys(spec.route_params??{}).length||hasNonQ130OptimizationConfig(spec)
      ||spec.parameter_space_overrides.length||!spec.windows)
      return optimized ? 'Native Limit/OCO admits 2–400 IS-native trials, seed 42, exact 1h source, no overrides.'
        : 'Native Delta admits one fixed three-window run, exact 1h source, no scalar optimizer/overrides.';
    const source=this.full03SourceReason(row,spec,manifest);if(source)return source;
    const values=[spec.windows.is.start,spec.windows.is.end_exclusive,spec.windows.oos.start,
      spec.windows.oos.end_exclusive,spec.windows.holdout.start,spec.windows.holdout.end_exclusive];
    const edges=values
      .map(value => Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`));
    if(values.some(value=>/[1-9]/.test(value.match(/\.(\d+)/)?.[1]??""))
      ||edges.some(v=>!Number.isFinite(v)||v%3600000!==0)||!(edges[0]!<edges[1]!)||edges[1]!==edges[2]
      ||!(edges[2]!<edges[3]!)||edges[3]!==edges[4]||!(edges[4]!<edges[5]!)
      ||edges[5]!-edges[0]!>p.max_span_days*86400000)
      return `Native windows require contiguous half-open UTC 1h edges within ${p.max_span_days} days.`;
    return null;
  }

  private wfoProfileIdentity(spec: ResearchRequestedSpec): {id: ResearchExecutionProfileId; digest: string | null} {
    const row = wfoExecutionRecipe(spec,this.config);
    if (!row) throw new ResearchRunCreateError("RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "No exact qualified execution recipe matches this request.", 409);
    return {id: row.profile_id, digest: row.profile_digest};
  }

  private optimizedThreeRecipe(requested: ResearchRequestedSpec) {
    const full03=["av_delta_rsi_polynomial_alpha_1_0_1","av_delta_rsi_polynomial_alpha_1_0_2"].includes(requested.alpha_binding?.alpha_version_id??"");
    if(!full03)return executionRecipe(DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_ID);
    const matches=preferredIntakeRecipes(executionRecipes.filter(row=>row.adapter_kind==="DELTA_THREE_WINDOW_OPTIMIZED"
      && row.descriptor.execution_route===requested.execution_route && row.public_profile.timeframe===requested.data.timeframe
      && "alpha_binding_requirements" in row.descriptor
      && row.descriptor.alpha_binding_requirements.alpha_version_id===requested.alpha_binding?.alpha_version_id),requested.optuna_trials,this.config);
    if(matches.length!==1)throw new Error("No exact optimized Three Window recipe");
    return matches[0]!;
  }
  private optimizedThreeRecipeIdentity(requested: ResearchRequestedSpec):{id:ResearchExecutionProfileId;digest:string|null} {
    const row=this.optimizedThreeRecipe(requested);return {id:row.profile_id,digest:row.profile_digest};
  }

  private full03SourceReason(row:ReturnType<typeof executionRecipe>,requested:ResearchRequestedSpec,
    manifest:ResearchPreflightManifestRecord):string|null {
    if(row.source_requirement!=="FULL03_IMMUTABLE_DELTA_BINDING")return null;
    const p=row.descriptor;
    const datasetOk = p.schema_version === "research.native-route-profile.v1"
      ? isCompatibleCryptoDataset(requested.data.dataset_id, p.dataset_id)
      : requested.data.dataset_id === p.dataset_id;
    if (!datasetOk || requested.alpha_binding?.alpha_version_id !== p.alpha_binding_requirements.alpha_version_id)
      return "The indexed recipe requires its exact dataset and immutable AlphaVersion binding.";
    const binding=manifest.datasetBinding, provenance=FixedUtcProvenanceSchema.safeParse(binding.provenance);
    if(binding.timeframe!==p.timeframe || binding.symbol!==requested.data.symbol || binding.dataset_id!==requested.data.dataset_id
      || binding.timezone!=="UTC" || binding.closed_bar_policy!=="CLOSED_BARS_ONLY"
      || !provenance.success || provenance.data.metadata_index_source_manifest_digest!==binding.source_manifest_digest
      || provenance.data.warmup_start_utc_ms!==binding.range_start_utc_ms
      || typeof binding.range_end_exclusive_utc_ms!=="number"
      || binding.range_end_exclusive_utc_ms>provenance.data.metadata_index_as_of_utc_ms)
      return "The indexed recipe requires a verified fixed-UTC closed-bar metadata binding.";
    return null;
  }

  /** Only P08's source-qualified observed FPT tape grants this source pair. */
  private vnObservedUnsupportedReason(requested: ResearchRequestedSpec, manifest: ResearchPreflightManifestRecord): string | null {
    const p = VN_OBSERVED_FIXED_PROFILE;
    if (this.config.FEATURE_RESEARCH_VN_OBSERVED_PROFILE !== "true") return "The VN observed daily fixed profile is not enabled.";
    if (requested.schema_version !== "research.requested-spec.v1") return "The VN observed daily fixed profile admits requested-spec v1 only.";
    const fixedReason = this.p04UnsupportedReason(requested, manifest);
    if (fixedReason) return fixedReason;
    if (requested.data.symbol !== p.symbol || requested.data.timeframe !== p.timeframe || !requested.windows || requested.walk_forward) {
      return "The VN observed daily fixed profile admits only source-qualified FPT 1d three-window research.";
    }
    const binding = manifest.datasetBinding;
    const raw = binding.provenance;
    const provenance = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
    if (binding.dataset_id !== p.dataset_id || binding.symbol !== p.symbol || binding.timeframe !== p.timeframe
      || binding.timezone !== p.source_timezone || binding.closed_bar_policy !== "SOURCE_LOCAL_DATE_OBSERVED_AT_AS_OF_V1"
      || provenance.clock_basis !== p.clock_basis
      || provenance.source_timezone !== p.source_timezone || provenance.warmup_semantics !== p.warmup_semantics
      || !hash(provenance.metadata_index_revision) || !hash(provenance.metadata_index_source_manifest_digest)
      || !Number.isSafeInteger(provenance.metadata_index_as_of_utc_ms) || (provenance.metadata_index_as_of_utc_ms as number) < 0
      || !Number.isSafeInteger(provenance.warmup_start_utc_ms) || (provenance.warmup_start_utc_ms as number) < 0) {
      return "The preflight does not carry a verified VN observed-date index and predecessor warmup binding.";
    }
    const ranges = [requested.windows.is, requested.windows.oos, requested.windows.holdout].map(window => ({
      start: vnObservedSourceDateMs(window.start), end: vnObservedSourceDateMs(window.end_exclusive),
    }));
    if (ranges.some(window => window.start === null || window.end === null || window.start >= window.end)
      || ranges[0]!.end! !== ranges[1]!.start! || ranges[1]!.end! !== ranges[2]!.start!
      || ranges[2]!.end! - ranges[0]!.start! > p.max_span_days * 86_400_000
      || (provenance.warmup_start_utc_ms as number) >= ranges[0]!.start!
      || binding.range_start_utc_ms !== provenance.warmup_start_utc_ms || binding.range_end_exclusive_utc_ms !== ranges[2]!.end) {
      return "The VN source-local windows and observed predecessor warmup must match the immutable bounded preflight.";
    }
    const effectiveBinding = manifest.effectiveSpec.data_binding as Record<string, unknown> | undefined;
    const warmup = manifest.snapshot.warmup as Record<string, unknown> | undefined;
    if (effectiveBinding?.warmup_bars !== p.warmup_bars || warmup?.requested_bars !== p.warmup_bars
      || warmup?.bars !== p.warmup_bars || warmup?.start_utc_ms !== provenance.warmup_start_utc_ms
      || effectiveBinding?.closed_bar_policy !== binding.closed_bar_policy
      || sha256ResearchJson(effectiveBinding?.provenance) !== sha256ResearchJson(provenance)) {
      return "The VN observed fixed profile requires exactly 300 indexed predecessor bars bound by the preflight.";
    }
    return null;
  }

  private isQ130ImportedExecution(requested: ResearchRequestedSpec): boolean {
    return (
      this.config.FEATURE_RESEARCH_Q130_ROUTES === "true" &&
      requested.client.engine_release_id === "er_quantbt_130" &&
      requested.protocol === "three_window_decay" &&
      Boolean(requested.windows) &&
      !requested.walk_forward
    );
  }

  /**
   * E17 admits one deliberately small source-as-data contract, plus QuantBT 1.3.0
   * multi-mode and 6 executable route extensions when `FEATURE_RESEARCH_Q130_ROUTES`
   * is enabled for `er_quantbt_130`.
   */
  private importedUnsupportedReason(
    requested: ResearchRequestedSpec,
    declaration: Record<string, unknown>,
    entrypoint: string,
  ): { reason: string | null; parameters: Readonly<Record<string, string | number | boolean>> | null; refusal?: SetupRefusal } {
    const reject = (reason: string, reason_code: string, field_path: string[]) => ({reason, parameters: null, refusal: {reason_code, field_path}});
    const accountConfig = requested.optimization_config as Record<string, unknown> | undefined;
    const q130Mode = accountConfig?.q130_mode;
    const q130Exec = this.isQ130ImportedExecution(requested);
    if (requested.protocol === "advanced" || (requested.optuna_trials > 1 && !q130Exec)) {
      const row=importedSearchRecipe(requested,this.config);
      if(!row)return reject("No exact imported recipe is opened for this configuration.","PROFILE_NOT_OPENED",["protocol"]);
      const activation=executionRecipeActivationReason(row,this.config,{engine_release_id:requested.client.engine_release_id,verified:true});
      if(activation)return reject(`The imported search recipe is not admitted: ${activation}.`,activation,["profile_id"]);
      const p=row.public_profile;
      const axis=!isCompatibleEngineRelease(requested.client.engine_release_id,p.engine_release_id)?["client","engine_release_id"]
        :requested.execution_route!==p.execution_route?["execution_route"]
        :!isCompatibleCryptoDataset(requested.data.dataset_id,row.descriptor.dataset_id)?["data","dataset_id"]
        :!recipeTrialCountAdmitted(row,requested.optuna_trials,this.config)?["optuna_trials"]
        :Object.keys(requested.route_params).length?["route_params"]
        :hasNonQ130OptimizationConfig(requested)?["optimization_config"]:null;
      if(axis)return reject("The imported request does not match its exact bounded recipe.","IMPORTED_RECIPE_AXIS_NOT_ADMITTED",axis);
      const result=bindImportedSearch(requested,declaration,"0".repeat(64),entrypoint);
      if(result.refusal)return reject(`The imported request is refused: ${result.refusal.reason_code}.`,result.refusal.reason_code,result.refusal.field_path);
      return {reason:null,parameters:null};
    }
    const specVersionAllowed = requested.schema_version === "research.requested-spec.v1"
      || (q130Exec && requested.schema_version === "research.requested-spec.v2");
    if (!specVersionAllowed) {
      return reject("The installed imported Alpha adapter accepts requested-spec v1 only.", "REQUESTED_SPEC_EXECUTOR_NOT_INSTALLED", ["schema_version"]);
    }
    if (declaration.schema_version !== IMPORTED_ALPHA_PROFILE.source_contract &&
        declaration.schema_version !== "research.alpha-source.v2" || declaration.entrypoint !== entrypoint) {
      return reject("The imported Alpha source declaration no longer matches its immutable entrypoint.", "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
    }
    const engineMatch = isCompatibleEngineRelease(requested.client.engine_release_id, IMPORTED_ALPHA_PROFILE.engine_release_id);
    const routeAllowed = q130Exec
      ? Q130_EXECUTABLE_ROUTE_SET.has(requested.execution_route)
      : requested.execution_route === IMPORTED_ALPHA_PROFILE.execution_route;
    if (!engineMatch || !routeAllowed ||
        requested.protocol !== IMPORTED_ALPHA_PROFILE.protocol || !requested.windows || requested.walk_forward) {
      return reject("The imported Alpha adapter accepts only admitted routes and the three-window protocol.",
        !engineMatch ? "ENGINE_RELEASE_MISMATCH"
          : !routeAllowed ? "PROFILE_ROUTE_NOT_ADMITTED" : "PROFILE_PROTOCOL_NOT_ADMITTED",
        !engineMatch ? ["client", "engine_release_id"]
          : !routeAllowed ? ["execution_route"] : ["protocol"]);
    }
    if (q130Mode !== undefined && q130Mode !== "standard") {
      if (!(q130Exec && typeof q130Mode === "string" && Q130_EXECUTABLE_MODES.has(q130Mode))) {
        return reject("The imported Alpha worker runs the standard three-window protocol; Mode 5, single-pass and portfolio protocols are not installed in it yet.",
          "Q130_MODE_EXECUTOR_NOT_INSTALLED", ["optimization_config"]);
      }
    }
    if (accountConfig?.q130_selector !== undefined) {
      if (!q130Exec || typeof accountConfig.q130_selector !== "string" || !Q130_MODE5_SELECTORS.has(accountConfig.q130_selector)) {
        return reject("The requested QuantBT 1.3.0 Mode 5 selector is not admitted.", "PROFILE_OPTIMIZER_OVERRIDES_NOT_ADMITTED", ["optimization_config"]);
      }
    }
    if (accountConfig?.q130_margin_mode === "ISOLATED" || accountConfig?.q130_oms_mode === "HEDGING") {
      // The engine's linear native account supports CROSS margin and NETTING only; anything else would fail inside the worker.
      return reject("The signal-notional account supports CROSS margin and NETTING only.", "Q130_ACCOUNT_NOT_SUPPORTED_BY_ROUTE", ["optimization_config"]);
    }
    const suppliedRouteKeys = Object.keys(requested.route_params);
    const expectedRouteParamKey = Q130_ROUTE_PARAM_KEY[requested.execution_route];
    const routeParamsValid = q130Exec
      ? suppliedRouteKeys.length === 0 || (expectedRouteParamKey !== undefined && suppliedRouteKeys.length === 1 && suppliedRouteKeys[0] === expectedRouteParamKey)
      : suppliedRouteKeys.length === 0;
    const isMode5 = q130Exec && q130Mode === "mode5_fullset";
    const trialsValid = isMode5
      ? Number.isSafeInteger(requested.optuna_trials) && requested.optuna_trials >= 1 && requested.optuna_trials <= 64
      : requested.optuna_trials === 1;
    if (!routeParamsValid || !trialsValid ||
        requested.early_stopping !== null || hasNonQ130OptimizationConfig(requested)) {
      const axis = !routeParamsValid ? "route_params" : !trialsValid ? "optuna_trials"
        : requested.early_stopping !== null ? "early_stopping" : "optimization_config";
      return reject("The imported Alpha configuration is outside the admitted route, trial or optimizer bounds.",
        axis === "route_params" ? "PROFILE_ROUTE_PARAMS_NOT_ADMITTED" : axis === "optuna_trials" ? "PROFILE_TRIAL_COUNT_NOT_ADMITTED"
          : axis === "early_stopping" ? "PROFILE_EARLY_STOPPING_NOT_ADMITTED" : "PROFILE_OPTIMIZER_OVERRIDES_NOT_ADMITTED", [axis]);
    }
    const timeframes = declaration.timeframes;
    if (!Array.isArray(timeframes) || !timeframes.includes(requested.data.timeframe)) {
      return reject("The requested timeframe is outside the imported Alpha declaration.", "ALPHA_TIMEFRAME_NOT_DECLARED", ["data", "timeframe"]);
    }
    if (!Number.isInteger(declaration.warmup_bars) || (declaration.warmup_bars as number) < 0 ||
        (declaration.warmup_bars as number) > 4_096) {
      return reject("The imported Alpha warmup exceeds the restricted execution profile ceiling of 4096 bars.", "IMPORTED_WARMUP_EXCEEDS_EXECUTOR_LIMIT", ["alpha_binding"]);
    }
    const determinism = declaration.determinism;
    if (!determinism || typeof determinism !== "object" || Array.isArray(determinism) ||
        (determinism as Record<string, unknown>).seed_required === true && requested.random_seed === null) {
      return reject("The imported Alpha determinism declaration requires an explicit random seed.", "ALPHA_RANDOM_SEED_REQUIRED", ["random_seed"]);
    }
    const space = declaration.parameter_space;
    if (!space || typeof space !== "object" || Array.isArray(space)) {
      return reject("The imported Alpha parameter declaration is unavailable.", "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
    }
    const overrides = new Map(requested.parameter_space_overrides.map((row) => [row.name, row]));
    if (!isMode5 && requested.parameter_space_overrides.some((row) => row.kind !== "pin")) {
      return reject("The imported Alpha fixed profile accepts parameter pins only; sweeps require a separately versioned adapter.", "IMPORTED_PARAMETER_PIN_REQUIRED", ["parameter_space_overrides"]);
    }
    const parameters: Record<string, string | number | boolean> = {};
    for (const [name, raw] of Object.entries(space as Record<string, unknown>)) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return reject(`The imported Alpha parameter ${name} has an invalid declaration.`, "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
      }
      const spec = raw as Record<string, unknown>;
      const override = overrides.get(name);
      if (spec.kind === "fixed") {
        const value = spec.value;
        if (value === null && q130Exec) {
          overrides.delete(name);
          continue;
        }
        if (!["string", "number", "boolean"].includes(typeof value) ||
            (typeof value === "number" && !Number.isFinite(value))) {
          return reject(`The imported Alpha fixed parameter ${name} is invalid.`, "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
        }
        if (override && (override.kind !== "pin" || override.value !== value)) {
          return reject(`The imported Alpha fixed parameter ${name} cannot be overridden.`, "ALPHA_PARAMETER_OUTSIDE_DECLARATION", ["parameter_space_overrides"]);
        }
        parameters[name] = value as string | number | boolean;
      } else {
        if (!isMode5 && !q130Exec && (!override || override.kind !== "pin")) {
          return reject(`The imported Alpha parameter ${name} must be pinned for this execution profile.`, "IMPORTED_PARAMETER_PIN_REQUIRED", ["parameter_space_overrides"]);
        }
        if (spec.kind === "categorical") {
          if (!Array.isArray(spec.values) || spec.values.length === 0) {
            return reject(`The imported Alpha parameter ${name} has an invalid categorical declaration.`, "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
          }
          if (override) {
            if (override.kind !== "pin" || !spec.values.some((value) => value === override.value)) {
              return reject(`The imported Alpha parameter ${name} is outside its categorical declaration.`, "ALPHA_PARAMETER_OUTSIDE_DECLARATION", ["parameter_space_overrides"]);
            }
            parameters[name] = override.value;
          } else {
            parameters[name] = spec.values[0] as string | number | boolean;
          }
        } else if (spec.kind === "int_range" || spec.kind === "float_range") {
          const low = spec.low;
          const high = spec.high;
          const step = spec.step;
          if (typeof low !== "number" || typeof high !== "number" || typeof step !== "number" || step <= 0 || low > high) {
            return reject(`The imported Alpha parameter ${name} has an invalid range declaration.`, "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
          }
          const onGrid = (value: unknown): value is number =>
            typeof value === "number" && Number.isFinite(value) && value >= low && value <= high &&
            Math.abs((value - low) / step - Math.round((value - low) / step)) <= 1e-9 &&
            (spec.kind !== "int_range" || Number.isInteger(value));
          if (override?.kind === "pin") {
            if (!onGrid(override.value)) {
              return reject(`The imported Alpha parameter ${name} is outside its declared range/step.`, "ALPHA_PARAMETER_OUTSIDE_DECLARATION", ["parameter_space_overrides"]);
            }
            parameters[name] = override.value;
          } else if (override?.kind === "sweep") {
            if (!onGrid(override.low) || !onGrid(override.high) || override.low > override.high) {
              return reject(`The imported Alpha parameter ${name} sweep bounds are outside its declared range/step.`, "ALPHA_PARAMETER_OUTSIDE_DECLARATION", ["parameter_space_overrides"]);
            }
            parameters[name] = snapQ130RangeMidpoint(override.low, override.high, step, spec.kind === "int_range", low);
          } else {
            parameters[name] = snapQ130RangeMidpoint(low, high, step, spec.kind === "int_range", low);
          }
        } else {
          return reject(`The imported Alpha parameter ${name} has an unsupported declaration kind.`, "ALPHA_DECLARATION_NOT_PUBLISHED", ["alpha_binding"]);
        }
      }
      overrides.delete(name);
    }
    if (overrides.size > 0) {
      return reject(`The imported Alpha request pins undeclared parameters: ${[...overrides.keys()].sort().join(", ")}.`, "ALPHA_PARAMETER_NOT_DECLARED", ["parameter_space_overrides"]);
    }
    return { reason: null, parameters };
  }

  private importedSearchUnsupportedReason(spec:ResearchRequestedSpec,manifest:ResearchPreflightManifestRecord,
    row:ReturnType<typeof executionRecipe>,binding:ImportedSearchBinding):string|null {
    if(row.adapter_kind!=="IMPORTED_SEARCH")return "The imported search recipe is not installed.";
    const p=row.public_profile,d=manifest.datasetBinding,prov=FixedUtcProvenanceSchema.safeParse(d.provenance);
    if(spec.schema_version!==row.descriptor.requested_spec_version||!isCompatibleEngineRelease(spec.client.engine_release_id,p.engine_release_id)
      ||spec.execution_route!==p.execution_route||!isCompatibleCryptoDataset(spec.data.dataset_id,p.dataset_id)||!recipeTrialCountAdmitted(row,spec.optuna_trials,this.config)
      ||spec.random_seed!==42||Object.keys(spec.route_params).length||hasNonQ130OptimizationConfig(spec))
      return "The imported request must match its exact bounded recipe axes and trial budget.";
    if(!prov.success||d.timezone!=="UTC"||d.closed_bar_policy!=="CLOSED_BARS_ONLY"
      ||prov.data.metadata_index_source_manifest_digest!==d.source_manifest_digest||prov.data.warmup_start_utc_ms!==d.range_start_utc_ms)
      return "The imported search requires its verified fixed-UTC closed-bar metadata binding.";
    const warmup=manifest.snapshot.warmup as {requested_bars?:number;bars?:number}|undefined;
    if(!warmup||warmup.requested_bars!==binding.declaration.warmup_bars||warmup.bars!==binding.declaration.warmup_bars)
      return "The imported preflight must retain exactly its declared predecessor warmup.";
    if(spec.protocol==="advanced"){
      const wf=spec.walk_forward;
      if(!wf||spec.windows||!("frequencies"in p)||!("window_modes"in p)||!p.frequencies.some(v=>v===wf.frequency)||!p.window_modes.some(v=>v===wf.window_mode))return "The imported temporal controls do not match the recipe.";
      const count=advancedFoldCount(manifest.topology,wf.frequency,wf.window_mode),bounds=p.fold_bounds!;
      if(count===null||count<bounds.min||count>bounds.max||('max_total_trials'in p&&count*spec.optuna_trials>p.max_total_trials))return "The imported engine-planned folds exceed the exact study budget.";
      if('inner_constraints'in p ? !causalInnerTopologyMatches(wf,manifest.topology) : wf.inner!==undefined)return "The imported inner plan does not match the exact recipe.";
      if(Date.parse(wf.end_exclusive)-Date.parse(wf.start)>p.max_span_days!*86400000)return "The imported span exceeds the recipe bound.";
    }else if(!spec.windows||spec.walk_forward||Date.parse(spec.windows.holdout.end_exclusive)-Date.parse(spec.windows.is.start)>p.max_span_days!*86400000)
      return "The imported Three Window must retain bounded independent windows.";
    return null;
  }

  /** Advisory S02/P08 check reuses the exact imported executor predicate. */
  importedConfigurationReason(requested: ResearchRequestedSpec, declaration: Record<string, unknown>, entrypoint: string): string | null {
    return this.importedUnsupportedReason(requested, declaration, entrypoint).reason;
  }

  importedConfigurationRefusal(requested: ResearchRequestedSpec, declaration: Record<string, unknown>, entrypoint: string): SetupRefusal | null {
    return this.importedUnsupportedReason(requested, declaration, entrypoint).refusal ?? null;
  }

  /**
   * W1 §1.1: the one locked Delta signal-notional walk-forward profile. It
   * accepts exactly the profile object's values and nothing else; each
   * deviation is refused with its own sentence rather than silently falling
   * back to the fixed qualification or a child default.
   */
  private deltaWfoUnsupportedReason(
    requested: ResearchRequestedSpec,
    manifest: ResearchPreflightManifestRecord,
  ): string | null {
    const row = wfoExecutionRecipe(requested,this.config);
    if(!row && ["av_delta_rsi_polynomial_alpha_1_0_1","av_delta_rsi_polynomial_alpha_1_0_2"].includes(requested.alpha_binding?.alpha_version_id??""))
      return "No exact indexed execution recipe matches the requested AlphaVersion and timeframe.";
    if (row && (row.feature_flags as readonly string[]).some(flag=>flag==="FEATURE_RESEARCH_FULL02_PROFILE"||flag==="FEATURE_RESEARCH_FULL03_PROFILE"||flag==="FEATURE_RESEARCH_FULL04_PROFILE"||flag==="FEATURE_RESEARCH_FULL06_PROFILE")) {
      const activation = executionRecipeActivationReason(row, this.config, {engine_release_id: requested.client.engine_release_id, verified: true});
      if (activation !== null) return `The exact execution recipe is not admitted: ${activation}.`;
    }
    if(row){const source=this.full03SourceReason(row,requested,manifest);if(source)return source;}
    const profile = (row ?? executionRecipe(DELTA_WFO_PROFILE_ID)).public_profile;
    const temporal = requested.schema_version === "research.requested-spec.v2";
    const causal = temporal && requested.optimization_schedule === DELTA_CAUSAL_INNER_PROFILE.optimization_schedule;
    const nestedCausal = causal && profile.optimization_mode === "mode_1_decay";
    const engine = manifest.effectiveSpec.engine;
    if (!engine || typeof engine !== "object" || Array.isArray(engine) ||
        (engine as Record<string, unknown>).execution_route !== requested.execution_route ||
        (engine as Record<string, unknown>).engine_release_id !== requested.client.engine_release_id) {
      return "The effective preflight engine binding no longer matches the submitted request.";
    }
    if (!isCompatibleEngineRelease(requested.client.engine_release_id, profile.engine_release_id)) {
      return "The Delta walk-forward profile is bound to engine release er_quantbt_111.";
    }
    if (requested.execution_route !== profile.execution_route) {
      return "The Delta walk-forward profile accepts only the signal-notional route.";
    }
    if (requested.protocol !== profile.protocol || !requested.walk_forward || requested.windows) {
      return "The Delta walk-forward profile accepts only the advanced walk-forward protocol.";
    }
    if (requested.optimization_mode !== profile.optimization_mode || requested.optimization_schedule !== profile.optimization_schedule) {
      if (!row || row.profile_id === DELTA_WFO_PROFILE_ID)
        return "The Delta walk-forward profile executes only mode_1_decay with the global schedule.";
      return "The optimization mode and schedule must match the exact execution recipe.";
    }
    if (requested.route_params && Object.keys(requested.route_params).length !== 0) {
      return "The Delta walk-forward profile does not accept route-specific parameters.";
    }
    // W5a · A10c sibling: the only admitted overrides are pins of the two
    // what-if axes, on a declared step inside the declared range; every other
    // parameter is still searched exactly as the locked profile says.
    if (profile.optimization_schedule === "per_fold_decay" && requested.parameter_space_overrides.length !== 0) {
      return "The qualified per-fold-decay recipe searches the installed Delta space without parameter overrides.";
    }
    const pinReason = siblingPinReason(requested.parameter_space_overrides);
    if (pinReason !== null || hasNonQ130OptimizationConfig(requested)) {
      return pinReason ?? "The Delta walk-forward profile searches only the installed Delta parameter space and accepts no overrides.";
    }
    // Preview's 400-trial GLOBAL exception must not become 400 per fold.
    if (deltaWfoPreviewLongEnabled(this.config) && row?.preview_override !== null && row !== null) {
      // Research preview only: a long study, bounded; the seed stays locked.
      const trials = requested.optuna_trials;
      if (!Number.isSafeInteger(trials) || trials < DELTA_WFO_PREVIEW_LONG_LIMITS.min_trials ||
          trials > DELTA_WFO_PREVIEW_LONG_LIMITS.max_trials) {
        return "The preview long walk-forward profile admits 2 to 400 Optuna trials.";
      }
    } else if (!recipeTrialCountAdmitted(row??executionRecipe(DELTA_WFO_PROFILE_ID),requested.optuna_trials,this.config)) {
      if (!row || row.profile_id === DELTA_WFO_PROFILE_ID)
        return "The Delta walk-forward profile runs exactly 3 Optuna trials.";
      return `The exact walk-forward recipe admits ${profile.trial_count.min}–${profile.trial_count.max} Optuna trials per study.`;
    }
    if (requested.random_seed !== profile.random_seed) {
      return "The Delta walk-forward profile runs exactly random seed 42.";
    }
    if (requested.data.timeframe !== profile.timeframe) {
      return row?.source_requirement==="FULL03_IMMUTABLE_DELTA_BINDING"
        ? "The requested timeframe must match the exact indexed execution recipe." : "The Delta walk-forward profile accepts only the 1h timeframe.";
    }
    const walkForward = requested.walk_forward;
    if (temporal && !nestedCausal && walkForward.inner !== undefined) {
      if (profile.optimization_mode === "mode_4_is_only_robust")
        return "Mode 4 IS-only uses outer-fold studies without nested inner selection.";
      return "Inner causal selection requires a retained per-fold selection profile; the installed v2 executor is global only.";
    }
    if (nestedCausal && !causalInnerTopologyMatches(walkForward, manifest.topology)) {
      return "The causal inner profile requires a matching engine-built inner plan with 2 to 16 folds inside every outer IS window.";
    }
    if (temporal && (!(DELTA_WFO_V2_PROFILE.frequencies as readonly string[]).includes(walkForward.frequency)
        || !(DELTA_WFO_V2_PROFILE.window_modes as readonly string[]).includes(walkForward.window_mode))) {
      return "The temporal executor admits weekly/monthly/quarterly expanding or rolling folds only.";
    }
    if (!temporal && (walkForward.frequency !== profile.frequency || walkForward.window_mode !== profile.window_mode)) {
      return "The Delta walk-forward profile accepts only weekly expanding folds.";
    }
    const start = utcInstantMs(walkForward.start);
    const end = utcInstantMs(walkForward.end_exclusive);
    const split = utcInstantMs(walkForward.split_mode);
    if (start === null || end === null || split === null || !(start < split && split < end)) {
      return "The Delta walk-forward first out-of-sample boundary must lie strictly inside the walk-forward span.";
    }
    if (end - start > profile.max_span_days * 86_400_000) {
      return row?.source_requirement==="FULL03_IMMUTABLE_DELTA_BINDING"
        ? "The requested span exceeds the target-bar-bounded indexed recipe." : "The Delta walk-forward span exceeds the admitted 92 days.";
    }
    const folds = advancedFoldCount(manifest.topology, walkForward.frequency, walkForward.window_mode);
    if (folds === null || folds < profile.fold_bounds.min || folds > profile.fold_bounds.max) {
      return profile.optimization_mode === "mode_5_full_robust"
        ? "Full-sample calibration requires exactly one engine-planned full-span fold."
        : temporal
        ? "The selected temporal walk-forward profile requires 2 to 16 engine-planned outer folds in the preflight topology."
        : "The Delta walk-forward profile admits 2 to 16 weekly expanding folds in the preflight topology.";
    }
    if ('max_total_trials' in profile && profile.max_total_trials !== null
      && requested.optuna_trials * (profile.optimization_schedule === 'global' ? 1 : folds) > profile.max_total_trials)
      return 'The requested studies exceed the exact total trial budget.';
    if (requested.alpha_binding === null || requested.strategy_id !== requested.alpha_binding.alpha_id) {
      return "The run strategy identity must equal the explicitly bound AlphaVersion identity.";
    }
    return null;
  }

  /** FULL-02: a separate calibration study; never substitutes fixed P04. */
  private optimizedThreeWindowUnsupportedReason(requested: ResearchRequestedSpec, manifest: ResearchPreflightManifestRecord): string | null {
    let row:ReturnType<typeof executionRecipe>;
    try{row=this.optimizedThreeRecipe(requested);}catch{return "No exact indexed execution recipe matches the requested AlphaVersion and timeframe.";}
    const profile = row.public_profile;
    const reason = executionRecipeActivationReason(row, this.config, {engine_release_id: requested.client.engine_release_id, verified: true});
    if (reason !== null) return `The optimized Three Window recipe is not admitted: ${reason}.`;
    const source=this.full03SourceReason(row,requested,manifest);if(source)return source;
    const engine = manifest.effectiveSpec.engine as Record<string, unknown> | undefined;
    if (!engine || engine.execution_route !== profile.execution_route
        || !isCompatibleEngineRelease(typeof engine.engine_release_id === "string" ? engine.engine_release_id : undefined, profile.engine_release_id)
        || engine.engine_release_id !== requested.client.engine_release_id)
      return "The effective preflight engine binding does not match the optimized Three Window recipe.";
    if (requested.schema_version !== "research.requested-spec.v1" || requested.execution_route !== profile.execution_route
        || requested.optimization_mode !== profile.optimization_mode || requested.optimization_schedule !== profile.optimization_schedule
        || requested.data.timeframe !== profile.timeframe || requested.protocol !== profile.protocol || requested.walk_forward)
      return row.source_requirement==="FULL03_IMMUTABLE_DELTA_BINDING"
        ? "Optimized Three Window requires requested-spec v1, its exact signal_notional timeframe and Mode 1/global."
        : "Optimized Three Window requires requested-spec v1, 1h signal_notional and Mode 1/global.";
    if (!recipeTrialCountAdmitted(row,requested.optuna_trials,this.config))
      return "The declared trial count is outside the selected recipe's per-study limits.";
    if (requested.random_seed !== profile.random_seed)
      return "The optimized Three Window recipe requires random seed 42.";
    if (requested.route_params && Object.keys(requested.route_params).length || hasNonQ130OptimizationConfig(requested))
      return "Optimized Three Window accepts no route or optimizer override.";
    const pins = siblingPinReason(requested.parameter_space_overrides);
    if (pins !== null) return pins;
    const windows = requested.windows;
    if (!windows) return "Optimized Three Window requires IS, OOS and an independent holdout.";
    const a = utcInstantMs(windows.is.start), b = utcInstantMs(windows.is.end_exclusive),
      b2 = utcInstantMs(windows.oos.start), c = utcInstantMs(windows.oos.end_exclusive),
      c2 = utcInstantMs(windows.holdout.start), d = utcInstantMs(windows.holdout.end_exclusive);
    if (a === null || b === null || c === null || d === null || b !== b2 || c !== c2 || !(a < b && b < c && c < d))
      return "Optimized Three Window requires contiguous UTC end-exclusive IS/OOS/holdout boundaries.";
    if (d - a > profile.max_span_days! * 86_400_000) return row.source_requirement==="FULL03_IMMUTABLE_DELTA_BINDING"
      ? "The requested span exceeds the target-bar-bounded indexed recipe." : "Optimized Three Window exceeds its admitted 92-day span.";
    if (requested.alpha_binding === null || requested.strategy_id !== requested.alpha_binding.alpha_id)
      return "The strategy must match its immutable Delta AlphaVersion binding.";
    return null;
  }

  /**
   * P04 only ships one real bounded child.  Refuse every field combination it
   * cannot consume rather than silently applying fixed child defaults behind
   * a rich S02 form.  Future installed adapters extend this switch with a new
   * versioned branch; they never broaden P04 by implication.
   */
  private p04UnsupportedReason(
    requested: ResearchRequestedSpec,
    manifest: ResearchPreflightManifestRecord,
  ): string | null {
    const engine = manifest.effectiveSpec.engine;
    if (!engine || typeof engine !== "object" || Array.isArray(engine) ||
        (engine as Record<string, unknown>).execution_route !== requested.execution_route ||
        (engine as Record<string, unknown>).engine_release_id !== requested.client.engine_release_id) {
      return "The effective preflight engine binding no longer matches the submitted request.";
    }
    if (!isCompatibleEngineRelease(requested.client.engine_release_id, P04_DELTA_DECLARED_CONTRACT.execution.engine_release_id)) {
      if (!(engine110QualificationEnabled(this.config) && requested.client.engine_release_id === "er_quantbt_110"
          && requested.schema_version === "research.requested-spec.v1" && requested.data.dataset_id === "crypto-binance-1m"
          && requested.data.symbol === "BTCUSDT" && requested.data.timeframe === "1h")) {
        return "The installed Delta adapter is bound to engine release er_quantbt_111.";
      }
    }
    const profile = executionRecipe(P04_FIXED_QUALIFICATION_PROFILE_ID).public_profile;
    if (requested.execution_route !== profile.execution_route || requested.protocol !== profile.protocol) {
      return "The installed Delta adapter currently accepts only the signal-notional three-window profile.";
    }
    if (requested.optimization_mode !== profile.optimization_mode || requested.optimization_schedule !== profile.optimization_schedule) {
      return "The installed fixed Delta adapter does not execute the requested optimization mode or schedule.";
    }
    if (requested.route_params && Object.keys(requested.route_params).length !== 0) {
      return "The installed Delta adapter does not accept route-specific parameters in this release.";
    }
    if (requested.parameter_space_overrides.length !== 0 || hasNonQ130OptimizationConfig(requested) ||
        requested.optuna_trials !== 1 || requested.early_stopping !== null || requested.random_seed !== null) {
      return "The installed Delta adapter is a fixed-parameter qualification path and does not accept optimization overrides.";
    }
    if (requested.alpha_binding === null || requested.strategy_id !== requested.alpha_binding.alpha_id) {
      return "The run strategy identity must equal the explicitly bound AlphaVersion identity.";
    }
    return null;
  }

  private statusFor(code: ResearchRunCreateError["code"] | null): 400 | 403 | 404 | 409 | 502 | 503 {
    switch (code) {
      case "RESEARCH_RUN_CREATE_FORBIDDEN": return 403;
      case "RESEARCH_RUN_ALPHA_NOT_ACTIVE":
      case "RESEARCH_RUN_PREFLIGHT_STALE": return 409;
      case "RESEARCH_RUN_PREFLIGHT_NOT_READY": return 409;
      case "RESEARCH_RUN_PRODUCER_UNAVAILABLE": return 503;
      case "RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE": return 409;
      default: return 503;
    }
  }
}

/**
 * Parse an ISO-8601 instant as the Python producer DTO does: an instant
 * without an explicit offset is UTC, never the host's local zone.
 */
function utcInstantMs(value: string): number | null {
  if (typeof value !== "string" || value.length < 10 || value.length > 64) return null;
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)) return null;
  const normalized = value.replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(normalized);
  const withTime = normalized.length === 10 ? `${normalized}T00:00:00` : normalized;
  const parsed = Date.parse(hasZone ? withTime : `${withTime}Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * W5a: pins a what-if sibling may carry (the two Screen-07 axes), each on its
 * declared step inside its declared range. Null when admitted.
 */
function siblingPinReason(overrides: ResearchRequestedSpec["parameter_space_overrides"]): string | null {
  if (overrides.length === 0) return null;
  const refused = "The Delta walk-forward profile searches only the installed Delta parameter space and accepts no overrides except what-if pins on rvol and slpercent.";
  if (overrides.length > WHATIF_PROFILE.axes.length) return refused;
  const seen = new Set<string>();
  for (const override of overrides) {
    const axis = WHATIF_PROFILE.axes.find((entry) => entry.parameter === override.name);
    if (override.kind !== "pin" || !axis || seen.has(override.name)) return refused;
    seen.add(override.name);
    const range = P04_DELTA_DECLARED_CONTRACT.parameter_space[axis.parameter as "rvol" | "slpercent"];
    const value = parseDecimal(String(override.value));
    const low = parseDecimal(String(range.minimum));
    const high = parseDecimal(String(range.maximum));
    const step = parseDecimal(String(range.step));
    if (!value || !low || !high || !step) return "A what-if pin must be an exact decimal.";
    const scale = Math.max(value.scale, low.scale, high.scale, step.scale);
    const at = (entry: { units: bigint; scale: number }) => entry.units * 10n ** BigInt(scale - entry.scale);
    const v = at(value);
    if (v < at(low) || v > at(high) || (v - at(low)) % at(step) !== 0n) {
      return `The what-if pin ${override.name} must lie on its declared step inside ${range.minimum}–${range.maximum}.`;
    }
  }
  return null;
}

/** Bind declared inner controls to the actual P08 engine-built plan. */
function causalInnerTopologyMatches(walkForward: NonNullable<ResearchRequestedSpec["walk_forward"]>, topology: Record<string, unknown>): boolean {
  const inner = walkForward.inner, bounds = DELTA_CAUSAL_INNER_PROFILE.inner_constraints;
  if (!inner || !bounds.frequencies.some(value => value === inner.split_frequency) ||
      !bounds.window_modes.some(value => value === inner.window_mode) ||
      !new RegExp(bounds.train_window_pattern).test(inner.train_window)) return false;
  const minimum = inner.min_folds ?? bounds.fold_bounds.min;
  if (minimum < bounds.fold_bounds.min || minimum > bounds.fold_bounds.max ||
      topology.plan_source !== "quantbt.walkforward.WalkForwardEngine.build_folds") return false;
  const plan = topology.inner_validation;
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return false;
  const actual = plan as Record<string, unknown>;
  if (actual.split_frequency !== inner.split_frequency || actual.window_mode !== inner.window_mode ||
      actual.train_window !== inner.train_window || actual.min_folds !== minimum) return false;
  const folds = topology.folds;
  return Array.isArray(folds) && folds.length >= DELTA_CAUSAL_INNER_PROFILE.fold_bounds.min &&
    folds.length <= DELTA_CAUSAL_INNER_PROFILE.fold_bounds.max && folds.every(fold => {
      if (!fold || typeof fold !== "object" || Array.isArray(fold)) return false;
      const count = (fold as Record<string, unknown>).inner_fold_count;
      return typeof count === "number" && Number.isSafeInteger(count) && count >= minimum && count <= bounds.fold_bounds.max;
    });
}

/** Fold count of the immutable P08 advanced topology; null for any other shape. */
function advancedFoldCount(topology: Record<string, unknown>, frequency: string, windowMode: string): number | null {
  if (!topology || typeof topology !== "object" || Array.isArray(topology)) return null;
  // Bind the source topology to the admitted request, not W1's constants.
  // W1 still rejects other schedules above; v2 owns its separately pinned set.
  if (topology.protocol !== "advanced_walk_forward" || topology.frequency !== frequency ||
      topology.window_mode !== windowMode || topology.sealed_holdout !== null) {
    return null;
  }
  return Array.isArray(topology.folds) ? topology.folds.length : null;
}
