/**
 * A4-B follow-up (QA-04, F63; DX-485): the pending-evidence state of the 05 readout tools on the real cell.
 *
 *   QE-A4B-dock-05-pending   a run the loop admits is pinned on 05 (with its alpha) before its evidence is published: Open in Compare and
 *                            Expand are disabled with the evidence reason (`evidence pending · lane not published`, kind SOURCE_INVALID);
 *                            once the run's evidence is published both are enabled with no reason. Closes the clause QE-A4B-dock-01-05
 *                            left unit-only (a4bDock.test.tsx "while the run's evidence is pending …").
 *
 * Setup through the API (not under test, labelled): the registered version, the one-node probe and its approval, as QE-A4A; the RUN +
 * ALPHA pins. The reading of 05 is the person's page. Lane BROWSER_QUANTBT_REAL (a real run is admitted and settles).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";
import { toolState } from "./dockTools";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = `qe-a4b-pend-${NONCE}`;
const VERSION = `1.62.${Number.parseInt(NONCE, 36) % 100000}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.004" } };
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };
const EVIDENCE_PENDING_REASON = "evidence pending · lane not published"; // ReadResults.tsx EVIDENCE_PENDING_REASON

test.setTimeout(30 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}: ${(await response.text()).slice(0, 200)}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-A4B-dock-05-pending: a pinned run whose evidence is not yet published draws Open in Compare and Expand disabled with the evidence reason; published, both are enabled", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Setup (API, not under test): a session, a registered version, a one-node probe, its approval → an admitted run. */
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A4B ${NONCE}: the readout tools while a run's evidence is pending.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const post = async (path: string, data: unknown) => {
    const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
    expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
    return response.json();
  };
  const patch = async (path: string, data: unknown) => {
    const response = await context.request.patch(`${API}${path}`, { headers: await headers(context), data });
    expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
    return response.json();
  };
  const made = await post("/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `a4bp-draft-${NONCE}` });
  const saved = await post(`/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
    source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-A4B ${NONCE} · minimal valid imported alpha`), idempotency_key: `a4bp-save-${NONCE}` });
  const validation = await post("/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a4bp-check-${NONCE}` });
  expect(validation.outcome).toBe("PASS");
  const registration = await post("/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA, idempotency_key: `a4bp-reg-${NONCE}` });
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
  /* The alpha is pinned before the approval: the page then needs only the RUN pin, patched the moment the command is ADMITTED. */
  const snap0 = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await patch(`/sessions/${sessionId}/context`, { expected_revision: snap0.context.revision, pin: [{ ref_kind: "ALPHA", ref: ALPHA }] });
  const created = await post("/experiments", { session_id: sessionId, question: `QE-A4B ${NONCE}`, idempotency_key: `a4bp-exp-${NONCE}` });
  const experimentId = created.experiment.experiment_id as string;
  const plan = await post(`/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: created.experiment.head_plan_revision_id ?? null,
    spec: { source, data: DATA, windows: WINDOWS, random_seed: 42, baseline_run_id: null, pins: PINS }, idempotency_key: `a4bp-plan-${NONCE}` });
  expect(plan.compilation_status, JSON.stringify(plan.missing ?? plan).slice(0, 600)).toBe("READY_TO_APPROVE");
  /* The person is on 05 before the approval (alpha pinned, no run yet): the readout tools wait for a run. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  const dock05 = page.getByRole("group", { name: "Results toolbar" });
  await expect(dock05).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await toolState(page, dock05, "Expand")).reason ?? "enabled", { timeout: 60_000, intervals: [100], message: "the snapshot on the page" }).toContain("no run");
  const beforeRun = { compare: await toolState(page, dock05, "Open in Compare"), expand: await toolState(page, dock05, "Expand") };
  assertions.push(`05 with the alpha pinned and no run: Open in Compare disabled "${beforeRun.compare.reason}", Expand disabled "${beforeRun.expand.reason}"`);

  /* Setup (API): the approval → an admitted run, pinned the moment it is admitted; the page is not reloaded. */
  const approved = await post(`/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest,
    node_ids: plan.nodes.map((node: { node_id: string }) => node.node_id), consent: CONSENT, idempotency_key: `a4bp-approve-${NONCE}` });
  const commandId = approved.command.command_id as string;
  let runId = "";
  await expect.poll(async () => {
    const command = await getJson<{ state: string; run_id: string | null }>(context, `${API}/commands/${commandId}`);
    runId = command.run_id ?? "";
    return command.state;
  }, { timeout: 300_000, intervals: [100] }).toBe("ADMITTED");
  expect(runId).toMatch(/^rrun_[0-9a-f]{32}$/);
  const admittedAt = Date.now();
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await patch(`/sessions/${sessionId}/context`, { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runId }] });
  assertions.push(`setup (API, not under test): session ${sessionId}, ${ALPHA} ${registration.alpha_version_id}, experiment ${experimentId}, command ${commandId} ADMITTED with ${runId}; ALPHA pinned before the approval, RUN pinned ${Date.now() - admittedAt} ms after admission`);

  /* The page takes the RUN pin from the session's events; its first reading of the run is what the person sees. */
  const runStatus = async () => ((await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA)}&limit=5`)).items as { run_id: string; status: string }[]).find((item) => item.run_id === runId)?.status ?? "unlisted";
  await expect.poll(async () => (await toolState(page, dock05, "Expand")).reason ?? "enabled", { timeout: 120_000, intervals: [100], message: "the RUN pin on the page" }).not.toContain("no run");
  const first = { compare: await toolState(page, dock05, "Open in Compare"), expand: await toolState(page, dock05, "Expand") };
  const firstReadMs = Date.now() - admittedAt;
  const statusAtFirstRead = await runStatus();
  const pendingSeen = !first.expand.enabled && !first.compare.enabled;
  /* The Hub's own answer at that moment, read beside the page (evidence for the receipt, not under test). */
  const hubNow = await context.request.get(`${ORIGIN}/api/v1/quantbt/runs/${runId}/evidence?workspace_id=${workspaceOf("cell-admin")}`);
  const hubBody = hubNow.ok() ? await hubNow.json() : null;
  assertions.push(`Hub at the first read: ${hubNow.ok() ? `availability ${hubBody.availability.state} · ${hubBody.availability.reason_code ?? "no reason"} · readiness ${hubBody.readiness} · lifecycle ${hubBody.lifecycle?.durable_status ?? "not published"} phase ${hubBody.lifecycle?.phase ?? "not published"}` : `HTTP ${hubNow.status()}`}`);
  if (pendingSeen) {
    for (const [label, state] of [["Open in Compare", first.compare], ["Expand", first.expand]] as const) {
      expect(state.reason, `${label} reason while pending`).toBe(`${label} · ${EVIDENCE_PENDING_REASON}`);
      expect(state.kind, `${label} kind while pending`).toBe("SOURCE_INVALID");
      assertions.push(`05 at ${firstReadMs} ms after admission (run ${statusAtFirstRead}): ${label} disabled "${state.reason}" kind ${state.kind}`);
    }
  } else {
    assertions.push(`05 at ${firstReadMs} ms after admission (run ${statusAtFirstRead}): the evidence was already published when the RUN pin reached the page (Expand ${first.expand.enabled ? "enabled" : "disabled"}, Compare ${first.compare.enabled ? "enabled" : "disabled"}); the pending state was not observed on this cell`);
  }

  /* The run settles and its evidence is published: both tools are enabled with no reason. */
  await expect.poll(async () => (await toolState(page, dock05, "Expand")).enabled, { timeout: 600_000, intervals: [1_000], message: "Expand once the run's evidence is published" }).toBe(true);
  const after = { compare: await toolState(page, dock05, "Open in Compare"), expand: await toolState(page, dock05, "Expand") };
  expect(after.compare.enabled, `Open in Compare once published (${after.compare.reason ?? "no reason"})`).toBe(true);
  expect(after.compare.reason).toBeNull();
  expect(after.expand.reason).toBeNull();
  const finalStatus = await runStatus();
  assertions.push(`05 after ${Date.now() - admittedAt} ms (run ${finalStatus}): Open in Compare and Expand enabled with no reason — the same page, no reload`);
  expect(pendingSeen, "the pending state must be observed for this receipt to prove the clause").toBe(true);

  writeReceipt({
    test_id: "QE-A4B-dock-05-pending",
    mapped_requirement_ids: ["A4-QA-04", "F63", "QF-05-21", "DX-485"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"],
    actors: ["cell-admin"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [runId],
    persistence_assertion_refs: [`GET quantbt/runs?alpha=${ALPHA}: ${runId} ${statusAtFirstRead} at the first 05 read, ${finalStatus} at the end`, `the 05 Results toolbar of session ${sessionId} read on one page from admission to published evidence`],
    expected_source_refs: ["ReadResults.tsx EVIDENCE_PENDING_REASON (readiness PENDING / NOT_READ)", "GET quantbt/runs/{id}/evidence (the Hub read the tools follow)", "a4bDock.test.tsx (the unit twin of this clause)"],
    limitation: "one run on one cell; the pending window is the worker's run time (recorded in ms); the reason sentence is the product's constant, read from the page",
  });
  await context.close();
});
