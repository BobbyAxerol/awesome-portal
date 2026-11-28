/**
 * QF-01-07 · the five Start entries of 01 (spec 01 §5, ACTION_TRACEABILITY 01-empty·11; S12-P24, finding F32). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 *  - `Start from template · SMA regime`, `Use template`, `Blank file`, `Start blank`: the click is one `POST /drafts` with the origin the entry names, and 02 opens on that draft;
 *    GET drafts/{id} and its head revision are compared with the editor, before and after a reload; cold and bound to a session.
 *  - a pinned draft would win the draft axis: the new draft takes the pin before 02 opens (GET snapshot).
 *  - `Open existing alpha`: a picker on 01 (no navigation, no write), its rows equal GET authoring/sources; a workspace draft opens as it is, a registered version opens a child draft.
 *
 * Replaces what QE-P19A-draft-entries asserted (nothing created on 01), which described the old behaviour.
 * Setup through the API (not under test): the session's older pinned draft; on a cell where no version was registered from a draft yet,
 * one template draft checked and registered (F92, A4 T_FIX: the picker's registered section used to rely on earlier specs of the run set);
 * the person's clicks are everything else.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_weight.py"), "utf8"); // A3-C (F10a, DX-449): the entries open sma-regime-example@1.1.0

/* F92: the bytes the setup registers when the cell has no version registered from a draft (the example template with unit notional, as QE-A4A / QE-P22A-readout). */
const EXAMPLE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const REG_VERSION = `1.63.${Number.parseInt(NONCE, 36) % 100000}`;

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Draft = { draft_id: string; origin: { kind: string; template_id?: string; alpha_version_id?: string }; head: { revision_id: string; source_digest: string }; registration: { state: string; alpha_version_id: string | null } };
type Entry = { alpha_id: string; alpha_version_id: string };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

const pathOf = (url: string) => new URL(url).pathname;
const isCreate = (r: Response) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts`;

/** The dock's Source tab holds the Start entries; the brief card holds the other two. */
async function entry(page: Page, name: string): Promise<Locator> {
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tablist", { name: "Dock" }).getByRole("tab", { name: "Source", exact: true }).click();
  const scope = name === "Use template" || name === "Start blank" ? page.locator("[data-brief-card]") : page.locator("#an-dock-panel");
  const button = scope.getByRole("button", { name, exact: true });
  await expect(button).toBeEnabled({ timeout: 60_000 });
  return button;
}

/** One click, one POST /drafts; the answer, and 02 open with the server's head bytes in the editor. */
async function clickCreates(page: Page, context: BrowserContext, button: Locator): Promise<{ draft: Draft; body: Record<string, unknown>; source: string }> {
  const created = page.waitForResponse(isCreate, { timeout: 30_000 });
  await button.click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const answered = (await response.json()) as Draft;
  const body = response.request().postDataJSON() as Record<string, unknown>;
  const draft = await getJson<Draft>(context, `${API}/drafts/${answered.draft_id}`);
  const head = await getJson<{ source_text: string }>(context, `${API}/drafts/${answered.draft_id}/revisions/${draft.head.revision_id}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("textarea[name='Source']")).toHaveValue(head.source_text, { timeout: 60_000 });
  return { draft, body, source: head.source_text };
}

test("QE-P22A-start-cold: with no session each entry creates the draft it names and 02 opens on it, after a reload too; the picker opens on 01 and carries its pick", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const posts = () => network.entries.filter((item) => item.method === "POST" && item.path === `${API}/drafts`).length;

  const CREATES = [
    { name: "Start from template · SMA regime", kind: "TEMPLATE" },
    { name: "Use template", kind: "TEMPLATE" },
    { name: "Blank file", kind: "BLANK" },
    { name: "Start blank", kind: "BLANK" },
  ] as const;
  const drafts: string[] = [];
  for (const control of CREATES) {
    await page.goto(`${ROOT}/start`);
    const before = posts();
    const { draft, body, source } = await clickCreates(page, context, await entry(page, control.name));
    expect(posts(), `${control.name}: one POST drafts`).toBe(before + 1);
    expect(pathOf(page.url())).toBe(`${ROOT}/write`);
    expect((body.origin as { kind: string }).kind).toBe(control.kind);
    expect(body.session_id, "a cold 01 has no session").toBeUndefined();
    expect(draft.origin.kind).toBe(control.kind);
    expect(draft.registration.state).toBe("NOT_REGISTERED");
    if (control.kind === "TEMPLATE") {
      expect(draft.origin.template_id).toContain("sma-regime-example");
      expect(source).toBe(TEMPLATE);
    } else {
      expect(source).toBe("");
    }
    await page.reload();
    await expect(page.locator("textarea[name='Source']")).toHaveValue(source, { timeout: 60_000 });
    expect(posts(), "the reload wrote nothing").toBe(before + 1);
    drafts.push(draft.draft_id);
    assertions.push(`no session · ${control.name} → one POST /drafts origin ${control.kind}, ${draft.draft_id}; 02 at /write with the editor equal to GET drafts/{id} head (${control.kind === "TEMPLATE" ? "the template file's bytes" : "empty"}), and again after page.reload()`);
  }
  expect(new Set(drafts).size, "each click made its own draft").toBe(CREATES.length);

  /* F92 (A4 T_FIX, closing 10 pre on c8d89c28): the picker's registered section needs a version this actor registered from a draft. On a
     cell where this spec runs first none exists, so the setup makes one through the API (not under test), as QE-P22A-readout does. */
  const listed = await getJson<{ drafts: { entries: Draft[] }; registered: { entries: Entry[] } }>(context, `${API}/authoring/sources`);
  if (!listed.registered.entries.some((item) => listed.drafts.entries.some((draft) => draft.registration.alpha_version_id === item.alpha_version_id))) {
    const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, idempotency_key: `p22a-reg-draft-${NONCE}` });
    const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, idempotency_key: `p22a-reg-save-${NONCE}`,
      source_text: unitWeight(EXAMPLE).replace('"version": "1.0.0"', `"version": "${REG_VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P22A ${NONCE} · minimal valid imported alpha`) });
    const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, idempotency_key: `p22a-reg-check-${NONCE}` });
    expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
    await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: `qe-p22a-start-${NONCE}`, idempotency_key: `p22a-reg-${NONCE}` });
    assertions.push(`setup (API, not under test; F92): no version registered from a draft on this cell yet → draft ${made.draft_id} checked and registered as qe-p22a-start-${NONCE} ${REG_VERSION}`);
  }

  /* Open existing alpha: a picker here, nothing written. */
  await page.goto(`${ROOT}/start`);
  const before = posts();
  const open = await entry(page, "Open existing alpha");
  /* The answer the page draws (other specs of this actor may add drafts between two reads). */
  const answered = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/authoring/sources`, { timeout: 30_000 });
  await open.click();
  const sources = (await (await answered).json()) as { drafts: { entries: Draft[] }; registered: { availability: string; entries: Entry[] } };
  expect(sources.drafts.entries.length, "the drafts made above are listed").toBeGreaterThan(0);
  expect(sources.registered.availability).toBe("AVAILABLE");
  /* A version with a draft behind it: a child needs the authoring registration, a version imported elsewhere has none. */
  const version = sources.registered.entries.find((item) => sources.drafts.entries.some((draft) => draft.registration.alpha_version_id === item.alpha_version_id));
  expect(version, "a registered version this actor registered from a draft").toBeTruthy();
  const picker = page.getByRole("group", { name: "Source picker" });
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await expect(open).toHaveAttribute("aria-expanded", "true");
  expect(pathOf(page.url())).toBe(`${ROOT}/start`);
  const draftRows = picker.locator("[data-picker-section='drafts'] button");
  await expect.poll(() => draftRows.count(), { timeout: 30_000 }).toBe(sources.drafts.entries.length);
  for (const [index, item] of sources.drafts.entries.entries()) await expect(draftRows.nth(index)).toContainText(item.draft_id);
  const registeredRows = picker.locator("[data-picker-section='registered'] button");
  await expect.poll(() => registeredRows.count()).toBe(sources.registered.entries.length);
  expect(posts(), "opening the picker writes nothing").toBe(before);
  assertions.push(`Open existing alpha opens the picker on 01 (aria-expanded, URL unchanged, no write): ${sources.drafts.entries.length} draft rows in the order of GET authoring/sources, ${sources.registered.entries.length} registered rows`);

  /* A workspace draft: opens as it is. */
  const picked = sources.drafts.entries[0]!;
  await draftRows.first().click();
  await page.waitForURL((url) => url.pathname === `${ROOT}/write`, { timeout: 30_000 });
  const pickedHead = await getJson<{ source_text: string }>(context, `${API}/drafts/${picked.draft_id}/revisions/${picked.head.revision_id}`);
  await expect(page.locator("textarea[name='Source']")).toHaveValue(pickedHead.source_text, { timeout: 60_000 });
  expect(posts(), "a picked draft is not copied").toBe(before);
  assertions.push(`picker › workspace draft ${picked.draft_id} → 02 with GET revision's bytes; no POST /drafts`);

  /* A registered version: a child draft through drafts.create. */
  await page.goto(`${ROOT}/start`);
  await (await entry(page, "Open existing alpha")).click();
  const row = page.getByRole("group", { name: "Source picker" }).locator("[data-picker-section='registered'] button", { hasText: version!.alpha_id }).first();
  await expect(row).toBeEnabled({ timeout: 30_000 });
  const child = await clickCreates(page, context, row);
  expect((child.body.origin as { kind: string; alpha_version_id: string })).toEqual({ kind: "REGISTERED_VERSION", alpha_version_id: expect.any(String) });
  expect(child.draft.origin.kind).toBe("REGISTERED_VERSION");
  expect(child.draft.origin.alpha_version_id).toBe((child.body.origin as { alpha_version_id: string }).alpha_version_id);
  assertions.push(`picker › registered ${version!.alpha_id} → POST /drafts origin REGISTERED_VERSION ${child.draft.origin.alpha_version_id}, child ${child.draft.draft_id} on 02 with its head bytes`);

  writeReceipt({
    test_id: "QE-P22A-start-cold", mapped_requirement_ids: ["QF-01-07", "F92"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on 02 after each create: the editor equals GET drafts/{id} head again", "GET drafts/{id} origin"],
    expected_source_refs: ["the POST /drafts answer", "GET drafts/{id}", "GET drafts/{id}/revisions/{rev}", "GET authoring/sources", "packages/contracts/ai-native/templates/sma_regime_weight.py"],
    limitation: "a cold 01 has no session, so a pick cannot be context.update: a draft opens on 02 by id in history state, a registered version opens a child draft (02's picker rule); ACTION_TRACEABILITY's context.update is the bound test",
  });
  await context.close();
});

test("QE-P22A-start-bound: with a session the create carries it, a pinned draft gives way to the new one, and a picked draft is pinned through context.update", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P22A entries ${NONCE}: a session.`);
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const draftPins = async () => ((await snapshot()).context.pinned_refs as Ref[]).filter((ref) => ref.ref_kind === "DRAFT").map((ref) => ref.ref);
  const start = () => page.goto(`${ROOT}/s/${sessionId}`);

  /* No pin yet: the new draft is the axis, and A3-I (DX-455) pins it as the session's DRAFT, a first draft included. */
  await start();
  const first = await clickCreates(page, context, await entry(page, "Start from template · SMA regime"));
  expect(first.body.session_id).toBe(sessionId);
  await page.waitForURL((url) => url.pathname === `${ROOT}/write/${sessionId}`, { timeout: 30_000 });
  await expect.poll(async () => (await snapshot()).axes.draft?.draft_id ?? null, { timeout: 30_000 }).toBe(first.draft.draft_id);
  await expect.poll(draftPins, { timeout: 30_000 }).toEqual([first.draft.draft_id]);
  assertions.push(`session ${sessionId} · Start from template → POST /drafts with session_id, ${first.draft.draft_id}; GET snapshot axes.draft is that draft and the session pins it alone (A3-I)`);

  /* A pinned draft (setup) would win: the new one takes the pin before 02 opens. */
  const older = await postJson(context, "/drafts", { origin: { kind: "BLANK" }, session_id: sessionId, idempotency_key: `p22a-older-${NONCE}` });
  const held = await snapshot();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: held.context.revision, pin: [{ ref_kind: "DRAFT", ref: older.draft_id }], unpin: [{ ref_kind: "DRAFT", ref: first.draft.draft_id }] } }); // A3-I: the first draft is pinned now
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await start();
  await expect.poll(draftPins).toEqual([older.draft_id]);
  const second = await clickCreates(page, context, await entry(page, "Blank file"));
  await expect.poll(draftPins, { timeout: 30_000 }).toEqual([second.draft.draft_id]);
  await expect.poll(async () => (await snapshot()).axes.draft?.draft_id ?? null, { timeout: 30_000 }).toBe(second.draft.draft_id);
  assertions.push(`setup (API, not under test): ${older.draft_id} pinned; Blank file → ${second.draft.draft_id}, GET snapshot pins that draft alone and its axis names it`);

  /* The picker with a session: the pick is a context revision. */
  await start();
  await expect.poll(draftPins).toEqual([second.draft.draft_id]);
  const revision = (await snapshot()).context.revision as number;
  await (await entry(page, "Open existing alpha")).click();
  const row = page.getByRole("group", { name: "Source picker" }).locator("[data-picker-section='drafts'] button", { hasText: first.draft.draft_id });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`, { timeout: 30_000 });
  await row.click();
  expect((await patched).status()).toBeLessThan(300);
  await page.waitForURL((url) => url.pathname === `${ROOT}/write/${sessionId}`, { timeout: 30_000 });
  await expect.poll(draftPins, { timeout: 30_000 }).toEqual([first.draft.draft_id]);
  expect((await snapshot()).context.revision).toBeGreaterThan(revision);
  await expect(page.locator("textarea[name='Source']")).toHaveValue(first.source, { timeout: 60_000 });
  await page.reload();
  await expect(page.locator("textarea[name='Source']")).toHaveValue(first.source, { timeout: 60_000 });
  assertions.push(`Open existing alpha › ${first.draft.draft_id} → PATCH context (revision moved from ${revision}), GET snapshot pins that draft alone, 02 shows its bytes, also after page.reload()`);

  writeReceipt({
    test_id: "QE-P22A-start-bound", mapped_requirement_ids: ["QF-01-07"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["GET snapshot context.pinned_refs and axes.draft after each step", "page.reload() on 02"],
    expected_source_refs: ["GET sessions/{id}/snapshot", "GET drafts/{id}", "GET drafts/{id}/revisions/{rev}"],
    limitation: "the older pinned draft is setup through the API; the brief card's two entries run in QE-P22A-start-cold, they share one hook with the dock's two",
  });
  await context.close();
});
