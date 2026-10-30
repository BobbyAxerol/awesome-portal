/**
 * S11-B1 · drafts / authoring closeout without a database (BR-49, BR-59,
 * BR-60, BR-61, BR-115, F7-03, F7-18, F7-22; S11_COMMON DX-300…DX-306).
 *
 * Proves: the static `ALPHA_CONTRACT` read never executes and fails typed
 * (BR-59); every revision header carries the declared `version_label` and
 * the parse state, a pre-159 head is read from its bytes, an S4 receipt still
 * replays; the per-revision contract read keeps fixed / default / suggested
 * / user-selected apart and never invents a range default, and a preview
 * that misses a declared pin is refused typed before anything is queued on
 * the route, the validation E2 and the agent tool paths (BR-60); the latest
 * validation of a revision survives a reload as FAIL / EXPIRED and a record
 * on older bytes is never the new source's (BR-61); a draft starts from a
 * real terminal analysis attempt with its source mapping, refused for a
 * foreign, unknown, preview or non-terminal attempt and with the analysis
 * flag off (BR-115); the cold-entry read offers Import source session-less
 * and only to a member (BR-49); the agent path's prerequisites equal the
 * snapshot's gates (F7-03); a preview after Apply reuses the proposal
 * preview (F7-22, decision); contract spans are AI-side (F7-18); the new
 * routes answer 404 with their flags off and agree with the OpenAPI.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { authoringAffordances } from "../src/ai-native/authoring/authoring.axis";
import * as authoringContract from "../src/ai-native/authoring/authoring.contract";
import { authoringErrorDetails } from "../src/ai-native/authoring/authoring.controller";
import { AiNativeAuthoringMemoryStore } from "../src/ai-native/authoring/authoring.store";
import { AI_NATIVE_AUTHORING_TOOL_SERVICES } from "../src/ai-native/authoring/authoring.tools";
import { AiNativePreviewJobs } from "../src/ai-native/authoring/preview.jobs";
import { AiNativePreviewService, PreviewPinsRequired } from "../src/ai-native/authoring/preview.service";
import { AiNativeRegistrationService } from "../src/ai-native/authoring/registration.service";
import { AiNativeValidationService } from "../src/ai-native/authoring/validation.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { analysisLookupOver, analysisScaffold } from "../src/ai-native/drafts/analysis-origin";
import { declarationOf, parseAlphaContract, pinRequirements } from "../src/ai-native/drafts/contract-parse";
import * as draftsContract from "../src/ai-native/drafts/drafts.contract";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import type { AiNativeDraftAnalysisLookup, DraftAnalysisFacts } from "../src/ai-native/drafts/drafts.ports";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeProposalsService } from "../src/ai-native/drafts/proposals.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { newAiNativeId } from "../src/ai-native/ids";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeMarketBinding } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const DRAFT_SAMPLES = resolve(contractsRoot, "ai-native/drafts/samples");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string; parameters?: Array<{ $ref?: string; name?: string }> }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const WS = "ws_s11b1_a";
const OTHER_WS = "ws_s11b1_b";
const USER = "usr_s11b1_a";
const PEER = "usr_s11b1_peer";
const STRANGER = "usr_s11b1_b";
const SESSION = "ses_sbonesessionaaaaaaaa";
const TEMPLATE_ID = "sma-regime-example@1.0.0";
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
const actor = { actorUserId: USER, workspaceId: WS };
const peer = { actorUserId: PEER, workspaceId: WS };
const stranger = { actorUserId: STRANGER, workspaceId: OTHER_WS };
const PINS = { fast: 12, slow: 48, gate: { decimal: "0.003" }, notional: 1000 };
let keySeq = 0;
const key = () => `s11-b1-key-${String(++keySeq).padStart(6, "0")}`;

function portalUser(userId: string): PortalUser {
  const now = new Date(1_790_000_000_000);
  return { userId, username: userId, displayName: userId, role: "admin", status: "active", mustChangePassword: false, failedLoginCount: 0,
    lockedUntil: null, sessionVersion: 1, createdAt: now, updatedAt: now, disabledAt: null } as unknown as PortalUser;
}
const user = portalUser(USER);

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_600_000_000) {
    super();
  }
  override now(): number {
    this.t += 1;
    return this.t;
  }
}

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: Array<{ subject: string; job: Record<string, unknown> }> = [];
  available(): boolean {
    return true;
  }
  async publish(subject: string, job: unknown): Promise<void> {
    this.jobs.push({ subject, job: job as Record<string, unknown> });
  }
}

/** Upstream Import stub (no network, no research code): parse + gates with a scripted gate list and TTL. */
class FakeImports {
  gateRows: Array<{ n: number; name: string; state: string; message: string }> = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, name: `gate_${n}`, state: "PASS", message: "" }));
  ttlMs = 600_000;
  private hexOf = new Map<string, string>();
  constructor(private clock: ManualClock) {}
  async parse(_u: PortalUser, _scope: unknown, input: { expectedSourceDigest: string }) {
    const ref = `src_${input.expectedSourceDigest.slice(0, 12)}`;
    this.hexOf.set(ref, input.expectedSourceDigest);
    return { schema_version: "research.alpha-source.v1", source_file_ref: ref, source_digest: input.expectedSourceDigest, analysis_digest: "b".repeat(64),
      parse_ok: true, expires_at_utc_ms: this.clock.t + this.ttlMs, mirror: [] };
  }
  async gates(_u: PortalUser, _scope: unknown, ref: string) {
    return { schema_version: "research.alpha-import-gates.v1", gate_receipt_id: `gr_${ref.slice(4, 14)}`, source_file_ref: ref, source_digest: this.hexOf.get(ref)!,
      analysis_digest: "b".repeat(64), gates: this.gateRows, all_pass: this.gateRows.every((gate) => gate.state === "PASS"), expires_at_utc_ms: this.clock.t + this.ttlMs,
      static_scan_disclosure: "static scan only" };
  }
}

function fakeResearch() {
  return { async findImportedAlphaDigestClaim() { return null; }, async listImportedAlphaVersions() { return { rows: [], total: 0, hasMore: false }; } };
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
    AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2",
    ...overrides,
  });
}

function harness(options: { config?: Partial<Record<string, string>>; analyses?: AiNativeDraftAnalysisLookup | "REAL" | null } = {}) {
  const cfg = config(options.config);
  const clock = new ManualClock();
  const analysisStore = new AiNativeAnalysisMemoryStore();
  const draftsStore = new AiNativeDraftsMemoryStore();
  for (const [ws, member] of [[WS, USER], [WS, PEER], [OTHER_WS, STRANGER]] as const) {
    analysisStore.addMember(ws, member);
    draftsStore.addMember(ws, member);
  }
  analysisStore.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
  draftsStore.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const store = new AiNativeAuthoringMemoryStore(analysisStore, draftsStore);
  const sessions = new AiNativeMemoryStore();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(analysisStore, clock, cfg);
  const market = new AiNativeMarketContextService(analysisStore, clock, cfg, null, null);
  const ingest = new AiNativeAnalysisIngestService(analysisStore, governor, clock, cfg, wakeup);
  const transport = new RecordingTransport();
  const analyses = new AiNativeAnalysisService(analysisStore, sessions, market, governor, clock, cfg, wakeup, transport, fanout);
  const jobs = new AiNativePreviewJobs(store, market, clock);
  const outbox = new AiNativeAnalysisOutboxService(analysisStore, governor, market, transport, ingest, clock, cfg, new AiNativeAnalysisWakeup(), jobs);
  const previews = new AiNativePreviewService(store, market, governor, wakeup, transport, clock, cfg, null, analyses);
  const imports = new FakeImports(clock);
  const validations = new AiNativeValidationService(store, imports as never, fakeResearch() as never, previews, clock, cfg, null);
  const registrations = new AiNativeRegistrationService(store, imports as never, fakeResearch() as never, clock, cfg, null);
  const lookup = options.analyses === "REAL" ? analysisLookupOver(analyses) : options.analyses ?? null;
  const drafts = new AiNativeDraftsService(draftsStore, clock, cfg, new AiNativeDraftTemplates(), null, null, registrations, validations, previews, lookup);
  const proposals = new AiNativeProposalsService(draftsStore, clock, drafts);
  return { cfg, clock, analysisStore, draftsStore, store, market, ingest, transport, analyses, outbox, previews, imports, validations, registrations, drafts, proposals };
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
  return (await h.drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: TEMPLATE_ID }, session_id: SESSION, idempotency_key: key() })).draft;
}

async function save(h: Harness, draftId: string, base: string, text: string) {
  return (await h.drafts.saveRevision(actor, draftId, { expected_head_revision_id: base, source_text: text, idempotency_key: key() })).receipt.revision;
}

function previewRequest(draftId: string, revisionId: string, bindingRef: string, patch: Partial<authoringContract.AiNativePreviewCreateRequest> = {}): authoringContract.AiNativePreviewCreateRequest {
  return { draft_id: draftId, session_id: SESSION, target: { kind: "WORKSPACE_REVISION", revision_id: revisionId }, mode: "TARGET", pins: PINS,
    binding_ref: bindingRef, window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 }, idempotency_key: key(), ...patch };
}

function sampleResult(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/preview/samples", name), "utf8")) as Record<string, unknown>;
}

async function succeedNext(h: Harness): Promise<void> {
  const before = h.transport.jobs.length;
  await h.outbox.flush();
  expect(h.transport.jobs.length).toBe(before + 1);
  const job = h.transport.jobs.at(-1)!.job;
  const base = { schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token };
  await h.ingest.ingest({ ...base, status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null,
    coverage: null, episode_set: null, failure: null } as unknown as AiNativeAnalysisResultIngest);
  await h.ingest.ingest({ ...sampleResult("result.preview.target.succeeded.json"), ...base } as unknown as AiNativeAnalysisResultIngest);
}

function objectOf(schema: z.ZodTypeAny): z.AnyZodObject {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  if (!(current instanceof z.ZodObject)) throw new Error("not a zod object");
  return current;
}

const TEMPLATE_TEXT = readFileSync(resolve(contractsRoot, "ai-native/templates/sma_regime_example.py"), "utf8");

// ------------------------------------------------------------------ BR-59

describe("S11-B1 · BR-59 the static ALPHA_CONTRACT read and version_label", () => {
  it("reads the template's contract without running it: declared version, projection and AI-side spans", () => {
    const parse = parseAlphaContract(TEMPLATE_TEXT);
    expect(parse).toMatchObject({ state: "PARSED", reason_code: null, version_label: "1.0.0" });
    expect(parse.spans.contract).toEqual({ start_line: 3, end_line: 17 });
    expect(parse.spans.keys.parameter_space).toEqual({ start_line: 11, end_line: 16 });
    expect(parse.spans.parameters.gate).toEqual({ start_line: 14, end_line: 14 });
    expect(parse.spans.entrypoint?.start_line).toBe(TEMPLATE_TEXT.split("\n").findIndex((line) => line.startsWith("def generate_signals")) + 1);
    const declared = declarationOf(parse);
    expect(declared?.state).toBe("VALID");
    expect(declared?.declaration?.parameter_space.notional).toEqual({ kind: "fixed", value: 1000 });
    expect(declared?.declaration?.parameter_space.fast).toEqual({ kind: "int_range", low: 5, high: 20, step: 1 });
  });

  it("fails typed with the line, never evaluating names, calls, operators, sets, f-strings or odd numbers", () => {
    const cases: Array<[string, string, string]> = [
      ["x = 1\n", "NO_CONTRACT", "CONTRACT_NOT_DECLARED"],
      ["ALPHA_CONTRACT = {}\nALPHA_CONTRACT = {}\n", "PARSE_FAILED", "CONTRACT_AMBIGUOUS"],
      ["ALPHA_CONTRACT = __import__('os').system('echo hi')\n", "PARSE_FAILED", "CONTRACT_NOT_LITERAL"],
      ["ALPHA_CONTRACT = dict(version='1')\n", "PARSE_FAILED", "CONTRACT_NOT_LITERAL"],
      ["ALPHA_CONTRACT = {'version': '1' + '2'}\n", "PARSE_FAILED", "CONTRACT_NOT_LITERAL"],
      ["ALPHA_CONTRACT = {'a', 'b'}\n", "PARSE_FAILED", "CONTRACT_NOT_LITERAL"],
      ["ALPHA_CONTRACT = {'version': f'{x}'}\n", "PARSE_FAILED", "CONTRACT_STRING_UNSUPPORTED"],
      ["ALPHA_CONTRACT = {'warmup_bars': 0x10}\n", "PARSE_FAILED", "CONTRACT_NUMBER_UNSUPPORTED"],
      ["ALPHA_CONTRACT = [1, 2]\n", "PARSE_FAILED", "CONTRACT_NOT_A_DICT"],
      ["ALPHA_CONTRACT = {'version': '1.0.0',\n  'n': 10 ** 3}\n", "PARSE_FAILED", "CONTRACT_NOT_LITERAL"],
    ];
    for (const [text, state, reason] of cases) {
      const parse = parseAlphaContract(text);
      expect([parse.state, parse.reason_code], text).toEqual([state, reason]);
      if (state === "PARSE_FAILED") expect(parse.line, text).toBeGreaterThanOrEqual(1);
      expect(parse.version_label).toBeNull();
    }
    expect(parseAlphaContract("ALPHA_CONTRACT = {'version': '1.0.0',\n  'n': 10 ** 3}\n").line).toBe(2);
  });

  it("reads the Python literal forms JSON can hold: parentheses, tuples, comments, trailing commas, concatenation, escapes", () => {
    const parse = parseAlphaContract([
      "ALPHA_CONTRACT = (  # wrapped",
      "    {",
      "        \"version\": \"2.\" '1.0',  # concatenated",
      "        'timeframes': ('1h', '4h',),",
      "        r'raw': r'a\\b',",
      "        'esc': 'tab\\tx\\u00e9',",
      "        'flags': [True, False, None, -1.5e2, +3],",
      "    }",
      ")",
      "",
    ].join("\n"));
    expect(parse.state).toBe("PARSED");
    expect(parse.contract).toEqual({ version: "2.1.0", timeframes: ["1h", "4h"], raw: "a\\b", esc: "tab\txé", flags: [true, false, null, -150, 3] });
    expect(parse.version_label).toBe("2.1.0");
    expect(parse.spans.keys.flags).toEqual({ start_line: 7, end_line: 7 });
  });

  it("puts version_label and the parse state on every header (create, save, receipt, list) and never calls it a registered version", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    expect(draft.head).toMatchObject({ version_label: "1.0.0", contract_parse: { state: "PARSED", reason_code: null } });
    expect(draft.head.version_label).not.toMatch(/^av_/);
    const blank = (await h.drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: key() })).draft;
    expect(blank.head).toMatchObject({ version_label: null, contract_parse: { state: "NO_CONTRACT", reason_code: "CONTRACT_NOT_DECLARED" } });
    const broken = await save(h, blank.draft_id, blank.head.revision_id, "ALPHA_CONTRACT = build()\n");
    expect(broken).toMatchObject({ version_label: null, contract_parse: { state: "PARSE_FAILED", reason_code: "CONTRACT_NOT_LITERAL" } });
    const page = await h.drafts.list(actor, {});
    expect(page.items.find((item) => item.draft_id === draft.draft_id)?.head.version_label).toBe("1.0.0");
    const revisions = await h.drafts.revisions(actor, blank.draft_id, undefined);
    expect(revisions.items.map((item) => item.contract_parse?.state)).toEqual(["PARSE_FAILED", "NO_CONTRACT"]);
    for (const value of [draft, blank, page]) expect(draftsContract.AiNativeDraftSchema.safeParse(value).success || draftsContract.AiNativeDraftListPageSchema.safeParse(value).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeDraft").assert(draft);
    openApiValidator(DOCUMENT, "AiNativeDraftRevisionHeader").assert(broken);
  });

  it("reads a head stored before migration 159 from its bytes on get, answers NOT_PARSED where no bytes are read, and replays an S4 receipt", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    // A pre-159 row: no contract_summary on the stored revision.
    for (const row of h.draftsStore.state.revisions) delete (row as { contract_summary?: unknown }).contract_summary;
    const listed = (await h.drafts.list(actor, {})).items.find((item) => item.draft_id === draft.draft_id)!;
    expect(listed.head).toMatchObject({ version_label: null, contract_parse: { state: "NOT_PARSED", reason_code: "CONTRACT_NOT_PARSED" } });
    expect((await h.drafts.get(actor, draft.draft_id)).head).toMatchObject({ version_label: "1.0.0", contract_parse: { state: "PARSED" } });
    expect((await h.drafts.revision(actor, draft.draft_id, draft.head.revision_id)).version_label).toBe("1.0.0");
    // An S4 receipt (no S11 field) is still a valid stored response.
    const { version_label: _label, contract_parse: _parse, ...s4Head } = draft.head;
    expect(draftsContract.AiNativeDraftSchema.safeParse({ ...draft, head: s4Head }).success).toBe(true);
    expect(draftsContract.AiNativeDraftWriteReceiptSchema.safeParse({ draft_id: draft.draft_id, revision: s4Head, replayed: false }).success).toBe(true);
  });
});

// ------------------------------------------------------------------ BR-60

describe("S11-B1 · BR-60 per-revision contract read, value sources and required pins", () => {
  it("keeps fixed / default / suggested / user-selected apart and never invents a default for a range", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const before = await h.drafts.contract(actor, draft.draft_id, draft.head.revision_id);
    expect(before).toMatchObject({ parse: { state: "PARSED" }, version_label: "1.0.0", pins_source: "PREVIEWS", spans: { located_by: "AI_NATIVE_PARSE" },
      declaration: { state: "VALID", entrypoint: "generate_signals", timeframes: ["1h", "4h", "1d"], required_columns: ["close"], warmup_bars: 96, seed_required: false } });
    expect(before.required_pins).toEqual(["fast", "gate", "notional", "slow"]);
    const by = Object.fromEntries(before.parameters.map((row) => [row.name, row]));
    expect(by.notional).toMatchObject({ role: "FIXED", fixed: { value: 1000 }, default: { state: "NOT_DECLARED" }, suggested: null, user_selected: null });
    for (const name of ["fast", "slow", "gate"]) expect(by[name], name).toMatchObject({ role: "RANGE", fixed: null, default: { state: "NOT_DECLARED" }, user_selected: null });
    expect(by.gate!.span).toEqual({ start_line: 14, end_line: 14 });
    openApiValidator(DOCUMENT, "AiNativeDraftRevisionContract").assert(before);

    await h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    await h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref, { pins: { ...PINS, fast: 8 } }), { origin: "AGENT", taskId: null });
    const after = await h.drafts.contract(actor, draft.draft_id, draft.head.revision_id);
    const pinned = Object.fromEntries(after.parameters.map((row) => [row.name, row]));
    expect(pinned.fast!.user_selected?.value).toBe(12);
    expect(pinned.fast!.suggested?.value).toBe(8);
    expect(pinned.gate!.user_selected?.value).toEqual({ decimal: "0.003" });
    expect(after.etag).not.toBe(before.etag);
    // Another revision's bytes carry no pins of this one.
    const next = await save(h, draft.draft_id, draft.head.revision_id, TEMPLATE_TEXT.replace("\"version\": \"1.0.0\"", "\"version\": \"1.1.0\""));
    const other = await h.drafts.contract(actor, draft.draft_id, next.revision_id);
    expect(other.version_label).toBe("1.1.0");
    expect(other.parameters.every((row) => row.user_selected === null && row.suggested === null)).toBe(true);
    // Members read; others get the neutral 404.
    expect((await h.drafts.contract(peer, draft.draft_id, draft.head.revision_id)).draft_id).toBe(draft.draft_id);
    expect((await rejection(h.drafts.contract(stranger, draft.draft_id, draft.head.revision_id))).status).toBe(404);
  });

  it("answers a source without a readable contract with its typed parse state and no required pins", async () => {
    const h = harness({ config: { FEATURE_AI_NATIVE_PREVIEW: "false" } });
    const blank = (await h.drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: key() })).draft;
    const read = await h.drafts.contract(actor, blank.draft_id, blank.head.revision_id);
    expect(read).toMatchObject({ parse: { state: "NO_CONTRACT", reason_code: "CONTRACT_NOT_DECLARED" }, declaration: null, parameters: [], required_pins: [], pins_source: "NOT_READ" });
    const invalid = await save(h, blank.draft_id, blank.head.revision_id, "ALPHA_CONTRACT = {'version': '1.0.0', 'parameter_space': {'x': {'kind': 'int_range', 'low': 1, 'high': 9, 'step': 1, 'default': 5}}}\n");
    const projected = await h.drafts.contract(actor, blank.draft_id, invalid.revision_id);
    expect(projected.declaration).toMatchObject({ state: "INVALID" });
    expect(projected.parameters).toEqual([]);
  });

  it("S12-P16 (F29): a causal task's preview past the binding cutoff is refused before anything is read or queued, both windows; inside it, a USER preview and a retrospective session run", async () => {
    const h = harness({ config: { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } });
    const cutoff = START + 24 * 3_600_000;
    const { binding } = await h.market.resolve(actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END },
      cutoff_utc_ms: cutoff, idempotency_key: key() }, null);
    const draft = await templateDraft(h);
    const authoring = { origin: "AGENT" as const, taskId: null, taskKind: "AUTHORING" as const };
    const request = (patch: Partial<authoringContract.AiNativePreviewCreateRequest> = {}) => previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref, patch);
    const queued = () => h.analysisStore.state.outbox.length;
    const before = queued();
    expect(await rejection(h.previews.create(actor, request(), authoring))).toMatchObject({ code: "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED", status: 409 });
    expect(await rejection(h.previews.create(actor, request({ window: { cursor_from: null, max_bars: 24, lead_in_bars: 0 }, second_window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 } }), authoring)))
      .toMatchObject({ code: "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED" });
    expect(queued()).toBe(before);
    await expect(h.previews.create(actor, request({ window: { cursor_from: null, max_bars: 24, lead_in_bars: 0 } }), authoring)).resolves.toMatchObject({ replayed: false });
    await expect(h.previews.create(actor, request(), { origin: "USER", taskId: null })).resolves.toMatchObject({ replayed: false });
  });

  it("refuses a preview that misses a declared pin or moves a fixed one, typed, before anything is queued (route, E2 and the agent tool)", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const empty = await rejection(h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref, { pins: {} }), { origin: "USER", taskId: null }));
    expect(empty).toBeInstanceOf(PreviewPinsRequired);
    expect([empty.code, empty.status]).toEqual(["AI_NATIVE_PREVIEW_PINS_REQUIRED", 422]);
    expect(authoringErrorDetails(empty)).toEqual({ pins_role: "CANDIDATE", missing_pins: ["fast", "gate", "notional", "slow"], fixed_mismatch: [], fixed_pins: { notional: 1000 } });
    const moved = await rejection(h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref, { pins: { ...PINS, notional: 5 } }), { origin: "USER", taskId: null }));
    expect([moved.code, authoringErrorDetails(moved)?.fixed_mismatch]).toEqual(["PREVIEW_PINS_INVALID", ["notional"]]);
    const e2 = await rejection(h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest,
      e2: [{ mode: "OVERLAP", pins: {}, binding_ref: binding.binding_ref, window: { cursor_from: null, max_bars: 24, lead_in_bars: 0 }, second_window: { cursor_from: null, max_bars: 24, lead_in_bars: 0 } }],
      idempotency_key: key() }, "req"));
    expect(e2.code).toBe("AI_NATIVE_PREVIEW_PINS_REQUIRED");
    const executor = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_AUTHORING_TOOL_SERVICES ? ({ previews: h.previews, validations: h.validations } as T) : null) });
    const context: ToolExecutionContext = { contextRevision: 1, manifest: {} as never, actorUserId: USER, workspaceId: WS, nowUtcMs: 1_790_700_000_000, sessionId: SESSION,
      attemptId: "att_abcdefghijklmnopqrst", toolCallId: "tc_s11b1pins",
      pinnedRefs: [{ ref_kind: "DRAFT", ref: draft.draft_id }, { ref_kind: "MARKET", ref: binding.binding_ref }] as AiNativeContextRef[] };
    await expect(executor.execute("preview.request", { draft_id: draft.draft_id, target: { kind: "WORKSPACE_REVISION", revision_id: draft.head.revision_id }, mode: "TARGET", pins: {},
      binding_ref: binding.binding_ref, window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 } }, context)).rejects.toMatchObject({ failureCode: "AI_NATIVE_PREVIEW_PINS_REQUIRED" });
    expect(h.store.state.previews).toHaveLength(0);
    expect(h.transport.jobs).toHaveLength(0);
    // The full pins pass the new rule (the S4 path is unchanged).
    expect((await h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null })).preview.status).toBe("QUEUED");
  });

  it("leaves the loader the authority when the contract does not read statically (no refusal from the parse)", () => {
    expect(pinRequirements(declarationOf(parseAlphaContract("ALPHA_CONTRACT = make()\n")), {})).toBeNull();
    expect(pinRequirements(declarationOf(parseAlphaContract("x = 1\n")), {})).toBeNull();
    expect(pinRequirements(declarationOf(parseAlphaContract(TEMPLATE_TEXT)), PINS)).toEqual({ missing: [], fixedMismatch: [], fixed: { notional: 1000 } });
  });
});

// ------------------------------------------------------------------ BR-61

describe("S11-B1 · BR-61 the latest validation of a revision survives a reload, bound to its bytes", () => {
  it("reads FAIL and EXPIRED again, and never shows a record on older bytes as the new source's", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    const none = await h.validations.latestForRevision(actor, draft.draft_id, null);
    expect(none).toMatchObject({ revision_id: draft.head.revision_id, axis: "NOT_CHECKED", validation: null, other_bytes: null });
    h.imports.gateRows = h.imports.gateRows.map((gate) => (gate.n === 2 ? { ...gate, state: "FAIL", message: "entrypoint is not a restricted definition" } : gate));
    const { validation } = await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest,
      idempotency_key: key() }, "req");
    expect(validation.outcome).toBe("FAIL");
    // A reload: a fresh read with nothing held in the browser.
    const failed = await h.validations.latestForRevision(actor, draft.draft_id, draft.head.revision_id);
    expect(failed).toMatchObject({ axis: "FAIL", validation: { validation_id: validation.validation_id, outcome: "FAIL", expired: false } });
    openApiValidator(DOCUMENT, "AiNativeValidationLatest").assert(failed);
    h.clock.t += 700_000;
    const expired = await h.validations.latestForRevision(actor, draft.draft_id, null);
    expect(expired).toMatchObject({ axis: "EXPIRED", validation: { validation_id: validation.validation_id, expired: true } });
    expect(expired.etag).not.toBe(failed.etag);
    // New bytes: the head's read names the old record as other bytes only (STALE).
    const next = await save(h, draft.draft_id, draft.head.revision_id, `${TEMPLATE_TEXT}\n# edited\n`);
    const stale = await h.validations.latestForRevision(actor, draft.draft_id, null);
    expect(stale).toMatchObject({ revision_id: next.revision_id, source_digest: next.source_digest, axis: "STALE", validation: null,
      other_bytes: { validation_id: validation.validation_id, revision_id: draft.head.revision_id, source_digest: draft.head.source_digest, outcome: "FAIL" } });
    expect(authoringContract.AiNativeValidationLatestSchema.safeParse({ ...stale, validation }).success).toBe(false);
    // The old revision still reads its own record.
    expect((await h.validations.latestForRevision(actor, draft.draft_id, draft.head.revision_id)).validation?.validation_id).toBe(validation.validation_id);
    expect((await rejection(h.validations.latestForRevision(stranger, draft.draft_id, null))).status).toBe(404);
    expect((await rejection(h.validations.latestForRevision(actor, draft.draft_id, newAiNativeId("dr")))).status).toBe(404);
  });
});

// ------------------------------------------------------------------ BR-115

function facts(patch: Partial<DraftAnalysisFacts> = {}): DraftAnalysisFacts {
  return {
    analysis_id: newAiNativeId("an"), session_id: SESSION, kind: "FORMULA", definition_version: "formula.v1", question: "Does the spread\nmean revert?",
    spec_digest: `sha256:${"1".repeat(64)}`, code_digest: `sha256:${"2".repeat(64)}`, code_rendered: "{\"definition_version\":\"formula.v1\",\"kind\":\"FORMULA\",\"parameters\":{}}",
    definition_json: "{}", binding_ref: null, attempt: { attempt_id: newAiNativeId("ana"), ordinal: 1, status: "SUCCEEDED" }, artifacts: [], ...patch,
  };
}

describe("S11-B1 · BR-115 a draft from an analysis attempt (Path B)", () => {
  it("starts a draft from a real in-process EPISODES attempt: ANALYSIS origin, source mapping, scaffold citing the definition, reloadable", async () => {
    const h = harness({ analyses: "REAL" });
    const binding = await bind(h);
    const set = await h.analyses.episodes(actor, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({
      predicate: { feature: "body_ratio", op: ">", value: "0.8" }, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, session_id: SESSION, idempotency_key: key() }),
    { origin: "USER", taskId: null, taskKind: null });
    const analysis = await h.analyses.get(actor, set.analysis_id!);
    expect(analysis.status).toBe("SUCCEEDED");
    const request = { origin: { kind: "ANALYSIS" as const, analysis_id: analysis.analysis_id, attempt_ordinal: 1 }, session_id: SESSION, idempotency_key: key() };
    const { draft, replayed } = await h.drafts.create(actor, request);
    expect(replayed).toBe(false);
    expect(draft.origin).toMatchObject({ kind: "ANALYSIS", analysis_id: analysis.analysis_id, attempt_ordinal: 1, attempt_id: analysis.attempts[0]!.attempt_id,
      analysis_kind: "EPISODES", spec_digest: analysis.spec_digest, code_digest: analysis.code.digest });
    const revision = await h.drafts.revision(actor, draft.draft_id, draft.head.revision_id);
    const lines = revision.source_text.split("\n");
    const map = (draft.origin as { source_map: { definition: { start_line: number; end_line: number } } }).source_map.definition;
    expect(lines[map.start_line - 1]).toBe(`# ${analysis.code.rendered}`);
    expect(revision.source_text).toContain(`# code digest: ${analysis.code.digest}`);
    expect(revision.source_text).not.toMatch(/ALPHA_CONTRACT\s*=|def generate_signals/);
    expect(draft.head).toMatchObject({ contract_parse: { state: "NO_CONTRACT" }, version_label: null });
    openApiValidator(DOCUMENT, "AiNativeDraft").assert(draft);
    // Reload: the draft reads back the same origin; the same key replays without a new read.
    expect((await h.drafts.get(actor, draft.draft_id)).origin).toEqual(draft.origin);
    const again = await h.drafts.create(actor, request);
    expect([again.replayed, again.draft.draft_id]).toEqual([true, draft.draft_id]);
  });

  it("refuses a foreign, unknown, preview-row or non-terminal attempt, an unbound port and the analysis flag off; nothing is created", async () => {
    const real = harness({ analyses: "REAL" });
    expect((await rejection(real.drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: newAiNativeId("an"), attempt_ordinal: 1 }, idempotency_key: key() }))).code)
      .toBe("DRAFT_ORIGIN_NOT_READABLE");
    const binding = await bind(real);
    const set = await real.analyses.episodes(actor, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({
      predicate: { feature: "body_ratio", op: ">", value: "0.8" }, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, session_id: SESSION, idempotency_key: key() }),
    { origin: "USER", taskId: null, taskKind: null });
    for (const [who, ordinal] of [[peer, 1], [actor, 2]] as const) {
      expect((await rejection(real.drafts.create(who, { origin: { kind: "ANALYSIS", analysis_id: set.analysis_id!, attempt_ordinal: ordinal }, idempotency_key: key() }))).code)
        .toBe("DRAFT_ORIGIN_NOT_READABLE");
    }
    // A preview's internal analysis row is never an origin (the S3 read refuses it).
    const draft = await templateDraft(real);
    const { preview } = await real.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    expect((await rejection(real.drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: preview.analysis_id!, attempt_ordinal: 1 }, idempotency_key: key() }))).code)
      .toBe("DRAFT_ORIGIN_NOT_READABLE");
    const queued = harness({ analyses: { attempt: async () => facts({ attempt: { attempt_id: newAiNativeId("ana"), ordinal: 1, status: "RUNNING" } }) } });
    const running = await rejection(queued.drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: newAiNativeId("an"), attempt_ordinal: 1 }, idempotency_key: key() }));
    expect([running.code, running.status]).toEqual(["AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE", 409]);
    const unbound = harness({ analyses: null });
    expect((await rejection(unbound.drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: newAiNativeId("an"), attempt_ordinal: 1 }, idempotency_key: key() }))).code)
      .toBe("DRAFT_ORIGIN_NOT_READABLE");
    let read = 0;
    const off = harness({ config: { FEATURE_AI_NATIVE_ANALYSIS: "false" }, analyses: { attempt: async () => { read += 1; return facts(); } } });
    const refused = await rejection(off.drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: newAiNativeId("an"), attempt_ordinal: 1 }, idempotency_key: key() }));
    expect([refused.code, refused.status, read]).toEqual(["AI_NATIVE_ANALYSIS_NOT_ENABLED", 404, 0]);
    for (const h of [queued, unbound, off]) expect(h.draftsStore.state.drafts).toHaveLength(0);
    expect(real.draftsStore.state.drafts).toHaveLength(1);
  });

  it("renders a comment-safe scaffold whose mapped line is the definition verbatim", () => {
    const cited = facts({ question: "Line one\r\nline two" });
    const scaffold = analysisScaffold(cited);
    const lines = scaffold.text.split("\n");
    expect(lines[scaffold.definition.start_line - 1]).toBe(`# ${cited.code_rendered}`);
    expect(lines.find((line) => line.startsWith("# question:"))).toBe("# question: Line one line two");
    expect(parseAlphaContract(scaffold.text).state).toBe("NO_CONTRACT");
    expect(scaffold.text.endsWith("\n")).toBe(true);
  });
});

// ------------------------------------------------------------------ BR-49

describe("S11-B1 · BR-49 the session-less cold-entry affordances", () => {
  it("offers Import source (navigation.resolve → alpha_import) and drafts.create to a member without any session; a non-member gets the neutral 404", async () => {
    const h = harness();
    const entry = await h.drafts.coldEntry(actor);
    expect(entry.available_actions.map((row) => [row.action_id, row.enabled, row.navigation_target?.target_key ?? null, row.context_revision]))
      .toEqual([["navigation.resolve", true, "alpha_import", 0], ["drafts.create", true, null, 0]]);
    for (const row of entry.available_actions) expect(contract.AiNativeActionAffordanceSchema.safeParse(row).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeDraftColdEntry").assert(entry);
    expect((await h.drafts.coldEntry(actor)).etag).toBe(entry.etag);
    const refused = await rejection(h.drafts.coldEntry({ actorUserId: STRANGER, workspaceId: WS }));
    expect([refused.code, refused.status]).toEqual(["DRAFT_NOT_READABLE", 404]);
  });
});

// ------------------------------------------------------------------ F7-03, F7-22, F7-18

describe("S11-B1 · F7-03 agent prerequisites, F7-22 preview after Apply, F7-18 AI-side spans", () => {
  it("gives the agent path the snapshot's own Check / Register gates through the gateway tool, read only", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    const executor = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_AUTHORING_TOOL_SERVICES ? ({ previews: h.previews, validations: h.validations } as T) : null) });
    const context: ToolExecutionContext = { contextRevision: 1, manifest: {} as never, actorUserId: USER, workspaceId: WS, nowUtcMs: 1_790_700_000_000, sessionId: SESSION,
      pinnedRefs: [{ ref_kind: "DRAFT", ref: draft.draft_id }] as AiNativeContextRef[] };
    const before = await executor.execute("authoring.read_validation", { draft_id: draft.draft_id }, context);
    const doc = JSON.parse(before.content) as { prerequisites: { performed_by: string; check_candidate: { enabled: boolean }; register_draft: { enabled: boolean; reason_code: string } } };
    expect(doc.prerequisites).toMatchObject({ performed_by: "USER", check_candidate: { enabled: true }, register_draft: { enabled: false, reason_code: "AI_NATIVE_REASON_VALIDATION_REQUIRED" } });
    await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() }, "req");
    const prerequisites = await h.validations.prerequisites(actor, draft.draft_id);
    const facts = await h.validations.headFacts(actor, { draft_id: draft.draft_id, source_digest: draft.head.source_digest });
    const snapshotRows = authoringAffordances({ contextRevision: 0, previewEnabled: false, authoringEnabled: true, mode: null, marketPinned: false, chartCurrentPreviewId: null,
      draft: { draft_id: draft.draft_id, head_revision_id: draft.head.revision_id, head_digest: draft.head.source_digest, owned: true, registered_alpha_version_id: null },
      validation: { axis: facts.axis, validation_id: facts.record!.validation_id, gate_receipt_id: facts.record!.gate_receipt_id, statement: facts.record!.statement } });
    expect([prerequisites.check, prerequisites.register]).toEqual(snapshotRows);
    expect(prerequisites.register).toMatchObject({ enabled: true, target_ref: facts.record!.validation_id });
    // A peer (not the owner) reads the same record but may not register.
    expect((await h.validations.prerequisites(peer, draft.draft_id)).register).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION" });
    const after = await executor.execute("authoring.read_validation", { draft_id: draft.draft_id }, context);
    expect(after.content).toContain("\"register_draft\":{\"enabled\":true");
    expect(h.store.state.registrations).toHaveLength(0);
  });

  it("decides F7-22: a preview asked right after Apply reuses the proposal's preview (same bytes and binding), with nothing new queued", async () => {
    const h = harness();
    const binding = await bind(h);
    const draft = await templateDraft(h);
    const edits = [{ start_line: 1, end_line: 1, replacement: "\"\"\"Edited docstring.\"\"\"\n" }];
    const { proposal } = await h.proposals.propose(actor, { sessionId: SESSION, taskId: null, turnId: null },
      { draft_id: draft.draft_id, base_revision_id: draft.head.revision_id, edits, summary: { title: "Docstring", adds: [], keeps: [] } });
    const onProposal = await h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref,
      { target: { kind: "PROPOSAL", proposal_id: proposal.proposal_id } }), { origin: "USER", taskId: null });
    await succeedNext(h);
    const { receipt } = await h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: draft.head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() });
    const jobs = h.transport.jobs.length;
    const { preview } = await h.previews.create(actor, previewRequest(draft.draft_id, receipt.revision.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    expect(preview).toMatchObject({ reused_from_preview_id: onProposal.preview.preview_id, status: "SUCCEEDED", current: true, analysis_id: null });
    expect(preview.source_digest).toBe(onProposal.preview.source_digest);
    await h.outbox.flush();
    expect(h.transport.jobs.length).toBe(jobs);
  });

  it("locates FAIL-gate lines by the AI Native parse only and says so (the analyser span stays a producer proposal)", async () => {
    const h = harness();
    const draft = await templateDraft(h);
    const read = await h.drafts.contract(actor, draft.draft_id, draft.head.revision_id);
    expect(read.spans).toMatchObject({ located_by: "AI_NATIVE_PARSE", contract: { start_line: 3, end_line: 17 }, keys: { determinism: { start_line: 10, end_line: 10 } } });
    expect(read.spans.entrypoint).not.toBeNull();
  });
});

// ------------------------------------------------------------------ contract

describe("S11-B1 · OpenAPI agreement and flag gates of the three new routes", () => {
  it("publishes the new components key for key and the three operations (GETs without CSRF)", () => {
    const pairs: Array<[string, z.ZodTypeAny]> = [
      ["AiNativeDraftRevisionHeader", draftsContract.AiNativeDraftRevisionHeaderSchema],
      ["AiNativeDraftRevisionContract", draftsContract.AiNativeDraftRevisionContractSchema],
      ["AiNativeDraftContractParameter", draftsContract.AiNativeDraftContractParameterSchema],
      ["AiNativeDraftColdEntry", draftsContract.AiNativeDraftColdEntrySchema],
      ["AiNativeValidationLatest", authoringContract.AiNativeValidationLatestSchema],
    ];
    for (const [component, schema] of pairs) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document!.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(document!.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, field]) => !field.isOptional()).map(([name]) => name).sort());
    }
    expect(openapi.components.schemas.AiNativeErrorCode!.enum).toEqual([...contract.AI_NATIVE_ERROR_CODES]);
    const ops: Array<[string, string, string]> = [
      ["/api/v1/quantbt/ai-native/drafts/cold-entry", "get", "aiNativeDraftColdEntryGetV1"],
      ["/api/v1/quantbt/ai-native/drafts/{draftId}/revisions/{revisionId}/contract", "get", "aiNativeDraftRevisionContractGetV1"],
      ["/api/v1/quantbt/ai-native/authoring/validations", "get", "aiNativeAuthoringValidationLatestGetV1"],
    ];
    for (const [path, method, id] of ops) {
      expect(openapi.paths[path]?.[method]?.operationId, path).toBe(id);
      expect((openapi.paths[path]![method]!.parameters ?? []).some((parameter) => parameter.$ref === "#/components/parameters/PortalCsrf"), path).toBe(false);
    }
    for (const kind of ["ANALYSIS"]) expect(draftsContract.AiNativeDraftOriginKindSchema.options).toContain(kind);
    openApiValidator(DOCUMENT, "AiNativeDraftOriginRequest").assert({ kind: "ANALYSIS", analysis_id: newAiNativeId("an"), attempt_ordinal: 1 });
    expect(openApiValidator(DOCUMENT, "AiNativeDraftOriginRequest").check({ kind: "ANALYSIS", analysis_id: newAiNativeId("an") })).toBe(false);
  });

  describe("routes", () => {
    let apps: Array<{ close(): Promise<void> }> = [];
    async function boot(flags: Record<string, string>) {
      const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags } as Record<string, string>);
      const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
      const app = await createControlApiApp(cfg, pool);
      apps.push({ close: async () => { await app.close(); await pool.end(); } });
      return app;
    }
    beforeAll(() => {
      apps = [];
    });
    afterAll(async () => {
      for (const app of apps) await app.close();
    });

    it("answer 404 with their flag off before the session guard, and 401 past the flags without a Portal session", async () => {
      const off = await boot({ FEATURE_AI_NATIVE_DRAFTS: "false", FEATURE_AI_NATIVE_AUTHORING: "false" });
      const on = await boot({ FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_AUTHORING: "true" });
      const cases: Array<[string, string]> = [
        ["/api/v1/quantbt/ai-native/drafts/cold-entry", "AI_NATIVE_DRAFTS_NOT_ENABLED"],
        ["/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/revisions/dr_aaaaaaaaaaaaaaaaaaaa/contract", "AI_NATIVE_DRAFTS_NOT_ENABLED"],
        ["/api/v1/quantbt/ai-native/authoring/validations?draft_id=dft_aaaaaaaaaaaaaaaaaaaa", "AI_NATIVE_AUTHORING_NOT_ENABLED"],
      ];
      for (const [url, code] of cases) {
        const closed = await off.inject({ method: "GET", url });
        expect([closed.statusCode, (closed.json() as { error: { code: string } }).error.code], url).toEqual([404, code]);
        expect((await on.inject({ method: "GET", url })).statusCode, url).toBe(401);
      }
    });
  });
});

// ================================================================ samples

describe("S11-B1 · samples: the published reads validate against zod and the OpenAPI document", () => {
  it("gives the same verdict as the OpenAPI document on every S11-B1 sample", () => {
    const samples: Record<string, [string, z.ZodTypeAny]> = {
      "draft-revision-contract.template.json": ["AiNativeDraftRevisionContract", draftsContract.AiNativeDraftRevisionContractSchema],
      "draft-revision-contract.no-contract.json": ["AiNativeDraftRevisionContract", draftsContract.AiNativeDraftRevisionContractSchema],
      "draft-cold-entry.json": ["AiNativeDraftColdEntry", draftsContract.AiNativeDraftColdEntrySchema],
      "validation-latest.fail.json": ["AiNativeValidationLatest", authoringContract.AiNativeValidationLatestSchema],
      "validation-latest.stale.json": ["AiNativeValidationLatest", authoringContract.AiNativeValidationLatestSchema],
      "draft.analysis-origin.json": ["AiNativeDraft", draftsContract.AiNativeDraftSchema],
    };
    for (const [file, [component, schema]] of Object.entries(samples)) {
      const body = JSON.parse(readFileSync(join(DRAFT_SAMPLES, file), "utf8")) as unknown;
      const parsed = schema.safeParse(body);
      expect(parsed.success, `${file}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
      openApiValidator(DOCUMENT, component).assert(body);
    }
  });
});

/** Writes the S11-B1 samples from the real services (run once with S11_B1_WRITE_SAMPLES=1; the default lane only reads them). */
describe.skipIf(process.env.S11_B1_WRITE_SAMPLES !== "1")("S11-B1 · sample writer", () => {
  it("writes the contract reads, the cold entry, two latest-validation reads and an ANALYSIS-origin draft", async () => {
    mkdirSync(DRAFT_SAMPLES, { recursive: true });
    const write = (name: string, body: unknown) => writeFileSync(join(DRAFT_SAMPLES, name), `${JSON.stringify(body, null, 2)}\n`);
    const h = harness({ analyses: "REAL" });
    const binding = await bind(h);
    const draft = await templateDraft(h);
    await h.previews.create(actor, previewRequest(draft.draft_id, draft.head.revision_id, binding.binding_ref), { origin: "USER", taskId: null });
    write("draft-revision-contract.template.json", await h.drafts.contract(actor, draft.draft_id, draft.head.revision_id));
    const blank = (await h.drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: key() })).draft;
    write("draft-revision-contract.no-contract.json", await h.drafts.contract(actor, blank.draft_id, blank.head.revision_id));
    write("draft-cold-entry.json", await h.drafts.coldEntry(actor));
    h.imports.gateRows = h.imports.gateRows.map((gate) => (gate.n === 2 ? { ...gate, state: "FAIL", message: "entrypoint is not a restricted definition" } : gate));
    await h.validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() }, "req");
    write("validation-latest.fail.json", await h.validations.latestForRevision(actor, draft.draft_id, null));
    await save(h, draft.draft_id, draft.head.revision_id, `${TEMPLATE_TEXT}\n# edited\n`);
    write("validation-latest.stale.json", await h.validations.latestForRevision(actor, draft.draft_id, null));
    const set = await h.analyses.episodes(actor, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({
      predicate: { feature: "body_ratio", op: ">", value: "0.8" }, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, session_id: SESSION, idempotency_key: key() }),
    { origin: "USER", taskId: null, taskKind: null });
    write("draft.analysis-origin.json", (await h.drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: set.analysis_id!, attempt_ordinal: 1 }, session_id: SESSION, idempotency_key: key() })).draft);
  });
});
