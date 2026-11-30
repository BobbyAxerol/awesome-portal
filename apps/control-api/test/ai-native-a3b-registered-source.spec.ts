/**
 * A3 U-R3 (BR-11, A3 §5.4, §5.5 item 6) · the registered source of a version
 * registered outside AI Native, in AI Native:
 * - the REAL reader re-checks membership, keeps the producer's typed
 *   outcomes and spells digests `sha256:<hex>`; the FIXTURE reader is a
 *   typed absence;
 * - `research.read_alpha_source` reads only a pinned ALPHA_VERSION, pages
 *   numbered lines with provenance, and answers a typed absence (no text)
 *   for the built-in kernel / retention gone / digest mismatch / oversize;
 *   it is offered to context v1 subsets only (no ANX-01 list changes);
 * - `drafts.create` origin REGISTERED_VERSION of an external version seeds a
 *   child draft from the exact stored bytes (lineage = the version), refuses
 *   typed when the bytes are not served, and never writes the registered
 *   bytes; a replayed key reads nothing new;
 * - the read-only editor route answers the same typed states.
 */

import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { buildManifest } from "../src/ai-native/context/manifest";
import {
  AI_NATIVE_REGISTERED_SOURCE_READER,
  FixtureRegisteredSourceReader,
  ResearchRegisteredSourceReader,
  type AiNativeRegisteredSourceReader,
} from "../src/ai-native/context/readers/alpha-source";
import { AiNativeRegisteredSourceSchema } from "../src/ai-native/drafts/drafts.contract";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import { sourceDigest } from "../src/ai-native/drafts/drafts.logic";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { TOOL_EGRESS_CLASSES } from "../src/ai-native/provider/egress-classes";
import { anx01ToolCandidates, toolsForMode, toolsForTask } from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor, ToolFailure, ToolRefusal, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { openApiValidator } from "./research-rf05-openapi";

const WS = "ws_a3b_src";
const USER = "usr_a3b_src";
const ALPHA = "imported-alpha";
const VERSION = "av_imported_alpha_1_0_0";
const SOURCE = 'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v1", "entrypoint": "alpha"}\n\ndef helper(values):\n    return values\n\ndef alpha(context):\n    return {}\n';
const HEX = createHash("sha256").update(Buffer.from(SOURCE, "utf8")).digest("hex");
const actor = { actorUserId: USER, workspaceId: WS };
const MEMBER = { isMember: vi.fn(async () => true) };

const available = { state: "AVAILABLE", alpha_id: ALPHA, alpha_version_id: VERSION, source_digest: HEX, byte_length: Buffer.byteLength(SOURCE), source_text: SOURCE,
  entrypoint: "alpha", lifecycle_state: "DRAFT", registered_at_utc_ms: 1_790_000_000_000, origin: "ALPHA_IMPORT", retention: "RETAINED_WITH_VERSION" } as const;

class StepClock extends AiNativeClock {
  t = 1_790_600_000_000;
  override now(): number { return (this.t += 7); }
}

function realReader(answer: unknown) {
  const registeredSource = vi.fn(async () => (answer instanceof Error ? Promise.reject(answer) : answer));
  return { reader: new ResearchRegisteredSourceReader(MEMBER as never, { registeredSource } as never), registeredSource };
}

function toolContext(pins: AiNativeContextRef[]): ToolExecutionContext {
  return { contextRevision: 1, manifest: buildManifest({ actorUserId: USER, workspaceId: WS, mode: "ASK", pinnedRefs: pins }), pinnedRefs: pins,
    actorUserId: USER, workspaceId: WS, nowUtcMs: 1_790_600_000_000 } as ToolExecutionContext;
}
const executorWith = (reader: unknown) => new AiNativeToolExecutor(null, { get: <T>(token: symbol): T | null => (token === AI_NATIVE_REGISTERED_SOURCE_READER ? reader as T : null) });
const PINNED: AiNativeContextRef[] = [{ ref_kind: "ALPHA_VERSION", ref: VERSION }];

function draftsWith(reader: AiNativeRegisteredSourceReader | null) {
  const store = new AiNativeDraftsMemoryStore();
  store.addMember(WS, USER);
  const drafts = new AiNativeDraftsService(store, new StepClock(), { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true" }, new AiNativeDraftTemplates(),
    null, null, null, null, null, null, reader);
  return { store, drafts };
}
let keySeq = 0;
const key = () => `a3b-src-key-${String(++keySeq).padStart(6, "0")}`;

describe("A3 U-R3 · registered source reader", () => {
  it("REAL: membership first, the producer's text with a sha256: digest; a non-member reads nothing", async () => {
    const { reader, registeredSource } = realReader(available);
    const read = await reader.read({ ...actor, nowUtcMs: 1, alphaId: ALPHA, alphaVersionId: VERSION });
    expect(read).toMatchObject({ state: "AVAILABLE", source_digest: `sha256:${HEX}`, source_text: SOURCE, retention: "RETAINED_WITH_VERSION" });
    expect(registeredSource).toHaveBeenCalledWith({ workspaceId: WS, actorUserId: USER }, { alphaId: ALPHA, alphaVersionId: VERSION });
    const outsider = new ResearchRegisteredSourceReader({ isMember: async () => false } as never, { registeredSource } as never);
    await expect(outsider.read({ ...actor, nowUtcMs: 1, alphaId: ALPHA, alphaVersionId: VERSION })).rejects.toMatchObject({ reason: "NOT_READABLE" });
    expect(registeredSource).toHaveBeenCalledTimes(1);
  });

  it("REAL: a 404/403 upstream is NOT_READABLE; an answer for another version is UNAVAILABLE; FIXTURE is a typed absence", async () => {
    for (const status of [404, 403]) {
      const { reader } = realReader(Object.assign(new Error("x"), { name: "ResearchAlphaImportError", code: status === 404 ? "RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND" : "RESEARCH_WORKSPACE_FORBIDDEN", status }));
      await expect(reader.read({ ...actor, nowUtcMs: 1, alphaId: ALPHA, alphaVersionId: VERSION })).rejects.toMatchObject({ reason: "NOT_READABLE" });
    }
    const { reader } = realReader({ ...available, alpha_version_id: "av_other_1_0_0" });
    await expect(reader.read({ ...actor, nowUtcMs: 1, alphaId: ALPHA, alphaVersionId: VERSION })).rejects.toMatchObject({ reason: "UNAVAILABLE" });
    expect(await new FixtureRegisteredSourceReader().read({ ...actor, nowUtcMs: 1, alphaId: ALPHA, alphaVersionId: VERSION }))
      .toMatchObject({ state: "NOT_AVAILABLE_IN_FIXTURE" });
  });
});

describe("A3 U-R3 · research.read_alpha_source", () => {
  it("reads only a pinned ALPHA_VERSION: unpinned is TOOL_REF_NOT_PINNED and the reader is never called", async () => {
    const { reader, registeredSource } = realReader(available);
    const refused = await executorWith(reader).execute("research.read_alpha_source", { alpha_id: ALPHA, alpha_version_id: VERSION },
      toolContext([{ ref_kind: "ALPHA", ref: ALPHA }])).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ToolRefusal);
    expect(refused).toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    expect(registeredSource).not.toHaveBeenCalled();
  });

  it("pages numbered lines with digest and provenance; a later page starts at next_line_from", async () => {
    const { reader } = realReader(available);
    const page = await executorWith(reader).execute("research.read_alpha_source", { alpha_id: ALPHA, alpha_version_id: VERSION }, toolContext(PINNED));
    const body = JSON.parse(page.content) as Record<string, unknown>;
    expect(body).toMatchObject({ alpha_id: ALPHA, alpha_version_id: VERSION, source_digest: `sha256:${HEX}`, origin: "ALPHA_IMPORT", retention: "RETAINED_WITH_VERSION",
      line_count: 7, next_line_from: null, entrypoint: "alpha" });
    expect(body.lines).toEqual(SOURCE.replace(/\n$/, "").split("\n").map((line, index) => `${index + 1}\t${line}`));
    expect(page.card).toMatchObject({ kind: "READ_RECEIPT", operation_id: "aiNativeRegisteredSourceGetV1", group: "alpha_source_version", source_kind: "REAL",
      complete: true, ref: { alpha_id: ALPHA, revision: VERSION } });
    const later = await executorWith(reader).execute("research.read_alpha_source", { alpha_id: ALPHA, alpha_version_id: VERSION, line_from: 6 }, toolContext(PINNED));
    expect((JSON.parse(later.content) as { lines: string[] }).lines).toEqual(["6\tdef alpha(context):", "7\t    return {}"]);
    expect(later.card).toMatchObject({ complete: false });
    await expect(executorWith(reader).execute("research.read_alpha_source", { alpha_id: ALPHA, alpha_version_id: VERSION, line_from: 99 }, toolContext(PINNED)))
      .rejects.toBeInstanceOf(ToolFailure);
  });

  it("a version without servable bytes is a typed absence on the receipt with no text", async () => {
    for (const answer of [
      { state: "NOT_PUBLISHED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_NOT_STORED" },
      { state: "REFUSED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_RETENTION_GONE" },
      { state: "REFUSED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_DIGEST_MISMATCH" },
      { state: "REFUSED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_TOO_LARGE", byte_length: 300_000, max_bytes: 262_144 },
    ]) {
      const { reader } = realReader(answer);
      const page = await executorWith(reader).execute("research.read_alpha_source", { alpha_id: ALPHA, alpha_version_id: VERSION }, toolContext(PINNED));
      expect(page.card).toMatchObject({ absence: { code: answer.reason_code } });
      expect(page.content).not.toContain("def alpha");
      expect(JSON.parse(page.content)).toMatchObject({ state: answer.state, code_digest: `sha256:${HEX}` });
    }
  });

  it("is a SOURCE-class tool of the context v1 subsets only; every ANX-01 candidate list is unchanged", () => {
    expect(TOOL_EGRESS_CLASSES["research.read_alpha_source"]).toBe("SOURCE");
    for (const mode of ["ASK", "BUILD"] as const) {
      expect(toolsForMode(mode).map((tool) => tool.name)).not.toContain("research.read_alpha_source");
      for (const kind of ["CHAT", "REVIEW", "AUTHORING"] as const) {
        for (const list of anx01ToolCandidates(mode, kind)) expect(list.map((tool) => tool.name)).not.toContain("research.read_alpha_source");
      }
    }
    const on = { FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_DRAFTS: "true" };
    expect(toolsForTask("AUTHORING", "ASK", on).map((tool) => tool.name)).toContain("research.read_alpha_source");
    expect(toolsForTask("CHAT", "ASK", on).map((tool) => tool.name)).toContain("research.read_alpha_source");
    expect(toolsForTask("REVIEW", "ASK", on).map((tool) => tool.name)).not.toContain("research.read_alpha_source");
    expect(toolsForTask("AUTHORING", "ASK", { ...on, FEATURE_AI_NATIVE_CONTEXT_V1: "false" }).map((tool) => tool.name)).not.toContain("research.read_alpha_source");
  });
});

describe("A3 U-R3 · child draft of a version registered outside AI Native", () => {
  it("seeds the child from the exact stored bytes; the origin names the version; the registered bytes are only read", async () => {
    const { reader, registeredSource } = realReader(available);
    const { drafts } = draftsWith(reader);
    const { draft } = await drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: key() });
    expect(draft.origin).toEqual({ kind: "REGISTERED_VERSION", alpha_version_id: VERSION });
    expect(draft.alpha_id).toBe(ALPHA);
    expect(draft.head.source_digest).toBe(sourceDigest(SOURCE));
    expect(draft.head.source_digest).toBe(`sha256:${HEX}`);
    expect(registeredSource).toHaveBeenCalledWith({ workspaceId: WS, actorUserId: USER }, { alphaId: null, alphaVersionId: VERSION });
    // The child is editable: a new revision changes the draft, never the version (the reader has no write).
    const revision = await drafts.revision(actor, draft.draft_id, draft.head.revision_id);
    expect(revision.source_text).toBe(SOURCE);
  });

  it("a replayed key answers from its receipt and reads nothing new", async () => {
    const { reader, registeredSource } = realReader(available);
    const { drafts } = draftsWith(reader);
    const k = key();
    const first = await drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: k });
    const again = await drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: k });
    expect(again).toMatchObject({ replayed: true, draft: { draft_id: first.draft.draft_id } });
    expect(registeredSource).toHaveBeenCalledTimes(1);
  });

  it("refuses typed when the bytes are not served, is neutral for a forbidden version, and keeps the built-in refusal", async () => {
    const refused = draftsWith(realReader({ state: "REFUSED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_DIGEST_MISMATCH" }).reader);
    const error = await refused.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: key() }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiNativeError);
    expect(error).toMatchObject({ code: "DRAFT_ORIGIN_NOT_READABLE", status: 422 });
    expect((error as Error).message).toContain("SOURCE_DIGEST_MISMATCH");
    expect(await refused.store.withActor(actor, "read", (tx) => tx.listDrafts(WS, {}, null, 10))).toEqual([]);
    const forbidden = draftsWith(new ResearchRegisteredSourceReader({ isMember: async () => false } as never, { registeredSource: vi.fn() } as never));
    await expect(forbidden.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: key() }))
      .rejects.toMatchObject({ code: "DRAFT_ORIGIN_NOT_READABLE" });
    const builtIn = draftsWith(realReader({ state: "NOT_PUBLISHED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_NOT_STORED" }).reader);
    await expect(builtIn.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: key() }))
      .rejects.toMatchObject({ code: "DRAFT_ORIGIN_BUILT_IN" });
    const none = draftsWith(null);
    await expect(none.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION }, idempotency_key: key() }))
      .rejects.toMatchObject({ code: "DRAFT_ORIGIN_NOT_READABLE" });
  });
});

describe("A3 U-R3 · read-only editor route body", () => {
  it("AVAILABLE and REFUSED bodies validate against zod and the OpenAPI document; a forbidden version is the neutral 404", async () => {
    const ok = await draftsWith(realReader(available).reader).drafts.registeredSource(actor, ALPHA, VERSION);
    expect(ok).toMatchObject({ schema_version: "ai_native.registered_source.v1", state: "AVAILABLE", line_count: 7, source_digest: `sha256:${HEX}` });
    expect(AiNativeRegisteredSourceSchema.safeParse(ok).success).toBe(true);
    openApiValidator("ai-native-session.openapi.json", "AiNativeRegisteredSource").assert(ok);
    const absent = await draftsWith(realReader({ state: "REFUSED", alpha_id: ALPHA, alpha_version_id: VERSION, code_digest: HEX, reason_code: "SOURCE_TOO_LARGE",
      byte_length: 300_000, max_bytes: 262_144 }).reader).drafts.registeredSource(actor, ALPHA, VERSION);
    expect(absent).toMatchObject({ state: "REFUSED", reason_code: "SOURCE_TOO_LARGE" });
    expect(absent).not.toHaveProperty("source_text");
    openApiValidator("ai-native-session.openapi.json", "AiNativeRegisteredSource").assert(absent);
    expect(ok.etag).not.toBe(absent.etag);
    const forbidden = draftsWith(new ResearchRegisteredSourceReader({ isMember: async () => false } as never, { registeredSource: vi.fn() } as never));
    await expect(forbidden.drafts.registeredSource(actor, ALPHA, VERSION)).rejects.toMatchObject({ status: 404 });
  });
});
