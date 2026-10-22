/**
 * In-process executors of the AI Native tool catalog: the ANX-01
 * `research.read_session_context` and the NA-05 `research.read_evidence`.
 *
 * An executor receives arguments the gateway already validated and a context
 * the gateway already authorized; it never reads another session, never
 * writes, never calls a provider, and returns bounded output that the bridge
 * must treat as untrusted data. `research.read_evidence` reads one QuantBT
 * run through the bound `AiNativeEvidenceReader` only when that run is a
 * pinned `RUN` ref of the task's context; it never retries, never starts or
 * cancels a run, and keeps the Hub's values verbatim (no rounding, nulls kept).
 *
 * A refusal is a `ToolRefusal` (the gateway answers DENIED); a typed failure
 * is a `ToolFailure` (FAILED with its code); anything else the gateway
 * answers as `TOOL_EXECUTION_FAILED`.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import {
  AI_NATIVE_EVIDENCE_READER,
  AiNativeEvidenceReadError,
  type AiNativeEvidenceRead,
  type AiNativeEvidenceReader,
} from "../context/evidence-reader";
import type {
  AiNativeContextComponentKey,
  AiNativeContextManifest,
  AiNativeContextRef,
  AiNativeEvidenceCard,
} from "../session.contract";
import { AI_NATIVE_CONTEXT_COMPONENT_KEYS, AiNativeEvidenceCardSchema } from "../session.contract";
import type { ReadEvidenceArguments, ReadEvidenceSection, ReadSessionContextArguments } from "./policy";

export const MAXIMUM_INLINE_TOOL_OUTPUT_CHARS = 8_192;

export const TOOL_REF_NOT_PINNED_MESSAGE = "Pin the run in Context before reading its evidence.";
/** One neutral message for a missing and a forbidden run (F-04). */
export const EVIDENCE_NOT_READABLE_MESSAGE = "This run is not readable here.";
export const EVIDENCE_UNAVAILABLE_MESSAGE = "Evidence is unavailable right now; nothing was read.";

/** Content order when the model asks for several sections: the smallest facts first, so a truncation cuts `core`. */
const SECTION_ORDER: readonly ReadEvidenceSection[] = ["availability", "summary", "core"];

export interface ToolExecutionContext {
  contextRevision: number;
  manifest: AiNativeContextManifest;
  pinnedRefs: readonly AiNativeContextRef[];
  /** The session owner and workspace; a tool never takes them from arguments. */
  actorUserId: string;
  workspaceId: string;
  /** Server clock when the tool runs (UTC ms). */
  nowUtcMs: number;
  signal?: AbortSignal;
}

export interface ToolExecutionOutput {
  content: string;
  truncated: boolean;
  summary: string;
  /** NA-05: the evidence card persisted on `tool.call.completed`; only `research.read_evidence` sets it. */
  card?: AiNativeEvidenceCard;
}

/** A typed tool outcome other than SUCCEEDED, carried to the gateway. */
export class ToolOutcomeError extends Error {
  constructor(readonly outcome: "DENIED" | "FAILED", readonly failureCode: string, readonly messageSafe: string) {
    super(failureCode);
    this.name = "ToolOutcomeError";
  }
}

/** The tool refused before reading anything: the gateway answers DENIED. */
export class ToolRefusal extends ToolOutcomeError {
  constructor(failureCode: string, messageSafe: string) {
    super("DENIED", failureCode, messageSafe);
    this.name = "ToolRefusal";
  }
}

/** The tool ran and failed typed: the gateway answers FAILED with this code. */
export class ToolFailure extends ToolOutcomeError {
  constructor(failureCode: string, messageSafe: string) {
    super("FAILED", failureCode, messageSafe);
    this.name = "ToolFailure";
  }
}

@Injectable()
export class AiNativeToolExecutor {
  constructor(
    @Optional() @Inject(AI_NATIVE_EVIDENCE_READER) private readonly evidence: AiNativeEvidenceReader | null = null,
  ) {}

  async execute(name: string, args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionOutput> {
    if (name === "research.read_session_context") return this.readSessionContext(args as ReadSessionContextArguments, context);
    if (name === "research.read_evidence") return this.readEvidence(args as ReadEvidenceArguments, context);
    throw new Error(`no executor for ${name}`);
  }

  private readSessionContext(args: ReadSessionContextArguments, context: ToolExecutionContext): ToolExecutionOutput {
    const requested = args.components ?? [...AI_NATIVE_CONTEXT_COMPONENT_KEYS];
    const components: Partial<Record<AiNativeContextComponentKey, { state: string; ref: string | null; summary: string | null }>> = {};
    for (const key of requested) {
      const component = context.manifest[key];
      components[key] = { state: component.state, ref: component.ref, summary: component.summary };
    }
    const full = JSON.stringify({ context_revision: context.contextRevision, components, pinned_refs: context.pinnedRefs });
    const bound = requested.filter((key) => context.manifest[key].state === "BOUND").length;
    return {
      ...bounded(full),
      summary: `Read session context r${context.contextRevision}: ${bound} of ${requested.length} components bound`,
    };
  }

  private async readEvidence(args: ReadEvidenceArguments, context: ToolExecutionContext): Promise<ToolExecutionOutput> {
    const pinned = context.pinnedRefs.some((ref) => ref.ref_kind === "RUN" && ref.ref === args.run_id);
    if (!pinned) throw new ToolRefusal("TOOL_REF_NOT_PINNED", TOOL_REF_NOT_PINNED_MESSAGE);
    if (!this.evidence) throw new ToolFailure("EVIDENCE_UNAVAILABLE", EVIDENCE_UNAVAILABLE_MESSAGE);
    let read: AiNativeEvidenceRead;
    try {
      read = await this.evidence.read({
        actorUserId: context.actorUserId,
        workspaceId: context.workspaceId,
        runId: args.run_id,
        signal: context.signal,
      });
    } catch (error) {
      if (error instanceof AiNativeEvidenceReadError) {
        throw error.reason === "NOT_READABLE"
          ? new ToolFailure("EVIDENCE_NOT_READABLE", EVIDENCE_NOT_READABLE_MESSAGE)
          : new ToolFailure("EVIDENCE_UNAVAILABLE", EVIDENCE_UNAVAILABLE_MESSAGE);
      }
      throw error;
    }
    const hub = read.hub;
    const card = AiNativeEvidenceCardSchema.safeParse({
      kind: "EVIDENCE",
      source_kind: read.source_kind,
      run_id: hub.run_id,
      workspace_id: context.workspaceId,
      revision: hub.revision,
      etag: hub.etag,
      readiness: hub.readiness,
      availability: hub.availability,
      as_of_utc_ms: hub.as_of_utc_ms,
      read_at_utc_ms: context.nowUtcMs,
      data: hub.core.data,
      claims: "NOT_READ",
      open_path: `/research/quantbt/runs/${hub.run_id}/evidence`,
    });
    if (!card.success || hub.run_id !== args.run_id) throw new ToolFailure("EVIDENCE_UNAVAILABLE", EVIDENCE_UNAVAILABLE_MESSAGE);

    const requested = new Set<ReadEvidenceSection>(args.sections ?? SECTION_ORDER);
    const document: Record<string, unknown> = {
      source_kind: read.source_kind,
      run_id: hub.run_id,
      workspace_id: context.workspaceId,
      revision: hub.revision,
      etag: hub.etag,
      claims: "NOT_READ",
    };
    for (const section of SECTION_ORDER) {
      if (!requested.has(section)) continue;
      if (section === "availability") {
        document.availability = {
          availability: hub.availability,
          readiness: hub.readiness,
          as_of_utc_ms: hub.as_of_utc_ms,
          series: hub.series.map((item) => ({ kind: item.kind, availability: item.availability })),
          source_absences: hub.source_absences,
        };
      } else if (section === "summary") {
        document.summary = {
          metric_registry_version: hub.metric_registry_version,
          metrics: hub.metrics,
          claim: hub.claim,
          stages: hub.stages,
          warnings: hub.warnings,
        };
      } else {
        document.core = hub.core;
      }
    }
    return {
      ...bounded(JSON.stringify(document)),
      summary: `Read ${read.source_kind} evidence of ${hub.run_id}: readiness ${hub.readiness}, availability ${hub.availability.state}`,
      card: card.data,
    };
  }
}

/** Inline output bound: at most 8 192 characters, `truncated` true exactly when something was cut. */
function bounded(full: string): { content: string; truncated: boolean } {
  const truncated = full.length > MAXIMUM_INLINE_TOOL_OUTPUT_CHARS;
  return { content: truncated ? full.slice(0, MAXIMUM_INLINE_TOOL_OUTPUT_CHARS) : full, truncated };
}
