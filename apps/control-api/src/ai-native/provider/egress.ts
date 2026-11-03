/**
 * S8-B1 · deployment egress policy (DX-238): `ai_native.egress_policy.v1`
 * from `AI_NATIVE_EGRESS_POLICY`, its canonical digest, the built-in
 * TEST_ADAPTER rule and the class verdicts the gateway, the capability read
 * and the consent routes share.
 *
 * Rules are ordered; the first whose `match` fits a profile wins and a class
 * it does not name is DENIED. PLATFORM_INSTRUCTIONS (packs, skills, the tool
 * catalog) is never gated; ATTACHMENTS is always DENIED in V1. With no
 * operator rule a TEST_ADAPTER profile gets every class but ATTACHMENTS
 * (nothing leaves the process) and a REAL_PROVIDER profile gets
 * PLATFORM_INSTRUCTIONS only, so it is not admitted (Q-04, Q-21 safe default).
 *
 * What this never does: infer a consent from an approval, a preference or a
 * capability; read a secret; or let an invalid policy through (boot refuses
 * with the parse path).
 */

import { z } from "zod";

import { sha256Digest } from "../context/canonical";
import {
  AiNativeEgressClassSchema,
  AiNativeEgressRuleSchema,
  AiNativeRefSchema,
  type AiNativeEgressClass,
  type AiNativeEgressRule,
} from "../session.contract";

export const EGRESS_POLICY_SCHEMA_VERSION = "ai_native.egress_policy.v1";
/** Version of the built-in rules folded into the digest; a change re-asks every consent. */
export const EGRESS_BUILT_IN_RULES_VERSION = "ai_native.egress_built_in.v1";
export const EGRESS_CLASSES: readonly AiNativeEgressClass[] = AiNativeEgressClassSchema.options;

const ClassRulesSchema = z.object(Object.fromEntries(EGRESS_CLASSES.map((name) => [name, AiNativeEgressRuleSchema.optional()])) as Record<AiNativeEgressClass, z.ZodOptional<typeof AiNativeEgressRuleSchema>>).strict();

export const AiNativeEgressPolicySchema = z.object({
  schema_version: z.literal(EGRESS_POLICY_SCHEMA_VERSION),
  rules: z.array(z.object({
    match: z.object({
      model_profile_ref: AiNativeRefSchema.optional(),
      runtime_label: z.enum(["TEST_ADAPTER", "REAL_PROVIDER"]).optional(),
      billing_mode: z.enum(["METERED_API", "SUBSCRIPTION_QUOTA", "NONE_TEST", "UNKNOWN"]).optional(),
    }).strict(),
    classes: ClassRulesSchema,
  }).strict()).max(64),
}).strict();

export type AiNativeEgressPolicy = z.infer<typeof AiNativeEgressPolicySchema>;
export type EgressClassRules = Record<AiNativeEgressClass, AiNativeEgressRule>;

export interface EgressProfileFacts {
  model_profile_ref: string;
  runtime_label: "TEST_ADAPTER" | "REAL_PROVIDER" | "NOT_ENABLED";
  billing_mode: string;
}

const EMPTY_POLICY: AiNativeEgressPolicy = { schema_version: EGRESS_POLICY_SCHEMA_VERSION, rules: [] };

/** Parse the setting; `""` = no operator rule. A failure names the first issue path. */
export function parseEgressPolicy(text: string): { ok: true; policy: AiNativeEgressPolicy } | { ok: false; path: string; message: string } {
  if (text.trim() === "") return { ok: true, policy: EMPTY_POLICY };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, path: "$", message: "AI_NATIVE_EGRESS_POLICY is not JSON" };
  }
  const parsed = AiNativeEgressPolicySchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, path: ["$", ...issue.path].join("."), message: issue.message };
  }
  return { ok: true, policy: parsed.data };
}

/**
 * A3-W3B (QF-SH-33): true when every rule of the setting names `runtime_label: TEST_ADAPTER`. Such a policy can only narrow the built-in
 * TEST_ADAPTER rule (every class but ATTACHMENTS, which stays DENIED) and never names a REAL_PROVIDER, so the test adapter may run next to
 * it: a cell can then mark one class CONSENT_REQUIRED and drive the person's consent and revoke. `""` is not such a policy (no rule).
 */
export function testAdapterOnlyPolicy(text: string): boolean {
  const parsed = parseEgressPolicy(text);
  return parsed.ok && parsed.policy.rules.length > 0 && parsed.policy.rules.every((rule) => rule.match.runtime_label === "TEST_ADAPTER");
}

/** A3-W3B: `superRefine` of `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY`: empty, or a valid policy whose every rule names runtime_label TEST_ADAPTER. */
export function refineTestAdapterEgressPolicySetting(value: string, context: z.RefinementCtx): void {
  if (value === "") return;
  const parsed = parseEgressPolicy(value);
  if (!parsed.ok) context.addIssue({ code: z.ZodIssueCode.custom, message: `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY invalid at ${parsed.path}: ${parsed.message}` });
  else if (!testAdapterOnlyPolicy(value)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: every rule must name runtime_label TEST_ADAPTER (it may only narrow the in-process rule)" });
  }
}

/** `superRefine` of the config field: an invalid policy refuses boot with its parse path. */
export function refineEgressPolicySetting(value: string, context: z.RefinementCtx): void {
  const parsed = parseEgressPolicy(value);
  if (!parsed.ok) context.addIssue({ code: z.ZodIssueCode.custom, message: `AI_NATIVE_EGRESS_POLICY invalid at ${parsed.path}: ${parsed.message}` });
}

function matches(rule: AiNativeEgressPolicy["rules"][number], profile: EgressProfileFacts): boolean {
  const match = rule.match;
  return (match.model_profile_ref === undefined || match.model_profile_ref === profile.model_profile_ref)
    && (match.runtime_label === undefined || match.runtime_label === profile.runtime_label)
    && (match.billing_mode === undefined || match.billing_mode === profile.billing_mode);
}

/** The policy of a deployment: parsed once, digested canonically, evaluated per profile. */
export class EgressPolicy {
  readonly digest: string;

  constructor(readonly policy: AiNativeEgressPolicy = EMPTY_POLICY) {
    this.digest = sha256Digest({ policy, built_in: EGRESS_BUILT_IN_RULES_VERSION });
  }

  static fromSetting(text: string | undefined): EgressPolicy {
    const parsed = parseEgressPolicy(text ?? "");
    if (!parsed.ok) throw new Error(`AI_NATIVE_EGRESS_POLICY invalid at ${parsed.path}: ${parsed.message}`);
    return new EgressPolicy(parsed.policy);
  }

  /**
   * S11-C2 (BR-97): true when content may leave for this profile at all: a
   * TEST_ADAPTER keeps it in process, a REAL_PROVIDER needs an operator rule
   * that names it. With no rule configured every external send is refused,
   * whatever the built-in table says.
   */
  configuredFor(profile: EgressProfileFacts): boolean {
    if (profile.runtime_label === "TEST_ADAPTER") return true;
    if (profile.runtime_label !== "REAL_PROVIDER") return false;
    return this.policy.rules.some((item) => matches(item, profile));
  }

  /** Every class with its rule for one profile (first match wins, missing = DENIED, built-in rules last). */
  rulesFor(profile: EgressProfileFacts): EgressClassRules {
    const rule = this.policy.rules.find((item) => matches(item, profile));
    const out = {} as EgressClassRules;
    for (const name of EGRESS_CLASSES) {
      let verdict: AiNativeEgressRule;
      if (name === "PLATFORM_INSTRUCTIONS") verdict = "ALLOWED";
      else if (name === "ATTACHMENTS") verdict = "DENIED";
      else if (profile.runtime_label === "NOT_ENABLED") verdict = "DENIED";
      else if (rule) verdict = rule.classes[name] ?? "DENIED";
      else verdict = profile.runtime_label === "TEST_ADAPTER" ? "ALLOWED" : "DENIED";
      out[name] = verdict;
    }
    return out;
  }
}

export interface EgressVerdict {
  /** True when every class is ALLOWED or validly consented. */
  admitted: boolean;
  /** CONSENT_REQUIRED classes without a valid consent, catalog order. */
  missing: AiNativeEgressClass[];
  /** DENIED classes, catalog order. */
  denied: AiNativeEgressClass[];
}

/** DX-239: classes ⊆ ALLOWED ∪ validly consented; a DENIED class wins over a missing consent. */
export function evaluateEgress(rules: EgressClassRules, classes: Iterable<AiNativeEgressClass>, consented: ReadonlySet<AiNativeEgressClass>): EgressVerdict {
  const wanted = new Set(classes);
  const missing: AiNativeEgressClass[] = [];
  const denied: AiNativeEgressClass[] = [];
  for (const name of EGRESS_CLASSES) {
    if (!wanted.has(name)) continue;
    const rule = rules[name];
    if (rule === "DENIED") denied.push(name);
    else if (rule === "CONSENT_REQUIRED" && !consented.has(name)) missing.push(name);
  }
  return { admitted: missing.length === 0 && denied.length === 0, missing, denied };
}

/** DX-236: a profile is admissible for egress only when CONVERSATION is not DENIED for it. */
export function egressAdmitsConversation(rules: EgressClassRules): boolean {
  return rules.CONVERSATION !== "DENIED";
}

/**
 * S11-C2 (BR-97): the one send verdict every path that can let content leave
 * applies (turn start, resume, continuation, tool time, tool-result
 * submission, materializer pull, capsule export): an external profile without
 * a configured rule → `EGRESS_POLICY_NOT_CONFIGURED`; then a DENIED class →
 * `EGRESS_POLICY_DENIED`; then a CONSENT_REQUIRED class without a valid
 * consent → `EGRESS_CONSENT_REQUIRED`. Each caller maps the gate to its own
 * typed refusal; nothing is sent on any refusal.
 */
export type EgressSendVerdict =
  | { ok: true }
  | { ok: false; gate: "EGRESS_POLICY_NOT_CONFIGURED" | "EGRESS_POLICY_DENIED" | "EGRESS_CONSENT_REQUIRED"; classes: AiNativeEgressClass[] };

export function egressSendVerdict(policy: EgressPolicy, profile: EgressProfileFacts, rules: EgressClassRules,
  classes: Iterable<AiNativeEgressClass>, consented: ReadonlySet<AiNativeEgressClass>): EgressSendVerdict {
  const wanted = [...new Set(classes)];
  if (!policy.configuredFor(profile)) {
    return { ok: false, gate: "EGRESS_POLICY_NOT_CONFIGURED", classes: EGRESS_CLASSES.filter((name) => wanted.includes(name) && name !== "PLATFORM_INSTRUCTIONS") };
  }
  const verdict = evaluateEgress(rules, wanted, consented);
  if (verdict.denied.length > 0) return { ok: false, gate: "EGRESS_POLICY_DENIED", classes: verdict.denied };
  if (verdict.missing.length > 0) return { ok: false, gate: "EGRESS_CONSENT_REQUIRED", classes: verdict.missing };
  return { ok: true };
}

/** S11-C2 (BR-97): the sentence of a refused external send (the caller's code stays its own). */
export const EGRESS_NOT_CONFIGURED_MESSAGE = "No egress policy is configured for this real provider, so nothing may leave the workspace; nothing was sent.";
