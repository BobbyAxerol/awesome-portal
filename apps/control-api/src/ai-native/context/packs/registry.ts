/**
 * S7-B2 (DX-214, H:930-945) · the instruction pack registry: every pack the
 * context compiler may deliver, with the metadata the handoff requires (owner,
 * version / digest, applicability, source basis, allowed tools, output and
 * evidence expectations, forbidden claims, token size, eval refs, changelog).
 *
 * The digest is the sha256 of the delivered content (the text a bridge renders
 * for the ref), so a wording change is a new digest and a new prefix
 * (HF-V11-15). The token size is chars / 4 and says it is an estimate. What
 * this registry never does: load a pack from the database or a request, let a
 * model or a user edit one, or carry a clock value, an id or user text.
 * `packages/contracts/ai-native/evals/packs-manifest.v1.json` is generated
 * from it (`S7_WRITE_PACKS_MANIFEST=1 npx vitest run test/ai-native-context.spec.ts`)
 * and checked against it by the same spec.
 */

import type { TaskKind } from "../../session.store";
import { sha256Digest } from "../canonical";
import { CORE_POLICY_PACK } from "../manifest";
import { CORE_POLICY_V020_CONTENT, CORE_POLICY_V020_FORBIDDEN_CLAIMS, CORE_POLICY_V020_OUTPUT_EXPECTATIONS } from "./core-policy";
import { type AiNativeRuntimeRoute, type PackCondition, RUNTIME_PACK_SOURCE, SKILL_PACK_SOURCES, type SkillPackSource } from "./skills";
import { BUILTIN_DELTA_RUNTIME_PACK_SOURCE, S11_C1_SKILL_PACK_SOURCES } from "./skills"; // S11-C1 (A: §4.3, F15-02)
import { STRUCTURED_RETRIEVAL_V100_RETIRED } from "./skills"; // S11-K4
import { IMPORTED_RUNTIME_PACK_SOURCE_V110, IMPORTED_RUNTIME_PACK_SOURCE_V120, READOUT_REVIEWER_V100_RETIRED } from "./skills"; // S12-P2B (A2 §13.3, QE-T052); A3-C 1.2.0
import { READOUT_REVIEWER_V110_RETIRED } from "./skills"; // A3-H (A3 §8.6)

export type PackKind = "CORE_POLICY" | "SKILL" | "RUNTIME";

export interface InstructionPack {
  ref: string;
  kind: PackKind;
  name: string;
  version: string;
  owner: "T";
  applies_to: { task_kinds: readonly TaskKind[]; route: AiNativeRuntimeRoute | null; condition: PackCondition };
  source_basis: readonly string[];
  required_tools: readonly string[];
  output_expectations: readonly string[];
  forbidden_claims: readonly string[];
  /** The delivered text; `digest` is its sha256. */
  content: string;
  digest: string;
  token_estimate: { tokens: number; method: "CHARS_DIV_4"; estimate: true };
  /** The tests that cover the pack (`<file> › <id>`). */
  eval_refs: readonly string[];
  changelog: readonly { version: string; note: string }[];
}

const ALL_KINDS: readonly TaskKind[] = ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"];
const SPEC = "test/ai-native-context.spec.ts";
const S11_C1_SPEC = "test/ai-native-s11-c1.spec.ts"; // S11-C1
const S11_K4_SPEC = "test/ai-native-s11-k4.spec.ts"; // S11-K4
const S12_P2B_SPEC = "test/ai-native-s12-p2b-packs.spec.ts"; // S12-P2B

function composeContent(body: readonly string[], tools: readonly string[], output: readonly string[], forbidden: readonly string[]): string {
  return [
    ...body,
    `Tools this work expects (the gateway still decides): ${tools.join(", ")}.`,
    `Output: ${output.join("; ")}.`,
    `Never claim: ${forbidden.join("; ")}.`,
  ].join("\n");
}

function entry(pack: Omit<InstructionPack, "digest" | "token_estimate">): InstructionPack {
  return Object.freeze({
    ...pack,
    digest: sha256Digest(pack.content),
    token_estimate: Object.freeze({ tokens: Math.ceil(pack.content.length / 4), method: "CHARS_DIV_4" as const, estimate: true as const }),
  });
}

function fromSource(kind: "SKILL" | "RUNTIME", source: SkillPackSource, evalRefs: readonly string[]): InstructionPack {
  return entry({
    ref: `${kind === "SKILL" ? "skill" : "runtime"}:${source.name}:${source.version}`,
    kind,
    name: source.name,
    version: source.version,
    owner: "T",
    applies_to: source.applies_to,
    source_basis: source.source_basis,
    required_tools: source.required_tools,
    output_expectations: source.output_expectations,
    forbidden_claims: source.forbidden_claims,
    content: composeContent(source.body, source.required_tools, source.output_expectations, source.forbidden_claims),
    eval_refs: evalRefs,
    changelog: source.changelog,
  });
}

/** ANX-01's pack, delivered while `FEATURE_AI_NATIVE_CONTEXT_V1` is off (content and digest of `context/manifest.ts`, unchanged). */
export const CORE_POLICY_V010: InstructionPack = entry({
  ref: CORE_POLICY_PACK.ref,
  kind: "CORE_POLICY",
  name: "core-policy",
  version: "0.1.0",
  owner: "T",
  applies_to: { task_kinds: ALL_KINDS, route: null, condition: "ALWAYS" },
  source_basis: ["API_AND_TOOL §7"],
  required_tools: [],
  output_expectations: [],
  forbidden_claims: [],
  content: CORE_POLICY_PACK.content,
  eval_refs: [`${SPEC} › flag off byte-identical plan`],
  changelog: [{ version: "0.1.0", note: "ANX-01 five-line pack." }],
});

/** Q-11: wording only; the gateway policy matrix is unchanged (tested). */
export const CORE_POLICY_V020: InstructionPack = entry({
  ref: "core-policy:0.2.0",
  kind: "CORE_POLICY",
  name: "core-policy",
  version: "0.2.0",
  owner: "T",
  applies_to: { task_kinds: ALL_KINDS, route: null, condition: "ALWAYS" },
  source_basis: ["G:1141-1175", "H:947-972"],
  required_tools: [],
  output_expectations: CORE_POLICY_V020_OUTPUT_EXPECTATIONS,
  forbidden_claims: CORE_POLICY_V020_FORBIDDEN_CLAIMS,
  content: [CORE_POLICY_V020_CONTENT, `Output: ${CORE_POLICY_V020_OUTPUT_EXPECTATIONS.join("; ")}.`, `Never claim: ${CORE_POLICY_V020_FORBIDDEN_CLAIMS.join("; ")}.`].join("\n"),
  eval_refs: [`${SPEC} › HF-V11-14`, `${SPEC} › HF-V11-15`, `${SPEC} › Q-11 policy matrix unchanged`],
  changelog: [
    { version: "0.1.0", note: "ANX-01 five-line pack." },
    { version: "0.2.0", note: "S7-B2: guide core G:1141-1175 and handoff core H:947-972 in English; wording only, no authority, permission or cutoff change (Q-11)." },
  ],
});

const SKILL_EVALS: Record<string, readonly string[]> = {
  alpha_profile_reader: [`${SPEC} › pack registry metadata`],
  evidence_diagnostician: [`${SPEC} › DX-214 selection`],
  comparison_analyst: [`${SPEC} › DX-214 selection`],
  runtime_author: [`${SPEC} › HF-V11-13`],
  causal_reviewer: [`${SPEC} › HF-V11-13`],
  experiment_planner: [`${SPEC} › DX-214 selection`],
  readout_reviewer: [`${SPEC} › DX-214 selection`, /* S12-P2B */ `${S12_P2B_SPEC} › QE-T052 diagnose guidance matches the schema`],
  recovery_assistant: [`${SPEC} › DX-214 selection`],
  // S11-C1 (A: §4.3): the eval cases of the new packs (`packages/contracts/ai-native/evals/pack-evals.v1.json`).
  structured_retrieval: [`${S11_C1_SPEC} › A: §4.3 selection`, `${S11_C1_SPEC} › A: §4.2 diagnostic retrieval`,
    /* S11-K4 */ `${S11_K4_SPEC} › research.diagnose guidance`],
  candle_analyst: [`${S11_C1_SPEC} › A: §4.3 selection`],
  decision_recorder: [`${S11_C1_SPEC} › A: §4.3 selection`, `${S11_C1_SPEC} › A: §4.2 evidence pack`],
  evaluation_scope_causal: [`${S11_C1_SPEC} › F15-02 scope pack`],
  evaluation_scope_retrospective: [`${S11_C1_SPEC} › F15-02 scope pack`],
};

export const SKILL_PACKS: readonly InstructionPack[] = Object.freeze([...SKILL_PACK_SOURCES, ...S11_C1_SKILL_PACK_SOURCES /* S11-C1 */]
  .map((source) => fromSource("SKILL", source, SKILL_EVALS[source.name] ?? []))
  // S11-K4: the retired 1.0.0 stays resolvable (NOT_AUTO_SELECTED, so selection never offers it).
  .concat([fromSource("SKILL", STRUCTURED_RETRIEVAL_V100_RETIRED, [`${S11_K4_SPEC} › retired structured_retrieval 1.0.0 resolves`])])
  // S12-P2B (QE-T052): the retired readout_reviewer 1.0.0 stays resolvable (NOT_AUTO_SELECTED).
  .concat([fromSource("SKILL", READOUT_REVIEWER_V100_RETIRED, [`${S12_P2B_SPEC} › retired readout_reviewer 1.0.0 resolves`])])
  // A3-H (A3 §8.6): the retired readout_reviewer 1.1.0 (five intents) stays resolvable by ref + its published digest (NOT_AUTO_SELECTED).
  .concat([fromSource("SKILL", READOUT_REVIEWER_V110_RETIRED, [`${S12_P2B_SPEC} › retired readout_reviewer 1.1.0 resolves`])]));
export const RUNTIME_PACKS: readonly InstructionPack[] = Object.freeze([
  // S12-P2B (A2 §13.3): 1.0.0 is retired (NOT_AUTO_SELECTED, still resolvable by ref + digest); 1.1.0 is appended and is the one selected.
  fromSource("RUNTIME", RUNTIME_PACK_SOURCE, [`${SPEC} › HF-V11-13`, `${S12_P2B_SPEC} › retired imported 1.0.0 resolves`]),
  fromSource("RUNTIME", BUILTIN_DELTA_RUNTIME_PACK_SOURCE, [`${S11_C1_SPEC} › A: §4.3 runtime packs per route`]), // S11-C1
  fromSource("RUNTIME", IMPORTED_RUNTIME_PACK_SOURCE_V110, [`${S12_P2B_SPEC} › QE-T065 runtime pack per profile`, `${S12_P2B_SPEC} › QE-T066 route isolation`]),
  // A3-C (F10a/F10b): 1.1.0 retired (still resolvable); 1.2.0 adds the measured unit, timing and refusal and is the one selected.
  fromSource("RUNTIME", IMPORTED_RUNTIME_PACK_SOURCE_V120, ["test/ai-native-a3c-runtime-units.spec.ts › the imported pack states the measured unit"])]);

/** Every registered pack in a stable order: core policies, skills by name, runtime packs. */
export const PACK_REGISTRY: readonly InstructionPack[] = Object.freeze([
  CORE_POLICY_V010,
  CORE_POLICY_V020,
  ...[...SKILL_PACKS].sort((left, right) => (left.ref < right.ref ? -1 : 1)),
  ...RUNTIME_PACKS,
]);

export function packByRef(ref: string): InstructionPack | null {
  return PACK_REGISTRY.find((pack) => pack.ref === ref) ?? null;
}

/** The generated manifest rows (`packs-manifest.v1.json`): refs, versions, digests and token estimates, never content. */
export function packsManifest(): { schema_version: "ai_native.packs_manifest.v1"; packs: Array<Record<string, unknown>> } {
  return {
    schema_version: "ai_native.packs_manifest.v1",
    packs: PACK_REGISTRY.map((pack) => ({
      ref: pack.ref,
      kind: pack.kind,
      version: pack.version,
      owner: pack.owner,
      digest: pack.digest,
      token_estimate: pack.token_estimate,
      applies_to: pack.applies_to,
      required_tools: pack.required_tools,
      eval_refs: pack.eval_refs,
    })),
  };
}
