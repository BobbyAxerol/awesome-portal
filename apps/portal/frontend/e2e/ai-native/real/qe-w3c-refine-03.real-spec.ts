/**
 * A3-W3C · screen 03 on a DATASET context with readable bars (A3 U-R5 / U-R6, DX-447, DX-456). Lane BROWSER_DOMAIN_REAL, scripted
 * TEST_ADAPTER (no model turn is read). Each click is the person's; each outcome is compared with the server's own read.
 *
 *  QF-03-14 · Test parity on the checkpoint card, with MARKET pinned and a target preview on the chart: one POST previews mode
 *             REFACTOR_PARITY (202) of the head against its parent, with the target preview's pins and window and the pinned binding;
 *             the parity preview runs to SUCCEEDED with an E2 receipt; the E2 parity card prints exactly GET previews/{id}'s preview id,
 *             compared and differing bars and verdict; a comment-only head differs on 0 bars; after a reload the card reads the same.
 *  QF-03-15 · Actions › Find counterexamples on 03, from the snapshot's analysis.find_counterexamples row: it reads the analysis the
 *             row names, posts its predicate negated on the same binding with counter_of_analysis_id, and the note prints the answer;
 *             GET analyses/{id} holds the same counts and range, and the same scan without a session answers the same events.
 *
 * The no-market-pin and no-episode-analysis refusals of both rows stay in QE-P19C-branch-check (before any pin).
 * Setup: the session, draft, revisions, the DATASET context and the target preview go through the person's path on 02 (QF-02-05 is
 * QE-W3C-preview-02); the episode scan QF-03-15 negates is an API call (02's form is QE-P19B-analysis-candle-kinds).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATASET = "crypto-binance-1m";
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE)
  .replace('"""Minimal valid imported alpha', `"""QE-W3C refine ${NONCE} · minimal valid imported alpha`)
  .replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "fixed", "value": 10},')
  .replace('"slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},', '"slow": {"kind": "fixed", "value": 40},')
  .replace('"gate": {"kind": "float_range", "low": 0.002, "high": 0.02, "step": 0.002},', '"gate": {"kind": "fixed", "value": 0.006},');

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };
type E2 = { scope: string; compared_bars: number; differing_bars: number };
type Preview = { preview_id: string; status: string; mode: string; spec: { pins: Record<string, unknown>; window: unknown; binding_ref: string }; e2: E2 | null; failure: { code: string } | null };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const pathOf = (url: string) => new URL(url).pathname;
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);

async function finished(context: BrowserContext, previewId: string): Promise<Preview> {
  let last: Preview | null = null;
  await expect.poll(async () => (last = await getJson<Preview>(context, `${API}/previews/${previewId}`)).status, { timeout: 10 * 60_000, intervals: [2_000] })
    .toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
  return last!;
}

async function openOn02(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** 02's Data context card: DATASET BTCUSDT 1h for one week; returns the MARKET pin. */
async function resolveOn02(page: Page, context: BrowserContext, sessionId: string): Promise<string> {
  const form = page.getByRole("form", { name: "Data context" });
  await expect(form).toBeVisible({ timeout: 60_000 });
  await form.locator("select").first().selectOption(`DATASET:${DATASET}`);
  await form.getByLabel(/^start/).fill(utc(START));
  await form.getByLabel(/^end/).fill(utc(END));
  const resolved = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/market-context/resolve"));
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  expect((await resolved).status()).toBe(201);
  await expect.poll(async () => ((await snapshotOf(context, sessionId)).context.pinned_refs as Ref[]).filter((ref) => ref.ref_kind === "MARKET").length, { timeout: 30_000 }).toBe(1);
  return ((await snapshotOf(context, sessionId)).context.pinned_refs as Ref[]).find((ref) => ref.ref_kind === "MARKET")!.ref;
}

test("QE-W3C-parity-03: Test parity on 03 with MARKET pinned posts REFACTOR_PARITY of the head against its parent, and the E2 card reads the server's receipt", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* Setup on 02: a draft whose head is a comment-only refactor of its parent, the DATASET context, and a target preview of the head. */
  const sessionId = await openOn02(page, `QE-W3C ${NONCE}: parity on dataset bars.`);
  const made = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts`);
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await made).json()).draft_id as string;
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  const save = async (text: string) => {
    await editor.fill(text);
    const button = page.getByRole("button", { name: "Save", exact: true });
    await expect(button).toBeEnabled({ timeout: 20_000 });
    const written = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts/${draftId}/revisions`);
    await button.click();
    const response = await written;
    expect(response.status(), await response.text()).toBeLessThan(300);
    /* Closing 3: the editor's base moves to the saved revision when the draft re-read lands (the owed read of F76 may follow an in-flight one);
       a second Save typed before that posts the old head and gets DRAFT_HEAD_CONFLICT (409, seq 2 current). `data-dirty` clears exactly when the
       buffer equals the new base, so wait for it before the next edit, as a person sees the editor settle. */
    await expect(page.locator("[data-source-editor][data-dirty]")).toHaveCount(0, { timeout: 60_000 });
    return (await response.json()).revision.revision_id as string;
  };
  const parent = await save(SOURCE);
  const binding = await resolveOn02(page, context, sessionId);
  const update = page.getByRole("group", { name: "Editor toolbar" }).getByRole("button", { name: "Update chart", exact: true });
  await expect(update).toBeEnabled({ timeout: 60_000 });
  const targetPosted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/previews`);
  await update.click();
  const targetResponse = await targetPosted;
  expect(targetResponse.status(), await targetResponse.text()).toBe(202);
  const target = await finished(context, ((await targetResponse.json()) as Preview).preview_id);
  expect(target.status, JSON.stringify(target.failure)).toBe("SUCCEEDED");
  /* Closing 3 rerun: the comment-only head is saved AFTER the parent's target preview, as a person refactors after looking at the chart. On the
     images of 1f39275e the server's one `preview.request` gate reads CHART_CURRENT when the chart shows the head's own target preview and 03 took
     that closed gate as "parity not offered" (fixed in RefineCandidate with a unit test: the chart the gate names is parity's precondition); this
     order exercises the stale-chart path and holds on both images. */
  const head = await save(`# QE-W3C ${NONCE}: a comment-only refactor\n${SOURCE}`);
  expect((await getJson(context, `${API}/drafts/${draftId}`)).head).toMatchObject({ revision_id: head, parent_revision_id: parent });
  assertions.push(`setup on 02 (the person's path): ${draftId} ${parent} → ${head} (comment only), DATASET ${DATASET} → MARKET ${binding}, Update chart → target preview ${target.preview_id} SUCCEEDED on ${head}`);

  /* QF-03-14 · Test parity. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const checkpoint = page.locator("[data-refine-card='checkpoint']");
  await expect(checkpoint).toContainText(head, { timeout: 60_000 });
  const parity = checkpoint.getByRole("button", { name: "Test parity", exact: true });
  await expect(parity).toBeEnabled({ timeout: 60_000 });
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/previews`);
  await parity.click();
  const response = await posted;
  const written = (await response.json()) as Preview;
  expect(response.status(), JSON.stringify(written).slice(0, 300)).toBe(202);
  const sent = response.request().postDataJSON() as Record<string, any>;
  expect(sent).toMatchObject({ draft_id: draftId, session_id: sessionId, mode: "REFACTOR_PARITY", target: { kind: "WORKSPACE_REVISION", revision_id: head }, baseline_revision_id: parent, binding_ref: binding });
  expect(sent.pins).toEqual(target.spec.pins);
  expect(sent.baseline_pins).toEqual(target.spec.pins);
  expect(sent.window).toEqual(target.spec.window);
  const result = await finished(context, written.preview_id);
  expect(result.status, JSON.stringify(result.failure)).toBe("SUCCEEDED");
  expect(result.mode).toBe("REFACTOR_PARITY");
  expect(result.e2, "the parity preview carries its E2 receipt").not.toBeNull();
  const e2 = result.e2!;
  expect(e2.compared_bars).toBeGreaterThan(0);
  expect(e2.differing_bars, "a comment-only head computes the same target notional bar for bar").toBe(0);
  const card = page.locator("[data-refine-card='parity']");
  const readCard = async () => {
    await expect(card).toBeVisible({ timeout: 120_000 });
    await expect(card.locator(".ah .t")).toHaveText(result.preview_id, { timeout: 120_000 });
    await expect(card.locator("[data-card-status]")).toHaveText(e2.differing_bars === 0 ? "PASS" : "DIFFERS");
    await expect(card).toContainText(`${e2.compared_bars} bars · target notional · ${e2.differing_bars} differ`);
    await expect(card).toContainText(e2.scope);
  };
  await readCard();
  assertions.push(`QF-03-14: Test parity on ${head} → POST previews 202 ${result.preview_id} {mode REFACTOR_PARITY, baseline ${parent}, binding ${binding}, the target preview's pins and window} → SUCCEEDED, E2 ${e2.scope}: ${e2.compared_bars} bars compared, ${e2.differing_bars} differ; the E2 parity card prints ${result.preview_id}, PASS and those counts = GET previews/${result.preview_id}`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  await readCard();
  const listed = ((await getJson(context, `${API}/drafts/${draftId}/previews?mode=REFACTOR_PARITY`)).items as { preview_id: string }[]).map((item) => item.preview_id);
  expect(listed).toContain(result.preview_id);
  persistence.push(`page.reload() of 03: the E2 parity card reads ${result.preview_id} PASS again; GET drafts/${draftId}/previews?mode=REFACTOR_PARITY lists it`);

  writeReceipt({
    test_id: "QE-W3C-parity-03",
    mapped_requirement_ids: ["QF-03-14"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/previews/{id} (mode, status, e2)`, `GET ${API}/drafts/{id}/previews?mode=REFACTOR_PARITY`, "POST previews request body", `GET ${API}/drafts/{id} (head, parent)`],
    limitation: "a comment-only head is the case parity must pass; a head that changes the target notional (DIFFERS with a first difference) is unit only (refine.test parityModel)",
  });
  await context.close();
});

test("QE-W3C-counterexamples-03: on 03, Actions › Find counterexamples negates the session's finished episode scan on the pinned DATASET context, equal to GET analyses", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const headers = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };

  const sessionId = await openOn02(page, `QE-W3C ${NONCE}: counterexamples on 03.`);
  const binding = await resolveOn02(page, context, sessionId);
  const predicate = { feature: "range_ratio", op: "<=", value: "0.008" };
  const scanned = await context.request.post(`${API}/market-context/${binding}/episodes`, { headers,
    data: { predicate, scan: { binding_ref: binding }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4, labels_allowed: true, session_id: sessionId, idempotency_key: `w3c-cx03-${NONCE}` } });
  expect(scanned.status(), await scanned.text()).toBeLessThan(300);
  const episodes = await scanned.json();
  assertions.push(`setup: 02 Data context › DATASET ${DATASET} → MARKET ${binding}; API episode scan range_ratio <= 0.008 of the session → ${episodes.analysis_id}, ${episodes.counts.eligible} events`);

  const serverRow = async () => ((await snapshotOf(context, sessionId)).available_actions as { action_id: string; enabled: boolean; target_ref: string | null }[]).find((row) => row.action_id === "analysis.find_counterexamples")!;
  await expect.poll(async () => (await serverRow()).enabled, { timeout: 30_000 }).toBe(true);
  expect((await serverRow()).target_ref).toBe(episodes.analysis_id);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const list = page.locator("[data-actions-popover]");
  await expect(list).toBeVisible();
  const row = list.getByRole("button", { name: "Find counterexamples", exact: true });
  await expect(row).toBeEnabled({ timeout: 30_000 });
  const read = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/analyses/${episodes.analysis_id}`);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/market-context/${binding}/episodes`);
  await row.click();
  expect((await read).status()).toBe(200);
  const response = await posted;
  const counter = await response.json();
  expect(response.status(), JSON.stringify(counter).slice(0, 300)).toBeLessThan(300);
  const sent = response.request().postDataJSON() as Record<string, any>;
  expect(sent).toMatchObject({ predicate: { ...predicate, op: ">" }, scan: { binding_ref: binding }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", session_id: sessionId, counter_of_analysis_id: episodes.analysis_id });
  await expect(page.locator("[data-counter-note]")).toHaveText(`counterexamples of ${episodes.analysis_id} · ${counter.analysis_id} · matched ${counter.counts.matched} · eligible ${counter.counts.eligible} · read it on 02 Write`, { timeout: 30_000 });

  const stored = await getJson(context, `${API}/analyses/${counter.analysis_id}`);
  expect(stored.status).toBe("SUCCEEDED");
  expect(stored.episode_set.counts).toEqual(counter.counts);
  expect(stored.episode_set.scanned_range).toEqual(counter.scanned_range);
  const { session_id: _session, idempotency_key: _key, counter_of_analysis_id: _of, ...plain } = sent;
  const againResponse = await context.request.post(`${API}/market-context/${binding}/episodes`, { headers, data: plain });
  expect(againResponse.status(), await againResponse.text()).toBeLessThan(300);
  const again = await againResponse.json();
  expect(again.analysis_id ?? null).toBeNull();
  expect(again.counts).toEqual(counter.counts);
  expect(again.events.map((event: { t_utc_ms: number; feature_value: string }) => [event.t_utc_ms, event.feature_value])).toEqual(counter.events.map((event: { t_utc_ms: number; feature_value: string }) => [event.t_utc_ms, event.feature_value]));
  const original = new Set((episodes.events as { t_utc_ms: number }[]).map((event) => event.t_utc_ms));
  expect((counter.events as { t_utc_ms: number }[]).some((event) => original.has(event.t_utc_ms)), "a bar matches the predicate or its negation, never both").toBe(false);
  assertions.push(`QF-03-15: 03 Actions › Find counterexamples (row target ${episodes.analysis_id}) → GET analyses/${episodes.analysis_id}, POST episodes op ">" counter_of ${episodes.analysis_id} → ${counter.analysis_id}; the note prints its id and counts; GET analyses/${counter.analysis_id} SUCCEEDED with counts ${JSON.stringify(counter.counts)} and the same range; the same scan without a session answers the same ${counter.events.length} events, none shared with the scan it negates`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const listed = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[]).map((item) => item.analysis_id);
  expect(listed).toEqual(expect.arrayContaining([episodes.analysis_id, counter.analysis_id]));
  expect((await serverRow()).target_ref).toBe(counter.analysis_id);
  persistence.push(`page.reload() of 03: GET analyses?session_id lists ${episodes.analysis_id} and ${counter.analysis_id}; the snapshot row names ${counter.analysis_id}`);

  writeReceipt({
    test_id: "QE-W3C-counterexamples-03",
    mapped_requirement_ids: ["QF-03-15"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /sessions/{id}/snapshot analysis.find_counterexamples row", `GET ${API}/analyses/{id} (episode_set)`, "the same scan without a session (POST episodes, not persisted)"],
    limitation: "setup through the API: the episode scan the row negates; the DATASET context is resolved by the person on 02",
  });
  await context.close();
});
