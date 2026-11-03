/**
 * S12-P13 · p13a · context, packs, checkpoints and cross-user reads on the cell, as the member `cell-researcher` (role USER)
 * and the non-member `cell-outsider` for the negatives. No QuantBT run is made. Lane BROWSER_DOMAIN_REAL; the agent is the
 * scripted TEST_ADAPTER.
 *
 *  1. QE-T065 / QE-T066 (I+D): the instruction / skill / runtime packs each attempt was compiled with, as the browser reads them
 *     (snapshot `context.manifest.instruction` ref + digest drawn on 01's manifest; usage `attempts[].context`), against
 *     `packs-manifest.v1.json`: CHAT, ANALYSIS (02) and AUTHORING (03) on the imported route (a pinned DRAFT) and AUTHORING on
 *     the built-in Delta RSI route (the built-in alpha pinned); the imported route never gets the built-in pack and back.
 *  2. QE-T069 / QE-T071 (A+D, I+D+A): one long session with at least two COMPACTION checkpoints (threshold, then a pin change
 *     that rebases it, then another threshold): the chain, the cumulative working state (refs, receipts), the exposure closure,
 *     the attempts' `compaction_checkpoint_id`, `prefix_fingerprint` / `prefix_change` (stable while nothing changes, invalidated
 *     by a compaction or a pin change), the token estimate within the context budget, and the usage ledger (FINAL counted once,
 *     unknown never 0, session = sum of tasks), read back after a reload and on 06 Details.
 *  3. QE-T070 (D+F, cross-user half): the member's agent reads the member's draft (READ_RECEIPT at the head revision); the
 *     non-member's agent asking for the same draft is refused typed with nothing of the member's read in its session; after a
 *     new revision the member's next read names the new head, never the stale one.
 *
 * Setup through the API (not under test, A2 §11.3): drafts, a saved draft revision, and the pins.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const MANIFEST = JSON.parse(readFileSync(join(REPO, "packages", "contracts", "ai-native", "evals", "packs-manifest.v1.json"), "utf8")) as {
  packs: { ref: string; kind: string; digest: string; required_tools: string[]; applies_to: { task_kinds: string[]; route: string | null; condition: string } }[];
};
const BUILTIN_ALPHA = "delta-rsi-polynomial-alpha";
const FILLER = Array.from({ length: 260 }, (_, n) => `QE-P13a filler line ${n} keeps this turn long enough for the retained budget.`).join(" ").slice(0, 15_000);
const CONTEXT_BUDGET_TOKENS = 32_000; // context/context-ledger.ts AI_NATIVE_CONTEXT_BUDGET_TOKENS

test.setTimeout(50 * 60_000);

type Ref = { ref_kind: string; ref: string };
type ActivityEvent = { sequence: number; type: string; task_id: string | null; turn_id: string | null; attempt_id: string | null; payload: Record<string, unknown> };
type AttemptContext = { instruction_pack_ref: string; skill_refs: string[]; runtime_pack_ref: string | null; tool_subset_ref: string; prefix_fingerprint: string | null; prefix_change: string; cache_policy_ref: string; reuse_intent: string; compaction_checkpoint_id: string | null; token_estimate_total: number; estimate: boolean };
type Counters = { ordinary_input_tokens: number | null; cache_read_input_tokens: number | null; cache_write_input_tokens: number | null; output_tokens: number | null; input_total_tokens?: number | null };
type UsageAttempt = { attempt_id: string; turn_id: string; availability: string; final: boolean; receipts: number; counters: Counters; context?: AttemptContext };
type UsageTask = { task_id: string; availability: string; counters: Counters; attempts: UsageAttempt[] };
type Usage = { availability: string; counters: Counters; tasks: UsageTask[] };
type Compaction = { checkpoint_id: string; task_id: string; turn_id: string; created_at_utc_ms: number; covers: { from_turn_id: string; through_turn_id: string; turn_count: number }; previous_compaction_id: string | null;
  working_state: { pinned_refs: Ref[]; tool_receipts: { tool_call_id: string; operation_id: string; ref: string }[] }; exposure_closure: { exposure_count: number; policy: string; truncated: boolean }; digest: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function snapshotOf(context: BrowserContext, sessionId: string) {
  return (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await snapshotOf(context, sessionId);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
}

/** One composer message; returns the accepted task id from the server's answer. */
async function send(page: Page, text: string): Promise<string> {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const body = await response.json();
  return (body.task?.task_id ?? body.receipt?.task?.task_id ?? body.first_turn?.task?.task_id ?? "") as string;
}

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

/** Waits for the reply of the message just sent: a new AGENT turn on screen, then the server's task axis settled. */
async function sendAndSettle(page: Page, context: BrowserContext, sessionId: string, text: string): Promise<string> {
  await page.getByRole("tab", { name: "Conversation" }).first().click(); // the agent tab is remembered across screens
  const turns = page.locator("[data-turn][data-role='AGENT']");
  const before = await turns.count();
  const taskId = await send(page, text);
  await expect.poll(async () => turns.count(), { timeout: 180_000 }).toBeGreaterThan(before);
  await settled(context, sessionId);
  return taskId;
}

async function activity(context: BrowserContext, sessionId: string, after = 0): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = [];
  let cursor = after;
  for (let n = 0; n < 40; n += 1) {
    const body = await (await context.request.get(`${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`)).json();
    out.push(...((body.items ?? []) as ActivityEvent[]));
    if (!body.has_more || body.next_after_seq === null || body.next_after_seq === undefined) break;
    cursor = body.next_after_seq as number;
  }
  return out;
}

const usageOf = async (context: BrowserContext, sessionId: string): Promise<Usage> => (await context.request.get(`${API}/sessions/${sessionId}/usage`)).json();
const attemptsOf = (usage: Usage, taskId: string) => usage.tasks.find((task) => task.task_id === taskId)?.attempts ?? [];
const lastContextOf = (usage: Usage, taskId: string): AttemptContext => {
  const attempt = attemptsOf(usage, taskId).at(-1);
  expect(attempt?.context, `attempt context of task ${taskId}`).toBeTruthy();
  return attempt!.context!;
};
const pack = (ref: string) => MANIFEST.packs.find((entry) => entry.ref === ref);

async function compactionsOf(context: BrowserContext, sessionId: string): Promise<Compaction[]> {
  const out: Compaction[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < 10; n += 1) {
    const body = await (await context.request.get(`${API}/sessions/${sessionId}/compactions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).json();
    out.push(...((body.items ?? []) as Compaction[]));
    if (body.complete || !body.continuation) break;
    cursor = body.continuation as string;
  }
  return out.sort((a, b) => a.created_at_utc_ms - b.created_at_utc_ms);
}

async function exposuresOf(context: BrowserContext, sessionId: string): Promise<{ exposure_id: string; operation_id: string | null; group: string; ref: Record<string, string>; policy: string }[]> {
  return ((await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json()).items ?? []) as { exposure_id: string; operation_id: string | null; group: string; ref: Record<string, string>; policy: string }[];
}

async function newDraft(context: BrowserContext, sessionId: string, tag: string) {
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p13a-${tag}-draft-${NONCE}` } })).json();
  expect(made.draft_id, JSON.stringify(made).slice(0, 300)).toMatch(/^dft_/);
  return made as { draft_id: string; head: { revision_id: string } };
}

async function startOn(page: Page, screen: "start" | "write", text: string, build = false): Promise<string> {
  await page.goto(`${ROOT}/${screen}`);
  if (build) await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(page, text);
  await page.waitForURL(/\/(s|write)\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/* ================================================================ QE-T065 / QE-T066 */

test("QE-P13a-T065-T066-packs: pack version / digest / runtime mapping per task kind; imported and built-in routes never share a runtime pack", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const core = pack("core-policy:0.2.0")!;

  /* 1 · CHAT on 01: the session's instruction pack (ref + digest) on the snapshot and on screen; the CHAT attempt's packs. */
  const chat = await startOn(page, "start", `QE-P13a ${NONCE}: which instruction pack am I on?`);
  await settled(context, chat);
  const snapshot = await snapshotOf(context, chat);
  const instruction = snapshot.context.manifest.instruction as { state: string; ref: string; digest: string; summary: string };
  expect(instruction).toEqual({ state: "BOUND", ref: core.ref, digest: core.digest, summary: "core-policy@0.2.0" });
  await page.getByRole("tab", { name: "Context" }).first().click();
  const manifest = page.locator("details[data-manifest]").first();
  await manifest.locator("summary").click();
  const instructionRow = manifest.locator(".an-kv").filter({ has: page.locator(".k", { hasText: /^instruction$/ }) }).first();
  await expect(instructionRow.locator(".v")).toHaveText("BOUND · core-policy@0.2.0", { timeout: 30_000 });
  await expect(instructionRow.locator(".v")).toHaveAttribute("title", `digest ${core.digest}`);
  const chatTask = attemptsOf(await usageOf(context, chat), (await usageOf(context, chat)).tasks[0]!.task_id);
  const chatContext = chatTask.at(-1)!.context!;
  expect(chatContext.instruction_pack_ref).toBe(core.ref);
  expect(chatContext.skill_refs).toEqual([]);
  expect(chatContext.runtime_pack_ref).toBeNull();
  assertions.push(`01 CHAT ${chat}: snapshot manifest.instruction BOUND ${instruction.ref} digest ${instruction.digest} (= packs-manifest core-policy:0.2.0); 01 Context › manifest row "instruction" "BOUND · core-policy@0.2.0" title "digest ${core.digest}"; usage attempt context: instruction ${chatContext.instruction_pack_ref}, skills none, runtime pack null (CHAT, HF-V11-18), tool subset ${chatContext.tool_subset_ref}`);

  /* 2 · Imported route: a pinned DRAFT; ANALYSIS on 02 has no runtime pack, AUTHORING on 03 gets the imported signal-notional pack. */
  const imported = await startOn(page, "write", `QE-P13a ${NONCE}: imported route.`, true);
  await settled(context, imported);
  const draft = await newDraft(context, imported, "pk-imp");
  await patchContext(context, imported, { pin: [{ ref_kind: "DRAFT", ref: draft.draft_id }] });
  assertions.push(`setup (API, not under test): 02 session ${imported} with template draft ${draft.draft_id} pinned`);
  await page.goto(`${ROOT}/write/${imported}`);
  const analysisTask = await sendAndSettle(page, context, imported, "scenario:general");
  await page.goto(`${ROOT}/refine/${imported}`);
  const authoringImported = await sendAndSettle(page, context, imported, "scenario:general");
  const usageImported = await usageOf(context, imported);
  const analysisContext = lastContextOf(usageImported, analysisTask);
  const importedContext = lastContextOf(usageImported, authoringImported);
  expect(analysisContext.runtime_pack_ref).toBeNull();
  expect(importedContext.runtime_pack_ref).toBe("runtime:imported_signal_notional_v1:1.2.0"); // A3-C: runtime pack 1.2.0 (DX-449)
  expect(pack(importedContext.runtime_pack_ref!)?.applies_to.route).toBe("IMPORTED_SIGNAL_NOTIONAL_V1");
  for (const ref of [...analysisContext.skill_refs, ...importedContext.skill_refs]) {
    const entry = pack(ref);
    expect(entry, `${ref} in packs-manifest.v1.json`).toBeTruthy();
    expect(entry!.applies_to.condition).not.toBe("NOT_AUTO_SELECTED");
  }
  for (const ref of analysisContext.skill_refs) expect(pack(ref)!.applies_to.task_kinds).toContain("ANALYSIS");
  for (const ref of importedContext.skill_refs) expect(pack(ref)!.applies_to.task_kinds).toContain("AUTHORING");
  expect(importedContext.skill_refs).toEqual(expect.arrayContaining(["skill:runtime_author:1.0.0", "skill:causal_reviewer:1.0.0"]));
  expect(analysisContext.instruction_pack_ref).toBe(core.ref);
  expect(importedContext.instruction_pack_ref).toBe(core.ref);
  expect(analysisContext.tool_subset_ref).not.toBe(importedContext.tool_subset_ref);
  assertions.push(`imported route (DRAFT pinned): 02 ANALYSIS task ${analysisTask} → skills ${analysisContext.skill_refs.join(", ")}, runtime pack null, subset ${analysisContext.tool_subset_ref}; 03 AUTHORING task ${authoringImported} → skills ${importedContext.skill_refs.join(", ")}, runtime pack ${importedContext.runtime_pack_ref} (manifest route IMPORTED_SIGNAL_NOTIONAL_V1, digest ${pack(importedContext.runtime_pack_ref!)!.digest}), subset ${importedContext.tool_subset_ref}; every skill is a published, auto-selected pack of that task kind`);

  /* 3 · Built-in route: the built-in Delta RSI alpha pinned (no draft); AUTHORING on 03 gets the built-in pack only. */
  const builtin = await startOn(page, "write", `QE-P13a ${NONCE}: built-in route.`, true);
  await settled(context, builtin);
  const pinned = await patchContext(context, builtin, { pin: [{ ref_kind: "ALPHA", ref: BUILTIN_ALPHA }] });
  const sourceState = (pinned.manifest?.source?.state ?? "not returned") as string;
  await page.goto(`${ROOT}/refine/${builtin}`);
  const authoringBuiltin = await sendAndSettle(page, context, builtin, "scenario:general");
  const builtinContext = lastContextOf(await usageOf(context, builtin), authoringBuiltin);
  expect(builtinContext.runtime_pack_ref).toBe("runtime:builtin_delta_rsi_v1:1.0.0");
  expect(pack(builtinContext.runtime_pack_ref!)?.applies_to.route).toBe("BUILTIN_DELTA_RSI_V1");
  expect(builtinContext.runtime_pack_ref).not.toBe(importedContext.runtime_pack_ref);
  expect(importedContext.runtime_pack_ref!.startsWith("runtime:builtin_")).toBe(false);
  expect(builtinContext.runtime_pack_ref!.startsWith("runtime:imported_")).toBe(false);
  assertions.push(`built-in route (ALPHA ${BUILTIN_ALPHA} pinned, no draft; the member's pin answers source ${sourceState}): 03 AUTHORING task ${authoringBuiltin} → runtime pack ${builtinContext.runtime_pack_ref} (manifest route BUILTIN_DELTA_RSI_V1, digest ${pack(builtinContext.runtime_pack_ref!)!.digest}), skills ${builtinContext.skill_refs.join(", ")}; the imported session never carried a builtin_* pack and the built-in one never an imported_* pack`);

  /* Persistence: the usage ledger re-read after a reload keeps each attempt's packs; the 01 manifest row is redrawn. */
  await page.goto(`${ROOT}/s/${chat}`);
  await page.reload();
  await page.getByRole("tab", { name: "Context" }).first().click();
  const manifestAgain = page.locator("details[data-manifest]").first();
  await manifestAgain.locator("summary").click();
  await expect(manifestAgain.locator(".an-kv").filter({ has: page.locator(".k", { hasText: /^instruction$/ }) }).first().locator(".v")).toHaveAttribute("title", `digest ${core.digest}`, { timeout: 30_000 });
  expect(lastContextOf(await usageOf(context, imported), authoringImported)).toEqual(importedContext);
  expect(lastContextOf(await usageOf(context, builtin), authoringBuiltin)).toEqual(builtinContext);
  assertions.push("after page.reload() of 01: the instruction row and its digest redrawn; GET /usage re-read: the imported and built-in attempts' packs unchanged");

  writeReceipt({
    test_id: "QE-P13a-T065-T066-packs",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T065", "QE-T066"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() of 01: manifest instruction row + digest title redrawn", "GET /ai-native/sessions/{id}/usage re-read: attempt contexts unchanged"],
    expected_source_refs: ["packages/contracts/ai-native/evals/packs-manifest.v1.json (ref, digest, applies_to task kinds / route / condition)", "GET /ai-native/sessions/{id}/snapshot context.manifest.instruction", "GET /ai-native/sessions/{id}/usage tasks[].attempts[].context (instruction_pack_ref, skill_refs, runtime_pack_ref, tool_subset_ref)"],
    limitation: "only the instruction pack's digest reaches the browser (snapshot manifest and the 01 manifest row); skill and runtime packs are visible as versioned refs only (usage attempt context), their digests are taken from packs-manifest.v1.json, and no screen draws an attempt's skills or runtime pack; QE-T066 lane Q (pack selection on a real QuantBT run of each route) is not run: no run is made in this pass and the runtime pack follows the session's pins, not a run",
  });
  await context.close();
});

/* ================================================================ QE-T069 / QE-T071 */

test("QE-P13a-T069-T071-checkpoints: several COMPACTION checkpoints keep refs / receipts / exposure and the ledgers; prefix stable until a compaction or pin change", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await startOn(page, "start", `QE-P13a ${NONCE}: a long session with several checkpoints.`);
  await settled(context, sessionId);
  const first = await newDraft(context, sessionId, "cp1");
  const second = await newDraft(context, sessionId, "cp2");
  const draftId = second.draft_id;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "DRAFT", ref: first.draft_id }] });
  await page.reload();
  assertions.push(`setup (API, not under test): 01 session ${sessionId}; template drafts ${first.draft_id} (pinned now) and ${draftId} (pinned later)`);

  /* Structured reads before the long stretch (receipts and exposure rows a checkpoint must keep): the workspace-scoped reads of read_more. */
  const readTask = await sendAndSettle(page, context, sessionId, "scenario:read_more");
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read the pinned refs page by page.");
  const firstReads = (await activity(context, sessionId)).filter((event) => event.task_id === readTask && event.type === "tool.call.completed");
  expect(firstReads.some((event) => event.payload.outcome === "SUCCEEDED")).toBe(true);
  const exposuresBefore = await exposuresOf(context, sessionId);
  expect(exposuresBefore.length).toBeGreaterThan(0);

  /* QE-T071 stable prefix: two short turns with nothing changed → the same fingerprint, prefix_change NONE. */
  const short1 = await sendAndSettle(page, context, sessionId, "scenario:general");
  const short2 = await sendAndSettle(page, context, sessionId, "scenario:general");
  let usage = await usageOf(context, sessionId);
  const s1 = lastContextOf(usage, short1);
  const s2 = lastContextOf(usage, short2);
  expect(s2.prefix_fingerprint).toBe(s1.prefix_fingerprint);
  expect(s2.prefix_change).toBe("NONE");
  assertions.push(`stable prefix: after read_more (task ${readTask}: ${firstReads.map((event) => `${event.payload.name} ${event.payload.outcome}`).join(", ")}) two scenario:general turns ${short1} / ${short2} → prefix ${s1.prefix_fingerprint} both, prefix_change ${s1.prefix_change} then ${s2.prefix_change}`);

  /* Long turns until the first threshold checkpoint. */
  const longTasks: string[] = [];
  let checkpoints: Compaction[] = [];
  for (let n = 0; n < 16 && checkpoints.length === 0; n += 1) {
    longTasks.push(await sendAndSettle(page, context, sessionId, `scenario:general long turn a${n} · ${FILLER}`));
    checkpoints = await compactionsOf(context, sessionId);
  }
  expect(checkpoints.length, `a first checkpoint after ${longTasks.length} long turns`).toBeGreaterThan(0);
  const c1 = checkpoints[0]!;
  expect(c1.previous_compaction_id).toBeNull();
  const pinKeys = (refs: Ref[]) => refs.map((ref) => `${ref.ref_kind}:${ref.ref}`).sort();
  expect(pinKeys(c1.working_state.pinned_refs)).toEqual([`DRAFT:${first.draft_id}`]);
  expect(c1.working_state.tool_receipts.length).toBeGreaterThan(0);
  expect(c1.exposure_closure.exposure_count).toBeGreaterThan(0);
  usage = await usageOf(context, sessionId);
  const firstLongWithC1 = longTasks.map((task) => ({ task, ctx: lastContextOf(usage, task) })).find((row) => row.ctx.compaction_checkpoint_id === c1.checkpoint_id);
  expect(firstLongWithC1, "an attempt compiled with checkpoint 1").toBeTruthy();
  expect(firstLongWithC1!.ctx.prefix_change).toBe("COMPACTION");
  assertions.push(`checkpoint 1 ${c1.checkpoint_id} after ${longTasks.length} long turns (15 000 chars each): covers ${c1.covers.turn_count} turns, previous null, pins ${pinKeys(c1.working_state.pinned_refs).join(", ")}, receipts ${c1.working_state.tool_receipts.length} (${[...new Set(c1.working_state.tool_receipts.map((r) => r.operation_id))].join(", ")}), exposure closure ${c1.exposure_closure.exposure_count} · ${c1.exposure_closure.policy}; first attempt on it (task ${firstLongWithC1!.task}) prefix_change COMPACTION`);

  /* A dependency change (a new pin) rebases the latest checkpoint; the prefix is invalidated by the reference data. */
  await patchContext(context, sessionId, { pin: [{ ref_kind: "DRAFT", ref: draftId }] });
  await page.reload();
  const afterPin = await sendAndSettle(page, context, sessionId, "scenario:general");
  checkpoints = await compactionsOf(context, sessionId);
  expect(checkpoints.length).toBeGreaterThanOrEqual(2);
  const c2 = checkpoints[1]!;
  expect(c2.previous_compaction_id).toBe(c1.checkpoint_id);
  expect(pinKeys(c2.working_state.pinned_refs)).toEqual([`DRAFT:${first.draft_id}`, `DRAFT:${draftId}`].sort());
  const c1Receipts = new Set(c1.working_state.tool_receipts.map((row) => row.tool_call_id + row.ref));
  expect(c2.working_state.tool_receipts.filter((row) => c1Receipts.has(row.tool_call_id + row.ref)).length).toBe(c1Receipts.size);
  expect(c2.exposure_closure.exposure_count).toBeGreaterThanOrEqual(c1.exposure_closure.exposure_count);
  usage = await usageOf(context, sessionId);
  const pinCtx = lastContextOf(usage, afterPin);
  expect(pinCtx.compaction_checkpoint_id).toBe(c2.checkpoint_id);
  expect(pinCtx.prefix_fingerprint).not.toBe(firstLongWithC1!.ctx.prefix_fingerprint);
  expect(["REFERENCE_DATA", "COMPACTION", "TOOL_SUBSET", "SKILLS"]).toContain(pinCtx.prefix_change);
  assertions.push(`pin a second DRAFT ${draftId} → next attempt (task ${afterPin}) wrote checkpoint 2 ${c2.checkpoint_id} (previous ${c2.previous_compaction_id}, covers ${c2.covers.turn_count}): pins ${pinKeys(c2.working_state.pinned_refs).join(", ")}, every receipt of checkpoint 1 carried (${c1Receipts.size} → ${c2.working_state.tool_receipts.length}), exposure closure ${c1.exposure_closure.exposure_count} → ${c2.exposure_closure.exposure_count}; the attempt names checkpoint 2, prefix ${pinCtx.prefix_fingerprint} (changed), prefix_change ${pinCtx.prefix_change}`);

  /* More long turns until the next threshold checkpoint (bounded). */
  const moreTasks: string[] = [];
  for (let n = 0; n < 14 && checkpoints.length < 3; n += 1) {
    moreTasks.push(await sendAndSettle(page, context, sessionId, `scenario:general long turn b${n} · ${FILLER}`));
    checkpoints = await compactionsOf(context, sessionId);
  }
  const c3 = checkpoints[2] ?? null;
  if (c3) {
    expect(c3.previous_compaction_id).toBe(c2.checkpoint_id);
    const c2Receipts = new Set(c2.working_state.tool_receipts.map((row) => row.tool_call_id + row.ref));
    expect(c3.working_state.tool_receipts.filter((row) => c2Receipts.has(row.tool_call_id + row.ref)).length).toBe(Math.min(c2Receipts.size, 64));
    expect(pinKeys(c3.working_state.pinned_refs)).toEqual(pinKeys(c2.working_state.pinned_refs));
    assertions.push(`checkpoint 3 ${c3.checkpoint_id} after ${moreTasks.length} more long turns: previous ${c3.previous_compaction_id}, covers ${c3.covers.turn_count}, pins and receipts of checkpoint 2 carried, exposure closure ${c3.exposure_closure.exposure_count}`);
  } else {
    assertions.push(`no third checkpoint within ${moreTasks.length} more long turns (two checkpoints proven)`);
  }

  /* A read after the checkpoints still resolves; the exposure ledger kept every earlier row. */
  const finalRead = await sendAndSettle(page, context, sessionId, "scenario:read_more");
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read the pinned refs page by page.");
  const exposuresAfter = await exposuresOf(context, sessionId);
  const afterIds = new Set(exposuresAfter.map((row) => row.exposure_id));
  expect(exposuresBefore.every((row) => afterIds.has(row.exposure_id))).toBe(true);
  const finalEvents = (await activity(context, sessionId)).filter((event) => event.task_id === finalRead && event.type === "tool.call.completed");
  expect(finalEvents.map((event) => `${event.payload.name} ${event.payload.outcome}`)).toEqual(firstReads.map((event) => `${event.payload.name} ${event.payload.outcome}`));
  assertions.push(`read_more after the checkpoints (task ${finalRead}, same outcomes as before the long stretch): ${finalEvents.map((event) => `${event.payload.name} ${event.payload.outcome}`).join(", ")}; exposure rows ${exposuresBefore.length} → ${exposuresAfter.length}, every earlier row kept`);

  /* Usage ledger: FINAL counted once, unknown never 0, the session = the sum of its tasks; every attempt within the context budget. */
  const cumulativeTask = await sendAndSettle(page, context, sessionId, "scenario:usage_cumulative");
  const missingTask = await sendAndSettle(page, context, sessionId, "scenario:usage_missing");
  usage = await usageOf(context, sessionId);
  const byTask = new Map(usage.tasks.map((task) => [task.task_id, task]));
  expect(byTask.get(cumulativeTask)?.counters).toMatchObject({ ordinary_input_tokens: 300, output_tokens: 20 });
  expect(byTask.get(missingTask)?.counters.ordinary_input_tokens ?? null).toBeNull();
  expect(byTask.get(missingTask)?.availability).not.toBe("REPORTED");
  const reported = usage.tasks.filter((task) => task.counters.ordinary_input_tokens !== null);
  const sum = reported.reduce((total, task) => total + (task.counters.ordinary_input_tokens ?? 0), 0);
  expect(usage.counters.ordinary_input_tokens).toBe(sum);
  /* S12-P16 (DX-369 b): a task without any receipt lowers the session line: the counters are a lower bound, so never REPORTED. */
  const sessionAvailability = usage.availability;
  expect(sessionAvailability).toBe("PARTIAL");
  expect((await snapshotOf(context, sessionId)).usage_summary.availability).toBe("PARTIAL");
  const contexts = usage.tasks.flatMap((task) => task.attempts.map((attempt) => attempt.context)).filter((ctx): ctx is AttemptContext => Boolean(ctx));
  const maxEstimate = Math.max(...contexts.map((ctx) => ctx.token_estimate_total));
  expect(maxEstimate).toBeLessThanOrEqual(CONTEXT_BUDGET_TOKENS);
  for (const ctx of contexts) expect(ctx.estimate).toBe(true);
  const named = new Set(contexts.map((ctx) => ctx.compaction_checkpoint_id).filter(Boolean));
  for (const checkpoint of checkpoints) expect(named.has(checkpoint.checkpoint_id), `an attempt names ${checkpoint.checkpoint_id}`).toBe(true);
  assertions.push(`usage: usage_cumulative task ${cumulativeTask} counted once 300/20 (FINAL); usage_missing task ${missingTask} → ${byTask.get(missingTask)?.availability}, counter null (never 0); session ordinary input ${usage.counters.ordinary_input_tokens} = sum of ${reported.length} reported tasks, session availability ${sessionAvailability} (the usage_missing task has no receipt row, so the total is a lower bound; the snapshot line reads the same); ${contexts.length} attempts, max token estimate ${maxEstimate} ≤ budget ${CONTEXT_BUDGET_TOKENS} after ${longTasks.length + moreTasks.length} long turns; every checkpoint named by an attempt`);

  /* Persistence: reload; the checkpoints and ledger re-read the same; 06 Details lists the checkpoints. */
  await page.reload();
  const reread = await compactionsOf(context, sessionId);
  expect(reread.map((row) => [row.checkpoint_id, row.digest, row.previous_compaction_id])).toEqual(checkpoints.map((row) => [row.checkpoint_id, row.digest, row.previous_compaction_id]));
  expect((await usageOf(context, sessionId)).counters).toEqual(usage.counters);
  await page.goto(`${ROOT}/next/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).first().click();
  await page.locator("[data-open-details]").click();
  const drawer = page.getByRole("dialog");
  for (const checkpoint of checkpoints) await expect(drawer).toContainText(checkpoint.checkpoint_id, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  assertions.push(`after page.reload(): GET /compactions re-read identical (${checkpoints.length} checkpoints: ids, digests, chain); usage counters identical; 06 Details lists ${checkpoints.map((row) => row.checkpoint_id).join(", ")}`);

  writeReceipt({
    test_id: "QE-P13a-T069-T071-checkpoints",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T069", "QE-T071"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): GET /compactions identical (ids, digests, previous ids)", "GET /usage counters identical after reload", "06 Details drawer lists every checkpoint id"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/compactions (chain, covers, working_state, exposure_closure)", "GET /ai-native/sessions/{id}/usage (attempt context prefix_fingerprint / prefix_change / compaction_checkpoint_id / token_estimate_total; counters)", "GET /ai-native/sessions/{id}/exposures", "scripted usage receipts (usage_cumulative 300/20, usage_missing none)", "context-ledger.ts AI_NATIVE_CONTEXT_BUDGET_TOKENS 32 000"],
    limitation: "the context ledger itself (retained / candidate turns, budget ref) is recorded on the attempt plan and not readable from the browser; the budget is shown through each attempt's token_estimate_total (an estimate, CHARS_DIV_4); the prompt serialization is shown only through the fingerprint (no browser read returns the rendered prefix); setup (drafts, pins) through the API",
  });
  await context.close();
});

/* ================================================================ QE-T070 */

test("QE-P13a-T070-cross-user: the member's draft read is never served to the non-member; a new revision is read, never the stale one", async ({ browser }) => {
  const member = await signedIn(browser, "cell-researcher");
  const outsider = await signedIn(browser, "cell-outsider");
  const page = await member.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  type ReadCard = { kind: string; operation_id: string; group: string; source_kind: string; ref: Record<string, string> };
  const draftReads = (events: ActivityEvent[]) => events.filter((event) => event.type === "tool.call.completed" && event.payload.name === "draft.read");

  /* The member's agent reads the member's own draft on 03 (AUTHORING): a REAL receipt at the server's head revision. */
  const sessionId = await startOn(page, "write", `QE-P13a ${NONCE}: my draft's reads.`, true);
  await settled(member, sessionId);
  const draft = await newDraft(member, sessionId, "x");
  await patchContext(member, sessionId, { pin: [{ ref_kind: "DRAFT", ref: draft.draft_id }] });
  assertions.push(`setup (API, not under test): member session ${sessionId} (Build), template draft ${draft.draft_id} pinned`);
  await page.goto(`${ROOT}/refine/${sessionId}`);
  let cursor = (await snapshotOf(member, sessionId)).event_cursor as number;
  await sendAndSettle(page, member, sessionId, "scenario:authoring_propose");
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("A proposal waits for you to Apply or Reject it.", { timeout: 120_000 });
  const firstRead = draftReads(await activity(member, sessionId, cursor))[0];
  expect(firstRead?.payload.outcome).toBe("SUCCEEDED");
  const firstCard = firstRead!.payload.card as ReadCard;
  const head1 = (await (await member.request.get(`${API}/drafts/${draft.draft_id}`)).json()).head.revision_id as string;
  expect(firstCard.kind).toBe("READ_RECEIPT");
  expect(firstCard.source_kind).toBe("REAL");
  expect(firstCard.ref.draft_id).toBe(draft.draft_id);
  expect(firstCard.ref.revision).toBe(head1);
  assertions.push(`member 03 scenario:authoring_propose → draft.read SUCCEEDED, READ_RECEIPT ${firstCard.operation_id} / ${firstCard.group} / ${firstCard.source_kind} ref ${JSON.stringify(firstCard.ref)} = GET /drafts/${draft.draft_id} head ${head1}`);

  /* The non-member asks its agent to read the same draft (by pin and by argument): refused typed, nothing of the member's read in its session. */
  const oPage = await outsider.newPage();
  const oNetwork = observe(oPage);
  const oSession = await startOn(oPage, "write", `QE-P13a ${NONCE}: someone else's draft.`, true);
  await settled(outsider, oSession);
  const oSnapshot = await snapshotOf(outsider, oSession);
  const pinAttempt = await outsider.request.patch(`${API}/sessions/${oSession}/context`, { headers: await headers(outsider), data: { expected_revision: oSnapshot.context.revision, pin: [{ ref_kind: "DRAFT", ref: draft.draft_id }] } });
  const pinText = await pinAttempt.text();
  const pinLine = pinAttempt.status() < 300
    ? `pin accepted as an opaque ref (source ${JSON.parse(pinText).manifest?.source?.state ?? "not returned"})`
    : `pin refused ${pinAttempt.status()} ${JSON.parse(pinText).error?.code ?? ""}`;
  expect(pinText).not.toContain(head1);
  await oPage.goto(`${ROOT}/refine/${oSession}`);
  const oCursor = (await snapshotOf(outsider, oSession)).event_cursor as number;
  await sendAndSettle(oPage, outsider, oSession, `scenario:authoring_propose draft=${draft.draft_id}`);
  await expect(oPage.locator("[data-turn][data-role='AGENT']").last()).toContainText("I could not read the draft head.", { timeout: 120_000 });
  const oEvents = await activity(outsider, oSession, oCursor);
  const oRead = draftReads(oEvents)[0];
  expect(oRead, "the non-member's draft.read reached the gateway").toBeTruthy();
  expect(oRead!.payload.outcome).not.toBe("SUCCEEDED");
  expect(String(oRead!.payload.failure_code ?? "")).toMatch(/^[A-Z][A-Z0-9_]+$/);
  const oText = JSON.stringify(oEvents);
  expect(oText).not.toContain(head1);
  expect(oEvents.some((event) => event.type === "tool.call.completed" && event.payload.name === "draft.propose_change")).toBe(false);
  const oDirect = await outsider.request.get(`${API}/drafts/${draft.draft_id}`);
  expect(oDirect.status()).toBe(404);
  expect(await oDirect.text()).not.toContain(draft.draft_id.slice(4));
  const oCard = oRead!.payload.card as ReadCard | undefined;
  assertions.push(`outsider ${oSession}: ${pinLine}; 03 "scenario:authoring_propose draft=<member draft>" → draft.read ${oRead!.payload.outcome} ${oRead!.payload.failure_code} (${oCard ? `card ${JSON.stringify(oCard.ref)}` : "no card"}), turn closed "I could not read the draft head.", no propose_change; nothing in its Activity names the member's head ${head1}; GET /drafts/{id} → ${oDirect.status()} without echo`);

  /* A new revision of the draft: the member's next read names it, never the stale head. */
  const h = await headers(member);
  const saved = await member.request.post(`${API}/drafts/${draft.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: head1, source_text: unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P13a ${NONCE} x2 · minimal valid imported alpha`), idempotency_key: `p13a-x-save2-${NONCE}` } });
  expect(saved.status(), await saved.text()).toBeLessThan(300);
  const head2 = (await saved.json()).revision.revision_id as string;
  expect(head2).not.toBe(head1);
  cursor = (await snapshotOf(member, sessionId)).event_cursor as number;
  await sendAndSettle(page, member, sessionId, "scenario:authoring_propose");
  const secondRead = draftReads(await activity(member, sessionId, cursor))[0];
  expect(secondRead?.payload.outcome).toBe("SUCCEEDED");
  expect((secondRead!.payload.card as ReadCard).ref.revision).toBe(head2);
  assertions.push(`setup (API): new revision ${head2} saved on ${draft.draft_id}; the member's next draft.read SUCCEEDED at ${head2} (not the earlier ${head1})`);

  /* Persistence: both member reads stay in Activity with their revisions; the outsider's page never shows the member's heads. */
  await page.reload();
  const reread = draftReads(await activity(member, sessionId));
  expect(reread.map((event) => (event.payload.card as ReadCard | undefined)?.ref.revision)).toEqual(expect.arrayContaining([head1, head2]));
  await oPage.reload();
  await expect(oPage.locator("main")).not.toContainText(head1);
  await expect(oPage.locator("main")).not.toContainText(head2);
  assertions.push(`after reloads: the member's Activity holds draft reads at ${head1} and ${head2}; the outsider's page shows neither head`);

  writeReceipt({
    test_id: "QE-P13a-T070-cross-user",
    actors: ["cell-researcher", "cell-outsider"], actor_roles: ["USER", "USER (non-member)"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T070"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: [...network.entries, ...oNetwork.entries], canonical_run_refs: [],
    persistence_assertion_refs: ["GET /activity of the member after reload: draft reads at both revisions", "outsider page reload: no head revision of the member's draft"],
    expected_source_refs: ["GET /ai-native/drafts/{id} (member head revision; outsider 404)", "POST /ai-native/drafts/{id}/revisions (new head)", "GET /ai-native/sessions/{id}/activity draft.read outcome / failure_code / READ_RECEIPT card ref"],
    limitation: "the application evidence cache (context/evidence-cache-reader.ts on research.read_evidence) is not exercised: the member has no QuantBT run of his own and the cell's runs sit in the admin workspace (DENIED in a member session), so lane Q is not run; cache hits / misses / invalidations are not observable from the browser (the stats stay in process); this proves the outcome (no cross-user serve, no stale revision) on the draft read path only; each member read also left a pending proposal (the scripted authoring_propose), never applied",
  });
  await member.close();
  await outsider.close();
});
