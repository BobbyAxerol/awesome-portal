/**
 * A3-W2C B3 (A3 §12.1) · an ALPHA_VERSION pin keeps the alpha the registry pairs it with, no database.
 *
 * Proves: a version pinned without an alpha gets the alpha the registered-version read names (the same
 * scope-only reader `research.read_alpha_source` uses), and the snapshot carries it; a pin that names its
 * alpha is stored only when the registry confirms that exact pair; a forged pair (the version of another
 * alpha), a version of another workspace and an unknown version are one neutral 404 with nothing written;
 * without a claim those versions stay opaque refs with no alpha (as before); an echo of a held pin reads
 * nothing; an unavailable reader refuses a claim with 503 and leaves an unclaimed pin opaque; the FIXTURE
 * reader confirms nothing; `alpha_id` on any other kind is a 400; with the readout off (AdmitAllRefAccess)
 * nothing is enriched and a claim is the strict 400 it was; session create and a send's attachments
 * follow the same rule; zod and the OpenAPI ContextRef agree.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { ReaderRefAccess } from "../src/ai-native/context/reader-ref-access";
import { FixtureRegisteredSourceReader, type AiNativeRegisteredSourceReader, type RegisteredSourceReadInput } from "../src/ai-native/context/readers/alpha-source";
import { AiNativeReadError } from "../src/ai-native/context/readers/receipt";
import { AdmitAllRefAccess, type AiNativeRefAccess } from "../src/ai-native/context/ref-access";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { openApiValidator } from "./research-rf05-openapi";

const WS = "ws_w2c_pin";
const OTHER_WS = "ws_w2c_other";
const USER = { actorUserId: "usr_w2c_pin" };
const ALPHA = "alpha-w2c-own";
const ALPHA_OTHER = "alpha-w2c-two";
const VERSION = "av_alpha-w2c-own_1_0_0";
const VERSION_TWO = "av_alpha-w2c-two_1_0_0";
const VERSION_FOREIGN = "av_alpha-w2c-foreign_1_0_0";
const VERSION_UNKNOWN = "av_alpha-w2c-nowhere_1_0_0";
const RUN = "rrun_0a050000000000000000000000000009";

class StepClock extends AiNativeClock {
  t = 1_790_700_000_000;
  override now(): number {
    return (this.t += 5);
  }
}

/** The registry each workspace holds (version → alpha), answered as `registeredSource` does: unknown or another alpha = 404. */
const REGISTRY = new Map<string, Map<string, string>>([
  [WS, new Map([[VERSION, ALPHA], [VERSION_TWO, ALPHA_OTHER]])],
  [OTHER_WS, new Map([[VERSION_FOREIGN, "alpha-w2c-foreign"]])],
]);

function sourceReader(options: { down?: boolean } = {}) {
  const calls: RegisteredSourceReadInput[] = [];
  const reader: AiNativeRegisteredSourceReader = {
    kind: "REAL",
    read: async (input) => {
      calls.push(input);
      if (options.down) throw new AiNativeReadError("UNAVAILABLE");
      const alphaId = REGISTRY.get(input.workspaceId)?.get(input.alphaVersionId);
      if (!alphaId || (input.alphaId !== null && input.alphaId !== alphaId)) throw new AiNativeReadError("NOT_READABLE");
      return { state: "NOT_PUBLISHED", alpha_id: alphaId, alpha_version_id: input.alphaVersionId, code_digest: `sha256:${"a".repeat(64)}`, reason_code: "SOURCE_NOT_STORED" } as never;
    },
  };
  return { reader, calls };
}

const members = { isMember: async (workspaceId: string, userId: string) => workspaceId === WS && userId === USER.actorUserId };

function readerAccess(reader: AiNativeRegisteredSourceReader | null): AiNativeRefAccess {
  return new ReaderRefAccess(members, new StepClock(), null, null, null, null, null, reader);
}

function harness(access: AiNativeRefAccess | undefined) {
  const store = new AiNativeMemoryStore();
  store.addMember(WS, USER.actorUserId);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const sessions = new AiNativeSessionService(store, fanout, clock, access);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const create = async (refs?: AiNativeContextRef[]) =>
    (await sessions.create(USER, { workspace_id: WS, mode: "ASK", idempotency_key: key("create"), ...(refs ? { initial_context: { refs } } : {}) }, WS)).session.session_id;
  const pins = async (sessionId: string) => (await sessions.snapshot(USER, sessionId, null)).body.context.pinned_refs;
  const revision = async (sessionId: string) => (await sessions.snapshot(USER, sessionId, null)).body.context.revision;
  const pin = async (sessionId: string, refs: AiNativeContextRef[]) =>
    sessions.patchContext(USER, sessionId, { expected_revision: await revision(sessionId), pin: refs });
  return { store, sessions, clock, fanout, key, create, pins, revision, pin };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const versionPin = (ref: string, alphaId?: string): AiNativeContextRef => ({ ref_kind: "ALPHA_VERSION", ref, ...(alphaId ? { alpha_id: alphaId } : {}) });

describe("A3-W2C B3 · a version pin carries its registered alpha", () => {
  it("a version pinned without an alpha gets the one the registry pairs it with; the snapshot carries it", async () => {
    const { reader, calls } = sourceReader();
    const h = harness(readerAccess(reader));
    const sessionId = await h.create();
    await h.pin(sessionId, [versionPin(VERSION)]);
    expect(await h.pins(sessionId)).toEqual([{ ref_kind: "ALPHA_VERSION", ref: VERSION, alpha_id: ALPHA }]);
    expect(calls).toEqual([expect.objectContaining({ workspaceId: WS, actorUserId: USER.actorUserId, alphaId: null, alphaVersionId: VERSION })]);
  });

  it("a pin naming the alpha the registry confirms is stored with it", async () => {
    const { reader, calls } = sourceReader();
    const h = harness(readerAccess(reader));
    const sessionId = await h.create();
    await h.pin(sessionId, [versionPin(VERSION_TWO, ALPHA_OTHER)]);
    expect(await h.pins(sessionId)).toEqual([versionPin(VERSION_TWO, ALPHA_OTHER)]);
    expect(calls.map((call) => call.alphaId)).toEqual([ALPHA_OTHER]);
  });

  it("a forged pair, another workspace's version and an unknown version are one neutral 404; nothing is written", async () => {
    const { reader } = sourceReader();
    const h = harness(readerAccess(reader));
    const sessionId = await h.create();
    const before = await h.revision(sessionId);
    const answers = [];
    for (const forged of [versionPin(VERSION, ALPHA_OTHER), versionPin(VERSION_FOREIGN, "alpha-w2c-foreign"), versionPin(VERSION_UNKNOWN, ALPHA)]) {
      const error = await rejection(h.pin(sessionId, [forged]));
      answers.push({ code: error.code, status: error.status, message: error.message });
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    expect(answers[0]!.message).not.toContain(VERSION);
    expect(await h.revision(sessionId)).toBe(before);
    expect(await h.pins(sessionId)).toEqual([]);
  });

  it("without a claim, another workspace's version and an unknown version stay opaque refs with no alpha", async () => {
    const { reader } = sourceReader();
    const h = harness(readerAccess(reader));
    const sessionId = await h.create();
    await h.pin(sessionId, [versionPin(VERSION_FOREIGN), versionPin(VERSION_UNKNOWN)]);
    expect(await h.pins(sessionId)).toEqual([versionPin(VERSION_FOREIGN), versionPin(VERSION_UNKNOWN)]);
  });

  it("an echo of a held pin reads nothing and writes no revision; re-pinning it without the alpha keeps the alpha", async () => {
    const { reader, calls } = sourceReader();
    const h = harness(readerAccess(reader));
    const sessionId = await h.create();
    await h.pin(sessionId, [versionPin(VERSION)]);
    const held = await h.revision(sessionId);
    calls.length = 0;
    await h.pin(sessionId, [versionPin(VERSION, ALPHA)]);
    await h.pin(sessionId, [versionPin(VERSION)]);
    expect(calls).toHaveLength(0);
    expect(await h.revision(sessionId)).toBe(held);
    expect(await h.pins(sessionId)).toEqual([versionPin(VERSION, ALPHA)]);
  });

  it("an unavailable reader refuses a claim with 503 and leaves an unclaimed pin opaque; the FIXTURE reader confirms nothing", async () => {
    const down = harness(readerAccess(sourceReader({ down: true }).reader));
    const sessionId = await down.create();
    expect(await rejection(down.pin(sessionId, [versionPin(VERSION, ALPHA)]))).toMatchObject({ status: 503 });
    await down.pin(sessionId, [versionPin(VERSION)]);
    expect(await down.pins(sessionId)).toEqual([versionPin(VERSION)]);

    const fixture = harness(readerAccess(new FixtureRegisteredSourceReader()));
    const fixtureSession = await fixture.create();
    expect(await rejection(fixture.pin(fixtureSession, [versionPin(VERSION, ALPHA)]))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    await fixture.pin(fixtureSession, [versionPin(VERSION)]);
    expect(await fixture.pins(fixtureSession)).toEqual([versionPin(VERSION)]);
  });

  it("readout off (AdmitAllRefAccess): nothing is enriched and a claim is the strict 400 it was", async () => {
    const h = harness(new AdmitAllRefAccess());
    const sessionId = await h.create();
    await h.pin(sessionId, [versionPin(VERSION)]);
    expect(await h.pins(sessionId)).toEqual([{ ref_kind: "ALPHA_VERSION", ref: VERSION }]);
    expect(await rejection(h.pin(sessionId, [versionPin(VERSION_TWO, ALPHA_OTHER)]))).toMatchObject({ code: "AI_NATIVE_CONTEXT_INVALID", status: 400, message: "Invalid AI Native request." });
    const plain = harness(undefined);
    const plainSession = await plain.create();
    expect(await rejection(plain.pin(plainSession, [versionPin(VERSION, ALPHA)]))).toMatchObject({ code: "AI_NATIVE_CONTEXT_INVALID", status: 400 });
  });

  it("session create follows the same rule: enriched, or a forged pair is the neutral 404 with no session written", async () => {
    const { reader } = sourceReader();
    const h = harness(readerAccess(reader));
    const created = await h.create([versionPin(VERSION), { ref_kind: "RUN", ref: RUN }]);
    expect(await h.pins(created)).toEqual(expect.arrayContaining([versionPin(VERSION, ALPHA), { ref_kind: "RUN", ref: RUN }]));
    const sessions = Object.keys(h.store.state.sessions).length;
    expect(await rejection(h.create([versionPin(VERSION, ALPHA_OTHER)]))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    expect(Object.keys(h.store.state.sessions)).toHaveLength(sessions);
  });

  it("a send's attachment may echo a held pin's alpha; a forged one is the neutral 404 of an unreadable attachment", async () => {
    const { reader, calls } = sourceReader();
    const access = readerAccess(reader);
    const h = harness(access);
    const gateway = new AgentGateway(h.store, new FixtureBridge({}), h.fanout, h.clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(h.store, gateway, h.clock, { FEATURE_AI_NATIVE: "false" });
    const messages = new AiNativeMessageService(h.store, h.fanout, h.clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" } as never, null, null, null, access);
    const sessionId = await h.create();
    await h.pin(sessionId, [versionPin(VERSION)]);
    calls.length = 0;
    const send = async (attachments: AiNativeContextRef[]) => messages.send(USER, sessionId, {
      client_message_id: h.key("msg"), idempotency_key: h.key("send"), text: "read the pinned version", mode: "ASK", context_revision: await h.revision(sessionId), attachments,
    });
    const tasks = Object.keys(h.store.state.tasks).length;
    expect(await rejection(send([versionPin(VERSION, ALPHA_OTHER)]))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    expect(Object.keys(h.store.state.tasks)).toHaveLength(tasks);
    await expect(send([versionPin(VERSION, ALPHA)])).resolves.toMatchObject({ replayed: false });
    expect(calls.filter((call) => call.alphaVersionId === VERSION && call.alphaId === ALPHA)).toHaveLength(0);
  });
});

describe("A3-W2C B3 · contract", () => {
  const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
  const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", "ai-native-session.openapi.json"), "utf8")) as { components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> } };

  it("alpha_id is optional, only on ALPHA_VERSION, with the ref grammar", () => {
    const parse = (value: unknown) => contract.AiNativeContextRefSchema.safeParse(value).success;
    expect(parse(versionPin(VERSION, ALPHA))).toBe(true);
    expect(parse(versionPin(VERSION))).toBe(true);
    expect(parse({ ref_kind: "ALPHA", ref: ALPHA, alpha_id: ALPHA })).toBe(false);
    expect(parse({ ref_kind: "RUN", ref: RUN, alpha_id: ALPHA })).toBe(false);
    expect(parse(versionPin(VERSION, "has space"))).toBe(false);
    expect(parse({ ...versionPin(VERSION, ALPHA), extra: 1 })).toBe(false);
    expect(contract.AiNativeContextPatchRequestSchema.safeParse({ expected_revision: 1, pin: [{ ref_kind: "DRAFT", ref: "drf_x", alpha_id: ALPHA }] }).success).toBe(false);
  });

  it("the OpenAPI ContextRef publishes alpha_id as optional; a pinned ref with it validates", () => {
    const ref = openapi.components.schemas.ContextRef!;
    expect(Object.keys(ref.properties ?? {}).sort()).toEqual(["alpha_id", "ref", "ref_kind"]);
    expect([...(ref.required ?? [])].sort()).toEqual(["ref", "ref_kind"]);
    const validator = openApiValidator("ai-native-session.openapi.json", "ContextRef");
    validator.assert(versionPin(VERSION, ALPHA));
    validator.assert(versionPin(VERSION));
    expect(validator.check({ ref_kind: "ALPHA_VERSION", ref: VERSION, alpha_id: "has space" })).toBe(false);
  });
});

vi.setConfig({ testTimeout: 20_000 });
