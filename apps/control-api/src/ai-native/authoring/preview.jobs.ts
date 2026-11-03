/**
 * S4-B2 · the preview job builder for subject `ai_native.preview.v1`
 * (DX-119…DX-121; bound to `AI_NATIVE_PREVIEW_JOB_BUILDER`, called by the S3
 * dispatcher at dispatch, outside any transaction held across a read).
 *
 * It reads the preview row of the ALPHA_PREVIEW analysis, the exact source
 * bytes of its target (a revision of the draft or the open proposal's
 * candidate bytes) and baseline, re-reads the bar windows of the pinned
 * MARKET binding with the S3 scan (rows keep the published decimal strings,
 * gaps are carried and never filled), digests them, and returns the
 * `ai_native.preview_job.v1` document of `packages/contracts/ai-native/
 * preview/job.schema.json`. `loader.preferred` is DEFINITION_FILE whenever
 * `AI_NATIVE_PREVIEW_PYTHON` is unset (Q-01, DX-S4-C1-2).
 *
 * What it never does: send a credential, a URL or a metric to the worker,
 * read research source bytes, choose `expected_entrypoint` (always null: the
 * worker reads ALPHA_CONTRACT), or build a job for a non-preview analysis.
 */

import { Inject, Injectable } from "@nestjs/common";

import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { AI_NATIVE_ANALYSIS_LIMITS } from "../session.contract";
import { isPreviewAnalysis, type AiNativePreviewJobBuilder } from "../analysis/analysis.ports";
import { DEFAULT_ANALYSIS_BUDGET } from "../analysis/analysis.service";
import { AiNativeMarketContextService } from "../analysis/market-context.service";
import { AI_NATIVE_PREVIEW_JOB_SCHEMA_VERSION, AiNativePreviewJobSchema, jobPinsOf, type AiNativePreviewJob } from "./authoring.contract";
import { readPreviewWindow } from "./authoring.logic";
import { bindingDigest } from "../drafts/drafts.logic"; // A3 U-R6
import type { AiNativePlotBinding } from "../drafts/drafts.contract"; // A3 U-R6
import { AI_NATIVE_AUTHORING_STORE, type AiNativeAuthoringStore } from "./authoring.store";

/** A3 U-R6 (BR-51): the HELPER layers of a plot binding as job helper bindings (the worker proves each call site). */
export function helperBindingsOf(binding: AiNativePlotBinding | null): NonNullable<AiNativePreviewJob["targets"][number]["helpers"]> {
  return (binding?.layers ?? []).flatMap((layer) => (layer.kind === "HELPER" && layer.helper_args
    ? [{ layer_id: layer.layer_id, symbol: layer.call_site, args: layer.helper_args }] : []));
}

/** A job that cannot be built; the dispatcher records `terminalReason` on the FAILED attempt. */
export class PreviewJobUnbuildable extends AiNativeError {
  constructor(readonly terminalReason: string, message: string) {
    super("PREVIEW_NOT_READABLE", message, 404);
    this.name = "PreviewJobUnbuildable";
  }
}

@Injectable()
export class AiNativePreviewJobs implements AiNativePreviewJobBuilder {
  constructor(
    @Inject(AI_NATIVE_AUTHORING_STORE) private readonly store: AiNativeAuthoringStore,
    @Inject(AiNativeMarketContextService) private readonly market: Pick<AiNativeMarketContextService, "scan">,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
  ) {}

  async build(analysisId: string, attemptId: string, ordinal: number, fencing: number): Promise<AiNativePreviewJob> {
    const facts = await this.store.withSystem(async (tx) => {
      const analysis = await tx.analysis.getAnalysis(analysisId);
      const preview = await tx.previewByAnalysis(analysisId);
      if (!analysis || !isPreviewAnalysis(analysis) || !preview || preview.workspace_id !== analysis.workspace_id) {
        throw new PreviewJobUnbuildable("PREVIEW_JOB_UNBUILDABLE", "The preview of this job is not readable; nothing was run.");
      }
      const binding = await tx.analysis.getBinding(preview.spec.binding_ref);
      if (!binding || binding.workspace_id !== preview.workspace_id) {
        throw new PreviewJobUnbuildable("PREVIEW_BINDING_REQUIRED", "The market context of this preview is not readable; nothing was run.");
      }
      const target = preview.spec.target;
      let candidate: string;
      let plotBinding: AiNativePlotBinding | null = null; // A3 U-R6: the target's binding names its helper layers
      if (target.kind === "WORKSPACE_REVISION") {
        const revision = await tx.drafts.getRevision(target.revision_id);
        if (!revision || revision.draft_id !== preview.draft_id || revision.source_digest !== target.digest) {
          throw new PreviewJobUnbuildable("PREVIEW_SOURCE_NOT_READABLE", "The revision of this preview is not readable; nothing was run.");
        }
        candidate = revision.source_text;
        plotBinding = revision.plot_binding;
      } else {
        const proposal = await tx.drafts.getProposal(target.proposal_id);
        if (!proposal || proposal.draft_id !== preview.draft_id || proposal.candidate_digest !== target.candidate_digest) {
          throw new PreviewJobUnbuildable("PREVIEW_SOURCE_NOT_READABLE", "The proposal of this preview is not readable; nothing was run.");
        }
        candidate = proposal.candidate_text;
        plotBinding = proposal.plot_binding_patch ?? (await tx.drafts.getRevision(proposal.base_revision_id))?.plot_binding ?? null;
      }
      // The binding the preview was asked for (DX-117 digest, presentation excluded): a later binding change never reaches this job.
      if (plotBinding && preview.spec.plot_binding_digest && bindingDigest(plotBinding) !== preview.spec.plot_binding_digest) {
        throw new PreviewJobUnbuildable("PREVIEW_SOURCE_NOT_READABLE", "The plot binding of this preview changed; nothing was run.");
      }
      let baseline: string | null = null;
      if (preview.spec.baseline) {
        const revision = await tx.drafts.getRevision(preview.spec.baseline.revision_id);
        if (!revision || revision.draft_id !== preview.draft_id || revision.source_digest !== preview.spec.baseline.digest) {
          throw new PreviewJobUnbuildable("PREVIEW_SOURCE_NOT_READABLE", "The baseline revision of this preview is not readable; nothing was run.");
        }
        baseline = revision.source_text;
      }
      return { analysis, preview, binding: binding.body, candidate, baseline, helpers: helperBindingsOf(plotBinding) };
    });
    const { preview, binding } = facts;
    const spec = preview.spec;
    const asOf = this.clock.now();
    const toJob = (window: Awaited<ReturnType<typeof readPreviewWindow>>) => {
      const { first_evaluated_utc_ms: _first, ...rest } = window;
      return { ...rest, as_of_utc_ms: asOf };
    };
    // A3 U-R5/U-R6: a DATASET window reads as the analysis actor (membership and account re-checked per page).
    const reader = { actorUserId: facts.analysis.actor_user_id, workspaceId: facts.analysis.workspace_id };
    const bars = toJob(await readPreviewWindow(this.market, binding, spec.window, reader));
    const second = spec.second_window ? toJob(await readPreviewWindow(this.market, binding, spec.second_window, reader)) : null;
    let perturbation: { cutoff_index: number; seed: number } | null = null;
    if (spec.perturbation) {
      const cutoff = bars.lead_in_count + spec.perturbation.cutoff_index;
      if (cutoff >= bars.rows.length) {
        throw new PreviewJobUnbuildable("PREVIEW_WINDOW_SHORT", "The window now holds fewer bars than the perturbation cutoff; nothing was run.");
      }
      perturbation = { cutoff_index: cutoff, seed: spec.perturbation.seed };
    }
    const targets: AiNativePreviewJob["targets"] = [
      { role: "CANDIDATE", source_digest: preview.source_digest, source_text: facts.candidate, expected_entrypoint: null, pins: jobPinsOf(spec.pins),
        ...(facts.helpers.length > 0 ? { helpers: facts.helpers } : {}) },
    ];
    if (facts.baseline !== null && spec.baseline) {
      targets.unshift({ role: "BASELINE", source_digest: spec.baseline.digest, source_text: facts.baseline, expected_entrypoint: null, pins: jobPinsOf(spec.baseline_pins ?? spec.pins) });
    }
    return AiNativePreviewJobSchema.parse({
      schema_version: AI_NATIVE_PREVIEW_JOB_SCHEMA_VERSION,
      preview_id: preview.preview_id,
      analysis_id: analysisId,
      attempt_id: attemptId,
      attempt_ordinal: ordinal,
      fencing_token: fencing,
      workspace_id: preview.workspace_id,
      mode: preview.mode,
      targets,
      bars,
      second_window: second,
      perturbation,
      seed: spec.seed,
      budget: {
        ...DEFAULT_ANALYSIS_BUDGET,
        inline_rows_max: AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax,
        inline_bytes_max: AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax,
        stdout_bytes: AI_NATIVE_ANALYSIS_LIMITS.tailChars,
        stderr_bytes: AI_NATIVE_ANALYSIS_LIMITS.tailChars,
      },
      loader: { preferred: preview.loader_preferred, allow_definition_file: true },
      issued_at_utc_ms: asOf,
    });
  }
}
