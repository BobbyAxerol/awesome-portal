/**
 * S4-B2 · previews, Check candidate, Register as draft and sources without a
 * database (DX-119…DX-129, BR-55).
 *
 * Proves: the preview job / result-artifact JSON Schemas and zod agree on the
 * published samples; the new OpenAPI components agree with zod key for key;
 * a preview create writes analysis + QUEUED attempt + outbox + preview in one
 * unit and the dispatched job validates against job.schema.json; identical
 * inputs reuse a succeeded preview; the latest request of a scope wins (a late
 * older result is never current; a queued older job is cancelled); the preview
 * allowance is its own; DATASET and non-v1 runtimes are refused; Check
 * candidate (stubbed upstream Import) records PASS, gate-2 FAIL with the five
 * SKIPPED gates verbatim, EXPIRED / STALE axes and REGISTERED_BYTES without a
 * gates call; registration NEW stores the upstream answer verbatim and never
 * activates, REUSED_EXISTING, a duplicate click with a fresh key yields one
 * reg_, a crash after the upstream commit is recovered by the digest claim,
 * an ack mismatch is 409, and no evidence is read; the registration insert
 * runs under the draft advisory lock (BR-55); no card or preview carries a
 * metric or a link (HF-V1-21); previews never appear in the public analysis
 * list / get / rows / rerun, the analysis allowance or analysis receipts; the
 * routes answer 404 with their flags off.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeAnalysisCreateRequestSchema, type AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import { AI_NATIVE_ANALYSIS_SUBJECT, AI_NATIVE_PREVIEW_SUBJECT, type AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner, localRunnerCommand } from "../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { authoringAffordances } from "../src/ai-native/authoring/authoring.axis";
import * as authoringContract from "../src/ai-native/authoring/authoring.contract";
import { authoringErrorDetails } from "../src/ai-native/authoring/authoring.controller";
import { AuthoringUpstreamRefused, declaredRuntime } from "../src/ai-native/authoring/authoring.logic";
import { AiNativeAuthoringRepository } from "../src/ai-native/authoring/authoring.repository";
import { AiNativeAuthoringMemoryStore } from "../src/ai-native/authoring/authoring.store";
import { AI_NATIVE_AUTHORING_TOOL_SERVICES, previewReceiptOf } from "../src/ai-native/authoring/authoring.tools";
import { AiNativePreviewJobs, helperBindingsOf } from "../src/ai-native/authoring/preview.jobs";
import { AiNativePreviewService } from "../src/ai-native/authoring/preview.service";
import { AiNativeRegistrationService } from "../src/ai-native/authoring/registration.service";
import { AiNativeSourcesService } from "../src/ai-native/authoring/sources.service";
import { AiNativeValidationService, REGISTERED_BYTES_STATEMENT } from "../src/ai-native/authoring/validation.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { bindingDigest, DEFAULT_PLOT_BINDING, normalizeBinding } from "../src/ai-native/drafts/drafts.logic";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, toolsForMode } from "../src/ai-native/gateway/policy";
import { aiNativeToolRegistry } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { newAiNativeId } from "../src/ai-native/ids";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeMarketBinding } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { ResearchAlphaImportError } from "../src/research/alpha-import.error";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const PREVIEW_DIR = resolve(contractsRoot, "ai-native/preview");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const WS = "ws_authoring_a";
const OTHER_WS = "ws_authoring_b";
const USER = "usr_authoring_a";
const PEER = "usr_authoring_peer";
const STRANGER = "usr_authoring_b";
const SESSION = "ses_abcdefghijklmnopqrst";
const TEMPLATE_ID = "sma-regime-example@1.0.0";
const H = 3_600_000;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
const actor = { actorUserId: USER, workspaceId: WS };
const peer = { actorUserId: PEER, workspaceId: WS };
const stranger = { actorUserId: STRANGER, workspaceId: OTHER_WS };
const NEUTRAL = contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE;
const PINS = { fast: 12, slow: 48, gate: { decimal: "0.003" }, notional: 1000 };
let keySeq = 0;
const key = () => `authoring-key-${String(++keySeq).padStart(6, "0")}`;

function portalUser(userId: string): PortalUser {
  const now = new Date(1_790_000_000_000);
  return { userId, username: userId, displayName: userId, role: "admin", status: "active", mustChangePassword: false, failedLoginCount: 0,
    lockedUntil: null, sessionVersion: 1, createdAt: now, updatedAt: now, disabledAt: null } as unknown as PortalUser;
}
const user = portalUser(USER);

/** A clock the test moves; every read advances 1 ms so rows order. */
class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_600_000_000) {
    super();
  }
  override now(): number {
    this.t += 1;
    return this.t;
  }
}

/** Records every job (subject and document) and never answers. */
class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: Array<{ subject: string; job: Record<string, unknown> }> = [];
  constructor(private up = true) {}
  available(): boolean {
    return this.up;
  }
  async publish(subject: string, job: unknown): Promise<void> {
    this.jobs.push({ subject, job: job as Record<string, unknown> });
  }
}

const UPSTREAM_GATES_PASS = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, name: `gate_${n}`, state: "PASS", message: "" }));

/** Upstream Import stub (no network, no research code): records every call and the Portal user it got. */
class FakeImports {
  calls: Array<{ op: string; user: PortalUser; scope: unknown; input: unknown }> = [];
  parseOk = true;
  gateRows: Array<{ n: number; name: string; state: string; message: string }> = UPSTREAM_GATES_PASS;
  ttlMs = 600_000;
  failNext: ResearchAlphaImportError | null = null;
  activateCalls = 0;
  constructor(private clock: ManualClock) {}
  private hexOf = new Map<string, string>();
  async parse(u: PortalUser, scope: unknown, input: { originalFilename: string; sourceText: string; expectedSourceDigest: string }) {
    this.calls.push({ op: "parse", user: u, scope, input });
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
    const ref = `src_${input.expectedSourceDigest.slice(0, 12)}`;
    this.hexOf.set(ref, input.expectedSourceDigest);
    return { schema_version: "research.alpha-source.v1", source_file_ref: ref, source_digest: input.expectedSourceDigest, analysis_digest: "b".repeat(64),
      parse_ok: this.parseOk, expires_at_utc_ms: this.clock.t + this.ttlMs, mirror: [], upstream_extra: "kept" };
  }
  async gates(u: PortalUser, scope: unknown, ref: string) {
    this.calls.push({ op: "gates", user: u, scope, input: ref });
    const all = this.gateRows.every((gate) => gate.state === "PASS");
    return { schema_version: "research.alpha-import-gates.v1", gate_receipt_id: `gr_${ref.slice(4, 14)}`, source_file_ref: ref, source_digest: this.hexOf.get(ref)!,
      analysis_digest: "b".repeat(64), gates: this.gateRows, all_pass: all, expires_at_utc_ms: this.clock.t + this.ttlMs, static_scan_disclosure: "static scan only" };
  }
  async register(u: PortalUser, scope: unknown, input: { sourceFileRef: string; alphaId: string; gateReceiptId?: string }) {
    this.calls.push({ op: "register", user: u, scope, input });
    const hex = this.hexOf.get(input.sourceFileRef)!;
    return { schema_version: "research.alpha-registration.v1", alpha_id: input.alphaId, alpha_version_id: `av_${input.alphaId}_1_0_${this.calls.length}`,
      version_label: "1.0.0", source_digest: hex, lifecycle_state: "DRAFT", replayed: false, upstream_note: "verbatim" };
  }
  async listPage(u: PortalUser, scope: unknown) {
    this.calls.push({ op: "listPage", user: u, scope, input: null });
    return { schema_version: "research.alpha-registry.v1", entries: [{ alpha_id: "upstream-a", alpha_version_id: "av_upstream-a_1_0_0" }], total: 1, next_cursor: null };
  }
  async activate() {
    this.activateCalls += 1;
    throw new Error("activate must never be called");
  }
  count(op: string) {
    return this.calls.filter((call) => call.op === op).length;
  }
}

/** Scope-only research reads (Q-09); any other property access fails the test (no evidence or registry read beyond these). */
function fakeResearch(claims: Map<string, string>, versions: Array<{ alphaId: string; alphaVersionId: string; versionLabel: string; lifecycleState: string }>) {
  const reads: string[] = [];
  const target = {
    reads,
    async findImportedAlphaDigestClaim(_scope: unknown, hex: string) {
      reads.push("claim");
      return claims.get(hex) ?? null;
    },
    async listImportedAlphaVersions(_scope: unknown, alphaId?: string) {
      reads.push(`versions:${alphaId ?? "*"}`);
      return { rows: versions.filter((row) => alphaId === undefined || row.alphaId === alphaId), total: versions.length, hasMore: false };
    },
  };
  return new Proxy(target, {
    get(object, property) {
      if (property in object || property === "then") return (object as Record<string | symbol, unknown>)[property];
      throw new Error(`research read ${String(property)} is not allowed`);
    },
  });
}

function config(overrides: Partial<Record<string, string>> = {}): ControlApiConfig {
  return testConfig({
    FEATURE_AI_NATIVE: "true",
    FEATURE_AI_NATIVE_ANALYSIS: "true",
    FEATURE_AI_NATIVE_DRAFTS: "true",
    FEATURE_AI_NATIVE_PREVIEW: "true",
    FEATURE_AI_NATIVE_AUTHORING: "true",
    FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true",
    AI_NATIVE_ARTIFACT_ROOT: "",
    ...overrides,
  });
}

function harness(options: { config?: Partial<Record<string, string>>; transport?: RecordingTransport; runner?: boolean } = {}) {
  // Two worker slots: a dispatched older preview does not block a newer one (latest-request-wins needs both in flight).
  const cfg = config({ AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2", ...options.config });
  const clock = new ManualClock();
  const analysisStore = new AiNativeAnalysisMemoryStore();
  const draftsStore = new AiNativeDraftsMemoryStore();
  for (const [ws, member] of [[WS, USER], [WS, PEER], [OTHER_WS, STRANGER]] as const) {
    analysisStore.addMember(ws, member);
    draftsStore.addMember(ws, member);
  }
  const pins: AiNativeContextRef[] = [];
  analysisStore.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER, pinned_refs: pins });
  draftsStore.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const store = new AiNativeAuthoringMemoryStore(analysisStore, draftsStore);
  const sessions = new AiNativeMemoryStore();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(analysisStore, clock, cfg);
  const market = new AiNativeMarketContextService(analysisStore, clock, cfg, null, null);
  const ingest = new AiNativeAnalysisIngestService(analysisStore, governor, clock, cfg, wakeup);
  const runner = options.runner ? new LocalSubprocessRunner(cfg, ingest) : null;
  const transport = (runner ?? options.transport ?? new RecordingTransport()) as RecordingTransport;
  const analyses = new AiNativeAnalysisService(analysisStore, sessions, market, governor, clock, cfg, wakeup, transport, fanout);
  const jobs = new AiNativePreviewJobs(store, market, clock);
  // Its own wakeup: dispatch happens only when a test flushes.
  const outbox = new AiNativeAnalysisOutboxService(analysisStore, governor, market, transport, ingest, clock, cfg, new AiNativeAnalysisWakeup(), jobs);
  const previews = new AiNativePreviewService(store, market, governor, wakeup, transport, clock, cfg, null);
  const imports = new FakeImports(clock);
  const claims = new Map<string, string>();
  const versions: Array<{ alphaId: string; alphaVersionId: string; versionLabel: string; lifecycleState: string }> = [];
  const research = fakeResearch(claims, versions);
  const validations = new AiNativeValidationService(store, imports as never, research as never, previews, clock, cfg, null);
  const registrations = new AiNativeRegistrationService(store, imports as never, research as never, clock, cfg, null);
  const drafts = new AiNativeDraftsService(draftsStore, clock, cfg, new AiNativeDraftTemplates(), null, null, registrations, validations, previews);
  const sources = new AiNativeSourcesService(imports as never, drafts, clock);
  return { runner, cfg, clock, analysisStore, draftsStore, store, governor, market, ingest, transport, analyses, jobs, outbox, previews, imports, claims, versions, research,
    validations, registrations, drafts, sources };
}
type Harness = ReturnType<typeof harness>;

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

async function bind(h: Harness): Promise<AiNativeMarketBinding> {
  const { binding } = await h.market.resolve(actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key() }, null);
  return binding;
}

async function templateDraft(h: Harness) {
  const { draft } = await h.drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: TEMPLATE_ID }, session_id: SESSION, idempotency_key: key() });
  return draft;
}

async function save(h: Harness, draftId: string, base: string, text: string) {
  const { receipt } = await h.drafts.saveRevision(actor, draftId, { expected_head_revision_id: base, source_text: text, idempotency_key: key() });
  return receipt.revision;
}

function request(draftId: string, revisionId: string, bindingRef: string, patch: Partial<authoringContract.AiNativePreviewCreateRequest> = {}): authoringContract.AiNativePreviewCreateRequest {
  return { draft_id: draftId, session_id: SESSION, target: { kind: "WORKSPACE_REVISION", revision_id: revisionId }, mode: "TARGET", pins: PINS,
    binding_ref: bindingRef, window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 }, idempotency_key: key(), ...patch };
}

function sample(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(PREVIEW_DIR, "samples", name), "utf8")) as Record<string, unknown>;
}

/** The worker's real target result (C1 sample) re-addressed to a dispatched attempt. */
function succeededFor(job: Record<string, unknown>): AiNativeAnalysisResultIngest {
  return { ...sample("result.preview.target.succeeded.json"), analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token } as unknown as AiNativeAnalysisResultIngest;
}
function runningFor(job: Record<string, unknown>): AiNativeAnalysisResultIngest {
  return { schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
    status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null, failure: null,
  } as unknown as AiNativeAnalysisResultIngest;
}

async function dispatched(h: Harness): Promise<Record<string, unknown>> {
  const before = h.transport.jobs.length;
  await h.outbox.flush();
  expect(h.transport.jobs.length).toBe(before + 1);
  return h.transport.jobs.at(-1)!.job;
}

async function succeed(h: Harness, job: Record<string, unknown>) {
  await h.ingest.ingest(runningFor(job));
  await h.ingest.ingest(succeededFor(job));
}

function objectOf(schema: z.ZodTypeAny): z.AnyZodObject {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  if (!(current instanceof z.ZodObject)) throw new Error("not a zod object");
  return current;
}

/** Every object key of a JSON value, recursively. */
function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, into);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) {
    into.add(k);
    keysOf(v, into);
  }
  return into;
}
const METRIC_OR_LINK = /href|url|link|sharpe|sortino|pnl|drawdown|cagr|return|metric|win_rate|profit|equity|evidence/i;

// ------------------------------------------------------------------ contract

describe("S4-B2 contract · preview job / result-artifact JSON Schemas agree with zod", () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const jobSchema = ajv.compile(JSON.parse(readFileSync(join(PREVIEW_DIR, "job.schema.json"), "utf8")));
  const artifactSchema = ajv.compile(JSON.parse(readFileSync(join(PREVIEW_DIR, "result-artifacts.schema.json"), "utf8")));
  const names = readdirSync(join(PREVIEW_DIR, "samples")).filter((name) => name.endsWith(".json")).sort();

  it("accepts every job sample in both (strict Ajv, draft 2020-12) and refuses the same broken ones", () => {
    const jobs = names.filter((name) => name.startsWith("job."));
    expect(jobs.length).toBe(6);
    for (const name of jobs) {
      const document = sample(name);
      expect(jobSchema(document), `${name}: ${JSON.stringify(jobSchema.errors)}`).toBe(true);
      const parsed = authoringContract.AiNativePreviewJobSchema.safeParse(document);
      expect(parsed.success, `${name}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
    }
    const target = sample("job.preview.target.json");
    const targets = target.targets as Array<Record<string, unknown>>;
    for (const broken of [{ ...target, mode: "BACKTEST" }, { ...target, workspace_id: undefined }, { ...target, targets: [{ ...targets[0], pins: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`p${i}`, i])) }] }]) {
      const json = JSON.parse(JSON.stringify(broken));
      expect(jobSchema(json)).toBe(false);
      expect(authoringContract.AiNativePreviewJobSchema.safeParse(json).success).toBe(false);
    }
  });

  it("accepts every artifact of the worker result samples as rows of the result-artifact schema and the zod union", () => {
    const results = names.filter((name) => name.startsWith("result."));
    expect(results.length).toBe(4);
    for (const name of results) {
      for (const artifact of (sample(name).artifacts as Array<{ artifact_key: string; kind: string; inline_rows: unknown[] }>)) {
        const document = { artifact_key: artifact.artifact_key, kind: artifact.kind, rows: artifact.inline_rows };
        expect(artifactSchema(document), `${name}/${artifact.artifact_key}: ${JSON.stringify(artifactSchema.errors)}`).toBe(true);
        const parsed = authoringContract.AiNativePreviewArtifactRowsSchema.safeParse(document);
        expect(parsed.success, `${name}/${artifact.artifact_key}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
      }
    }
    const warmupWithValue = { artifact_key: "target_candidate", kind: "SERIES", rows: [{ t_open_utc_ms: 1, index: 0, value: "1.0", state: "WARMUP", history_spans_gap: false }] };
    expect(artifactSchema(warmupWithValue)).toBe(false);
    expect(authoringContract.AiNativePreviewArtifactRowsSchema.safeParse(warmupWithValue).success).toBe(false);
  });

  it("agrees with the OpenAPI components on keys, required fields and enum values", () => {
    const pairs: Array<[string, z.ZodTypeAny]> = [
      ["AiNativePreviewWindow", authoringContract.AiNativePreviewWindowSchema], ["AiNativePreviewPerturbation", authoringContract.AiNativePreviewPerturbationSchema],
      ["AiNativePreviewBaselineRef", authoringContract.AiNativePreviewBaselineRefSchema], ["AiNativePreviewSpec", authoringContract.AiNativePreviewSpecSchema],
      ["AiNativePreviewCreateRequest", authoringContract.AiNativePreviewCreateRequestSchema], ["AiNativePreviewPoint", authoringContract.AiNativePreviewPointSchema],
      ["AiNativePreviewSeries", authoringContract.AiNativePreviewSeriesSchema], ["AiNativePreviewE2", authoringContract.AiNativePreviewE2Schema],
      ["AiNativePreviewLoader", authoringContract.AiNativePreviewLoaderSchema], ["AiNativePreview", authoringContract.AiNativePreviewSchema],
      ["AiNativePreviewSummary", authoringContract.AiNativePreviewSummarySchema], ["AiNativePreviewListPage", authoringContract.AiNativePreviewListPageSchema],
      ["AiNativeValidationE2Request", authoringContract.AiNativeValidationE2RequestSchema], ["AiNativeValidationCreateRequest", authoringContract.AiNativeValidationCreateRequestSchema],
      ["AiNativeUpstreamParse", authoringContract.AiNativeUpstreamParseSchema], ["AiNativeUpstreamGates", authoringContract.AiNativeUpstreamGatesSchema],
      ["AiNativeValidation", authoringContract.AiNativeValidationSchema], ["AiNativeRegistrationCreateRequest", authoringContract.AiNativeRegistrationCreateRequestSchema],
      ["AiNativeUpstreamRegistration", authoringContract.AiNativeUpstreamRegistrationSchema], ["AiNativeRegistrationReceipt", authoringContract.AiNativeRegistrationReceiptSchema],
      ["AiNativeAuthoringSources", authoringContract.AiNativeAuthoringSourcesSchema],
    ];
    for (const [component, schema] of pairs) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document!.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      const required = Object.entries(shape).filter(([, field]) => !field.isOptional()).map(([name]) => name).sort();
      expect([...(document!.required ?? [])].sort(), component).toEqual(required);
    }
    for (const [component, schema] of [["AiNativePreviewSeriesRole", authoringContract.AiNativePreviewSeriesRoleSchema],
      ["AiNativeValidationOutcome", authoringContract.AiNativeValidationOutcomeSchema]] as const) {
      expect(openapi.components.schemas[component]!.enum, component).toEqual(schema.options);
    }
    const ids = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    for (const id of ["aiNativePreviewCreateV1", "aiNativePreviewGetV1", "aiNativePreviewListV1", "aiNativeAuthoringValidationCreateV1", "aiNativeAuthoringValidationGetV1",
      "aiNativeAuthoringRegistrationCreateV1", "aiNativeAuthoringRegistrationGetV1", "aiNativeAuthoringSourcesListV1"]) expect(ids, id).toContain(id);
  });

  it("re-exports the S4-B1 preview card instead of redefining it (DX-S4-B1-1) and keeps no float on the wire", () => {
    expect(authoringContract.AiNativePreviewReceiptCardSchema).toBe(contract.AiNativePreviewReceiptCardSchema);
    expect(authoringContract.AiNativePreviewPinsSchema.safeParse({ gate: 0.003 }).success).toBe(false);
    expect(authoringContract.AiNativePreviewPinsSchema.safeParse({ gate: { decimal: "0.003" }, fast: 12, mode: "fast" }).success).toBe(true);
    expect(authoringContract.jobPinsOf({ gate: { decimal: "0.003" }, fast: 12, mode: "fast" })).toEqual({ gate: 0.003, fast: 12, mode: "fast" });
  });
});

// ------------------------------------------------------------------ previews

describe("S4-B2 · preview create, job and read model (DX-119…DX-122)", () => {
  it("writes analysis + QUEUED attempt + outbox + preview together; the dispatched job validates against job.schema.json", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const { preview, replayed } = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, {
      window: { cursor_from: `t:${START + 24 * H}`, max_bars: 48, lead_in_bars: 24 } }), { origin: "USER", taskId: null });
    expect(replayed).toBe(false);
    expect(preview).toMatchObject({ mode: "TARGET", status: "QUEUED", current: false, request_seq: 1, reused_from_preview_id: null, label: contract.AI_NATIVE_PREVIEW_LABEL });
    expect(preview.preview_id).toMatch(/^pv_/);
    openApiValidator(DOCUMENT, "AiNativePreview").assert(preview);
    const job = await dispatched(h);
    expect(h.transport.jobs.at(-1)!.subject).toBe(AI_NATIVE_PREVIEW_SUBJECT);
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    const validate = ajv.compile(JSON.parse(readFileSync(join(PREVIEW_DIR, "job.schema.json"), "utf8")));
    expect(validate(job), JSON.stringify(validate.errors)).toBe(true);
    const parsed = authoringContract.AiNativePreviewJobSchema.parse(job);
    expect(parsed).toMatchObject({ preview_id: preview.preview_id, analysis_id: preview.analysis_id, mode: "TARGET", seed: null,
      loader: { preferred: "DEFINITION_FILE", allow_definition_file: true } });
    expect(parsed.bars.lead_in_count).toBe(24);
    expect(parsed.bars.evaluation_count).toBe(48);
    expect(parsed.bars.rows[24]!.t_open_utc_ms).toBe(START + 24 * H);
    expect(parsed.targets).toHaveLength(1);
    expect(parsed.targets[0]).toMatchObject({ role: "CANDIDATE", expected_entrypoint: null, pins: { fast: 12, slow: 48, gate: 0.003, notional: 1000 }, source_digest: draft.head.source_digest });
    expect(JSON.stringify(job)).not.toMatch(/https?:|password|secret|api_key|cookie/i);
  });

  it("picks RESEARCH_CHILD only when AI_NATIVE_PREVIEW_PYTHON is set (Q-01) and runs preview.py for the preview subject", async () => {
    expect(harness().previews.loaderPreferred()).toBe("DEFINITION_FILE");
    expect(harness({ config: { AI_NATIVE_PREVIEW_PYTHON: "/usr/bin/python3" } }).previews.loaderPreferred()).toBe("RESEARCH_CHILD");
    const cfg = config({ AI_NATIVE_PREVIEW_PYTHON: "/opt/portal/python3" });
    const files = { job: "/tmp/job.json", out: "/tmp/result.json", artifactDir: "/tmp/artifacts" };
    const previewCommand = localRunnerCommand(cfg, files, AI_NATIVE_PREVIEW_SUBJECT);
    const analysisCommand = localRunnerCommand(cfg, files, AI_NATIVE_ANALYSIS_SUBJECT);
    expect(previewCommand.command).toBe("/opt/portal/python3");
    expect(previewCommand.args.join(" ")).toContain("preview.py");
    expect(analysisCommand.args.join(" ")).not.toContain("preview.py");
  });

  it("reuses a succeeded preview for identical inputs (200, nothing new runs) and reads its series pages", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const first = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    await succeed(h, await dispatched(h));
    const done = await h.previews.get(actor, first.preview.preview_id);
    expect(done).toMatchObject({ status: "SUCCEEDED", current: true });
    const candidate = done.series.find((series) => series.role === "CANDIDATE")!;
    expect(candidate.state).toBe("READY");
    expect(candidate.points_page.points.length).toBeGreaterThan(0);
    expect(done.loader?.strategy).toBe("DEFINITION_FILE");
    const jobs = h.transport.jobs.length;
    const again = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    expect(again.replayed).toBe(false);
    expect(again.preview).toMatchObject({ reused_from_preview_id: first.preview.preview_id, analysis_id: null, status: "SUCCEEDED", current: true, request_seq: 2 });
    await h.outbox.flush();
    expect(h.transport.jobs.length).toBe(jobs);
    // The same key replays the same preview.
    const replay = await h.previews.create(actor, { ...request(draft.draft_id, draft.head.revision_id, binding.binding_ref), idempotency_key: "authoring-replay-0001" }, { origin: "USER", taskId: null });
    const replayAgain = await h.previews.create(actor, { ...request(draft.draft_id, draft.head.revision_id, binding.binding_ref), idempotency_key: "authoring-replay-0001" }, { origin: "USER", taskId: null });
    expect(replayAgain).toMatchObject({ replayed: true, preview: { preview_id: replay.preview.preview_id } });
  });

  it("latest request wins: a late older result is never current; a queued older job is cancelled PREVIEW_SUPERSEDED", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const a = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    const jobA = await dispatched(h); // dispatched: the slot is held, so a newer request does not cancel it
    const b = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, { window: { cursor_from: null, max_bars: 40, lead_in_bars: 0 } }), { origin: "USER", taskId: null });
    const jobB = await dispatched(h);
    await succeed(h, jobB);
    await succeed(h, jobA); // the older result lands last
    const lateA = await h.previews.get(actor, a.preview.preview_id);
    const newB = await h.previews.get(actor, b.preview.preview_id);
    expect(lateA).toMatchObject({ status: "SUPERSEDED", current: false });
    expect(newB).toMatchObject({ status: "SUCCEEDED", current: true });
    const page = await h.previews.list(actor, draft.draft_id, {});
    expect(page.current_preview_id).toBe(b.preview.preview_id);
    expect(page.items.map((item) => item.preview_id)).toEqual([b.preview.preview_id, a.preview.preview_id]);
    openApiValidator(DOCUMENT, "AiNativePreviewListPage").assert(page);

    // C queued, D arrives before C is dispatched: C is cancelled, only D runs.
    const c = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, { window: { cursor_from: null, max_bars: 30, lead_in_bars: 0 } }), { origin: "USER", taskId: null });
    const d = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, { window: { cursor_from: null, max_bars: 20, lead_in_bars: 0 } }), { origin: "USER", taskId: null });
    const jobs = h.transport.jobs.length;
    await h.outbox.flush();
    expect(h.transport.jobs.length).toBe(jobs + 1);
    expect(h.transport.jobs.at(-1)!.job.preview_id).toBe(d.preview.preview_id);
    const cancelled = await h.previews.get(actor, c.preview.preview_id);
    expect(cancelled).toMatchObject({ status: "SUPERSEDED", current: false, terminal_reason: "PREVIEW_SUPERSEDED" });
    // The newest succeeded preview stays current until D succeeds.
    expect((await h.previews.list(actor, draft.draft_id, {})).current_preview_id).toBe(b.preview.preview_id);
  });

  it("keeps its own allowance: the N+1th job is 409 PREVIEW_ALLOWANCE_EXHAUSTED with no approval, a reuse still answers", async () => {
    const h = harness({ config: { AI_NATIVE_PREVIEW_ALLOWANCE: "2" } });
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const first = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    await succeed(h, await dispatched(h));
    await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, { window: { cursor_from: null, max_bars: 40, lead_in_bars: 0 } }), { origin: "USER", taskId: null });
    const refused = await rejection(h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, { window: { cursor_from: null, max_bars: 30, lead_in_bars: 0 } }), { origin: "USER", taskId: null }));
    expect(refused).toMatchObject({ code: "PREVIEW_ALLOWANCE_EXHAUSTED", status: 409 });
    const reuse = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    expect(reuse.preview.reused_from_preview_id).toBe(first.preview.preview_id);
  });

  it("refuses a DATASET binding, a non-v1 runtime, more than 12 pins, a missing runner and a foreign workspace", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const datasetBindingRef = binding.binding_ref.replace(/.$/, binding.binding_ref.endsWith("a") ? "b" : "a");
    await h.analysisStore.withSystem((tx) => tx.insertBinding({ binding_ref: datasetBindingRef, workspace_id: WS, actor_user_id: USER, source_kind: "DATASET",
      body: { ...binding, binding_ref: datasetBindingRef, source_kind: "DATASET" } as AiNativeMarketBinding, idempotency_key: "dataset-binding-0001", request_digest: "x", created_at_utc_ms: 1 }));
    expect(await rejection(h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, datasetBindingRef), { origin: "USER", taskId: null })))
      .toMatchObject({ code: "PREVIEW_BINDING_REQUIRED", status: 422 });
    const v2 = await save(h, draft.draft_id, draft.head.revision_id, 'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v2", "entrypoint": "f"}\n');
    expect(await rejection(h.previews.create(actor, request(draft.draft_id, v2.revision_id, binding.binding_ref), { origin: "USER", taskId: null })))
      .toMatchObject({ code: "PREVIEW_RUNTIME_UNSUPPORTED", status: 422 });
    expect(declaredRuntime('x = "research.portfolio-weights-output.v1"')).toMatchObject({ ok: false });
    const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`p${i}`, i]));
    expect(await rejection(h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, { pins: many }), { origin: "USER", taskId: null })))
      .toMatchObject({ code: "PREVIEW_PINS_INVALID", status: 422 });
    const down = harness({ transport: new RecordingTransport(false) });
    const downBinding = await bind(down);
    const downDraft = await templateDraft(down);
    expect(await rejection(down.previews.create(actor, request(downDraft.draft_id, downDraft.head.revision_id, downBinding.binding_ref), { origin: "USER", taskId: null })))
      .toMatchObject({ code: "ANALYSIS_RESOURCE_UNAVAILABLE", status: 503 });
    const foreign = await rejection(h.previews.create(stranger, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null }));
    expect(foreign.status).toBe(404);
    expect(foreign.message).toBe(NEUTRAL);
  });
});

// ------------------------------------------------- B2 extra condition (lead)

describe("S4-B2 · previews never appear in the public analysis surface (lead condition)", () => {
  it("are absent from the analysis list, get, rows, rerun, the allowance and analysis receipts", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const { preview } = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    await succeed(h, await dispatched(h));
    const analysisId = preview.analysis_id!;
    expect(analysisId).toMatch(/^an_/);
    const page = await h.analyses.list(actor, SESSION, undefined);
    expect(page.items.map((item) => item.analysis_id)).not.toContain(analysisId);
    const rowsCursor = Buffer.from(JSON.stringify({ r: "art_aaaaaaaaaaaaaaaaaaaa", o: 0 }), "utf8").toString("base64url");
    for (const attempt of [() => h.analyses.get(actor, analysisId), () => h.analyses.rows(actor, analysisId, rowsCursor),
      () => h.analyses.rerun(actor, analysisId, key(), { origin: "USER", taskId: null, taskKind: null, turnId: null, attemptId: null } as never)]) {
      const refused = await rejection(attempt());
      expect(refused.status).toBe(404);
      expect(refused.message).toBe(NEUTRAL);
    }
    const usage = await h.analysisStore.withSystem((tx) => h.governor.allowanceUsage(tx, SESSION));
    expect(usage.analysesUsed).toBe(0);
    expect(usage.cpuMsUsed).toBe(0);
    // The public create cannot name the internal kind.
    const spec = { question: "q", kind: "ALPHA_PREVIEW", definition_version: "alpha_preview.v1", inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
      budget: {}, seed: null, cutoff_utc_ms: null, labels_allowed: false, parameters: {} };
    expect(AiNativeAnalysisCreateRequestSchema.safeParse({ session_id: SESSION, spec, idempotency_key: key() }).success).toBe(false);
    expect(contract.AiNativeAnalysisKindSchema.options).not.toContain("ALPHA_PREVIEW");
    // A preview tool answers a PREVIEW_RECEIPT, never an ANALYSIS_RECEIPT.
    expect(previewReceiptOf(await h.previews.get(actor, preview.preview_id)).kind).toBe("PREVIEW_RECEIPT");
  });
});

// --------------------------------------------------------------- validation

describe("S4-B2 · Check candidate with a stubbed upstream Import (DX-124)", () => {
  async function head(h: Harness) {
    const draft = await templateDraft(h);
    return { draft, revision: draft.head };
  }

  it("PASS: parse then gates as the Portal user, upstream answer verbatim, the draft axis reads PASS", async () => {
    const h = harness();
    const { draft, revision } = await head(h);
    const { validation, replayed } = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, idempotency_key: key() }, "req-val-1");
    expect(replayed).toBe(false);
    expect(validation).toMatchObject({ outcome: "PASS", expired: false, registry_match: null, source_digest: revision.source_digest });
    expect(validation.statement).toMatch(/^gates pass · gr_/);
    expect((validation.upstream_parse as Record<string, unknown>).upstream_extra).toBe("kept");
    expect(h.imports.calls.map((call) => call.op)).toEqual(["parse", "gates"]);
    for (const call of h.imports.calls) expect(call.user).toBe(user);
    openApiValidator(DOCUMENT, "AiNativeValidation").assert(validation);
    expect(await h.validations.axis(actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, source_digest: revision.source_digest })).toBe("PASS");
    // A second click on the same bytes answers the record; nothing upstream is called again.
    const again = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, idempotency_key: key() }, "req-val-2");
    expect(again).toMatchObject({ replayed: true, validation: { validation_id: validation.validation_id } });
    expect(h.imports.calls).toHaveLength(2);
  });

  it("gate 2 FAIL keeps the five SKIPPED gates verbatim", async () => {
    const h = harness();
    h.imports.gateRows = [{ n: 1, name: "parse", state: "PASS", message: "" }, { n: 2, name: "entrypoint", state: "FAIL", message: "entrypoint generate_signals not found" },
      ...[3, 4, 5, 6, 7].map((n) => ({ n, name: `gate_${n}`, state: "SKIPPED", message: "not run after a failure" }))];
    const { draft, revision } = await head(h);
    const { validation } = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, idempotency_key: key() }, "req-val-3");
    expect(validation.outcome).toBe("FAIL");
    expect(validation.statement).toBe("gate 2 FAIL · entrypoint generate_signals not found");
    expect(validation.upstream_gates!.gates).toEqual(h.imports.gateRows);
    expect(validation.upstream_gates!.gates.filter((gate) => gate.state === "SKIPPED")).toHaveLength(5);
    expect(await h.validations.axis(actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, source_digest: revision.source_digest })).toBe("FAIL");
  });

  it("TTL passed → EXPIRED; head moved → STALE; claimed digest → REGISTERED_BYTES with no gates call", async () => {
    const h = harness();
    const { draft, revision } = await head(h);
    await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, idempotency_key: key() }, "req-val-4");
    h.clock.t += h.imports.ttlMs + 1;
    expect(await h.validations.axis(actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, source_digest: revision.source_digest })).toBe("EXPIRED");
    const moved = await save(h, draft.draft_id, revision.revision_id, `${(await h.drafts.revision(actor, draft.draft_id, revision.revision_id)).source_text}\n# moved\n`);
    expect(await h.validations.axis(actor, { draft_id: draft.draft_id, revision_id: moved.revision_id, source_digest: moved.source_digest })).toBe("STALE");
    expect((await h.drafts.get(actor, draft.draft_id)).head.revision_id).toBe(moved.revision_id);

    const claimedHex = moved.source_digest.slice("sha256:".length);
    h.claims.set(claimedHex, "av_sma-regime_0_9_0");
    const gatesBefore = h.imports.count("gates");
    const { validation } = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: moved.revision_id, expected_source_digest: moved.source_digest, idempotency_key: key() }, "req-val-5");
    expect(validation).toMatchObject({ outcome: "REGISTERED_BYTES", statement: REGISTERED_BYTES_STATEMENT, registry_match: { alpha_version_id: "av_sma-regime_0_9_0" }, upstream_gates: null });
    expect(h.imports.count("gates")).toBe(gatesBefore);
  });

  it("refuses a digest that is not the revision's (409), empty bytes (422), and keeps the upstream native code", async () => {
    const h = harness();
    const { draft, revision } = await head(h);
    expect(await rejection(h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: `sha256:${"0".repeat(64)}`, idempotency_key: key() }, "r")))
      .toMatchObject({ code: "VALIDATION_DIGEST_MISMATCH", status: 409 });
    h.imports.failNext = new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "filename refused", 400);
    const refused = await rejection(h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, idempotency_key: key() }, "r"));
    expect(refused).toBeInstanceOf(AuthoringUpstreamRefused);
    expect(refused).toMatchObject({ code: "VALIDATION_UPSTREAM_REFUSED", status: 400 });
    expect(authoringErrorDetails(refused)).toEqual({ native_code: "RESEARCH_ALPHA_IMPORT_INVALID", native_status: 400 });
    h.imports.failNext = new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", "down", 503);
    expect(await rejection(h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, idempotency_key: key() }, "r")))
      .toMatchObject({ code: "VALIDATION_UNAVAILABLE", status: 503 });
  });
});

// ------------------------------------------------------------- registration

describe("S4-B2 · Register as draft (DX-125, BR-55)", () => {
  async function checked(h: Harness) {
    const draft = await templateDraft(h);
    const { validation } = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() }, "req-reg");
    return { draft, validation };
  }

  it("NEW stores the upstream answer verbatim, never activates, and locks the head (registered bytes are read-only)", async () => {
    const h = harness();
    const { draft, validation } = await checked(h);
    const { receipt, replayed } = await h.registrations.create(user, actor, { validation_id: validation.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: validation.source_digest, idempotency_key: key() }, "req-reg-1");
    expect(replayed).toBe(false);
    expect(receipt).toMatchObject({ mode: "NEW", lifecycle_state: "DRAFT", activation: "NOT_REQUESTED", recovered: false, alpha_id: "sma-regime", draft_id: draft.draft_id });
    const registerCall = h.imports.calls.find((call) => call.op === "register")!;
    expect(registerCall.user).toBe(user);
    expect(receipt.upstream).toEqual({ schema_version: "research.alpha-registration.v1", alpha_id: "sma-regime", alpha_version_id: receipt.alpha_version_id,
      version_label: "1.0.0", source_digest: validation.source_digest.slice(7), lifecycle_state: "DRAFT", replayed: false, upstream_note: "verbatim" });
    expect(h.imports.activateCalls).toBe(0);
    openApiValidator(DOCUMENT, "AiNativeRegistrationReceipt").assert(receipt);
    expect((await h.drafts.get(actor, draft.draft_id)).registration).toMatchObject({ alpha_version_id: receipt.alpha_version_id });
    expect(await rejection(h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: "x = 1\n", idempotency_key: key() })))
      .toMatchObject({ code: "DRAFT_HEAD_REGISTERED", status: 409 });
    // No evidence or other research read happened: only the two scope-only reads (the Proxy throws on anything else).
    expect((h.research as unknown as { reads: string[] }).reads.every((read) => read === "claim" || read.startsWith("versions:"))).toBe(true);
  });

  it("a duplicate click with a fresh key gives one reg_; concurrent clicks too", async () => {
    const h = harness();
    const { validation } = await checked(h);
    const body = { validation_id: validation.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: validation.source_digest };
    const first = await h.registrations.create(user, actor, { ...body, idempotency_key: key() }, "r1");
    const second = await h.registrations.create(user, actor, { ...body, idempotency_key: key() }, "r2");
    expect(second).toMatchObject({ replayed: true, receipt: { registration_id: first.receipt.registration_id } });
    expect(h.store.state.registrations).toHaveLength(1);

    const h2 = harness();
    const c = await checked(h2);
    const both = await Promise.all([1, 2].map(() => h2.registrations.create(user, actor, { validation_id: c.validation.validation_id, alpha_id: "sma-regime",
      acknowledged_source_digest: c.validation.source_digest, idempotency_key: key() }, "rc")));
    expect(new Set(both.map((item) => item.receipt.registration_id)).size).toBe(1);
    expect(h2.store.state.registrations).toHaveLength(1);
  });

  it("REUSED_EXISTING for bytes the registry already holds, and crash recovery through the digest claim", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    const hex = draft.head.source_digest.slice(7);
    h.claims.set(hex, "av_sma-regime_1_0_0");
    h.versions.push({ alphaId: "sma-regime", alphaVersionId: "av_sma-regime_1_0_0", versionLabel: "1.0.0", lifecycleState: "ACTIVE" });
    const { validation } = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() }, "r");
    expect(validation.outcome).toBe("REGISTERED_BYTES");
    const reused = await h.registrations.create(user, actor, { validation_id: validation.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: validation.source_digest, idempotency_key: key() }, "r");
    expect(reused.receipt).toMatchObject({ mode: "REUSED_EXISTING", recovered: false, alpha_version_id: "av_sma-regime_1_0_0", lifecycle_state: "ACTIVE", upstream: null, activation: "NOT_REQUESTED" });
    expect(h.imports.count("register")).toBe(0);

    // Crash after the upstream commit: the check said PASS, the bytes are now claimed, nothing was recorded here.
    const k = harness();
    const { validation: passed } = await checked(k);
    k.claims.set(passed.source_digest.slice(7), "av_sma-regime_1_0_7");
    const recovered = await k.registrations.create(user, actor, { validation_id: passed.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: passed.source_digest, idempotency_key: key() }, "r");
    expect(recovered.receipt).toMatchObject({ mode: "REUSED_EXISTING", recovered: true, alpha_version_id: "av_sma-regime_1_0_7" });
    expect(k.imports.count("register")).toBe(0);
  });

  it("refuses an ack mismatch (409), a stale or expired check, failed gates, a non-owner and the built-in alpha", async () => {
    const h = harness();
    const { draft, validation } = await checked(h);
    const body = { validation_id: validation.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: validation.source_digest };
    expect(await rejection(h.registrations.create(user, actor, { ...body, acknowledged_source_digest: `sha256:${"1".repeat(64)}`, idempotency_key: key() }, "r")))
      .toMatchObject({ code: "REGISTRATION_ACK_MISMATCH", status: 409 });
    const denied = await rejection(h.registrations.create(portalUser(PEER), peer, { ...body, idempotency_key: key() }, "r"));
    expect([403, 404]).toContain(denied.status);
    expect(denied.message).toBe(NEUTRAL);
    expect(await rejection(h.registrations.create(user, actor, { ...body, alpha_id: "delta-rsi-polynomial-alpha", idempotency_key: key() }, "r")))
      .toMatchObject({ status: 422 });
    h.clock.t += h.imports.ttlMs + 1;
    expect(await rejection(h.registrations.create(user, actor, { ...body, idempotency_key: key() }, "r"))).toMatchObject({ code: "REGISTRATION_VALIDATION_EXPIRED", status: 409 });
    await save(h, draft.draft_id, draft.head.revision_id, "ALPHA_CONTRACT = {}\n");
    expect(await rejection(h.registrations.create(user, actor, { ...body, idempotency_key: key() }, "r"))).toMatchObject({ code: "REGISTRATION_VALIDATION_STALE", status: 409 });
    const f = harness();
    f.imports.gateRows = [{ n: 1, name: "parse", state: "FAIL", message: "no" }, ...[2, 3, 4, 5, 6, 7].map((n) => ({ n, name: `g${n}`, state: "SKIPPED", message: "" }))];
    const failed = await checked(f);
    expect(await rejection(f.registrations.create(user, actor, { validation_id: failed.validation.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: failed.validation.source_digest, idempotency_key: key() }, "r")))
      .toMatchObject({ code: "REGISTRATION_GATES_REQUIRED", status: 409 });
    expect(h.imports.count("register")).toBe(0);
  });

  it("BR-55: the registration insert runs after the draft advisory lock, in the same unit", async () => {
    const h = harness();
    const { draft, validation } = await checked(h);
    const seen: Array<{ draftId: string; registrations: number }> = [];
    h.store.afterLock = async (draftId) => {
      seen.push({ draftId, registrations: h.store.state.registrations.length });
    };
    await h.registrations.create(user, actor, { validation_id: validation.validation_id, alpha_id: "sma-regime", acknowledged_source_digest: validation.source_digest, idempotency_key: key() }, "r");
    expect(h.store.locks).toEqual([draft.draft_id]);
    expect(seen).toEqual([{ draftId: draft.draft_id, registrations: 0 }]);
    expect(h.store.state.registrations).toHaveLength(1);

    // The PostgreSQL unit takes exactly the S4-B1 lock statement on its own client and transaction.
    const queries: Array<{ text: string; values?: unknown[] }> = [];
    const client = { query: async (text: string, values?: unknown[]) => { queries.push({ text, values }); return { rows: [], rowCount: 0 }; }, release: () => undefined };
    const pool = { connect: async () => client } as unknown as Pool;
    const repository = new AiNativeAuthoringRepository(pool, new (await import("../src/ai-native/analysis/analysis.repository")).AiNativeAnalysisRepository(pool),
      new (await import("../src/ai-native/drafts/drafts.repository")).AiNativeDraftsRepository(pool));
    await repository.withSystem((tx) => tx.drafts.lockDraft(draft.draft_id));
    const lock = queries.find((query) => query.text.includes("pg_advisory_xact_lock"))!;
    expect(lock.text).toBe("SELECT pg_advisory_xact_lock(hashtextextended($1, 149))");
    expect(lock.values).toEqual([`ai_native.draft:${draft.draft_id}`]);
    expect(queries[0]!.text).toMatch(/^BEGIN/);
    expect(queries.at(-1)!.text).toBe("COMMIT");
  });
});

// ----------------------------------------------------- sources, axis, tools

describe("S4-B2 · sources, affordances and tools (DX-126, DX-129)", () => {
  it("lists registered upstream entries and drafts in two sections; an upstream refusal leaves the section UNAVAILABLE", async () => {
    const h = harness();
    await templateDraft(h);
    const page = await h.sources.list(user, actor, {});
    expect(page.registered).toMatchObject({ availability: "AVAILABLE", total: 1, absence: null });
    expect(page.drafts.entries).toHaveLength(1);
    openApiValidator(DOCUMENT, "AiNativeAuthoringSources").assert(page);
    expect(h.imports.calls.find((call) => call.op === "listPage")!.user).toBe(user);
    h.imports.listPage = async () => {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", "down", 503);
    };
    const down = await h.sources.list(user, actor, {});
    expect(down.registered).toMatchObject({ availability: "UNAVAILABLE", entries: [], absence: { native_code: "RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE" } });
    expect(down.drafts.entries).toHaveLength(1);
  });

  it("derives the three affordances with closed reasons (Ask, CHART_CURRENT, gates required, stale, expired, registered)", () => {
    const base = { contextRevision: 3, previewEnabled: true, authoringEnabled: true, mode: "BUILD" as const, marketPinned: true, chartCurrentPreviewId: null,
      draft: { draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_digest: `sha256:${"a".repeat(64)}`, owned: true, registered_alpha_version_id: null },
      validation: { axis: "NOT_CHECKED" as const, validation_id: null, gate_receipt_id: null, statement: null } };
    const by = (rows: ReturnType<typeof authoringAffordances>) => Object.fromEntries(rows.map((row) => [row.action_id, row]));
    const ready = by(authoringAffordances(base));
    expect(ready["preview.request"]).toMatchObject({ enabled: true, effect_class: "PREVIEW_CANDIDATE" });
    expect(ready["alpha.register_draft"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_VALIDATION_REQUIRED", approval_requirement: "CONFIRMATION", effect_class: "REGISTER_DRAFT" });
    expect(by(authoringAffordances({ ...base, mode: "ASK" }))["preview.request"]!.reason_detail).toMatch(/^ASK_MODE/);
    expect(by(authoringAffordances({ ...base, chartCurrentPreviewId: "pv_aaaaaaaaaaaaaaaaaaaa" }))["preview.request"]!.reason_detail).toMatch(/^CHART_CURRENT/);
    expect(by(authoringAffordances({ ...base, validation: { axis: "STALE", validation_id: null, gate_receipt_id: null, statement: null } }))["alpha.register_draft"]!.reason_code).toBe("AI_NATIVE_REASON_VALIDATION_STALE");
    const pass = by(authoringAffordances({ ...base, validation: { axis: "PASS", validation_id: "val_aaaaaaaaaaaaaaaaaaaa", gate_receipt_id: "gr_1", statement: "gates pass" } }));
    expect(pass["alpha.register_draft"]).toMatchObject({ enabled: true, target_ref: "val_aaaaaaaaaaaaaaaaaaaa" });
    expect(pass["authoring.validate"]!.reason_detail).toMatch(/^already checked · gr_1/);
    expect(by(authoringAffordances({ ...base, draft: { ...base.draft, registered_alpha_version_id: "av_x_1" } }))["alpha.register_draft"]!.reason_code).toBe("AI_NATIVE_REASON_HEAD_REGISTERED");
    for (const row of authoringAffordances(base)) expect(contract.AiNativeActionAffordanceSchema.safeParse(row).success, row.action_id).toBe(true);
  });

  it("A3 (demo A→Z): Register is not offered through another draft's check or over bytes another draft registered", () => {
    const base = { contextRevision: 3, previewEnabled: false, authoringEnabled: true, mode: "BUILD" as const, marketPinned: true, chartCurrentPreviewId: null,
      draft: { draft_id: "dft_childaaaaaaaaaaaaaaa", head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_digest: `sha256:${"a".repeat(64)}`, owned: true, registered_alpha_version_id: null },
      validation: { axis: "PASS" as const, validation_id: "val_aaaaaaaaaaaaaaaaaaaa", gate_receipt_id: "gr_1", statement: "gates pass", draft_id: "dft_parentaaaaaaaaaaaaaa" } };
    const register = (input: Parameters<typeof authoringAffordances>[0]) => authoringAffordances(input).find((row) => row.action_id === "alpha.register_draft")!;
    expect(register(base)).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", target_ref: null });
    expect(register(base).reason_detail).toBe("checked on draft dft_parentaaaaaaaaaaaaaa · register it from that draft, or edit this one and check its own bytes");
    const elsewhere = register({ ...base, draft: { ...base.draft, registered_elsewhere: { alpha_version_id: "av_x_1", draft_id: "dft_parentaaaaaaaaaaaaaa" } } });
    expect(elsewhere).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_HEAD_REGISTERED", target_ref: null });
    expect(elsewhere.reason_detail).toBe("already registered · av_x_1 · from draft dft_parentaaaaaaaaaaaaaa");
    expect(register({ ...base, validation: { ...base.validation, draft_id: base.draft.draft_id } })).toMatchObject({ enabled: true, target_ref: "val_aaaaaaaaaaaaaaaaaaaa" });
  });

  it("appends two catalog rows: preview.request is Build only and needs DRAFT and MARKET pins; read_validation is a READ", async () => {
    const rows = AI_NATIVE_TOOL_CATALOG.filter((tool) => tool.name === "preview.request" || tool.name === "authoring.read_validation");
    expect(rows.map((tool) => [tool.name, tool.effect_class, tool.modes ?? null])).toEqual([["preview.request", "PREVIEW_CANDIDATE", ["BUILD"]], ["authoring.read_validation", "READ_AUTHORIZED", null]]);
    for (const tool of rows) expect(aiNativeToolRegistry()[tool.name], tool.name).toBeDefined();
    expect(toolsForMode("ASK").map((tool) => tool.name)).not.toContain("preview.request");
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const args = { draft_id: draft.draft_id, target: { kind: "WORKSPACE_REVISION", revision_id: draft.head.revision_id }, mode: "TARGET", pins: PINS, binding_ref: binding.binding_ref,
      window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 } };
    expect(checkToolCall({ name: "preview.request", arguments: args, arguments_complete: true }, "ASK")).toMatchObject({ ok: false, failure_code: "BUILD_MODE_REQUIRED" });
    expect(checkToolCall({ name: "preview.request", arguments: { ...args, idempotency_key: "x" }, arguments_complete: true }, "BUILD")).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    const executor = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_AUTHORING_TOOL_SERVICES ? ({ previews: h.previews, validations: h.validations } as T) : null) });
    const context = (pins: AiNativeContextRef[]): ToolExecutionContext => ({ contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS,
      nowUtcMs: 1_790_700_000_000, sessionId: SESSION, attemptId: "att_abcdefghijklmnopqrst", toolCallId: "tc_authoring01" });
    const draftPin = { ref_kind: "DRAFT", ref: draft.draft_id } as AiNativeContextRef;
    await expect(executor.execute("preview.request", args, context([]))).rejects.toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    await expect(executor.execute("preview.request", args, context([draftPin]))).rejects.toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    const pending = executor.execute("preview.request", args, context([draftPin, { ref_kind: "MARKET", ref: binding.binding_ref } as AiNativeContextRef]));
    // A worker answers while the tool waits (bounded).
    setTimeout(() => void (async () => succeed(h, await dispatched(h)))(), 20);
    const out = await pending;
    expect(out.card).toMatchObject({ kind: "PREVIEW_RECEIPT", draft_id: draft.draft_id, mode: "TARGET", status: "SUCCEEDED", label: contract.AI_NATIVE_PREVIEW_LABEL });
    expect(contract.AiNativeToolCardSchema.safeParse(out.card).success).toBe(true);
    expect(out.content.length).toBeLessThanOrEqual(8_192);
    const preview = (await h.previews.list(actor, draft.draft_id, {})).items[0]!;
    expect((await h.previews.get(actor, preview.preview_id)).origin).toBe("AGENT");

    const read = await executor.execute("authoring.read_validation", { draft_id: draft.draft_id }, context([draftPin]));
    expect(read.card).toMatchObject({ kind: "READ_RECEIPT", group: "workspace_draft", operation_id: "aiNativeAuthoringValidationGetV1", complete: false, absence: { code: "VALIDATION_NOT_CHECKED" } });
    await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() }, "r");
    const read2 = await executor.execute("authoring.read_validation", { draft_id: draft.draft_id }, context([draftPin]));
    expect(read2.card).toMatchObject({ complete: true });
    expect(read2.content).toContain("\"outcome\":\"PASS\"");
  });

  it("fails typed and queues nothing while the area flag is off", async () => {
    const h = harness({ config: { FEATURE_AI_NATIVE_PREVIEW: "false", FEATURE_AI_NATIVE_AUTHORING: "false" } });
    const executor = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_AUTHORING_TOOL_SERVICES ? ({ previews: h.previews, validations: h.validations } as T) : null) });
    const id = newAiNativeId("dft");
    const pins = [{ ref_kind: "DRAFT", ref: id }, { ref_kind: "MARKET", ref: "mb_x" }] as AiNativeContextRef[];
    const context = { contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS, nowUtcMs: 1, sessionId: SESSION } as ToolExecutionContext;
    await expect(executor.execute("preview.request", { draft_id: id, target: { kind: "WORKSPACE_REVISION", revision_id: newAiNativeId("dr") }, mode: "TARGET", pins: {}, binding_ref: "mb_x",
      window: { cursor_from: null, max_bars: 8, lead_in_bars: 0 } }, context)).rejects.toMatchObject({ failureCode: "AI_NATIVE_PREVIEW_NOT_ENABLED" });
    await expect(executor.execute("authoring.read_validation", { draft_id: id }, context)).rejects.toMatchObject({ failureCode: "AI_NATIVE_AUTHORING_NOT_ENABLED" });
    expect(h.transport.jobs).toHaveLength(0);
    expect(await h.validations.axis(actor, { draft_id: id, revision_id: newAiNativeId("dr"), source_digest: `sha256:${"a".repeat(64)}` })).toBe("NOT_CHECKED");
  });
});

// ---------------------------------------------------------------- HF-V1-21

describe("S4-B2 · HF-V1-21: no metric field or link in cards or previews", () => {
  it("keeps every key of a succeeded preview, its list page and its card free of metrics and hrefs", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const { preview } = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    await succeed(h, await dispatched(h));
    const read = await h.previews.get(actor, preview.preview_id);
    const page = await h.previews.list(actor, draft.draft_id, {});
    for (const value of [read, page, previewReceiptOf(read)]) {
      const bad = [...keysOf(value)].filter((name) => METRIC_OR_LINK.test(name));
      expect(bad).toEqual([]);
      expect(JSON.stringify(value)).not.toMatch(/https?:\/\/|\/research\/quantbt\/runs/);
    }
    for (const component of ["AiNativePreview", "AiNativePreviewSummary", "AiNativePreviewReceiptCard", "AiNativeValidation", "AiNativeRegistrationReceipt"]) {
      const bad = Object.keys(openapi.components.schemas[component]!.properties ?? {}).filter((name) => METRIC_OR_LINK.test(name));
      expect(bad, component).toEqual([]);
    }
    expect(read.label).toBe("Preview — not a QuantBT result");
  });
});

// ------------------------------------------------------------------ routes

async function boot(preview: "true" | "false", authoring: "true" | "false") {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true",
    FEATURE_AI_NATIVE_PREVIEW: preview, FEATURE_AI_NATIVE_AUTHORING: authoring } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

const PREVIEW_ROUTES: Array<["GET" | "POST", string]> = [
  ["POST", "/api/v1/quantbt/ai-native/previews"],
  ["GET", "/api/v1/quantbt/ai-native/previews/pv_aaaaaaaaaaaaaaaaaaaa"],
  ["GET", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/previews"],
];
const AUTHORING_ROUTES: Array<["GET" | "POST", string]> = [
  ["POST", "/api/v1/quantbt/ai-native/authoring/validations"],
  ["GET", "/api/v1/quantbt/ai-native/authoring/validations/val_aaaaaaaaaaaaaaaaaaaa"],
  ["POST", "/api/v1/quantbt/ai-native/authoring/registrations"],
  ["GET", "/api/v1/quantbt/ai-native/authoring/registrations/reg_aaaaaaaaaaaaaaaaaaaa"],
  ["GET", "/api/v1/quantbt/ai-native/authoring/sources"],
];

describe("S4-B2 · routes 12–19 are gated by their flags", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot("false", "false");
    on = await boot("true", "true");
  });

  afterAll(async () => {
    for (const item of [off, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 with the area code while the flag is off and 401 without a Portal session while it is on", async () => {
    for (const [routes, code] of [[PREVIEW_ROUTES, "AI_NATIVE_PREVIEW_NOT_ENABLED"], [AUTHORING_ROUTES, "AI_NATIVE_AUTHORING_NOT_ENABLED"]] as const) {
      for (const [method, url] of routes) {
        const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-s4b2-1" }, payload: method === "GET" ? undefined : {} });
        expect(gated.statusCode, `${method} ${url}`).toBe(404);
        expect(gated.json()).toEqual({ error: { code, message: NEUTRAL }, request_id: "req-s4b2-1" });
        const anonymous = await on.app.inject({ method, url, payload: method === "GET" ? undefined : {} });
        expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
      }
    }
  });
});

// -------------------------------------------------------- local runner (E2E)

const PYTHON = (() => {
  try {
    execFileSync("python3", ["-c", "import sys; assert sys.version_info >= (3, 10)"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!PYTHON)("S4-B2 · LocalSubprocessRunner runs the real S4-C1 preview worker on FIXTURE (skipped only without python3 ≥ 3.10)", () => {
  it("runs the template through preview.py (DEFINITION_FILE loader) and ingests a READY candidate series", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-preview-runner-"));
    const h = harness({ runner: true, config: { AI_NATIVE_ARTIFACT_ROOT: root, AI_NATIVE_ANALYSIS_PYTHON: "python3", FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER: "true" } });
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const { preview } = await h.previews.create(actor, request(draft.draft_id, draft.head.revision_id, binding.binding_ref, {
      window: { cursor_from: `t:${START + 24 * H}`, max_bars: 48, lead_in_bars: 24 } }), { origin: "USER", taskId: null });
    await h.outbox.flush();
    await h.runner!.whenIdle();
    const done = await h.previews.get(actor, preview.preview_id);
    expect(done.failure, JSON.stringify(done.failure)).toBeNull();
    expect(done).toMatchObject({ status: "SUCCEEDED", current: true, loader: { strategy: "DEFINITION_FILE" } });
    const candidate = done.series.find((series) => series.role === "CANDIDATE")!;
    expect(candidate.state).toBe("READY");
    expect(candidate.points_page.points.length).toBe(48);
    expect(candidate.points_page.points.every((point) => (point.state === "WARMUP") === (point.value === null))).toBe(true);
    expect(done.contract).toMatchObject({ entrypoint: "generate_signals" });
    openApiValidator(DOCUMENT, "AiNativePreview").assert(done);
  }, 60_000);
});

void sha256Digest;

// S9-F12 (BR-58, F7-07): an upstream bad gateway is a 502 of the module, the native status kept.
describe("S9-F12 · BR-58 upstream 502 keeps its status (no more 503 for a bad gateway)", () => {
  it("maps an Import 502 to 502 on Check candidate and Register as draft with details.native_status 502; 503 stays 503", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    const validationBody = () => ({ draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() });
    h.imports.failNext = new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", "bad gateway", 502);
    const gateway = await rejection(h.validations.create(user, actor, validationBody(), "r-502"));
    expect(gateway).toBeInstanceOf(AuthoringUpstreamRefused);
    expect(gateway).toMatchObject({ code: "VALIDATION_UNAVAILABLE", status: 502 });
    expect(authoringErrorDetails(gateway)).toEqual({ native_code: "RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", native_status: 502 });
    h.imports.failNext = new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", "down", 503);
    expect(await rejection(h.validations.create(user, actor, validationBody(), "r-503"))).toMatchObject({ code: "VALIDATION_UNAVAILABLE", status: 503 });

    const { validation } = await h.validations.create(user, actor, validationBody(), "r-pass");
    // The stub fails only `parse` through failNext; the register call is made to answer the bad gateway here.
    h.imports.register = async () => { throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", "bad gateway", 502); };
    const registration = await rejection(h.registrations.create(user, actor, { validation_id: validation.validation_id, alpha_id: "sma-regime",
      acknowledged_source_digest: validation.source_digest, idempotency_key: key() }, "r-reg-502"));
    expect(registration).toMatchObject({ code: "REGISTRATION_UPSTREAM_REFUSED", status: 502 });
    expect(authoringErrorDetails(registration)).toMatchObject({ native_status: 502 });
  });

  it("documents 502 with the authoring error envelope on both upstream-calling operations (additive)", () => {
    const paths = openapi.paths as unknown as Record<string, Record<string, { responses: Record<string, { $ref?: string }> }>>;
    for (const path of ["/api/v1/quantbt/ai-native/authoring/validations", "/api/v1/quantbt/ai-native/authoring/registrations"]) {
      const responses = paths[path]!.post!.responses;
      expect(responses["502"], path).toEqual({ $ref: "#/components/responses/AiNativeAuthoringError" });
      expect(responses["503"], path).toEqual({ $ref: "#/components/responses/AiNativeAuthoringError" });
    }
  });
});

// ------------------------------------------------------------------ A3 U-R6 helper layers

describe("A3 U-R6 (BR-51) · helper layers: binding, job, read model, staleness", () => {
  const HELPER = { layer_id: "sma_fast", kind: "HELPER", call_site: "Indicators.sma", output_field: "return", pane: 0, unit: "source",
    timestamp_rule: "BAR_CLOSE", alignment: "SAME_BAR",
    helper_args: [{ kind: "HISTORY", column: "close", start: null, stop: -1 }, { kind: "PIN", name: "fast", cast: "int" }],
    presentation: { stroke: "series-2", label: "sma(close[:-1], fast)" } } as const;
  const bindingWith = (...extra: unknown[]) => ({ schema_version: "ai_native.plot_binding.v1", layers: [...DEFAULT_PLOT_BINDING.layers, ...extra] }) as never;

  it("normalizes a HELPER layer next to the target layer and refuses every other shape typed (never dropped)", () => {
    const binding = normalizeBinding(bindingWith(HELPER));
    expect(binding.layers.map((layer) => layer.kind)).toEqual(["TARGET_PREVIEW", "HELPER"]);
    expect(binding.layers[1]).toMatchObject({ call_site: "Indicators.sma", output_field: "return", unit: "source", helper_args: HELPER.helper_args });
    for (const bad of [
      { ...HELPER, helper_args: undefined },
      { ...HELPER, call_site: "entrypoint" },
      { ...HELPER, output_field: "signal_notional" },
      { ...HELPER, unit: "notional" },
      { ...HELPER, layer_id: `h${"x".repeat(25)}` },
    ]) {
      expect(() => normalizeBinding(bindingWith(bad)), JSON.stringify(bad)).toThrow(expect.objectContaining({ code: "BINDING_HELPER_NOT_SUPPORTED", status: 422 }));
    }
    expect(() => normalizeBinding({ schema_version: "ai_native.plot_binding.v1", layers: [HELPER] } as never))
      .toThrow(expect.objectContaining({ code: "BINDING_HELPER_NOT_SUPPORTED" }));
    // A HELPER kind with the target's call site is not a target layer either.
    expect(() => normalizeBinding(bindingWith({ ...DEFAULT_PLOT_BINDING.layers[0], layer_id: "x", helper_args: [] }))).toThrow(expect.objectContaining({ code: "BINDING_HELPER_NOT_SUPPORTED" }));
  });

  it("styling never changes the binding digest; the input slice, the cast or the helper does", () => {
    const base = bindingDigest(normalizeBinding(bindingWith(HELPER)));
    expect(bindingDigest(normalizeBinding(bindingWith({ ...HELPER, presentation: { stroke: "series-4", label: "fast sma" } })))).toBe(base);
    for (const change of [
      { helper_args: [{ ...HELPER.helper_args[0], stop: null }, HELPER.helper_args[1]] },
      { helper_args: [HELPER.helper_args[0], { ...HELPER.helper_args[1], cast: null }] },
      { call_site: "Indicators.ema" },
      { pane: 1 },
    ]) expect(bindingDigest(normalizeBinding(bindingWith({ ...HELPER, ...change }))), JSON.stringify(change)).not.toBe(base);
  });

  it("the job carries the CANDIDATE's helper bindings (job.schema.json + zod); a helper series is read with its layer id; a styling-only save reuses, an argument change runs again", async () => {
    const h = harness();
    const marketBinding = await bind(h);
    const draft = await templateDraft(h);
    const text = (await h.drafts.revision(actor, draft.draft_id, draft.head.revision_id)).source_text;
    const { receipt } = await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: text,
      plot_binding: bindingWith(HELPER), idempotency_key: key() });
    const revision = await h.drafts.revision(actor, draft.draft_id, receipt.revision.revision_id);
    expect(helperBindingsOf(revision.plot_binding)).toEqual([{ layer_id: "sma_fast", symbol: "Indicators.sma", args: HELPER.helper_args }]);
    const first = await h.previews.create(actor, request(draft.draft_id, revision.revision_id, marketBinding.binding_ref), { origin: "USER", taskId: null });
    const job = await dispatched(h);
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    const validate = ajv.compile(JSON.parse(readFileSync(join(PREVIEW_DIR, "job.schema.json"), "utf8")));
    expect(validate(job), JSON.stringify(validate.errors)).toBe(true);
    const parsed = authoringContract.AiNativePreviewJobSchema.parse(job);
    expect(parsed.targets[0]!.helpers).toEqual([{ layer_id: "sma_fast", symbol: "Indicators.sma", args: HELPER.helper_args }]);
    // A helper SERIES artifact as the worker writes it (the C1 candidate rows re-keyed; values are the worker's, never the control plane's).
    const result = succeededFor(job) as unknown as { artifacts: Array<Record<string, unknown>> };
    const candidateArtifact = result.artifacts.find((artifact) => artifact.artifact_key === "target_candidate")!;
    const helperArtifact: Record<string, unknown> = { ...candidateArtifact, artifact_key: "helper_sma_fast", title: "Helper · Indicators.sma" };
    const artifactSchema = ajv.compile(JSON.parse(readFileSync(join(PREVIEW_DIR, "result-artifacts.schema.json"), "utf8")));
    const rows = { artifact_key: "helper_sma_fast", kind: "SERIES", rows: helperArtifact.inline_rows };
    expect(artifactSchema(rows), JSON.stringify(artifactSchema.errors)).toBe(true);
    expect(authoringContract.AiNativePreviewArtifactRowsSchema.safeParse(rows).success).toBe(true);
    expect(artifactSchema({ ...rows, kind: "TABLE" })).toBe(false);
    await h.ingest.ingest(runningFor(job));
    await h.ingest.ingest({ ...result, artifacts: [...result.artifacts, helperArtifact] } as unknown as AiNativeAnalysisResultIngest);
    const done = await h.previews.get(actor, first.preview.preview_id);
    openApiValidator(DOCUMENT, "AiNativePreview").assert(done);
    const helper = done.series.find((series) => series.role === "HELPER");
    expect(helper).toMatchObject({ layer_id: "sma_fast", state: "READY" });
    expect(helper!.points_page.points.length).toBeGreaterThan(0);
    expect(done.series.find((series) => series.role === "CANDIDATE")!.layer_id).toBeUndefined();
    // Styling only: same binding digest, the succeeded preview is reused, nothing runs.
    const restyled = (await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: revision.revision_id, source_text: text,
      plot_binding: bindingWith({ ...HELPER, presentation: { stroke: "series-4", label: "fast" } }), idempotency_key: key() })).receipt.revision;
    const jobs = h.transport.jobs.length;
    const reused = await h.previews.create(actor, request(draft.draft_id, restyled.revision_id, marketBinding.binding_ref), { origin: "USER", taskId: null });
    await h.outbox.flush();
    expect(reused.preview.reused_from_preview_id).toBe(first.preview.preview_id);
    expect(h.transport.jobs.length).toBe(jobs);
    // Another input slice is another call: no reuse, a new job with the new arguments.
    const sliced = (await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: restyled.revision_id, source_text: text,
      plot_binding: bindingWith({ ...HELPER, helper_args: [{ ...HELPER.helper_args[0], stop: null }, HELPER.helper_args[1]] }), idempotency_key: key() })).receipt.revision;
    const rerun = await h.previews.create(actor, request(draft.draft_id, sliced.revision_id, marketBinding.binding_ref), { origin: "USER", taskId: null });
    expect(rerun.preview.reused_from_preview_id).toBeNull();
    const next = authoringContract.AiNativePreviewJobSchema.parse(await dispatched(h));
    expect(next.targets[0]!.helpers![0]!.args[0]).toMatchObject({ column: "close", stop: null });
    // The earlier helper preview is not current for the new binding.
    expect((await h.previews.get(actor, first.preview.preview_id)).current).toBe(false);
  });
});
