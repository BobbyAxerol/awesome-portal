/**
 * 06 source strand on the cell (A2 §9.8, spec 06 §5). Lane BROWSER_DOMAIN_REAL (no run is made; drafts, registrations and prepared experiments are).
 *
 *  QF-06-05 · the dock's Lineage and Diff tabs and `Open diff` on the child card: the research relation apart from the registry lifecycle, against
 *             GET profiles/{alpha}/lineage and GET drafts/{id}/revisions, after a reload.
 *  QF-06-04 · `Prepare next experiment`, both controls (header CTA and registered card): each prepares on the child's registered version and opens
 *             04 on that experiment.
 *  QF-06-15 · composer Actions: `Test this claim`, `Send to full verification` (New Run bound to the version), `Keep this, try another direction`.
 *
 * Setup through the API (not under test): parent and child bytes, their registration, the pins and the mode. Every step named above is a click.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.40.${Number.parseInt(NONCE, 36) % 100000}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/* As QE-J06: the template's contract and parameters with a rule that is always exposed, so a run has trades. Illustrative test bytes, not an alpha. */
const ALTERNATING = [
  "    known = close[:-1]",
  "    if len(known) <= fast or fast < 1:",
  "        return {\"schema_version\": \"research.imported-signal-notional-output.v1\", \"signal_notional\": 0.0}",
  "    target = notional if known[-1] >= known[-1 - fast] else -notional",
  "    if slow < 1 or gate < 0:",
  "        target = 0.0",
  "    return {\"schema_version\": \"research.imported-signal-notional-output.v1\", \"signal_notional\": target}",
].join("\n");
function sourceBytes(version: string, tag: string): string {
  const weighted = unitWeight(TEMPLATE);
  const head = weighted.slice(0, weighted.indexOf("    known = close[:-1]"));
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P19D ${tag} ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}

test.setTimeout(40 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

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

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[]; mode?: "ASK" | "BUILD" }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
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

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

/** Setup (API, not under test): one registered DRAFT version of a new alpha, its draft in this session. */
async function registerVersion(context: BrowserContext, sessionId: string, alphaId: string, version: string, tag: string) {
  const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `${tag}-draft-${NONCE}` });
  const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(version, tag), idempotency_key: `${tag}-save-${NONCE}` });
  const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `${tag}-check-${NONCE}` });
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `${tag}-reg-${NONCE}` });
  return { draftId: made.draft_id as string, source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id as string, digest: validation.source_digest as string } };
}

const ALPHA_ID = `qe-p19d-next-${NONCE}`;
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.002" } };

test("QE-P19D-next-source: Lineage / Diff / Open diff, Prepare next experiment (header and card) and the composer's three actions on 06", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: the next version.`);
  const parent = await registerVersion(context, sessionId, ALPHA_ID, VERSION, "p19d-next");
  const parentVersion = parent.source.alpha_version_id;
  /* The child: from the registered parent, one edited revision. */
  const child = await postJson(context, "/drafts", { origin: { kind: "REGISTERED_VERSION", alpha_version_id: parentVersion }, session_id: sessionId, idempotency_key: `p19d-child-${NONCE}` });
  const childVersion = `1.41.${Number.parseInt(NONCE, 36) % 100000}`;
  const childHead = await getJson(context, `${API}/drafts/${child.draft_id}/revisions/${child.head.revision_id}`);
  const childBytes = `# QE-P19D ${NONCE} child of ${parentVersion}\n${(childHead.source_text as string).replace(`"version": "${VERSION}"`, `"version": "${childVersion}"`)}`;
  expect(childBytes).toContain(childVersion);
  const saved = await postJson(context, `/drafts/${child.draft_id}/revisions`, { expected_head_revision_id: child.head.revision_id, source_text: childBytes, idempotency_key: `p19d-child-save-${NONCE}` });
  await patchContext(context, sessionId, { mode: "BUILD", pin: [{ ref_kind: "ALPHA", ref: ALPHA_ID }, { ref_kind: "DRAFT", ref: child.draft_id }] });
  assertions.push(`setup (API, not under test): ${ALPHA_ID} ${parentVersion}; child draft ${child.draft_id} (revision ${saved.revision.revision_id}, version ${childVersion}); BUILD mode; pins ALPHA + DRAFT`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const childCard = page.locator("[data-next-card='child']");
  await expect(childCard).toContainText(`derived_from_source ${parentVersion}`, { timeout: 60_000 });

  /* 0 · An alpha with no run yet: this workspace registered it, so lineage reads (F20, DX-388). */
  const lineagePath = `${API}/profiles/${ALPHA_ID}/lineage`;
  const lineageTab = page.getByRole("tab", { name: "Lineage" });
  await lineageTab.click();
  const dockLineage = page.locator("[data-next-dock='lineage']");
  expect((await context.request.get(lineagePath)).status()).toBe(200);
  await expect(dockLineage).not.toContainText("reading the lineage", { timeout: 60_000 });
  await expect(dockLineage).not.toContainText("You don't have access");
  const beforeRun = ((await dockLineage.textContent()) ?? "").replace(/\s+/g, " ").trim();
  assertions.push(`registered alpha with no run: GET lineage 200; the dock says "${beforeRun.slice(0, 200)}"`);

  /* Setup through 04 (not under test here): one run of the parent, which gives the alpha its Run Library row. */
  const probe = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-P19D ${NONCE}: does the parent hold?`, spec: { source: parent.source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: PINS }, idempotency_key: `p19d-next-probe-${NONCE}` });
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 60_000 });
  const approve = page.locator("[data-header-cta] button").first();
  await expect(approve).toHaveText("Approve & run");
  await approve.click();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] });
  await expect.poll(async () => (await context.request.get(lineagePath)).status(), { timeout: 120_000, intervals: [2_000] }).toBe(200);
  assertions.push(`setup: experiment ${probe.experiment.experiment_id} approved on 04; its run gives the alpha a Run Library row and GET lineage turns 200`);
  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await expect(childCard).toContainText(`derived_from_source ${parentVersion}`, { timeout: 60_000 });

  /* 1 · Lineage tab against the server's lineage. */
  const lineage = await getJson(context, lineagePath);
  await lineageTab.click();
  await expect(dockLineage.locator("[data-lineage]")).toBeVisible({ timeout: 60_000 });
  const nodes = lineage.nodes as { id: string; kind: string }[];
  await expect(dockLineage.locator("[data-lineage-node]")).toHaveCount(nodes.length);
  for (const node of nodes.filter((item) => item.kind !== "RUN")) await expect(dockLineage.locator(`[data-lineage-node='${node.id}']`)).toBeVisible();
  const childNode = dockLineage.locator(`[data-lineage-node='${child.draft_id}']`);
  await expect(childNode).toContainText("child draft");
  await expect(childNode.locator("[data-node-line]")).toContainText(`derived_from_source ${parentVersion}`);
  const edges = lineage.research_edges as { kind: string; from: { id: string }; to: { id: string } }[];
  expect(edges.some((edge) => edge.kind === "DERIVED_FROM_SOURCE" && edge.from.id === child.draft_id && edge.to.id === parentVersion)).toBe(true);
  const registry = dockLineage.locator("[data-registry-lifecycle]");
  await expect(registry).toContainText("registry lifecycle");
  await expect(registry).toContainText("separate from");
  const registryText = ((await registry.textContent()) ?? "").replace(/\s+/g, " ").trim();
  expect(registryText).not.toContain("derived_from_source");
  assertions.push(`Lineage tab: ${nodes.length} nodes as GET lineage; the child node says "derived_from_source ${parentVersion}" (GET research_edges holds that edge); registry lifecycle apart: "${registryText.slice(0, 160)}"`);

  /* 2 · Open diff on the child card, then the Diff tab; both show the origin against the head. */
  const revisions = (await getJson(context, `${API}/drafts/${child.draft_id}/revisions`)).items as { seq: number; revision_id: string }[];
  const origin = revisions.find((item) => item.seq === 1)!;
  expect(origin.revision_id).not.toBe(saved.revision.revision_id);
  const diffTab = page.getByRole("tab", { name: "Diff" });
  await expect(childCard.locator("[data-open-diff]")).toHaveText("Open diff");
  await childCard.locator("[data-open-diff]").click();
  await expect(diffTab).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await expect(childCard.locator("[data-open-diff]")).toHaveText("Diff open");
  const dockDiff = page.locator("[data-next-dock='diff']");
  await expect(dockDiff.locator("[data-diff]")).toContainText(`diff · ${saved.revision.revision_id} against ${parentVersion}`, { timeout: 60_000 });
  await expect(dockDiff.locator("[data-diff]")).toContainText(`QE-P19D ${NONCE} child of ${parentVersion}`);
  await expect(dockDiff.locator("[data-diff]")).toContainText(childVersion);
  await expect(dockDiff.locator("[data-diff]")).toContainText(VERSION);
  assertions.push(`Open diff on the child card → the Diff tab selected, the button reads "Diff open"; diff · ${saved.revision.revision_id} against ${parentVersion}, both versions and the added line drawn; GET revisions: origin ${origin.revision_id}, head ${saved.revision.revision_id}`);
  await lineageTab.click();
  await expect(dockLineage.locator("[data-lineage]")).toBeVisible({ timeout: 30_000 });
  await diffTab.click();
  await expect(dockDiff.locator("[data-diff]")).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await page.getByRole("tab", { name: "Diff" }).click();
  await expect(page.locator("[data-next-dock='diff'] [data-diff]")).toContainText(childVersion, { timeout: 60_000 });
  assertions.push("the tabs move by hand; after page.reload() the Diff tab draws the same diff from the server");

  /* 3 · Check and Register on 06 (the steps Prepare depends on). */
  await expect(childCard.locator("[data-control='check-candidate']")).toBeEnabled({ timeout: 60_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"));
  await childCard.locator("[data-control='check-candidate']").click();
  expect((await (await checked).json()).outcome).toBe("PASS");
  await expect(childCard.locator("[data-check-candidate]")).toContainText("PASS", { timeout: 30_000 });
  await childCard.locator("[data-control='card-register']").click();
  const registerDialog = page.getByRole("dialog", { name: /^Register/ });
  await expect(registerDialog).toBeVisible();
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/registrations"));
  await registerDialog.getByRole("button", { name: "Register DRAFT" }).click();
  const registration = await (await registered).json();
  const childRegistered = registration.alpha_version_id as string;
  expect(childRegistered).not.toBe(parentVersion);
  const registeredCard = page.locator("[data-next-card='registered']");
  await expect(registeredCard).toContainText(childRegistered, { timeout: 30_000 });
  assertions.push(`Check PASS → Register DRAFT on 06 → ${childRegistered} (parent ${parentVersion} unchanged)`);

  /* 4 · Prepare next experiment: the header CTA, then the card's. */
  const prepareWith = async (control: "header-prepare" | "card-prepare") => {
    const button = page.locator(`[data-control='${control}']`);
    await expect(button).toBeEnabled({ timeout: 60_000 });
    await expect(button).toHaveText("Prepare next experiment");
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments`);
    await button.click();
    const response = await posted;
    expect(response.status(), await response.text()).toBeLessThan(300);
    const id = (await response.json()).experiment.experiment_id as string;
    await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
    const read = await getJson(context, `${API}/experiments/${id}`);
    expect(JSON.stringify(read)).toContain(childRegistered);
    expect(JSON.stringify(read)).not.toContain(parentVersion);
    expect(read.commands ?? []).toEqual([]);
    /* 04 draws the plan and the source, not the experiment id. */
    const head = read.experiment.head_plan_revision_id as string;
    expect(head).toMatch(/^pl_/);
    await expect(page.locator("main")).toContainText(head, { timeout: 60_000 });
    await expect(page.locator("main")).toContainText(childRegistered);
    await page.reload();
    await expect(page.locator("main")).toContainText(head, { timeout: 60_000 });
    await expect(page.locator("main")).toContainText(childRegistered);
    assertions.push(`${control === "header-prepare" ? "header CTA" : "registered card"} Prepare next experiment → POST experiments ${response.status()} ${id} on ${childRegistered} (GET experiment names the child, never the parent; no command); 04 of ${sessionId} draws its plan ${head} and the child version, also after page.reload()`);
    await page.goto(`${ROOT}/next/${sessionId}`);
    await expect(page.locator("[data-next-card='registered']")).toContainText(childRegistered, { timeout: 60_000 });
    return id;
  };
  const fromHeader = await prepareWith("header-prepare");
  const fromCard = await prepareWith("card-prepare");
  expect(fromCard).not.toBe(fromHeader);

  /* 5 · The composer's actions. */
  const actionsOpen = async () => {
    await page.getByRole("button", { name: "Actions" }).click();
  };
  await actionsOpen();
  const testClaim = page.locator("[data-action-row='Test this claim']").getByRole("button", { name: "Test this claim" });
  await expect(testClaim).toBeEnabled({ timeout: 60_000 });
  const claimPosted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments`);
  await testClaim.click();
  const claimResponse = await claimPosted;
  expect(claimResponse.status(), await claimResponse.text()).toBeLessThan(300);
  const claimId = (await claimResponse.json()).experiment.experiment_id as string;
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  const claimRead = await getJson(context, `${API}/experiments/${claimId}`);
  expect(JSON.stringify(claimRead)).toContain(childRegistered);
  await expect(page.locator("main")).toContainText(claimRead.experiment.head_plan_revision_id as string, { timeout: 60_000 });
  assertions.push(`Actions › Test this claim → POST experiments ${claimResponse.status()} ${claimId} on ${childRegistered}; 04 draws its plan ${claimRead.experiment.head_plan_revision_id}`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-next-card='registered']")).toContainText(childRegistered, { timeout: 60_000 });
  await actionsOpen();
  await page.locator("[data-action-row='Send to full verification']").getByRole("button", { name: "Send to full verification" }).click();
  await page.waitForURL((url) => url.pathname === "/research/quantbt/runs/new", { timeout: 30_000 });
  const query = new URL(page.url()).searchParams;
  expect(query.get("alpha")).toBe(ALPHA_ID);
  expect(query.get("av")).toBe(childRegistered);
  await expect(page.locator("[data-screen='new-run']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Alpha", { exact: true })).toHaveValue(ALPHA_ID, { timeout: 60_000 });
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(childRegistered, { timeout: 60_000 });
  assertions.push(`Actions › Send to full verification → New Run ?alpha=${ALPHA_ID}&av=${childRegistered}, the form's Alpha and Alpha version selected to those; nothing submitted`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-next-card='registered']")).toContainText(childRegistered, { timeout: 60_000 });
  await actionsOpen();
  const keep = page.locator("[data-action-row='Keep this, try another direction']").getByRole("button", { name: "Keep this, try another direction" });
  await expect(keep).toBeEnabled({ timeout: 60_000 });
  const keepPosted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/drafts`);
  await keep.click();
  const keepResponse = await keepPosted;
  expect(keepResponse.status(), await keepResponse.text()).toBeLessThan(300);
  const kept = await keepResponse.json();
  expect(kept.origin.kind).toBe("REGISTERED_VERSION");
  expect(kept.origin.alpha_version_id).toBe(childRegistered);
  await expect(page.getByRole("status").filter({ hasText: `child draft ${kept.draft_id}` })).toContainText(`from ${childRegistered} · no run · no evidence carried`, { timeout: 30_000 });
  const stored = await getJson(context, `${API}/drafts/${kept.draft_id}`);
  expect(stored.origin.kind).toBe("REGISTERED_VERSION");
  await page.reload();
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  assertions.push(`Actions › Keep this, try another direction → POST drafts ${keepResponse.status()} ${kept.draft_id} from ${childRegistered}; status "from ${childRegistered} · no run · no evidence carried"; GET drafts/{id} keeps the origin after page.reload()`);

  writeReceipt({ test_id: "QE-P19D-next-source", mapped_requirement_ids: ["QF-06-04", "QF-06-05", "QF-06-15"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() of 06 on the Diff tab", "page.reload() of 04 after each Prepare", "GET experiments/{id} and GET drafts/{id}"],
    expected_source_refs: ["GET profiles/{alpha}/lineage (nodes, research_edges, registry_lifecycle)", "GET drafts/{id}/revisions", "POST experiments / drafts / registrations responses"],
    limitation: "parent and child bytes, the pins and BUILD mode through the API (setup); chart previews on 06 need bars (R5)" });
  await context.close();
});
