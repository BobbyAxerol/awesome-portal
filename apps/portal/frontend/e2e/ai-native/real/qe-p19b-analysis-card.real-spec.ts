/**
 * The analysis card of 02 on the cell (S12-P19, QF-02-12 formula half, QF-02-17, QF-02-27, QF-02-28). Lane BROWSER_DOMAIN_REAL. The worker is the separate analysis worker.
 *
 * From the 02 form the person runs a FORMULA analysis; the card and its Open code view are compared with GET analyses/{id}; Copy code puts the server's text on the clipboard;
 * Test this claim sends one message citing the analysis, from the card and from Actions; Save lesson records an observation citing the analysis, read back in the alpha's profile.
 *
 * Setup through the API (not under test): the ALPHA pin (an alpha an earlier spec registered, so nothing new is admitted).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function sendTurn(page: Page, click: () => Promise<void>): Promise<{ text: string; body: Record<string, unknown> }> {
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname));
  await click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const body = response.request().postDataJSON() as Record<string, unknown>;
  return { text: body.text as string, body };
}

test("QE-P19B-analysis-card: the 02 form runs a FORMULA; Open code and Copy code show the server's code and limits; Test this claim cites it; Save lesson records an observation citing it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: an analysis card.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  const sources = await getJson<{ registered: { entries: { alpha_id: string; lifecycle_state: string }[] } }>(context, `${API}/authoring/sources`);
  /* The setup picks an alpha whose profile answers. */
  let alphaId = "";
  for (const entry of sources.registered.entries.filter((row) => row.alpha_id.startsWith("qe-")).slice(0, 40)) {
    if ((await context.request.get(`${API}/profiles/${entry.alpha_id}`)).status() === 200) { alphaId = entry.alpha_id; break; }
  }
  expect(alphaId, "a registered alpha whose profile reads").not.toBe("");
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "ALPHA", ref: alphaId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  assertions.push(`setup (API, not under test): session ${sessionId} pins ALPHA ${alphaId}`);

  /* The form. */
  const question = `QE-P19B ${NONCE}: seven from a formula`;
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze this" });
  await form.getByRole("textbox", { name: "question" }).fill(question);
  await form.locator("select").first().selectOption("FORMULA");
  await form.getByRole("textbox", { name: "formula" }).fill("2*3+1");
  await form.getByRole("textbox", { name: "output name" }).fill("seven");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: "Analyze this", exact: true }).click();
  const createdResponse = await created;
  const createdBody = await createdResponse.json();
  expect(createdResponse.status(), JSON.stringify(createdBody).slice(0, 300)).toBe(202);
  const analysisId = createdBody.analysis_id as string;
  const sentSpec = (createdResponse.request().postDataJSON() as { spec: { kind: string; parameters: { expression: string; output_name: string }; inputs: { binding_ref: unknown } } }).spec;
  expect(sentSpec).toMatchObject({ kind: "FORMULA", parameters: { expression: "2*3+1", output_name: "seven" }, inputs: { binding_ref: null } });
  const card = page.locator(`[data-analysis-card='${analysisId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });
  const analysis = await getJson(context, `${API}/analyses/${analysisId}`);
  expect(analysis.origin ?? "USER").toBe("USER");
  expect(analysis.status).toBe("SUCCEEDED");
  await expect(card).toContainText(question);
  assertions.push(`Actions › Analyze this › FORMULA "2*3+1" output seven → POST analyses 202 ${analysisId}; the card reads SUCCEEDED = GET analyses/${analysisId}`);

  /* Open code, limits, table, Copy code. */
  await card.getByRole("group", { name: `Actions of ${analysisId}` }).getByRole("button", { name: "Open code", exact: true }).click();
  const expanded = page.getByRole("dialog", { name: "Conversation · expanded" });
  await expect(expanded).toBeVisible();
  const code = expanded.locator("[data-analysis-code]");
  await expect(code).toHaveText(analysis.code.rendered);
  const digestLine = expanded.locator("[data-analysis-code-digest]");
  await expect(digestLine).toContainText(analysis.code.digest);
  await expect(digestLine).toContainText(analysis.code.definition_version);
  await expect(digestLine).toContainText(`image ${analysis.code.image}`);
  const attempt = (analysis.attempts as { attempt_id: string; ordinal: number; runner: string; enforcement?: Record<string, { state?: string } | string> | null }[]).at(-1)!;
  const limits = expanded.locator(`[data-enforcement='${attempt.attempt_id}']`);
  await expect(limits).toContainText(`limits · attempt ${attempt.ordinal} · ${attempt.runner}`);
  const limitKeys = await limits.locator("[data-limit]").evaluateAll((nodes) => nodes.map((node) => `${node.getAttribute("data-limit")}:${node.querySelector(".an-chip")?.textContent ?? ""}`));
  expect(limitKeys.length, "the attempt's limit enforcement is listed").toBeGreaterThan(0);
  const artifact = (analysis.artifacts as { artifact_id: string; inline_rows: Record<string, unknown>[] | null; title: string }[])[0]!;
  await expect(expanded.locator(`[data-artifact='${artifact.artifact_id}'] table`)).toContainText(String(Object.values(artifact.inline_rows![0]!).at(-1)));
  await expanded.getByRole("button", { name: "Copy code", exact: true }).click();
  await expect(expanded.getByRole("status").filter({ hasText: "copied" })).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toBe(analysis.code.rendered);
  assertions.push(`Open code on ${analysisId} → the expanded view shows code.rendered, digest ${analysis.code.digest}, ${analysis.code.definition_version}, image ${analysis.code.image} = GET analyses; limits of attempt ${attempt.ordinal}: ${limitKeys.join(", ")}; Copy code → "copied", the clipboard equals code.rendered`);
  await page.keyboard.press("Escape");
  await expect(expanded).toHaveCount(0);

  /* Test this claim, from the card. */
  const claimText = `Test this claim · ${analysisId} · ${question}`;
  const fromCard = await sendTurn(page, () => card.getByRole("group", { name: `Actions of ${analysisId}` }).getByRole("button", { name: "Test this claim", exact: true }).click());
  expect(fromCard.text).toBe(claimText);
  expect(JSON.stringify(fromCard.body)).toContain(`"ref_kind":"ARTIFACT"`);
  expect(JSON.stringify(fromCard.body)).toContain(`"ref":"${analysisId}"`);
  await settled();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: claimText })).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  assertions.push(`card › Test this claim → POST messages with "${claimText}" and the ARTIFACT ref ${analysisId}; the turn is drawn, the adapter answers, labelled`);

  /* The same from Actions. */
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const fromActions = await sendTurn(page, () => page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Test this claim" }).click());
  expect(fromActions.text).toBe(claimText);
  await settled();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: claimText })).toHaveCount(2, { timeout: 60_000 });
  assertions.push("Actions › Test this claim sends the same message for the newest analysis");

  /* Save lesson on the card. */
  const lessonText = `QE-P19B ${NONCE}: the formula reads seven; no metric asserted.`;
  await card.getByRole("group", { name: `Actions of ${analysisId}` }).getByRole("button", { name: "Save lesson", exact: true }).click();
  const lesson = card.getByRole("form", { name: "Save lesson" });
  await expect(lesson).toContainText(`cites ${analysisId}`);
  await lesson.getByRole("textbox", { name: "lesson" }).fill(lessonText);
  await lesson.getByRole("textbox", { name: "method" }).fill("read the analysis card");
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation", exact: true }).click();
  const observedResponse = await observed;
  const observedBody = await observedResponse.json();
  expect(observedResponse.status(), JSON.stringify(observedBody).slice(0, 400)).toBeLessThan(300);
  const recordId = observedBody.record_id as string;
  const sentLesson = observedResponse.request().postDataJSON() as { alpha_id: string; session_id: string; value: unknown; refs: { operation_id: string; ref: { analysis_id: string } }[] };
  expect(sentLesson.alpha_id).toBe(alphaId);
  expect(sentLesson.value).toBeNull();
  expect(sentLesson.refs[0]!.ref.analysis_id).toBe(analysisId);
  await expect(card.locator("[data-lesson-saved]")).toHaveText(`Lesson saved as ${recordId} · nothing on this screen is a verdict`);
  const profile = await getJson(context, `${API}/profiles/${alphaId}`);
  const profileText = JSON.stringify(profile);
  expect(profileText).toContain(recordId);
  expect(profileText).toContain(lessonText);
  expect(profileText).toContain(analysisId);
  assertions.push(`card › Save lesson → Record observation → POST observations ${observedResponse.status()} ${recordId} citing ${analysisId}, value null; the card says so; GET profiles/${alphaId} holds the record, its words and the citation`);

  await page.reload();
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: claimText })).toHaveCount(2, { timeout: 60_000 });
  expect(JSON.stringify(await getJson(context, `${API}/profiles/${alphaId}`))).toContain(recordId);
  persistence.push(`page.reload(): the card reads SUCCEEDED, both claim turns come back once each; GET profiles/${alphaId} still holds ${recordId}`);

  writeReceipt({
    test_id: "QE-P19B-analysis-card",
    mapped_requirement_ids: ["QF-02-12", "QF-02-17", "QF-02-27", "QF-02-28"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/analyses/{id} (status, code, attempts, artifacts)`, `GET ${API}/profiles/{alpha}`, "POST messages and POST observations request bodies"],
    blocked_by: "R5 · the candle kinds of QF-02-12: QE-P19B-r5-absence",
    limitation: "FORMULA only for QF-02-12 (the candle kinds need readable bars, R5); the message of Test this claim carries no scenario directive, so the adapter answers in text",
  });
  await context.close();
});
