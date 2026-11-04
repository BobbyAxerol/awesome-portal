/**
 * S12-P11 · w1 · QE-T017 / QE-T008 / QF-02-20 · cold Import source on the
 * cell (A2 §9.4, §9.5, §17). The person opens 02 with no research session,
 * presses Import source (navigation.resolve → alpha_import), pastes a source
 * on the Alpha Import screen, and drives the native parse, the seven native
 * gates and Register draft by hand. No AI Native session, no draft, no model
 * turn and no evidence take part. A signed-out browser is shown that the
 * Import routes need a valid user. Lane BROWSER_DOMAIN_REAL.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.7.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-w1-imp-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE)
  .replace('"version": "1.0.0"', `"version": "${VERSION}"`)
  .replace('"""Minimal valid imported alpha', `"""QE-W1 cold import ${NONCE} · minimal valid imported alpha`);

test.setTimeout(20 * 60_000);

test("QE-W1-cold-import: 02 Import source with no session → Alpha Import paste → native parse → 7 gates → Register DRAFT, read back after reload", async ({ browser }) => {
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* A valid user is required: a browser with no Portal session never reaches the cold entry nor the Import screen's writes. */
  const anonymous = await browser.newContext();
  const anonPage = await anonymous.newPage();
  const anonNetwork = observe(anonPage);
  await anonPage.goto(`${ROOT}/write`);
  await anonPage.waitForLoadState("networkidle").catch(() => undefined);
  await expect(anonPage.locator("[data-cold-entry]")).toHaveCount(0);
  await expect(anonPage.getByRole("button", { name: "Import source" })).toHaveCount(0);
  const anonCold = anonNetwork.entries.filter((entry) => entry.path.endsWith("/ai-native/drafts/cold-entry"));
  for (const entry of anonCold) expect(entry.status).toBeGreaterThanOrEqual(400);
  const anonHeading = ((await anonPage.locator("h1, h2, [role='heading']").first().textContent({ timeout: 5_000 }).catch(() => null)) ?? "no heading").trim().slice(0, 60);
  /* API negative (not a screen step): the Import parse route refuses a request without a Portal session; nothing is admitted. */
  const anonParse = await anonymous.request.post("/api/v1/research/alphas/import/parse", { data: { source_text: "x = 1\n" } });
  expect(anonParse.status()).toBeGreaterThanOrEqual(401);
  expect(anonParse.status()).toBeLessThan(500);
  assertions.push(`signed-out browser on ${ROOT}/write: no cold entry, no Import source control (cold-entry reads: ${anonCold.map((e) => e.status).join(", ") || "none sent"}; page heading "${anonHeading}"); API negative: POST /research/alphas/import/parse without a session → ${anonParse.status()}`);
  await anonymous.close();

  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);

  /* 02 with no session: the cold entry read is session-less; Import source is its navigation.resolve row to alpha_import. */
  const coldRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith("/ai-native/drafts/cold-entry"), { timeout: 60_000 });
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  const coldResponse = await coldRead;
  expect(coldResponse.status()).toBe(200);
  const cold = await coldResponse.json();
  const importRow = (cold.available_actions as { action_id: string; enabled: boolean; navigation_target?: { target_key?: string } | null; target_ref?: string | null }[])
    .find((row) => row.action_id === "navigation.resolve" && JSON.stringify(row).includes("alpha_import"));
  expect(importRow?.enabled, JSON.stringify(cold.available_actions).slice(0, 400)).toBe(true);
  expect(page.url()).not.toMatch(/ses_[a-z2-7]{20}/);
  const importButton = page.locator("[data-cold-entry]").getByRole("button", { name: "Import source" });
  await expect(importButton).toBeEnabled({ timeout: 30_000 });
  assertions.push(`02 opened at ${ROOT}/write with no session: GET drafts/cold-entry 200 (workspace ${cold.workspace_id === workspaceOf("cell-admin") ? "of the admin" : cold.workspace_id}, context_revision 0) publishes navigation.resolve → alpha_import enabled; Import source enabled`);

  await importButton.click();
  await page.waitForURL(/\/research\/quantbt\/alpha-import/, { timeout: 30_000 });
  const screen = page.locator("[data-screen='alpha-import']");
  await expect(screen).toBeVisible({ timeout: 30_000 });
  const sessionsCreated = network.entries.filter((entry) => entry.method === "POST" && /\/ai-native\/(sessions|drafts)$/.test(entry.path));
  expect(sessionsCreated).toHaveLength(0);
  assertions.push("Import source → /research/quantbt/alpha-import (no session or draft POST on the way)");

  /* Step 1 · the person pastes the source and presses Parse (held in quarantine, not executed). */
  const parseButton = screen.locator("button[data-action='parse']");
  await expect(parseButton).toBeDisabled();
  await screen.getByRole("textbox", { name: "Alpha source text" }).fill(SOURCE);
  await expect(parseButton).toBeEnabled();
  const parsed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/parse", { timeout: 120_000 });
  await parseButton.click();
  const parseResponse = await parsed;
  const parse = await parseResponse.json();
  expect(parseResponse.status(), JSON.stringify(parse).slice(0, 300)).toBeLessThan(300);
  expect(parse.parse_ok).toBe(true);
  expect(parse.source_digest).toMatch(/^(sha256:)?[0-9a-f]{64}$/);
  const custody = screen.locator("[data-source-custody]");
  const digestHex = String(parse.source_digest).replace(/^sha256:/, "");
  await expect(custody.locator(`[data-full-id*='${digestHex.slice(0, 16)}'], [title*='${digestHex.slice(0, 16)}']`).first().or(custody.filter({ hasText: digestHex.slice(0, 8) })).first()).toBeVisible();
  await expect(screen.locator("[data-step-marker='1']")).toHaveAttribute("data-progress", "done");
  const mirrored = await screen.locator("[data-mirror-field]").evaluateAll((nodes) => nodes.map((n) => `${n.getAttribute("data-mirror-field")}:${n.getAttribute("data-mirror-check") ?? n.getAttribute("data-mirror-state")}`));
  assertions.push(`Parse → POST /research/alphas/import/parse ${parseResponse.status()}: parse_ok true, digest ${digestHex.slice(0, 12)}… shown in the custody line; step 1 done; mirror fields ${mirrored.slice(0, 8).join(", ") || "none listed"}`);

  /* Step 2 · the seven native gates. */
  await screen.locator("button[data-nav='2']").click();
  const gatesButton = screen.locator("button[data-action='run-gates']");
  await expect(gatesButton).toBeEnabled();
  const gated = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/gates", { timeout: 300_000 });
  await gatesButton.click();
  const gatesResponse = await gated;
  const gates = await gatesResponse.json();
  expect(gatesResponse.status(), JSON.stringify(gates).slice(0, 300)).toBeLessThan(300);
  expect(gates.all_pass).toBe(true);
  expect(gates.gates).toHaveLength(7);
  for (const gate of gates.gates as { n: number; name: string; state: string }[]) {
    await expect(screen.locator(`[data-gate-strip] [data-gate-cell]`).nth(gate.n - 1)).toHaveAttribute("data-gate-cell", gate.state);
  }
  await expect(screen.locator("[data-step-marker='2']")).toHaveAttribute("data-progress", "done");
  assertions.push(`Run gates → POST /research/alphas/import/gates ${gatesResponse.status()}: all_pass true, 7/7 ${(gates.gates as { state: string }[]).map((g) => g.state).join(",")}; the strip reads each gate state; receipt ${gates.gate_receipt_id}`);

  /* Step 3 · Register draft: the alpha id is the only input; no evidence is asked. */
  await screen.locator("button[data-nav='3']").click();
  const step3 = screen.locator("section[data-step='3']");
  const registerButton = step3.locator("button[data-action='register']");
  await expect(registerButton).toBeDisabled();
  await expect(step3.locator("[data-disabled-reason='register']")).toHaveText("Name the alpha.");
  const inputs = await step3.locator("input, textarea, select").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label") ?? n.getAttribute("name") ?? n.tagName));
  expect(inputs).toEqual(["Alpha id"]);
  await step3.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  await expect(registerButton).toBeEnabled();
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/register", { timeout: 120_000 });
  await registerButton.click();
  const registerResponse = await registered;
  const registration = await registerResponse.json();
  expect(registerResponse.status(), JSON.stringify(registration).slice(0, 300)).toBeLessThan(300);
  const alphaVersionId = registration.alpha_version_id as string;
  expect(alphaVersionId).toMatch(/^av_/);
  expect(registration.alpha_id).toBe(ALPHA_ID);
  /* The registry labels the declared semver as its own version label (e.g. av_1_7_5391 for 1.7.5391). */
  expect(registration.version_label).toBe(`av_${VERSION.replace(/\./g, "_")}`);
  expect(registration.source_digest).toBe(parse.source_digest);
  expect(registration.lifecycle_state).toBe("DRAFT");
  const lifecycle = registration.lifecycle_state as string;
  await expect(step3.locator(`[data-registration='${alphaVersionId}']`)).toBeVisible();
  await expect(step3.locator(`[data-registration='${alphaVersionId}'] [data-lifecycle]`).first()).toHaveText("DRAFT");
  await expect(screen.locator("[data-where-next]")).toContainText(registration.version_label);
  await expect(screen.locator("[data-where-next]")).toContainText(ALPHA_ID);
  assertions.push(`Register draft (alpha id ${ALPHA_ID}, the only field; no evidence asked) → POST /research/alphas/import/register ${registerResponse.status()} → ${alphaVersionId} (label ${registration.version_label} for declared ${VERSION}), lifecycle ${lifecycle}, digest = parse digest; screen shows the registration row DRAFT`);

  /* Persistence: the URL carries ?alpha=<id> (never the bytes); after reload the registry strip reads the version from the server. */
  expect(new URL(page.url()).searchParams.get("alpha")).toBe(ALPHA_ID);
  await page.reload();
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await screen.locator("[data-step-marker='3']").click();
  const entry = screen.locator(`[data-registry-entry='${alphaVersionId}']`);
  await expect(entry).toBeVisible({ timeout: 60_000 });
  await expect(entry).toHaveAttribute("data-lifecycle", "DRAFT");
  const registry = await (await context.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`)).json();
  const rows = (registry.entries ?? []) as { alpha_version_id: string; lifecycle_state: string; source_digest?: string }[];
  expect(rows.map((row) => row.alpha_version_id)).toEqual([alphaVersionId]);
  expect(rows[0]!.lifecycle_state).toBe("DRAFT");
  persistence.push(`page.reload() of /research/quantbt/alpha-import?alpha=${ALPHA_ID}: the registry strip shows ${alphaVersionId} DRAFT`);
  persistence.push(`GET /api/v1/research/alphas?alpha_id=${ALPHA_ID}: exactly one version ${alphaVersionId} DRAFT`);
  assertions.push(`after reload the registry strip (step 3) reads ${alphaVersionId} DRAFT; the server registry holds exactly that one version for ${ALPHA_ID}`);

  const aiNativeWrites = network.entries.filter((e) => e.method !== "GET" && e.path.startsWith("/api/v1/quantbt/ai-native/"));
  expect(aiNativeWrites).toHaveLength(0);
  assertions.push("no AI Native write in the whole pass (no session, draft, turn or evidence)");

  writeReceipt({
    test_id: "QE-W1-cold-import",
    mapped_requirement_ids: ["QE-T017", "QE-T008", "QF-02-20"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: [
      "GET /api/v1/quantbt/ai-native/drafts/cold-entry (navigation.resolve → alpha_import affordance)",
      "POST /api/v1/research/alphas/import/parse response (parse_ok, source_digest, mirror)",
      "POST /api/v1/research/alphas/import/gates response (7 gates, all_pass, gate_receipt_id)",
      "POST /api/v1/research/alphas/import/register response (alpha_version_id, version_label, source_digest)",
      "GET /api/v1/research/alphas?alpha_id= (registry)",
    ],
    limitation: "the signed-out check shows the cold entry and Import controls are absent without a Portal session, and the parse refusal without a session is an API negative from the signed-out browser context, not a screen step; the outsider/non-member refusal of the cold entry stays unit-level (ai-native-s11-b1.spec.ts:526). No model turn is involved (provider_mode is the cell's TEST_ADAPTER label). The source was pasted; the file upload path was not driven.",
  });
  await context.close();
});
