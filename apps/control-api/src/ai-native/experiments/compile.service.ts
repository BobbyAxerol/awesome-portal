/**
 * S5-B1 · the upstream reads the experiment compiler needs (DX-143), on the
 * user's route only: `ResearchMetadataRepository.loadRunAdapterEligibility`
 * (scope-only), `ResearchFoundationService.atlas(user)` and
 * `ResearchDatasetIndexClient.catalog(user)` composed into the exported pure
 * `runSetupOptions(...)` exactly as the private
 * `ResearchRunSetupController.load` composes them (`RS/run-setup.controller.ts:101-115`;
 * copy risk, BR-65 asks for a service entry; a parity test fails on drift),
 * and `ResearchProgressService.requestedSpec` (scope-only) for an optional
 * baseline. A workspace revision resolves to a registered version only
 * through the S4 registration receipt of its exact bytes.
 *
 * Membership is checked by the caller's store transaction before any read
 * here (the controller-only upstream check is mirrored, never skipped).
 *
 * What it never does: preflight, create or cancel a run, suggest a window,
 * fabricate or store a Portal user (the user object is an argument for this
 * call only), read source bytes, or turn an unreadable baseline into proof of
 * absence.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import type { PortalUser } from "../../domain";
import { projectResearchAlphaVersionDeclaration } from "../../research/alpha-version-declaration";
import { ResearchDatasetIndexClient } from "../../research/dataset-index.client";
import { ResearchFoundationService } from "../../research/foundation.service";
import { ResearchProgressService } from "../../research/progress.service";
import { ResearchMetadataRepository } from "../../research/repository";
import { runSetupOptions } from "../../research/run-setup";
import { RunSetupContextSchema, type RunSetupOptions } from "../../research/run-setup.contract";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeDraftsService, isBuiltInAlpha } from "../drafts/drafts.service";
import type { AiNativeSourceRef } from "../drafts/drafts.contract";
import { AI_NATIVE_DRAFT_REGISTRATION_LOOKUP, type AiNativeDraftRegistrationLookup } from "../drafts/drafts.ports";
import type { CompileBaseline, CompileFacts, CompileSource } from "./compiler";
import type { AiNativeProbeSpec } from "./experiments.contract";
import { PlanSetupUnavailable } from "./experiments.errors";

export interface CompileActor {
  actorUserId: string;
  workspaceId: string;
}

type Eligibility = NonNullable<Awaited<ReturnType<ResearchMetadataRepository["loadRunAdapterEligibility"]>>>;

/** A typed upstream failure (`Research*Error` carries a stable `code` and an HTTP `status`); never its message. */
export function nativeFailure(error: unknown): { code: string; status: number } | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, status, name } = error as { code?: unknown; status?: unknown; name?: unknown };
  return typeof code === "string" && typeof status === "number" && typeof name === "string" && name.startsWith("Research")
    ? { code, status } : null;
}

function sourceInvalid(message: string): AiNativeError {
  return new AiNativeError("EXPERIMENT_SOURCE_INVALID", message, 422);
}

/** `sha256:<hex>` (AI Native) and `<hex>` (upstream) name the same bytes; equality strips the prefix (S4 DX convention). */
const upstreamHex = (digest: string) => digest.replace(/^sha256:/, "");

@Injectable()
export class AiNativeExperimentCompileService {
  constructor(
    @Inject(ResearchMetadataRepository) private readonly repository: Pick<ResearchMetadataRepository, "loadRunAdapterEligibility">,
    @Inject(ResearchFoundationService) private readonly foundation: Pick<ResearchFoundationService, "atlas">,
    @Inject(ResearchDatasetIndexClient) private readonly datasets: Pick<ResearchDatasetIndexClient, "catalog">,
    @Inject(ResearchProgressService) private readonly progress: Pick<ResearchProgressService, "requestedSpec">,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Optional() @Inject(AI_NATIVE_DRAFT_REGISTRATION_LOOKUP) private readonly registrations: AiNativeDraftRegistrationLookup | null = null,
    @Optional() @Inject(AiNativeDraftsService) private readonly drafts: Pick<AiNativeDraftsService, "readForTool"> | null = null,
  ) {}

  /**
   * DX-153 (agent path, scope-only facts): the SourceRef of an
   * `experiments.prepare` source. A registered AlphaVersion is read through
   * `loadRunAdapterEligibility` (its bytes digest, never the bytes); a draft
   * revision through the drafts store. The built-in alpha and a version that
   * is not an imported source are refused (hi-fi picker copy, Q-13).
   */
  async agentSource(actor: CompileActor, source: { alpha_id: string; alpha_version_id: string } | { draft_id: string; revision_id: string }): Promise<AiNativeSourceRef> {
    if ("draft_id" in source) {
      if (!this.drafts) throw sourceInvalid("Workspace drafts are not readable here.");
      const read = await this.drafts.readForTool(actor, source.draft_id, source.revision_id);
      return { kind: "WORKSPACE_REVISION", draft_id: source.draft_id, revision_id: read.revision.revision_id, digest: read.revision.source_digest };
    }
    if (isBuiltInAlpha(source.alpha_id, source.alpha_version_id)) throw sourceInvalid("built-in alphas run in Backtest Loop only");
    const version = await this.eligibility({ workspaceId: actor.workspaceId, actorUserId: actor.actorUserId }, source.alpha_id, source.alpha_version_id);
    if (version.sourceDigest === null || !/^[0-9a-f]{64}$/.test(version.sourceDigest)) {
      throw sourceInvalid("Only an imported AlphaVersion can be probed here · built-in alphas run in Backtest Loop only");
    }
    return { kind: "REGISTERED_ALPHA_VERSION", alpha_id: source.alpha_id, alpha_version_id: source.alpha_version_id, digest: `sha256:${version.sourceDigest}` };
  }

  /** Every fact one compile needs, read in order: source, eligibility, setup, baseline. */
  async facts(user: PortalUser, actor: CompileActor, spec: AiNativeProbeSpec): Promise<CompileFacts> {
    const scope = { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId };
    const source = await this.source(actor, spec);
    let setup: RunSetupOptions | null = null;
    let parameterSpace: CompileFacts["parameterSpace"] = null;
    let configDigest: string | null = null;
    let dataIssues: string[][] = [];
    if (source.kind === "REGISTERED" && !source.built_in) {
      const version = await this.eligibility(scope, source.alpha_id, source.alpha_version_id);
      if (version.sourceDigest !== null && spec.source.kind === "REGISTERED_ALPHA_VERSION" && version.sourceDigest !== upstreamHex(spec.source.digest)) {
        throw sourceInvalid("The source digest does not match the registered AlphaVersion's bytes; pick the version again.");
      }
      try {
        parameterSpace = projectResearchAlphaVersionDeclaration(version.declaredContract, version.entrypoint).parameter_space;
      } catch {
        throw new PlanSetupUnavailable("The AlphaVersion setup declaration is unavailable; nothing was compiled.", "RESEARCH_PREFLIGHT_UNAVAILABLE", 503);
      }
      if (spec.data !== null) {
        const context = { alpha_id: source.alpha_id, alpha_version_id: source.alpha_version_id, ...spec.data };
        const parsed = RunSetupContextSchema.safeParse(context);
        if (!parsed.success) {
          dataIssues = parsed.error.issues.map((issue) => issue.path.map(String));
        } else {
          const loaded = await this.setupOptions(user, scope, version, parsed.data);
          setup = loaded.setup;
          configDigest = loaded.configDigest;
        }
      }
    }
    const baseline = spec.baseline_run_id !== null ? await this.baseline(scope, spec.baseline_run_id) : null;
    return { source, setup, parameterSpace, configDigest, baseline, dataIssues };
  }

  /** DX-143 step 2: the registered version a spec names, or why it is not executable yet. */
  async source(actor: CompileActor, spec: AiNativeProbeSpec): Promise<CompileSource> {
    if (spec.source.kind === "REGISTERED_ALPHA_VERSION") {
      return { kind: "REGISTERED", alpha_id: spec.source.alpha_id, alpha_version_id: spec.source.alpha_version_id,
        built_in: isBuiltInAlpha(spec.source.alpha_id, spec.source.alpha_version_id) };
    }
    // A workspace revision executes only through the S4 registration receipt of its exact bytes (03 Register DRAFT).
    const registered = this.registrations ? await this.registrations.byDigest(actor, spec.source.digest).catch(() => null) : null;
    if (!registered) return { kind: "UNREGISTERED_WORKSPACE_REVISION" };
    return { kind: "REGISTERED", alpha_id: registered.alpha_id, alpha_version_id: registered.alpha_version_id,
      built_in: isBuiltInAlpha(registered.alpha_id, registered.alpha_version_id) };
  }

  private async eligibility(scope: { workspaceId: string; actorUserId: string }, alphaId: string, alphaVersionId: string): Promise<Eligibility> {
    let version: Eligibility | null;
    try {
      version = await this.repository.loadRunAdapterEligibility(scope, alphaId, alphaVersionId);
    } catch (error) {
      const native = nativeFailure(error);
      if (native && native.status === 400) throw sourceInvalid("The source does not name a readable AlphaVersion of this workspace.");
      throw new PlanSetupUnavailable("The AlphaVersion registry is unavailable; nothing was compiled.", native?.code ?? null, native?.status ?? null);
    }
    if (!version) throw sourceInvalid("The source does not name a readable AlphaVersion of this workspace.");
    return version;
  }

  /**
   * Mirror of `ResearchRunSetupController.load` (`RS/run-setup.controller.ts:101-115`), same order:
   * eligibility (already read) → atlas + catalog in parallel → CURRENT release → temporal guards →
   * `runSetupOptions`. Copy risk BR-65; `test/ai-native-experiments.spec.ts` compares both outputs.
   */
  async setupOptions(user: PortalUser, scope: { workspaceId: string; actorUserId: string }, version: Eligibility,
    context: { alpha_id: string; alpha_version_id: string; dataset_id: string; symbol: string; timeframe: string })
    : Promise<{ setup: RunSetupOptions; configDigest: string | null }> {
    let atlas: Awaited<ReturnType<ResearchFoundationService["atlas"]>>;
    let catalog: Awaited<ReturnType<ResearchDatasetIndexClient["catalog"]>>;
    try {
      [atlas, catalog] = await Promise.all([this.foundation.atlas(user, {}), this.datasets.catalog(user)]);
    } catch (error) {
      const native = nativeFailure(error);
      throw new PlanSetupUnavailable("Run setup facts are unavailable right now; nothing was compiled.", native?.code ?? null, native?.status ?? null);
    }
    if (atlas.selected_release_kind !== "CURRENT") {
      throw new PlanSetupUnavailable("Current release facts are unavailable; nothing was compiled.", "RESEARCH_PREFLIGHT_UNAVAILABLE", 503);
    }
    const guards = atlas.atlas.current_release.walk_forward_options?.temporal_guards;
    try {
      const setup = runSetupOptions(user, this.config, version, { ...context, workspace_id: scope.workspaceId }, atlas.portal_admission, catalog,
        guards ? { label_horizon_bars: guards.release_default, purge_bars: guards.release_default, embargo_bars: guards.release_default } : null, atlas.atlas);
      return { setup, configDigest: atlas.atlas.current_release.config_digest ?? null };
    } catch {
      throw new PlanSetupUnavailable("The AlphaVersion setup declaration is unavailable; nothing was compiled.", "RESEARCH_PREFLIGHT_UNAVAILABLE", 503);
    }
  }

  /** DX-144: a baseline run's requested spec (scope-only); any failure is NOT_READABLE with its native code, never absence proof (UXB-T045). */
  async baseline(scope: { workspaceId: string; actorUserId: string }, runId: string): Promise<CompileBaseline> {
    try {
      const read = await this.progress.requestedSpec(scope, runId);
      return { kind: "READ", run_id: runId, requested_spec: read.requested_spec as Record<string, unknown>, requested_spec_digest: read.requested_spec_digest,
        alpha_version_id: read.alpha_version_id ?? null };
    } catch (error) {
      return { kind: "NOT_READABLE", run_id: runId, reason_code: nativeFailure(error)?.code ?? "BASELINE_NOT_READABLE" };
    }
  }
}
