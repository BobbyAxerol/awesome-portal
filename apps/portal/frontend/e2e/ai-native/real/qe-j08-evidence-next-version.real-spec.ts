/**
 * QE-J08 · Evidence → chat → next version → verify (A2 §10) on the cell.
 * Entry through the approved AI Native entries that exist (00 "Discuss a run",
 * the `/enter` resolver with an Evidence Hub origin, loaded directly because it
 * names a session and no Research link does; the Research links themselves are
 * QE-P29-reverse-links, the Run Library's is not built, BR-09 / BR-86), the run's
 * evidence read by the agent tool, a sourced observation and a decision draft
 * kept apart with the person's assessment citing the observation (S12-P10),
 * the decision accepted on 06, a child of the registered source edited,
 * Checked and Registered on 06, and Return / Back / Forward restoring the
 * context. Lane BROWSER_QUANTBT_REAL (the run is a real research run).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[]; mode?: "ASK" | "BUILD" }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-J08: Discuss a run / evidence entry → sourced finding → decision → child Check/Register on 06 → Return, Back, Forward", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* An imported alpha's completed run with evidence (QE-J04 / QE-J05 leave one); nothing is chosen for the person by the module. */
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const items = (library.items ?? library.rows ?? []) as { run_id: string; binding?: { alpha_id?: string | null; alpha_version_id?: string | null } | null }[];
  const run = items.find((item) => item.binding?.alpha_id?.startsWith("qe-j0") && item.binding.alpha_version_id);
  expect(run, "an imported qe-j0* run with a registered version in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const parentVersion = run!.binding!.alpha_version_id!;

  /* Entry 1: 00 Discuss a run → the Run Library row → 01 with the run pending → the first Send pins it on the server. */
  await page.goto(ROOT);
  await page.locator("[data-discuss-run]").click();
  const picker = page.locator("[data-discuss-picker]");
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: `Discuss ${runId}` }).click();
  await expect(page.locator("[data-discuss-run-pending]")).toContainText(runId, { timeout: 30_000 });
  await send(page, `QE-J08 ${NONCE}: what does this run show?`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect(JSON.stringify(snapshot.context.pinned_refs)).toContain(runId);
  assertions.push(`00 Discuss a run → Discuss ${runId} → 01 pending banner → first Send created ${sessionId} with RUN ${runId} pinned by the server (initial_context)`);

  /* Entry 2: the /enter resolver with an Evidence Hub origin (with a session, which no Research link names: loaded directly). */
  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=evidence_hub&from_ref=${runId}`);
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  const back = page.locator("[data-return-link]");
  await expect(back).toContainText("Evidence Hub");
  await expect(back).toHaveAttribute("title", new RegExp(runId));
  assertions.push(`/enter?target=ai_native_read&from=evidence_hub&from_ref=${runId} → 05 of ${sessionId} with "${(await back.textContent())?.trim()}"`);

  /* The agent reads the pinned run's evidence and context through the gateway (receipts the finding cites). */
  await patchContext(context, sessionId, { pin: [{ ref_kind: "ALPHA", ref: alphaId }] });
  await page.reload();
  await send(page, "scenario:read_evidence");
  await expect(page.locator("main")).toContainText(`Evidence of ${runId}:`, { timeout: 120_000 });
  /* The receipts a lesson cites come from the run-scoped reads (run spec / search / freeze), not from the evidence card. */
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 120_000 });
  const memoryCard = page.locator("[data-memory-readout]").first();
  await expect(memoryCard).toBeVisible({ timeout: 60_000 });

  /* Observation (sourced) and decision draft are two records; the assessment has no UI and is posted citing the observation. */
  const saveLesson = memoryCard.getByRole("button", { name: "Save lesson" });
  await expect(saveLesson).toBeEnabled({ timeout: 60_000 }).catch(async (error) => {
    const id = await saveLesson.getAttribute("aria-describedby");
    throw new Error(`Save lesson disabled: ${id ? await page.locator(`[id="${id}"]`).textContent() : "(no reason)"} · ${String(error).slice(0, 60)}`);
  });
  await saveLesson.click();
  const lesson = page.getByRole("form", { name: "Save lesson" });
  await expect(lesson).toBeVisible();
  await lesson.getByRole("radio", { name: /observation/ }).check();
  await lesson.getByRole("textbox", { name: "lesson" }).fill(`QE-J08 ${NONCE}: the run's evidence is readable; no metric asserted.`);
  await lesson.getByRole("textbox", { name: "method" }).fill("read the Evidence Hub of the pinned run");
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation" }).click();
  const observationResponse = await observed;
  expect(observationResponse.status(), await observationResponse.text()).toBeLessThan(300);
  const observation = await observationResponse.json();
  const observationId = observation.record_id as string;
  await expect(page.locator("[data-lesson-saved]")).toBeVisible({ timeout: 30_000 });
  assertions.push(`Save lesson › observation → POST observations 2xx ${observationId} citing the card's receipts`);

  /* The assessment is the person's own record (S12-P10, A2 §9.8): Save lesson › assessment, citing the observation just recorded. */
  await memoryCard.getByRole("button", { name: "Save lesson" }).click();
  await lesson.getByRole("radio", { name: /^assessment/ }).check();
  await lesson.getByRole("textbox", { name: "hypothesis" }).fill("The edge survives out of sample.");
  await lesson.getByRole("textbox", { name: "rivals" }).fill("The in-sample fit is noise.");
  await lesson.getByRole("checkbox", { name: observationId, exact: true }).check();
  await lesson.getByRole("combobox", { name: "evidence status" }).selectOption("INCONCLUSIVE");
  await lesson.getByRole("textbox", { name: "reasoning" }).fill("One readable run is not support either way.");
  const assessed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/assessments"));
  await lesson.getByRole("button", { name: "Record assessment" }).click();
  const assessmentResponse = await assessed;
  expect(assessmentResponse.status(), await assessmentResponse.text()).toBeLessThan(300);
  const assessmentId = (await assessmentResponse.json()).record_id as string;
  await expect(page.locator("[data-lesson-saved]")).toContainText(`assessment recorded · ${assessmentId}`, { timeout: 30_000 });
  await expect(page.locator(`[data-record="${assessmentId}"][data-record-kind="ASSESSMENT"]`)).toBeVisible({ timeout: 30_000 });
  assertions.push(`Save lesson › assessment (typed by the person: hypothesis, rival, cited ${observationId}, INCONCLUSIVE, reasoning) → POST assessments 2xx ${assessmentId}; listed as its own ASSESSMENT record`);

  await memoryCard.getByRole("button", { name: "Save lesson" }).click();
  await lesson.getByRole("radio", { name: /decision draft/ }).check();
  await lesson.getByRole("combobox", { name: "kind" }).selectOption("CONTINUE");
  await lesson.getByRole("textbox", { name: "rationale" }).fill(`QE-J08 ${NONCE}: continue with a child version.`);
  const decided = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/decisions"));
  await lesson.getByRole("button", { name: "Record decision draft" }).click();
  const decisionResponse = await decided;
  expect(decisionResponse.status(), await decisionResponse.text()).toBeLessThan(300);
  const decision = await decisionResponse.json();
  const decisionId = decision.record_id as string;
  assertions.push(`Save lesson › decision draft CONTINUE → POST decisions 2xx ${decisionId} (PROPOSED)`);

  const record = page.locator(`[data-record='${decisionId}']`).first();
  await expect(record).toBeVisible({ timeout: 30_000 });
  await record.getByRole("button", { name: "Review decision" }).click();
  await page.waitForURL(new RegExp(`/next/${sessionId}`), { timeout: 30_000 });
  const decisionCard = page.locator(`[data-record='${decisionId}'][data-next-card='decision']`);
  await expect(decisionCard).toBeVisible({ timeout: 30_000 });
  const accepted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/decisions/${decisionId}/accept`));
  await decisionCard.locator("[data-control='accept']").click();
  expect((await accepted).status()).toBeLessThan(300);
  await expect(decisionCard.locator("[data-card-status]")).toHaveText("ACCEPTED", { timeout: 30_000 });
  const profile = await (await context.request.get(`${API}/profiles/${alphaId}`)).json();
  const profileText = JSON.stringify(profile);
  expect(profileText).toContain(observationId);
  expect(profileText).toContain(decisionId);
  expect(profileText).toContain(assessmentId);
  assertions.push(`Review decision → 06 decision card → Accept decision → ACCEPTED; the profile of ${alphaId} keeps the observation, the assessment and the decision as separate records`);

  /* Child of the registered source on 06: the session picks the workspace draft that registered the run's version (the source the person
     would pick on 02), then create, edit the version on 02, Check, Register. */
  /* A template draft takes its alpha id at registration, so the workspace list is walked by page (continuation), not filtered by alpha. */
  type Listed = { draft_id: string; origin: { kind: string }; registration: { alpha_version_id: string | null; locked?: boolean } };
  let source: Listed | undefined;
  let cursor: string | null = null;
  for (let page = 0; page < 20 && source === undefined; page += 1) {
    const listed = await (await context.request.get(`${API}/drafts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).json();
    /* A child whose bytes still equal its parent's also reads as registered under the parent's version; the source is not a child. Another
       template draft with the same bytes also lists the version (the registration is found by digest, DX-337) but did not register it: only the
       draft holding the DX-118 lock did (`registration.locked`, DX-338), and only that one reads `registered` on 06. Closing 6 (A4, DX-485)
       met two unlocked template drafts under the j03 version before the locked one and pinned the wrong draft. */
    source = (listed.items as Listed[]).find((item) => item.registration.alpha_version_id === parentVersion && item.registration.locked === true && item.origin.kind !== "REGISTERED_VERSION");
    cursor = listed.continuation ?? null;
    if (cursor === null) break;
  }
  expect(source, `the workspace draft that registered ${parentVersion}`).toBeTruthy();
  await patchContext(context, sessionId, { mode: "BUILD", pin: [{ ref_kind: "DRAFT", ref: source!.draft_id }] });
  await page.reload();
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible();
  const createChild = page.locator("[data-next-card='registered'] [data-control='create-next']");
  await expect(createChild).toBeEnabled({ timeout: 30_000 }).catch(async (error) => {
    const reason = await createChild.getAttribute("title");
    throw new Error(`create child not offered: ${reason ?? "(no title)"} · ${String(error).slice(0, 80)}`);
  });
  const childMade = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await createChild.click();
  const childResponse = await childMade;
  expect(childResponse.status(), await childResponse.text()).toBeLessThan(300);
  const child = await childResponse.json();
  expect(child.origin.kind).toBe("REGISTERED_VERSION");
  await expect(page.getByRole("status").filter({ hasText: `child draft ${child.draft_id}` })).toContainText(`from ${parentVersion} · no run · no evidence carried`, { timeout: 30_000 });
  /* The session now works on the child (the person's pick): its card carries the relation and inherits nothing. */
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "DRAFT", ref: source!.draft_id }], pin: [{ ref_kind: "DRAFT", ref: child.draft_id }] });
  await page.reload();
  await expect(page.locator("main")).toContainText(`derived_from_source ${parentVersion}`, { timeout: 30_000 });
  assertions.push(`06 on the registered source ${source!.draft_id} → Create next draft → POST drafts 2xx ${child.draft_id} origin REGISTERED_VERSION of ${child.origin.alpha_version_id ?? parentVersion}; no run or evidence inherited`);

  await page.goto(`${ROOT}/write/${sessionId}`);
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  const bytes = await editor.inputValue();
  const versionMatch = /"version":\s*"(\d+)\.(\d+)\.(\d+)"/.exec(bytes);
  expect(versionMatch, "the child bytes declare a version").toBeTruthy();
  /* A version and bytes of this pass only (an earlier pass may have registered "patch + 1" already). */
  const nextVersion = `${versionMatch![1]}.${Number(versionMatch![2]) + 1}.${Number.parseInt(NONCE, 36) % 100000}`;
  await editor.fill(`# QE-J08 ${NONCE} child of ${parentVersion}\n${bytes.replace(versionMatch![0], `"version": "${nextVersion}"`)}`);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled({ timeout: 20_000 });
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();

  await page.goto(`${ROOT}/next/${sessionId}`);
  /* Until its bytes differ a child reads as the parent's registered bytes; after the edit it is an unregistered child. */
  const childCard = page.locator("[data-next-card='child']");
  await expect(childCard).toContainText(`derived_from_source ${parentVersion}`, { timeout: 30_000 });
  await expect(childCard).toContainText("none claimed · the child inherits no run, evidence or claim");
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"));
  await childCard.locator("[data-control='check-candidate']").click();
  const checkBody = await (await checked).json();
  expect(checkBody.outcome).toBe("PASS");
  await expect(childCard.locator("[data-check-candidate]")).toContainText("PASS", { timeout: 30_000 });
  await childCard.locator("[data-control='card-register']").click();
  const dialog = page.getByRole("dialog", { name: new RegExp(`^Register`) });
  await expect(dialog).toBeVisible();
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/registrations"));
  await dialog.getByRole("button", { name: "Register DRAFT" }).click();
  const registration = await (await registered).json();
  expect(registration.alpha_version_id).toMatch(/^av_/);
  expect(registration.alpha_version_id).not.toBe(parentVersion);
  await expect(page.locator("[data-next-card='registered']")).toContainText(registration.alpha_version_id, { timeout: 30_000 });
  assertions.push(`child edited to ${nextVersion} on 02 → 06 Check PASS → Register DRAFT → ${registration.alpha_version_id} (parent ${parentVersion} unchanged)`);

  /* Return to origin, then Back / Forward: the return context lives in history state only, and navigating writes nothing. */
  const navStart = network.entries.length;
  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=evidence_hub&from_ref=${runId}`);
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await page.locator("[data-return-link]").click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  await expect(page.locator(".an-root")).toHaveCount(0);
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  await expect(page.locator("[data-return-link]")).toContainText("Evidence Hub");
  await page.goForward();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  assertions.push("Back to Evidence Hub → the run's Evidence Hub (AI Native unmounted); browser Back → 05 of the same session with the return link restored; Forward → Evidence Hub");
  expect(network.entries.slice(navStart).filter((e) => e.method !== "GET" && e.path.includes("/ai-native/"))).toHaveLength(0);

  writeReceipt({ test_id: "QE-J08-evidence-next-version",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 05 after the /enter resolver: the pinned RUN is the server's initial_context", "page.reload() on 06 after Accept and after Create next draft: decision and child draft read from the server"],
    expected_source_refs: ["POST observations / assessments / decisions responses", "alpha profile read (separate records)", "POST registration of the child (new alpha_version_id, parent unchanged)"],
    blocked_by: "Bobby · protected Research entry hooks (BR-09 / BR-86)", mapped_requirement_ids: ["QE-J08"], lane: "BROWSER_QUANTBT_REAL", status: "PASS",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    limitation: "Evidence Hub, Lineage, Alpha Import and Compare link into AI Native since S12-P29 (QE-P29-reverse-links); the Run Library does not (BR-09 / BR-86). The entries exercised here are 00 Discuss a run and the /enter resolver with an Evidence Hub origin and a session, loaded directly; the direct entry does not replace full navigation acceptance" });
  await context.close();
});
