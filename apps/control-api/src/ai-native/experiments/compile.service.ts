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
 * S6-B1 (DX-168, DX-170): a batch reads the setup facts once per distinct
 * source (the S5 mirror unchanged, BR-65), and a declared reuse is checked
 * on the user's route through the S5 run admission port: `requestedSpec`
 * (scope-only) for the digest and alpha version, `progress` (PortalUser,
 * BR-20) for the native status; FIXTURE runtime answers
 * `NOT_VERIFIED_FIXTURE` without a read (BR-77).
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
import { nodeProbeSpec, sourceKey } from "./batch-compiler";
import type { AiNativeBatchSpec, AiNativeProbeSpec, AiNativeReuseOutcome, AiNativeReuseVerification } from "./experiments.contract";
import { AI_NATIVE_RUN_ADMISSION, type AiNativeRunAdmission } from "./dispatch/run-admission.port";
import { PlanSetupUnavailable } from "./experiments.errors";
import { AI_NATIVE_RUN_SETUP_PRODUCER, type AiNativeRunSetupProducer } from "./run-setup.producer"; // S12-P2B (BR-64, BR-65)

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
    /* S6-B1 (DX-170): the S5 run admission port for declared reuse checks (requestedSpec + progress); absent → NOT_READABLE. */
    @Optional() @Inject(AI_NATIVE_RUN_ADMISSION) private readonly admission: Pick<AiNativeRunAdmission, "requestedSpec" | "progress">
      /* S12-P2B (BR-72) */ & Partial<Pick<AiNativeRunAdmission, "runStatuses" | "hubCore">> | null = null,
    /* S12-P2B (BR-64, BR-65): the Research route's own setup handler; absent (unit hosts) → the S5 mirror below. */
    @Optional() @Inject(AI_NATIVE_RUN_SETUP_PRODUCER) private readonly setupProducer: AiNativeRunSetupProducer | null = null,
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
    let catalog: Awaited<ReturnType<ResearchDatasetIndexClient["catalog"]>> | null;
    try {
      // S12-P2B: with the producer bound the route reads its own catalog; only the atlas (config digest) is read here.
      [atlas, catalog] = await Promise.all([this.foundation.atlas(user, {}), this.setupProducer ? Promise.resolve(null) : this.datasets.catalog(user)]);
    } catch (error) {
      const native = nativeFailure(error);
      throw new PlanSetupUnavailable("Run setup facts are unavailable right now; nothing was compiled.", native?.code ?? null, native?.status ?? null);
    }
    if (atlas.selected_release_kind !== "CURRENT") {
      throw new PlanSetupUnavailable("Current release facts are unavailable; nothing was compiled.", "RESEARCH_PREFLIGHT_UNAVAILABLE", 503);
    }
    if (this.setupProducer) {
      // S12-P2B (BR-64, BR-65, DX-P2B-03): the real producer (the route's own handler, same parse, membership and composition);
      // the atlas read above only supplies the release config digest the plan records.
      try {
        return { setup: await this.setupProducer.setupOptions(user, scope, context), configDigest: atlas.atlas.current_release.config_digest ?? null };
      } catch (error) {
        const native = nativeFailure(error);
        throw new PlanSetupUnavailable("Run setup facts are unavailable right now; nothing was compiled.", native?.code ?? "RESEARCH_PREFLIGHT_UNAVAILABLE", native?.status ?? 503);
      }
    }
    const guards = atlas.atlas.current_release.walk_forward_options?.temporal_guards;
    try {
      const setup = runSetupOptions(user, this.config, version, { ...context, workspace_id: scope.workspaceId }, atlas.portal_admission, catalog as NonNullable<typeof catalog>,
        guards ? { label_horizon_bars: guards.release_default, purge_bars: guards.release_default, embargo_bars: guards.release_default } : null, atlas.atlas);
      return { setup, configDigest: atlas.atlas.current_release.config_digest ?? null };
    } catch {
      throw new PlanSetupUnavailable("The AlphaVersion setup declaration is unavailable; nothing was compiled.", "RESEARCH_PREFLIGHT_UNAVAILABLE", 503);
    }
  }

  /**
   * S6-B1 (DX-168): the facts of each distinct source of a batch, read once
   * per source with the shared data binding (the S5 order per source).
   */
  async batchFacts(user: PortalUser, actor: CompileActor, spec: AiNativeBatchSpec): Promise<Map<string, CompileFacts>> {
    const out = new Map<string, CompileFacts>();
    const window = spec.window_sets[0]!;
    for (const config of spec.configs) {
      const key = sourceKey(config.source);
      if (out.has(key)) continue;
      out.set(key, await this.facts(user, actor, nodeProbeSpec(spec, config.config_key, window.window_key)));
    }
    return out;
  }

  /**
   * S6-B1 (DX-170): one check per declared reuse, on the user's route. VERIFIED
   * iff the run's requested-spec digest and alpha version equal the node's and
   * its native status is COMPLETED (sealed by contract); the native fields are
   * returned verbatim. Any read failure is NOT_READABLE (never absence proof);
   * FIXTURE runtime is NOT_VERIFIED_FIXTURE without a read.
   */
  async verifyReuse(user: PortalUser, actor: CompileActor, items: ReadonlyArray<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    const scope = { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId };
    const fixture = this.config.FEATURE_AI_NATIVE_FIXTURE_RUNS === "true";
    const out: ReuseVerificationResult[] = [];
    // S12-P2B (BR-72): with the scope-only authority reads bound, one Run Library `ids` poll for every candidate run.
    const authority = !fixture && this.admission?.runStatuses && this.admission.hubCore ? await this.authorityStatuses(scope, items.map((item) => item.run_id)) : null;
    for (const item of items) {
      const empty = { requested_spec_digest: null, alpha_version_id: null, status: null, readiness: null };
      if (fixture) {
        out.push({ ...item, outcome: "NOT_VERIFIED_FIXTURE", native: empty });
        continue;
      }
      if (!this.admission) {
        out.push({ ...item, outcome: "NOT_READABLE", native: empty });
        continue;
      }
      const spec = await this.admission.requestedSpec(scope, item.run_id).catch(() => ({ kind: "FAILED" as const }));
      if (spec.kind !== "OK") {
        out.push({ ...item, outcome: "NOT_READABLE", native: empty });
        continue;
      }
      if (authority) {
        out.push(await this.authorityReuse(scope, item, spec.body, authority));
        continue;
      }
      const progress = await this.admission.progress(user, scope, item.run_id).catch(() => ({ kind: "FAILED" as const }));
      const native = {
        requested_spec_digest: typeof spec.body.requested_spec_digest === "string" ? spec.body.requested_spec_digest.slice(0, 160) : null,
        alpha_version_id: typeof spec.body.alpha_version_id === "string" ? spec.body.alpha_version_id.slice(0, 191) : null,
        ...(progress.kind === "OK" ? nativeRunStatus(progress.body) : { status: null, readiness: null }),
      };
      const exact = native.requested_spec_digest !== null && upstreamHex(native.requested_spec_digest) === upstreamHex(item.requested_spec_digest)
        && native.alpha_version_id === item.alpha_version_id;
      const outcome: AiNativeReuseOutcome = !exact ? "NOT_EXACT" : progress.kind !== "OK" || native.status === null ? "NOT_READABLE"
        : native.status === "COMPLETED" && (native.readiness === null || native.readiness === "SEALED") ? "VERIFIED" : "NOT_COMPLETED";
      out.push({ ...item, outcome, native });
    }
    return out;
  }

  /** S12-P2B (BR-72): the durable Run Library statuses of the candidate runs (empty map when the poll is not answered). */
  private async authorityStatuses(scope: { workspaceId: string; actorUserId: string }, runIds: readonly string[]): Promise<Map<string, string>> {
    const read = await this.admission!.runStatuses!(scope, [...new Set(runIds)].slice(0, 50)).catch(() => ({ kind: "FAILED" as const }));
    const out = new Map<string, string>();
    if (read.kind === "OK") for (const fact of read.body) if (fact.status_basis === "DURABLE_LIFECYCLE") out.set(fact.run_id, fact.status);
    return out;
  }

  /**
   * S12-P2B (BR-72, DX-P2B-07): an exact reuse confirmed by the authority, scope-only and without a PortalUser:
   * VERIFIED iff the run's requested spec (digest + AlphaVersion) is the node's, its Run Library status is COMPLETED,
   * and the Hub core publishes the same requested-spec digest with readiness COMPLETE and availability AVAILABLE.
   * A Hub that publishes another digest is NOT_EXACT, one that is not complete NOT_COMPLETED, an unread one
   * NOT_READABLE. The reused run's dataset snapshot is not re-resolved (no preflight, no manifest): `snapshot`
   * says NOT_RE_RESOLVED and the readout's REUSE row keeps `REUSE_SNAPSHOT_NOT_RE_RESOLVED`.
   */
  private async authorityReuse(scope: { workspaceId: string; actorUserId: string }, item: { node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string },
    spec: { requested_spec_digest: unknown; alpha_version_id?: unknown }, statuses: Map<string, string>): Promise<ReuseVerificationResult> {
    const hub = await this.admission!.hubCore!(scope, item.run_id).catch(() => ({ kind: "FAILED" as const }));
    const core = hub.kind === "OK" ? hub.body : null;
    const native: ReuseVerificationResult["native"] = {
      requested_spec_digest: typeof spec.requested_spec_digest === "string" ? spec.requested_spec_digest.slice(0, 160) : null,
      alpha_version_id: typeof spec.alpha_version_id === "string" ? spec.alpha_version_id.slice(0, 191) : null,
      status: statuses.get(item.run_id)?.slice(0, 40) ?? null,
      readiness: core?.readiness.slice(0, 40) ?? null,
      authority: {
        basis: "RUN_LIBRARY_STATUS_AND_HUB_CORE",
        hub_requested_spec_digest: core?.requested_spec_digest?.slice(0, 160) ?? null,
        hub_revision: core?.revision?.slice(0, 200) ?? null,
        engine_version: core?.engine_version?.slice(0, 40) ?? null,
        dataset_binding_digest: core?.dataset_binding_digest?.slice(0, 160) ?? null,
        manifest_digest: core?.manifest_digest?.slice(0, 160) ?? null,
        snapshot: "NOT_RE_RESOLVED",
      },
    };
    const exact = native.requested_spec_digest !== null && upstreamHex(native.requested_spec_digest) === upstreamHex(item.requested_spec_digest)
      && native.alpha_version_id === item.alpha_version_id;
    const hubDigest = core?.requested_spec_digest ?? null;
    const outcome: AiNativeReuseOutcome = !exact || (hubDigest !== null && upstreamHex(hubDigest) !== upstreamHex(item.requested_spec_digest)) ? "NOT_EXACT"
      : native.status === null || core === null || hubDigest === null ? "NOT_READABLE"
        : native.status === "COMPLETED" && core.readiness === "COMPLETE" && core.availability_state === "AVAILABLE" ? "VERIFIED" : "NOT_COMPLETED";
    return { ...item, outcome, native };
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

/** S6-B1 (DX-170): one declared reuse check, native fields verbatim. */
export interface ReuseVerificationResult {
  node_key: string;
  run_id: string;
  requested_spec_digest: string;
  alpha_version_id: string;
  outcome: AiNativeReuseOutcome;
  native: { requested_spec_digest: string | null; alpha_version_id: string | null; status: string | null; readiness: string | null;
    /* S12-P2B (BR-72) */ authority?: NonNullable<AiNativeReuseVerification["native"]["authority"]> };
}

/**
 * S6-B1: the native run status and mandatory readiness of a
 * `research.progress-read.v1` body, verbatim (`current.effective_status`,
 * else the snapshot `status`; `progress.readiness.mandatory`). Never
 * re-mapped; S6-B2's pacing may reuse it.
 */
export function nativeRunStatus(body: Record<string, unknown>): { status: string | null; readiness: string | null } {
  const current = body.current as { effective_status?: unknown } | undefined;
  const progress = body.progress as { status?: unknown; readiness?: { mandatory?: unknown } } | null | undefined;
  const status = typeof current?.effective_status === "string" ? current.effective_status : typeof progress?.status === "string" ? progress.status : null;
  const readiness = typeof progress?.readiness?.mandatory === "string" ? progress.readiness.mandatory : null;
  return { status: status?.slice(0, 40) ?? null, readiness: readiness?.slice(0, 40) ?? null };
}
