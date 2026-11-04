/**
 * A person-authored assessment on 05 (S12-P19, QF-BE-11, A2 §8.7, §12.2 Memory): SUPPORTED_IN_SCOPE needs a cited observation with a present value. Lane BROWSER_DOMAIN_REAL.
 * The refusal without one and the accepted record are both the person's Save lesson on the screen; the server's profile read is the expected source.
 *
 * Setup through the API (not under test): the RUN and ALPHA pins. The run comes from the run library; the receipts a lesson cites come from the scripted read_context.
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
const pathOf = (url: string) => new URL(url).pathname;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

async function settled(context: BrowserContext, sessionId: string, state = /^(IDLE|COMPLETED|FAILED|STOPPED)$/) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 120_000, intervals: [500] }).toMatch(state);
}

async function send(page: Page, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

async function openSession(page: Page, context: BrowserContext, text: string, state?: RegExp): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId, state);
  return sessionId;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await snapshotOf(context, sessionId);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

test("QE-P19A-assessment: SUPPORTED_IN_SCOPE without a present observation is refused on the screen and records nothing; citing a present value records it, listed after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`);
  const run = (library.items as { run_id: string; binding?: { alpha_id?: string | null; alpha_version_id?: string | null } | null }[]).find((item) => item.binding?.alpha_id?.startsWith("qe-") && item.binding.alpha_version_id);
  expect(run, "an imported run with a registered version in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const profile = () => getJson(context, `${API}/profiles/${alphaId}`);

  const sessionId = await openSession(page, context, `QE-P19A assessment ${NONCE}: a session.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 300_000 });
  await settled(context, sessionId);
  const memoryCard = page.locator("[data-memory-readout]").first();
  const saveLesson = memoryCard.getByRole("button", { name: "Save lesson" });
  await expect(saveLesson).toBeEnabled({ timeout: 60_000 });
  const lesson = page.getByRole("form", { name: "Save lesson" });
  assertions.push(`setup (API): ${sessionId} pins RUN ${runId} and ALPHA ${alphaId}; scripted read_context gives the receipts a lesson cites`);

  const observe1 = async (text: string, present: boolean) => {
    await saveLesson.click();
    await lesson.getByRole("radio", { name: /observation/ }).check();
    await lesson.getByRole("textbox", { name: "lesson" }).fill(text);
    await lesson.getByRole("textbox", { name: "method" }).fill("read the Evidence Hub of the pinned run");
    let picked = "no value";
    if (present) {
      const select = lesson.getByRole("combobox", { name: "value" });
      const options = await select.locator("option").allTextContents();
      const value = options.find((option) => option.includes("PRESENT ·"));
      expect(value, `a PRESENT value offered by the dock (options: ${options.join(" | ")})`).toBeTruthy();
      await select.selectOption({ label: value! });
      picked = value!;
    }
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/observations"));
    await lesson.getByRole("button", { name: "Record observation" }).click();
    const response = await posted;
    expect(response.status(), await response.text()).toBeLessThan(300);
    const body = await response.json();
    await expect(page.locator("[data-lesson-saved]")).toBeVisible({ timeout: 30_000 });
    return { id: body.record_id as string, state: body.value?.state ?? "none", picked };
  };
  const plain = await observe1(`QE-P19A ${NONCE}: an observation with no value.`, false);
  const valued = await observe1(`QE-P19A ${NONCE}: the published value of the run.`, true);
  expect(valued.state).toBe("PRESENT");
  expect(plain.state).not.toBe("PRESENT");
  assertions.push(`Save lesson › observation: ${plain.id} with no value (${plain.state}); ${valued.id} with "${valued.picked}" (value PRESENT)`);

  const assessmentsBefore = ((await profile()).assessments as unknown[]).length;
  const fill = async (status: string, cite: string[]) => {
    await saveLesson.click();
    await lesson.getByRole("radio", { name: /^assessment/ }).check();
    await lesson.getByRole("textbox", { name: "hypothesis" }).fill(`QE-P19A ${NONCE}: the edge holds in this scope.`);
    await lesson.getByRole("textbox", { name: "rivals" }).fill("The in-sample fit is noise.");
    for (const id of cite) await lesson.getByRole("checkbox", { name: id, exact: true }).check();
    await lesson.getByRole("combobox", { name: "evidence status" }).selectOption(status);
    await lesson.getByRole("textbox", { name: "reasoning" }).fill("The cited value is read from the run's evidence.");
  };
  const submit = async () => {
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/assessments"));
    await lesson.getByRole("button", { name: "Record assessment" }).click();
    return posted;
  };

  /* Refused: cites only an observation with no present value. */
  await fill("SUPPORTED_IN_SCOPE", [plain.id]);
  const refused = await submit();
  expect(refused.status()).toBe(422);
  const refusedBody = await refused.json();
  expect(refusedBody.error.code).toBe("ASSESSMENT_EVIDENCE_INSUFFICIENT");
  const line = lesson.locator("[data-lesson-refusal-kind='assessment']");
  await expect(line).toContainText("not saved ·", { timeout: 30_000 });
  await expect(line).toContainText("ASSESSMENT_EVIDENCE_INSUFFICIENT");
  assertions.push(`SUPPORTED_IN_SCOPE citing ${plain.id} (no present value) → POST assessments 422 ASSESSMENT_EVIDENCE_INSUFFICIENT; the form says "${(await line.textContent())?.trim()}"`);
  expect(((await profile()).assessments as unknown[]).length).toBe(assessmentsBefore);

  /* Refused: the same rule for the other evidence status the row names. */
  await lesson.getByRole("combobox", { name: "evidence status" }).selectOption("CONTRADICTED_IN_SCOPE");
  const contradicted = await submit();
  expect(contradicted.status()).toBe(422);
  expect((await contradicted.json()).error.code).toBe("ASSESSMENT_EVIDENCE_INSUFFICIENT");
  expect(((await profile()).assessments as unknown[]).length).toBe(assessmentsBefore);
  assertions.push(`CONTRADICTED_IN_SCOPE citing ${plain.id} (no present value) → POST assessments 422 ASSESSMENT_EVIDENCE_INSUFFICIENT; nothing recorded`);
  await lesson.getByRole("combobox", { name: "evidence status" }).selectOption("SUPPORTED_IN_SCOPE");

  /* Refused: another user, the same body. */
  const outsider = await signedIn(browser, "cell-outsider");
  const foreign = await outsider.request.post(`${API}/assessments`, { headers: await headers(outsider), data: { ...refused.request().postDataJSON(), idempotency_key: `p19a-foreign-${NONCE}` } });
  /* The cited ids are the admin's: to the outsider they do not resolve, the same answer as an id that exists nowhere. */
  expect(foreign.status(), await foreign.text()).toBe(422);
  const foreignCode = (await foreign.json()).error.code as string;
  expect(foreignCode).toBe("PROFILE_REF_NOT_RESOLVABLE");
  await outsider.close();
  expect(((await profile()).assessments as unknown[]).length).toBe(assessmentsBefore);
  assertions.push(`cell-outsider, the same body through the API → POST assessments 422 ${foreignCode}, the answer of an id that exists nowhere; nothing recorded`);

  /* Refused: cites nothing. */
  await lesson.getByRole("checkbox", { name: plain.id, exact: true }).uncheck();
  const none = await submit();
  expect(none.status()).toBe(400);
  const noneBody = await none.json();
  await expect(line).toContainText(noneBody.error.code, { timeout: 30_000 });
  expect(((await profile()).assessments as unknown[]).length).toBe(assessmentsBefore);
  assertions.push(`SUPPORTED_IN_SCOPE citing nothing → POST assessments 400 ${noneBody.error.code}; the form says "${(await line.textContent())?.trim()}"; the profile still holds ${assessmentsBefore} assessments`);

  /* Recorded: cites the present value. */
  await lesson.getByRole("checkbox", { name: valued.id, exact: true }).check();
  const accepted = await submit();
  expect(accepted.status(), await accepted.text()).toBeLessThan(300);
  const recorded = await accepted.json();
  const assessmentId = recorded.record_id as string;
  expect(recorded.review_status).toBe("RECORDED");
  await expect(page.locator("[data-lesson-saved]")).toContainText(`assessment recorded · ${assessmentId}`, { timeout: 30_000 });
  const held = ((await profile()).assessments as { record_id: string; evidence_status: string; observation_ids: string[]; author?: { source?: string } }[]).find((row) => row.record_id === assessmentId);
  expect(held?.evidence_status).toBe("SUPPORTED_IN_SCOPE");
  expect(held?.observation_ids).toEqual([valued.id]);
  assertions.push(`SUPPORTED_IN_SCOPE citing ${valued.id} → POST ${accepted.status()} ${assessmentId} RECORDED; GET /profiles/${alphaId} holds it with that citation, author ${held?.author?.source}`);

  await page.reload();
  const row = page.locator(`[data-record='${assessmentId}'][data-record-kind='ASSESSMENT']`).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText("SUPPORTED_IN_SCOPE");
  assertions.push("after page.reload(): the record is drawn on 05 as its own ASSESSMENT with SUPPORTED_IN_SCOPE");

  writeReceipt({
    test_id: "QE-P19A-assessment", mapped_requirement_ids: ["QF-BE-11"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the ASSESSMENT record on 05", "GET /profiles/{alpha} assessments before and after"],
    expected_source_refs: ["POST /assessments answers (422 ASSESSMENT_EVIDENCE_INSUFFICIENT, 2xx RECORDED)", "POST /observations answers (value state)", "GET /profiles/{alpha}"],
    limitation: "setup through the API: the two pins. No run is made here; the run and its value come from the run library and the 05 dock",
  });
  await context.close();
});
