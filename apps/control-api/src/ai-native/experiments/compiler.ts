/**
 * S5-B1 · the experiment compiler as pure functions (DX-143, DX-144; guide
 * G:852-885). The compile service reads the upstream facts (eligibility,
 * setup options, the release config digest, a baseline's requested spec) on
 * the user's route and hands them here; nothing in this file performs I/O.
 *
 * Steps: source (a registered AlphaVersion is the only executable source;
 * a workspace revision without a registration is INCOMPLETE
 * `source.registration`; the built-in alpha is refused
 * `PROFILE_NOT_IN_SCOPE`, Q-13) → required inputs (data binding, windows; no
 * default is invented, G:885) → the fixed profile
 * `p17.imported-signal-notional.v1` of the setup options (DISABLED →
 * refusals verbatim, for example `RESEARCH_RUN_CREATE_FORBIDDEN` for a
 * non-ADMIN caller) → pins against the declaration (every non-fixed declared
 * parameter pinned; an undeclared name refused) → `research.requested-spec.v1`
 * built from the spec and profile facts only and parsed with the upstream
 * `ResearchRequestedSpecSchema` (issues → `missing[]` with their paths) →
 * `requested_spec_digest = sha256ResearchJson(parsed)` → optional comparator
 * → READY_TO_APPROVE iff nothing is missing or refused and a requested
 * comparator was readable.
 *
 * Digests (DX-144): `node_manifest_digest` covers the node's compute identity
 * only (operation, profile, requested spec digest), so it is stable across
 * revisions and presentation; `execution_manifest_digest` covers the plan
 * schema, experiment, plan revision, nodes, comparator and budget, so a new
 * revision always needs a new approval (UXB-T033, T034). Presentation
 * (question, hypothesis, labels) never enters either digest.
 *
 * What it never does: preflight, choose a window, fee or seed, re-derive an
 * upstream id, round a pin, or call a CONFOUNDED comparison comparable.
 */

import type { ResearchAlphaVersionDeclaration } from "../../research/alpha-version-declaration";
import { ResearchRequestedSpecSchema, type ResearchRequestedSpec } from "../../research/preflight.contract";
import { sha256ResearchJson } from "../../research/preflight.service";
import type { RunSetupOptions, RunSetupProfile } from "../../research/run-setup.contract";
import { sha256Digest } from "../context/canonical";
import type { AiNativePlanCompilationStatus } from "../session.contract";
import {
  AI_NATIVE_PROBE_PROFILE_ID,
  type AiNativeComparability,
  type AiNativePlanBudget,
  type AiNativePlanMissing,
  type AiNativePlanRefusal,
  type AiNativeProbeSpec,
} from "./experiments.contract";

/** DX-151 (a): the one plan budget of an S5 probe. */
export const PROBE_PLAN_BUDGET: AiNativePlanBudget = Object.freeze({ new_runs: 1, reused_runs: 0, max_trials: 1, profile_id: AI_NATIVE_PROBE_PROFILE_ID });

/** What the compile service resolved the spec's source to (DX-143 step 2). */
export type CompileSource =
  | { kind: "REGISTERED"; alpha_id: string; alpha_version_id: string; built_in: boolean }
  | { kind: "UNREGISTERED_WORKSPACE_REVISION" };

/** A baseline run's requested spec as `ResearchProgressService.requestedSpec` published it, or why it could not be read. */
export type CompileBaseline =
  | { kind: "READ"; run_id: string; requested_spec: Record<string, unknown>; requested_spec_digest: string; alpha_version_id: string | null }
  | { kind: "NOT_READABLE"; run_id: string; reason_code: string };

export interface CompileFacts {
  source: CompileSource;
  /** Runs setup options for the spec's data binding (null when no data was given or the source is not registered). */
  setup: RunSetupOptions | null;
  /** The imported declaration's parameter space (null when not read). */
  parameterSpace: ResearchAlphaVersionDeclaration["parameter_space"] | null;
  /** `atlas.current_release.config_digest` as the Engine Atlas publishes it, or null (never computed here). */
  configDigest: string | null;
  baseline: CompileBaseline | null;
  /** Fields of the data binding the upstream setup context refused (`RunSetupContextSchema`), path by path; setup was not read. */
  dataIssues?: string[][];
}

export interface CompiledPlan {
  compilation_status: Exclude<AiNativePlanCompilationStatus, "DRAFT">;
  requested_spec: ResearchRequestedSpec | null;
  requested_spec_digest: string | null;
  node_manifest_digest: string | null;
  missing: AiNativePlanMissing[];
  refusals: AiNativePlanRefusal[];
  comparability: AiNativeComparability | null;
  comparability_absence_reason: "SINGLE_NODE_NO_COMPARATOR" | null;
  budget: AiNativePlanBudget;
  manifest: Record<string, unknown> | null;
  execution_manifest_digest: string | null;
}

const path = (...segments: Array<string | number>) => segments.map(String).map((item) => item.slice(0, 64)).slice(0, 12);

/** `{ decimal }` becomes the JSON number it spells; integers and strings stay as they are (the upstream `Scalar`). */
export function pinValue(value: AiNativeProbeSpec["pins"][string]): number | string {
  return typeof value === "object" ? Number(value.decimal) : value;
}

/** Pins in name order as `parameter_space_overrides` rows (`kind: "pin"`; sweeps belong to another adapter). */
export function pinOverrides(pins: AiNativeProbeSpec["pins"]): ResearchRequestedSpec["parameter_space_overrides"] {
  return Object.keys(pins).sort().map((name) => ({ name, kind: "pin" as const, value: pinValue(pins[name]) }));
}

/** The probe profile row of the setup options, if the version is imported (the built-in path never lists it). */
export function probeProfile(setup: RunSetupOptions | null): RunSetupProfile | null {
  return setup?.profiles.find((row) => row.profile_id === AI_NATIVE_PROBE_PROFILE_ID) ?? null;
}

/**
 * DX-143 step 5: the requested spec from the spec and the profile facts only.
 * Returns the candidate document (not yet parsed); the caller parses it.
 */
export function buildRequestedSpec(input: {
  alphaId: string;
  alphaVersionId: string;
  spec: AiNativeProbeSpec;
  profile: RunSetupProfile;
  configDigest: string | null;
}): Record<string, unknown> {
  const { spec, profile } = input;
  return {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: input.alphaId, alpha_version_id: input.alphaVersionId },
    not_publishable: false,
    strategy_id: input.alphaId,
    execution_route: profile.execution_route,
    route_params: {},
    data: spec.data,
    protocol: profile.protocol,
    ...(spec.windows ? { windows: spec.windows } : {}),
    optimization_mode: profile.optimization_mode,
    optimization_schedule: profile.optimization_schedule,
    parameter_space_overrides: pinOverrides(spec.pins),
    optuna_trials: profile.trial_default,
    early_stopping: null,
    random_seed: spec.random_seed,
    optimization_config: {},
    client: { engine_release_id: profile.engine_release_id, config_digest: input.configDigest },
  };
}

/** DX-144: the node's compute identity; stable across revisions, presentation and comparator. */
export function nodeManifestDigest(requestedSpecDigest: string): string {
  return sha256Digest({
    schema_version: "ai_native.experiment-node.v1",
    node_key: "probe",
    operation: "NEW_QUANTBT_RUN",
    profile_id: AI_NATIVE_PROBE_PROFILE_ID,
    requested_spec_digest: requestedSpecDigest,
  });
}

/** DX-144: the canonical object the execution manifest digest covers (sorted keys by the canonical serializer). */
export function executionManifest(input: {
  experimentId: string;
  planRevisionId: string;
  requestedSpecDigest: string;
  baselineRunId: string | null;
  budget: AiNativePlanBudget;
}): Record<string, unknown> {
  return {
    schema_version: "ai_native.experiment-plan.v1",
    experiment_id: input.experimentId,
    plan_revision_id: input.planRevisionId,
    nodes: [{ node_key: "probe", operation: "NEW_QUANTBT_RUN", requested_spec_digest: input.requestedSpecDigest, profile_id: AI_NATIVE_PROBE_PROFILE_ID }],
    comparator_run_ref: input.baselineRunId,
    budget: input.budget,
  };
}

export function executionManifestDigest(manifest: Record<string, unknown>): string {
  return sha256Digest(manifest);
}

// ---------------------------------------------------------------- S11-B5 windows (BR-71)

/**
 * S11-B5 (BR-71): bounds of the three fixed probe windows a person types on
 * 04 (or the agent drafts). A window bound is an ISO-8601 date
 * (`2024-01-01`, UTC midnight) or a date-time with an explicit zone
 * (`2024-01-01T00:00:00Z`); a zone-less time is refused (it would read as
 * local time). Each window is non-empty, IS before OOS before holdout without
 * overlap, and the three span at most `spanMaxDays` [SUY RA]. Never a
 * suggestion: an issue is a missing binding with its path.
 */
export const PROBE_WINDOW_LIMITS = Object.freeze({ spanMaxDays: 18_300 });
const WINDOW_BOUND = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;
const WINDOW_NAMES = ["is", "oos", "holdout"] as const;

/** Epoch milliseconds of one window bound, or null when it is not a valid bound (calendar checked: `2024-02-30` is refused). */
export function windowBoundMs(value: string): number | null {
  if (!WINDOW_BOUND.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day ? ms : null;
}

/** BR-71: the issues of a probe's windows (empty when valid or absent; absence is `PROBE_WINDOWS_REQUIRED` elsewhere). */
export function probeWindowIssues(windows: AiNativeProbeSpec["windows"]): AiNativePlanMissing[] {
  if (windows === null) return [];
  const issues: AiNativePlanMissing[] = [];
  const bounds: Array<{ name: (typeof WINDOW_NAMES)[number]; start: number; end: number } | null> = WINDOW_NAMES.map((name) => {
    const start = windowBoundMs(windows[name].start);
    const end = windowBoundMs(windows[name].end_exclusive);
    if (start === null) issues.push({ field_path: path("windows", name, "start"), reason_code: "PROBE_WINDOW_FORMAT_INVALID" });
    if (end === null) issues.push({ field_path: path("windows", name, "end_exclusive"), reason_code: "PROBE_WINDOW_FORMAT_INVALID" });
    if (start === null || end === null) return null;
    if (end <= start) issues.push({ field_path: path("windows", name), reason_code: "PROBE_WINDOW_EMPTY" });
    return { name, start, end };
  });
  if (issues.length > 0) return issues;
  const [first, second, third] = bounds as Array<{ name: string; start: number; end: number }>;
  if (second.start < first.end) issues.push({ field_path: path("windows", "oos", "start"), reason_code: "PROBE_WINDOWS_ORDER_INVALID" });
  if (third.start < second.end) issues.push({ field_path: path("windows", "holdout", "start"), reason_code: "PROBE_WINDOWS_ORDER_INVALID" });
  if (third.end - first.start > PROBE_WINDOW_LIMITS.spanMaxDays * 86_400_000) issues.push({ field_path: path("windows"), reason_code: "PROBE_WINDOWS_SPAN_EXCEEDED" });
  return issues;
}

// ---------------------------------------------------------------- comparator

const COMPARED_AXES: ReadonlyArray<readonly [string, (spec: Record<string, unknown>) => unknown]> = [
  ["alpha_binding", (spec) => spec.alpha_binding],
  ["data.dataset_id", (spec) => (spec.data as Record<string, unknown> | undefined)?.dataset_id],
  ["data.symbol", (spec) => (spec.data as Record<string, unknown> | undefined)?.symbol],
  ["data.timeframe", (spec) => (spec.data as Record<string, unknown> | undefined)?.timeframe],
  ["windows.is", (spec) => (spec.windows as Record<string, unknown> | undefined)?.is],
  ["windows.oos", (spec) => (spec.windows as Record<string, unknown> | undefined)?.oos],
  ["windows.holdout", (spec) => (spec.windows as Record<string, unknown> | undefined)?.holdout],
  ["walk_forward", (spec) => spec.walk_forward],
  ["execution_route", (spec) => spec.execution_route],
  ["route_params", (spec) => spec.route_params],
  ["protocol", (spec) => spec.protocol],
  ["optimization_mode", (spec) => spec.optimization_mode],
  ["optimization_schedule", (spec) => spec.optimization_schedule],
  ["optuna_trials", (spec) => spec.optuna_trials],
  ["early_stopping", (spec) => spec.early_stopping],
  ["random_seed", (spec) => spec.random_seed],
  ["optimization_config", (spec) => spec.optimization_config],
  ["client.engine_release_id", (spec) => (spec.client as Record<string, unknown> | undefined)?.engine_release_id],
  ["client.config_digest", (spec) => (spec.client as Record<string, unknown> | undefined)?.config_digest],
];

function overridesByName(spec: Record<string, unknown>): Map<string, unknown> {
  const rows = Array.isArray(spec.parameter_space_overrides) ? spec.parameter_space_overrides as Array<Record<string, unknown>> : [];
  return new Map(rows.map((row) => [String(row.name), row]));
}

const INTERPRETATION_LIMITS = [
  "one run on each side: no fold or seed variance is measured",
  "attribution only to the declared variable; no causal claim beyond the data",
] as const;

/**
 * DX-144 comparator: field by field against the baseline's requested spec.
 * `intended_differences` = what the spec declares as the variable (the alpha
 * binding and the pinned parameters); any other difference is uncontrolled
 * and makes the comparison CONFOUNDED. A baseline that could not be read, or
 * a probe spec that could not be built, is INSUFFICIENT_BINDING.
 */
export function compareToBaseline(probe: Record<string, unknown> | null, spec: AiNativeProbeSpec, baseline: CompileBaseline): AiNativeComparability {
  const limits = [...INTERPRETATION_LIMITS];
  if (baseline.kind === "NOT_READABLE" || probe === null) {
    return {
      status: "INSUFFICIENT_BINDING",
      baseline_run_id: baseline.run_id,
      same_axes: [],
      intended_differences: [],
      uncontrolled_differences: [],
      missing_axes: baseline.kind === "NOT_READABLE" ? ["baseline.requested_spec"] : ["probe.requested_spec"],
      interpretation_limits: limits,
    };
  }
  const other = baseline.requested_spec;
  const same: string[] = [];
  const intended: string[] = [];
  const uncontrolled: string[] = [];
  const pinned = new Set(Object.keys(spec.pins));
  for (const [axis, read] of COMPARED_AXES) {
    const equal = sha256ResearchJson(read(probe) ?? null) === sha256ResearchJson(read(other) ?? null);
    if (equal) same.push(axis);
    else if (axis === "alpha_binding") intended.push(axis);
    else uncontrolled.push(axis);
  }
  const mine = overridesByName(probe);
  const theirs = overridesByName(other);
  for (const name of [...new Set([...mine.keys(), ...theirs.keys()])].sort()) {
    const axis = `parameter_space_overrides.${name}`;
    const equal = sha256ResearchJson(mine.get(name) ?? null) === sha256ResearchJson(theirs.get(name) ?? null);
    if (equal) same.push(axis);
    else if (pinned.has(name)) intended.push(axis);
    else uncontrolled.push(axis);
  }
  return {
    status: uncontrolled.length > 0 ? "CONFOUNDED" : "COMPARABLE_FOR_QUESTION",
    baseline_run_id: baseline.run_id,
    same_axes: same.slice(0, 64),
    intended_differences: intended.slice(0, 64),
    uncontrolled_differences: uncontrolled.slice(0, 64),
    missing_axes: [],
    interpretation_limits: limits,
  };
}

// ---------------------------------------------------------------- compile

/** DX-143: one compile of one probe spec over facts the service read. Pure. */
export function compileProbePlan(input: {
  experimentId: string;
  planRevisionId: string;
  spec: AiNativeProbeSpec;
  facts: CompileFacts;
}): CompiledPlan {
  const { spec, facts } = input;
  const missing: AiNativePlanMissing[] = [];
  const refusals: AiNativePlanRefusal[] = [];
  let requested: ResearchRequestedSpec | null = null;
  let candidate: Record<string, unknown> | null = null;

  // (2) source
  if (facts.source.kind === "UNREGISTERED_WORKSPACE_REVISION") {
    missing.push({ field_path: path("source", "registration"), reason_code: "SOURCE_REGISTRATION_REQUIRED" });
  } else if (facts.source.built_in) {
    refusals.push({ reason_code: "PROFILE_NOT_IN_SCOPE", field_path: path("alpha_binding") });
  }
  // required inputs: never defaulted
  if (spec.data === null) missing.push({ field_path: path("data"), reason_code: "PROBE_DATA_REQUIRED" });
  if (spec.windows === null) missing.push({ field_path: path("windows"), reason_code: "PROBE_WINDOWS_REQUIRED" });
  // S11-B5 (BR-71): typed window issues; the requested spec is built only from valid windows.
  const windowIssues = probeWindowIssues(spec.windows);
  missing.push(...windowIssues);
  for (const issue of facts.dataIssues ?? []) {
    const field = issue.filter((segment) => segment !== "data");
    missing.push({ field_path: path("data", ...(field.length > 0 ? field : ["binding"])), reason_code: "DATA_BINDING_INVALID" });
  }

  const registered = facts.source.kind === "REGISTERED" && !facts.source.built_in ? facts.source : null;
  if (registered && spec.data !== null && (facts.dataIssues ?? []).length === 0) {
    // (4) the fixed imported profile of the setup options
    const profile = probeProfile(facts.setup);
    if (!profile) {
      refusals.push({ reason_code: "PROFILE_NOT_IN_SCOPE", field_path: path("profile_id") });
    } else {
      if (profile.state === "DISABLED") {
        const rows = profile.refusals && profile.refusals.length > 0
          ? profile.refusals
          : [{ reason_code: profile.reason_code ?? "PROFILE_NOT_ENABLED", field_path: ["profile_id"] }];
        for (const row of rows) refusals.push({ reason_code: row.reason_code, field_path: row.field_path.length > 0 ? path(...row.field_path) : path("profile_id") });
      }
      // pins against the declaration: every non-fixed declared parameter pinned, nothing undeclared
      const space = facts.parameterSpace ?? {};
      for (const [name, declared] of Object.entries(space)) {
        if (declared.kind !== "fixed" && spec.pins[name] === undefined) {
          missing.push({ field_path: path("parameter_space_overrides", name), reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" });
        }
      }
      for (const name of Object.keys(spec.pins).sort()) {
        if (!Object.prototype.hasOwnProperty.call(space, name)) {
          refusals.push({ reason_code: "ALPHA_PARAMETER_NOT_DECLARED", field_path: path("parameter_space_overrides", name) });
        } else if (space[name]!.kind === "fixed" && pinValue(spec.pins[name]!) !== (space[name] as { value: unknown }).value) {
          // A4-C (QF-03-16): a FIXED parameter is the source's own value (the template's sizing `weight`); run admission refuses any
          // other pin with this code (`run-admission.service.ts` importedUnsupportedReason), so the plan says it before approval.
          refusals.push({ reason_code: "ALPHA_PARAMETER_OUTSIDE_DECLARATION", field_path: path("parameter_space_overrides", name) });
        }
      }
      if (profile.seed_policy === "REQUIRED" && spec.random_seed === null) {
        missing.push({ field_path: path("random_seed"), reason_code: "ALPHA_RANDOM_SEED_REQUIRED" });
      }
      if (facts.configDigest === null) {
        missing.push({ field_path: path("client", "config_digest"), reason_code: "CONFIG_DIGEST_NOT_PUBLISHED" });
      }
      // (5) build and parse; issues become missing paths
      if (spec.windows !== null && windowIssues.length === 0 && facts.configDigest !== null) {
        candidate = buildRequestedSpec({ alphaId: registered.alpha_id, alphaVersionId: registered.alpha_version_id, spec, profile, configDigest: facts.configDigest });
        const parsed = ResearchRequestedSpecSchema.safeParse(candidate);
        if (parsed.success) {
          requested = parsed.data;
        } else {
          for (const issue of parsed.error.issues.slice(0, 16)) {
            missing.push({ field_path: issue.path.length > 0 ? path(...issue.path) : path("requested_spec"), reason_code: "REQUESTED_SPEC_INVALID" });
          }
          candidate = null;
        }
      }
    }
  }

  // (6) digests of the node
  const requestedDigest = requested ? sha256ResearchJson(requested) : null;
  const nodeDigest = requestedDigest ? nodeManifestDigest(requestedDigest) : null;

  // (7) comparator
  let comparability: AiNativeComparability | null = null;
  if (spec.baseline_run_id !== null) {
    comparability = compareToBaseline(requested as Record<string, unknown> | null, spec,
      facts.baseline ?? { kind: "NOT_READABLE", run_id: spec.baseline_run_id, reason_code: "BASELINE_NOT_READ" });
    if (comparability.status === "INSUFFICIENT_BINDING" && requested !== null) {
      missing.push({ field_path: path("baseline_run_id"), reason_code: facts.baseline?.kind === "NOT_READABLE" ? facts.baseline.reason_code : "BASELINE_NOT_READ" });
    }
  }

  // (8) status and the manifest
  const ready = requested !== null && missing.length === 0 && refusals.length === 0;
  const manifest = ready && requestedDigest
    ? executionManifest({ experimentId: input.experimentId, planRevisionId: input.planRevisionId, requestedSpecDigest: requestedDigest,
      baselineRunId: spec.baseline_run_id, budget: PROBE_PLAN_BUDGET })
    : null;
  return {
    compilation_status: ready ? "READY_TO_APPROVE" : "INCOMPLETE",
    requested_spec: requested,
    requested_spec_digest: requestedDigest,
    node_manifest_digest: nodeDigest,
    missing: dedupe(missing, (row) => `${row.field_path.join(".")}|${row.reason_code}`).slice(0, 32),
    refusals: dedupe(refusals, (row) => `${row.field_path.join(".")}|${row.reason_code}`).slice(0, 32),
    comparability,
    comparability_absence_reason: spec.baseline_run_id === null ? "SINGLE_NODE_NO_COMPARATOR" : null,
    budget: PROBE_PLAN_BUDGET,
    manifest,
    execution_manifest_digest: manifest ? executionManifestDigest(manifest) : null,
  };
}

function dedupe<T>(rows: readonly T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const value = key(row);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

/** What the plan keeps and changes and what it would run, for the EXPERIMENT_PLAN card (no metric, no href). */
export function planCardLines(spec: AiNativeProbeSpec, status: AiNativePlanCompilationStatus): { keeps: string[]; changes: string[]; will_run: string } {
  const keeps: string[] = [];
  const changes: string[] = [];
  if (spec.source.kind === "REGISTERED_ALPHA_VERSION") keeps.push(`source ${spec.source.alpha_version_id}`);
  else keeps.push(`source ${spec.source.revision_id} · not registered yet`);
  if (spec.data) keeps.push(`data ${spec.data.dataset_id} · ${spec.data.symbol} · ${spec.data.timeframe}`);
  if (spec.windows) keeps.push(`windows ${spec.windows.is.start} → ${spec.windows.holdout.end_exclusive}`);
  for (const name of Object.keys(spec.pins).sort()) changes.push(`pin ${name} = ${String(pinValue(spec.pins[name]))}`.slice(0, 200));
  if (spec.random_seed !== null) changes.push(`seed ${spec.random_seed}`);
  if (spec.baseline_run_id !== null) changes.push(`compare with ${spec.baseline_run_id}`.slice(0, 200));
  const will_run = status === "DRAFT"
    ? "nothing yet · Check plan compiles it on your session; approval is a separate click"
    : status === "READY_TO_APPROVE"
      ? `1 new QuantBT run on ${AI_NATIVE_PROBE_PROFILE_ID} after your approval`
      : "nothing until the missing bindings are resolved";
  return { keeps: keeps.slice(0, 16), changes: changes.slice(0, 16), will_run };
}
