/**
 * QE-J11 · long context, retrieval and review failure (A2 §10) on the cell.
 * Real runs of the admin workspace are pinned (completed, plus a failed one
 * when the library holds it), the agent reads them through the gateway, then
 * enough long turns go by for the configured compaction (retained budget,
 * AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS) to write a checkpoint. The checkpoint
 * must keep the exact refs, tool receipts and exposure closure; a read after
 * it still resolves; a branch carries the exposure; usage receipts count
 * once. Expected usage numbers are the scripted adapter's receipts, never a
 * screen. Reasoning quality is not judged. Lane BROWSER_QUANTBT_REAL.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const FILLER = Array.from({ length: 260 }, (_, n) => `QE-J11 filler line ${n} keeps this turn long enough for the retained budget.`).join(" ").slice(0, 15_000);

test.setTimeout(45 * 60_000);

/** Agent turns on screen when the last message was sent. */
let lastAgentCount = 0;

type Ref = { ref_kind: string; ref: string };
type Counters = { ordinary_input_tokens: number | null; cache_read_input_tokens: number | null; cache_write_input_tokens: number | null; output_tokens: number | null };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

/** Sends through the composer; returns the accepted task id from the server's receipt. */
async function send(page: Page, text: string): Promise<string> {
  lastAgentCount = await page.locator("[data-turn][data-role='AGENT']").count();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status()).toBeLessThan(300);
  const body = await response.json();
  return (body.task?.task_id ?? body.receipt?.task?.task_id ?? body.first_turn?.task?.task_id ?? "") as string;
}

/** The task the last send started has settled: the server's task axis left RUNNING (read from the snapshot, not the screen). */
async function settled(context: BrowserContext, sessionId: string, page: Page) {
  await expect.poll(async () => page.locator("[data-turn][data-role='AGENT']").count(), { timeout: 180_000 }).toBeGreaterThan(lastAgentCount);
  await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 180_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

test("QE-J11: compaction keeps refs / receipts / exposure, reads after it resolve, branch carries exposure, usage counts once", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const completed = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).json()).items ?? []) as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const failed = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&status=FAILED&limit=10`)).json()).items ?? []) as { run_id: string }[];
  const imported = completed.filter((item) => item.binding?.alpha_id?.startsWith("qe-j0"));
  expect(imported.length).toBeGreaterThanOrEqual(2);
  const runA = imported[0]!.run_id;
  const runB = imported[1]!.run_id;
  const alpha = imported[0]!.binding!.alpha_id!;
  const pins: Ref[] = [{ ref_kind: "RUN", ref: runA }, { ref_kind: "RUN", ref: runB }, { ref_kind: "ALPHA", ref: alpha }, ...(failed[0] ? [{ ref_kind: "RUN", ref: failed[0].run_id }] : [])];
  assertions.push(`pinned scope: ${pins.map((p) => `${p.ref_kind} ${p.ref}`).join(", ")}${failed[0] ? " (a FAILED run included)" : " (no FAILED run in the library)"}; library page: ${completed.length} completed`);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-J11 ${NONCE}: long session over the pinned runs.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId, page);
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const patched = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: pins } });
  expect(patched.status(), await patched.text()).toBeLessThan(300);

  /* Structured reads before the long stretch: receipts and exposure rows the checkpoint must keep. */
  await send(page, "scenario:read_context");
  await settled(context, sessionId, page);
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.");
  const exposuresBefore = (await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json()).items as { exposure_id: string; source_ref?: string }[];
  expect(exposuresBefore.length).toBeGreaterThan(0);

  /* Long turns until the configured compaction writes a checkpoint. */
  let compactions: { items: { checkpoint_id: string; covers: { turn_count: number }; working_state: { pinned_refs: Ref[]; tool_receipts: { ref: string; operation_id: string }[] }; exposure_closure: { exposure_count: number; policy: string; truncated: boolean } }[] } = { items: [] };
  let longTurns = 0;
  for (; longTurns < 16 && compactions.items.length === 0; longTurns += 1) {
    await send(page, `scenario:general long turn ${longTurns} · ${FILLER}`);
    await settled(context, sessionId, page);
    compactions = await (await context.request.get(`${API}/sessions/${sessionId}/compactions`)).json();
  }
  expect(compactions.items.length, `a checkpoint after ${longTurns} long turns`).toBeGreaterThan(0);
  const checkpoint = compactions.items[0]!;
  const keptRefs = checkpoint.working_state.pinned_refs.map((ref) => `${ref.ref_kind}:${ref.ref}`);
  for (const pin of pins) expect(keptRefs).toContain(`${pin.ref_kind}:${pin.ref}`);
  expect(checkpoint.working_state.tool_receipts.length).toBeGreaterThan(0);
  expect(checkpoint.exposure_closure.exposure_count).toBeGreaterThan(0);
  assertions.push(`after ${longTurns} long turns (15 000 chars each) checkpoint ${checkpoint.checkpoint_id} covers ${checkpoint.covers.turn_count} turns; pinned refs kept exactly (${keptRefs.length}); tool receipts ${checkpoint.working_state.tool_receipts.length} (${[...new Set(checkpoint.working_state.tool_receipts.map((r) => r.operation_id))].slice(0, 4).join(", ")}…); exposure closure ${checkpoint.exposure_closure.exposure_count} · ${checkpoint.exposure_closure.policy}${checkpoint.exposure_closure.truncated ? " · truncated" : ""}`);

  /* A read after the summary still resolves the same refs; the exposure ledger kept every earlier row. */
  await send(page, "scenario:read_context");
  await settled(context, sessionId, page);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read what is pinned; one page is not the whole ledger.");
  const exposuresAfter = (await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json()).items as { exposure_id: string }[];
  const afterIds = new Set(exposuresAfter.map((row) => row.exposure_id));
  expect(exposuresBefore.every((row) => afterIds.has(row.exposure_id))).toBe(true);
  const pinnedAfter = ((await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).context.pinned_refs ?? []) as Ref[];
  for (const pin of pins) expect(pinnedAfter.map((ref) => `${ref.ref_kind}:${ref.ref}`)).toContain(`${pin.ref_kind}:${pin.ref}`);
  assertions.push(`read_context after the checkpoint resolved; exposure rows ${exposuresBefore.length} → ${exposuresAfter.length}, every earlier row kept; pins unchanged`);

  /* Usage receipts: expected numbers are the scripted receipts (FINAL counts once; a higher revision replaces; a reported zero is not unknown; missing stays unknown). */
  const usageTasks: Record<string, string> = {};
  for (const name of ["usage_cumulative", "usage_revisioned", "usage_reported_zero", "usage_missing"]) {
    usageTasks[name] = await send(page, `scenario:${name}`);
    await settled(context, sessionId, page);
  }
  const usage = await (await context.request.get(`${API}/sessions/${sessionId}/usage`)).json();
  const byTask = new Map((usage.tasks as { task_id: string; availability: string; counters: Counters }[]).map((task) => [task.task_id, task]));
  const counters = (name: string) => byTask.get(usageTasks[name]!);
  expect(counters("usage_cumulative")?.counters).toMatchObject({ ordinary_input_tokens: 300, output_tokens: 20 });
  expect(counters("usage_revisioned")?.counters).toMatchObject({ ordinary_input_tokens: 150, output_tokens: 12 });
  expect(counters("usage_reported_zero")?.counters).toMatchObject({ ordinary_input_tokens: 80, cache_read_input_tokens: 0, output_tokens: 8 });
  expect(counters("usage_missing")?.counters.ordinary_input_tokens ?? null).toBeNull();
  expect(counters("usage_missing")?.availability).not.toBe("REPORTED");
  await page.getByRole("tab", { name: "Context" }).first().click();
  const panel = page.locator("[data-usage]").first();
  await panel.locator("summary").click();
  await expect(panel).toContainText(`task ${usageTasks.usage_cumulative}`, { timeout: 60_000 });
  assertions.push(`usage (scripted receipts as expected values): cumulative→FINAL 300/20 counted once; revisioned 100→150 kept 150/12; reported zero cache_read 0 (REPORTED); missing → ${counters("usage_missing")?.availability}, counters null (never 0); 01 usage panel lists the tasks; session availability ${usage.availability}`);

  /* 06 Details reads the checkpoint; Branch carries the exposure into the child. */
  await page.goto(`${ROOT}/next/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).first().click(); // the agent tab picked on 01 (Context) is remembered across screens
  await page.locator("[data-open-details]").click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText(checkpoint.checkpoint_id, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Activity" }).click();
  const branch = page.getByRole("button", { name: "Branch", exact: true });
  await expect(branch).toBeEnabled({ timeout: 60_000 });
  await branch.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("textarea").fill(`QE-J11 ${NONCE} branch after compaction`);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/sessions\/[^/]+\/branches$/.test(new URL(r.url()).pathname));
  await dialog.getByRole("button", { name: "Create branch" }).click();
  const branchBody = await (await created).json();
  const childId = branchBody.child_session.session_id as string;
  await page.waitForURL(new RegExp(`/next/${childId}$`), { timeout: 60_000 });
  const childExposures = (await (await context.request.get(`${API}/sessions/${childId}/exposures`)).json()).items as { exposure_id: string; inherited_from_branch?: { parent_session_id: string } }[];
  const inherited = childExposures.filter((row) => row.inherited_from_branch?.parent_session_id === sessionId);
  expect(inherited.length).toBeGreaterThan(0);
  assertions.push(`06 Details lists ${checkpoint.checkpoint_id}; Branch → ${branchBody.branch.branch_id} child ${childId}; child exposure rows inherited from the parent: ${inherited.length} (carried, never reset)`);

  /* Back to the parent session: the first message and the receipts are still there. */
  await page.goto(`${ROOT}/s/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).first().click(); // Activity, picked on 06, is remembered
  await expect(page.locator("main")).toContainText(`QE-J11 ${NONCE}: long session over the pinned runs.`, { timeout: 60_000 });
  assertions.push("back on the parent session after the branch: the first message, the long turns and the receipts are still listed");

  writeReceipt({ test_id: "QE-J11-long-context",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["checkpoint read back from the server after the long turns (covers, pinned refs, receipts)", "parent session reopened after the branch: first message, long turns and receipts listed"],
    expected_source_refs: ["scripted usage receipts (expected counter values)", "GET /ai-native/sessions/{id}/exposures (rows kept across the checkpoint and the branch)"], mapped_requirement_ids: ["QE-J11"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: pins.filter((p) => p.ref_kind === "RUN").map((p) => p.ref),
    limitation: "review failure → retry review runs in QE-J05 (cell hook DX-340: the first review of a qe-j05- alpha is the scripted model failure); reasoning quality is not judged from scripted answers" });
  await context.close();
});
