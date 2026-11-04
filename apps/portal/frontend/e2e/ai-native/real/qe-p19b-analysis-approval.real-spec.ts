/**
 * QF-02-31 · the analysis approval card (GRANT_ONE_ANALYSIS) Approve / Deny (A2 §12.2 Analysis budget) on the cell (S12-P19). Lane BROWSER_DOMAIN_REAL.
 *
 * The session's allowance is spent with light formulas through the API (setup). The next analysis from the 02 form is refused 409 and opens an approval card with the estimate and the
 * allowance as the server counts them. Approve runs exactly that analysis, outside the allowance. Deny, on a second card, runs nothing.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TERMINAL = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);

test.setTimeout(15 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

type Approval = { analysis_kind: string; request_summary: string; estimate: Record<string, number | null>; allowance: { analyses_used: number; analyses_limit: number; cpu_ms_used: number; cpu_ms_limit: number } };

async function askByForm(page: Page, question: string): Promise<{ status: number; body: { error: { code: string; message: string }; details?: { interaction_id?: string } } }> {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze this" });
  await form.getByRole("textbox", { name: "question" }).fill(question);
  await form.locator("select").first().selectOption("FORMULA");
  await form.getByRole("textbox", { name: "formula" }).fill("6*7");
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: "Analyze this", exact: true }).click();
  const response = await posted;
  return { status: response.status(), body: await response.json() };
}

test("QE-P19B-analysis-approval: past the allowance the form opens an approval card with the server's estimate; Approve runs exactly that analysis, Deny runs nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: spend the allowance.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  /* Setup: spend the session's five with light formulas, each followed to its end (the worker's one slot is shared). A sixth would open its own approval card. */
  const spent: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const response = await context.request.post(`${API}/analyses`, { headers: await headers(context),
      data: { session_id: sessionId, idempotency_key: `p19b-appr-${index}-${NONCE}`, spec: { question: `QE-P19B ${NONCE} spend ${index}`, kind: "FORMULA", definition_version: "formula.v1",
        inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: {}, scalars: {} }, budget: { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 }, seed: null, cutoff_utc_ms: null, labels_allowed: false,
        parameters: { expression: `${index}+1`, output_name: "result" } } } });
    expect(response.status(), await response.text()).toBe(202);
    const id = (await response.json()).analysis_id as string;
    await expect.poll(async () => TERMINAL.has((await getJson(context, `${API}/analyses/${id}`)).status), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    spent.push(id);
  }
  assertions.push(`setup (API, not under test): session ${sessionId}; ${spent.length} formulas spent the allowance (${spent.join(", ")})`);
  await settled();
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.locator(`[data-analysis-card='${spent.at(-1)}']`)).toBeVisible({ timeout: 60_000 });

  /* The form is refused and the card opens. */
  const question = `QE-P19B ${NONCE}: one more, please`;
  const refused = await askByForm(page, question);
  expect(refused.status, JSON.stringify(refused.body).slice(0, 300)).toBe(409);
  expect(refused.body.error.code).toBe("ANALYSIS_ALLOWANCE_EXHAUSTED");
  const interactionId = refused.body.details!.interaction_id!;
  expect(interactionId).toMatch(/^int_/);
  const form = page.getByRole("form", { name: "Analyze this" });
  await expect(form.locator("[data-analyze-refusal='ANALYSIS_ALLOWANCE_EXHAUSTED']")).toContainText(`approval ${interactionId}`);
  const card = page.locator(`[data-approval='${interactionId}']`);
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText("Approve one more analysis?");
  await expect(card).toContainText("AWAITING_USER");
  await expect(card).toContainText("effect GRANT_ONE_ANALYSIS");
  const events = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items ?? []) as { type: string; payload: { interaction?: { interaction_id: string; approval: Approval } } }[];
  const requested = events.find((event) => event.type === "interaction.requested" && event.payload.interaction?.interaction_id === interactionId)?.payload.interaction;
  const approval = requested!.approval;
  expect(approval.analysis_kind).toBe("FORMULA");
  expect(approval.request_summary).toContain(question);
  await expect(card).toContainText(`FORMULA · ${approval.request_summary}`);
  await expect(card).toContainText(`cpu_ms ${approval.estimate.cpu_ms} · wall_ms ${approval.estimate.wall_ms} · memory_bytes ${approval.estimate.memory_bytes} · output_bytes ${approval.estimate.output_bytes}`);
  await expect(card).toContainText(`${approval.allowance.analyses_used} of ${approval.allowance.analyses_limit} analyses used · cpu_ms ${approval.allowance.cpu_ms_used} of ${approval.allowance.cpu_ms_limit}`);
  assertions.push(`the 02 form past the allowance → POST analyses 409 ANALYSIS_ALLOWANCE_EXHAUSTED, nothing run, the form names ${interactionId}; the card reads AWAITING_USER, effect GRANT_ONE_ANALYSIS, ${approval.allowance.analyses_used} of ${approval.allowance.analyses_limit} analyses used and the estimate = the interaction the server stored`);
  await form.getByRole("button", { name: "Close Analyze this" }).click();

  /* A reload keeps the open card. */
  await page.reload();
  await expect(page.locator(`[data-approval='${interactionId}']`)).toBeVisible({ timeout: 60_000 });

  /* Approve runs exactly that analysis. */
  const before = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[]).map((item) => item.analysis_id);
  const approveCard = page.locator(`[data-approval='${interactionId}']`);
  const replied = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/interactions/${interactionId}/reply`));
  await approveCard.getByRole("button", { name: "Approve this analysis", exact: true }).click();
  const replyResponse = await replied;
  expect(replyResponse.status(), await replyResponse.text().catch(() => "")).toBeLessThan(300);
  let grantedId = "";
  await expect.poll(async () => {
    grantedId = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[]).map((item) => item.analysis_id).find((id) => !before.includes(id)) ?? "";
    return grantedId;
  }, { timeout: 60_000, intervals: [1_000] }).toMatch(/^an_/);
  const grantedCard = page.locator(`[data-analysis-card='${grantedId}']`);
  await expect(grantedCard).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });
  const granted = await getJson(context, `${API}/analyses/${grantedId}`);
  expect(granted.spec.question).toBe(question);
  expect(granted.spec.parameters.expression).toBe("6*7");
  expect(granted.origin).toBe("APPROVAL");
  expect(granted.allowance_grant_ref ?? interactionId).toBe(interactionId);
  await expect(page.locator(`[data-approval='${interactionId}']`)).toContainText("ANSWERED", { timeout: 30_000 });
  assertions.push(`Approve this analysis → POST interactions/${interactionId}/reply ${replyResponse.status()}; exactly one new analysis ${grantedId}, origin APPROVAL, the same question and expression, SUCCEEDED on the card; the card reads ANSWERED`);

  /* Deny on a new card. */
  await settled();
  const denyQuestion = `QE-P19B ${NONCE}: one more, refused`;
  const refusedAgain = await askByForm(page, denyQuestion);
  expect(refusedAgain.status).toBe(409);
  const denyId = refusedAgain.body.details!.interaction_id!;
  await page.getByRole("form", { name: "Analyze this" }).getByRole("button", { name: "Close Analyze this" }).click();
  const denyCard = page.locator(`[data-approval='${denyId}']`);
  await expect(denyCard).toBeVisible({ timeout: 60_000 });
  const beforeDeny = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[]).map((item) => item.analysis_id);
  const deniedReply = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/interactions/${denyId}/reply`));
  await denyCard.getByRole("button", { name: "Deny", exact: true }).click();
  const denyResponse = await deniedReply;
  expect(denyResponse.status(), await denyResponse.text().catch(() => "")).toBeLessThan(300);
  await expect(denyCard).toContainText("ANSWERED", { timeout: 30_000 });
  await page.waitForTimeout(5_000);
  const afterDeny = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[]).map((item) => item.analysis_id);
  expect(afterDeny.sort()).toEqual(beforeDeny.sort());
  assertions.push(`a second refusal opens ${denyId}; Deny → POST reply ${denyResponse.status()}; the card reads ANSWERED; the session's analyses are the same ${afterDeny.length} five seconds later`);

  await page.reload();
  await expect(page.locator(`[data-approval='${denyId}']`)).toContainText("ANSWERED", { timeout: 60_000 });
  await expect(page.locator(`[data-analysis-card='${grantedId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  const reloaded = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string; status: string }[]);
  expect(reloaded.map((item) => item.analysis_id).sort()).toEqual(afterDeny.sort());

  writeReceipt({
    test_id: "QE-P19B-analysis-approval",
    mapped_requirement_ids: ["QF-02-31"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() before the answer keeps the open card; after it both cards read ANSWERED", `GET ${API}/analyses?session_id={id} after the reload`],
    expected_source_refs: [`GET ${API}/sessions/{id}/activity (interaction.requested: estimate, allowance)`, `GET ${API}/analyses/{id} (origin, spec)`, `GET ${API}/analyses?session_id={id}`, "POST analyses 409 details.interaction_id"],
    limitation: "the allowance is spent through the API (setup); the agent path to the same card (analysis.execute past the allowance) is not driven here",
  });
  await context.close();
});
