/**
 * A3-I · screen 03 on the cell: `Align and re-check` prepares the matched plan (QF-03-16, spec 03 §5, ACTION_TRACEABILITY 03-recover·8,
 * UXB-T036, 03-A19, HF-V11-08; reopens DX-P4A-15 / DX-400). Lane BROWSER_QUANTBT_REAL for the baseline it reads; the click runs nothing.
 *
 * What it proves, in order:
 *  1. A session whose head plan the compiler marked CONFOUNDED against a real baseline run (only the seed differs) draws the
 *     `not comparable` card on 03: CONFOUNDED, the baseline, `differs` naming random_seed, and the seed offered for alignment with the
 *     value the baseline run's requested spec publishes (`GET research/runs/{id}/requested-spec`).
 *  2. A person's click compiles exactly one new plan revision on the same experiment (`POST experiments/{id}/plans`, CAS on the head)
 *     whose seed is the baseline's and whose source, data, windows and pins are the head plan's own; the compiler's answer no longer
 *     lists random_seed as uncontrolled.
 *  3. 04 opens on that experiment; nothing is approved (0 approvals, no POST approvals) and the existing runs are untouched (the
 *     baseline run's requested-spec digest is the same before and after).
 *  4. After page.reload() of 04 the head plan is the matched revision.
 *
 * Setup through the API (labelled): the baseline is an existing completed AI Native probe run of this workspace (the closing's earlier
 * specs make several); the CONFOUNDED experiment is created with that run as baseline and another seed, and pinned to the session.
 * When the workspace holds no such run the test is skipped with that reason, never passed.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

async function getJson<T = any>(path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** A completed probe run of this workspace with its plan's probe spec (REGISTERED source), or null. */
async function findBaseline(): Promise<{ runId: string; spec: Record<string, any> } | null> {
  const list = await getJson(`${API}/experiments`);
  for (const item of list.items as { experiment_id: string }[]) {
    const detail = await getJson(`${API}/experiments/${item.experiment_id}`);
    const command = (detail.commands as { run_id: string | null; link_verified: boolean; plan_revision_id?: string }[] | undefined)?.find((row) => row.run_id && row.link_verified);
    if (!command?.run_id) continue;
    const plan = await getJson(`${API}/plans/${detail.experiment.head_plan_revision_id}`);
    if ("kind" in plan.spec || plan.spec.source?.kind !== "REGISTERED_ALPHA_VERSION" || plan.spec.random_seed === null) continue;
    const progress = await context.request.get(`/api/v1/research/runs/${command.run_id}/progress`);
    if (progress.status() !== 200) continue;
    const status = JSON.stringify(await progress.json());
    if (!status.includes("COMPLETED")) continue;
    return { runId: command.run_id, spec: plan.spec };
  }
  return null;
}

test("QE-A3I-matched-plan: 03's Align and re-check compiles the matched plan from the baseline's own requested spec; 04 opens on it, nothing approved", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];
  const baseline = await findBaseline();
  test.skip(baseline === null, "no completed AI Native probe run in this workspace to compare with");
  const { runId, spec } = baseline!;
  const requested = await getJson(`/api/v1/research/runs/${runId}/requested-spec`);
  const baselineSeed = requested.requested_spec.random_seed as number;

  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A3I ${NONCE}: align a confounded probe.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test): the same probe with another seed, the baseline declared, pinned to the session. */
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const made = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-A3I ${NONCE} confounded by the seed`,
    spec: { ...spec, random_seed: baselineSeed + 1, baseline_run_id: runId }, idempotency_key: `a3i-matched-xpt-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const created = await made.json();
  const experimentId = created.experiment.experiment_id as string;
  const head = created.plan_revision as { plan_revision_id: string; comparability: { status: string; uncontrolled_differences: string[] } | null };
  expect(head.comparability?.status).toBe("CONFOUNDED");
  expect(head.comparability?.uncontrolled_differences).toContain("random_seed");
  const snapshot = await getJson(`${API}/sessions/${sessionId}/snapshot`);
  const pin = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] } });
  expect(pin.status(), await pin.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): ${experimentId} in ${sessionId}, plan ${head.plan_revision_id} CONFOUNDED vs ${runId} [${head.comparability?.uncontrolled_differences.join(", ")}]; seed ${baselineSeed + 1} vs ${baselineSeed}`);

  /* 1 · the card. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const card = page.locator("[data-card='confounded']");
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText(`baseline ${runId}`);
  await expect(card.locator("[data-confounded-differs]")).toContainText("random_seed");
  await expect(card.locator("[data-align-group='random_seed']")).toBeChecked();
  await expect(card).toContainText(`seed ${baselineSeed}`, { timeout: 30_000 });
  assertions.push(`03 card: CONFOUNDED · baseline ${runId} · differs ${((await card.locator("[data-confounded-differs]").textContent()) ?? "").trim()} · seed offered from the baseline (${baselineSeed})`);

  /* 2 · the click. */
  const approvalsBefore = network.entries.filter((entry) => entry.method === "POST" && /\/approvals$/.test(entry.path)).length;
  const compiled = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments/${experimentId}/plans`, { timeout: 120_000 });
  await card.locator("[data-matched-go]").click();
  const answer = await compiled;
  expect(answer.status(), await answer.text()).toBeLessThan(300);
  const sent = answer.request().postDataJSON();
  expect(sent.expected_head_plan_revision_id).toBe(head.plan_revision_id);
  expect(sent.spec.random_seed).toBe(baselineSeed);
  expect(sent.spec.source).toEqual(spec.source);
  expect(sent.spec.data).toEqual(spec.data);
  expect(sent.spec.windows).toEqual(spec.windows);
  expect(sent.spec.pins).toEqual(spec.pins);
  const matched = await answer.json();
  expect(matched.comparability?.uncontrolled_differences ?? []).not.toContain("random_seed");
  assertions.push(`Align and re-check → one POST plans on ${experimentId} (CAS ${head.plan_revision_id}) seed ${baselineSeed}, the rest of the head spec unchanged → ${matched.plan_revision_id} ${matched.compilation_status}, comparability ${matched.comparability?.status}`);

  /* 3 · 04 opens; nothing approved; the baseline untouched. */
  await page.waitForURL(new RegExp(`/verify/${sessionId}`), { timeout: 30_000 });
  expect(network.entries.filter((entry) => entry.method === "POST" && /\/approvals$/.test(entry.path)).length).toBe(approvalsBefore);
  const detail = await getJson(`${API}/experiments/${experimentId}`);
  expect(detail.approvals ?? []).toHaveLength(0);
  const after = await getJson(`/api/v1/research/runs/${runId}/requested-spec`);
  expect(after.requested_spec_digest).toBe(requested.requested_spec_digest);
  assertions.push(`04 opened on ${experimentId}; 0 approvals; baseline ${runId} requested-spec digest unchanged`);

  /* 4 · after reload. */
  await page.reload();
  expect((await getJson(`${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id).toBe(matched.plan_revision_id);
  persistence.push(`page.reload() of 04: GET experiments/${experimentId} head ${matched.plan_revision_id}`);

  writeReceipt({
    test_id: "QE-A3I-matched-plan",
    mapped_requirement_ids: ["QF-03-16"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId], persistence_assertion_refs: persistence,
    expected_source_refs: ["GET plans/{id} (comparability)", "GET research/runs/{id}/requested-spec", "POST experiments/{id}/plans request and answer", "GET experiments/{id} (head, approvals)"],
    limitation: "the CONFOUNDED experiment is setup through the API with an existing run as baseline; only the seed is varied, so the data and windows alignment is unit-tested only (a3iMatchedPlan.test.tsx)",
  });
});
