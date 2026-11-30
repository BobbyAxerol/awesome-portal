/**
 * The read routes of AI Native on the cell (S12-P18, QF-BE-05 … QF-BE-08): each answers its owner with the row the writes returned, and
 * another user's read is refused. Lane DOMAIN_API_REAL.
 *
 * Setup (not under test): one session, a draft with a revision, its Check and DRAFT registration, a compiled and approved probe.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = `qe-p18r-${NONCE}`;
const VERSION = `1.33.${Number.parseInt(NONCE, 36) % 100000}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.004" } };
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}: ${(await response.text()).slice(0, 200)}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P18-backend-reads: activity, experiments, drafts and authoring reads answer their owner with what the writes returned and refuse another user", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P18 ${NONCE}: reads.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const settled = () => expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  const post = async (path: string, data: unknown) => {
    const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
    expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
    return response.json();
  };
  const made = await post("/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p18r-draft-${NONCE}` });
  const saved = await post(`/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
    source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P18 ${NONCE} · minimal valid imported alpha`), idempotency_key: `p18r-save-${NONCE}` });
  const validation = await post("/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p18r-check-${NONCE}` });
  expect(validation.outcome).toBe("PASS");
  const registration = await post("/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA, idempotency_key: `p18r-reg-${NONCE}` });
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
  const created = await post("/experiments", { session_id: sessionId, question: `QE-P18 ${NONCE}`, idempotency_key: `p18r-exp-${NONCE}` });
  const experimentId = created.experiment.experiment_id as string;
  const plan = await post(`/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: created.experiment.head_plan_revision_id ?? null,
    spec: { source, data: DATA, windows: WINDOWS, random_seed: 42, baseline_run_id: null, pins: PINS }, idempotency_key: `p18r-plan-${NONCE}` });
  expect(plan.compilation_status, JSON.stringify(plan).slice(0, 300)).toBe("READY_TO_APPROVE");
  const approved = await post(`/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest,
    node_ids: plan.nodes.map((node: { node_id: string }) => node.node_id), consent: CONSENT, idempotency_key: `p18r-approve-${NONCE}` });
  const commandId = approved.command.command_id as string;
  assertions.push(`setup (API, not under test): session ${sessionId}, draft ${made.draft_id}, validation ${validation.validation_id}, ${registration.alpha_version_id}, experiment ${experimentId}, plan ${plan.plan_revision_id}, command ${commandId}`);

  /* QF-BE-05: activity pages by after_seq, each event once, in sequence. */
  const seen: number[] = [];
  let after = 0;
  for (;;) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=5`);
    seen.push(...(body.items as { sequence: number }[]).map((item) => item.sequence));
    if (!body.has_more) break;
    after = body.next_after_seq as number;
  }
  const whole = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`);
  expect(seen).toEqual((whole.items as { sequence: number }[]).map((item) => item.sequence));
  expect(new Set(seen).size).toBe(seen.length);
  assertions.push(`QF-BE-05: activity paged by after_seq limit 5: ${seen.length} events, each once, the same sequence as one page of 200`);

  /* QF-BE-06. */
  const listed = await getJson(context, `${API}/experiments?session_id=${sessionId}`);
  expect((listed.items as { experiment_id: string }[]).map((item) => item.experiment_id)).toContain(experimentId);
  const detail = await getJson(context, `${API}/experiments/${experimentId}`);
  expect(detail.experiment.head_plan_revision_id).toBe(plan.plan_revision_id);
  const planRead = await getJson(context, `${API}/plans/${plan.plan_revision_id}`);
  expect(planRead.execution_manifest_digest).toBe(plan.execution_manifest_digest);
  const commandRead = await getJson(context, `${API}/commands/${commandId}`);
  expect(commandRead.command_id ?? commandRead.command?.command_id).toBe(commandId);
  assertions.push(`QF-BE-06: list holds ${experimentId}; its head ${plan.plan_revision_id}; GET plan digest = the compile's; GET command ${commandId}`);

  /* QF-BE-07. */
  const drafts = await getJson(context, `${API}/drafts?session_id=${sessionId}`);
  expect((drafts.items as { draft_id: string }[]).map((item) => item.draft_id)).toContain(made.draft_id);
  const revisions = await getJson(context, `${API}/drafts/${made.draft_id}/revisions`);
  expect((revisions.items as { revision_id: string }[]).map((item) => item.revision_id)).toContain(saved.revision.revision_id);
  const proposals = await getJson(context, `${API}/drafts/${made.draft_id}/proposals`);
  const previews = await getJson(context, `${API}/drafts/${made.draft_id}/previews`);
  expect(proposals.items).toEqual([]);
  expect(previews.items).toEqual([]);
  assertions.push(`QF-BE-07: list holds ${made.draft_id}; revisions hold ${saved.revision.revision_id}; proposals and previews read empty, typed; a proposal row is read by QE-P17-stop-after-receipt`);

  /* QF-BE-08. */
  const sources = await getJson(context, `${API}/authoring/sources`);
  expect(JSON.stringify(sources)).toContain(ALPHA);
  const registrationRead = await getJson(context, `${API}/authoring/registrations/${registration.registration_id}`);
  expect(JSON.stringify(registrationRead)).toContain(registration.alpha_version_id);
  const validationRead = await getJson(context, `${API}/authoring/validations/${validation.validation_id}`);
  expect(validationRead.outcome).toBe("PASS");
  expect(validationRead.source_digest).toBe(validation.source_digest);
  assertions.push(`QF-BE-08: sources hold ${ALPHA}; GET registration names ${registration.alpha_version_id}; GET validation PASS with the same digest`);

  /* Another user. */
  const outsider = await signedIn(browser, "cell-outsider");
  const refused: string[] = [];
  for (const path of [`/sessions/${sessionId}/activity?after_seq=0`, `/experiments/${experimentId}`, `/plans/${plan.plan_revision_id}`, `/commands/${commandId}`,
    `/drafts/${made.draft_id}/revisions`, `/drafts/${made.draft_id}/proposals`, `/authoring/registrations/${registration.registration_id}`, `/authoring/validations/${validation.validation_id}`]) {
    const response = await outsider.request.get(`${API}${path}`);
    const text = await response.text();
    expect(response.status(), `${path}: ${text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
    expect(response.status(), path).toBeLessThan(500);
    expect(text.includes(validation.source_digest), path).toBe(false);
    refused.push(`${path.split("/").slice(1, 2)[0]} ${response.status()}`);
  }
  assertions.push(`the outsider's reads of the same ids are refused, no digest in the answer: ${refused.join(", ")}`);

  writeReceipt({
    test_id: "QE-P18-backend-reads",
    mapped_requirement_ids: ["QF-BE-05", "QF-BE-06", "QF-BE-07", "QF-BE-08"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-outsider"], actor_roles: ["ADMIN", "outsider"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["each GET after its write"],
    expected_source_refs: ["the answers of POST /drafts, /authoring/*, /experiments, /approvals"],
    limitation: "reads through the API, not through a screen; a preview row needs bars (R5)",
  });
  await context.close();
  await outsider.close();
});
