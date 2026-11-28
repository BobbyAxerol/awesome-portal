/**
 * S11-K3 · live-capable, unscripted checks of the provider smoke runner
 * (addendum A: §5.5, CA-22). The S11-C2 bridge lane only proved that S01 and
 * S10 "ended typed"; these four checks read what a configured bridge really
 * answered, without scripting a single model event:
 *
 * - `L1_CAPABILITY_READ`: the capability read is typed (a document, no
 *   absence), the contract is compatible (major 1, STEPWISE_CONTINUATION),
 *   nothing is auto-approved, every real profile is admitted only with an
 *   egress rule that names it, and the public projection carries no
 *   connection handle.
 * - `L2_USAGE_RECEIPT`: one short turn; every streamed usage receipt passes
 *   `usage_receipt.v1`, an unknown counter is null with basis UNKNOWN (never
 *   0), the input arithmetic holds, revisions only grow, and the persisted
 *   session usage equals the latest revision of each provider request (no
 *   double count).
 * - `L3_CACHE_RECEIPT`: the FINAL receipts of the same turn: the cache
 *   outcome agrees with the quantities and their basis, and with the
 *   profile's declared cache support and usage reporting.
 * - `L4_AUTH_REVOKED`: a connection handle the adapter reports revoked (by
 *   configuration) ends typed: a typed absence or `turn.failed AUTH_REVOKED /
 *   RECONNECT_CONNECTION`, never a completed or stuck attempt, nothing
 *   submitted, no retry, and a shared cache invalidation when the bridge
 *   said AUTH_REVOKED.
 *
 * Bobby switches them on by configuration only: `AI_NATIVE_SMOKE_LIVE_CHECKS`
 * (`all` or a comma list of `capability`, `usage`, `cache`, `auth` or the
 * ids), `AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF` (L4) and
 * `AI_NATIVE_SMOKE_LIVE_PROMPT` (L2 / L3). In the bridge lane a check that is
 * not switched on, or has no bridge module, is NOT_RUN with its reason. In
 * the test adapter lane they run only when switched on, against the test
 * adapter (`PASS · test adapter`): a self-test of the checks, never provider
 * evidence.
 *
 * What it never does: script a model event for the bridge lane, read a
 * secret (the module owns its connection; the revoked handle is a handle),
 * open a listener, write a file, or report a real provider PASS for anything
 * but these unscripted checks.
 */

import type {
  AgentBridgePort,
  BridgeEvent,
  BridgeRequest,
  CancelOutcome,
  CancelReason,
  Capabilities,
  CapabilitiesQuery,
  InteractionResult,
  ResumeTurnRequest,
  StreamTurnOptions,
  SubmitAck,
  ToolResult,
  TurnHandle,
  TurnStatus,
  UsageReceiptV1,
} from "../../bridge/contract";
import { validateBridgeDocument } from "../bridge.schemas";
import { AiNativeCapabilityAbsenceSchema, AiNativeProviderCapabilitiesSchema } from "../provider.contract";
import { conformanceHarness, type ConformanceHarnessOptions } from "./harness";
import { Checks, type ScenarioHarness, type ScenarioResult, type ScenarioStatus, type SmokeLane, type SmokeSummary } from "./scenarios";
import { ProviderTestAdapter, scriptUsage, type ProviderTestAdapterOptions, type Script } from "./test-adapter";

export const LIVE_CHECK_IDS = ["L1_CAPABILITY_READ", "L2_USAGE_RECEIPT", "L3_CACHE_RECEIPT", "L4_AUTH_REVOKED"] as const;
export type LiveCheckId = (typeof LIVE_CHECK_IDS)[number];

const ALIASES: Readonly<Record<string, LiveCheckId>> = { capability: "L1_CAPABILITY_READ", usage: "L2_USAGE_RECEIPT", cache: "L3_CACHE_RECEIPT", auth: "L4_AUTH_REVOKED" };
const TITLES: Readonly<Record<LiveCheckId, string>> = {
  L1_CAPABILITY_READ: "capability read: typed, compatible, nothing auto-approved, egress-consistent admission",
  L2_USAGE_RECEIPT: "usage receipt shape: schema, unknown never 0, arithmetic, no double count",
  L3_CACHE_RECEIPT: "cache receipt shape: outcome agrees with quantities, basis and declared support",
  L4_AUTH_REVOKED: "a revoked connection ends typed (absence or AUTH_REVOKED), nothing submitted or retried",
};
export const LIVE_DEFAULT_PROMPT = "Reply with one short sentence.";
/** The handle the test adapter lane's L4 self-test reports revoked (a handle, never a secret). */
export const LIVE_TEST_REVOKED_REF = "smoke_revoked_connection";
const LIVE_ADDENDUM = "A: §5.5 smoke runner live checks; CA-22";

export interface LiveCheckSettings {
  /** The checks a person switched on (AI_NATIVE_SMOKE_LIVE_CHECKS). */
  enabled: ReadonlySet<LiveCheckId>;
  /** AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF: a connection handle the adapter reports REVOKED (L4). */
  revokedConnectionRef: string | null;
  /** AI_NATIVE_SMOKE_LIVE_PROMPT: the one short prompt of L2 / L3. */
  prompt: string;
  /** AI_NATIVE_EGRESS_POLICY of the run ("" = none: a real profile is then never admitted). */
  policy: string;
}

/** The settings a person configured (unknown names are reported in `unknown`, never guessed). */
export function liveCheckSettingsFromEnv(env: Readonly<Record<string, string | undefined>>): LiveCheckSettings & { unknown: string[] } {
  const enabled = new Set<LiveCheckId>();
  const unknown: string[] = [];
  for (const raw of (env.AI_NATIVE_SMOKE_LIVE_CHECKS ?? "").split(",").map((item) => item.trim()).filter(Boolean)) {
    if (raw.toLowerCase() === "all") LIVE_CHECK_IDS.forEach((id) => enabled.add(id));
    else if (ALIASES[raw.toLowerCase()]) enabled.add(ALIASES[raw.toLowerCase()]);
    else if ((LIVE_CHECK_IDS as readonly string[]).includes(raw)) enabled.add(raw as LiveCheckId);
    else unknown.push(raw.slice(0, 64));
  }
  const revoked = env.AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF?.trim() ?? "";
  const prompt = env.AI_NATIVE_SMOKE_LIVE_PROMPT?.trim() ?? "";
  return { enabled, revokedConnectionRef: revoked === "" ? null : revoked, prompt: prompt === "" ? LIVE_DEFAULT_PROMPT : prompt.slice(0, 2_000), policy: env.AI_NATIVE_EGRESS_POLICY ?? "", unknown };
}

// ---------------------------------------------------------------- recording wrapper

/**
 * Records what the wrapped port answered (capability documents, the raw events of every stream, submissions) and passes
 * everything through unchanged. It sits under the validating boundary, exactly where the adapter sits.
 */
export class RecordingBridge implements AgentBridgePort {
  readonly capabilityDocs: Capabilities[] = [];
  readonly events: BridgeEvent[] = [];
  readonly calls: string[] = [];
  readonly submittedTools: ToolResult[][] = [];

  constructor(private readonly inner: AgentBridgePort) {}

  async getCapabilities(query: CapabilitiesQuery): Promise<Capabilities> {
    this.calls.push("getCapabilities");
    const doc = await this.inner.getCapabilities(query);
    this.capabilityDocs.push(doc);
    return doc;
  }

  startTurn(request: BridgeRequest): Promise<TurnHandle> {
    this.calls.push("startTurn");
    return this.inner.startTurn(request);
  }

  streamTurn(handle: TurnHandle, options?: StreamTurnOptions): AsyncIterable<BridgeEvent> {
    this.calls.push("streamTurn");
    const source = this.inner.streamTurn(handle, options);
    const events = this.events;
    return {
      async *[Symbol.asyncIterator]() {
        for await (const event of source) {
          events.push(event);
          yield event;
        }
      },
    };
  }

  submitToolResults(handle: TurnHandle, results: readonly ToolResult[]): Promise<SubmitAck> {
    this.calls.push("submitToolResults");
    this.submittedTools.push([...results]);
    return this.inner.submitToolResults(handle, results);
  }

  submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck> {
    this.calls.push("submitInteractionResult");
    return this.inner.submitInteractionResult(handle, result);
  }

  cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome> {
    this.calls.push("cancelModelTurn");
    return this.inner.cancelModelTurn(handle, reason);
  }

  getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    this.calls.push("getTurnStatus");
    return this.inner.getTurnStatus(handle);
  }

  resumeTurn(request: ResumeTurnRequest): Promise<TurnHandle> {
    this.calls.push("resumeTurn");
    return this.inner.resumeTurn(request);
  }

  receipts(): UsageReceiptV1[] {
    return this.events.filter((event): event is Extract<BridgeEvent, { type: "usage.updated" }> => event.type === "usage.updated").map((event) => event.payload.receipt);
  }
}

// ---------------------------------------------------------------- pure receipt rules (exported for the unit tests)

type Basis = UsageReceiptV1["category_basis"]["cache_read"];
const CATEGORIES: ReadonlyArray<[keyof UsageReceiptV1["category_basis"], keyof UsageReceiptV1["quantities"]]> = [
  ["ordinary_input", "ordinary_input_tokens"], ["cache_read", "cache_read_input_tokens"], ["cache_write", "cache_write_input_tokens"], ["output", "output_tokens"],
];

/** The rule breaks of one receipt's shape (schema, unknown never 0, arithmetic); empty when it holds. */
export function usageReceiptProblems(receipt: unknown): string[] {
  const valid = validateBridgeDocument(receipt);
  if (!valid.ok) return [`usage_receipt.v1: ${valid.reason}`];
  const r = receipt as UsageReceiptV1;
  const q = r.quantities;
  const problems: string[] = [];
  for (const [basisKey, quantityKey] of CATEGORIES) {
    const value = q[quantityKey] as number | null;
    const basis = r.category_basis[basisKey] as Basis;
    if (value === null && basis !== "UNKNOWN") problems.push(`${quantityKey} is null with basis ${basis}`);
    if (value !== null && basis === "UNKNOWN") problems.push(`${quantityKey} is ${value} with basis UNKNOWN (an unknown count is null, never a number)`);
  }
  if (q.ordinary_input_tokens !== null && q.cache_read_input_tokens !== null && q.cache_write_input_tokens !== null && q.input_total_tokens !== null
    && q.input_total_tokens !== q.ordinary_input_tokens + q.cache_read_input_tokens + q.cache_write_input_tokens) {
    problems.push("input_total_tokens ≠ ordinary + cache read + cache write");
  }
  if (q.cache_write_buckets.length > 0 && q.cache_write_input_tokens !== q.cache_write_buckets.reduce((total, bucket) => total + bucket.tokens, 0)) {
    problems.push("cache_write_input_tokens ≠ sum of its buckets");
  }
  if (r.availability === "NOT_REPORTED" && CATEGORIES.some(([, key]) => q[key] !== null)) problems.push("availability NOT_REPORTED with a reported count");
  return problems;
}

/** The rule breaks of one FINAL receipt's cache outcome against its quantities, basis and the profile's declared cache facts. */
export function cacheReceiptProblems(receipt: UsageReceiptV1, profile: { cache: { support: string; usage_reporting: string }; usage: { mapping_version: string } } | null): string[] {
  const q = receipt.quantities;
  const read = q.cache_read_input_tokens;
  const write = q.cache_write_input_tokens;
  const problems: string[] = [];
  switch (receipt.cache_outcome) {
    case "NO_CACHE_SUPPORT":
      if (receipt.category_basis.cache_read !== "CONFIRMED_ABSENT") problems.push("NO_CACHE_SUPPORT without a CONFIRMED_ABSENT cache read");
      break;
    case "USAGE_NOT_REPORTED":
      if (receipt.availability !== "NOT_REPORTED" || receipt.cost.state !== "UNKNOWN") problems.push("USAGE_NOT_REPORTED must keep availability NOT_REPORTED and cost UNKNOWN");
      break;
    case "COLD_WRITE":
      if (read !== 0 || !(write !== null && write > 0)) problems.push("COLD_WRITE needs cache read 0 and cache write > 0");
      break;
    case "PARTIAL_READ":
      if (!(read !== null && read > 0) || ((q.ordinary_input_tokens ?? 0) + (write ?? 0)) <= 0) problems.push("PARTIAL_READ needs cache read > 0 and some other input");
      break;
    case "WARM_READ":
      if (!(read !== null && read > 0) || write !== 0) problems.push("WARM_READ needs cache read > 0 and cache write 0");
      break;
    case "NO_READ_NO_WRITE":
      if (read !== 0 || write !== 0) problems.push("NO_READ_NO_WRITE needs cache read 0 and cache write 0");
      break;
    default:
      break;
  }
  if (profile) {
    if (profile.cache.support === "UNSUPPORTED" && read !== null && read > 0) problems.push("a cache read on a profile that declares cache UNSUPPORTED");
    if (profile.cache.usage_reporting === "NOT_REPORTED" && receipt.availability === "REPORTED") problems.push("a REPORTED receipt on a profile that declares usage NOT_REPORTED");
    if (receipt.mapping_version !== profile.usage.mapping_version) problems.push(`mapping_version ${receipt.mapping_version} ≠ the profile's ${profile.usage.mapping_version}`);
  }
  return problems;
}

// ---------------------------------------------------------------- the checks

export interface LiveCheckOptions {
  lane: SmokeLane;
  /** The registered bridge of the bridge lane (by configuration); null = none loadable. */
  bridge: (() => AgentBridgePort) | null;
  settings: LiveCheckSettings;
  /** Scenario ids the run is limited to (`--only`); a live id not in it is skipped. */
  only?: readonly string[];
  /** The harness factory (default: the memory wiring of the smoke runner). */
  harness?: (options: ConformanceHarnessOptions) => LiveHarness;
}

/** What a live check uses of a harness (the memory wiring by default; any backend that offers these). */
export type LiveHarness = ScenarioHarness & Pick<ReturnType<typeof conformanceHarness>, "capabilities" | "sessions" | "workspace">;

interface UsageRun {
  attempt: string;
  terminal: string | null;
  recording: RecordingBridge;
  summary: { availability: string; input_total_tokens: number | null; output_tokens: number | null } | null;
  profile: Capabilities["model_profiles"][number] | null;
}

const ENDED = ["COMPLETED", "FAILED", "CANCELLED"];

/** Every live check result for one run (NOT_RUN rows carry their reason). Exactly `LIVE_CHECK_IDS` in order, filtered by `only`. */
export async function runLiveChecks(options: LiveCheckOptions): Promise<ScenarioResult[]> {
  const { lane, settings } = options;
  const make = options.harness ?? ((harnessOptions: ConformanceHarnessOptions) => conformanceHarness(harnessOptions));
  const testScript: Script = (context) => [
    { event: "turn.started", payload: {} }, { event: "text.delta", payload: { block_index: 0, text: "A short answer." } },
    { event: "usage.updated", payload: scriptUsage(context, 0, 1, "CUMULATIVE_SNAPSHOT", { ordinary: 60, read: 0, write: 0, output: 4 }) },
    { event: "usage.updated", payload: scriptUsage(context, 0, 2, "FINAL", { ordinary: 120, read: 0, write: 0, output: 9 }) },
    { event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] } },
  ];
  const port = (adapterOptions?: ProviderTestAdapterOptions): AgentBridgePort =>
    lane === "BRIDGE" ? (options.bridge as () => AgentBridgePort)() : new ProviderTestAdapter(testScript, adapterOptions);
  const harnessFor = (recording: RecordingBridge, resolverRef: string | null = null): LiveHarness => make({
    adapter: recording,
    policy: settings.policy,
    ...(resolverRef ? { resolver: { connectionRefFor: async () => resolverRef } } : {}),
  });
  let usageRun: UsageRun | null = null;
  const runUsage = async (): Promise<UsageRun> => {
    if (usageRun) return usageRun;
    const recording = new RecordingBridge(port());
    const h = harnessFor(recording);
    const session = await h.createSession();
    const sent = await h.send(session.session_id, settings.prompt);
    await h.worker.drain();
    const view = await h.view();
    const attempt = view.attempts[sent.attempt.attempt_id];
    const snapshot = await h.sessions.snapshot(h.actor, session.session_id, null).catch(() => null);
    const read = h.capabilities.lastRead(h.workspace, h.actor.actorUserId);
    const bound = view.bindings.length > 0 ? read?.profiles.find((entry) => entry.admitted)?.profile ?? null : null;
    usageRun = {
      attempt: attempt?.status ?? "MISSING",
      terminal: attempt?.terminal_reason ?? null,
      recording,
      summary: snapshot ? (snapshot.body as { usage_summary: UsageRun["summary"] }).usage_summary : null,
      profile: bound,
    };
    return usageRun;
  };

  const liveChecks: Record<LiveCheckId, (c: Checks) => Promise<void>> = {
    async L1_CAPABILITY_READ(c) {
      const recording = new RecordingBridge(port());
      const h = harnessFor(recording);
      const read = await h.capabilities.read(h.workspace, h.actor.actorUserId);
      c.ok("the read answered typed (a document or a known absence), never a throw", read.absence === null || AiNativeCapabilityAbsenceSchema.safeParse(read.absence).success, read.absence);
      c.ok("the bridge answered a capability document (no absence)", read.absence === null && read.capabilities !== null, read.absence);
      if (!read.capabilities || !read.contract) return;
      c.ok("the contract is compatible (major 1, STEPWISE_CONTINUATION)", read.contract.compatible, read.contract.incompatibility);
      c.eq("nothing is auto-approved; business tools go through the gateway only",
        [read.capabilities.built_in_tools_policy.auto_approved_tools.length, read.capabilities.built_in_tools_policy.business_tools_via_gateway_only], [0, true]);
      const realAdmittedWithoutRule = read.profiles.filter((entry) => entry.admitted && entry.profile.runtime_label === "REAL_PROVIDER"
        && !h.capabilities.policy.configuredFor(entry.profile)).map((entry) => entry.profile.model_profile_ref);
      c.eq("a real profile is admitted only with an egress rule that names it", realAdmittedWithoutRule, []);
      const projected = h.capabilities.project(read, null);
      c.ok("the public projection passes its schema", AiNativeProviderCapabilitiesSchema.safeParse(projected).success);
      c.ok("the public projection carries no connection handle", !JSON.stringify(projected).includes("connection_ref"));
      c.ok("every profile names its cache support and usage reporting", read.profiles.every((entry) => typeof entry.profile.cache.support === "string" && typeof entry.profile.cache.usage_reporting === "string"));
    },
    async L2_USAGE_RECEIPT(c) {
      const run = await runUsage();
      c.ok("the turn ended typed (never stuck)", ENDED.includes(run.attempt), run.attempt);
      c.ok("the turn completed (a usage check needs one completed turn)", run.attempt === "COMPLETED", { status: run.attempt, terminal_reason: run.terminal });
      if (run.attempt !== "COMPLETED") return;
      const receipts = run.recording.receipts();
      const problems = receipts.flatMap((receipt, index) => usageReceiptProblems(receipt).map((problem) => `#${index + 1} ${problem}`));
      c.eq("every streamed receipt passes usage_receipt.v1, keeps unknown counts null (never 0) and its arithmetic", problems, []);
      const latest = new Map<string, UsageReceiptV1>();
      const regressions: string[] = [];
      for (const receipt of receipts) {
        const before = latest.get(receipt.provider_request_ref);
        if (before && receipt.usage_revision <= before.usage_revision) regressions.push(`${receipt.provider_request_ref} r${receipt.usage_revision}`);
        if (!before || receipt.usage_revision > before.usage_revision) latest.set(receipt.provider_request_ref, receipt);
      }
      c.eq("revisions only grow per provider request", regressions, []);
      const totals = [...latest.values()].map((receipt) => receipt.quantities.input_total_tokens);
      const expected = totals.length === 0 || totals.some((value) => value === null) ? null : (totals as number[]).reduce((total, value) => total + value, 0);
      c.eq("the session usage equals the latest revision of each request (no double count; unknown stays null, never 0)",
        run.summary?.input_total_tokens ?? null, expected);
      if (receipts.length === 0) c.ok("no receipt reported: the session usage is not REPORTED", run.summary?.availability !== "REPORTED", run.summary);
    },
    async L3_CACHE_RECEIPT(c) {
      const run = await runUsage();
      c.ok("the turn completed (a cache check needs one completed turn)", run.attempt === "COMPLETED", { status: run.attempt, terminal_reason: run.terminal });
      if (run.attempt !== "COMPLETED") return;
      const finals = run.recording.receipts().filter((receipt) => receipt.marker === "FINAL");
      const valid = finals.filter((receipt) => validateBridgeDocument(receipt).ok);
      c.eq("every FINAL receipt is a valid usage_receipt.v1", valid.length, finals.length);
      const problems = valid.flatMap((receipt) => cacheReceiptProblems(receipt, run.profile).map((problem) => `${receipt.provider_request_ref}: ${problem}`));
      c.eq("each cache outcome agrees with its quantities, basis and the profile's declared cache facts", problems, []);
      if (finals.length === 0) c.ok("no FINAL receipt: no cache outcome is claimed", run.recording.receipts().every((receipt) => receipt.cache_outcome !== "WARM_READ"));
    },
    async L4_AUTH_REVOKED(c) {
      const handle = lane === "BRIDGE" ? settings.revokedConnectionRef as string : LIVE_TEST_REVOKED_REF;
      const revokedDoc = (doc: Capabilities): Capabilities => ({ ...doc, connections: doc.connections.map((connection) => ({ ...connection, state: "REVOKED" as const })) });
      const recording = new RecordingBridge(lane === "BRIDGE" ? port() : port({ capabilities: revokedDoc }));
      const h = harnessFor(recording, handle);
      const read = await h.capabilities.read(h.workspace, h.actor.actorUserId);
      c.ok("the capability read with the revoked handle answered typed", read.absence === null || AiNativeCapabilityAbsenceSchema.safeParse(read.absence).success, read.absence);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, settings.prompt);
      await h.worker.drain();
      const view = await h.view();
      const attempt = view.attempts[sent.attempt.attempt_id];
      c.ok("the attempt ended FAILED or CANCELLED (never completed, never stuck)", attempt?.status === "FAILED" || attempt?.status === "CANCELLED", attempt?.status);
      c.eq("nothing was submitted to the provider", recording.submittedTools.length, 0);
      const revoked = recording.events.find((event): event is Extract<BridgeEvent, { type: "turn.failed" }> => event.type === "turn.failed" && event.payload.error.code === "AUTH_REVOKED");
      if (revoked) {
        c.eq("AUTH_REVOKED asks to reconnect, with no fallback", [revoked.payload.error.consumer_action, revoked.payload.error.auto_fallback], ["RECONNECT_CONNECTION", false]);
        c.ok("AUTH_REVOKED invalidated the capability cache of every instance", view.invalidations.some((row) => row.reason === "AUTH_REVOKED"));
        const retry = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") }).then(() => null, (error: { code?: string }) => error);
        c.eq("a retry after AUTH_REVOKED is refused typed", retry?.code, "AI_NATIVE_TURN_NOT_RETRYABLE");
      } else {
        c.ok("refused before any turn: a typed absence (no startTurn)", read.absence !== null && !recording.calls.includes("startTurn"), { absence: read.absence, calls: recording.calls });
      }
    },
  };

  const results: ScenarioResult[] = [];
  for (const id of LIVE_CHECK_IDS) {
    if (options.only && !options.only.includes(id)) continue;
    const base = { id, title: TITLES[id], addendum: LIVE_ADDENDUM, lane: "LIVE_CAPABLE" as const };
    const notRun = (reason: string): ScenarioResult => ({ ...base, status: "NOT_RUN", label: `NOT_RUN · ${reason}`, reason, checks: [] });
    if (!settings.enabled.has(id)) {
      if (lane === "BRIDGE") results.push(notRun("not switched on (AI_NATIVE_SMOKE_LIVE_CHECKS)"));
      continue;
    }
    if (lane === "BRIDGE" && !options.bridge) { results.push(notRun("no bridge module configured or loadable (AI_NATIVE_SMOKE_BRIDGE_MODULE, BR-10)")); continue; }
    if (lane === "BRIDGE" && id === "L4_AUTH_REVOKED" && !settings.revokedConnectionRef) {
      results.push(notRun("set AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF to a connection handle the adapter reports REVOKED"));
      continue;
    }
    const checks = new Checks();
    try {
      await liveChecks[id](checks);
      const failed = checks.list.filter((check) => !check.ok);
      const status: ScenarioStatus = checks.list.length > 0 && failed.length === 0 ? "PASS" : "FAIL";
      const label = status === "PASS" ? (lane === "BRIDGE" ? "PASS · live bridge (unscripted checks only)" : "PASS · test adapter") : "FAIL";
      results.push({ ...base, status, label, reason: failed.length > 0 ? failed.map((check) => check.name).join("; ") : null, checks: checks.list });
    } catch (error) {
      results.push({ ...base, status: "FAIL", label: "FAIL", reason: `threw: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`.slice(0, 400), checks: checks.list });
    }
  }
  return results;
}

/** The smoke summary with the live rows appended and the totals recounted. */
export function withLiveResults(summary: SmokeSummary, live: readonly ScenarioResult[]): SmokeSummary {
  const results = [...summary.results, ...live];
  const totals: Record<ScenarioStatus, number> = { PASS: 0, FAIL: 0, NOT_RUN: 0 };
  for (const result of results) totals[result.status] += 1;
  return { ...summary, totals, results };
}
