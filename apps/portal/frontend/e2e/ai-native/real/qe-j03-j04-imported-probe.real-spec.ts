/**
 * QE-J03 + QE-J04 · imported source → native gates → DRAFT, then the AI
 * Native manual fixed probe on that DRAFT, end to end on the cell (A2 §10).
 * One admin session drives 02 → 03 → 04 → 05 → 06 in the browser; the
 * server, the native gates, the research authority and the QuantBT worker
 * are real. Model inference is the server-side test adapter (labelled);
 * nothing here depends on a model answer. Lanes BROWSER_DOMAIN_REAL (J03)
 * and BROWSER_QUANTBT_REAL (J04).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt, type NetworkLog } from "./cell";

const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.0.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-j03-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");

/** The template bytes with this pass's version and nonce, optionally with the controlled contract error (fast low > high). */
function source(broken: boolean): string {
  const fast = broken ? '"fast": {"kind": "int_range", "low": 30, "high": 20, "step": 1},' : '"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},';
  return unitWeight(TEMPLATE)
    .replace('"version": "1.0.0"', `"version": "${VERSION}"`)
    .replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', fast)
    .replace('"""Minimal valid imported alpha', `"""QE-J03 ${NONCE} · minimal valid imported alpha`);
}

test.describe.configure({ mode: "serial" });
test.setTimeout(30 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let sessionId = "";
let alphaVersionId = "";

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

async function save(text: string): Promise<void> {
  const editor = page.locator("textarea[name='Source']");
  await editor.fill(text);
  /* The Save affordance comes from the session snapshot (the stale first read is fixed in WorkspaceStore, S12-P6). */
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await written).status()).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
}

test("QE-J03: template source → controlled contract error → fix → native gates → DRAFT registered and persisted", async () => {
  const assertions: string[] = [];
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();

  /* A BUILD session, started by the person's first message (the adapter's reply is not used). */
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-J03 ${NONCE}: I will write an imported source by hand.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  assertions.push(`BUILD session ${sessionId} created by the first Send`);

  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draft = await (await created).json();
  expect(draft.alpha_id).toBeNull();
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  assertions.push("Start from template → POST drafts 2xx; the draft carries no alpha id");

  await save(source(true));
  assertions.push(`saved the controlled contract error (fast low 30 > high 20), version ${VERSION}`);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate");
  const failed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"));
  await cta.click();
  const failedResponse = await failed;
  const failedBody = await failedResponse.json();
  expect(["FAIL", "PARSE_FAILED"], `HTTP ${failedResponse.status()} ${JSON.stringify(failedBody).slice(0, 300)}`).toContain(failedBody.outcome);
  await expect(page.locator("[data-gate-line]")).toContainText(/all_pass false|parse_ok false/);
  const failing = ((failedBody.upstream_gates?.gates ?? []) as { n: number; state: string; message: string }[]).filter((gate) => gate.state !== "PASS");
  const problems = await page.locator("[data-native-code]").allTextContents();
  assertions.push(`Check on the broken bytes: outcome ${failedBody.outcome}; failing gates ${failing.map((g) => `${g.n} ${g.state} (${g.message.slice(0, 80)})`).join("; ") || "none listed"}; native codes ${problems.join(", ") || "none"}`);
  await expect(page.locator("[data-refine-card='registered']")).toHaveCount(0);

  await page.getByRole("tab", { name: /^Source/ }).click();
  await save(source(false));
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  const passed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"));
  await cta.click();
  const passedBody = await (await passed).json();
  expect(passedBody.outcome).toBe("PASS");
  await expect(page.locator("[data-gate-line]")).toContainText("all_pass true");
  await expect(cta).toHaveText("Review registration");
  assertions.push(`Check on the fixed bytes: PASS, gate receipt ${passedBody.upstream_gates?.gate_receipt_id ?? "?"}`);

  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await expect(review).toContainText("none required for a DRAFT");
  const register = review.getByRole("button", { name: "Register DRAFT" });
  await expect(register).toBeDisabled();
  await expect(review.locator("[data-register-alpha-id-reason]")).toContainText("alpha id required");
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  await expect(register).toBeEnabled();
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/registrations"));
  await register.click();
  const receipt = await (await registered).json();
  expect(receipt.alpha_version_id).toMatch(/^av_/);
  alphaVersionId = receipt.alpha_version_id;
  const card = page.locator("[data-refine-card='registered']");
  await expect(card).toContainText(alphaVersionId);
  await expect(card).toContainText("DRAFT");
  await expect(card).toContainText("replayed false");
  assertions.push(`Register DRAFT under ${ALPHA_ID} → ${alphaVersionId}, receipt replayed false, no performance evidence asked`);

  await page.reload();
  await expect(page.locator("[data-refine-card='registered']")).toContainText(alphaVersionId, { timeout: 30_000 });
  assertions.push("after reload, 03 reads the registered DRAFT from the server");

  /* Duplicate source: the same bytes in a second draft of this workspace never make a second version (the registration replays). */
  const headers = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const api = "/api/v1/quantbt/ai-native";
  /* A second session of the same workspace, so the J03 session keeps the registered draft as its selected work for J04. */
  const side = await context.request.post(`${api}/sessions`, { headers, data: { mode: "BUILD", title: `QE-J03 ${NONCE} duplicate checks`, idempotency_key: `j03-side-${NONCE}` } });
  expect(side.status()).toBeLessThan(300);
  const sideSession = (await side.json()).session.session_id as string;
  async function draftWith(text: string, tag: string): Promise<{ draftId: string; revisionId: string; digest: string }> {
    const made = await context.request.post(`${api}/drafts`, { headers,
      data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sideSession, idempotency_key: `j03-${tag}-${NONCE}` } });
    expect(made.status(), `draft ${tag}`).toBeLessThan(300);
    const doc = await made.json();
    const saved = await context.request.post(`${api}/drafts/${doc.draft_id}/revisions`, { headers,
      data: { expected_head_revision_id: doc.head.revision_id, source_text: text, idempotency_key: `j03-${tag}-save-${NONCE}` } });
    expect(saved.status(), `save ${tag}`).toBeLessThan(300);
    const receipt = await saved.json();
    return { draftId: doc.draft_id, revisionId: receipt.revision.revision_id, digest: receipt.revision.source_digest };
  }
  async function checkAndRegister(d: { draftId: string; revisionId: string; digest: string }, tag: string) {
    const checked = await context.request.post(`${api}/authoring/validations`, { headers,
      data: { draft_id: d.draftId, revision_id: d.revisionId, expected_source_digest: d.digest, session_id: sideSession, idempotency_key: `j03-${tag}-check-${NONCE}` } });
    const validation = await checked.json();
    const registeredAgain = await context.request.post(`${api}/authoring/registrations`, { headers,
      data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `j03-${tag}-reg-${NONCE}` } });
    return { validation, status: registeredAgain.status(), body: await registeredAgain.json() };
  }
  const duplicate = await checkAndRegister(await draftWith(source(false), "dup"), "dup");
  expect(duplicate.validation.outcome).toMatch(/^(PASS|REGISTERED_BYTES)$/);
  expect(duplicate.status).toBeLessThan(300);
  expect(duplicate.body.replayed).toBe(true);
  expect(duplicate.body.alpha_version_id).toBe(alphaVersionId);
  assertions.push(`duplicate bytes in a second draft: Check ${duplicate.validation.outcome}, registration replayed true → the same ${alphaVersionId} (no second version)`);

  /* Semver conflict: other bytes declaring the same version under the same alpha id are refused, nothing registered. */
  const conflict = await checkAndRegister(await draftWith(source(false).replace(`QE-J03 ${NONCE}`, `QE-J03 ${NONCE} semver-conflict`), "semver"), "semver");
  expect(conflict.validation.outcome).toBe("PASS");
  expect(conflict.status).toBeGreaterThanOrEqual(400);
  const conflictCode = conflict.body?.error?.code ?? "?";
  assertions.push(`same alpha id + version ${VERSION} with other bytes: registration HTTP ${conflict.status} ${conflictCode}${conflict.body?.details?.native_code ? ` (native ${conflict.body.details.native_code})` : ""}; no version created`);

  writeReceipt({ test_id: "QE-J03-imported-draft",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() after Register: 03 reads the registered DRAFT from the server", "the duplicate draft's registration replays the same alpha_version_id from the alpha registry"],
    expected_source_refs: ["POST /authoring/validations responses (gate outcomes, native codes)", "POST registration response (alpha_version_id, replayed)"],
    blocked_by: "R5 · preview and target check need bars", mapped_requirement_ids: ["QE-J03"], lane: "BROWSER_DOMAIN_REAL", status: "PASS",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    limitation: "the first Send's agent reply comes from the scripted test adapter and is not used by any step" });
});

test("QE-J04: the DRAFT → 04 manual fixed probe → one real run → evidence → 05 readout → 06 child draft", async () => {
  test.skip(alphaVersionId === "", "QE-J03 did not register a DRAFT");
  const assertions: string[] = [];
  const cta = page.locator("[data-header-cta] button").first();

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-refine-card='registered']")).toContainText(alphaVersionId, { timeout: 30_000 });
  const prepared = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/experiments"));
  await page.locator("[data-refine-card='registered'] [data-action-id='experiments.prepare']").first().click();
  const experiment = await (await prepared).json();
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 60_000 });
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  assertions.push(`Prepare experiment → POST experiments 2xx (${experiment.experiment_id ?? experiment.experiment?.experiment_id ?? "id"}) → 04`);

  const form = page.locator("fieldset[data-plan-inputs]");
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.locator("[data-plan-input='dataset_id']").fill("crypto-binance-1m");
  await form.locator("[data-plan-input='symbol']").fill("BTCUSDT");
  await form.locator("[data-plan-input='timeframe']").fill("1h");
  const bounds = ["2026-05-01", "2026-07-01", "2026-08-01", "2026-08-14"];
  for (const [index, value] of bounds.entries()) await form.locator(`[data-plan-bound='${index}']`).fill(value);
  await form.locator("[data-plan-input='seed']").fill("42");
  const pinsTyped: string[] = [];
  const PIN_VALUES: Record<string, string> = { fast: "10", slow: "40", gate: "0.006" };
  let planResponse = null as Awaited<ReturnType<Page["waitForResponse"]>> | null;
  for (let round = 0; round < 3; round += 1) {
    /* Pins the compiler asks for appear as fields; nothing is suggested: a range pin starts empty, a FIXED one carries the contract value. */
    for (const name of ["fast", "slow", "gate"]) {
      const field = form.locator(`[data-plan-pin='${name}']`);
      if ((await field.count()) === 0 || pinsTyped.includes(name)) continue;
      await expect(field).toHaveValue("");
      await field.fill(PIN_VALUES[name]!);
      pinsTyped.push(name);
    }
    const planned = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname));
    const check = form.getByRole("button", { name: "Check plan", exact: true });
    await expect(check).toBeEnabled({ timeout: 10_000 }).catch(async (error) => {
      const id = await check.getAttribute("aria-describedby");
      const reason = id ? await page.locator(`[id="${id}"]`).textContent() : null;
      throw new Error(`Check plan disabled: ${reason ?? "(no reason)"} · ${String(error).slice(0, 80)}`);
    });
    await check.click();
    planResponse = await planned;
    expect(planResponse.status(), await planResponse.text().catch(() => "")).toBeLessThan(300);
    /* Either the compiled revision is ready, or the compiler asked for pins not typed yet. */
    const settled = await expect.poll(async () => {
      if ((await page.locator("main").textContent())?.includes("READY_TO_APPROVE")) return "ready";
      for (const name of ["fast", "slow", "gate"]) if (!pinsTyped.includes(name) && (await form.locator(`[data-plan-pin='${name}']`).count()) > 0) return "pins";
      return "waiting";
    }, { timeout: 30_000 }).not.toBe("waiting").then(() => true, () => false);
    if (!settled || (await page.locator("main").textContent())?.includes("READY_TO_APPROVE")) break;
  }
  const fixedPins = await page.locator("[data-plan-pin='notional']").count();
  assertions.push(`plan inputs typed by hand: data crypto-binance-1m BTCUSDT 1h, bounds ${bounds.join(" / ")} (end exclusive), seed 42; range pins asked and typed: ${pinsTyped.join(", ") || "none asked"} (each started empty); FIXED notional field ${fixedPins ? "present" : "not asked"}`);
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 30_000 });
  await expect(cta).toHaveText("Approve & run");
  assertions.push(`Check plan → POST plans ${planResponse!.status()} → READY_TO_APPROVE`);
  await expect(page.locator("[data-verify-card='budget']")).toBeVisible();

  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  const approval = await approved;
  expect(approval.status(), await approval.text().catch(() => "")).toBeLessThan(300);
  assertions.push(`Approve & run → POST approvals ${approval.status()} (dispatch inside the request)`);

  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  const runId = (await runCell.textContent())!.trim();
  await expect(page.locator("main")).not.toContainText(`${runId} · FIXTURE`);
  assertions.push(`run admitted by the research authority: ${runId} (no FIXTURE label)`);

  /* Reload in the middle: the page reads the same run from the server. */
  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 });
  const seen = new Set<string>();
  const deadline = Date.now() + 25 * 60_000;
  for (;;) {
    const status = ((await page.locator("[data-result='run_id'] .n").textContent().catch(() => "")) ?? "").trim();
    const evidence = ((await page.locator("[data-result='evidence'] .v").textContent().catch(() => "")) ?? "").trim();
    if (status) seen.add(status);
    if (evidence) seen.add(`evidence ${evidence}`);
    if (/FAILED|CANCELLED/.test(status)) throw new Error(`run ${runId} ${status}`);
    if (/^(AVAILABLE|PARTIAL)/.test(evidence)) break;
    if (Date.now() > deadline) throw new Error(`no evidence for ${runId} in time (seen ${[...seen].join(", ")})`);
    await page.waitForTimeout(5_000);
  }
  const native = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
  expect(native.run.alpha.alpha_version_id).toBe(alphaVersionId);
  expect(native.run.execution_profile_id).toBe("p17.imported-signal-notional.v1");
  assertions.push(`04 states seen: ${[...seen].join(" → ")}; native progress binds ${native.run.alpha.alpha_version_id} / ${native.run.execution_profile_id}`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  /* Nothing reads the latest run by itself: the person pins this run from the server's ACL-filtered list (a context.update). */
  const pin = page.getByRole("button", { name: `Pin run ${runId}` });
  await expect(pin).toBeVisible({ timeout: 60_000 });
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
  await pin.click();
  expect((await pinned).status()).toBeLessThan(300);
  /* With FEATURE_AI_NATIVE_READOUT the readout is the memory readout derived from persisted rows; otherwise the receipt card. */
  const memoryCard = page.locator("[data-memory-readout]").first();
  const receiptCard = page.locator("[data-entry='readout'] [data-readout-card][data-readiness]").first();
  await expect(memoryCard.or(receiptCard)).toBeVisible({ timeout: 60_000 });
  let readoutLine: string;
  if (await memoryCard.count()) {
    await expect(memoryCard).toContainText("REAL", { timeout: 60_000 });
    const memoryRows = await memoryCard.locator("[data-readout-row]").evaluateAll((nodes) => nodes.map((n) => `${n.getAttribute("data-readout-row")}=${(n.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 70)}`));
    expect(memoryRows.length).toBeGreaterThan(0);
    expect(memoryRows.join(" ")).not.toMatch(/=\s*(0|-|N\/A)\s*$/);
    expect(await memoryCard.textContent()).not.toContain("FIXTURE");
    readoutLine = `memory readout REAL: ${memoryRows.slice(0, 6).join(" | ")}`;
    /* The native C06 cells of the pinned run live in the 05 "QuantBT Results" dock (the Hub read), next to the memory readout. */
    await page.getByRole("tab", { name: "QuantBT Results" }).click();
    const cells = page.locator("[data-results-grid] [data-result-row]");
    await expect(cells.first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-results-grid] [data-result-row] .v:not(.absent)").first()).toBeVisible({ timeout: 60_000 });
    const cellRows = await cells.evaluateAll((nodes) => nodes.map((n) => ({ key: n.getAttribute("data-result-row") ?? "", value: (n.querySelector(".v")?.textContent ?? "").trim(), absent: n.querySelector(".v")?.classList.contains("absent") ?? true })));
    const present = cellRows.filter((row) => !row.absent);
    expect(present.length).toBeGreaterThan(0);
    for (const row of present) expect(row.value).not.toMatch(/^(0|-|N\/A)$/);
    readoutLine += `; Results dock C06 cells present: ${present.map((row) => `${row.key}=${row.value}`).join(" | ")}; absent typed: ${cellRows.filter((row) => row.absent).map((row) => `${row.key}=${row.value}`).join(" | ") || "none"}`;
    /* The memory readout carries native values only after a persisted evidence read (DX-200); the Evidence Hub hand-off shows the full read. */
    const readoutDoc = await (await context.request.get(`/api/v1/quantbt/ai-native/sessions/${sessionId}/readout`)).json();
    const evidenceCheck = (readoutDoc.diagnosis as { check: string; status: string; basis: string[] }[]).find((row) => row.check === "EVIDENCE");
    readoutLine += `; server readout sourced ${readoutDoc.sourced.length} values, EVIDENCE ${evidenceCheck?.status} (${evidenceCheck?.basis.join(", ")})`;
    const hubRead = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/quantbt/runs/${runId}/evidence`, { timeout: 60_000 });
    await memoryCard.getByRole("button", { name: "Open in Evidence Hub" }).click();
    await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
    const hubText = await (await hubRead).text();
    await expect(page.locator("[data-metric-value][data-exact]").first()).toBeVisible({ timeout: 60_000 });
    const tiles = await page.locator("[data-metric-value][data-exact]").evaluateAll((nodes) => nodes.map((n) => ({ key: n.closest("[data-metric]")?.getAttribute("data-metric") ?? "", exact: n.getAttribute("data-exact") ?? "" })));
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) expect(hubText, `tile ${tile.key}`).toContain(JSON.stringify(tile.exact).slice(1, -1));
    readoutLine += `; Open in Evidence Hub → ${tiles.length} native tiles of ${runId}, each exact value in GET /evidence (${tiles.map((t) => t.key).join(", ")})`;
  } else {
    await expect(receiptCard).toHaveAttribute("data-readiness", /^(AVAILABLE|PARTIAL)$/, { timeout: 60_000 });
    const rows = await page.locator("[data-result-row]").evaluateAll((nodes) => nodes.map((n) => `${n.getAttribute("data-result-row")}=${(n.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}`));
    expect(rows.join(" ")).not.toMatch(/=\s*(0|-|N\/A)\s*$/);
    readoutLine = `receipt readout ${await receiptCard.getAttribute("data-readiness")}: ${rows.slice(0, 6).join(" | ")}`;
  }
  assertions.push(`05 ${readoutLine}`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible();
  const child = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  /* 06 opens on the registered source (read-only bytes); its Create next draft is the child of that version. */
  const createChild = page.locator("[data-control='create-next']").or(page.locator("[data-next-card='no-source'] [data-control='create-child']")).first();
  await createChild.click();
  const childResponse = await child;
  expect(childResponse.status()).toBeLessThan(300);
  const childDoc = await childResponse.json();
  expect(childDoc.origin?.kind ?? childDoc.origin_kind ?? "REGISTERED_VERSION").toBe("REGISTERED_VERSION");
  const childId = childDoc.draft_id as string;
  await expect(page.getByRole("status").filter({ hasText: `child draft ${childId}` })).toContainText(`from ${alphaVersionId} · no run · no evidence carried`, { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(`derived_from_source ${alphaVersionId}`);
  assertions.push(`06 Create next draft → POST drafts 2xx → ${childId}; derived_from_source ${alphaVersionId}; the live status says no run · no evidence carried`);

  writeReceipt({ test_id: "QE-J04-fixed-probe",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 04 after Approve & run: 04 reads the admitted run from the server", "GET /research/runs/{id}/progress binds the registered DRAFT and p17"],
    expected_source_refs: ["GET /research/runs/{id}/progress (alpha_version_id, execution_profile_id)", "GET /quantbt/runs/{id}/evidence (05 readout values)"], mapped_requirement_ids: ["QE-J04"], lane: "BROWSER_QUANTBT_REAL", status: "PASS",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId] });
});
