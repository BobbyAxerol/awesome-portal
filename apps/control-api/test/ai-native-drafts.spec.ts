/**
 * S4-B1 · workspace drafts, revisions and proposals without a database
 * (DX-113…DX-118, DX-126, DX-127).
 *
 * Proves: the two-letter ids and the zod / OpenAPI components agree; a draft
 * is created from each origin (the template is pinned by digest and equals
 * the upstream example byte for byte; a registered version opens only through
 * the S4-B2 port; the built-in alpha is refused); revisions are immutable and
 * history is kept; a stale expected head is a 409 with the current head; two
 * proposals applied concurrently leave exactly one ACCEPTED; applying again
 * with a fresh key replays the original receipt; a save makes an open
 * proposal STALE (derived); reject keeps the head; restore appends; a head
 * registered from this draft refuses writes; edits are validated; the draft
 * tools need a pinned DRAFT, refuse a proposal in Ask and stay bounded; the
 * routes answer 404 while the drafts flag is off; writes with a session emit
 * `snapshot.invalidated` (AUTHORING_CHANGED); proposal cards never enter the
 * exposure ledger.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import * as draftsContract from "../src/ai-native/drafts/drafts.contract";
import { draftsErrorDetails, DraftHeadConflict } from "../src/ai-native/drafts/drafts.errors";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import { applyEdits, DEFAULT_PLOT_BINDING, sourceDigest } from "../src/ai-native/drafts/drafts.logic";
import type { AiNativeDraftRegistrationLookup, DraftRegistrationFacts } from "../src/ai-native/drafts/drafts.ports";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AI_NATIVE_DRAFT_TOOL_SERVICES } from "../src/ai-native/drafts/drafts.tools";
import { AiNativeProposalsService } from "../src/ai-native/drafts/proposals.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { newAiNativeId } from "../src/ai-native/ids";
import { P04_DELTA_ALPHA_ID } from "../src/research/p04-delta.binding";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, toolsForMode } from "../src/ai-native/gateway/policy";
import { aiNativeToolRegistry } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { exposureRowsFor } from "../src/ai-native/profile/exposure.service";
import { draftAffordances } from "../src/ai-native/projection";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { EventRow } from "../src/ai-native/session.store";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const repoRoot = resolve(__dirname, "../../..");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
  paths: Record<string, Record<string, { operationId?: string }>>;
};

const WS = "ws_drafts_a";
const OTHER_WS = "ws_drafts_b";
const USER = "usr_drafts_a";
const PEER = "usr_drafts_peer";
const OTHER_USER = "usr_drafts_b";
const TEMPLATE_ID = "sma-regime-example@1.0.0";
const TEMPLATE_DIGEST = "sha256:03bd222551a803c56cc05e52dbbe549800350262d785a81fad928f03dd768652";
const actor = { actorUserId: USER, workspaceId: WS };
const peer = { actorUserId: PEER, workspaceId: WS };
const stranger = { actorUserId: OTHER_USER, workspaceId: OTHER_WS };
const config = { FEATURE_AI_NATIVE: "true" as const, FEATURE_AI_NATIVE_DRAFTS: "true" as const };
const summary = { title: "Add a volatility gate", adds: ["gate"], keeps: ["entrypoint"] };
let keySeq = 0;
const key = () => `drafts-key-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  constructor(private t = 1_790_600_000_000) {
    super();
  }
  override now(): number {
    this.t += 7;
    return this.t;
  }
}

const SID_FOR_AXIS = "ses_aaaaaaaaaaaaaaaaaaaa";

class FakeRegistrations implements AiNativeDraftRegistrationLookup {
  rows: DraftRegistrationFacts[] = [];
  async byDigest(_scope: unknown, digest: string) {
    return this.rows.find((row) => row.source_digest === digest) ?? null;
  }
  async byAlphaVersion(_scope: unknown, versionId: string) {
    return this.rows.find((row) => row.alpha_version_id === versionId) ?? null;
  }
}

function harness(options: { registrations?: AiNativeDraftRegistrationLookup; sessions?: AiNativeMemoryStore; fanout?: AiNativeEventsFanout; flags?: typeof config | { FEATURE_AI_NATIVE: "true"; FEATURE_AI_NATIVE_DRAFTS: "false" } } = {}) {
  const store = new AiNativeDraftsMemoryStore();
  store.addMember(WS, USER);
  store.addMember(WS, PEER);
  store.addMember(OTHER_WS, OTHER_USER);
  const clock = new StepClock();
  const drafts = new AiNativeDraftsService(store, clock, options.flags ?? config, new AiNativeDraftTemplates(), options.sessions ?? null, options.fanout ?? null, options.registrations ?? null);
  const proposals = new AiNativeProposalsService(store, clock, drafts);
  return { store, clock, drafts, proposals };
}
type Harness = ReturnType<typeof harness>;

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

async function blank(h: Harness, text = "a\nb\nc\n", extra: { session_id?: string; alpha_id?: string } = {}) {
  const { draft } = await h.drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: key(), ...extra });
  if (text === "") return { draft, head: draft.head };
  const { receipt } = await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: text, idempotency_key: key() });
  return { draft, head: receipt.revision };
}

async function propose(h: Harness, draftId: string, base: string, edits = [{ start_line: 2, end_line: 2, replacement: "B\n" }], title = summary.title) {
  return (await h.proposals.propose(actor, { sessionId: null, taskId: null, turnId: null }, { draft_id: draftId, base_revision_id: base, edits, summary: { ...summary, title } })).proposal;
}

function objectOf(schema: z.ZodTypeAny): z.AnyZodObject {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  if (!(current instanceof z.ZodObject)) throw new Error("not a zod object");
  return current;
}

// ---------------------------------------------------------------- contract

describe("S4-B1 · contract guards (DX-127)", () => {
  it("mints and validates the two-letter ids with their own length", () => {
    const cases: Array<[Parameters<typeof newAiNativeId>[0], z.ZodTypeAny]> = [
      ["dft", contract.AiNativeDraftIdSchema], ["dr", contract.AiNativeDraftRevisionIdSchema], ["pp", contract.AiNativeProposalIdSchema],
      ["pv", contract.AiNativePreviewIdSchema], ["vt", contract.AiNativeTestPreviewIdSchema], ["val", contract.AiNativeValidationIdSchema],
      ["reg", contract.AiNativeRegistrationIdSchema],
    ];
    for (const [prefix, schema] of cases) {
      const minted = newAiNativeId(prefix);
      expect(minted.startsWith(`${prefix}_`), prefix).toBe(true);
      expect(schema.safeParse(minted).success, minted).toBe(true);
      expect(schema.safeParse(`${minted}x`).success, `${minted}x`).toBe(false);
      expect(schema.safeParse(minted.slice(0, -1)).success).toBe(false);
    }
    expect(newAiNativeId("dr")).toHaveLength(23);
    expect(contract.AiNativeAnyPreviewIdSchema.safeParse(newAiNativeId("pv")).success).toBe(true);
    expect(contract.AiNativeAnyPreviewIdSchema.safeParse(newAiNativeId("vt")).success).toBe(true);
    expect(contract.AiNativeAnyPreviewIdSchema.safeParse(newAiNativeId("pp")).success).toBe(false);
    for (const component of ["AiNativeDraftRevisionId", "AiNativeProposalId", "AiNativePreviewId", "AiNativeTestPreviewId"]) {
      if (!openapi.components.schemas[component]) continue;
      openApiValidator(DOCUMENT, component).assert(newAiNativeId(component === "AiNativeDraftRevisionId" ? "dr" : component === "AiNativeProposalId" ? "pp" : component === "AiNativePreviewId" ? "pv" : "vt"));
    }
  });

  it("carries the DX-127 enum additions for S4-B1 and S4-B2", () => {
    expect(contract.AiNativeEffectClassSchema.options.slice(-3)).toEqual(["PREVIEW_CANDIDATE", "PROPOSE_CHANGE", "REGISTER_DRAFT"]);
    for (const action of ["drafts.create", "drafts.save_revision", "proposal.apply", "proposal.reject", "draft.restore", "preview.request", "authoring.validate", "alpha.register_draft"]) {
      expect(contract.AiNativeActionIdSchema.safeParse(action).success, action).toBe(true);
    }
    for (const code of ["DRAFT_HEAD_CONFLICT", "PROPOSAL_BASE_STALE", "DRAFT_HEAD_REGISTERED", "AI_NATIVE_DRAFTS_NOT_ENABLED"]) {
      expect(contract.AI_NATIVE_ERROR_CODES as readonly string[], code).toContain(code);
    }
    expect(contract.AiNativeInvalidationReasonSchema.options).toContain("AUTHORING_CHANGED");
    expect(contract.AI_NATIVE_PREVIEW_LABEL).toBe("Preview — not a QuantBT result");
  });

  it("agrees with the OpenAPI components on keys, required fields and sample verdicts", () => {
    const pairs: Array<[string, z.ZodTypeAny]> = [
      ["AiNativeDraft", draftsContract.AiNativeDraftSchema], ["AiNativeDraftRevision", draftsContract.AiNativeDraftRevisionSchema],
      ["AiNativeDraftRevisionHeader", draftsContract.AiNativeDraftRevisionHeaderSchema], ["AiNativeProposal", draftsContract.AiNativeProposalSchema],
      ["AiNativeProposalDetail", draftsContract.AiNativeProposalDetailSchema], ["AiNativeDraftCreateRequest", draftsContract.AiNativeDraftCreateRequestSchema],
      ["AiNativeDraftRevisionCreateRequest", draftsContract.AiNativeDraftRevisionCreateRequestSchema], ["AiNativeDraftRestoreRequest", draftsContract.AiNativeDraftRestoreRequestSchema],
      ["AiNativeProposalApplyRequest", draftsContract.AiNativeProposalApplyRequestSchema], ["AiNativeProposalRejectRequest", draftsContract.AiNativeProposalRejectRequestSchema],
      ["AiNativeDraftWriteReceipt", draftsContract.AiNativeDraftWriteReceiptSchema], ["AiNativePlotBinding", draftsContract.AiNativePlotBindingSchema],
      ["AiNativeProposalCard", contract.AiNativeProposalCardSchema], ["AiNativePreviewReceiptCard", contract.AiNativePreviewReceiptCardSchema],
    ];
    for (const [component, schema] of pairs) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document!.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      const required = Object.entries(shape).filter(([, field]) => !field.isOptional()).map(([name]) => name).sort();
      expect([...(document!.required ?? [])].sort(), component).toEqual(required);
    }
  });

  it("lists the eleven routes with their operation ids", () => {
    const ids = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId)).filter(Boolean);
    for (const id of ["aiNativeDraftCreateV1", "aiNativeDraftListV1", "aiNativeDraftGetV1", "aiNativeDraftRevisionListV1", "aiNativeDraftRevisionGetV1",
      "aiNativeDraftRevisionCreateV1", "aiNativeDraftRestoreV1", "aiNativeProposalListV1", "aiNativeProposalGetV1", "aiNativeProposalApplyV1", "aiNativeProposalRejectV1"]) {
      expect(ids, id).toContain(id);
    }
  });
});

// ------------------------------------------------------------------ create

describe("S4-B1 · create per origin (DX-118)", () => {
  it("creates a BLANK draft with an empty CREATE revision and the default binding", async () => {
    const h = harness();
    const { draft, replayed } = await h.drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: "create-blank-001" });
    expect(replayed).toBe(false);
    expect(draft.head).toMatchObject({ seq: 1, kind: "CREATE", source_digest: sourceDigest(""), byte_length: 0 });
    openApiValidator(DOCUMENT, "AiNativeDraft").assert(draft);
    const again = await h.drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: "create-blank-001" });
    expect(again.replayed).toBe(true);
    expect(again.draft.draft_id).toBe(draft.draft_id);
    const revision = await h.drafts.revision(actor, draft.draft_id, draft.head.revision_id);
    expect(revision.plot_binding).toEqual(DEFAULT_PLOT_BINDING);
  });

  it("pins the template by digest and keeps it byte-identical to the upstream example", async () => {
    const shipped = readFileSync(resolve(contractsRoot, "ai-native/templates/sma_regime_example.py"));
    const upstream = readFileSync(resolve(repoRoot, "upgrade/ai_native_loop/examples/sma_regime_example.py"));
    expect(shipped.equals(upstream)).toBe(true);
    expect(sourceDigest(shipped.toString("utf8"))).toBe(TEMPLATE_DIGEST);
    const h = harness();
    const { draft } = await h.drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: TEMPLATE_ID }, idempotency_key: key() });
    expect(draft.origin).toEqual({ kind: "TEMPLATE", template_id: TEMPLATE_ID, template_digest: TEMPLATE_DIGEST });
    expect(draft.head.source_digest).toBe(TEMPLATE_DIGEST);
    expect((await rejection(h.drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: "unknown@1.0.0" }, idempotency_key: key() }))).code).toBe("DRAFT_TEMPLATE_UNKNOWN");
  });

  it("forks a PARENT_REVISION with its bytes and refuses one from another workspace", async () => {
    const h = harness();
    const { head } = await blank(h, "x = 1\n", { alpha_id: "alpha-demo" });
    const { draft } = await h.drafts.create(actor, { origin: { kind: "PARENT_REVISION", parent_revision_id: head.revision_id }, idempotency_key: key() });
    expect(draft.head).toMatchObject({ source_digest: head.source_digest, seq: 1 });
    expect(draft.alpha_id).toBe("alpha-demo");
    const refused = await rejection(h.drafts.create(stranger, { origin: { kind: "PARENT_REVISION", parent_revision_id: head.revision_id }, idempotency_key: key() }));
    expect(refused.code).toBe("DRAFT_ORIGIN_NOT_READABLE");
  });

  it("opens a REGISTERED_VERSION only through the registration port", async () => {
    const without = harness();
    expect((await rejection(without.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: "av_alpha-demo_1" }, idempotency_key: key() }))).code).toBe("DRAFT_ORIGIN_NOT_READABLE");
    const registrations = new FakeRegistrations();
    const h = harness({ registrations });
    const { draft: source, head } = await blank(h, "y = 2\n");
    registrations.rows.push({ registration_id: newAiNativeId("reg"), alpha_id: "alpha-demo", alpha_version_id: "av_alpha-demo_1", source_digest: head.source_digest, draft_id: source.draft_id, revision_id: head.revision_id });
    const { draft } = await h.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: "av_alpha-demo_1" }, idempotency_key: key() });
    expect(draft.head.source_digest).toBe(head.source_digest);
    expect(draft.origin).toEqual({ kind: "REGISTERED_VERSION", alpha_version_id: "av_alpha-demo_1" });
  });

  it("refuses the built-in alpha as an origin", async () => {
    const h = harness();
    expect((await rejection(h.drafts.create(actor, { origin: { kind: "BLANK" }, alpha_id: P04_DELTA_ALPHA_ID, idempotency_key: key() }))).code).toBe("DRAFT_ORIGIN_BUILT_IN");
    expect((await rejection(h.drafts.create(actor, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: `av_${P04_DELTA_ALPHA_ID}_1` }, idempotency_key: key() }))).code).toBe("DRAFT_ORIGIN_BUILT_IN");
  });
});

// --------------------------------------------------------------- revisions

describe("S4-B1 · revisions, CAS and restore (DX-113, DX-115)", () => {
  it("keeps revisions immutable and answers a stale head with a 409 carrying the current head", async () => {
    const h = harness();
    const { draft, head } = await blank(h, "one\n");
    const first = await h.drafts.revision(actor, draft.draft_id, head.revision_id);
    await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "two\n", idempotency_key: key() });
    expect(await h.drafts.revision(actor, draft.draft_id, head.revision_id)).toEqual(first);
    const conflict = await rejection(h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "three\n", idempotency_key: key() }));
    expect(conflict).toBeInstanceOf(DraftHeadConflict);
    expect(conflict.status).toBe(409);
    const current = (await h.drafts.get(actor, draft.draft_id)).head;
    const details = draftsErrorDetails(conflict);
    expect(details).toEqual({ current_head_revision_id: current.revision_id, current_head_seq: current.seq, current_head_digest: current.source_digest });
    openApiValidator(DOCUMENT, "AiNativeDraftsError").assert({ error: { code: conflict.code, message: conflict.message }, request_id: "req-1", details });
    expect(h.store.state.revisions.filter((row) => row.draft_id === draft.draft_id).map((row) => row.seq)).toEqual([1, 2, 3]);
  });

  it("lets only the owner write; a peer reads; a stranger gets the neutral 404", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    expect((await h.drafts.get(peer, draft.draft_id)).draft_id).toBe(draft.draft_id);
    expect((await rejection(h.drafts.saveRevision(peer, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "z\n", idempotency_key: key() }))).status).toBe(403);
    expect((await rejection(h.drafts.get(stranger, draft.draft_id))).status).toBe(404);
  });

  it("refuses an oversized source with 413 and stores nothing", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    const big = "x".repeat(262_145);
    const refused = await rejection(h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: big, idempotency_key: key() }));
    expect([refused.code, refused.status]).toEqual(["DRAFT_SOURCE_TOO_LARGE", 413]);
    expect(h.store.state.revisions.filter((row) => row.draft_id === draft.draft_id)).toHaveLength(2);
  });

  it("restores an earlier revision as a new RESTORE revision and keeps the history", async () => {
    const h = harness();
    const { draft, head } = await blank(h, "v1\n");
    const { receipt } = await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "v2\n", idempotency_key: key() });
    const restored = await h.drafts.restore(actor, draft.draft_id, { restore_revision_id: head.revision_id, expected_head_revision_id: receipt.revision.revision_id, idempotency_key: key() });
    expect(restored.receipt.revision).toMatchObject({ seq: 4, kind: "RESTORE", source_digest: head.source_digest, restored_from_revision_id: head.revision_id });
    const page = await h.drafts.revisions(actor, draft.draft_id, undefined);
    expect(page.items.map((item) => item.seq)).toEqual([4, 3, 2, 1]);
    const foreign = await blank(h, "other\n");
    const refused = await rejection(h.drafts.restore(actor, draft.draft_id, { restore_revision_id: foreign.head.revision_id, expected_head_revision_id: restored.receipt.revision.revision_id, idempotency_key: key() }));
    expect(refused.code).toBe("RESTORE_REVISION_NOT_IN_DRAFT");
  });

  it("refuses every head move once the head is registered from this draft, and not from another draft", async () => {
    const registrations = new FakeRegistrations();
    const h = harness({ registrations });
    const { draft, head } = await blank(h, "locked\n");
    const proposal = await propose(h, draft.draft_id, head.revision_id, [{ start_line: 1, end_line: 1, replacement: "changed\n" }]);
    registrations.rows.push({ registration_id: newAiNativeId("reg"), alpha_id: "alpha-demo", alpha_version_id: "av_alpha-demo_7", source_digest: head.source_digest, draft_id: draft.draft_id, revision_id: head.revision_id });
    const save = await rejection(h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "x\n", idempotency_key: key() }));
    expect([save.code, save.status]).toEqual(["DRAFT_HEAD_REGISTERED", 409]);
    expect(draftsErrorDetails(save)).toEqual({ registered_alpha_version_id: "av_alpha-demo_7" });
    const apply = await rejection(h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() }));
    expect(apply.code).toBe("DRAFT_HEAD_REGISTERED");
    expect((await h.drafts.get(actor, draft.draft_id)).registration).toMatchObject({ state: "DRAFT", alpha_version_id: "av_alpha-demo_7" });
    // The same bytes in a child draft are not locked: the child moves freely.
    const child = await h.drafts.create(actor, { origin: { kind: "PARENT_REVISION", parent_revision_id: head.revision_id }, idempotency_key: key() });
    await expect(h.drafts.saveRevision(actor, child.draft.draft_id, { expected_head_revision_id: child.draft.head.revision_id, source_text: "child\n", idempotency_key: key() })).resolves.toBeDefined();
  });
});

describe("S4-B1 · registration racing the head gate (BR-56)", () => {
  /** A port that answers "not registered" and then lets S4-B2 commit a registration of those bytes: the race window after headGate. */
  function racingHarness() {
    let arm: { draftId: string; revisionId: string } | null = null;
    let store: AiNativeDraftsMemoryStore | null = null;
    const registrations: AiNativeDraftRegistrationLookup = {
      byDigest: async (_scope, digest) => {
        if (arm && store) {
          store.addRegistration({ registration_id: newAiNativeId("reg"), workspace_id: WS, draft_id: arm.draftId, source_digest: digest, alpha_version_id: "av_alpha-demo_9" });
          arm = null;
        }
        return null;
      },
      byAlphaVersion: async () => null,
    };
    const h = harness({ registrations });
    store = h.store;
    return { h, armFor: (draftId: string, revisionId: string) => { arm = { draftId, revisionId }; } };
  }

  it("refuses a save, a restore and an apply whose head was registered after the gate read", async () => {
    const { h, armFor } = racingHarness();
    const { draft, head } = await blank(h, "r1\n");
    const proposal = await propose(h, draft.draft_id, head.revision_id, [{ start_line: 1, end_line: 1, replacement: "r2\n" }]);
    armFor(draft.draft_id, head.revision_id);
    const save = await rejection(h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "x\n", idempotency_key: key() }));
    expect([save.code, save.status]).toEqual(["DRAFT_HEAD_REGISTERED", 409]);
    expect(draftsErrorDetails(save)).toEqual({ registered_alpha_version_id: "av_alpha-demo_9" });
    const restore = await rejection(h.drafts.restore(actor, draft.draft_id, { restore_revision_id: draft.head.revision_id, expected_head_revision_id: head.revision_id, idempotency_key: key() }));
    expect(restore.code).toBe("DRAFT_HEAD_REGISTERED");
    const apply = await rejection(h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() }));
    expect(apply.code).toBe("DRAFT_HEAD_REGISTERED");
    expect((await h.drafts.get(actor, draft.draft_id)).head.revision_id).toBe(head.revision_id);
    expect(h.store.state.states.filter((row) => row.state === "ACCEPTED")).toHaveLength(0);
  });

  it("does not lock a draft for a registration of the same bytes made from another draft", async () => {
    const h = harness();
    const { draft, head } = await blank(h, "same\n");
    h.store.addRegistration({ registration_id: newAiNativeId("reg"), workspace_id: WS, draft_id: newAiNativeId("dft"), source_digest: head.source_digest, alpha_version_id: "av_alpha-demo_3" });
    await expect(h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "next\n", idempotency_key: key() })).resolves.toBeDefined();
  });
});

// S12-P9 (DX-338, recheck code review HIGH-1)
describe("S12-P9 · the read model says which draft is locked by its registration (`registration.locked`)", () => {
  it("only the registering draft reads locked; a Branch-to-edit child (PARENT_REVISION) with the same bytes reads DRAFT, not locked, and saves", async () => {
    const registrations = new FakeRegistrations();
    const h = harness({ registrations });
    const { draft, head } = await blank(h, "registered\n");
    registrations.rows.push({ registration_id: newAiNativeId("reg"), alpha_id: "alpha-demo", alpha_version_id: "av_alpha-demo_5", source_digest: head.source_digest, draft_id: draft.draft_id, revision_id: head.revision_id });
    const parent = await h.drafts.get(actor, draft.draft_id);
    expect(parent.registration).toMatchObject({ state: "DRAFT", alpha_version_id: "av_alpha-demo_5", locked: true });
    const child = (await h.drafts.create(actor, { origin: { kind: "PARENT_REVISION", parent_revision_id: head.revision_id }, idempotency_key: key() })).draft;
    const read = await h.drafts.get(actor, child.draft_id);
    expect(read.registration).toMatchObject({ state: "DRAFT", alpha_version_id: "av_alpha-demo_5", locked: false });
    expect((await h.drafts.list(actor, {})).items.find((item) => item.draft_id === child.draft_id)?.registration.locked).toBe(false);
    await expect(h.drafts.saveRevision(actor, child.draft_id, { expected_head_revision_id: read.head.revision_id, source_text: "edited\n", idempotency_key: key() })).resolves.toBeDefined();
    expect((await h.drafts.get(actor, child.draft_id)).registration).toMatchObject({ state: "NOT_REGISTERED", locked: false });
  });

  it("the snapshot axis carries the same lock for the session draft", async () => {
    const registrations = new FakeRegistrations();
    const h = harness({ registrations });
    const { draft, head } = await blank(h, "axis\n");
    registrations.rows.push({ registration_id: newAiNativeId("reg"), alpha_id: "alpha-demo", alpha_version_id: "av_alpha-demo_6", source_digest: head.source_digest, draft_id: draft.draft_id, revision_id: head.revision_id });
    const child = (await h.drafts.create(actor, { origin: { kind: "PARENT_REVISION", parent_revision_id: head.revision_id }, idempotency_key: key() })).draft;
    const pin = (id: string) => [{ ref_kind: "DRAFT" as const, ref: id }] as never;
    const parentAxis = await h.drafts.read(USER, WS, SID_FOR_AXIS, pin(draft.draft_id), 1);
    const childAxis = await h.drafts.read(USER, WS, SID_FOR_AXIS, pin(child.draft_id), 1);
    if (!parentAxis || !("draft" in parentAxis.axes) || !childAxis || !("draft" in childAxis.axes)) {
      throw new Error("Both pinned drafts must publish their registration axis");
    }
    expect(parentAxis.axes.draft.registration).toEqual({ state: "DRAFT", alpha_version_id: "av_alpha-demo_6", locked: true });
    expect(childAxis.axes.draft.registration).toEqual({ state: "DRAFT", alpha_version_id: "av_alpha-demo_6", locked: false });
  });
});
// end S12-P9

// --------------------------------------------------------------- proposals

describe("S4-B1 · proposals (DX-114, DX-116)", () => {
  it("applies exactly one of two concurrent proposals; the other is a 409 PROPOSAL_BASE_STALE", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    const first = await propose(h, draft.draft_id, head.revision_id, [{ start_line: 1, end_line: 1, replacement: "A\n" }], "first");
    const second = await propose(h, draft.draft_id, head.revision_id, [{ start_line: 3, end_line: 3, replacement: "C\n" }], "second");
    const outcomes = await Promise.allSettled([first, second].map((proposal) =>
      h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() })));
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const failed = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
    expect((failed.reason as AiNativeError).status).toBe(409);
    expect(["PROPOSAL_BASE_STALE", "DRAFT_HEAD_CONFLICT"]).toContain((failed.reason as AiNativeError).code);
    expect(h.store.state.states.filter((row) => row.state === "ACCEPTED")).toHaveLength(1);
  });

  it("keeps the unique key as the last line of defence when units interleave", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    h.store.concurrent = true;
    const outcomes = await Promise.allSettled(["p\n", "q\n"].map((text) =>
      h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: text, idempotency_key: key() })));
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(((outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult).reason as AiNativeError).code).toBe("DRAFT_HEAD_CONFLICT");
    expect(h.store.state.revisions.filter((row) => row.draft_id === draft.draft_id && row.seq === 3)).toHaveLength(1);
  });

  it("replays the original receipt when an ACCEPTED proposal is applied again with a fresh key", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    const proposal = await propose(h, draft.draft_id, head.revision_id);
    const applied = await h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() });
    expect(applied.receipt.revision).toMatchObject({ kind: "APPLY", proposal_id: proposal.proposal_id });
    expect((await h.drafts.revision(actor, draft.draft_id, applied.receipt.revision.revision_id)).source_text).toBe("a\nB\nc\n");
    const again = await h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() });
    expect(again.replayed).toBe(true);
    expect(again.receipt.revision.revision_id).toBe(applied.receipt.revision.revision_id);
    expect(h.store.state.revisions.filter((row) => row.draft_id === draft.draft_id)).toHaveLength(3);
    const wrong = await rejection(h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: TEMPLATE_DIGEST, idempotency_key: key() }));
    expect(wrong.status).toBe(409);
  });

  it("derives STALE after a save, refuses to apply it, and dedupes an identical open proposal", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    const proposal = await propose(h, draft.draft_id, head.revision_id);
    const dedupe = await h.proposals.propose(actor, { sessionId: null, taskId: null, turnId: null }, { draft_id: draft.draft_id, base_revision_id: head.revision_id, edits: [{ start_line: 2, end_line: 2, replacement: "B\n" }], summary });
    expect(dedupe).toMatchObject({ deduplicated: true, proposal: { proposal_id: proposal.proposal_id } });
    await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "a\nb\nc\nd\n", idempotency_key: key() });
    const detail = await h.proposals.get(actor, proposal.proposal_id);
    expect(detail).toMatchObject({ state: "PROPOSED", derived_stale: true, candidate_text: "a\nB\nc\n" });
    openApiValidator(DOCUMENT, "AiNativeProposalDetail").assert(detail);
    const stale = await h.proposals.list(actor, draft.draft_id, { state: "STALE" });
    expect(stale.items.map((item) => item.proposal_id)).toEqual([proposal.proposal_id]);
    const refused = await rejection(h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: (await h.drafts.get(actor, draft.draft_id)).head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() }));
    expect(refused.code).toBe("PROPOSAL_BASE_STALE");
    expect(draftsErrorDetails(refused)).toMatchObject({ proposal_base_revision_id: head.revision_id, proposal_base_digest: head.source_digest });
  });

  it("rejects without moving the head and refuses a proposal on a base that is not the head", async () => {
    const h = harness();
    const { draft, head } = await blank(h);
    const proposal = await propose(h, draft.draft_id, head.revision_id);
    const rejected = await h.proposals.reject(actor, proposal.proposal_id, { reason: "not now", idempotency_key: key() });
    expect(rejected.proposal.state).toBe("REJECTED");
    expect((await h.drafts.get(actor, draft.draft_id)).head.revision_id).toBe(head.revision_id);
    expect((await rejection(h.proposals.apply(actor, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() }))).code).toBe("PROPOSAL_NOT_OPEN");
    const first = (await h.drafts.revisions(actor, draft.draft_id, undefined)).items.at(-1)!;
    expect((await rejection(propose(h, draft.draft_id, first.revision_id))).code).toBe("PROPOSAL_BASE_STALE");
  });

  it("validates edits: overlap, out of range, size", () => {
    const base = "1\n2\n3\n";
    const code = (run: () => unknown) => {
      try {
        run();
        return null;
      } catch (error) {
        return (error as AiNativeError).code;
      }
    };
    expect(applyEdits(base, [{ start_line: 4, end_line: 3, replacement: "4\n" }])).toBe("1\n2\n3\n4\n");
    expect(applyEdits(base, [{ start_line: 1, end_line: 0, replacement: "0" }, { start_line: 2, end_line: 2, replacement: "" }])).toBe("0\n1\n3\n");
    expect(code(() => applyEdits(base, [{ start_line: 1, end_line: 2, replacement: "x" }, { start_line: 2, end_line: 3, replacement: "y" }]))).toBe("PROPOSAL_EDIT_INVALID");
    expect(code(() => applyEdits(base, [{ start_line: 5, end_line: 5, replacement: "x" }]))).toBe("PROPOSAL_EDIT_INVALID");
    expect(code(() => applyEdits(base, [{ start_line: 1, end_line: 4, replacement: "x" }]))).toBe("PROPOSAL_EDIT_INVALID");
    expect(code(() => applyEdits(base, [{ start_line: 1, end_line: 1, replacement: "x".repeat(65_537) }]))).toBe("PROPOSAL_EDIT_INVALID");
    expect(code(() => applyEdits(base, Array.from({ length: 65 }, (_, index) => ({ start_line: 1 + index, end_line: index, replacement: "x" }))))).toBe("PROPOSAL_EDIT_INVALID");
    expect(draftsContract.AiNativeProposalEditSchema.safeParse({ start_line: 3, end_line: 1, replacement: "" }).success).toBe(false);
  });
});

// ------------------------------------------------------------------- tools

describe("S4-B1 · draft tools (DX-126, Q-07)", () => {
  function context(pins: AiNativeContextRef[], sessionId?: string): ToolExecutionContext {
    return { contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS, nowUtcMs: 1_790_700_000_000, sessionId, attemptId: "att_abcdefghijklmnopqrst", toolCallId: "tc_drafts01" };
  }
  const executor = (h: Harness) => new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_DRAFT_TOOL_SERVICES ? ({ drafts: h.drafts, proposals: h.proposals } as T) : null) });

  it("appends two catalog rows; propose is Build only (BUILD_MODE_REQUIRED in Ask) and not offered in Ask", () => {
    const rows = AI_NATIVE_TOOL_CATALOG.filter((tool) => tool.name.startsWith("draft."));
    expect(rows.map((tool) => [tool.name, tool.effect_class, tool.modes ?? null])).toEqual([["draft.read", "READ_AUTHORIZED", null], ["draft.propose_change", "PROPOSE_CHANGE", ["BUILD"]]]);
    for (const tool of rows) expect(aiNativeToolRegistry()[tool.name], tool.name).toBeDefined();
    const args = { draft_id: newAiNativeId("dft"), base_revision_id: newAiNativeId("dr"), edits: [{ start_line: 1, end_line: 1, replacement: "x" }], summary };
    expect(checkToolCall({ name: "draft.propose_change", arguments: args, arguments_complete: true }, "ASK")).toMatchObject({ ok: false, outcome: "DENIED", failure_code: "BUILD_MODE_REQUIRED" });
    expect(checkToolCall({ name: "draft.propose_change", arguments: args, arguments_complete: true }, "BUILD")).toMatchObject({ ok: true });
    expect(toolsForMode("ASK").map((tool) => tool.name)).not.toContain("draft.propose_change");
    expect(toolsForMode("ASK").map((tool) => tool.name)).toContain("draft.read");
    expect(checkToolCall({ name: "draft.read", arguments: { draft_id: args.draft_id, max_chars: 9_000 }, arguments_complete: true }, "ASK")).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
  });

  it("refuses an unpinned draft, reads a pinned one bounded with a continuation, and proposes a PROPOSAL card", async () => {
    const h = harness();
    const text = Array.from({ length: 2_000 }, (_, index) => `line_${index + 1} = ${index}`).join("\n") + "\n";
    const { draft, head } = await blank(h, text);
    const tools = executor(h);
    await expect(tools.execute("draft.read", { draft_id: draft.draft_id }, context([]))).rejects.toMatchObject({ outcome: "DENIED", failureCode: "TOOL_REF_NOT_PINNED" });
    const pins: AiNativeContextRef[] = [{ ref_kind: "DRAFT", ref: draft.draft_id } as AiNativeContextRef];
    const read = await tools.execute("draft.read", { draft_id: draft.draft_id }, context(pins));
    expect(read.content.length).toBeLessThanOrEqual(8_192);
    const card = read.card as contract.AiNativeReadReceipt;
    expect(card).toMatchObject({ kind: "READ_RECEIPT", group: "workspace_draft", operation_id: "aiNativeDraftRevisionGetV1", complete: false, truncated: true, ref: { draft_id: draft.draft_id, revision: head.revision_id } });
    expect(card.continuation).toMatch(/^line:\d+$/);
    const from = Number(card.continuation!.slice(5));
    const next = await tools.execute("draft.read", { draft_id: draft.draft_id, line_from: from }, context(pins));
    expect(next.content).toContain(`${from}\\tline_${from} = ${from - 1}`);
    const proposed = await tools.execute("draft.propose_change", { draft_id: draft.draft_id, base_revision_id: head.revision_id, edits: [{ start_line: 1, end_line: 1, replacement: "line_1 = 100\n" }], summary }, context(pins));
    expect(contract.AiNativeProposalCardSchema.safeParse(proposed.card).success).toBe(true);
    expect(proposed.card).toMatchObject({ kind: "PROPOSAL", draft_id: draft.draft_id, base_revision_id: head.revision_id, state: "PROPOSED" });
    expect((await h.drafts.get(actor, draft.draft_id)).head.revision_id).toBe(head.revision_id);
  });

  it("fails typed and reads nothing while the drafts flag is off", async () => {
    const h = harness({ flags: { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "false" } });
    const id = newAiNativeId("dft");
    await expect(executor(h).execute("draft.read", { draft_id: id }, context([{ ref_kind: "DRAFT", ref: id } as AiNativeContextRef]))).rejects.toMatchObject({ failureCode: "AI_NATIVE_DRAFTS_NOT_ENABLED" });
  });

  it("never ledgers a PROPOSAL card as an exposure", () => {
    const card = { kind: "PROPOSAL", proposal_id: newAiNativeId("pp"), draft_id: newAiNativeId("dft"), base_revision_id: newAiNativeId("dr"), payload_digest: TEMPLATE_DIGEST, title: "t", adds: [], keeps: [], state: "PROPOSED" };
    expect(contract.AiNativeToolCardSchema.safeParse(card).success).toBe(true);
    const event = { type: "tool.call.completed", task_id: null, turn_id: null, payload: { card, tool_call_id: "tc_1", truncated: false } } as unknown as EventRow;
    expect(exposureRowsFor({ session_id: "ses_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS }, [event], 1)).toEqual([]);
  });
});

// -------------------------------------------------- snapshot and affordances

describe("S4-B1 · snapshot invalidation and affordances (DX-127)", () => {
  it("emits one snapshot.invalidated AUTHORING_CHANGED per committed write on the actor's session", async () => {
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    const fanout = new AiNativeEventsFanout();
    const clock = new StepClock();
    const service = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
    const created = await service.create({ actorUserId: USER }, { workspace_id: WS, mode: "BUILD", idempotency_key: "drafts-session-01" }, WS);
    const sessionId = created.session.session_id;
    const h = harness({ sessions, fanout });
    h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const { draft } = await h.drafts.create(actor, { origin: { kind: "BLANK" }, session_id: sessionId, idempotency_key: key() });
    const saved = await h.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: "s\n", idempotency_key: key() });
    expect(saved.receipt.snapshot_revision).toBeGreaterThan(0);
    const page = await service.activity({ actorUserId: USER }, sessionId, { after_seq: 0, limit: 200 });
    const invalidated = (page.body.items as AiNativeEvent[]).filter((event) => event.type === "snapshot.invalidated");
    expect(invalidated.map((event) => (event.payload as { reason_code: string }).reason_code)).toEqual(["AUTHORING_CHANGED", "AUTHORING_CHANGED"]);
    for (const event of invalidated) expect(contract.AiNativeEventSchema.safeParse(event).success).toBe(true);
    const foreign = await rejection(h.drafts.create(actor, { origin: { kind: "BLANK" }, session_id: "ses_bbbbbbbbbbbbbbbbbbbb", idempotency_key: key() }));
    expect(foreign.status).toBe(404);
  });

  it("derives the five affordances with closed reasons", () => {
    const byId = (input: Parameters<typeof draftAffordances>[0]) => Object.fromEntries(draftAffordances(input).map((item) => [item.action_id, item]));
    const none = byId({ contextRevision: 3, draft: null, proposal: null });
    expect(Object.keys(none).sort()).toEqual(["draft.restore", "drafts.create", "drafts.save_revision", "proposal.apply", "proposal.reject"]);
    expect(none["drafts.create"]).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" });
    expect(none["drafts.save_revision"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_DRAFT" });
    const locked = byId({ contextRevision: 3, draft: { draft_id: newAiNativeId("dft"), head_seq: 2, owned: true, locked: true }, proposal: { proposal_id: newAiNativeId("pp"), state: "STALE" } });
    expect(locked["drafts.save_revision"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_HEAD_REGISTERED" });
    expect(locked["proposal.apply"]?.enabled).toBe(false);
    for (const item of draftAffordances({ contextRevision: 3, draft: null, proposal: null })) {
      expect(contract.AiNativeActionAffordanceSchema.safeParse(item).success, item.action_id).toBe(true);
    }
  });
});

// -------------------------------------------------------------------- flag

async function boot(drafts: "true" | "false") {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: drafts } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

const ROUTES: Array<["GET" | "POST", string]> = [
  ["POST", "/api/v1/quantbt/ai-native/drafts"],
  ["GET", "/api/v1/quantbt/ai-native/drafts"],
  ["GET", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa"],
  ["GET", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/revisions"],
  ["POST", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/revisions"],
  ["GET", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/revisions/dr_aaaaaaaaaaaaaaaaaaaa"],
  ["POST", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/restore"],
  ["GET", "/api/v1/quantbt/ai-native/drafts/dft_aaaaaaaaaaaaaaaaaaaa/proposals"],
  ["GET", "/api/v1/quantbt/ai-native/proposals/pp_aaaaaaaaaaaaaaaaaaaa"],
  ["POST", "/api/v1/quantbt/ai-native/proposals/pp_aaaaaaaaaaaaaaaaaaaa/apply"],
  ["POST", "/api/v1/quantbt/ai-native/proposals/pp_aaaaaaaaaaaaaaaaaaaa/reject"],
];

describe("S4-B1 · the eleven routes are gated by FEATURE_AI_NATIVE_DRAFTS", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot("false");
    on = await boot("true");
  });

  afterAll(async () => {
    for (const item of [off, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 AI_NATIVE_DRAFTS_NOT_ENABLED with the flag off and 401 without a Portal session with it on", async () => {
    for (const [method, url] of ROUTES) {
      const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-s4b1-1" }, payload: method === "GET" ? undefined : {} });
      expect(gated.statusCode, `${method} ${url}`).toBe(404);
      expect(gated.json()).toEqual({ error: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE }, request_id: "req-s4b1-1" });
      const anonymous = await on.app.inject({ method, url, payload: method === "GET" ? undefined : {} });
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
    }
  });
});
