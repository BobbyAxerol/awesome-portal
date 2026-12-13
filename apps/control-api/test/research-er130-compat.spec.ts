import "reflect-metadata";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { presentResearchAtlas } from "../src/research/atlas-presentation";
import { declarationConditions } from "../src/research/declaration-conditions";
import { ResearchEvidenceHubResponseSchema } from "../src/research/evidence.contract";
import { ResearchFreezeResponseSchema } from "../src/research/freeze.contract";
import { ResearchEvidenceSourceSchema, ResearchSplitSourceSchema } from "../src/research/progress.contract";
import { ResearchSamplerCaptureSchema } from "../src/research/sampler-evidence.contract";
import { ResearchSearchResponseSchema } from "../src/research/search.contract";
import { ResearchSplitResponseSchema } from "../src/research/split.contract";
import { p13EvidenceSourceFixture } from "./research-evidence.fixture";
import {
  COMPATIBLE_CRYPTO_DATASETS,
  isCompatibleCryptoDataset,
  isCompatibleEngineRelease,
} from "../src/research/execution-recipes";
import { ResearchEngineAtlasPrivateSchema, type ResearchPortalAdmission } from "../src/research/foundation.contract";
import { NATIVE_DELTA_BINDINGS, nativeDeltaRecipe } from "../src/research/native-delta.binding";
import { researchPortalAdmission } from "../src/research/portal-admission";
import type { ResearchRequestedSpec } from "../src/research/preflight.contract";
import { ResearchRunAdmissionService } from "../src/research/run-admission.service";
import { admissionRepository, flagConfig, manifestFor, p04Requested, w1Admin, w1Scope } from "./research-w1-wfo.fixture";

const fixturesRoot = resolve(process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts"), "fixtures");
const readFixture = (name: string) => JSON.parse(readFileSync(resolve(fixturesRoot, name), "utf8"));

describe("Phase 2A er_quantbt_130 & multi-dataset compatibility", () => {
  it("matches er_quantbt_130 with er_quantbt_111 recipes while rejecting unknown releases", () => {
    expect(isCompatibleEngineRelease("er_quantbt_130", "er_quantbt_111")).toBe(true);
    expect(isCompatibleEngineRelease("er_quantbt_111", "er_quantbt_111")).toBe(true);
    expect(isCompatibleEngineRelease("er_quantbt_108", "er_quantbt_111")).toBe(false);
    expect(isCompatibleEngineRelease("er_other", "er_quantbt_111")).toBe(false);
    expect(isCompatibleEngineRelease("er_quantbt_111", "er_quantbt_130")).toBe(false);
  });

  it("unlocks compatible 1m crypto datasets while keeping vn-stock-daily isolated", () => {
    for (const ds of COMPATIBLE_CRYPTO_DATASETS) {
      expect(isCompatibleCryptoDataset(ds, "crypto-binance-1m"), ds).toBe(true);
      expect(isCompatibleCryptoDataset("crypto-binance-1m", ds), ds).toBe(true);
      expect(isCompatibleCryptoDataset(ds, "vn-stock-daily"), ds).toBe(false);
    }
    expect(isCompatibleCryptoDataset("vn-stock-daily", "vn-stock-daily")).toBe(true);
    expect(isCompatibleCryptoDataset("crypto-okx-1m", "unknown-ds")).toBe(false);
    expect(isCompatibleCryptoDataset(null, "crypto-binance-1m")).toBe(false);
  });

  it("passes declarationConditions with er_quantbt_130 and crypto-okx-1m", () => {
    const example = readFixture("research-declaration-estimate.v1.available.valid.json");
    const profiles = readFixture("research-foundation.atlas-current.valid.json").portal_admission.profiles;
    const spec = {
      schema_version: "research.requested-spec.v1",
      protocol: "advanced",
      execution_route: "signal_notional",
      data: { dataset_id: "crypto-okx-1m", timeframe: "1h" },
      client: { engine_release_id: "er_quantbt_130" },
      optuna_trials: 3,
      random_seed: 42,
      optimization_mode: "mode_1_decay",
      optimization_schedule: "global",
      early_stopping: null,
      walk_forward: { frequency: "weekly", window_mode: "expanding" },
      route_params: {},
      optimization_config: {},
      parameter_space_overrides: [],
    } as unknown as ResearchRequestedSpec;

    const result = declarationConditions(spec, example.metadata, profiles, ["1h"]);
    expect(result.conditions.find((row) => row.key === "engine_release")?.state).toBe("PASS");
    expect(result.ready_for_preflight).toBe(true);
  });

  it("presents enabled recipes in Engine Atlas when current_release is er_quantbt_130", () => {
    const raw = readFixture("research-foundation.atlas-current.valid.json");
    const source = ResearchEngineAtlasPrivateSchema.parse(structuredClone(raw.atlas));
    source.current_release.release_id = "er_quantbt_130";
    const admission: ResearchPortalAdmission = researchPortalAdmission(
      {
        FEATURE_RESEARCH_RUN_PRODUCER: "true",
        FEATURE_RESEARCH_WFO_PROFILE: "true",
        FEATURE_RESEARCH_PREVIEW_LONG_WFO: "false",
        FEATURE_RESEARCH_VN_OBSERVED_PROFILE: "false",
      } as never,
      { ...raw.atlas.current_release, release_id: "er_quantbt_111" },
    );
    const presented = presentResearchAtlas(source, admission);
    expect(presented.routes.some((route) => (route.recipes_enabled?.length ?? 0) > 0)).toBe(true);
  });

  it("admits er_quantbt_130 on crypto-okx-1m for native route and rejects er_quantbt_108", async () => {
    const binding = NATIVE_DELTA_BINDINGS[0]!;
    const baseSpec = p04Requested({
      alpha_binding: { alpha_id: binding.alphaId, alpha_version_id: binding.alphaVersionId },
      execution_route: binding.declaredContract.execution.execution_route as never,
      data: { dataset_id: "crypto-okx-1m", symbol: "BTCUSDT", timeframe: "1h" },
      client: { engine_release_id: "er_quantbt_130", config_digest: "a".repeat(64) },
    });
    const row = nativeDeltaRecipe(baseSpec)!;
    if (row.work_schema_version === "research.native-optimized-work.v1") {
      baseSpec.optimization_mode = row.public_profile.optimization_mode as typeof baseSpec.optimization_mode;
      baseSpec.optuna_trials = 100;
      baseSpec.random_seed = 42;
    }
    const manifest = manifestFor(baseSpec);
    const start = Date.parse(baseSpec.windows!.is.start) - 300 * 3600000;
    manifest.datasetBinding = {
      ...manifest.datasetBinding,
      ...baseSpec.data,
      timezone: "UTC",
      source_manifest_digest: "d".repeat(64),
      range_start_utc_ms: start,
      range_end_exclusive_utc_ms: Date.parse(baseSpec.windows!.holdout.end_exclusive),
      closed_bar_policy: "CLOSED_BARS_ONLY",
      provenance: {
        warmup_start_utc_ms: start,
        metadata_index_revision: "b".repeat(64),
        metadata_index_source_manifest_digest: "d".repeat(64),
        metadata_index_as_of_utc_ms: Date.now(),
        clock_basis: "UTC_FIXED_INTERVAL_OPEN_TIME_V1",
        source_timezone: "UTC",
        warmup_semantics: "FIXED_INTERVAL_PREDECESSORS_V1",
      },
    };
    const flags = {
      ...flagConfig(true),
      FEATURE_RESEARCH_FULL06_PROFILE: "true",
      PORTAL_ENV: "local",
      AUTH_MODE: "dev",
      RESEARCH_RECIPE_QUALIFICATION_PROFILE_ID: row.profile_id,
    };
    const version = {
      alphaId: binding.alphaId,
      alphaVersionId: binding.alphaVersionId,
      lifecycleState: "ACTIVE",
      declaredContract: binding.declaredContract,
      entrypoint: binding.entrypoint,
      binding: { adapterId: binding.adapterId, contractDigest: binding.adapterContractDigest },
      sourceDigest: null,
    };
    const service = new ResearchRunAdmissionService(admissionRepository(manifest, version) as never, flags as never);
    const admitted = await service.require(w1Admin, w1Scope, manifest.preflightToken, baseSpec);
    expect(admitted.profile?.id).toBe(row.profile_id);

    const oldSpec = { ...baseSpec, client: { engine_release_id: "er_quantbt_108", config_digest: "a".repeat(64) } };
    const oldManifest = manifestFor(oldSpec);
    oldManifest.datasetBinding = manifest.datasetBinding;
    const oldService = new ResearchRunAdmissionService(admissionRepository(oldManifest, version) as never, flags as never);
    await expect(oldService.require(w1Admin, w1Scope, oldManifest.preflightToken, oldSpec)).rejects.toMatchObject({
      code: "RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE",
    });
  });

  it("unlocks all 8 executable QuantBT 1.3.0 routes when FEATURE_RESEARCH_Q130_ROUTES=true without altering legacy tests", () => {
    const raw = readFixture("research-foundation.atlas-current.valid.json");
    const source = ResearchEngineAtlasPrivateSchema.parse(structuredClone(raw.atlas));
    source.current_release.release_id = "er_quantbt_130";
    const admission = researchPortalAdmission(
      {
        FEATURE_RESEARCH_RUN_PRODUCER: "true",
        FEATURE_RESEARCH_WFO_PROFILE: "true",
        FEATURE_RESEARCH_PREVIEW_LONG_WFO: "false",
        FEATURE_RESEARCH_Q130_ROUTES: "true",
      } as never,
      { ...raw.atlas.current_release, release_id: "er_quantbt_130", verified: true },
    );
    const presented = presentResearchAtlas(source, admission);
    const admittedRoutes = presented.routes.filter((r) => (r.recipes_enabled?.length ?? 0) > 0).map((r) => r.route_id);
    expect(admittedRoutes).toHaveLength(8);
    expect(admittedRoutes).toContain("intrabar_bracket");
    expect(admittedRoutes).toContain("portfolio");
    expect(admittedRoutes).toContain("basket");
    expect(admittedRoutes).toContain("arbitrage");
    expect(admittedRoutes).toContain("fill_replay");
    expect(admittedRoutes).not.toContain("options");
    expect(admittedRoutes).not.toContain("nautilus_dca_grid");
  });

  it("accepts engine_version 1.3.0 across evidence, split, search, freeze, and sampler capture schemas", () => {
    const unwrap = (schema: unknown): { shape: Record<string, any> } =>
      (schema as { _def?: { schema?: unknown }; shape?: Record<string, any> }).shape
        ? (schema as { shape: Record<string, any> })
        : unwrap((schema as { _def: { schema: unknown } })._def.schema);

    const source = structuredClone(p13EvidenceSourceFixture());
    source.source.engine_version = "1.3.0";
    expect(ResearchEvidenceSourceSchema.safeParse(source).success).toBe(true);

    expect(unwrap(ResearchSplitSourceSchema).shape.source.shape.engine_version.safeParse("1.3.0").success).toBe(true);
    expect(unwrap(ResearchEvidenceHubResponseSchema).shape.core.shape.engine_version.safeParse("1.3.0").success).toBe(true);
    expect(unwrap(ResearchSplitResponseSchema).shape.provenance.shape.engine_version.safeParse("1.3.0").success).toBe(true);
    expect(unwrap(ResearchSearchResponseSchema).shape.provenance.shape.engine_version.safeParse("1.3.0").success).toBe(true);
    expect(unwrap(ResearchFreezeResponseSchema).shape.engine_pin.shape.engine_version.safeParse("1.3.0").success).toBe(true);

    expect(
      ResearchSamplerCaptureSchema.safeParse({
        schema_version: "research.sampler-public-observer.v1",
        state: "AVAILABLE",
        reason_code: null,
        scope: "OPTUNA_PUBLIC_SAMPLER_INVOCATIONS_NOT_TPE_DENSITY",
        engine_version: "1.3.0",
        optuna_version: "4.1.0",
        capture_complete: true,
        invocation_count: 0,
        recorded_trial_count: 0,
        omitted_trial_count: 0,
        study_count: 0,
        artifact_sha256: "a".repeat(64),
        size_bytes: 128,
        studies: [],
        sampled_trial_count: 0,
        omitted_sample_trial_count: 0,
        sample_trials: [],
      }).success,
    ).toBe(true);
  });
});
