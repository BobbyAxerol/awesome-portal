/**
 * A3-W2C (A3 §12.1 B3, §12.2 F48) on the real cell. Lane BROWSER_QUANTBT_REAL / DOMAIN_API_REAL. Nothing is stubbed; no
 * `route.fulfill`, no HAR, no injected response.
 *
 *  - QE-W2C-version-pin (B3): a version pinned without an alpha comes back on the snapshot with the alpha the person's
 *    own registry page pairs it with; the same version claimed for another alpha is the neutral 404
 *    AI_NATIVE_NOT_READABLE with the context revision unchanged; the outsider claiming the admin's version gets the
 *    same 404 (another workspace's version); the Library dialog links that version to Attempt Lineage of its alpha
 *    straight from the pin (no registered page needs to name it).
 *  - QE-W2C-finding-metric (F48): a checked finding (Save lesson with a PRESENT `metrics` value, as QE-P22A makes it)
 *    opens the Evidence Hub of its run with the cited tile focused (`data-cited-focus` on `[data-metric=<metric_id>]`,
 *    the line `data-cited-state=FOCUSED`, the tile is the focused element); a Results metric row, which names no
 *    locator, opens the same Hub at the run's head: no tile marked, no cited line.
 *
 * Needs the A3-W2C patch deployed on the cell (no migration). Setup through the API is labelled "setup (API, not under test)".
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REQUIREMENTS = ["A3-12-B3", "F48", "QF-05-13"];

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string; alpha_id?: string };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function newSession(context: BrowserContext): Promise<string> {
  const response = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { mode: "ASK", idempotency_key: `qe-w2c-${NONCE}-${Math.random().toString(36).slice(2, 10)}` } });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return (await response.json()).session.session_id as string;
}

async function patchContext(context: BrowserContext, sessionId: string, pin: Ref[]) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  return context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin } });
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

test("QE-W2C-version-pin: a version pin carries the alpha the registry pairs it with; a forged or foreign pair is the neutral 404", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  /* The person's own registry page (the read the Library and New Run make): two versions of two different alphas. */
  const registry = await getJson<{ entries: { alpha_id: string; alpha_version_id: string }[] }>(context, `/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}`);
  const version = registry.entries[0];
  const other = registry.entries.find((entry) => entry.alpha_id !== version?.alpha_id);
  expect(version && other, "two registered versions of two alphas in the admin workspace").toBeTruthy();
  const sessionId = await newSession(context);
  assertions.push(`setup (API, not under test): session ${sessionId}; registry page pairs ${version!.alpha_version_id} with ${version!.alpha_id}`);

  const pinned = await patchContext(context, sessionId, [{ ref_kind: "ALPHA_VERSION", ref: version!.alpha_version_id }]);
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(snapshot.context.pinned_refs).toContainEqual({ ref_kind: "ALPHA_VERSION", ref: version!.alpha_version_id, alpha_id: version!.alpha_id });
  assertions.push(`PATCH context pin ALPHA_VERSION ${version!.alpha_version_id} (no alpha) → snapshot pin carries alpha_id ${version!.alpha_id}`);

  const revision = snapshot.context.revision as number;
  const forged = await patchContext(context, sessionId, [{ ref_kind: "ALPHA_VERSION", ref: other!.alpha_version_id, alpha_id: version!.alpha_id }]);
  expect(forged.status()).toBe(404);
  expect((await forged.json()).error?.code).toBe("AI_NATIVE_NOT_READABLE");
  expect((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.revision).toBe(revision);
  assertions.push(`PATCH pin ${other!.alpha_version_id} claimed for ${version!.alpha_id} → 404 AI_NATIVE_NOT_READABLE, revision ${revision} unchanged`);

  const outsider = await signedIn(browser, "cell-outsider");
  const outsiderSession = await newSession(outsider);
  const foreign = await patchContext(outsider, outsiderSession, [{ ref_kind: "ALPHA_VERSION", ref: version!.alpha_version_id, alpha_id: version!.alpha_id }]);
  expect(foreign.status()).toBe(404);
  assertions.push(`cell-outsider PATCH pin of the admin's ${version!.alpha_version_id} with its true alpha → 404 (another workspace's version), same answer`);
  await outsider.close();

  await page.goto(`${ROOT}/s/${sessionId}`);
  await page.locator("[data-library-open]").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(`[data-library-open-alpha='${version!.alpha_version_id}']`)).toHaveAttribute("href", `/research/quantbt/alphas/${encodeURIComponent(version!.alpha_id)}/lineage?av=${encodeURIComponent(version!.alpha_version_id)}`, { timeout: 60_000 });
  await expect(dialog.locator(`[data-library-version-alpha='${version!.alpha_id}']`)).toHaveText(`alpha ${version!.alpha_id}`);
  await expect(dialog.locator("[data-library-version-unresolved]")).toHaveCount(0);
  assertions.push(`01 › Library dialog: the version row links Attempt Lineage of ${version!.alpha_id} from the pin, no "alpha not read"`);

  writeReceipt({
    test_id: "QE-W2C-version-pin", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-outsider"], actor_roles: ["ADMIN", "USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: [`GET ${API}/sessions/{id}/snapshot context.pinned_refs`],
    expected_source_refs: ["GET /research/alphas (the person's registry page)", `PATCH ${API}/sessions/{id}/context`, `GET ${API}/sessions/{id}/snapshot`],
    limitation: "the readout-off arm (no enrichment, strict 400 for a claim) cannot be driven on the shared cell; it is the unit lane (ai-native-w2c-version-pin.spec.ts)",
  });
  await context.close();
});

test("QE-W2C-finding-metric: a finding opens the Hub at its cited metric; a row with no locator opens at the run's head", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = completed.find((item) => /^qe-j(03|05|10)-/.test(item.binding?.alpha_id ?? "")) ?? completed.find((item) => /^qe-/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED qe- run with an alpha").toBeTruthy();
  const runId = run!.run_id;

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-W2C ${NONCE}: read a run.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  expect((await patchContext(context, sessionId, [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: run!.binding!.alpha_id! }])).status()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + its ALPHA`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:read_context");
  await settled(context, sessionId);
  const card = page.locator("[data-memory-readout]").first();
  await card.getByRole("button", { name: "Save lesson" }).click();
  const lesson = page.getByRole("form", { name: "Save lesson" });
  await lesson.getByRole("radio", { name: /observation/ }).check();
  await lesson.getByRole("textbox", { name: "lesson" }).fill(`QE-W2C ${NONCE}: the drawdown as published.`);
  await lesson.getByRole("textbox", { name: "method" }).fill("read from the 05 QuantBT Results dock of the pinned run");
  const valueSelect = lesson.getByRole("combobox", { name: "value" });
  const options = await valueSelect.locator("option").allTextContents();
  /* A `metrics` registry tile (MetricTile): the drawdown when offered, else any PRESENT value. The option label is
     `<row key> · <state> · <value>` (ReadResults.tsx, the value select); the evidence locator is checked on the answer below. */
  const present = options.find((text) => /^max_drawdown_fraction · PRESENT · /.test(text))
    ?? options.find((text) => text.includes(" · PRESENT · "));
  expect(present, `a PRESENT metrics value offered by the dock (options: ${options.join(" | ")})`).toBeTruthy();
  await valueSelect.selectOption({ label: present! });
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation" }).click();
  const observation = await (await observed).json();
  const recordId = observation.record_id as string;
  const metricId = observation.value.metric_id as string;
  expect(observation.value.evidence_ref).toContain(`#HISTORICAL/metrics/${metricId}`);
  assertions.push(`Save lesson (the person) → ${recordId}, PRESENT ${metricId}, evidence_ref ${observation.value.evidence_ref}`);

  await page.reload();
  const control = page.locator(`[data-readout-source='${recordId}']`);
  await expect(control).toHaveAttribute("data-locator", observation.value.evidence_ref, { timeout: 60_000 });
  await control.click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  const tile = page.locator(`[data-metrics] [data-metric='${metricId}'][data-cited-focus='true']`);
  await expect(tile).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator("[data-cited-evidence]")).toHaveAttribute("data-cited-state", "FOCUSED");
  expect(await tile.evaluate((element) => element === document.activeElement)).toBe(true);
  await expect(page.locator("[data-cited-focus]")).toHaveCount(1);
  assertions.push(`readout row › open source of ${recordId} → Hub of ${runId}: [data-metric=${metricId}] marked data-cited-focus and focused; the line says FOCUSED`);

  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await page.locator("[data-result-open='max_drawdown_fraction']").click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  await expect(page.locator("[data-metrics]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-cited-focus]")).toHaveCount(0);
  await expect(page.locator("[data-cited-evidence]")).toHaveCount(0);
  assertions.push("Results row max_drawdown_fraction › open › (no locator) → the same Hub at the run's head: no tile marked, no cited line");

  writeReceipt({
    test_id: "QE-W2C-finding-metric", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["the POST observations answer (value.evidence_ref)", "page.reload() before the click: the readout row names the locator"],
    expected_source_refs: ["GET sessions/{id}/readout sourced", "GET /quantbt/runs/{id}/evidence", "the Hub's [data-metric] tiles"],
    limitation: "an oos_performance locator, a locator of another run and a lane the Summary does not draw are the unit lane (citedMetric.w2c.test.tsx); the dock offers only the values of the pinned run",
  });
  await context.close();
});
