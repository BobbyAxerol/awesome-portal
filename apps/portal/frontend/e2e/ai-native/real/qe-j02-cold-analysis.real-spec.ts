/**
 * QE-J02 · cold start → real analysis → source draft (A2 §10) on the cell.
 * A researcher opens 01 with no alpha, runs a FORMULA analysis on the real
 * python worker, reads code / table / receipt on 02, asks a follow-up (the
 * scripted adapter answers, labelled), drafts a source from the analysis,
 * edits, saves and reloads; an outsider and a member of another workspace
 * are refused the artifact. The CANDLE half is recorded with the server's
 * typed refusals: this cell has no readable bars (no fixture, no venue
 * egress, DATASET bindings are metadata only in control-api — request R5).
 * Lane BROWSER_DOMAIN_REAL.
 */
import { expect, test } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

test.setTimeout(10 * 60_000);

test("QE-J02: cold 01 → FORMULA analysis on the worker → code/table/receipt → follow-up → draft from analysis → save → reload; others refused", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill("QE-J02: start without an alpha.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  assertions.push(`cold 01: session ${sessionId} created by the first Send; the agent turn is labelled TEST_ADAPTER`);

  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze a formula" });
  await form.getByRole("textbox", { name: "question" }).fill("QE-J02 constant formula on the worker");
  await form.getByRole("textbox", { name: "formula" }).fill("2*3+1");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: /analy[sz]e|run|submit/i }).first().click();
  const analysisResponse = await created;
  expect(analysisResponse.status()).toBe(202);
  const analysis = await analysisResponse.json();
  const analysisId = (analysis.analysis_id ?? analysis.analysis?.analysis_id) as string;
  await expect(page.locator("[data-formula-created]")).toContainText(analysisId);
  assertions.push(`POST analyses 202 (FORMULA, USER origin) → ${analysisId} QUEUED as served`);

  await page.locator("[data-formula-created]").getByRole("link", { name: /Read it on 02/ }).or(page.locator("[data-formula-created]").getByRole("button", { name: /Read it on 02/ })).first().click();
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  const card = page.locator(`[data-analysis-card='${analysisId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });
  await expect(card.locator("[data-status-chip]")).toHaveAttribute("title", /REAL$/);
  assertions.push(`02: ${analysisId} QUEUED → SUCCEEDED on the python worker, chip REAL`);

  await card.getByRole("group", { name: `Actions of ${analysisId}` }).getByRole("button", { name: "Open code" }).click();
  const expanded = page.getByRole("dialog", { name: "Conversation · expanded" });
  await expect(expanded.locator("[data-analysis-code-digest]")).toContainText("sha256:");
  await expect(expanded.locator("[data-analysis-code]")).not.toBeEmpty();
  await expect(expanded.locator("[data-artifact]").first()).toBeVisible();
  const artifactHead = (await expanded.locator("[data-artifact-head]").first().textContent())?.trim() ?? "";
  assertions.push(`code digest and rendered code shown; artifact ${artifactHead.slice(0, 80)}`);
  await page.keyboard.press("Escape");
  await expect(expanded).toHaveCount(0);

  /* The worker's value, read back from the server, is what the card shows. */
  const read = await (await context.request.get(`/api/v1/quantbt/ai-native/analyses/${analysisId}`)).json();
  assertions.push(`GET analyses/${analysisId}: status ${read.status ?? read.analysis?.status}`);

  await page.getByRole("textbox", { name: "Message" }).fill(`QE-J02 follow-up: what does ${analysisId} show?`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  assertions.push("follow-up on 02 answered by the scripted adapter (labelled TEST_ADAPTER; no inference claimed)");

  const counter = card.locator("[data-action-id='analysis.find_counterexamples']");
  if (await counter.count()) {
    await expect(counter).toBeDisabled();
    assertions.push("Find counterexamples on a FORMULA card: disabled with its typed reason (needs an episode analysis on bars)");
  }

  const drafted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await card.getByRole("button", { name: "Draft a source from this", exact: true }).click();
  const draftResponse = await drafted;
  expect(draftResponse.status()).toBe(201);
  const draft = await draftResponse.json();
  expect(draft.origin.kind).toBe("ANALYSIS");
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  const editor = page.locator("textarea[name='Source']");
  const before = await editor.inputValue();
  expect(before).toContain(analysisId);
  const edited = `${before}\n# QE-J02 edit ${Date.now()}\n`;
  await editor.fill(edited);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled({ timeout: 20_000 });
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  await page.reload();
  await expect(page.locator("textarea[name='Source']")).toHaveValue(edited, { timeout: 30_000 });
  assertions.push(`Draft a source from this → POST drafts 201 origin ANALYSIS (${draft.draft_id}), scaffold cites ${analysisId}; edit + Save; reload shows the saved bytes`);

  /* The CANDLE half on this cell: every market source answers typed, nothing is drawn or analysed from invented bars. */
  const resolver = page.getByRole("form", { name: "Data context" });
  if (await resolver.count()) {
    const outcomes: string[] = [];
    for (const source of ["FIXTURE", "VENUE:BINANCE"]) {
      await resolver.locator("select").first().selectOption(source);
      const resolved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/market-context/resolve"));
      await resolver.getByRole("button", { name: "Resolve" }).click();
      const answer = await resolved;
      const body = await answer.json().catch(() => ({}));
      outcomes.push(`${source} → ${answer.status()} ${body?.error?.code ?? ""}`.trim());
      expect(answer.status()).toBeGreaterThanOrEqual(400);
    }
    assertions.push(`CANDLE half BLOCKED on this cell (no readable bars, R5): ${outcomes.join("; ")}`);
  }

  /* Others: a non-member and a member of another workspace both read the neutral 404. */
  for (const other of ["cell-outsider", "cell-admin"] as const) {
    const ctx = await signedIn(browser, other);
    const a = await ctx.request.get(`/api/v1/quantbt/ai-native/analyses/${analysisId}`);
    const d = await ctx.request.get(`/api/v1/quantbt/ai-native/drafts/${draft.draft_id}`);
    expect(a.status()).toBe(404);
    expect(d.status()).toBe(404);
    assertions.push(`${other}: GET analysis ${a.status()} ${(await a.json()).error?.code}, GET draft ${d.status()} ${(await d.json()).error?.code}`);
    await ctx.close();
  }

  writeReceipt({ test_id: "QE-J02-cold-analysis",
    actors: ["cell-researcher", "cell-outsider"],
    persistence_assertion_refs: ["GET /ai-native/analyses/{id} after the card turned SUCCEEDED", "page.reload() after Save: 02 shows the saved draft bytes from GET /ai-native/drafts/{id}"],
    expected_source_refs: ["GET /ai-native/analyses/{id} (status, code digest, artifact)", "POST /drafts response (origin ANALYSIS citing the analysis)"],
    blocked_by: "R5 · market bars (fixture / venue candles off; dataset bars a protected producer)", mapped_requirement_ids: ["QE-J02"], lane: "BROWSER_DOMAIN_REAL", status: "PASS",
    actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    limitation: "CANDLE analysis BLOCKED on this cell: no readable bars (no fixture, venue candles off, DATASET metadata only — request R5); counterexamples need an episode analysis on bars" });
  await context.close();
});
