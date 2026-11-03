/**
 * QF-05-16 · Send to full verification on 05 (spec 05 §5; S12-P24, finding F33). Lane BROWSER_QUANTBT_REAL: a real run's evidence is read, none is made.
 *
 * The row opens New Run bound to the alpha and version of the run 05 reads: `core.run_identity.binding` of GET evidence, carried by New Run's `?alpha=&av=`. The form selects both, also
 * after a reload; the run total of the workspace is read BEFORE the click and again after it, and no POST reaches a run route.
 *
 * Setup through the API (not under test): the RUN and ALPHA pins.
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

const noRunSubmitted = (entries: { method: string; path: string }[]) => entries.filter((entry) => entry.method === "POST" && /\/(research|quantbt)\/runs(\/|$)/.test(entry.path));

test("QE-P22A-read-verify: 05 Send to full verification opens New Run bound to the alpha and version GET evidence publishes for the run it reads; nothing is submitted", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* A COMPLETED run whose Hub publishes a binding (a built-in or scratch run does not). */
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  let picked: { runId: string; alphaId: string; versionId: string } | null = null;
  for (const item of completed.filter((row) => /^qe-/.test(row.binding?.alpha_id ?? ""))) {
    const hub = await getJson(context, `/api/v1/quantbt/runs/${item.run_id}/evidence`);
    const binding = hub.core.run_identity?.binding;
    if (hub.availability.state === "AVAILABLE" && binding?.availability.state === "AVAILABLE") {
      picked = { runId: item.run_id, alphaId: binding.alpha_id, versionId: binding.alpha_version_id };
      break;
    }
  }
  expect(picked, "a COMPLETED qe- run with published evidence and a published binding").toBeTruthy();
  const { runId, alphaId, versionId } = picked!;

  const created = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { title: `QE-P22A ${NONCE} verify`, mode: "ASK", idempotency_key: `p22a-verify-${NONCE}` } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const sessionId = (await created.json()).session.session_id as string;
  const held = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: held.context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} and ALPHA ${alphaId}; GET evidence core.run_identity.binding ${alphaId} · ${versionId}`);

  const runTotal = async () => {
    let count = 0;
    let cursor: string | null = null;
    do {
      const body: { items: unknown[]; page: { next_cursor: string | null } } = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      count += body.items.length;
      cursor = body.page.next_cursor;
    } while (cursor);
    return count;
  };

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect(page.locator("[data-result-row='max_drawdown_fraction'] .v")).toContainText("PRESENT", { timeout: 60_000 });
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const list = page.getByRole("group", { name: "Actions list" });
  await expect(list).toBeVisible();
  const send = list.getByRole("button", { name: "Send to full verification" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await expect(send).toHaveAttribute("title", new RegExp(versionId));

  /* Both totals: the baseline is read before the click. */
  const postsBefore = noRunSubmitted(network.entries).length;
  const runsBefore = await runTotal();
  expect(runsBefore, "the total counts real runs, this run among them").toBeGreaterThan(0);
  await send.click();
  await page.waitForURL((url) => url.pathname === "/research/quantbt/runs/new", { timeout: 30_000 });
  const query = new URL(page.url()).searchParams;
  expect(query.get("alpha")).toBe(alphaId);
  expect(query.get("av")).toBe(versionId);
  /* A3-F (DX-452, DX-A3F-1): the copy of the run 05 reads opens on the Optimization step; the alpha / version binding is on the Context step. */
  expect([query.get("from"), query.get("step")]).toEqual([runId, "optimization"]);
  await expect(page.locator("[data-screen='new-run']")).toBeVisible({ timeout: 60_000 });
  const selected = async () => page.locator("[data-step-pill][aria-selected='true']").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-step-pill")));
  /* Closing 3: the link opens New Run on Optimization (A3-F); the person's click on Context writes the step to the address (HiFi 02-18, `context`
     leaves the address clean), so a reload opens on Context and keeps the binding. The second pass asserts that, not the opening step again. */
  const bindingOnContext = async (opening: boolean) => {
    await expect.poll(selected, { timeout: 60_000, message: `New Run opened on ${JSON.stringify(await selected())}, address ${page.url()}` }).toEqual([opening ? "optimization" : "context"]);
    if (opening) await page.locator("[data-step-pill='context']").click();
    await expect(page.getByLabel("Alpha", { exact: true })).toHaveValue(alphaId, { timeout: 60_000 });
    await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(versionId, { timeout: 60_000 });
  };
  await bindingOnContext(true);
  await page.reload();
  await bindingOnContext(false);
  assertions.push("New Run opened on the Optimization step (A3-F); the Context step shows the alpha and version bound; after a reload the address (now without `step`) opens Context with the same binding");
  expect(noRunSubmitted(network.entries).length, "no POST to a run route").toBe(postsBefore);
  const runsAfter = await runTotal();
  expect(runsAfter, "no run was made").toBe(runsBefore);
  assertions.push(`Actions › Send to full verification (title names ${versionId}) → New Run ?alpha=${alphaId}&av=${versionId}&from=${runId}&step=optimization (A3-F); on Context the form's Alpha and Alpha version selected to GET evidence's binding, also after page.reload(); no POST to a run route; GET runs total ${runsBefore} before the click, ${runsAfter} after`);

  writeReceipt({
    test_id: "QE-P22A-read-verify", mapped_requirement_ids: ["QF-05-16"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on New Run: both selects keep the bound ids", "GET /quantbt/runs total after the reload"],
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence core.run_identity.binding", "GET /quantbt/runs total before and after the click"],
    limitation: "the pins are setup through the API; New Run is Research's own screen, read here, never submitted; the closed row (a run with no published binding) is unit-tested, no such run is reachable in a session here",
  });
  await context.close();
});
