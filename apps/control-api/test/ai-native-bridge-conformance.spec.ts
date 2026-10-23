/**
 * S8-B1 · bridge conformance (DX-235, DX-243; HF-V1-05 fixture half,
 * HF-V1-06, HF-V1-10, HF-V1-18, HF-V11-32 harness half).
 *
 * Lane `fixture` (always): `runConformance` over `FixtureBridge`, the ajv /
 * zod parity of every bridge fixture and every negative probe, and each
 * negative probe's typed outcome at the boundary. Lane `provider` runs only
 * with `AI_NATIVE_CONFORMANCE_BRIDGE=provider` and a registered adapter
 * (Bobby's, BR-10): NOT_RUN in S8.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it, vi } from "vitest";

import type { AgentBridgePort } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { BridgeStreamLostError } from "../src/ai-native/bridge/port";
import { validateBridgeDocument } from "../src/ai-native/provider/bridge.schemas";
import { ProviderCapabilityError, SCRUBBED_MESSAGE, ValidatingBridge } from "../src/ai-native/provider/validating-bridge";
import {
  BRIDGE_FIXTURE_DIR,
  driveBoundary,
  loadBridgeFixture,
  loadProviderFixture,
  PROVIDER_FIXTURE_DIR,
  providerFixtureNames,
  runConformance,
  ScriptedBridge,
  type TranscriptItem,
} from "./ai-native-bridge-conformance.harness";

// ---------------------------------------------------------------- lane fixture

runConformance("fixture", (transcripts) => new FixtureBridge({ transcripts }));

// ---------------------------------------------------------------- lane provider (NOT_RUN until BR-10)

describe.skipIf(process.env.AI_NATIVE_CONFORMANCE_BRIDGE !== "provider")("bridge conformance · provider lane", () => {
  it("needs a registered adapter (AI_NATIVE_PROVIDER_ADAPTER, Bobby's module)", () => {
    // Bobby's PR adds `AI_NATIVE_PROVIDER_ADAPTERS`; until then the lane has nothing to run (DX-253: NOT_RUN, BR-10).
    expect.fail("no provider adapter is registered in this branch");
  });
});

// ---------------------------------------------------------------- ajv / zod parity

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const SCHEMA_DIR = resolve(contractsRoot, "ai-native/bridge");
const ajv = new Ajv2020({ strict: false, allErrors: true, allowUnionTypes: true });
const byVersion = new Map<string, ReturnType<typeof ajv.compile>>();
const schemas = readdirSync(SCHEMA_DIR).filter((name) => name.endsWith(".v1.json"))
  .map((file) => JSON.parse(readFileSync(resolve(SCHEMA_DIR, file), "utf8")) as { title: string; $id: string });
for (const schema of schemas) ajv.addSchema(schema);
for (const schema of schemas) byVersion.set(schema.title, ajv.getSchema(schema.$id)!);
const ajvValid = (doc: unknown) => {
  const version = (doc as { schema_version?: string }).schema_version ?? "";
  const validate = byVersion.get(version);
  return validate ? (validate(doc) as boolean) : false;
};

type Negative = {
  label: "negative"; probe: string; kind: "DOCUMENT" | "EVENT" | "CAPABILITIES" | "SCRIPT";
  expected: { zod: boolean; ajv: boolean; outcome: string }; document?: TranscriptItem; script?: TranscriptItem[];
};
const NEGATIVES = providerFixtureNames("negative_");
const negative = (name: string) => loadProviderFixture<Negative>(name);

describe("bridge contract · ajv and zod agree", () => {
  it("accepts every canonical bridge fixture document with both validators", () => {
    let documents = 0;
    for (const file of readdirSync(BRIDGE_FIXTURE_DIR).filter((name) => name.endsWith(".json"))) {
      const raw = JSON.parse(readFileSync(resolve(BRIDGE_FIXTURE_DIR, file), "utf8")) as unknown;
      const items = Array.isArray(raw) ? raw : [raw];
      for (const doc of items as TranscriptItem[]) {
        if (typeof doc.schema_version !== "string" || !byVersion.has(doc.schema_version)) continue;
        documents += 1;
        expect(ajvValid(doc), `${file} ajv`).toBe(true);
        expect(validateBridgeDocument(doc), `${file} zod`).toEqual({ ok: true });
      }
    }
    expect(documents).toBeGreaterThan(60);
  });

  it("accepts every scripted error transcript with both validators", () => {
    for (const name of providerFixtureNames("transcript_")) {
      for (const doc of loadProviderFixture(name)) {
        expect(ajvValid(doc), `${name} ajv`).toBe(true);
        expect(validateBridgeDocument(doc), `${name} zod`).toEqual({ ok: true });
      }
    }
  });

  it("labels every negative probe and gives zod and ajv the same verdict on it", () => {
    expect(NEGATIVES.length).toBeGreaterThanOrEqual(16);
    for (const name of NEGATIVES) {
      const probe = negative(name);
      expect(probe.label, name).toBe("negative");
      const docs = probe.document ? [probe.document] : (probe.script ?? []);
      const zod = docs.every((doc) => validateBridgeDocument(doc).ok);
      const schema = docs.every((doc) => ajvValid(doc));
      expect(zod, `${name} zod`).toBe(probe.expected.zod);
      expect(schema, `${name} ajv`).toBe(probe.expected.ajv);
    }
  });

  it("keeps every fixture free of secret-like strings (the secret probe is built at runtime)", () => {
    const secret = [/sk-[A-Za-z0-9_-]{20,}/, /AKIA[0-9A-Z]{16}/, /Bearer [A-Za-z0-9._~+/=-]{24,}/, /PRIVATE KEY/, /"(api_key|password|access_token)"\s*:/];
    for (const file of readdirSync(PROVIDER_FIXTURE_DIR)) {
      const text = readFileSync(resolve(PROVIDER_FIXTURE_DIR, file), "utf8");
      for (const pattern of secret) expect(pattern.test(text), `${file} ${pattern}`).toBe(false);
    }
  });
});

// ---------------------------------------------------------------- typed outcomes of the negative probes (DX-235)

const warnings: string[] = [];
const guard = (port: AgentBridgePort) => new ValidatingBridge(port, { timeoutMs: 2_000, origin: "FIXTURE", logger: { warn: (message: string) => { warnings.push(message); } } });
const plainRequest = () => loadBridgeFixture("transcript_plain_text")[0];

describe("bridge boundary · negative probes", () => {
  it("refuses a request with a field outside request.v1: nothing is sent", async () => {
    const port = new ScriptedBridge([]);
    const run = await driveBoundary(guard(port), [negative("negative_request_extra_field").document!]);
    expect(run.error).toBeInstanceOf(Error);
    expect(port.turnCalls()).toEqual([]);
  });

  it("negative_payload_wrong_tag: the event becomes a synthetic turn.failed CAPABILITY_UNSUPPORTED, never dispatched", async () => {
    const event = { ...negative("negative_payload_wrong_tag").document!, turn_id: plainRequest().turn_id, attempt_id: "attempt_01", sequence: 1 };
    const run = await driveBoundary(guard(new ScriptedBridge([plainRequest(), event])), [plainRequest()]);
    expect(run.events).toHaveLength(1);
    expect(run.events[0]).toMatchObject({ type: "turn.failed", sequence: 1, payload: { error: { code: "CAPABILITY_UNSUPPORTED", auto_fallback: false } } });
    expect(run.events[0].event_id).toMatch(/^boundary\./);
  });

  // S8-B1-F1 (DX-S8-B1-9 amended): partial arguments and an over-claiming interaction reach the gateway unchanged (its S7 policy refusal).
  for (const name of ["negative_tool_partial_arguments", "negative_interaction_approval"]) {
    it(`${name}: the boundary passes the event unchanged to the gateway's S7 policy refusal`, async () => {
      const event = { ...negative(name).document!, turn_id: plainRequest().turn_id, attempt_id: "attempt_01", sequence: 1 };
      const run = await driveBoundary(guard(new ScriptedBridge([plainRequest(), event])), [plainRequest()]);
      expect(run.events).toHaveLength(1);
      expect(run.events[0]).toEqual({ ...event, turn_id: run.events[0].turn_id, attempt_id: run.events[0].attempt_id });
      expect(run.events[0].event_id.startsWith("boundary.")).toBe(false);
    });
  }

  it("still closes a partial-arguments event whose other fields are invalid (typed CAPABILITY_UNSUPPORTED)", async () => {
    const doc = negative("negative_tool_partial_arguments").document! as TranscriptItem & { payload: Record<string, unknown> };
    const event = { ...doc, turn_id: plainRequest().turn_id, attempt_id: "attempt_01", sequence: 1, payload: { ...doc.payload, tool_call_id: 42 } };
    const run = await driveBoundary(guard(new ScriptedBridge([plainRequest(), event])), [plainRequest()]);
    expect(run.events[0]).toMatchObject({ type: "turn.failed", payload: { error: { code: "CAPABILITY_UNSUPPORTED" } } });
  });

  for (const name of ["negative_usage_count_string", "negative_error_auto_fallback", "negative_error_unknown_code"]) {
    it(`${name}: carried in an event, the boundary closes the turn CAPABILITY_UNSUPPORTED`, async () => {
      const doc = negative(name).document!;
      const turn = plainRequest().turn_id;
      const event = doc.schema_version.endsWith("usage_receipt.v1")
        ? { schema_version: "ai_native.agent_bridge.event.v1", event_id: "evt_neg_1", turn_id: turn, attempt_id: "attempt_01", sequence: 1, step_index: 0, type: "usage.updated", payload: { receipt: doc } }
        : { schema_version: "ai_native.agent_bridge.event.v1", event_id: "evt_neg_1", turn_id: turn, attempt_id: "attempt_01", sequence: 1, step_index: 0, type: "turn.failed", payload: { error: doc } };
      const run = await driveBoundary(guard(new ScriptedBridge([plainRequest(), event])), [plainRequest()]);
      expect(run.events.map((item) => [item.type, item.type === "turn.failed" ? item.payload.error.code : null])).toEqual([["turn.failed", "CAPABILITY_UNSUPPORTED"]]);
    });
  }

  it("refuses a tool result with both output and failure before it is sent", async () => {
    const port = new ScriptedBridge([]);
    await expect(guard(port).submitToolResults({ turnId: "t", attemptId: "a", requestKey: "k" }, [negative("negative_tool_result_output_and_failure").document as never]))
      .rejects.toThrow(/tool_result\.v1/);
    expect(port.calls).toEqual([]);
  });

  it("refuses capabilities that auto-approve a tool (CAPABILITY_REFUSED, HF-V1-10)", async () => {
    const port = new ScriptedBridge([], { capabilities: negative("negative_capabilities_auto_approved").document });
    const error = await guard(port).getCapabilities({ connectionRef: "default", actorContextRef: "actor_context:probe" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderCapabilityError);
    expect((error as ProviderCapabilityError).absence).toBe("CAPABILITY_REFUSED");
  });

  for (const name of ["negative_capabilities_contract_major", "negative_capabilities_schema_missing"]) {
    it(`${name}: PROVIDER_CONTRACT_INCOMPATIBLE with the contract kept for the read (HF-V1-18)`, async () => {
      const port = new ScriptedBridge([], { capabilities: negative(name).document });
      const error = await guard(port).getCapabilities({ connectionRef: "default", actorContextRef: "actor_context:probe" }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ProviderCapabilityError);
      expect((error as ProviderCapabilityError).absence).toBe("PROVIDER_CONTRACT_INCOMPATIBLE");
      expect((error as ProviderCapabilityError).contract).not.toBeNull();
    });
  }

  it("sequence gap: the boundary asks for one resume; a second gap ends the drive", async () => {
    const script = negative("negative_script_sequence_gap").script!;
    const port = new ScriptedBridge(script);
    const run = await driveBoundary(guard(port), script);
    expect(run.resumes).toBe(1);
    expect(run.error).toBeInstanceOf(BridgeStreamLostError);
    expect(run.events.map((event) => event.sequence)).toEqual([1]);
    expect(port.turnCalls().filter((call) => call === "resumeTurn")).toHaveLength(1);
  });

  it("duplicate not byte-identical after a resume: turn.failed TIMEOUT RECONCILE_RECEIPTS_FIRST", async () => {
    const script = negative("negative_script_duplicate_not_identical").script!;
    const run = await driveBoundary(guard(new ScriptedBridge(script)), script);
    expect(run.resumes).toBe(1);
    expect(run.events.map((event) => event.type)).toEqual(["turn.started", "text.delta", "turn.failed"]);
    expect(run.events[2]).toMatchObject({ payload: { error: { code: "TIMEOUT", consumer_action: "RECONCILE_RECEIPTS_FIRST", side_effect_state: "UNKNOWN" } } });
  });

  it("a byte-identical replay after a resume is accepted once (reconnect fixture)", async () => {
    const script = loadBridgeFixture("transcript_reconnect");
    const port = new ScriptedBridge(script);
    const run = await driveBoundary(guard(port), script);
    expect(run.error).toBeNull();
    expect(run.resumes).toBe(1);
    expect(run.events.at(-1)).toMatchObject({ type: "turn.completed", payload: { terminal_reason: "END_TURN" } });
  });

  it("an event after a terminal event is ignored and logged", async () => {
    warnings.length = 0;
    const script = negative("negative_script_event_after_terminal").script!;
    const run = await driveBoundary(guard(new ScriptedBridge(script)), script);
    expect(run.events.map((event) => event.type)).toEqual(["turn.started", "turn.completed"]);
    expect(warnings.some((message) => message.includes("after a terminal event"))).toBe(true);
  });

  it("negative_script_unknown_type: never a silent drop, a synthetic turn.failed CAPABILITY_UNSUPPORTED", async () => {
    const script = negative("negative_script_unknown_type").script!;
    const run = await driveBoundary(guard(new ScriptedBridge(script)), script);
    expect(run.events.map((event) => event.type)).toEqual(["turn.started", "turn.failed"]);
    expect(run.events[1]).toMatchObject({ sequence: 2, payload: { error: { code: "CAPABILITY_UNSUPPORTED" } } });
  });

  for (const [name, type] of [["negative_script_partial_arguments", "tool.call.completed"], ["negative_script_interaction_approval", "interaction.requested"]] as const) {
    it(`${name}: delivered unchanged in a stream (S8-B1-F1); the gateway refuses it as S7 does`, async () => {
      const script = negative(name).script!;
      const run = await driveBoundary(guard(new ScriptedBridge(script)), script);
      expect(run.events.map((event) => event.type)).toEqual(["turn.started", type]);
      expect(run.events.some((event) => event.event_id.startsWith("boundary."))).toBe(false);
    });
  }

  it("scrubs a secret-like message_safe and keeps only raw_error_ref (built at runtime)", async () => {
    const secret = ["sk", "ant", "x".repeat(12) + "Y".repeat(12)].join("-");
    const quota = loadBridgeFixture("transcript_quota");
    const failed = structuredClone(quota[1]) as TranscriptItem & { payload: { error: Record<string, unknown> } };
    failed.payload.error = { ...failed.payload.error, message_safe: `upstream said ${secret}`, tool_call_id: "tc_x", provider_request_ref: "preq_x" };
    const run = await driveBoundary(guard(new ScriptedBridge([quota[0], failed])), [quota[0]]);
    const error = run.events[0].type === "turn.failed" ? run.events[0].payload.error : null;
    expect(error).toMatchObject({ code: "QUOTA_EXCEEDED", message_safe: SCRUBBED_MESSAGE, raw_error_ref: "raw_error_redacted_quota" });
    expect(JSON.stringify(run.events)).not.toContain(secret);
    expect(error).not.toHaveProperty("tool_call_id");
    expect(error).not.toHaveProperty("provider_request_ref");
  });

  it("an event of another turn closes the attempt CAPABILITY_UNSUPPORTED", async () => {
    const plain = loadBridgeFixture("transcript_plain_text");
    const foreign = { ...plain[1], turn_id: "turn_somebody_else" };
    const run = await driveBoundary(guard(new ScriptedBridge([plain[0], foreign])), [plain[0]]);
    expect(run.events).toHaveLength(1);
    expect(run.events[0]).toMatchObject({ type: "turn.failed", payload: { error: { code: "CAPABILITY_UNSUPPORTED" } } });
  });

  it("bounds every non-stream call: a submit that hangs answers PROVIDER_UNAVAILABLE side_effect UNKNOWN; nothing is retried", async () => {
    vi.useFakeTimers();
    try {
      const port = new ScriptedBridge([]);
      port.submitToolResults = () => new Promise(() => undefined);
      const bridge = new ValidatingBridge(port, { timeoutMs: 50, origin: "FIXTURE", logger: { warn: () => undefined } });
      const tool = loadBridgeFixture("transcript_read_tool").find((item) => item.schema_version.endsWith("tool_result.v1"))!;
      const pending = bridge.submitToolResults({ turnId: "t", attemptId: "a", requestKey: "k" }, [tool as never]);
      await vi.advanceTimersByTimeAsync(60);
      expect(await pending).toMatchObject({ code: "PROVIDER_UNAVAILABLE", side_effect_state: "UNKNOWN", auto_fallback: false });
    } finally {
      vi.useRealTimers();
    }
  });
});
