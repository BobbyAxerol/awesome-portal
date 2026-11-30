/**
 * A3 U-R3 (BR-11, A3 §5.4): a version registered OUTSIDE AI Native (the Alpha Import screen) is opened read-only in 02, branched into a child
 * draft with lineage, and the child is validated; on the cell. Lane BROWSER_DOMAIN_REAL. No model call.
 *
 * Setup (the Alpha Import screen, the person's own clicks there, not under test): fresh bytes registered as a DRAFT version with no AI Native record.
 * Under test: 02 › Pick a source › `View source` of that row reads `GET /ai-native/alpha-versions/{id}/source?alpha_id=` (nothing is created:
 * `GET drafts` lists the same drafts before and after); the read-only editor holds exactly the imported bytes and says Alpha Import; the bytes
 * hash to the version's code digest (`GET /research/alphas` `source_digest`); another workspace's member gets the neutral 404 and no text.
 * `Branch to edit` posts `drafts` origin REGISTERED_VERSION of that version: 201, the child's head equals the registered bytes, its lineage names
 * the version (origin alpha_version_id, parent null), the registered bytes are unchanged. On 03 the child's Check answers REGISTERED_BYTES with
 * that version (the registry holds the bytes); after a reload the child, its lineage and the Check come back from the server.
 *
 * Fault half (lane F, unit / DB): `research-alpha-registered-source.spec.ts`, `ai-native-a3b-registered-source.spec.ts`,
 * `ai-native-a3b-registered-source.db.spec.ts` (forbidden workspace 403, wrong association / unknown 404, digest mismatch, retention gone,
 * oversize, no stored bytes; nothing written). The agent reader `research.read_alpha_source` (pin ALPHA_VERSION) is unit-tested there too: the
 * scripted adapter has no scenario for it.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.31.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-a3b-src-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-A3B registered source ${NONCE} · minimal valid imported alpha`);
const HEX = createHash("sha256").update(Buffer.from(SOURCE, "utf8")).digest("hex");

test.setTimeout(20 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function importOutside(page: Page): Promise<string> {
  await page.goto("/research/quantbt/alpha-import");
  const screen = page.locator("[data-screen='alpha-import']");
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await screen.getByRole("textbox", { name: "Alpha source text" }).fill(SOURCE);
  const parsed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/parse", { timeout: 120_000 });
  await screen.locator("button[data-action='parse']").click();
  expect((await parsed).status()).toBeLessThan(300);
  await screen.locator("button[data-nav='2']").click();
  const gated = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/gates", { timeout: 300_000 });
  await screen.locator("button[data-action='run-gates']").click();
  expect((await gated).status()).toBeLessThan(300);
  await screen.locator("button[data-nav='3']").click();
  const step3 = screen.locator("section[data-step='3']");
  await step3.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const imported = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/register", { timeout: 120_000 });
  await step3.locator("button[data-action='register']").click();
  const response = await imported;
  const body = await response.json();
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBeLessThan(300);
  return body.alpha_version_id as string;
}

test("QE-A3B-registered-source: a version imported outside AI Native opens read-only with its exact bytes, branches into a child with lineage, and the child is validated", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  const version = await importOutside(page);
  const registry = await getJson(context, `/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`);
  const row = ((registry.entries ?? []) as { alpha_version_id: string; source_digest?: string; code_digest?: string }[]).find((entry) => entry.alpha_version_id === version)!;
  expect(row, "the registry lists the imported version").toBeTruthy();
  expect((row.source_digest ?? row.code_digest ?? "").replace(/^sha256:/, "")).toBe(HEX);
  assertions.push(`setup (Alpha Import screen, not under test): ${ALPHA_ID} registered as ${version}, registry digest sha256:${HEX.slice(0, 12)}… = sha256 of the bytes typed`);

  /* 02 cold entry › Pick a source › View source. */
  const draftsBefore = ((await getJson(context, `${API}/authoring/sources`)).drafts?.entries ?? []).length as number;
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Pick a source" }).click();
  const picker = page.getByRole("group", { name: "Source picker" });
  const read = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/alpha-versions/${version}/source`, { timeout: 60_000 });
  await picker.locator(`[data-view-registered-source='${version}']`).click();
  const readResponse = await read;
  expect(readResponse.status()).toBe(200);
  expect(new URL(readResponse.url()).searchParams.get("alpha_id")).toBe(ALPHA_ID);
  const sourceBody = await readResponse.json();
  expect(sourceBody).toMatchObject({ schema_version: "ai_native.registered_source.v1", state: "AVAILABLE", alpha_id: ALPHA_ID, alpha_version_id: version,
    source_digest: `sha256:${HEX}`, origin: "ALPHA_IMPORT", retention: "RETAINED_WITH_VERSION" });
  expect(sourceBody.source_text).toBe(SOURCE);
  const viewer = page.locator(`[data-registered-source='${version}']`);
  const editor = viewer.getByRole("textbox", { name: `Source of ${version}` });
  await expect(editor).toHaveValue(SOURCE);
  await expect(editor).toHaveAttribute("readonly", "");
  await expect(viewer.locator("[data-registered-source-state='AVAILABLE']")).toContainText("Alpha Import");
  expect(((await getJson(context, `${API}/authoring/sources`)).drafts?.entries ?? []).length, "opening the bytes creates nothing").toBe(draftsBefore);
  assertions.push(`02 Pick a source › View source ${version} → GET alpha-versions/${version}/source?alpha_id=${ALPHA_ID} 200 AVAILABLE ${sourceBody.byte_length} bytes ALPHA_IMPORT; the read-only editor holds exactly the imported bytes; drafts listed before / after: ${draftsBefore} / ${draftsBefore}`);

  /* Another workspace: the neutral 404, no text. */
  const outsider = await signedIn(browser, "cell-outsider");
  const foreign = await outsider.request.get(`${API}/alpha-versions/${version}/source?alpha_id=${encodeURIComponent(ALPHA_ID)}`);
  expect([403, 404]).toContain(foreign.status());
  expect(await foreign.text()).not.toContain("generate_signals");
  assertions.push(`cell-outsider GET the same route → ${foreign.status()} with no source text`);
  await outsider.close();

  /* Branch to edit → the child with lineage. */
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/drafts`, { timeout: 60_000 });
  await viewer.getByRole("button", { name: /^Branch to edit/ }).click();
  const createdResponse = await created;
  expect(createdResponse.status(), await createdResponse.text().catch(() => "")).toBe(201);
  const child = await createdResponse.json();
  const posted = JSON.parse(createdResponse.request().postData() ?? "{}");
  expect(posted.origin).toEqual({ kind: "REGISTERED_VERSION", alpha_version_id: version });
  const draft = await getJson(context, `${API}/drafts/${child.draft_id}`);
  expect(draft.origin ?? draft.lineage?.origin).toMatchObject({ kind: "REGISTERED_VERSION", alpha_version_id: version });
  const head = await getJson(context, `${API}/drafts/${child.draft_id}/revisions/${draft.head.revision_id}`);
  expect(head.source_text).toBe(SOURCE);
  expect(head.source_digest).toBe(`sha256:${HEX}`);
  expect((await getJson(context, `${API}/alpha-versions/${version}/source?alpha_id=${encodeURIComponent(ALPHA_ID)}`)).source_digest, "the registered bytes are unchanged").toBe(`sha256:${HEX}`);
  assertions.push(`Branch to edit → POST drafts 201 ${child.draft_id} origin REGISTERED_VERSION ${version}; the head ${draft.head.revision_id} equals the registered bytes (sha256:${HEX.slice(0, 12)}…); the version's bytes unchanged`);

  /* 03: the child's Check. */
  const sessionMatch = /\/write\/(ses_[a-z2-7]{20})/.exec(page.url());
  const refineUrl = sessionMatch ? `${ROOT}/refine/${sessionMatch[1]}` : `${ROOT}/refine`;
  await page.goto(refineUrl);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  if (!sessionMatch) {
    /* Closing 2026-11-03: without a session 03 holds no working draft ("no source · pick a draft"); the person opens the child from Pick a source. */
    await page.locator(`[data-pick-draft='${child.draft_id}']`).getByRole("button", { name: "Open", exact: true }).click();
    assertions.push(`03 without a session: Pick a source › Open ${child.draft_id}`);
  }
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const validation = await (await checked).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 400)).toBe("REGISTERED_BYTES");
  expect(validation.registry_match?.alpha_version_id).toBe(version);
  assertions.push(`03 Check candidate on the child → ${validation.validation_id} REGISTERED_BYTES of ${version}`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const again = await getJson(context, `${API}/authoring/validations?draft_id=${child.draft_id}&revision_id=${draft.head.revision_id}`);
  expect(again.validation.validation_id).toBe(validation.validation_id);
  expect((await getJson(context, `${API}/drafts/${child.draft_id}`)).head.revision_id).toBe(draft.head.revision_id);
  persistence.push(`page.reload(): GET drafts/${child.draft_id} keeps origin ${version} and head ${draft.head.revision_id}; GET authoring/validations names ${validation.validation_id}`);

  writeReceipt({
    test_id: "QE-A3B-registered-source",
    mapped_requirement_ids: ["BR-11"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-outsider"], actor_roles: ["ADMIN", "USER"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET /api/v1/research/alphas?alpha_id=${ALPHA_ID}`, `GET ${API}/alpha-versions/{id}/source`, `GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/revisions/{rid}`, `GET ${API}/authoring/validations`],
    limitation: "the version is registered through the Alpha Import screen (setup); the agent's research.read_alpha_source is unit-tested (no scripted scenario calls it)",
  });
  await context.close();
});
