/**
 * S11-K2 (addendum A: §7.3, audit 7.3c; BR-21) · read tools whose upstream
 * read can write.
 *
 * `research.read_report` calls `ResearchReportService.read`, the read the
 * Report screen's GET calls. When no sealed report is stored, that read may
 * claim and run its bounded local repair of a missing WFO report
 * (`claimMissingWfo` → `materialize` → `markRepairOutcome`), with the
 * current-source feature on or for a prepared native profile. A tool with
 * `READ_AUTHORIZED` must not cause that write, and the reader cannot opt out
 * (BR-21 asks the producer for a side-effect-free `readStored`).
 *
 * A3 U-R2: that read now exists (`readStored`) and the REAL reader uses it,
 * so the table below is empty; the rules stay for any later read with an
 * upstream write. While a tool is listed it is unavailable wherever the REAL
 * reader is bound (`FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` not "true"):
 * - offered catalogs drop it (`toolsForConfig`, `toolsForTask`) when the
 *   deployment config names the flag "false" (the parsed config always has
 *   the key; a harness wiring without it keeps its pinned list);
 * - the gateway refuses a call DENIED `REPORT_READ_HAS_SIDE_EFFECT` before
 *   anything runs unless the config says FIXTURE (no config = refused);
 * - the executor refuses a non-FIXTURE bound reader the same way, without
 *   calling it (defense in depth for any caller of the executor).
 * The FIXTURE reader serves a contract fixture and writes nothing, so a
 * fixture deployment keeps the tool.
 */

export const REPORT_READ_HAS_SIDE_EFFECT = "REPORT_READ_HAS_SIDE_EFFECT";

export const REPORT_READ_HAS_SIDE_EFFECT_MESSAGE =
  "The report read can repair a missing report upstream (a write), so it is not offered as a read; nothing was read or written.";

/** Tools whose REAL read is not side-effect free, with the typed reason and the producer proposal that would lift it. */
export const SIDE_EFFECT_READ_TOOLS: Readonly<Record<string, { reason_code: string; proposal: string }>> = Object.freeze({
  // A3 U-R2: `research.read_report` left this table when its REAL reader moved to the side-effect-free `readStored` (BR-21 closed).
});

/** The flag that binds the side-effect-free FIXTURE readers instead of the REAL ones. */
const FIXTURE_FLAG = "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE";

/** Gateway / executor rule: the tool is refused unless the deployment binds the FIXTURE readers (null config = refused). */
export function sideEffectReadRefused(toolName: string, flags: Readonly<Record<string, unknown>> | null): { reason_code: string } | null {
  const rule = SIDE_EFFECT_READ_TOOLS[toolName];
  if (!rule) return null;
  return flags !== null && flags[FIXTURE_FLAG] === "true" ? null : { reason_code: rule.reason_code };
}

/** Catalog rule: drop the tool when the config names the REAL binding explicitly (`"false"`); an unnamed flag keeps the list. */
export function sideEffectReadOffered(toolName: string, flags: Readonly<Record<string, unknown>>): boolean {
  return SIDE_EFFECT_READ_TOOLS[toolName] === undefined || flags[FIXTURE_FLAG] !== "false";
}
