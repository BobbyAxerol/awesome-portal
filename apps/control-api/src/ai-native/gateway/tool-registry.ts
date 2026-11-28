/**
 * S2 (ANX-02) tool registry: research READ tool name → executor function,
 * the generalised pin gate (DX-62) and the bounded section writer every
 * research tool uses for its inline output.
 *
 * `AiNativeToolExecutor.execute` keeps its two ANX-01/NA-05 branches
 * (`research.read_session_context`, `research.read_evidence`) and dispatches
 * every other catalog name through `aiNativeToolRegistry()`. Each entry
 * names its pin scope; the executor runs `assertToolPinned` before calling
 * the entry, so a run-scoped tool never reads a run that is not a pinned RUN
 * ref and an alpha-scoped tool never reads an alpha that is not a pinned
 * ALPHA ref. Workspace-scoped tools (list, search, capabilities) need no pin.
 *
 * Readers are resolved per call through `ToolReaderResolver` (a Nest
 * `ModuleRef` lookup in production, a plain map in tests), so the two S2
 * packages register readers and entries without editing each other's code:
 * S2-B1 entries come from `read-tools-1.ts`, S2-B2 entries are appended
 * after the B1 block.
 *
 * What it never does: it never authorises anything by itself (catalog,
 * mode and argument checks stay in `policy.checkToolCall`), never takes a
 * workspace or an actor from arguments, never writes, and never returns
 * more than `MAXIMUM_INLINE_TOOL_OUTPUT_CHARS` characters without saying
 * `truncated`.
 */

import type { AiNativeContextRef } from "../session.contract";
import { READ_TOOLS_1 } from "./read-tools-1";
import { READ_TOOLS_2 } from "./read-tools-2";
import { ANALYSIS_TOOLS } from "../analysis/analysis.tools";
import { DRAFT_TOOLS } from "../drafts/drafts.tools";
import { AUTHORING_TOOLS } from "../authoring/authoring.tools";
import { EXPERIMENT_TOOLS } from "../experiments/experiments.tools";
// S7-B1 (DX-204, DX-206)
import { MEMORY_TOOLS } from "../memory/memory.tools";
import { READ_TOOLS_3 } from "./read-tools-3"; // S10-C1 (BR-27)
import { DIAGNOSE_TOOLS } from "./diagnose.tool"; // S11-K1 (A: §4.2, R1)
import { READ_ALPHA_SOURCE_TOOLS } from "./read-alpha-source"; // A3 U-R3
import type { ToolExecutionContext, ToolExecutionOutput } from "./tools";

/** Inline output bound shared with `tools.ts` (same value, kept here to avoid a load-order cycle). */
export const REGISTRY_MAXIMUM_INLINE_CHARS = 8_192;

export const TOOL_RUN_NOT_PINNED_MESSAGE = "Pin the run in Context before reading it.";
export const TOOL_ALPHA_NOT_PINNED_MESSAGE = "Pin the alpha in Context before reading it.";
/* S4-B1 (DX-126): draft tools read or propose only on a pinned DRAFT ref. */
export const TOOL_DRAFT_NOT_PINNED_MESSAGE = "Pin the draft in Context before reading or proposing a change to it.";
/* S5-B1 (DX-153): experiment tools read only a pinned EXPERIMENT ref. */
export const TOOL_EXPERIMENT_PIN_MESSAGE = "Pin the experiment in Context before reading or revising it.";
/* A3 U-R3 (BR-11): the registered source tool reads only a pinned ALPHA_VERSION ref. */
export const TOOL_ALPHA_VERSION_NOT_PINNED_MESSAGE = "Pin the alpha version in Context before reading its source.";

/** Which pinned ref, if any, a tool needs before it may read (DX-62 extended). */
export type ToolPinScope =
  | { kind: "WORKSPACE" }
  | { kind: "RUN"; argument: "run_id" }
  | { kind: "ALPHA"; argument: "alpha_id" }
  /* S4-B1 (DX-126): a workspace draft `dft_…` pinned as a DRAFT ref. */
  | { kind: "DRAFT"; argument: "draft_id" }
  /* S5-B1 (DX-153): an experiment `xpt_…` pinned as an EXPERIMENT ref. */
  | { kind: "EXPERIMENT"; argument: "experiment_id" }
  /* A3 U-R3 (BR-11): a registered version `av_…` pinned as an ALPHA_VERSION ref. */
  | { kind: "ALPHA_VERSION"; argument: "alpha_version_id" };

/** Per-call reader lookup by DI token; null when nothing is bound for that token. */
export interface ToolReaderResolver {
  get<T>(token: symbol): T | null;
}

export type ToolExecutorFn = (
  args: Record<string, unknown>,
  context: ToolExecutionContext,
  readers: ToolReaderResolver,
) => Promise<ToolExecutionOutput>;

export interface ToolRegistryEntry {
  pin: ToolPinScope;
  execute: ToolExecutorFn;
}

/** A refusal thrown by the pin gate; `tools.ts` turns it into `ToolRefusal("TOOL_REF_NOT_PINNED", …)`. */
export class ToolPinRefusal extends Error {
  constructor(readonly messageSafe: string) {
    super("TOOL_REF_NOT_PINNED");
    this.name = "ToolPinRefusal";
  }
}

/** Throws `ToolPinRefusal` unless the scoped argument equals a pinned ref of the right kind. */
export function assertToolPinned(entry: ToolRegistryEntry, args: Record<string, unknown>, pinnedRefs: readonly AiNativeContextRef[]): void {
  if (entry.pin.kind === "WORKSPACE") return;
  const value = args[entry.pin.argument];
  const refKind = entry.pin.kind;
  const pinned = typeof value === "string" && pinnedRefs.some((ref) => ref.ref_kind === refKind && ref.ref === value);
  if (!pinned) {
    throw new ToolPinRefusal(refKind === "RUN" ? TOOL_RUN_NOT_PINNED_MESSAGE : refKind === "DRAFT" ? TOOL_DRAFT_NOT_PINNED_MESSAGE
      : refKind === "EXPERIMENT" ? TOOL_EXPERIMENT_PIN_MESSAGE : refKind === "ALPHA_VERSION" ? TOOL_ALPHA_VERSION_NOT_PINNED_MESSAGE : TOOL_ALPHA_NOT_PINNED_MESSAGE);
  }
}

/**
 * Write a JSON document section by section, most important first. A section
 * that does not fit is left out whole and its name is listed in
 * `sections_omitted`; `truncated` is true exactly when something was left
 * out or the head alone had to be cut. Values are never rounded or
 * reformatted: each section is serialised as the reader returned it.
 */
export function writeBoundedSections(
  head: Record<string, unknown>,
  sections: ReadonlyArray<readonly [string, unknown]>,
  limit: number = REGISTRY_MAXIMUM_INLINE_CHARS,
): { content: string; truncated: boolean; omitted: string[] } {
  const document: Record<string, unknown> = { ...head };
  const omitted: string[] = [];
  const reserve = 64 + sections.reduce((total, [name]) => total + name.length + 3, 0);
  for (const [name, value] of sections) {
    const candidate = JSON.stringify({ ...document, [name]: value });
    if (candidate.length + reserve <= limit) document[name] = value;
    else omitted.push(name);
  }
  if (omitted.length > 0) document.sections_omitted = omitted;
  const full = JSON.stringify(document);
  if (full.length <= limit) return { content: full, truncated: omitted.length > 0, omitted };
  return { content: full.slice(0, limit), truncated: true, omitted };
}

/**
 * Write a JSON document whose last field is a list of rows, row by row in
 * upstream order: a row that does not fit stops the list there (never a gap
 * in the middle). `rows_inline` and `rows_total` say how many were written;
 * `truncated` is true exactly when a row was left out or the head alone had
 * to be cut. Rows are serialised verbatim.
 */
export function writeBoundedRows(
  head: Record<string, unknown>,
  rowsKey: string,
  rows: readonly unknown[],
  limit: number = REGISTRY_MAXIMUM_INLINE_CHARS,
): { content: string; truncated: boolean; rowsInline: number } {
  const included: unknown[] = [];
  const reserve = 96;
  const render = (count: number) => JSON.stringify({ ...head, rows_inline: count, rows_total: rows.length, [rowsKey]: included });
  for (const row of rows) {
    included.push(row);
    if (render(included.length).length + reserve > limit) {
      included.pop();
      break;
    }
  }
  const full = render(included.length);
  const cut = included.length < rows.length;
  if (full.length <= limit) return { content: full, truncated: cut, rowsInline: included.length };
  return { content: full.slice(0, limit), truncated: true, rowsInline: included.length };
}

let registry: Readonly<Record<string, ToolRegistryEntry>> | null = null;

/**
 * Research READ tools other than the two in-class branches of
 * `AiNativeToolExecutor`, built on first use (never at module load, so the
 * import cycle tools.ts → tool-registry.ts → read-tools-N.ts → tools.ts is
 * harmless whichever file loads first). Append-only: S2-B1 spreads
 * `READ_TOOLS_1`; S2-B2 appends its entries (or a spread of its own file)
 * after it. Entry files use `tools.ts` / this file only inside functions.
 */
export function aiNativeToolRegistry(): Readonly<Record<string, ToolRegistryEntry>> {
  registry ??= Object.freeze({
    ...READ_TOOLS_1,
    // S2-B2 entries below this line.
    ...READ_TOOLS_2,
    // S3-B1 analysis tools (market.*, analysis.execute).
    ...ANALYSIS_TOOLS,
    // S4-B1 draft tools (draft.read, draft.propose_change); S4-B2 entries below this line.
    ...DRAFT_TOOLS,
    // S4-B2 authoring tools (preview.request, authoring.read_validation).
    ...AUTHORING_TOOLS,
    // S5-B1 experiment tools (experiments.prepare, experiments.read).
    ...EXPERIMENT_TOOLS,
    // S7-B1 memory tools (reviews.submit, observations.propose, decisions.propose, profiles.read, readouts.read).
    ...MEMORY_TOOLS,
    // S10-C1 (BR-27): research.read_run_progress.
    ...READ_TOOLS_3,
    // S11-K1 (A: §4.2, R1): research.diagnose.
    ...DIAGNOSE_TOOLS,
    // A3 U-R3 (BR-11): research.read_alpha_source.
    ...READ_ALPHA_SOURCE_TOOLS,
  });
  return registry;
}

/** The registry entry of a tool name, or undefined (own properties only). */
export function toolRegistryEntry(name: string): ToolRegistryEntry | undefined {
  const entries = aiNativeToolRegistry();
  return Object.prototype.hasOwnProperty.call(entries, name) ? entries[name] : undefined;
}
