/**
 * QF-SH-17 · attachments on Send: ACL, trust, cutoff, size (A2 §9.3, HF-V11-15; S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * QE-P20B-attach-acl: a real COMPLETED run of the admin workspace, read by its owner (evidence) and by the workspace member (Run Library row), is not readable by cell-outsider. The outsider's own composer attaches it
 *   (the pin is API setup: no screen lists a run the actor cannot read) and the person's Send is refused; the same words without the chip go out, so the attachment is what was refused.
 *   A run id that exists nowhere is sent the same way and gets the same answer, so the refusal says nothing about existence. The owner sends the same run from the same control and it is delivered.
 * QE-P20B-attach-cutoff: from the 03 composer, in a causal AUTHORING task under a bound cutoff, the chips ride as ids only; the stored plan records the cutoff, the IDS_ONLY admission and UNTRUSTED_DATA.
 *   The eight-ref limit is reached on the same control, and the server's own limit is read through the API (no screen can send nine).
 *
 * Setup through the API (not under test): the pins, the market context with its cutoff. The stored plan is read with the same read-only SQL as QE-P16.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const HOUR = 3_600_000;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const CUTOFF = START + 48 * HOUR;

/** What the composer says to a neutral 404: the screen's own words for the category. */
const NEUTRAL_LINE = "not sent · You don't have access to this in your current workspace, or it doesn't exist. · your text is kept";

test.setTimeout(12 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Item = { kind: string; ref_kind: string; ref: string; admission: string; pinned: boolean | null; trust: string; data_through_utc_ms: number | null };
type Plan = { task_kind: string; evaluation_scope?: { mode: string; causal: boolean; cutoff_utc_ms?: number }; context_items?: Item[] };

const pathOf = (url: string) => new URL(url).pathname;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const isMessagePost = (r: Response) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(pathOf(r.url()));
const attachRow = (page: Page) => page.locator("[data-attachments]");
const chip = (page: Page, ref: Ref) => attachRow(page).locator(`[data-attach-ref='${ref.ref_kind}:${ref.ref}']`);

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 180_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await settled(context, sessionId);
  return sessionId;
}

async function pin(context: BrowserContext, sessionId: string, refs: Ref[]): Promise<number> {
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: refs } });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.status();
}

/** Every stored plan of a session (read-only SQL, as QE-P16). */
const plansOf = async (sessionId: string): Promise<Plan[]> => (await psql(`SELECT a.context_plan::text FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id WHERE t.session_id = '${sessionId}' AND a.context_plan IS NOT NULL ORDER BY t.created_at, a.ordinal`))
  .split("\n").filter(Boolean).map((line) => JSON.parse(line) as Plan);
const turnCount = async (sessionId: string) => Number(await psql(`SELECT count(*) FROM ai_native.turns WHERE session_id = '${sessionId}'`));

/** The person presses the chip, types and sends; the answer of that one POST. */
async function sendWith(page: Page, ref: Ref | null, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  if (ref) {
    await chip(page, ref).click();
    await expect(chip(page, ref)).toHaveAttribute("aria-pressed", "true");
  }
  await composer(page).fill(text);
  const posted = page.waitForResponse(isMessagePost);
  await sendButton(page).click();
  return posted;
}

test("QE-P20B-attach-acl: a real run the owner reads and the outsider cannot, attached from the outsider's composer, refuses the Send with the same neutral answer as an id that exists nowhere, and is delivered from the owner's", async ({ browser }) => {
  const owner = await signedIn(browser, "cell-admin");
  const member = await signedIn(browser, "cell-researcher");
  const outsider = await signedIn(browser, "cell-outsider");
  const page = await outsider.newPage();
  const network = observe(page);
  const ownerPage = await owner.newPage();
  const ownerNetwork = observe(ownerPage);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* A real run: readable by two actors, not by this one. Each read is the person's own route. */
  const library = await getJson(owner, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=5`);
  const run = (library.items as { run_id: string }[])[0]?.run_id;
  expect(run, "a COMPLETED run in the admin workspace").toMatch(/^rrun_[0-9a-f]{32}$/);
  const readAs = async (context: BrowserContext) => context.request.get(`/api/v1/quantbt/runs/${run}/evidence`);
  const [ownerRead, outsiderRead] = [await readAs(owner), await readAs(outsider)];
  expect(ownerRead.status()).toBe(200);
  expect(outsiderRead.status()).toBe(404);
  /* The workspace's Run Library: the member reads the row, the outsider is refused. */
  const rowOf = async (context: BrowserContext) => context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&ids=${run}&limit=1`);
  const [memberRow, outsiderRow] = [await rowOf(member), await rowOf(outsider)];
  expect(memberRow.status()).toBe(200);
  expect(((await memberRow.json()).items as { run_id: string }[]).map((item) => item.run_id)).toEqual([run]);
  expect(outsiderRow.status()).toBe(404);
  const missingRun = `rrun_${"0".repeat(32)}`;
  const outsiderMissing = await outsider.request.get(`/api/v1/quantbt/runs/${missingRun}/evidence`);
  expect(outsiderMissing.status()).toBe(404);
  const outsiderCode = (await outsiderRead.json()).error?.code as string;
  expect((await outsiderMissing.json()).error?.code, "a run of another workspace and no run read the same").toBe(outsiderCode);
  assertions.push(`run ${run} exists: GET evidence owner ${ownerRead.status()}, outsider ${outsiderRead.status()} ${outsiderCode}; Run Library row of the admin workspace: member ${memberRow.status()} with the row, outsider ${outsiderRow.status()}; an id that exists nowhere answers the outsider the same ${outsiderMissing.status()} ${outsiderCode}`);

  const sessionId = await openSession(page, outsider, `QE-P20B attach ${NONCE}: an outsider's session.`);
  const foreign: Ref = { ref_kind: "RUN", ref: run! };
  const nowhere: Ref = { ref_kind: "RUN", ref: missingRun };
  await pin(outsider, sessionId, [foreign, nowhere]);
  const manifest = (await snapshotOf(outsider, sessionId)).context.manifest as Record<string, { state: string }>;
  expect(manifest.evidence!.state).toBe("DENIED");
  await expect(chip(page, foreign)).toBeVisible({ timeout: 30_000 });
  await expect(chip(page, nowhere)).toBeVisible({ timeout: 30_000 });
  await expect(chip(page, foreign)).toHaveAttribute("aria-pressed", "false");
  await expect(chip(page, foreign)).toHaveAttribute("title", /the server checks access, trust, cutoff and size/);
  assertions.push(`setup (API, not under test): both refs pinned on the outsider's session ${sessionId}; manifest evidence ${manifest.evidence!.state}; the composer draws both chips, not pressed`);

  /* The person sends the real foreign run. Baseline read before the click. */
  const turnsBefore = await turnCount(sessionId);
  const plansBefore = (await plansOf(sessionId)).length;
  expect(turnsBefore).toBeGreaterThan(0);
  const refused = await sendWith(page, foreign, `QE-P20B attach ${NONCE}: a run of another workspace.`);
  expect(refused.request().postDataJSON().attachments).toEqual([foreign]);
  expect(refused.status()).toBe(404);
  const refusedBody = await refused.json();
  expect(refusedBody.error?.code).toBe("AI_NATIVE_NOT_READABLE");
  await expect(page.locator("[data-send-refusal]")).toHaveText(NEUTRAL_LINE, { timeout: 30_000 });
  await expect(composer(page)).toHaveValue(`QE-P20B attach ${NONCE}: a run of another workspace.`);
  expect(await turnCount(sessionId), "the refused Send opened no turn").toBe(turnsBefore);
  expect((await plansOf(sessionId)).length, "and stored no plan").toBe(plansBefore);
  expect((await plansOf(sessionId)).flatMap((plan) => plan.context_items ?? []).filter((item) => item.ref === run)).toHaveLength(0);
  assertions.push(`Send with the real foreign run → POST messages 404 ${refusedBody.error.code}; server message "${refusedBody.error.message}"; the screen says "${NEUTRAL_LINE}"; turns ${turnsBefore} before and after, plans ${plansBefore} before and after, no stored plan delivers the run as an item`);

  /* The same words with the chip released go out: the attachment is what was refused. */
  await chip(page, foreign).click();
  await expect(chip(page, foreign)).toHaveAttribute("aria-pressed", "false");
  const twin = await sendWith(page, null, `QE-P20B attach ${NONCE}: a run of another workspace.`);
  expect(twin.status(), await twin.text()).toBeLessThan(300);
  expect(twin.request().postDataJSON().attachments ?? null).toBeNull();
  await settled(outsider, sessionId);
  await expect(page.locator("[data-send-refusal]")).toHaveCount(0);
  assertions.push(`the same words with the chip released → POST messages ${twin.status()} without attachments; the refusal line is gone`);

  /* An id that exists nowhere: the same answer, so existence is not told apart. */
  const missing = await sendWith(page, nowhere, `QE-P20B attach ${NONCE}: a run that exists nowhere.`);
  expect(missing.status()).toBe(refused.status());
  const missingBody = await missing.json();
  expect([missingBody.error?.code, missingBody.error?.message]).toEqual([refusedBody.error.code, refusedBody.error.message]);
  await expect(page.locator("[data-send-refusal]")).toHaveText(NEUTRAL_LINE, { timeout: 30_000 });
  await chip(page, nowhere).click();
  assertions.push(`Send with an id that exists nowhere → the same ${missing.status()} ${missingBody.error.code} and the same message, so the refusal does not tell a foreign run from no run`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: "a run of another workspace." })).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: "a run that exists nowhere." })).toHaveCount(0);
  await expect(attachRow(page).locator("[aria-pressed='true']")).toHaveCount(0);
  await expect(chip(page, foreign)).toBeVisible({ timeout: 30_000 });
  const delivered0 = (await plansOf(sessionId)).flatMap((plan) => plan.context_items ?? []);
  expect(delivered0.filter((item) => item.ref === run || item.ref === missingRun)).toHaveLength(0);
  persistence.push(`after page.reload() of ${sessionId}: one turn of the words sent without the chip, none of the refused send, no chip pressed; the stored plans deliver neither run as an item`);

  /* The contrast on the same control: the owner attaches the same run and it is delivered. */
  const ownerSession = await openSession(ownerPage, owner, `QE-P20B attach ${NONCE}: the owner's session.`);
  await pin(owner, ownerSession, [foreign]);
  await expect(chip(ownerPage, foreign)).toBeVisible({ timeout: 30_000 });
  const delivered = await sendWith(ownerPage, foreign, `QE-P20B attach ${NONCE}: my own run.`);
  expect(delivered.status(), await delivered.text()).toBeLessThan(300);
  await settled(owner, ownerSession);
  const ownerItems = (await plansOf(ownerSession)).at(-1)?.context_items ?? [];
  expect(ownerItems.map((item) => [item.kind, item.ref_kind, item.ref, item.trust])).toEqual([["ATTACHMENT", "RUN", run, "UNTRUSTED_DATA"]]);
  assertions.push(`contrast: the owner attaches the same run from the same control → POST messages ${delivered.status()}; the stored plan delivers ${JSON.stringify(ownerItems[0])}`);

  writeReceipt({
    test_id: "QE-P20B-attach-acl", mapped_requirement_ids: ["QF-SH-17"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-outsider", "cell-admin", "cell-researcher"], actor_roles: ["USER (non-member)", "ADMIN", "USER"], provider_mode: "TEST_ADAPTER", assertions,
    network: [...network.entries, ...ownerNetwork.entries], persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence as owner and outsider", "GET /quantbt/runs?workspace_id&ids as member and outsider", "POST /sessions/{id}/messages body and answer", "read-only SQL: ai_native.turn_attempts.context_plan and ai_native.turns (the QE-P16 read)"],
    limitation: "setup through the API: the pins (no screen lists a run the actor cannot read, so the foreign chip can only exist by a pin made outside the screen); this test covers ACL and trust on a delivered ref; cutoff and size are QE-P20B-attach-cutoff",
  });
  for (const context of [owner, member, outsider]) await context.close();
});

test("QE-P20B-attach-cutoff: from the 03 composer under a bound cutoff the chips ride as ids only, the plan records the cutoff, the trust and IDS_ONLY; eight is the limit on the control and on the server", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const items = library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const alpha = items.find((item) => item.binding?.alpha_id)?.binding?.alpha_id;
  expect(alpha, "a COMPLETED run bound to an alpha").toBeTruthy();
  /* Eight refs of the workspace: its runs first, then other alphas (a fresh cell may hold fewer than eight runs). */
  const otherAlphas = [...new Set(items.map((item) => item.binding?.alpha_id).filter((id): id is string => Boolean(id) && id !== alpha))];
  const fillRefs: Ref[] = [...items.map((item) => ({ ref_kind: "RUN", ref: item.run_id })), ...otherAlphas.map((id) => ({ ref_kind: "ALPHA", ref: id }))].slice(0, 8);
  expect(fillRefs).toHaveLength(8);

  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: await headers(context),
    data: { source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, cutoff_utc_ms: CUTOFF, idempotency_key: `p20b-cut-${randomUUID()}` } });
  expect([200, 201], await resolved.text()).toContain(resolved.status());
  const binding = ((body) => body.binding ?? body)(await resolved.json()) as { binding_ref: string; cutoff_utc_ms: number };
  expect(binding.cutoff_utc_ms).toBe(CUTOFF);
  const sessionId = await openSession(page, context, `QE-P20B cutoff ${NONCE}: a session.`);
  const alphaRef: Ref = { ref_kind: "ALPHA", ref: alpha! };
  const runRefs = fillRefs;
  await pin(context, sessionId, [{ ref_kind: "MARKET", ref: binding.binding_ref }, alphaRef, ...runRefs]);
  assertions.push(`setup (API, not under test): market context ${binding.binding_ref} with cutoff ${new Date(CUTOFF).toISOString()}, ALPHA ${alpha} and ${runRefs.length} more refs (${runRefs.map((ref) => ref.ref_kind).join(" ")}) pinned on ${sessionId}`);

  /* The screen's own contrast: a CHAT send on 01 is not causal. */
  await expect(chip(page, alphaRef)).toBeVisible({ timeout: 30_000 });
  const chat = await sendWith(page, alphaRef, `QE-P20B cutoff ${NONCE}: a chat send.`);
  expect(chat.status(), await chat.text()).toBeLessThan(300);
  await settled(context, sessionId);
  const chatPlan = (await plansOf(sessionId)).at(-1)!;
  expect(chatPlan.task_kind).toBe("CHAT");
  expect(chatPlan.context_items?.map((item) => [item.ref, item.admission])).toEqual([[alpha, "NOT_CAUSAL"]]);
  assertions.push(`contrast: 01 composer, chip ALPHA → CHAT task, the item's admission NOT_CAUSAL`);

  /* The causal send: the chip on 03 under the bound cutoff. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(chip(page, alphaRef)).toBeVisible({ timeout: 30_000 });
  const causal = await sendWith(page, alphaRef, `QE-P20B cutoff ${NONCE}: a causal send.`);
  expect(causal.status(), await causal.text()).toBeLessThan(300);
  expect(causal.request().postDataJSON().action_id, "03's composer sends the authoring action").toBe("authoring.request");
  expect(causal.request().postDataJSON().attachments).toEqual([alphaRef]);
  await settled(context, sessionId);
  const causalPlan = (await plansOf(sessionId)).at(-1)!;
  expect(causalPlan.task_kind).toBe("AUTHORING");
  expect(causalPlan.evaluation_scope).toMatchObject({ mode: "CAUSAL", causal: true, cutoff_utc_ms: CUTOFF });
  const item = causalPlan.context_items?.[0];
  expect(causalPlan.context_items).toHaveLength(1);
  expect(item).toMatchObject({ kind: "ATTACHMENT", ref_kind: "ALPHA", ref: alpha, trust: "UNTRUSTED_DATA", admission: "IDS_ONLY", data_through_utc_ms: null, pinned: true });
  assertions.push(`03 composer, chip ALPHA, Send → AUTHORING task under evaluation_scope CAUSAL cutoff ${CUTOFF}; the stored item ${JSON.stringify(item)}: delivered as an id, no data time, trust UNTRUSTED_DATA`);

  /* Size: eight on the control; the ninth pin (the ALPHA here) cannot be pressed. */
  for (const ref of runRefs) await chip(page, ref).click();
  await expect(attachRow(page).locator("[data-attach-count]")).toContainText("8/8 refs");
  await expect(attachRow(page)).toContainText("files · NOT_ENABLED · refs only");
  await expect(chip(page, alphaRef)).toBeDisabled();
  const posted = page.waitForResponse(isMessagePost);
  await composer(page).fill(`QE-P20B cutoff ${NONCE}: eight refs.`);
  await sendButton(page).click();
  const eight = await posted;
  expect(eight.status(), await eight.text()).toBeLessThan(300);
  expect((eight.request().postDataJSON().attachments as Ref[]).map((ref) => ref.ref).sort()).toEqual(runRefs.map((ref) => ref.ref).sort());
  await settled(context, sessionId);
  const eightItems = (await plansOf(sessionId)).at(-1)?.context_items ?? [];
  expect(eightItems).toHaveLength(8);
  expect(eightItems.every((row) => row.kind === "ATTACHMENT" && row.admission === "IDS_ONLY" && row.trust === "UNTRUSTED_DATA")).toBe(true);
  await expect(attachRow(page).locator("[data-attach-count]")).toContainText("0/8 refs", { timeout: 30_000 });
  assertions.push(`size: 8/8 on the control, files typed "files · NOT_ENABLED · refs only", with the ninth pin disabled; Send → POST ${eight.status()} with the eight refs; the stored plan delivers eight items, all IDS_ONLY and UNTRUSTED_DATA; the count is back to 0/8`);

  const nine = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
    data: { client_message_id: randomUUID(), idempotency_key: randomUUID(), text: `QE-P20B ${NONCE} nine refs`, mode: "ASK", context_revision: (await snapshotOf(context, sessionId)).context.revision, attachments: [...runRefs, alphaRef] } });
  expect(nine.status()).toBe(400);
  assertions.push(`size on the server (API, no screen can send it): nine attachments → ${nine.status()} ${(await nine.json()).error?.code}`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(attachRow(page).locator("[data-attach-ref]")).toHaveCount(9, { timeout: 60_000 });
  await expect(attachRow(page).locator("[aria-pressed='true']")).toHaveCount(0);
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: "eight refs." })).toHaveCount(1, { timeout: 60_000 });

  writeReceipt({
    test_id: "QE-P20B-attach-cutoff", mapped_requirement_ids: ["QF-SH-17", "QE-T067"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["read-only SQL: ai_native.turn_attempts.context_plan (the QE-P16 read)", "page.reload() on 03: the nine pins, no chip pressed, one turn of the eight-ref send"],
    expected_source_refs: ["POST /sessions/{id}/messages body and answer", "POST /market-context/resolve (the cutoff)", "stored plan evaluation_scope and context_items"],
    limitation: "setup through the API: the market context and the pins; the nine-ref send is API because no screen can send it. V1 attachments are ids only, so the cutoff has no value to refuse here: an ids-only item is admitted IDS_ONLY and carries no data time. A refused attachment past the cutoff does not exist in V1; a file attachment is NOT_ENABLED",
  });
  await context.close();
});
