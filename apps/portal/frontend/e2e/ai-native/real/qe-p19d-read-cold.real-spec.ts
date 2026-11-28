/**
 * QF-05-15 · 05 cold entry: the session picker and Choose run (A2 §9.7 "run/fold chưa có không ép tạo giả"). Lane BROWSER_DOMAIN_REAL (a real run
 * of the Run Library is pinned; none is made).
 *
 * 05 with no session: nothing is read or created by itself, the picker lists the server's sessions, Pin run says why it waits; the person picks a
 * session, then a run on Choose run: one context.update, read back from the snapshot and after a reload. Picking another run replaces it.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-P19D-read-cold: 05 with no session picks a session and a run by hand; nothing is read or created by itself", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P19D ${NONCE}: a session for the cold entry.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  /* 1 · Cold 05: typed words, the server's list, nothing bound. */
  const coldStart = network.entries.length;
  const sessionsRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/sessions`, { timeout: 60_000 });
  await page.goto(`${ROOT}/read-results`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const picker = page.locator("[data-session-picker]");
  await expect(picker).toBeVisible({ timeout: 60_000 });
  await expect(picker).toContainText("evidence UNBOUND");
  await expect(page.locator("main")).toContainText("Pick a session and a run to read its evidence. Nothing reads the latest run by itself.");
  await expect(page.locator("[data-session-pick]").first()).toBeVisible({ timeout: 60_000 });
  /* The answer the page drew (its own limit), not a second read. */
  const listed = (await (await sessionsRead).json()).items as { session_id: string; title: string | null }[];
  const drawn = await page.locator("[data-session-pick]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-session-pick")));
  expect(drawn).toEqual(listed.map((item) => item.session_id));
  expect(drawn).toContain(sessionId);
  await expect(page.locator("[data-results-grid]")).toContainText("UNBOUND · no run selected");
  const chooseRun = page.locator("[data-choose-run]");
  await expect(chooseRun).toContainText("no run pinned", { timeout: 60_000 });
  await expect(chooseRun.locator("[data-reason]")).toContainText("Pin run ·");
  const firstPin = chooseRun.locator("[data-run-row]").first().getByRole("button", { name: /^Pin run/ });
  await expect(firstPin).toBeDisabled({ timeout: 60_000 });
  expect(network.entries.slice(coldStart).filter((entry) => entry.method !== "GET" && entry.path.includes("/ai-native/"))).toEqual([]);
  assertions.push(`cold /read-results: "evidence UNBOUND", the picker lists ${drawn.length} sessions, the same order as the GET sessions the page read, ${sessionId} among them; dock "UNBOUND · no run selected"; Pin run disabled with "${((await chooseRun.locator("[data-reason]").textContent()) ?? "").trim()}"; no write sent`);

  /* 2 · The person picks the session. */
  await page.locator(`[data-session-pick='${sessionId}']`).click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-session-picker]")).toHaveCount(0, { timeout: 30_000 });
  const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(JSON.stringify(before.context.pinned_refs)).not.toContain("\"RUN\"");
  assertions.push(`pick ${sessionId} → /read-results/${sessionId}; the snapshot pins no run`);

  /* 3 · Choose run: the person pins a run of the Run Library. */
  const library = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string }[];
  const rows = page.locator("[data-choose-run] [data-run-row]");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  const rowIds = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-run-row")));
  const chosen = library.find((item) => rowIds.includes(item.run_id));
  expect(chosen, "a COMPLETED run among the rows Choose run draws").toBeTruthy();
  const pinOne = async (runId: string) => {
    const row = page.locator(`[data-run-row='${runId}']`);
    await expect(row.getByRole("button", { name: `Pin run ${runId}` })).toBeEnabled({ timeout: 60_000 });
    const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
    await row.getByRole("button", { name: `Pin run ${runId}` }).click();
    const response = await patched;
    expect(response.status(), await response.text()).toBeLessThan(300);
    await expect(row.getByRole("button", { name: `Run ${runId} pinned` })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  };
  await pinOne(chosen!.run_id);
  const pinned = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect((pinned.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "RUN").map((ref) => ref.ref)).toEqual([chosen!.run_id]);
  const hub = await getJson(context, `/api/v1/quantbt/runs/${chosen!.run_id}/evidence`);
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect(page.locator("[data-result-row='revision'] .v")).toHaveText(hub.revision, { timeout: 60_000 });
  assertions.push(`Choose run › Pin run ${chosen!.run_id} → PATCH context 2xx; GET snapshot pins that RUN only; the dock reads its revision ${hub.revision}`);

  await page.reload();
  await expect(page.locator("[data-choose-run]")).toContainText(`pinned: ${chosen!.run_id}`, { timeout: 60_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(chosen!.run_id, { timeout: 60_000 });
  assertions.push(`page.reload(): Choose run says "pinned: ${chosen!.run_id}"`);

  /* 4 · Another pick replaces it (one RUN at a time). */
  const second = rowIds.find((id) => id !== null && id !== chosen!.run_id)!;
  await pinOne(second);
  const replaced = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect((replaced.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "RUN").map((ref) => ref.ref)).toEqual([second]);
  assertions.push(`Pin run ${second} replaces it: GET snapshot pins ${second} only`);

  writeReceipt({ test_id: "QE-P19D-read-cold", mapped_requirement_ids: ["QF-05-15"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [chosen!.run_id, second],
    persistence_assertion_refs: ["page.reload(): Choose run keeps the pin", "GET sessions/{id}/snapshot after each pin"],
    expected_source_refs: ["GET sessions", "GET /quantbt/runs?workspace_id=…&status=COMPLETED", "GET /quantbt/runs/{id}/evidence"],
    limitation: "the session itself was made by the person's first Send on 01; no fixture or API setup of a pin" });
  await context.close();
});
