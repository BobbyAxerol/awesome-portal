/**
 * The batch tools of the gateway (QF-GW-29 experiments.read, QF-GW-30 experiments.steer, QF-GW-31 experiments.review_remaining), on the cell (S12-P17).
 * Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway.
 *
 * Two compiled two-by-two batch plans. On the first, not approved, `batch_steer` reads the plan and steers it into a new revision nothing
 * approved. The second is approved with a +20 s validity and lapses; `batch_review_remaining` reads the head and supersedes it. Neither turn
 * adds a command. GET /experiments/{id} is the source each head and each command count is compared with.
 *
 * Setup through the API (not under test): the registered DRAFT version, both experiments, the compiled plans, the short approval, the pins.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = `qe-p17b-${NONCE}`;
const VERSION = `1.32.${Number.parseInt(NONCE, 36) % 100000}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-15T00:00:00Z" } };
const W2 = { is: { start: "2026-04-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.004" } };
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };

test.setTimeout(15 * 60_000);

type ToolEvent = { type: string; task_id: string | null; payload: { name?: string; outcome?: string; failure_code?: string | null; summary?: string; card?: { kind?: string } } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P17-gateway-batch: the agent reads a batch plan and steers or reviews it into a new unapproved revision; no command is added", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P17 ${NONCE}: a batch for the agent.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  /* Setup: the registered DRAFT version, the experiment, the compiled batch. */
  const h = await headers(context);
  const post = async (path: string, data: unknown) => {
    const response = await context.request.post(`${API}${path}`, { headers: h, data });
    expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
    return response.json();
  };
  const made = await post("/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p17b-draft-${NONCE}` });
  const saved = await post(`/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
    source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P17 ${NONCE} · minimal valid imported alpha`), idempotency_key: `p17b-save-${NONCE}` });
  const validation = await post("/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p17b-check-${NONCE}` });
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await post("/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA, idempotency_key: `p17b-reg-${NONCE}` });
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
  const compiled = async (tag: string) => {
    const created = await post("/experiments", { session_id: sessionId, question: `QE-P17 ${NONCE} ${tag}: does the pair hold across windows?`,
      spec: { source, data: DATA, windows: W1, random_seed: 42, baseline_run_id: null, pins: PINS }, idempotency_key: `p17b-exp-${tag}-${NONCE}` });
    const id = created.experiment.experiment_id as string;
    const plan = await post(`/experiments/${id}/plans`, { expected_head_plan_revision_id: created.experiment.head_plan_revision_id ?? null,
      spec: { kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 42,
        configs: [{ config_key: "a", source, pins: PINS, label: "fast 10" }, { config_key: "b", source, pins: { ...PINS, fast: 12 }, label: "fast 12" }],
        window_sets: [{ window_key: "w1", windows: W1 }, { window_key: "w2", windows: W2 }], baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null },
      idempotency_key: `p17b-plan-${tag}-${NONCE}` });
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    return { id, plan: plan as { plan_revision_id: string; execution_manifest_digest: string; nodes: { node_id: string }[] } };
  };
  const detailOf = (id: string) => getJson<{ experiment: { head_plan_revision_id: string }; commands: unknown[]; counts: unknown }>(context, `${API}/experiments/${id}`);
  const headAt = async (id: string) => (await detailOf(id)).experiment.head_plan_revision_id;
  const repin = async (change: Record<string, unknown>) => {
    const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshot()).context.revision, ...change } });
    expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  };
  const steered = await compiled("steer");
  await repin({ pin: [{ ref_kind: "EXPERIMENT", ref: steered.id }] });
  assertions.push(`setup (API, not under test): DRAFT ${registration.alpha_version_id} of ${ALPHA}; experiment ${steered.id}, compiled plan ${steered.plan.plan_revision_id} (2 × 2), not approved; pinned`);

  const send = async (text: string) => {
    const response = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
      data: { client_message_id: `msg-${randomUUID()}`, idempotency_key: `p17b-send-${randomUUID()}`, text, mode: "ASK", context_revision: (await snapshot()).context.revision, action_id: "experiment.request" } });
    expect(response.status(), await response.text()).toBeLessThan(300);
    const body = await response.json();
    const task = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
    await settled();
    return (((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items ?? []) as ToolEvent[])
      .filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  };
  const line = (calls: ToolEvent["payload"][]) => calls.map((call) => `${call.name} ${call.outcome}${call.failure_code ? ` ${call.failure_code}` : ""}`).join("; ");

  const steer = await send("scenario:batch_steer steer=CHEAPEST_FIRST");
  expect(steer.map((call) => [call.name, call.outcome, call.failure_code ?? null])).toEqual([["experiments.read", "SUCCEEDED", null], ["experiments.steer", "SUCCEEDED", null]]);
  expect(steer[0]!.summary).toContain(steered.id);
  expect(steer[1]!.summary).toMatch(/not compiled, not approved/);
  const afterSteer = await detailOf(steered.id);
  expect(afterSteer.experiment.head_plan_revision_id).not.toBe(steered.plan.plan_revision_id);
  expect(afterSteer.commands, JSON.stringify(afterSteer.counts)).toEqual([]);
  assertions.push(`scenario:batch_steer as experiment.request: ${line(steer)}; "${steer[1]!.summary ?? ""}"; GET /experiments/{id}: the head moved ${steered.plan.plan_revision_id} → ${afterSteer.experiment.head_plan_revision_id}, 0 commands (counts ${JSON.stringify(afterSteer.counts)})`);

  /* Review remaining applies to an approved head whose approval lapsed: the node admitted under it stays, the rest are PLANNED. */
  const lapsed = await compiled("lapse");
  const validUntil = Date.now() + 20_000;
  await post(`/experiments/${lapsed.id}/approvals`, { plan_revision_id: lapsed.plan.plan_revision_id, execution_manifest_digest: lapsed.plan.execution_manifest_digest,
    node_ids: lapsed.plan.nodes.map((node) => node.node_id), requested_valid_until_utc_ms: validUntil, consent: CONSENT, idempotency_key: `p17b-approve-${NONCE}` });
  await repin({ unpin: [{ ref_kind: "EXPERIMENT", ref: steered.id }], pin: [{ ref_kind: "EXPERIMENT", ref: lapsed.id }] });
  await page.waitForTimeout(Math.max(0, validUntil - Date.now()) + 5_000);
  const beforeReview = await detailOf(lapsed.id);
  expect(beforeReview.experiment.head_plan_revision_id).toBe(lapsed.plan.plan_revision_id);
  const review = await send("scenario:batch_review_remaining");
  expect(review.map((call) => [call.name, call.outcome, call.failure_code ?? null])).toEqual([["experiments.read", "SUCCEEDED", null], ["experiments.review_remaining", "SUCCEEDED", null]]);
  const afterReview = await detailOf(lapsed.id);
  expect(afterReview.experiment.head_plan_revision_id).not.toBe(lapsed.plan.plan_revision_id);
  expect(afterReview.commands.length, JSON.stringify(afterReview.counts)).toBe(beforeReview.commands.length);
  assertions.push(`approval of ${lapsed.id} with validity +20 s (API), lapsed; scenario:batch_review_remaining: ${line(review)}; "${review[1]!.summary ?? ""}"; head ${lapsed.plan.plan_revision_id} → ${afterReview.experiment.head_plan_revision_id}; commands ${beforeReview.commands.length} before and after (counts ${JSON.stringify(afterReview.counts)}): the review added no command and asked no authority`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("main")).toBeVisible({ timeout: 60_000 });
  expect(await headAt(lapsed.id)).toBe(afterReview.experiment.head_plan_revision_id);
  assertions.push("04 opened on the session after a fresh load; the head of the reviewed experiment reads the same from the server");

  writeReceipt({
    test_id: "QE-P17-gateway-batch",
    mapped_requirement_ids: ["QF-GW-29", "QF-GW-30", "QF-GW-31"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["GET /experiments/{id} after each turn", "GET /sessions/{id}/activity"],
    expected_source_refs: ["GET /experiments/{id} (head, commands)"],
    limitation: "plans and the short approval are sent through the API (setup), the 04 composer and Review remaining button are QE-J06; the steered plan is not approved, so the steer of an approved plan stays the unit half (ai-native-s12-p3-groups.spec.ts); the model is the scripted adapter",
  });
  await context.close();
});
