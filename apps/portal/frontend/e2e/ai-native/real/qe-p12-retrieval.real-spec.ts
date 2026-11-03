/**
 * S12-P12 · p12a · QE-T063 "Failed runs, contrary evidence, prior decisions retrieved" (A2 §17.6, lanes D+Q) on the
 * cell. Lane BROWSER_QUANTBT_REAL (one real probe run of a new alpha is made; its evidence is cited).
 *
 * P11 proved the failed-run half (`qe-w4-read-results-series.real-spec.ts`). This spec covers the other two halves for
 * one new alpha:
 *  1. Prior session: the person approves one probe on 04 (the run the records cite), then on 05 records, through
 *     `Save lesson`, a sourced observation (a PRESENT dock value, Hub-checked by the server), an assessment that
 *     CONTRADICTS the hypothesis in scope citing it (contrary evidence), a later INCONCLUSIVE assessment of the same
 *     hypothesis (it stays open, so the reasoning pipeline packs it), and a DEPRIORITIZE decision draft the person
 *     accepts on 06 (prior decision).
 *  2. New session on the same alpha: 05 shows the prior records with their ids (the profile read); the agent's reads:
 *     - `scenario:read_context` (session context + lineage): it reads no profile (recorded, the reads it makes listed);
 *     - `scenario:read_more` → `profiles.read`: a REAL receipt card bound to the alpha and the profile revision the
 *       accepted decision created; the tool's own summary (Activity read) counts the records the server's profile read
 *       lists, with present values;
 *     - on 02 (an ANALYSIS task) `scenario:diagnose` → `research.diagnose`: a REAL receipt card at the same revision;
 *       its summary counts one hypothesis pack, the server's open hypothesis whose sources hold the contradicting
 *       assessment; a new exposure row names the profile read.
 *     After a reload the receipt cards are drawn again from Activity.
 *
 * A3-H (C1, A3 §8.5): the READ_RECEIPT now carries `record_refs`: the profile card lists every record id of GET /profiles
 * (delivery BODY), the diagnose card the ids it cites (ID_ONLY, the contradicting assessment among them), and a record id
 * opens 05 of this session with that record in focus (05 re-reads the profile with the reader's access). Before A3-H
 * this was the reported gap "which record ids the agent's reads returned".
 *
 * Setup through the API (not under test, A2 §11.3): one template draft registered as a DRAFT version of the new alpha,
 * the probe experiment and the pins (the adapter reads pinned refs only).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.21.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p12r-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* The QE-J04 windows (its probe published PRESENT max drawdown and trade count on the cell). */
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const HYPOTHESIS = `QE-P12 ${NONCE}: the SMA regime edge holds out of sample.`;

test.setTimeout(50 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Profile = {
  profile_revision: string | null;
  observations: { record_id: string; value: { state: string } | null; check?: { method: string } | null }[];
  assessments: { record_id: string; evidence_status: string; hypothesis: string }[];
  decisions: { record_id: string; decision: string; state: string; profile_revision: string | null }[];
  open_hypotheses?: { hypothesis_id: string; evidence_status: string; sources: { assessment_ids: string[]; observation_ids: string[] } }[];
};
type ActivityEvent = { sequence: number; type: string; payload: { name?: string; outcome?: string; summary?: string | null; failure_code?: string | null; card?: { kind: string; ref?: { alpha_id?: string; revision?: string }; record_refs?: { items?: unknown[] } } } }; // A3-H (C1): record_refs

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function startSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 180_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

/** Every Activity event of the session after `after` (the read the page itself makes on reload). */
async function activity(context: BrowserContext, sessionId: string, after = 0): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = [];
  let cursor = after;
  for (let page = 0; page < 20; page += 1) {
    const body = await (await context.request.get(`${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`)).json();
    out.push(...((body.items ?? []) as ActivityEvent[]));
    if (!body.has_more || body.next_after_seq === null) break;
    cursor = body.next_after_seq as number;
  }
  return out;
}

const completedTools = (events: ActivityEvent[]) => events.filter((event) => event.type === "tool.call.completed");
const toolLine = (events: ActivityEvent[]) => completedTools(events).map((event) => `${event.payload.name} ${event.payload.outcome}${event.payload.failure_code ? ` ${event.payload.failure_code}` : ""}`).join("; ");

async function exposures(context: BrowserContext, sessionId: string): Promise<{ exposure_id: string; operation_id: string; group: string; ref: Record<string, string>; policy: string }[]> {
  return ((await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json()).items ?? []) as { exposure_id: string; operation_id: string; group: string; ref: Record<string, string>; policy: string }[];
}

const getProfile = async (context: BrowserContext): Promise<Profile> => (await context.request.get(`${API}/profiles/${ALPHA_ID}`)).json();

test("QE-P12-retrieval-prior-evidence: a new session's agent reads retrieve the alpha's prior decision and contrary assessment at the server's profile revision", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* ---------------------------------------------------------------- 1 · prior session: the run and the records */
  const prior = await startSession(page, `QE-P12 ${NONCE}: prior session on a new alpha.`);
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: prior, idempotency_key: `p12r-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P12 ${NONCE} · minimal valid imported alpha`), idempotency_key: `p12r-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: prior, idempotency_key: `p12r-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p12r-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  const versionId = (await registration.json()).alpha_version_id as string;
  const probe = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: prior, question: `QE-P12 ${NONCE}: does the edge hold out of sample?`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: versionId, digest: validation.source_digest }, data: DATA, windows: WINDOWS, random_seed: 42,
      baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.004" } } }, idempotency_key: `p12r-probe-${NONCE}` } });
  expect(probe.status(), await probe.text()).toBeLessThan(300);
  const experimentId = (await probe.json()).experiment.experiment_id as string;
  await patchContext(context, prior, { pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] });
  assertions.push(`setup (API, not under test): ${prior}; DRAFT ${versionId} of ${ALPHA_ID}; probe ${experimentId} pinned`);

  await page.goto(`${ROOT}/verify/${prior}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  /* A probe deferred by pacing behind another spec's run of this actor is not sent by itself (DX-171): the person presses
     Retry dispatch once that run has ended. Not under test here (QE-P12-pacing-reason owns it); counted in the receipt. */
  const retry = page.getByRole("button", { name: "Retry dispatch" });
  let retries = 0;
  const until = Date.now() + 15 * 60_000;
  while (!/^rrun_[0-9a-f]{32}$/.test(((await runCell.textContent().catch(() => "")) ?? "").trim()) && Date.now() < until) {
    if (await retry.isEnabled().catch(() => false)) { await page.waitForTimeout(20_000); await retry.click().catch(() => undefined); retries += 1; }
    await page.waitForTimeout(5_000);
  }
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 30_000 });
  const runId = (await runCell.textContent())!.trim();
  if (retries > 0) assertions.push(`setup (not under test): the probe waited on pacing behind another run of this actor; Retry dispatch pressed ${retries} time(s)`);
  await expect.poll(async () => (await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json()).current?.effective_status ?? "", { timeout: 20 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  assertions.push(`04 Approve & run → ${runId} admitted and COMPLETED (research progress)`);

  /* The person's records on 05 (setup pins the run and the alpha; the agent's run-scoped reads give the receipts a lesson cites). */
  await patchContext(context, prior, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: ALPHA_ID }] });
  await page.goto(`${ROOT}/read-results/${prior}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 300_000 });
  await settled(context, prior);
  const memoryCard = page.locator("[data-memory-readout]").first();
  const saveLesson = memoryCard.getByRole("button", { name: "Save lesson" });
  await expect(saveLesson).toBeEnabled({ timeout: 60_000 });
  const lesson = page.getByRole("form", { name: "Save lesson" });

  /* Observation with a PRESENT dock value (the person picks the value; the server re-checks it against the Hub). */
  await saveLesson.click();
  await lesson.getByRole("radio", { name: /observation/ }).check();
  await lesson.getByRole("textbox", { name: "lesson" }).fill(`QE-P12 ${NONCE}: the probe's evidence value as published; it does not show an out-of-sample edge.`);
  await lesson.getByRole("textbox", { name: "method" }).fill("read from the 05 QuantBT Results dock of the pinned run");
  const valueSelect = lesson.getByRole("combobox", { name: "value" });
  const options = await valueSelect.locator("option").allTextContents();
  const present = options.find((text) => /TRADE_COUNT|trade/i.test(text) && text.includes("PRESENT ·")) ?? options.find((text) => text.includes("PRESENT ·"));
  expect(present, `a PRESENT value offered by the dock (options: ${options.join(" | ")})`).toBeTruthy();
  await valueSelect.selectOption({ label: present! });
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation" }).click();
  const observedResponse = await observed;
  expect(observedResponse.status(), await observedResponse.text()).toBeLessThan(300);
  const observation = await observedResponse.json();
  const observationId = observation.record_id as string;
  expect(observation.value?.state).toBe("PRESENT");
  await expect(page.locator("[data-lesson-saved]")).toBeVisible({ timeout: 30_000 });
  assertions.push(`Save lesson › observation with the value "${present}" → POST observations ${observedResponse.status()} ${observationId} (value PRESENT, check ${observation.check?.method ?? "not returned"})`);

  /* Contrary evidence: the person's assessment CONTRADICTED_IN_SCOPE citing that observation. */
  const assess = async (status: string, reasoning: string): Promise<string> => {
    await saveLesson.click();
    await lesson.getByRole("radio", { name: /^assessment/ }).check();
    await lesson.getByRole("textbox", { name: "hypothesis" }).fill(HYPOTHESIS);
    await lesson.getByRole("textbox", { name: "rivals" }).fill("The in-sample fit is noise.");
    await lesson.getByRole("checkbox", { name: observationId, exact: true }).check();
    await lesson.getByRole("combobox", { name: "evidence status" }).selectOption(status);
    await lesson.getByRole("textbox", { name: "reasoning" }).fill(reasoning);
    const assessed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/assessments"));
    await lesson.getByRole("button", { name: "Record assessment" }).click();
    const response = await assessed;
    expect(response.status(), await response.text()).toBeLessThan(300);
    const id = (await response.json()).record_id as string;
    await expect(page.locator("[data-lesson-saved]")).toContainText(`assessment recorded · ${id}`, { timeout: 30_000 });
    return id;
  };
  const contrary = await assess("CONTRADICTED_IN_SCOPE", "The cited out-of-sample value does not show the edge.");
  const reopened = await assess("INCONCLUSIVE", "One probe window is not enough; the hypothesis stays open.");
  assertions.push(`Save lesson › assessment CONTRADICTED_IN_SCOPE citing ${observationId} → ${contrary} (contrary evidence); a later INCONCLUSIVE assessment of the same hypothesis → ${reopened}`);

  /* Prior decision: DEPRIORITIZE drafted on 05, accepted by the person on 06. */
  await saveLesson.click();
  await lesson.getByRole("radio", { name: /decision draft/ }).check();
  await lesson.getByRole("combobox", { name: "kind" }).selectOption("DEPRIORITIZE");
  await lesson.getByRole("textbox", { name: "rationale" }).fill(`QE-P12 ${NONCE}: the out-of-sample evidence contradicts the edge; deprioritise.`);
  const decided = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/decisions"));
  await lesson.getByRole("button", { name: "Record decision draft" }).click();
  const decidedResponse = await decided;
  expect(decidedResponse.status(), await decidedResponse.text()).toBeLessThan(300);
  const decisionId = (await decidedResponse.json()).record_id as string;
  const record = page.locator(`[data-record='${decisionId}']`).first();
  await expect(record).toBeVisible({ timeout: 30_000 });
  await record.getByRole("button", { name: "Review decision" }).click();
  await page.waitForURL(new RegExp(`/next/${prior}`), { timeout: 30_000 });
  const decisionCard = page.locator(`[data-record='${decisionId}'][data-next-card='decision']`);
  await expect(decisionCard).toBeVisible({ timeout: 30_000 });
  const accepted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/decisions/${decisionId}/accept`));
  await decisionCard.locator("[data-control='accept']").click();
  expect((await accepted).status()).toBeLessThan(300);
  await expect(decisionCard.locator("[data-card-status]")).toHaveText("ACCEPTED", { timeout: 30_000 });

  const profile = await getProfile(context);
  const decision = profile.decisions.find((row) => row.record_id === decisionId);
  expect(decision?.state).toBe("ACCEPTED");
  expect(profile.profile_revision).not.toBeNull();
  expect(decision?.profile_revision).toBe(profile.profile_revision);
  expect(profile.assessments.find((row) => row.record_id === contrary)?.evidence_status).toBe("CONTRADICTED_IN_SCOPE");
  const open = (profile.open_hypotheses ?? []).find((row) => row.hypothesis_id === reopened);
  expect(open, `open hypothesis ${reopened} in the profile read`).toBeTruthy();
  expect(open!.sources.assessment_ids).toContain(contrary);
  const recordCount = profile.observations.length + profile.assessments.length + profile.decisions.length;
  assertions.push(`Save lesson › decision draft DEPRIORITIZE → ${decisionId} → 06 Accept → ACCEPTED at profile revision ${profile.profile_revision}; GET /profiles/${ALPHA_ID}: ${profile.observations.length} observation(s), ${profile.assessments.length} assessment(s), ${profile.decisions.length} decision(s); open hypothesis ${reopened} sources ${open!.sources.assessment_ids.join(", ")} (holds the contradicting ${contrary})`);

  /* ---------------------------------------------------------------- 2 · a new session on the same alpha */
  const fresh = await startSession(page, `QE-P12 ${NONCE}: new session on ${ALPHA_ID}.`);
  await patchContext(context, fresh, { pin: [{ ref_kind: "ALPHA", ref: ALPHA_ID }] });
  await settled(context, fresh);
  assertions.push(`setup (API, not under test): new session ${fresh} pins ALPHA ${ALPHA_ID} only`);

  await page.goto(`${ROOT}/read-results/${fresh}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  for (const [id, kind] of [[decisionId, "DECISION"], [contrary, "ASSESSMENT"], [reopened, "ASSESSMENT"], [observationId, "OBSERVATION"]] as const) {
    await expect(page.locator(`[data-record='${id}'][data-record-kind='${kind}']`).first()).toBeVisible({ timeout: 60_000 });
  }
  await expect(page.locator(`[data-record='${decisionId}'][data-record-kind='DECISION']`).first()).toContainText("ACCEPTED");
  await expect(page.locator(`[data-record='${contrary}'][data-record-kind='ASSESSMENT']`).first()).toContainText("CONTRADICTED_IN_SCOPE");
  assertions.push(`05 of ${fresh}: the profile records are drawn with their ids — ${decisionId} DECISION ACCEPTED, ${contrary} ASSESSMENT CONTRADICTED_IN_SCOPE, ${reopened} ASSESSMENT, ${observationId} OBSERVATION (= GET /profiles/${ALPHA_ID})`);

  /* 2a · The agent's context read (read_context): what it reads; it never calls profiles.read. */
  let cursor = (await (await context.request.get(`${API}/sessions/${fresh}/snapshot`)).json()).event_cursor as number;
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 300_000 });
  await settled(context, fresh);
  const contextEvents = await activity(context, fresh, cursor);
  const contextProfileReads = completedTools(contextEvents).filter((event) => event.payload.card?.ref?.alpha_id === ALPHA_ID && event.payload.name === "profiles.read");
  expect(contextProfileReads).toHaveLength(0);
  assertions.push(`scenario:read_context in ${fresh} (only ALPHA pinned) → ${toolLine(contextEvents)}: no profiles.read; the profile records are not among what read_context retrieves (gap, reported)`);

  /* 2b · read_more: profiles.read → REAL receipt at the server's profile revision; the tool summary counts the server's records. */
  cursor = (await (await context.request.get(`${API}/sessions/${fresh}/snapshot`)).json()).event_cursor as number;
  const exposuresBefore = new Set((await exposures(context, fresh)).map((row) => row.exposure_id));
  await send(page, "scenario:read_more");
  await expect(page.locator("main")).toContainText("I read the pinned refs page by page.", { timeout: 300_000 });
  await settled(context, fresh);
  const moreEvents = await activity(context, fresh, cursor);
  const profileRead = completedTools(moreEvents).find((event) => event.payload.name === "profiles.read");
  expect(profileRead?.payload.outcome, toolLine(moreEvents)).toBe("SUCCEEDED");
  expect(profileRead!.payload.card?.ref).toEqual({ alpha_id: ALPHA_ID, revision: profile.profile_revision });
  const now = await getProfile(context);
  expect(now.profile_revision).toBe(profile.profile_revision);
  const nowCount = now.observations.length + now.assessments.length + now.decisions.length;
  expect(profileRead!.payload.summary).toBe(`Read the profile of ${ALPHA_ID} (${nowCount} record(s), with present values)`);
  const profileCard = page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ has: page.locator(".t[title^='profiles.read']") }).last();
  await expect(profileCard).toBeVisible({ timeout: 60_000 });
  await expect(profileCard).toContainText(ALPHA_ID);
  await expect(profileCard).toContainText(profile.profile_revision!);
  await expect(profileCard).toContainText("aiNativeProfileGetV1");
  // A3-H (C1): the ids the agent was given, on the card, equal the records of GET /profiles.
  const recordIds = [...now.observations, ...now.assessments, ...now.decisions].map((row: { record_id: string }) => row.record_id).sort();
  expect(((profileRead!.payload.card?.record_refs?.items ?? []) as Array<{ record_id: string; delivery: string }>).map((item) => `${item.record_id}:${item.delivery}`).sort())
    .toEqual(recordIds.map((id) => `${id}:BODY`));
  await expect(profileCard.locator("[data-receipt-records]")).toContainText(`${recordIds.length} read`);
  await profileCard.locator(".an-receipt-records summary").click();
  for (const id of recordIds) await expect(profileCard.locator(`[data-receipt-record='${id}'][data-delivery='BODY']`)).toBeVisible();
  assertions.push(`A3-H C1: the profiles.read card lists ${recordIds.length} record ids = GET /profiles (${recordIds.join(", ")}), delivery BODY, coverage "${(await profileCard.locator("[data-receipt-coverage]").textContent())?.trim()}"`);
  const cardText = ((await profileCard.textContent()) ?? "").replace(/\s+/g, " ");
  assertions.push(`scenario:read_more → ${toolLine(moreEvents)}; profiles.read receipt card REAL "${cardText.slice(0, 200)}" = alpha ${ALPHA_ID} at revision ${profile.profile_revision} (the revision the accepted ${decisionId} created); its Activity summary "${profileRead!.payload.summary}" = ${nowCount} records in GET /profiles (${recordCount} after the prior session)`);

  /* 2c · 02 (ANALYSIS task): research.diagnose packs the open hypothesis whose sources hold the contradicting assessment. */
  await page.goto(`${ROOT}/write/${fresh}`);
  cursor = (await (await context.request.get(`${API}/sessions/${fresh}/snapshot`)).json()).event_cursor as number;
  await send(page, "scenario:diagnose");
  await expect(page.locator("main")).toContainText("A diagnosis plan is a reading, not a recorded finding.", { timeout: 300_000 });
  await settled(context, fresh);
  const diagnoseEvents = await activity(context, fresh, cursor);
  const diagnosed = completedTools(diagnoseEvents).find((event) => event.payload.name === "research.diagnose");
  expect(diagnosed?.payload.outcome, toolLine(diagnoseEvents)).toBe("SUCCEEDED");
  expect(diagnosed!.payload.card?.ref).toEqual({ alpha_id: ALPHA_ID, revision: profile.profile_revision });
  const openCount = Math.min((now.open_hypotheses ?? []).length, 8);
  expect(diagnosed!.payload.summary ?? "").toMatch(new RegExp(`^Planned DISCRIMINATING_NEXT_TEST for ${ALPHA_ID.replace(/[-]/g, "\\-")}: \\d+ retrieval steps, ${openCount} hypothesis pack\\(s\\); nothing recorded$`));
  const diagnoseCard = page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ has: page.locator(".t[title^='research.diagnose']") }).last();
  await expect(diagnoseCard).toBeVisible({ timeout: 60_000 });
  await expect(diagnoseCard).toContainText(profile.profile_revision!);
  // A3-H (C1): the diagnose card names the ids its document cites (never a body): the open hypothesis and the observation its
  // group cites (the contradicting assessment shares that observation); the observation's link opens 05 with it in focus.
  const cited = ((diagnosed!.payload.card?.record_refs?.items ?? []) as Array<{ record_id: string; delivery: string }>);
  expect(cited.every((item) => item.delivery === "ID_ONLY")).toBe(true);
  expect(cited.map((item) => item.record_id)).toEqual(expect.arrayContaining([open!.hypothesis_id, observationId]));
  await diagnoseCard.locator(".an-receipt-records summary").click();
  await diagnoseCard.getByRole("link", { name: `open ${observationId} in Read results` }).click();
  await page.waitForURL(new RegExp(`/read-results/${fresh}$`), { timeout: 60_000 });
  await expect(page.locator(`[data-record='${observationId}'][data-focused]`).first()).toBeVisible({ timeout: 60_000 });
  assertions.push(`A3-H C1: the research.diagnose card cites ${cited.length} ids (ID_ONLY) including ${open!.hypothesis_id} and ${observationId}; its open › link opened 05 of ${fresh} with ${observationId} in focus`);
  await page.goto(`${ROOT}/write/${fresh}`);
  const newExposures = (await exposures(context, fresh)).filter((row) => !exposuresBefore.has(row.exposure_id) && row.group === "workspace_profile" && row.ref.alpha_id === ALPHA_ID);
  expect(newExposures.length).toBeGreaterThanOrEqual(2);
  assertions.push(`02 scenario:diagnose (ANALYSIS) → ${toolLine(diagnoseEvents)}; research.diagnose receipt card REAL at ${profile.profile_revision}; summary "${diagnosed!.payload.summary}" = ${openCount} open hypothesis in GET /profiles (${reopened}, sources ${open!.sources.assessment_ids.join(", ")}); ${newExposures.length} new workspace_profile exposure rows name ${ALPHA_ID} (${newExposures.map((row) => `${row.operation_id} ${row.ref.revision ?? "no revision"} ${row.policy}`).join(", ")})`);

  /* 2d · Reload: the receipt cards are drawn again from Activity. */
  await page.reload();
  await expect(page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ has: page.locator(".t[title^='research.diagnose']") }).last()).toContainText(profile.profile_revision!, { timeout: 60_000 });
  await page.goto(`${ROOT}/read-results/${fresh}`);
  await expect(page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ has: page.locator(".t[title^='profiles.read']") }).last()).toContainText(profile.profile_revision!, { timeout: 60_000 });
  await expect(page.locator(`[data-record='${contrary}'][data-record-kind='ASSESSMENT']`).first()).toBeVisible({ timeout: 60_000 });
  assertions.push("after page.reload() of 02 and reopening 05: the diagnose and profile receipt cards are drawn again at the same revision; the contradicting assessment is still listed");

  writeReceipt({
    test_id: "QE-P12-retrieval-prior-evidence",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T063"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["GET /profiles/{alpha} after the prior session (records, decision ACCEPTED at the profile revision, open hypothesis sources)", "a new session's 05 reads the prior records", "page.reload() of 02 and reopening 05: receipt cards drawn from Activity"],
    expected_source_refs: ["GET /ai-native/profiles/{alpha} (profile_revision, observations / assessments / decisions, open_hypotheses)", "GET /ai-native/sessions/{id}/activity (tool.call.completed name, outcome, summary, card ref)", "GET /ai-native/sessions/{id}/exposures (workspace_profile rows)"],
    limitation: "setup through the API (not under test): the registered DRAFT version, the probe experiment and the pins; the agent is the scripted TEST_ADAPTER (read_context / read_more / diagnose); A3-H: the record ids are on the receipt cards (record_refs); before A3-H which record ids the agent's profile and diagnose reads returned was not shown by any screen or person-readable read (the receipt names alpha + profile revision, the tool summary counts) — that half stays a gap; read_context itself reads no profile",
  });
  await context.close();
});
