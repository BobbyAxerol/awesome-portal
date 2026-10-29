/**
 * QE-T038 · QF-01-06 · QF-SH-19 · 01 Start Research on the cell (A2 §9.3):
 * free chat (the scripted model answers through the real gateway), the
 * research brief written through Edit brief / Save brief and read back after a
 * reload, the Ask / Build switch persisted as the session's mode, and the
 * composer draft kept as designed — in this tab only (sessionStorage, marked
 * Unsaved) across a focus switch to 05 and back and across a reload, absent in
 * a second tab, and never sent to the server. Lane BROWSER_DOMAIN_REAL.
 *
 * Nothing goes through the API except reads used as expected values.
 */
import { expect, test, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

type Brief = { seq: number; head: { seq: number; fields: Record<string, string | null> } | null };

async function briefRows(page: Page): Promise<Record<string, string>> {
  const rows = await page.locator("[data-brief-card] .ab .an-kv").evaluateAll((nodes) =>
    nodes.map((node) => [(node.querySelector(".k")?.textContent ?? "").trim(), (node.querySelector(".v")?.textContent ?? "").trim()] as const));
  return Object.fromEntries(rows);
}

test("QE-T038 · QF-01-06 · QF-SH-19: free chat, brief saved and read back, Ask/Build persisted, composer draft kept in this tab only", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const draftText = `QE-T038 ${NONCE} draft · not sent`;
  const carriedDraft: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && (request.postData() ?? "").includes(draftText)) carriedDraft.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });

  /* 1 · Free chat: the first Send creates the session; the scripted model's reply streams back through the gateway. */
  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-T038 ${NONCE}: free chat, nothing pinned.`);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/sessions`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await created).status()).toBeLessThan(300);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const reply = page.locator("[data-turn][data-role='AGENT']").first();
  await expect(reply).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await expect(reply).toContainText("so I did not retrieve anything.", { timeout: 60_000 });
  assertions.push(`01 first Send created ${sessionId}; the scripted model's free-chat reply streamed back (labelled TEST_ADAPTER)`);

  /* 2 · Research brief: Edit brief → four fields → Save brief → one revision against the read seq; the card redraws from the server. */
  const briefCard = page.locator("[data-brief-card]");
  await expect(briefCard).toHaveAttribute("data-brief-seq", "0", { timeout: 60_000 });
  const before = (await (await context.request.get(`${API}/sessions/${sessionId}/brief`)).json()) as Brief;
  expect(before.head).toBeNull();
  await briefCard.locator("[data-brief-edit]").click();
  const drawer = page.getByRole("dialog", { name: "Edit brief" });
  await expect(drawer).toBeVisible();
  const typed = {
    question: `QE-T038 ${NONCE}: does the regime filter cut drawdown?`,
    data: "BTCUSDT 1h",
    keep_unchanged: "entry rule and windows",
    scope: "historical lane only",
  };
  for (const [key, value] of Object.entries(typed)) await drawer.locator(`[data-brief-field='${key}']`).fill(value);
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/brief/revisions`);
  await drawer.locator("[data-brief-save]").click();
  const saveResponse = await saved;
  expect(saveResponse.status(), await saveResponse.text()).toBeLessThan(300);
  const saveBody = await saveResponse.json();
  await expect(drawer).toHaveCount(0, { timeout: 30_000 });
  await expect(briefCard).toHaveAttribute("data-brief-seq", "1", { timeout: 30_000 });
  const server = (await (await context.request.get(`${API}/sessions/${sessionId}/brief`)).json()) as Brief;
  expect(server.seq).toBe(1);
  expect(server.head?.fields).toMatchObject(typed);
  const rows = await briefRows(page);
  expect(rows).toMatchObject({ question: typed.question, data: typed.data, "keep unchanged": typed.keep_unchanged, scope: typed.scope });
  assertions.push(`Edit brief → 4 fields → Save brief → POST brief/revisions ${saveResponse.status()} (revision ${saveBody.revision?.seq ?? "?"}, expected_seq 0); the card rows equal GET /brief head (seq ${server.seq})`);

  /* 3 · Ask / Build: Build pressed → context.update { mode }; pressed follows the server's mode. */
  const mode = page.getByRole("group", { name: "Mode" });
  await expect(mode.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true");
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await mode.getByRole("button", { name: "Build" }).click();
  expect((await patched).status()).toBeLessThan(300);
  await expect(mode.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  const snapshotMode = (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).context.mode as string;
  expect(snapshotMode).toBe("BUILD");
  assertions.push("Mode › Build → PATCH context 2xx; Build pressed; snapshot context.mode BUILD");

  /* 4 · Reload: the brief and the mode are read back from the server. */
  await page.reload();
  await expect(page.locator("[data-brief-card]")).toHaveAttribute("data-brief-seq", "1", { timeout: 60_000 });
  expect(await briefRows(page)).toMatchObject({ question: typed.question, data: typed.data, "keep unchanged": typed.keep_unchanged, scope: typed.scope });
  await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  persistence.push(`page.reload() of 01: brief revision 1 (four fields) and mode BUILD read back from GET /brief and the snapshot`);
  assertions.push("after page.reload(): brief card revision 1 with the four saved fields; Build still pressed");

  /* 5 · Composer draft: typed, not sent → Unsaved; kept across 01 → 05 → 01 and a reload in this tab; absent in a second tab. */
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill(draftText);
  await expect(page.locator("[data-unsaved]")).toBeVisible();
  await page.getByRole("navigation", { name: "AI Native focus" }).getByRole("link", { name: "05 Read" }).click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const on05 = await page.getByRole("textbox", { name: "Message" }).inputValue();
  await page.getByRole("navigation", { name: "AI Native focus" }).getByRole("link", { name: "01 Start" }).click();
  await page.waitForURL(new RegExp(`/s/${sessionId}$`), { timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(draftText, { timeout: 30_000 });
  await expect(page.locator("[data-unsaved]")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(draftText, { timeout: 60_000 });
  await expect(page.locator("[data-unsaved]")).toBeVisible();
  const second = await context.newPage();
  await second.goto(`${ROOT}/s/${sessionId}`);
  await expect(second.getByRole("textbox", { name: "Message" })).toBeVisible({ timeout: 60_000 });
  await expect(second.locator("[data-brief-card]")).toHaveAttribute("data-brief-seq", "1", { timeout: 60_000 });
  expect(await second.getByRole("textbox", { name: "Message" }).inputValue()).toBe("");
  await second.close();
  const activity = JSON.stringify(await (await context.request.get(`${API}/sessions/${sessionId}/activity?limit=200`)).json());
  expect(activity).not.toContain(draftText);
  expect(carriedDraft).toEqual([]);
  assertions.push(`composer draft typed and not sent → "Unsaved · kept in this tab only"; 05 composer read "${on05 === draftText ? "the same draft" : on05 === "" ? "empty" : "another text"}"; back on 01 the draft is there; after page.reload() it is there; a second tab of the same session shows an empty composer (sessionStorage per tab, by design); no request carried the draft and the session's Activity does not contain it`);
  persistence.push("page.reload() of 01 keeps the composer draft (this tab's sessionStorage, keyed by actor and session — local view state by design, never the server)", "a second tab reads brief revision 1 from the server and no draft");

  writeReceipt({ test_id: "QE-W4-start-brief-composer",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T038", "QF-01-06", "QF-SH-19"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /ai-native/sessions/{id}/brief (seq, head.fields)", "POST /ai-native/sessions/{id}/brief/revisions response", "GET /ai-native/sessions/{id}/snapshot (context.mode)", "GET /ai-native/sessions/{id}/activity (the draft is not in it)"],
    limitation: "the composer draft is tab-local view state by design (QF-SH-19, sessionStorage): its persistence is the tab's, not the server's; pinning on 01 is QE-J05 / QE-J08; the free-chat reply is the scripted TEST_ADAPTER" });
  await context.close();
});
