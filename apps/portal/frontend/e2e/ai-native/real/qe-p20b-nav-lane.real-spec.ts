/**
 * QF-05-14 · Open from / back to Run Library / Lineage keeps source, run and lane (A2 §9.7, QE-T044; S12-P20). Lane BROWSER_DOMAIN_REAL.
 *
 * The lane is moved off its default first (the person's Evidence lane select, stored in the session), so "kept" cannot pass by the default. After each trip the spec reads run and lane on the screen and on the server.
 * Source: the return link names where 05 was opened from, and `from_ref` goes back to that exact screen.
 *
 * Open from Run Library is NOT a click: the Research Run Library has no control that opens 05 (BR-86, Q_UPSTREAM_REQUEST), so the `/enter` link such a control would carry is loaded with page.goto and the spec asserts
 * that no such control is on the Run Library page. Setup through the API (not under test): the pins.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P20B-nav-lane: from 05 to the Run Library and Lineage and back, source, run and a non-default lane are kept on the screen and on the server; the entry from Run Library is the /enter link, no Research control exists", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null };
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as Row[];
  /* The newest runs change with what else ran on the cell: take the first whose alpha has lineage to compare with. */
  let run: Row | undefined;
  for (const item of completed.filter((candidate) => candidate.binding?.alpha_id)) {
    const answer = await context.request.get(`${API}/profiles/${item.binding!.alpha_id}/lineage`);
    if (answer.ok() && ((await answer.json()).nodes ?? []).length > 0) { run = item; break; }
  }
  expect(run, "a COMPLETED run whose alpha has lineage in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const shortRun = runId.slice(0, 13);

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20B ${NONCE}: lane across a trip.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, RUN ${runId} and ALPHA ${alphaId} pinned`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  const lane = page.getByRole("combobox", { name: "Evidence lane" });
  await expect(lane).toHaveValue("HISTORICAL", { timeout: 60_000 });
  const laneOnServer = async () => JSON.stringify((await snapshot()).selected?.lane ?? (await snapshot()).context.pinned_refs);
  const before = await laneOnServer();
  expect(before).not.toContain("CURRENT_SOURCE");
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
  await lane.selectOption("CURRENT_SOURCE");
  expect((await patched).status()).toBeLessThan(300);
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 30_000 });
  await expect.poll(laneOnServer, { timeout: 30_000 }).toContain("CURRENT_SOURCE");
  assertions.push(`the person moves Evidence lane off the default: HISTORICAL → CURRENT_SOURCE, on the screen and in GET snapshot`);
  const kept = async (label: string) => {
    await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
    await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
    expect(await laneOnServer(), label).toContain("CURRENT_SOURCE");
  };

  /* Run Library and back. */
  await page.locator("[data-open-run-library]").click();
  await page.waitForURL(/\/research\/quantbt\/runs$/, { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await kept("after the Run Library");
  assertions.push(`toolbar Run Library → /research/quantbt/runs lists ${shortRun}; browser Back → 05 with run ${runId} and lane CURRENT_SOURCE, on the screen and in GET snapshot`);

  /* Lineage and back. */
  await page.locator("[data-open-lineage]").click();
  await page.waitForURL(new RegExp(`/next/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const lineage = await getJson(context, `${API}/profiles/${alphaId}/lineage`);
  await expect(page.locator("[data-next-dock='lineage'] [data-lineage-node]")).toHaveCount((lineage.nodes as unknown[]).length, { timeout: 60_000 });
  expect((lineage.nodes as unknown[]).length).toBeGreaterThan(0);
  const back = page.locator("[data-return-link]");
  await expect(back).toContainText("05 Read");
  await back.click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await kept("after Lineage");
  assertions.push(`toolbar Lineage → 06 on the lineage dock, ${(lineage.nodes as unknown[]).length} node(s) as GET profiles/${alphaId}/lineage; return link "05 Read" → 05 with run ${runId} and lane CURRENT_SOURCE, on the screen and in GET snapshot (lane re-checked after Lineage)`);

  /* Open from the Run Library. A3-G (B1, AP-03; DX-453) superseded BR-86: each row draws its AI Native entry (Open in AI Native
     on the reader's own session, else Discuss this run), an /enter link from run_library; 05 itself is still reached by its /enter link. */
  await page.goto("/research/quantbt/runs");
  await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
  const rowEntry = page.locator(`main article[data-run='${runId}'] a[data-ai-native-entry]`);
  await expect(rowEntry).toHaveCount(1, { timeout: 60_000 });
  const rowHref = (await rowEntry.getAttribute("href")) ?? "";
  expect(rowHref).toMatch(/\/research\/quantbt\/ai-native\/enter\?target=ai_native_(verify|start)&/);
  expect(new URL(rowHref, "http://x").searchParams.get("from")).toBe("run_library");
  await expect(page.locator("main").getByRole("link", { name: /Open in 05/ })).toHaveCount(0);
  assertions.push(`the Run Library row of ${shortRun} draws one AI Native entry "${((await rowEntry.textContent()) ?? "").trim()}" → ${rowHref} (A3-G B1); no control opens 05 directly, so the next step loads 05's /enter link with page.goto`);
  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=run_library`);
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  const source = page.locator("[data-return-link]");
  await expect(source).toContainText("Run Library", { timeout: 60_000 });
  await kept("after the /enter link");
  await source.click();
  await page.waitForURL(/\/research\/quantbt\/runs$/, { timeout: 30_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-return-link]")).toContainText("Run Library", { timeout: 60_000 });
  await kept("after Back from the source");
  assertions.push("/enter?from=run_library → 05 with the source named on the return link \"Run Library\", run and lane kept; the link → the Run Library; Back → 05 with the source, run and lane kept");

  /* Source with its own ref: from_ref returns to that run's Evidence Hub. */
  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=evidence_hub&from_ref=${runId}`);
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  const hubLink = page.locator("[data-return-link]");
  await expect(hubLink).toContainText("Evidence Hub", { timeout: 60_000 });
  await kept("after the Evidence Hub link");
  await hubLink.click();
  await page.waitForURL(new RegExp(`/${runId}`), { timeout: 30_000 });
  assertions.push(`/enter?from=evidence_hub&from_ref=${runId} → return link "Evidence Hub" → ${new URL(page.url()).pathname}: the source keeps its run`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await kept("after a fresh load");
  await page.reload();
  await kept("after page.reload()");

  writeReceipt({
    test_id: "QE-P20B-nav-lane", mapped_requirement_ids: ["QF-05-14", "QE-T044"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() of 05: run and lane", "GET sessions/{id}/snapshot after every trip"],
    expected_source_refs: ["GET sessions/{id}/snapshot", "GET profiles/{alpha}/lineage", "GET /quantbt/runs"],
    limitation: "Open from the Run Library is not a click: Research has no control that opens 05 (BR-86, asserted on the page), so that direction is the /enter link loaded with page.goto. Pins through the API",
  });
  await context.close();
});
