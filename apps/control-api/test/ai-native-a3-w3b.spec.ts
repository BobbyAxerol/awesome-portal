/**
 * A3-W3B · scripted provider paths on the in-process cell (memory stores), lane
 * A (scripted model through the real gateway) + D (real services and stores).
 *
 * - QF-GW-26: `scenario:bars_tools only=preview` reads the pinned revision with
 *   `draft.read` (as a model would: the bytes come through the gateway), takes
 *   the pins its ALPHA_CONTRACT declares and sends them with `preview.request`;
 *   the call SUCCEEDS, a preview row exists and the card is the preview receipt
 *   of a PREVIEW_CANDIDATE call.
 * - QF-SH-32: `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE` registers a second
 *   scripted TEST_ADAPTER profile with its own capability entry (default off);
 *   with it on, `provider.select` is enabled and the next attempt binds the
 *   chosen profile.
 * - QF-SH-33 / QF-SH-34: `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY`, an egress
 *   policy that only narrows the TEST_ADAPTER (one class CONSENT_REQUIRED), is
 *   accepted at boot (AI_NATIVE_EGRESS_POLICY stays refused next to the test
 *   adapter, S12-P3); the turn waits for the
 *   person's consent, Allow writes the consent row and the retried turn is
 *   admitted; Revoke makes the class missing again and the next turn asks
 *   again.
 *
 * Nothing here says how a real model would choose actions (A2 §12.1).
 */

import { afterEach, describe, expect, it } from "vitest";

import { loadConfig } from "../src/config";
import { AI_NATIVE_TOOL_CATALOG } from "../src/ai-native/gateway/policy";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import type { AiNativeEvent } from "../src/ai-native/session.contract";
import { createScriptedTestAdapter, TEST_ADAPTER_SCENARIOS, TEST_ADAPTER_SECOND_PROFILE_REF, type ScenarioStepInput } from "../src/ai-native/provider-test-adapter";
import { CONSENT_POLICY } from "./ai-native-a3-w3b.fixtures";
import { bootP3Cell, eventsOf, p3Actor, type P3Actor, type P3Cell, type P3CellOptions } from "./ai-native-s12-p3.harness";

const WS = "ws_a3w3b";
const A = p3Actor("a3w3ba", WS);
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
const PREVIEW_FLAGS = { FEATURE_AI_NATIVE_PREVIEW: "true" };

const cells: P3Cell[] = [];
async function boot(options: Partial<P3CellOptions> = {}): Promise<P3Cell> {
  const cell = await bootP3Cell({ actors: [A], ...options });
  cells.push(cell);
  return cell;
}
afterEach(async () => {
  while (cells.length > 0) await cells.pop()!.close();
});

function tools(events: AiNativeEvent[], name?: string): Array<Record<string, unknown>> {
  return eventsOf(events, "tool.call.completed").map((event) => event.payload as Record<string, unknown>).filter((payload) => name === undefined || payload.name === name);
}

async function turn(cell: P3Cell, actor: P3Actor, sessionId: string, text: string, options: { mode?: "ASK" | "BUILD"; action?: string } = {}) {
  const before = (await cell.activity(actor, sessionId)).at(-1)?.sequence ?? 0;
  const sent = await cell.send(actor, sessionId, text, options);
  expect(sent.status, sent.body.slice(0, 300)).toBe(202);
  await cell.drain();
  const receipt = sent.json<{ turn: { turn_id: string }; attempt: { attempt_id: string; turn_id: string }; task: { task_id: string } }>();
  return { receipt, events: await cell.activity(actor, sessionId, before) };
}

async function templateDraft(cell: P3Cell, sessionId: string) {
  const made = await cell.call(A, "POST", "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: cell.key("draft") });
  expect(made.status, made.body.slice(0, 300)).toBe(201);
  return made.json<{ draft_id: string; head: { revision_id: string } }>();
}

async function fixtureBinding(cell: P3Cell): Promise<string> {
  const bound = await cell.call(A, "POST", "/market-context/resolve", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: cell.key("mkt") });
  expect(bound.status, bound.body.slice(0, 300)).toBeLessThan(300);
  const body = bound.json<{ binding?: { binding_ref: string }; binding_ref?: string }>();
  return (body.binding ?? body as { binding_ref: string }).binding_ref;
}

// ====================================================================== QF-GW-26

describe("QF-GW-26 · preview.request from the scripted adapter carries the declared pins", () => {
  it("draft.read of the pinned revision, then preview.request with the pins its ALPHA_CONTRACT declares: SUCCEEDED, a preview row, a PREVIEW_RECEIPT card", async () => {
    const cell = await boot({ flags: PREVIEW_FLAGS });
    const session = await cell.openSession(A, "BUILD");
    const draft = await templateDraft(cell, session);
    const binding = await fixtureBinding(cell);
    await cell.pin(A, session, [{ ref_kind: "DRAFT", ref: draft.draft_id }, { ref_kind: "MARKET", ref: binding }]);
    const { events } = await turn(cell, A, session, `scenario:bars_tools only=preview rev=${draft.head.revision_id}`, { mode: "BUILD", action: "authoring.request" });
    const calls = tools(events);
    expect(calls.map((call) => [call.name, call.outcome, call.failure_code ?? null])).toEqual([["draft.read", "SUCCEEDED", null], ["preview.request", "SUCCEEDED", null]]);
    const preview = calls[1]!;
    // The catalog's effect class of the call (PREVIEW_CANDIDATE); the card is its receipt, and the worker ran the preview for real.
    expect(AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === "preview.request")?.effect_class).toBe("PREVIEW_CANDIDATE");
    expect(preview.card).toMatchObject({ kind: "PREVIEW_RECEIPT", draft_id: draft.draft_id, mode: "TARGET", status: "SUCCEEDED", current: true });
    // The pins came from the bytes draft.read handed the model: every declared name, ranges at their low end, the fixed value as declared.
    const draftResult = cell.testAdapter!.submittedTools.flat()[0]!;
    if (draftResult.outcome !== "SUCCEEDED") throw new Error("Missing successful draft read");
    const cited = JSON.parse(draftResult.output.content!);
    expect(cited).toMatchObject({ kind: "CITED_READ_RESULT", content: expect.any(String) });
    expect(JSON.parse(cited.content).lines).toBeInstanceOf(Array);
    const submitted = cell.testAdapter!.submittedTools.flat().map((result) => result.request_key);
    expect(submitted.length).toBe(2);
    const listed = await cell.call(A, "GET", `/drafts/${draft.draft_id}/previews`);
    expect(listed.status).toBe(200);
    const items = listed.json<{ items: Array<{ preview_id: string; mode: string }> }>().items;
    expect(items.map((item) => [item.preview_id, item.mode])).toEqual([[(preview.card as { preview_id: string }).preview_id, "TARGET"]]);
    const row = await cell.call(A, "GET", `/previews/${items[0]!.preview_id}`);
    expect(row.status).toBe(200);
    expect(row.json<{ spec: { pins: Record<string, unknown> } }>().spec.pins).toEqual({ fast: 5, slow: 24, gate: { decimal: "0.002" }, notional: 1000 });
  });

  it("a revision without a readable contract sends no pins and the server's pin check stays the authority (typed, no row)", async () => {
    const cell = await boot({ flags: PREVIEW_FLAGS });
    const session = await cell.openSession(A, "BUILD");
    const draft = await templateDraft(cell, session);
    const saved = await cell.call(A, "POST", `/drafts/${draft.draft_id}/revisions`, { expected_head_revision_id: draft.head.revision_id,
      source_text: "def generate_signals(context):\n    return {}\n", idempotency_key: cell.key("rev") });
    expect(saved.status).toBe(201);
    const revision = saved.json<{ revision: { revision_id: string } }>().revision.revision_id;
    const binding = await fixtureBinding(cell);
    await cell.pin(A, session, [{ ref_kind: "DRAFT", ref: draft.draft_id }, { ref_kind: "MARKET", ref: binding }]);
    const { events } = await turn(cell, A, session, `scenario:bars_tools only=preview rev=${revision}`, { mode: "BUILD", action: "authoring.request" });
    const calls = tools(events);
    expect(calls.map((call) => call.name)).toEqual(["draft.read", "preview.request"]);
    expect(calls[1]!.failure_code).not.toBe("AI_NATIVE_PREVIEW_PINS_REQUIRED");
  });
});

// ====================================================================== QF-SH-32

describe("ANPI-CITATION-01 · scripted draft pages remain bounded untrusted data", () => {
  const source = new AiNativeDraftTemplates().load("sma-regime-example@1.0.0").source_text
    .replace('"low": 5', '"low": 9').replace('"value": 1000', '"value": 3210');
  const numbered = source.trimEnd().split("\n").map((line, index) => `${index + 1}\t${line}`);
  const expectedPins = { fast: 9, slow: 24, gate: { decimal: "0.002" }, notional: 3210 };
  const page = (lines = numbered, next: number | null = null) => JSON.stringify({ lines, next_line_from: next });
  const cited = (content: string) => JSON.stringify({ kind: "CITED_READ_RESULT", content,
    citation: { operation_id: "untrusted-metadata", ref: {}, lines: ["not source"], pins: { fast: 999 } } });
  const result = (content: string | null, index = 0): ScenarioStepInput["toolResults"][number] => ({
    tool_call_id: `tc_bars_tools_${index}_0`, outcome: "SUCCEEDED", content, failure_code: null,
  });
  function nextCall(toolResults: ScenarioStepInput["toolResults"], step = 1) {
    const input: ScenarioStepInput = {
      scenario: "bars_tools", args: { only: "preview", rev: "dr_aaaaaaaaaaaaaaaaaaaa" }, step, attempt: 0, resumes: 0,
      turnId: "trn_aaaaaaaaaaaaaaaaaaaa", attemptId: "att_aaaaaaaaaaaaaaaaaaaa", taskId: "tsk_aaaaaaaaaaaaaaaaaaaa", userText: "",
      pinned: [{ ref_kind: "DRAFT", ref: "dft_aaaaaaaaaaaaaaaaaaaa" }, { ref_kind: "MARKET", ref: "market-test" }],
      offeredTools: ["draft.read", "preview.request"], toolResults, interaction: null, bridgeCalls: () => [],
      content: { schema_version: "ai_native.context_materialization.v1", request_key: "req:page", prompt_layout_version: "layout-test",
        blocks: [{ ref: "test-policy", kind: "TRUSTED_POLICY", stability: "VERSIONED", digest: `sha256:${"a".repeat(64)}`,
          data_class: "PLATFORM_INSTRUCTIONS", content: "", token_estimate: 0, estimate: true }],
        messages: [], tools: [], truncated: false, digest: `sha256:${"a".repeat(64)}` },
    };
    const item = TEST_ADAPTER_SCENARIOS.get("bars_tools")!.step(input).find((item) => "event" in item && item.event === "tool.call.completed");
    return item && "event" in item ? item.payload : null;
  }
  function pinsOf(toolResults: ScenarioStepInput["toolResults"]) {
    const call = nextCall(toolResults);
    expect(call?.name).toBe("preview.request");
    return (call!.arguments as { pins: unknown }).pins;
  }

  it.each(["legacy", "cited"])("reads %s source, not template defaults or citation pins, without changing the recorded bytes", shape => {
    const content = shape === "legacy" ? page() : cited(page());
    const inputs = [result(content)];
    const before = structuredClone(inputs);
    expect(pinsOf(inputs)).toEqual(expectedPins);
    expect(inputs).toEqual(before);
  });

  it("keeps page order and numbered-line removal across legacy/cited pages", () => {
    const first = result(page(numbered.slice(0, 12), 13));
    expect(nextCall([first])).toMatchObject({ name: "draft.read", arguments: { line_from: 13 } });
    const second = result(cited(page(numbered.slice(12))), 1);
    expect(pinsOf([first, second])).toEqual(expectedPins);
  });

  it.each(["legacy", "cited"])("accepts exactly32768 characters but not32769 (%s)", shape => {
    const body = shape === "legacy" ? page() : cited(page());
    expect(pinsOf([result(body.padEnd(32_768, " "))])).toEqual(expectedPins);
    expect(pinsOf([result(body.padEnd(32_769, " "))])).toEqual({});
  });

  it.each([
    null, "not JSON", "null", "1", "[]", "{}", '{"lines":null}', '{"lines":"source"}',
    JSON.stringify({ kind: "CITED_READ_RESULT", citation: {}, content: null }),
    JSON.stringify({ kind: "CITED_READ_RESULT", citation: {}, content: {} }),
    JSON.stringify({ kind: "CITED_READ_RESULT", citation: null, content: page() }),
    JSON.stringify({ kind: "CITED_READ_RESULT", citation: [], content: page() }),
    JSON.stringify({ kind: "CITED_READ_RESULT", content: page() }),
    cited("not JSON"), cited("null"), cited("[]"), cited(cited(page())),
    cited(JSON.stringify({ kind: "CITED_READ_RESULT", citation: {}, content: page(), lines: numbered })),
  ])("does not invent pins from malformed or nested output (%#)", content => {
    expect(pinsOf([result(content)])).toEqual({});
  });

  it("ignores failed reads, even when they carry parseable source", () => {
    const failed = { ...result(cited(page())), outcome: "FAILED", failure_code: "TOOL_RESULT_INVALID_RECEIPT" };
    expect(nextCall([failed])).toBeNull();
    expect(pinsOf([failed, result(page(["1\t# no declaration"]), 1)])).toEqual({});
  });
});

describe("QF-SH-32 · a second scripted TEST_ADAPTER profile (configuration only, default off)", () => {
  it("off by default: one admitted profile, provider.select disabled with AI_NATIVE_REASON_SINGLE_PROVIDER", async () => {
    const cell = await boot();
    const session = await cell.openSession(A);
    await turn(cell, A, session, "hello");
    const caps = (await cell.call(A, "GET", `/provider/capabilities?session_id=${session}`)).json<{ profiles: Array<{ model_profile_ref: string; admitted: boolean }> }>();
    expect(caps.profiles.filter((profile) => profile.admitted).map((profile) => profile.model_profile_ref)).toEqual(["profile_test_adapter_a"]);
    const snapshot = (await cell.call(A, "GET", `/sessions/${session}/snapshot`)).json<{ available_actions: Array<{ action_id: string; enabled: boolean; reason_code: string }> }>();
    expect(snapshot.available_actions.find((action) => action.action_id === "provider.select")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_SINGLE_PROVIDER" });
  });

  it("on: two admitted TEST_ADAPTER profiles, provider.select enabled; choosing B makes the next attempt's binding name B", async () => {
    const cell = await boot({ flags: { AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE: TEST_ADAPTER_SECOND_PROFILE_REF } });
    const session = await cell.openSession(A);
    const first = await turn(cell, A, session, "hello");
    const caps = (await cell.call(A, "GET", `/provider/capabilities?session_id=${session}`)).json<{ profiles: Array<{ model_profile_ref: string; admitted: boolean; runtime_label: string; model: string }> }>();
    expect(caps.profiles.filter((profile) => profile.admitted).map((profile) => [profile.model_profile_ref, profile.runtime_label]))
      .toEqual([["profile_test_adapter_a", "TEST_ADAPTER"], [TEST_ADAPTER_SECOND_PROFILE_REF, "TEST_ADAPTER"]]);
    const before = (await cell.call(A, "GET", `/sessions/${session}/snapshot`)).json<{ axes: { provider: { model_profile_ref: string } }; available_actions: Array<{ action_id: string; enabled: boolean; reason_code: string }> }>();
    expect(before.available_actions.find((action) => action.action_id === "provider.select")).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" });
    expect(before.axes.provider.model_profile_ref).toBe("profile_test_adapter_a");
    const firstBinding = await cell.providerStore.withSystem((unit) => unit.provider.bindingOfAttempt(first.receipt.attempt.attempt_id));
    expect(firstBinding?.model_profile_ref).toBe("profile_test_adapter_a");
    const chosen = await cell.call(A, "POST", `/sessions/${session}/provider`, { model_profile_ref: TEST_ADAPTER_SECOND_PROFILE_REF, idempotency_key: cell.key("pref") });
    expect(chosen.status, chosen.body.slice(0, 300)).toBeLessThan(300);
    const next = await turn(cell, A, session, "hello again");
    const binding = await cell.providerStore.withSystem((unit) => unit.provider.bindingOfAttempt(next.receipt.attempt.attempt_id));
    expect([binding?.model_profile_ref, binding?.selection_source]).toEqual([TEST_ADAPTER_SECOND_PROFILE_REF, "SESSION_PREFERENCE"]);
    expect(eventsOf(next.events, "turn.started").map((event) => (event.payload as { model_profile_ref?: string }).model_profile_ref)).toContain(TEST_ADAPTER_SECOND_PROFILE_REF);
    const after = (await cell.call(A, "GET", `/sessions/${session}/snapshot`)).json<{ axes: { provider: { model_profile_ref: string } } }>();
    expect(after.axes.provider.model_profile_ref).toBe(TEST_ADAPTER_SECOND_PROFILE_REF);
  });

  it("the default capability document is untouched: the switch only appends profile B (and its own entry), never edits profile A", async () => {
    const plain = await createScriptedTestAdapter(() => null).getCapabilities({ connectionRef: "default", actorContextRef: "x" });
    const two = await createScriptedTestAdapter(() => null, { secondProfile: TEST_ADAPTER_SECOND_PROFILE_REF }).getCapabilities({ connectionRef: "default", actorContextRef: "x" });
    expect(two.model_profiles.slice(0, plain.model_profiles.length)).toEqual(plain.model_profiles);
    expect(two.model_profiles.at(-1)).toMatchObject({ model_profile_ref: TEST_ADAPTER_SECOND_PROFILE_REF, runtime_label: "TEST_ADAPTER", auth_mode: "TEST_ADAPTER", billing_mode: "NONE_TEST" });
    expect(two.connections).toEqual(plain.connections);
  });

  it("boot refuses the switch outside TEST_ADAPTER", () => {
    expect(() => loadConfig({ ...minimalEnv(), AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE: TEST_ADAPTER_SECOND_PROFILE_REF }))
      .toThrow(/AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER/);
  });
});

// ====================================================================== QF-SH-33 / QF-SH-34

function minimalEnv(): NodeJS.ProcessEnv {
  return { DATABASE_URL: "postgres://portal:portal@127.0.0.1:5432/portal_control", PORTAL_ENV: "local", AUTH_MODE: "dev" };
}

describe("QF-SH-33 / QF-SH-34 · a TEST_ADAPTER egress class that needs consent", () => {
  const adapterEnv = { ...minimalEnv(), FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" };

  it("boot: the hook takes a policy whose every rule names runtime_label TEST_ADAPTER; a wider rule, the hook outside TEST_ADAPTER and AI_NATIVE_EGRESS_POLICY next to the test adapter are refused", () => {
    const config = loadConfig({ ...adapterEnv, AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: CONSENT_POLICY });
    expect([config.AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY, config.AI_NATIVE_EGRESS_POLICY]).toEqual([CONSENT_POLICY, ""]);
    const wide = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: {}, classes: { CONVERSATION: "ALLOWED" } }] });
    expect(() => loadConfig({ ...adapterEnv, AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: wide })).toThrow(/every rule must name runtime_label TEST_ADAPTER/);
    const real = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "TEST_ADAPTER" }, classes: { CONVERSATION: "ALLOWED" } },
      { match: { runtime_label: "REAL_PROVIDER" }, classes: { CONVERSATION: "ALLOWED" } }] });
    expect(() => loadConfig({ ...adapterEnv, AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: real })).toThrow(/every rule must name runtime_label TEST_ADAPTER/);
    expect(() => loadConfig({ ...adapterEnv, AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: "{" })).toThrow(/AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY invalid/);
    expect(() => loadConfig({ ...minimalEnv(), AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: CONSENT_POLICY })).toThrow(/AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER/);
    // S12-P3 unchanged: the deployment policy itself is never set next to the test adapter.
    expect(() => loadConfig({ ...adapterEnv, AI_NATIVE_EGRESS_POLICY: CONSENT_POLICY })).toThrow(/AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY_SET/);
  });

  it("the turn waits for consent (no adapter call); Allow writes the consent row and Retry is admitted; Revoke makes the class missing and the next turn asks again", async () => {
    const cell = await boot({ flags: { AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: CONSENT_POLICY } });
    const session = await cell.openSession(A);
    const first = await turn(cell, A, session, "hello");
    const failed = eventsOf(first.events, "turn.failed").map((event) => event.payload as { code: string; consumer_action: string });
    expect(failed.map((error) => [error.code, error.consumer_action])).toEqual([["EGRESS_CONSENT_REQUIRED", "WAIT_USER"]]);
    expect(cell.testAdapter!.turnCalls()).toEqual([]);
    const waiting = (await cell.call(A, "GET", `/sessions/${session}/snapshot`)).json<{ axes: { provider: { consent_missing_classes: string[]; model_profile_ref: string; egress_policy_digest: string } };
      available_actions: Array<{ action_id: string; enabled: boolean; reason_code: string; target_ref: string | null }> }>();
    expect(waiting.axes.provider.consent_missing_classes).toEqual(["CONVERSATION"]);
    expect(waiting.available_actions.find((action) => action.action_id === "provider.consent")).toMatchObject({ enabled: true, target_ref: "profile_test_adapter_a" });
    expect(waiting.available_actions.find((action) => action.action_id === "turns.retry")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED" });

    const allowed = await cell.call(A, "POST", "/provider/consents", { session_id: session, model_profile_ref: "profile_test_adapter_a", classes: ["CONVERSATION"],
      egress_policy_digest: waiting.axes.provider.egress_policy_digest, idempotency_key: cell.key("consent") });
    expect(allowed.status, allowed.body.slice(0, 300)).toBeLessThan(300);
    const consentId = allowed.json<{ consent_id: string }>().consent_id;
    const listed = (await cell.call(A, "GET", `/provider/consents?session_id=${session}`)).json<{ items: Array<{ consent_id: string; classes: string[]; state?: string }> }>().items;
    expect(listed.map((row) => [row.consent_id, row.classes])).toEqual([[consentId, ["CONVERSATION"]]]);
    const retried = await cell.call(A, "POST", `/turns/${first.receipt.attempt.turn_id}/retry`, { idempotency_key: cell.key("retry") });
    expect(retried.status, retried.body.slice(0, 300)).toBe(202);
    await cell.drain();
    const retryAttempt = retried.json<{ attempt: { attempt_id: string } }>().attempt.attempt_id;
    expect(cell.sessionStore.state.attempts[retryAttempt]!.status).toBe("COMPLETED");
    expect(cell.testAdapter!.turnCalls()).toContain("startTurn");

    const revoked = await cell.call(A, "POST", `/provider/consents/${consentId}/revoke`, { session_id: session, idempotency_key: cell.key("revoke") });
    expect(revoked.status, revoked.body.slice(0, 300)).toBeLessThan(300);
    const calls = cell.testAdapter!.turnCalls().length;
    const again = await turn(cell, A, session, "hello again");
    expect(eventsOf(again.events, "turn.failed").map((event) => (event.payload as { code: string }).code)).toEqual(["EGRESS_CONSENT_REQUIRED"]);
    expect(cell.testAdapter!.turnCalls().length).toBe(calls);
    const asks = (await cell.call(A, "GET", `/sessions/${session}/snapshot`)).json<{ axes: { provider: { consent_missing_classes: string[] } } }>();
    expect(asks.axes.provider.consent_missing_classes).toEqual(["CONVERSATION"]);
  });
});
