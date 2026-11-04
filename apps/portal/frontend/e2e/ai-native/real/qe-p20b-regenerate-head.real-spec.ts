/**
 * QF-02-26 · Regenerate on the head (spec 02 §9 PROPOSAL_BASE_STALE; S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * The person's save makes a proposal STALE. Regenerate on the head, clicked in BUILD mode, sends the fixed sentence; the adapter selects `authoring_regenerate` from it, reads the draft and proposes again on that head.
 * The spec reads GET proposals before the click and after it: exactly one new proposal, its base_revision_id = the person's head, its card on 02 with Apply change, the stale one not applied, all kept after a reload.
 * Nothing is typed in place of the control.
 *
 * Setup through the API (not under test): the draft, its source and the pin of the draft.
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
const SOURCE = unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P20B stale ${NONCE} · minimal valid imported alpha`);
const STALE = "source edited while proposal pending · re-check required";

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-P20B-regenerate-head: the person's Regenerate on the head in BUILD mode makes one new proposal on the head, 02 draws it with Apply change, the stale one is not applied, and a reload keeps it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  let finished = false;
  let reached = "nothing yet";

  try {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20B ${NONCE}: a proposal that goes stale.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p20b-st-draft-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  const saved = await (await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p20b-st-save-${NONCE}` } })).json();
  const base = saved.revision.revision_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, draft ${draftId} head ${base}, pinned`);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await send(page, `scenario:authoring_propose draft=${draftId}`);
  await settled();
  let proposalId = "";
  await expect.poll(async () => { proposalId = ((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[]).find((item) => item.state === "PROPOSED")?.proposal_id ?? ""; return proposalId; }, { timeout: 60_000 }).toMatch(/^pp_/);

  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toHaveValue(SOURCE, { timeout: 30_000 });
  const card = page.locator(`[data-proposal-card='${proposalId}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();
  await expect(card).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });

  /* The person moves the head. */
  const edited = `${SOURCE}\n# the person's own edit ${NONCE}\n`;
  await editor.fill(edited);
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const writeResponse = await written;
  expect(writeResponse.status()).toBe(201);
  const head = (await writeResponse.json()).revision.revision_id as string;

  await expect(card).toHaveAttribute("data-proposal-state", "STALE", { timeout: 60_000 });
  await expect(card).toContainText(STALE);
  await expect(page.locator("[data-header-cta] button")).toBeDisabled();
  await expect(page.locator("[data-header-cta] [data-reason]")).toHaveText(STALE);
  await expect(card.getByRole("button", { name: "Apply change", exact: true })).toHaveCount(0);
  const axis = (await snapshot()).axes.proposal;
  expect(axis?.state).toBe("STALE");
  assertions.push(`the person saves on 02 → head ${head}; the snapshot's proposal axis reads STALE; the card reads STALE with "${STALE}"; the header CTA is disabled with those words; the card offers no Apply change`);

  /* Regenerate. */
  const regenerate = card.getByRole("button", { name: "Regenerate on the head", exact: true });
  await expect(regenerate).toHaveAttribute("title", new RegExp(`never forces ${proposalId}`));
  /* Baseline read before the click: one proposal, and Build pressed. */
  const proposalsOf = async () => (await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[];
  const before = await proposalsOf();
  expect(before.map((item) => item.proposal_id)).toEqual([proposalId]);
  await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");
  const activityBefore = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { seq?: number }[]).length;
  assertions.push(`baseline before the click: GET proposals holds only ${proposalId}, the composer's mode is Build`);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/messages`));
  await regenerate.click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const sent = response.request().postDataJSON() as { text: string; mode?: string; action_id?: string; attachments?: unknown };
  const expectedText = `Regenerate the source change ${proposalId} on the current head ${head}.`;
  expect(sent.text).toBe(expectedText);
  expect(sent.mode).toBe("BUILD");
  await settled();
  const turns = page.locator("[data-turn][data-role='USER']");
  await expect(turns.last()).toContainText(expectedText, { timeout: 60_000 });
  const events = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { type: string; task_id: string | null; payload: { name?: string; outcome?: string; failure_code?: string | null } }[]);
  expect(events.length).toBeGreaterThan(activityBefore);
  const lastTask = events.filter((event) => event.type === "turn.completed").at(-1)?.task_id;
  expect(lastTask).toBeTruthy();
  const called = events.filter((event) => event.task_id === lastTask && event.type === "tool.call.completed").map((event) => `${event.payload.name} ${event.payload.outcome}${event.payload.failure_code ? ` ${event.payload.failure_code}` : ""}`);
  reached = `Regenerate on the head (the person, 02) sent action_id ${String(sent.action_id)}, mode ${sent.mode}; the turn ${lastTask} called ${called.join(", ") || "no tool"}; GET proposals holds ${(await proposalsOf()).length}`;
  expect(called, reached).toEqual(["draft.read SUCCEEDED", "draft.propose_change SUCCEEDED"]);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText(`A new proposal on the head waits for you; ${proposalId} stays closed.`, { timeout: 60_000 });
  assertions.push(`Regenerate on the head (the person, 02) → POST messages ${response.status()} with "${expectedText}", mode ${sent.mode}; the person's turn is drawn and the agent closes naming ${proposalId} as closed`);

  /* What the click made: one proposal, on the head. */
  await expect.poll(async () => (await proposalsOf()).length, { timeout: 60_000, intervals: [1_000] }).toBe(before.length + 1);
  const afterClick = await proposalsOf();
  const fresh = afterClick.find((item) => item.proposal_id !== proposalId)?.proposal_id ?? "";
  expect(fresh).toMatch(/^pp_[a-z2-7]{20}$/);
  expect(afterClick.find((item) => item.proposal_id === fresh)?.state).toBe("PROPOSED");
  const detail = await getJson(context, `${API}/proposals/${fresh}`);
  const freshBase = (detail.base_revision_id ?? detail.proposal?.base_revision_id) as string;
  expect(freshBase).toBe(head);
  assertions.push(`after the click: GET proposals holds ${before.length + 1}, the new ${fresh} PROPOSED, GET proposals/{id} base_revision_id ${freshBase} = the person's head; the turn ${lastTask} called ${called.join(", ")}; nothing was typed in place of the control`);

  /* 02 draws the new card; the stale one offers nothing to apply. */
  const freshCard = page.locator(`[data-proposal-card='${fresh}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();
  await expect(freshCard).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  await expect(freshCard.getByRole("button", { name: "Apply change", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-proposal-card='${proposalId}']`).getByRole("button", { name: "Apply change", exact: true })).toHaveCount(0);
  assertions.push(`02 draws ${fresh} PROPOSED with Apply change on the card; no card of ${proposalId} offers Apply change`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.locator(`[data-proposal-card='${fresh}']`).filter({ has: page.locator("[data-proposal-actions]") }).first()).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  await expect(page.locator(`[data-proposal-card='${fresh}']`).getByRole("button", { name: "Apply change", exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-proposal-card='${proposalId}']`).getByRole("button", { name: "Apply change", exact: true })).toHaveCount(0);
  await expect(editor).toHaveValue(edited, { timeout: 30_000 });
  const after = await getJson(context, `${API}/drafts/${draftId}`);
  expect(after.head.revision_id).toBe(head);
  const finalList = await proposalsOf();
  expect(finalList.length).toBe(before.length + 1);
  const stale = finalList.find((item) => item.proposal_id === proposalId);
  expect(stale, "the stale proposal is still listed").toBeTruthy();
  expect(stale?.state === "ACCEPTED" || stale?.state === "APPLIED", "nothing applied the stale proposal").toBe(false);
  assertions.push(`after page.reload(): ${fresh} still PROPOSED with Apply change, GET proposals still ${finalList.length}, the draft head and the editor still the person's ${head}, ${proposalId} not applied (GET state ${stale?.state})`);

  finished = true;
  } finally {
    writeReceipt({
    test_id: "QE-P20B-regenerate-head",
    mapped_requirement_ids: ["QF-02-26"],
    lane: "BROWSER_DOMAIN_REAL",
    status: finished && test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions: finished ? assertions : [...assertions, `not finished, last reached: ${reached}`], network: network.entries,
    persistence_assertion_refs: finished ? ["page.reload(): the new proposal comes back from the server", `GET ${API}/drafts/{id}: the head stays the person's`, `GET ${API}/drafts/{id}/proposals`] : [],
    expected_source_refs: [`GET ${API}/drafts/{id}/proposals and ${API}/proposals/{id} (base_revision_id)`, `GET ${API}/sessions/{id}/activity`, "POST messages request body"],
    limitation: finished
      ? "scripted TEST_ADAPTER: the regeneration is the scenario authoring_regenerate, selected by the sentence the button sends, not a model's judgement of the change. Setup through the API: the draft, its source and the pin. The new proposal is not applied here; Apply change has its own row"
      : "the person's click does not reach a new proposal on this commit: 02's composer sends analysis.request, an ANALYSIS task offers neither draft.read nor draft.propose_change, so authoring_regenerate stops at DENIED TOOL_NOT_IN_TASK_SUBSET (DEFECTS.md)",
  });
  await context.close();
  }
});
