/**
 * S11-C1 (A: §4.3, §4.5) · the pack loader and composer: the integrity check
 * of the registry, the composition of one selection into an ordered pack set
 * with its digest, and the lookup of a pack by a stored ref + digest.
 *
 * `verifyPackRegistry` runs once at module load (`AI_NATIVE_PACK_REGISTRY_CHECK`,
 * read by `select.ts`), so a pack whose digest, version, changelog or tools
 * drifted fails the module, never one turn. It also refuses volatile text in
 * a pack (an ISO time, an epoch in milliseconds, a UUID or an AI Native id):
 * a stable prefix carries no value that changes per request (A: §4.5).
 *
 * What it never does: load a pack from the database, a request, a retrieved
 * document or a tool output; accept a ref whose digest is not the registry's
 * (`resolvePack` answers a typed refusal, never a fallback pack); or let a
 * model or a user write a pack. Retrieved text is data and stays in an
 * UNTRUSTED block (HF-V11-10).
 */

import type { ContextDeliveryPlanV1 } from "../../bridge/contract";
import { AI_NATIVE_TOOL_CATALOG } from "../../gateway/policy";
import { canonicalJson, sha256Digest } from "../canonical";
import { type InstructionPack, PACK_REGISTRY, packByRef } from "./registry";
import type { PackSelection } from "./select";

/** Text that would make a stable block change per request (A: §4.5): ISO time, epoch ms, UUID, AI Native id. */
export const VOLATILE_TOKEN_PATTERNS: readonly { name: string; pattern: RegExp }[] = Object.freeze([
  { name: "ISO_TIMESTAMP", pattern: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/ },
  { name: "EPOCH_MS", pattern: /\b\d{13}\b/ },
  { name: "UUID", pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i },
  { name: "AI_NATIVE_ID", pattern: /\b[a-z]{2,4}_[a-z2-7]{20}\b/ },
]);

/** The names of the volatile patterns `text` contains (empty when none). */
export function volatileTokensIn(text: string): string[] {
  return VOLATILE_TOKEN_PATTERNS.filter((entry) => entry.pattern.test(text)).map((entry) => entry.name);
}

export interface PackRegistryProblem {
  ref: string;
  problem: "DIGEST_MISMATCH" | "DUPLICATE_REF" | "CHANGELOG_NOT_CURRENT" | "VERSION_NOT_IN_REF" | "TOOL_NOT_IN_CATALOG" | "VOLATILE_TEXT" | "TOKEN_ESTIMATE_MISMATCH";
  detail: string;
}

/** Every problem of a pack list (pure; the registry passes it at load). */
export function packRegistryProblems(packs: readonly InstructionPack[]): PackRegistryProblem[] {
  const problems: PackRegistryProblem[] = [];
  const seen = new Set<string>();
  for (const pack of packs) {
    if (seen.has(pack.ref)) problems.push({ ref: pack.ref, problem: "DUPLICATE_REF", detail: "a ref is registered once" });
    seen.add(pack.ref);
    if (sha256Digest(pack.content) !== pack.digest) problems.push({ ref: pack.ref, problem: "DIGEST_MISMATCH", detail: "digest is not sha256(content)" });
    if (pack.token_estimate.tokens !== Math.ceil(pack.content.length / 4)) problems.push({ ref: pack.ref, problem: "TOKEN_ESTIMATE_MISMATCH", detail: "chars / 4" });
    if (pack.changelog.at(-1)?.version !== pack.version) problems.push({ ref: pack.ref, problem: "CHANGELOG_NOT_CURRENT", detail: "the last changelog line names the version" });
    if (!pack.ref.endsWith(`:${pack.version}`)) problems.push({ ref: pack.ref, problem: "VERSION_NOT_IN_REF", detail: "the ref ends with the version" });
    for (const tool of pack.required_tools) {
      if (!AI_NATIVE_TOOL_CATALOG.some((entry) => entry.name === tool)) problems.push({ ref: pack.ref, problem: "TOOL_NOT_IN_CATALOG", detail: tool });
    }
    for (const name of volatileTokensIn(pack.content)) problems.push({ ref: pack.ref, problem: "VOLATILE_TEXT", detail: name });
  }
  return problems;
}

/** Throws on the first problem; returns the verified count. */
export function verifyPackRegistry(packs: readonly InstructionPack[]): { packs: number; registry_digest: string } {
  const problems = packRegistryProblems(packs);
  if (problems.length > 0) throw new Error(`instruction pack registry is not consistent: ${problems.map((item) => `${item.ref} ${item.problem} ${item.detail}`).join("; ")}`);
  return { packs: packs.length, registry_digest: sha256Digest(packs.map((pack) => `${pack.ref}\u0000${pack.digest}`).join("\n")) };
}

/** Evaluated once at import: a drifted registry fails the module. */
export const AI_NATIVE_PACK_REGISTRY_CHECK = Object.freeze(verifyPackRegistry(PACK_REGISTRY));

/** One composed selection: the packs in delivery order (policy, runtime, skills by ref) and the digest of that set. */
export interface ComposedPackSet {
  refs: string[];
  digests: string[];
  pack_set_digest: string;
  token_estimate: { tokens: number; method: "CHARS_DIV_4"; estimate: true };
}

/** The compiler's order: the core policy, the runtime pack (after the tool block), the skills sorted by ref. */
export function composePacks(selection: PackSelection): ComposedPackSet {
  const ordered = [selection.instruction, ...(selection.runtime ? [selection.runtime] : []),
    ...[...selection.skills].sort((left, right) => (left.ref < right.ref ? -1 : left.ref > right.ref ? 1 : 0))];
  return {
    refs: ordered.map((pack) => pack.ref),
    digests: ordered.map((pack) => pack.digest),
    pack_set_digest: sha256Digest(canonicalJson(ordered.map((pack) => ({ ref: pack.ref, digest: pack.digest })))),
    token_estimate: { tokens: ordered.reduce((sum, pack) => sum + pack.token_estimate.tokens, 0), method: "CHARS_DIV_4", estimate: true },
  };
}

export type PackResolution =
  | { state: "RESOLVED"; pack: InstructionPack }
  | { state: "REFUSED"; reason: "PACK_NOT_REGISTERED" | "PACK_DIGEST_MISMATCH" };

/** A stored ref + digest back to its registry pack; any other ref or digest is refused (never a nearest version). */
export function resolvePack(ref: string, digest: string): PackResolution {
  const pack = packByRef(ref);
  if (!pack) return { state: "REFUSED", reason: "PACK_NOT_REGISTERED" };
  if (pack.digest !== digest) return { state: "REFUSED", reason: "PACK_DIGEST_MISMATCH" };
  return { state: "RESOLVED", pack };
}

/**
 * A: §4.5 audit of a compiled plan's stable prefix: every trusted block that is a pack resolves to its registry
 * digest (so its text is the verified, volatile-free content), and no DYNAMIC block sits before a stable one.
 */
export function stablePrefixAudit(plan: Pick<ContextDeliveryPlanV1, "blocks">): { ref: string; problem: "PACK_NOT_REGISTERED" | "PACK_DIGEST_MISMATCH" | "DYNAMIC_BEFORE_STABLE" }[] {
  const problems: { ref: string; problem: "PACK_NOT_REGISTERED" | "PACK_DIGEST_MISMATCH" | "DYNAMIC_BEFORE_STABLE" }[] = [];
  let dynamicSeen = false;
  for (const block of plan.blocks) {
    if (block.stability === "DYNAMIC") dynamicSeen = true;
    else if (dynamicSeen) problems.push({ ref: block.ref, problem: "DYNAMIC_BEFORE_STABLE" });
    const isPack = block.kind === "TRUSTED_POLICY" || block.kind === "APPROVED_SKILL" || (block.kind === "TRUSTED_RUNTIME_REFERENCE" && !block.ref.startsWith("tool_catalog:"));
    if (!isPack) continue;
    const resolved = resolvePack(block.ref, block.digest ?? "");
    if (resolved.state === "REFUSED") problems.push({ ref: block.ref, problem: resolved.reason });
  }
  return problems;
}
