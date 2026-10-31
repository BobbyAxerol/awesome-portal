/**
 * QF-06-11 · Capsule list / Older capsules pagination / selection in Details (A2 §9.8, CA-08; S12-P24). Lane BROWSER_DOMAIN_REAL (records of one alpha; no run is read or made).
 *
 * Details › capsules: the server's first page in order; a row's `select` reads `GET capsules/exports/{id}` and the drawer draws that manifest, compared field by field; a second row replaces it;
 * Older pages through the cursor list with the selection kept, a row of the older page can be selected; Newer returns; a second click clears; after a reload the list reads the same and nothing is selected
 * (selection is the reader's view state, the manifest stays the server's).
 *
 * Setup through the API (not under test): the ALPHA pin, a decision so a capsule names a record, the exports that make a second page.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const PAGE_SIZE = 20;

test.setTimeout(15 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

type Manifest = { capsule_id: string; manifest_digest: string; refs: { kind: string; id: string }[]; redactions: { count: number; by_reason: Record<"NOT_READABLE" | "RETRACTED" | "OTHER_WORKSPACE" | "LIMIT_EXCEEDED", number> } };
const lineOf = (manifest: Manifest) => {
  const reasons = manifest.redactions.by_reason;
  return `${manifest.refs.length} refs · redactions ${manifest.redactions.count} · NOT_READABLE ${reasons.NOT_READABLE} · RETRACTED ${reasons.RETRACTED} · OTHER_WORKSPACE ${reasons.OTHER_WORKSPACE} · LIMIT_EXCEEDED ${reasons.LIMIT_EXCEEDED}`;
};

/** A row's select: the read goes out on the click (or the query cache already held it), the drawer draws the server's answer. */
async function selectRow(page: Page, context: BrowserContext, capsules: Locator, capsuleId: string): Promise<Manifest> {
  const read = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/capsules/exports/${capsuleId}`, { timeout: 30_000 });
  await capsules.locator(`[data-capsule-select='${capsuleId}']`).click();
  expect((await read).status()).toBeLessThan(300);
  const manifest = await getJson<Manifest>(context, `${API}/capsules/exports/${capsuleId}`);
  const selected = capsules.locator(`[data-capsule-selected='${capsuleId}']`);
  await expect(selected).toContainText(lineOf(manifest), { timeout: 30_000 });
  await expect(selected).toContainText(`manifest digest ${manifest.manifest_digest}`);
  for (const ref of manifest.refs) await expect(selected).toContainText(`${ref.kind} ${ref.id}`);
  await expect(capsules.locator(`[data-capsule-select='${capsuleId}']`)).toHaveAttribute("aria-pressed", "true");
  await expect(capsules.locator(`[data-capsule-row='${capsuleId}']`)).toHaveAttribute("aria-current", "true");
  return manifest;
}

test("QE-P22A-capsule-selection: Details lists the capsules; a selected row draws GET exports/{id}; Older and Newer page with the selection kept", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = items.find((item) => /^qe-(?!p20b)/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED qe- run with an alpha").toBeTruthy();
  const alphaId = run!.binding!.alpha_id!;
  const session = await postJson(context, "/sessions", { title: `QE-P22A ${NONCE} capsules`, mode: "ASK", idempotency_key: `p22a-cap-${NONCE}` });
  const sessionId = session.session.session_id as string;
  const held = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: held.context.revision, pin: [{ ref_kind: "ALPHA", ref: alphaId }, { ref_kind: "RUN", ref: run!.run_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const decision = await postJson(context, "/decisions", { alpha_id: alphaId, decision: "PAUSE", rationale: `QE-P22A ${NONCE}: a capsule record.`, refs: [], assessment_ids: [], idempotency_key: `p22a-cap-d-${NONCE}` });
  for (let index = 0; index < PAGE_SIZE + 2; index += 1) {
    await postJson(context, "/capsules/exports", { session_id: sessionId, selection: { alpha_id: alphaId, experiment_ids: [], run_ids: [], record_ids: [], include_decisions: true }, target: "WORKSPACE_DOWNLOAD", idempotency_key: `p22a-cap-${index}-${NONCE}` });
  }
  type Listed = { items: { capsule_id: string }[]; next_cursor: string | null };
  const firstPage = await getJson<Listed>(context, `${API}/capsules/exports?session_id=${sessionId}`);
  expect(firstPage.items).toHaveLength(PAGE_SIZE);
  expect(firstPage.next_cursor).toBeTruthy();
  const secondPage = await getJson<Listed>(context, `${API}/capsules/exports?session_id=${sessionId}&cursor=${encodeURIComponent(firstPage.next_cursor!)}`);
  expect(secondPage.items.length).toBeGreaterThan(0);
  assertions.push(`setup (API, not under test): ${sessionId} pins ALPHA ${alphaId} and a run; decision ${decision.record_id}; ${PAGE_SIZE + 2} capsules, GET lists a first page of ${PAGE_SIZE} and a cursor page of ${secondPage.items.length}`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await page.locator("[data-open-details]").click();
  const drawer = page.getByRole("dialog", { name: "Details" });
  const capsules = drawer.locator("section[aria-label='capsules']");
  const drawnIds = async () => (await capsules.locator("[data-capsule-row]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-capsule-row") ?? "")));
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(firstPage.items.map((item) => item.capsule_id));
  await expect(capsules.locator("[data-capsule-selected]")).toHaveCount(0);
  assertions.push(`Details › capsules: ${PAGE_SIZE} rows, the server's first page in order, nothing selected`);

  /* Selection, read from the server. */
  const firstId = firstPage.items[0]!.capsule_id;
  const secondId = firstPage.items[1]!.capsule_id;
  const first = await selectRow(page, context, capsules, firstId);
  expect(first.refs.map((ref) => ref.id), "the capsule names the decision").toContain(decision.record_id);
  assertions.push(`select ${firstId} → GET capsules/exports/${firstId}; the drawer draws "${lineOf(first)}", each of its ${first.refs.length} refs ${decision.record_id} among them, and manifest digest ${first.manifest_digest}; the row is aria-pressed and aria-current`);
  await selectRow(page, context, capsules, secondId);
  await expect(capsules.locator(`[data-capsule-selected='${firstId}']`)).toHaveCount(0);
  await expect(capsules.locator(`[data-capsule-row='${firstId}']`)).not.toHaveAttribute("aria-current", "true");
  assertions.push(`select ${secondId} replaces it; ${firstId} is no longer marked`);

  /* Older and Newer, the selection stays. */
  await capsules.getByRole("button", { name: "Older capsules" }).click();
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(secondPage.items.map((item) => item.capsule_id));
  await expect(capsules.locator(`[data-capsule-selected='${secondId}']`)).toBeVisible();
  const olderId = secondPage.items[0]!.capsule_id;
  await selectRow(page, context, capsules, olderId);
  await capsules.locator("[data-capsules-newer]").click();
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(firstPage.items.map((item) => item.capsule_id));
  await expect(capsules.locator(`[data-capsule-selected='${olderId}']`)).toBeVisible();
  assertions.push(`Older capsules → the cursor page, the selection of ${secondId} kept; select ${olderId} there; Newer capsules → the first page, ${olderId} still drawn`);

  /* A second click clears: nothing was stored, nothing was written. */
  await capsules.getByRole("button", { name: "Older capsules" }).click();
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(secondPage.items.map((item) => item.capsule_id));
  await capsules.locator(`[data-capsule-select='${olderId}']`).click();
  await expect(capsules.locator("[data-capsule-selected]")).toHaveCount(0);

  await page.reload();
  await page.locator("[data-open-details]").click();
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(firstPage.items.map((item) => item.capsule_id));
  await expect(capsules.locator("[data-capsule-selected]")).toHaveCount(0);
  const writes = network.entries.filter((entry) => entry.method !== "GET" && entry.path.includes("/ai-native/capsules"));
  expect(writes, "selecting and paging wrote nothing").toEqual([]);
  assertions.push("a second click clears the selection; after page.reload() the list equals the server's first page and nothing is selected (selection is view state, a reload proves the list, the manifests were compared with GET above); no write in the page's network log");

  writeReceipt({
    test_id: "QE-P22A-capsule-selection", mapped_requirement_ids: ["QF-06-11"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [run!.run_id],
    persistence_assertion_refs: ["page.reload(): the list reads the server's first page again; selection is view state and is not restored"],
    expected_source_refs: ["GET capsules/exports?session_id&cursor", "GET capsules/exports/{id}"],
    limitation: "the pins, the decision and the exports are setup through the API; the Export dialog's own selection is QE-P19D-capsule-list; a refused manifest read is unit-tested",
  });
  await context.close();
});
