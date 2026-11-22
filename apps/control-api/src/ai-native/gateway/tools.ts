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
  AiNativeReadReceipt,
  AiNativeToolCard,
} from "../session.contract";
import { AI_NATIVE_CONTEXT_COMPONENT_KEYS, AiNativeEvidenceCardSchema } from "../session.contract";
import type { ReadEvidenceArguments, ReadEvidenceSection, ReadSessionContextArguments } from "./policy";
import { assertToolPinned, toolRegistryEntry, ToolPinRefusal, type ToolReaderResolver } from "./tool-registry";
import { hubClaims, hubMetricCells, hubOosPerformance } from "../context/readers/evidence";
import { producerRefusedMessage } from "../context/producer-compat"; // A3-C item 2 (C4)
// S11-E1 (C1 leftover): the session scope facts of a cache-capable evidence read.
import { CAUSAL_TASK_KINDS, type EvaluationScopeMode } from "../context/cutoff";

export const MAXIMUM_INLINE_TOOL_OUTPUT_CHARS = 8_192;

/** S2: DI token of the `ToolReaderResolver` the registry tools read through (bound in `ai-native.module.ts`). */
export const AI_NATIVE_TOOL_READERS = Symbol("AI_NATIVE_TOOL_READERS");
const NO_READERS: ToolReaderResolver = { get: () => null };

export const TOOL_REF_NOT_PINNED_MESSAGE = "Pin the run in Context before reading its evidence.";
/** One neutral message for a missing and a forbidden run (F-04). */
export const EVIDENCE_NOT_READABLE_MESSAGE = "This run is not readable here.";
export const EVIDENCE_UNAVAILABLE_MESSAGE = "Evidence is unavailable right now; nothing was read.";

/** Content order when the model asks for several sections: the smallest facts first, so a truncation cuts `core`. */
const SECTION_ORDER: readonly ReadEvidenceSection[] = ["availability", "summary", "core"];
/**
 * S2: write order of every section (the default request stays SECTION_ORDER):
 * the C06 metric cells, the registry v3 OOS cells and the claims come before
 * the larger `summary` and `core`, so a truncation cuts those first.
 */
const WRITE_ORDER: readonly ReadEvidenceSection[] = ["availability", "metrics", "oos_performance", "claims", "summary", "core"];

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
  /* S3-B1: the live attempt's identity, for tools that persist (analysis.execute, market.find_episodes); never from arguments. */
  sessionId?: string;
  taskId?: string;
  taskKind?: import("../session.store").TaskKind | null;
  turnId?: string;
  attemptId?: string;
  toolCallId?: string;
  /* S11-E1 (C1 leftover): the evaluation scope the attempt's plan recorded (S11-B4); absent → CAUSAL, causal by the task kind. */
  evaluationScope?: { mode: EvaluationScopeMode; causal: boolean; cutoffUtcMs?: number | null } | null;
}

export interface ToolExecutionOutput {
  content: string;
  truncated: boolean;
  summary: string;
  /** NA-05: the evidence card persisted on `tool.call.completed`; S2: or the `READ_RECEIPT` of a registry tool (DX-70). */
  card?: AiNativeToolCard;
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

/**
 * S2: a typed research read failure that still carries its `READ_RECEIPT`
 * (for example a current-source lane conflict with its `lane_state`), so the
 * typed absence is persisted as data on `tool.call.completed` (HF-V11-05).
 */
export class ToolReadFailure extends ToolFailure {
  constructor(failureCode: string, messageSafe: string, readonly receipt: AiNativeReadReceipt) {
    super(failureCode, messageSafe);
    this.name = "ToolReadFailure";
  }
}

@Injectable()
export class AiNativeToolExecutor {
  constructor(
    @Optional() @Inject(AI_NATIVE_EVIDENCE_READER) private readonly evidence: AiNativeEvidenceReader | null = null,
    /** S2: per-call reader lookup for the registry tools; without it every registry tool answers its UNAVAILABLE failure. */
    @Optional() @Inject(AI_NATIVE_TOOL_READERS) private readonly readers: ToolReaderResolver | null = null,
  ) {}

  async execute(name: string, args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionOutput> {
    if (name === "research.read_session_context") return this.readSessionContext(args as ReadSessionContextArguments, context);
    if (name === "research.read_evidence") return this.readEvidence(args as ReadEvidenceArguments, context);
    const entry = toolRegistryEntry(name);
    if (entry) {
      try {
        assertToolPinned(entry, args, context.pinnedRefs);
      } catch (error) {
        if (error instanceof ToolPinRefusal) throw new ToolRefusal("TOOL_REF_NOT_PINNED", error.messageSafe);
        throw error;
      }
      return entry.execute(args, context, this.readers ?? NO_READERS);
    }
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
        // S11-E1 (C1 leftover): the facts the evidence cache keys and checks (no cutoff is carried by an evidence read: a causal read stays live).
        ...(context.sessionId ? { cache: {
          sessionId: context.sessionId,
          scopeMode: context.evaluationScope?.mode ?? "CAUSAL",
          causal: context.evaluationScope ? context.evaluationScope.causal : context.taskKind !== undefined && context.taskKind !== null && CAUSAL_TASK_KINDS.has(context.taskKind),
          cutoffUtcMs: null,
        } } : {}),
      });
    } catch (error) {
      if (error instanceof AiNativeEvidenceReadError) {
        throw error.reason === "NOT_READABLE"
          ? new ToolFailure("EVIDENCE_NOT_READABLE", EVIDENCE_NOT_READABLE_MESSAGE)
          : new ToolFailure("EVIDENCE_UNAVAILABLE", (error.compat // A3-C item 2 (C4): say the producer body was refused, and which layer
            ? producerRefusedMessage({ code: error.compat.code, detail: `refused at ${error.compat.path}` }) : null) ?? EVIDENCE_UNAVAILABLE_MESSAGE);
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
    for (const section of WRITE_ORDER) {
      if (!requested.has(section)) continue;
      if (section === "metrics") {
        document.metrics = { metric_registry_version: hub.metric_registry_version, cells: hubMetricCells(hub) };
      } else if (section === "oos_performance") {
        document.oos_performance = hubOosPerformance(hub);
      } else if (section === "claims") {
        // The run claim; `claims: "NOT_READ"` above keeps saying methodology claims were not read (no PortalUser, BR-20).
        document.claim = hubClaims(hub).claim;
      } else if (section === "availability") {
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
