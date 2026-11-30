/**
 * S11-K3 · the bridge contract candidate `1.1.0-proposed` (addendum A: §5.2,
 * A:254): the CI-12 error fixtures and the BR-118 candidate in the canonical
 * bridge fixture directory, no database.
 *
 * Proves: each of PROVIDER_UNAVAILABLE, CONTEXT_TOO_LARGE,
 * CAPABILITY_UNSUPPORTED, AUTH_REVOKED (and the refused-pull transcript of
 * BR-118) is a valid transcript for ajv and the zod mirror; the four CI-12
 * files are the same documents as the scripted provider twins (one source,
 * no drift); the validating boundary delivers each one's `turn.failed`
 * unchanged with its typed code (never a synthetic CAPABILITY_UNSUPPORTED);
 * and behind the boundary the real gateway closes the attempt with that code
 * and the task in the state the S7 rules give it, with nothing more sent
 * after the failure. Nothing here claims provider acceptance: the candidate is
 * PROPOSED.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import { validateBridgeDocument } from "../src/ai-native/provider/bridge.schemas";
import { conformanceHarness } from "../src/ai-native/provider/conformance/harness";
import { ValidatingBridge } from "../src/ai-native/provider/validating-bridge";
import { BRIDGE_FIXTURE_DIR, driveBoundary, loadBridgeFixture, loadProviderFixture, ScriptedBridge, type TranscriptItem } from "./ai-native-bridge-conformance.harness";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const SCHEMA_DIR = resolve(contractsRoot, "ai-native/bridge");
const ajv = new Ajv2020({ strict: false, allErrors: true, allowUnionTypes: true, logger: false });
const byVersion = new Map<string, ReturnType<typeof ajv.compile>>();
const schemas = ["capabilities", "context_delivery_plan", "error", "event", "interaction_result", "request", "tool_result", "usage_receipt"]
  .map((file) => JSON.parse(readFileSync(resolve(SCHEMA_DIR, `${file}.v1.json`), "utf8")) as { title: string; $id: string });
for (const schema of schemas) ajv.addSchema(schema);
for (const schema of schemas) byVersion.set(schema.title, ajv.getSchema(schema.$id)!);

interface Expected {
  name: string;
  code: string;
  consumer_action: string;
  retryable: boolean;
  side_effect_state: string;
  /** The task state the gateway's S7 rules give a failure (recoverable → WAITING_INPUT). */
  task: "WAITING_INPUT" | "FAILED";
  twin: boolean;
}

const CASES: readonly Expected[] = [
  { name: "transcript_provider_unavailable", code: "PROVIDER_UNAVAILABLE", consumer_action: "NEW_ATTEMPT", retryable: true, side_effect_state: "NONE_DISPATCHED", task: "WAITING_INPUT", twin: true },
  { name: "transcript_context_too_large", code: "CONTEXT_TOO_LARGE", consumer_action: "SHRINK_CONTEXT", retryable: true, side_effect_state: "NONE_DISPATCHED", task: "WAITING_INPUT", twin: true },
  { name: "transcript_capability_unsupported", code: "CAPABILITY_UNSUPPORTED", consumer_action: "NONE", retryable: false, side_effect_state: "NONE_DISPATCHED", task: "FAILED", twin: true },
  { name: "transcript_auth_revoked", code: "AUTH_REVOKED", consumer_action: "RECONNECT_CONNECTION", retryable: false, side_effect_state: "TOOL_RESULTS_COMMITTED", task: "FAILED", twin: true },
  /* BR-118 candidate clause (§6.2): a refused pull (EGRESS_CONSENT_REQUIRED) ends with one turn.failed, no provider request. */
  { name: "transcript_pull_refused", code: "CAPABILITY_UNSUPPORTED", consumer_action: "WAIT_USER", retryable: false, side_effect_state: "NONE_DISPATCHED", task: "WAITING_INPUT", twin: false }, // WAIT_USER: the person consents, then retries
];

const boundary = (port: ScriptedBridge) => new ValidatingBridge(port, { timeoutMs: 2_000, origin: "FIXTURE", logger: { warn: () => undefined } });

describe("S11-K3 · bridge contract candidate 1.1.0-proposed: CI-12 error fixtures and the BR-118 candidate", () => {
  it("lives in the canonical bridge fixture directory; the CI-12 files are the same documents as their scripted provider twins", () => {
    expect(BRIDGE_FIXTURE_DIR.endsWith("packages/contracts/ai-native/bridge/fixtures")).toBe(true);
    for (const item of CASES.filter((row) => row.twin)) expect(loadBridgeFixture(item.name), item.name).toEqual(loadProviderFixture(item.name));
  });

  for (const item of CASES) {
    it(`${item.name}: valid for ajv and zod, delivered unchanged by the boundary as turn.failed ${item.code} / ${item.consumer_action}`, async () => {
      const transcript = loadBridgeFixture(item.name);
      for (const doc of transcript) {
        const validate = byVersion.get(doc.schema_version);
        expect(validate?.(doc), `${item.name} ajv ${doc.schema_version}`).toBe(true);
        expect(validateBridgeDocument(doc), `${item.name} zod`).toEqual({ ok: true });
      }
      const run = await driveBoundary(boundary(new ScriptedBridge(transcript)), transcript);
      expect(run.error).toBeNull();
      const last = run.events.at(-1)!;
      expect(last.type).toBe("turn.failed");
      expect(last.event_id.startsWith("boundary.")).toBe(false);
      expect(last.type === "turn.failed" ? last.payload.error : null).toMatchObject({ code: item.code, consumer_action: item.consumer_action, retryable: item.retryable,
        side_effect_state: item.side_effect_state, auto_fallback: false });
      if (item.name === "transcript_pull_refused") expect(run.events).toHaveLength(1); // no turn.started: no provider request was made
    });

    it(`${item.name}: behind the boundary the real gateway closes the attempt ${item.code}, task ${item.task}, nothing sent after it`, async () => {
      const transcript = loadBridgeFixture(item.name);
      const port = new ScriptedBridge(transcript);
      const h = conformanceHarness({ adapter: port });
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "go");
      await h.worker.drain();
      const view = await h.view();
      expect(view.attempts[sent.attempt.attempt_id]).toMatchObject({ status: "FAILED", terminal_reason: item.code });
      expect(view.tasks[sent.task.task_id]?.state).toBe(item.task);
      const failed = view.events.filter((event) => event.type === "turn.failed").map((event) => event.payload as { code?: string });
      expect(failed.map((payload) => payload.code)).toEqual([item.code]);
      const submitsAfterFailure = port.calls.slice(port.calls.lastIndexOf("streamTurn") + 1).filter((call) => call.startsWith("submit"));
      expect(submitsAfterFailure).toEqual([]);
      if (item.code === "AUTH_REVOKED") {
        expect(view.invalidations.some((row) => row.reason === "AUTH_REVOKED")).toBe(true);
        const retry = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") }).then(() => null, (error: { code?: string }) => error);
        expect(retry?.code).toBe("AI_NATIVE_TURN_NOT_RETRYABLE");
      }
    });
  }

  it("the transcripts are test material only: the request carries refs, no secret-like string, and the runtime label is the test adapter's", () => {
    for (const item of CASES) {
      const text = readFileSync(resolve(BRIDGE_FIXTURE_DIR, `${item.name}.json`), "utf8");
      for (const pattern of [/sk-[A-Za-z0-9_-]{20,}/, /AKIA[0-9A-Z]{16}/, /Bearer [A-Za-z0-9._~+/=-]{24,}/, /PRIVATE KEY/, /"(api_key|password|access_token)"\s*:/]) {
        expect(pattern.test(text), `${item.name} ${pattern}`).toBe(false);
      }
      const request = (JSON.parse(text) as TranscriptItem[])[0] as TranscriptItem & { model_profile_ref: string };
      expect(request.model_profile_ref).toBe("profile_test_adapter_a");
    }
  });
});
