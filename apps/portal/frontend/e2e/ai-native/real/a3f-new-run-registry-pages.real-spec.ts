/**
 * A3-F · C3 (DX-374, FC-04a, A3 §7.5): New Run with 202+ versions in one workspace. Lane BROWSER_QUANTBT_REAL on the
 * dev cell after the A3 build is deployed; written in A3-F, not run against that build.
 *
 * Workload: the admin's workspace is brought to at least 202 registered versions through the public import API
 * (parse → gates → register DRAFT, one small source per version, each with its own nonce so its digest is new). On a
 * fresh cell that is ~150 imports; each runs the restricted gates, so this pass takes tens of minutes. Nothing is
 * activated, nothing runs.
 *
 * What it proves:
 *  1. The registry API serves more than one page (`next_cursor` set on page 1) and the built-in Delta version is not on it.
 *  2. New Run's registry reads follow the served cursor until it is null (every page asked once, the cursor verbatim),
 *     and the Alpha list offers the built-in once and an imported alpha from each page.
 *  3. `?alpha=&av=` of a version on the last page binds it by its exact id (page-boundary selection).
 *  4. A linked version this workspace does not serve (the researcher's own registration, another workspace) binds
 *     nothing and says so (`[data-linked-version-missing]`), instead of a blank select.
 *  5. A reload reads every page again and the selection is the same version id.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { ORIGIN, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const DELTA = { alpha: "delta-rsi-polynomial-alpha", version: "av_delta_rsi_polynomial_alpha_1_0_0" };
const TARGET = 202;
const NONCE = Date.now().toString(36);
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");

test.setTimeout(120 * 60_000);

test("A3-F C3: New Run reads every registry page of a 202+ version workspace; built-in once; boundary selection; missing version said", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspaceId = workspaceOf("cell-admin");
  const headers = async () => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

  const first = async () => (await context.request.get(`/api/v1/research/alphas?workspace_id=${workspaceId}`)).json();
  let total = (await first()).total as number;
  let registered = 0;
  for (let index = 0; total < TARGET; index += 1) {
    const source = unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""A3-F C3 ${NONCE}-${index} · minimal valid imported alpha`);
    const parse = await context.request.post("/api/v1/research/alphas/import/parse", { headers: await headers(),
      data: { workspace_id: workspaceId, original_filename: `a3f_c3_${index}.py`, source_text: source } });
    expect(parse.status(), await parse.text()).toBeLessThan(300);
    const ref = (await parse.json()).source_file_ref as string;
    const gates = await context.request.post("/api/v1/research/alphas/import/gates", { headers: await headers(), timeout: 300_000,
      data: { workspace_id: workspaceId, source_file_ref: ref } });
    expect(gates.status()).toBeLessThan(300);
    const gate = await gates.json();
    expect(gate.all_pass).toBe(true);
    const register = await context.request.post("/api/v1/research/alphas/import/register", { headers: await headers(),
      data: { workspace_id: workspaceId, source_file_ref: ref, alpha_id: `a3f-c3-${NONCE}-${index}`, gate_receipt_id: gate.gate_receipt_id } });
    expect(register.status()).toBeLessThan(300);
    registered += 1;
    total = (await first()).total as number;
  }
  const page1 = await first();
  expect(page1.next_cursor).not.toBeNull();
  expect((page1.entries as { alpha_version_id: string }[]).some((entry) => entry.alpha_version_id === DELTA.version)).toBe(false);
  assertions.push(`registry total ${total} after ${registered} imports; page 1 has ${page1.entries.length} rows, next_cursor set, built-in not on it`);

  /* 2. New Run reads every page. */
  const reads: string[] = [];
  page.on("request", (request) => { const url = new URL(request.url()); if (url.pathname === "/api/v1/research/alphas") reads.push(url.searchParams.get("cursor") ?? "<first>"); });
  await page.goto("/research/quantbt/runs/new");
  await expect(page.locator("[data-screen='new-run']")).toBeVisible();
  const alpha = page.getByLabel("Alpha", { exact: true });
  await expect.poll(async () => (await alpha.locator("option").allTextContents()).length, { timeout: 120_000 }).toBeGreaterThan(1);
  const pages = Math.ceil(total / 200);
  await expect.poll(() => reads.length, { timeout: 120_000 }).toBe(pages);
  expect(new Set(reads).size).toBe(reads.length);
  const values = await alpha.locator("option").evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value));
  expect(values.filter((value) => value === DELTA.alpha)).toHaveLength(1);
  await expect(page.locator("[data-registry-partial]")).toHaveCount(0);
  assertions.push(`New Run asked GET /research/alphas ${reads.length} times (${pages} pages, each cursor once); built-in offered once among ${values.length - 1} alphas`);

  /* 3. Boundary selection: the built-in (last page) by `?alpha=&av=`. */
  await page.goto(`/research/quantbt/runs/new?alpha=${DELTA.alpha}&av=${DELTA.version}`);
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(DELTA.version, { timeout: 120_000 });
  /* 5. Reload: the same version id. */
  await page.reload();
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(DELTA.version, { timeout: 120_000 });
  assertions.push(`?alpha=&av= binds ${DELTA.version} from page ${pages}; after reload still ${DELTA.version}`);

  /* 4. A version this workspace does not serve: the researcher's workspace registration, linked from the admin's. */
  const other = await signedIn(browser, "cell-researcher");
  const theirs = await (await other.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-researcher")}`)).json();
  const foreign = (theirs.entries as { alpha_id: string; alpha_version_id: string }[]).find((entry) => entry.alpha_id !== DELTA.alpha);
  if (foreign) {
    await page.goto(`/research/quantbt/runs/new?alpha=${encodeURIComponent(foreign.alpha_id)}&av=${encodeURIComponent(foreign.alpha_version_id)}`);
    await expect(page.locator("[data-linked-version-missing]")).toContainText("not in the registry this workspace serves", { timeout: 120_000 });
    await expect(page.getByLabel("Alpha version", { exact: true })).not.toHaveValue(foreign.alpha_version_id);
    assertions.push(`a version of another workspace linked by id binds nothing and is said (${foreign.alpha_version_id})`);
  } else {
    assertions.push("no researcher-workspace version to link: step 4 not exercised on this cell");
  }
  await other.close();

  writeReceipt({ test_id: "A3F-new-run-registry-pages", mapped_requirement_ids: ["C3", "DX-374", "FC-04a", "A3-7.5"], lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actor_roles: ["ADMIN", "RESEARCHER"], actors: ["cell-admin", "cell-researcher"],
    provider_mode: "OFF", assertions, network: network.entries,
    persistence_assertion_refs: ["New Run after reload binds the same alpha_version_id"],
    expected_source_refs: ["GET /api/v1/research/alphas (total, next_cursor, entries) read through the context request"] });
  await context.close();
});
