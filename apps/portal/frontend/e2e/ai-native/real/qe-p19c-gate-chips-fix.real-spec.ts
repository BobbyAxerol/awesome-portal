/**
 * S12-P19 · p19c · screen 03 on the cell: the gate chips (QF-03-03) and Fix problems (QF-03-12). Lane BROWSER_DOMAIN_REAL (no run).
 * Every write under test is the person's click or typing; server reads are the expected sources. Model inference is TEST_ADAPTER.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.19.${Number.parseInt(NONCE, 36) % 100000}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C gates ${NONCE} · minimal valid imported alpha`);
/** A controlled contract error (the range is inverted), the one qe-w1-proposals-refine saves. */
const BROKEN = SOURCE.replace('"""QE-P19C gates', '"""QE-P19C broken').replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "int_range", "low": 30, "high": 20, "step": 1},');

test.setTimeout(20 * 60_000);

type Gate = { n: number; name: string; state: "PASS" | "FAIL" | "SKIPPED"; message?: string | null };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** A BUILD session by the first Send on 02, Start from template, and the person's bytes saved; resolves with the session, draft and head. */
async function sessionWithSource(page: Page, text: string, assertions: string[]): Promise<{ sessionId: string; draftId: string; head: string }> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19C ${NONCE}: a source by hand.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draft = await (await created).json();
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  await page.locator("textarea[name='Source']").fill(text);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await save.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  const head = (await response.json()).revision.revision_id as string;
  assertions.push(`02: BUILD session ${sessionId}, Start from template → ${draft.draft_id}, saved → head ${head}`);
  return { sessionId, draftId: draft.draft_id as string, head };
}

async function open03(page: Page, sessionId: string): Promise<void> {
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
}

const checkPosted = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });

test("QE-P19C-gate-chips: the NOT_RUN chip is inert; chips 1…7 are the receipt's gates; each opens its own gate line, a second click closes it; the same after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  const { sessionId, draftId, head } = await sessionWithSource(page, SOURCE, assertions);
  await open03(page, sessionId);
  const strip = page.locator("[data-gate-strip]");
  const line = strip.locator("[data-gate-line]");
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(line).toContainText(head, { timeout: 30_000 });

  /* NOT_RUN: one chip, no receipt, the click does nothing (no pressed state, the line does not move, nothing is sent). */
  const notRun = strip.locator("[data-gate='NOT_RUN']");
  await expect(notRun).toHaveText("NOT_RUN");
  await expect(strip.locator("button[data-gate]")).toHaveCount(1);
  const lineBefore = (await line.textContent())!.trim();
  const sentBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await notRun.click();
  await expect(line).toHaveText(lineBefore);
  expect(await notRun.getAttribute("aria-pressed")).toBeNull();
  expect(network.entries.filter((entry) => entry.method !== "GET").length).toBe(sentBefore);
  assertions.push(`before Check: one NOT_RUN chip; its click leaves the line "${lineBefore.slice(0, 80)}", no aria-pressed, no write`);

  /* The person's Check: the chips are the receipt's gates, in its order. */
  const posted = checkPosted(page);
  await cta.click();
  const response = await posted;
  const validation = await response.json();
  expect(response.status(), JSON.stringify(validation).slice(0, 300)).toBeLessThan(300);
  expect(validation.outcome).toBe("PASS");
  expect(validation.revision_id).toBe(head);
  const receipt = validation.upstream_gates as { gate_receipt_id: string; gates: Gate[] };
  expect(receipt.gates).toHaveLength(7);
  const chips = strip.locator("button[data-gate]");

  const drive = async (when: string) => {
    await expect(chips).toHaveCount(7, { timeout: 30_000 });
    expect(await chips.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-gate")))).toEqual(receipt.gates.map((gate) => String(gate.n)));
    await expect(line).toContainText(receipt.gate_receipt_id);
    const summary = (await line.textContent())!.trim();
    for (const gate of receipt.gates) {
      const chip = strip.locator(`[data-gate='${gate.n}']`);
      await expect(chip).toHaveText(`${gate.n}${gate.state === "PASS" ? "✓" : gate.state === "FAIL" ? "✗" : "–"}`);
      expect(await chip.getAttribute("aria-label")).toContain(`gate ${gate.n} ${gate.name}`);
      expect(await chip.getAttribute("title")).toContain(receipt.gate_receipt_id);
      await expect(chip).toHaveAttribute("aria-pressed", "false");
      await chip.click();
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      await expect(strip.locator("button[data-gate][aria-pressed='true']")).toHaveCount(1);
      await expect(line).toContainText(`gate ${gate.n} · ${gate.name} · `);
      await expect(line).toContainText(receipt.gate_receipt_id);
    }
    /* The last one stays open; a second click closes it and the line returns to the receipt summary. */
    const last = receipt.gates[receipt.gates.length - 1]!;
    await strip.locator(`[data-gate='${last.n}']`).click();
    await expect(strip.locator("button[data-gate][aria-pressed='true']")).toHaveCount(0);
    await expect(line).toHaveText(summary);
    assertions.push(`${when}: chips ${receipt.gates.map((gate) => `${gate.n}:${gate.state}`).join(" ")} from ${receipt.gate_receipt_id}; each click names its own gate on the line (one pressed at a time), the second click returns to "${summary.slice(0, 90)}"`);
  };
  await drive("after Check");

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await drive("after page.reload()");
  const latest = await getJson(context, `${API}/authoring/validations?draft_id=${draftId}&revision_id=${head}`);
  expect(latest.validation.validation_id).toBe(validation.validation_id);
  expect(latest.validation.upstream_gates.gate_receipt_id).toBe(receipt.gate_receipt_id);
  persistence.push(`page.reload(): the chips and each gate line are read again from ${validation.validation_id}; GET authoring/validations?draft_id&revision_id names the same record and receipt`);

  writeReceipt({
    test_id: "QE-P19C-gate-chips",
    mapped_requirement_ids: ["QF-03-03"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST authoring/validations answer (upstream_gates)", "GET authoring/validations?draft_id&revision_id"],
    limitation: "all 7 gates PASS here; a FAIL chip's line is QE-P19C-fix-problems",
  });
  await context.close();
});

test("QE-P19C-fix-problems: a FAIL shows Fix problems; the click sends one Build message citing the draft and the failing gate; the turn is kept after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  const { sessionId, draftId, head } = await sessionWithSource(page, BROKEN, assertions);
  await open03(page, sessionId);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  const posted = checkPosted(page);
  await cta.click();
  const validation = await (await posted).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 400)).toBe("FAIL");
  const failing = (validation.upstream_gates.gates as Gate[]).find((gate) => gate.state === "FAIL")!;
  assertions.push(`Check on ${head} → FAIL ${validation.validation_id}: gate ${failing.n} ${failing.name}: ${String(failing.message).slice(0, 120)}`);

  /* The FAIL chip names the gate and the receipt's message on the line. */
  const strip = page.locator("[data-gate-strip]").first();
  const chip = strip.locator(`[data-gate='${failing.n}']`);
  await expect(chip).toHaveText(`${failing.n}✗`);
  await chip.click();
  const line = strip.locator("[data-gate-line]");
  await expect(line).toContainText(`gate ${failing.n} · ${failing.name} · FAIL`);
  if (failing.message) await expect(line).toContainText(failing.message.slice(0, 40));
  assertions.push(`chip ${failing.n}✗ → gate line "${((await line.textContent()) ?? "").trim().slice(0, 140)}" (compared with the receipt's gate)`);

  /* Fix problems: enabled, its attribute names the send, one click is one message. */
  await expect(cta).toHaveText("Fix problems", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator("[data-header-cta] [data-action-id]").first()).toHaveAttribute("data-action-id", "conversation.send");
  const message = page.waitForRequest((r) => r.method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname), { timeout: 60_000 });
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname), { timeout: 60_000 });
  await cta.click();
  const body = (await message).postDataJSON();
  const answer = await answered;
  expect(answer.status(), await answer.text().catch(() => "")).toBeLessThan(300);
  const expected = `Propose a fix for gate ${failing.n} ${failing.name} on ${head}; keep everything else unchanged.`;
  expect(JSON.stringify(body)).toContain(expected);
  expect(JSON.stringify(body)).toContain(draftId);
  assertions.push(`Fix problems → one POST messages ${answer.status()}: "${expected}" with a DRAFT ref to ${draftId}: ${JSON.stringify(body).slice(0, 260)}`);

  /* The dock moves to Problems; the person's words and the adapter's labelled answer are in the conversation. */
  await expect(page.locator("[data-refine-problems]")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-problem='FAIL']").first()).toBeVisible();
  const mine = page.locator("[data-turn][data-role='USER']").filter({ hasText: expected });
  await expect(mine).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("TEST_ADAPTER", { timeout: 120_000 });

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: expected })).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Fix problems", { timeout: 60_000 });
  const latest = await getJson(context, `${API}/authoring/validations?draft_id=${draftId}&revision_id=${head}`);
  expect(latest.validation.validation_id).toBe(validation.validation_id);
  expect(latest.validation.outcome).toBe("FAIL");
  expect((await getJson(context, `${API}/drafts/${draftId}`)).head.revision_id).toBe(head);
  persistence.push(`page.reload(): the person's turn is read back once from the session events; the FAIL ${validation.validation_id} still holds the CTA on Fix problems; the head stays ${head} (Fix problems changes no source)`);

  writeReceipt({
    test_id: "QE-P19C-fix-problems",
    mapped_requirement_ids: ["QF-03-12"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST authoring/validations answer (the failing gate)", "POST sessions/{id}/messages request body and answer", "GET authoring/validations?draft_id&revision_id", "GET drafts/{id}"],
    limitation: "the answer to the message is the scripted adapter's general reply; the proposal a real model would make is QF-03-13 (scenario authoring_propose in QE-W1)",
  });
  await context.close();
});
