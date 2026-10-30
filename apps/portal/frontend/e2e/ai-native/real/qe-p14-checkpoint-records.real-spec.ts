/**
 * QE-T069 (uncertainty) · long multi-checkpoint context keeps the profile records' uncertainty, on the cell (A2 §17; S12-P14).
 * Lane BROWSER_QUANTBT_REAL; the model is the scripted TEST_ADAPTER, every tool call goes through the real gateway.
 *
 * In a session that pins a COMPLETED imported run with evidence (QE-J05 leaves one) and its alpha, `scenario:memory_propose`
 * reads the evidence and proposes an observation and a PAUSE decision: both are PROPOSED records (unreviewed, uncertain) in the
 * alpha's profile. Long turns then write COMPACTION checkpoint 1; its working state must carry both records with their kind,
 * state and review status as the profile serves them (PROPOSED, never RECORDED / ACCEPTED). The person rejects the decision on
 * the profile route; a pin change rebases the checkpoint (DEPENDENCY_CHANGED). Every checkpoint is compared with the profile at
 * the time it was written: a record's state in the checkpoint is the profile's, and the observation stays PROPOSED throughout.
 *
 * Setup through the API (not under test): the pins; the decision is rejected through the profile route (06 Next owns the
 * person's control, not under test here).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const FILLER = Array.from({ length: 260 }, (_, n) => `QE-P14 filler line ${n} keeps this turn long enough for the retained budget.`).join(" ").slice(0, 15_000);

test.setTimeout(45 * 60_000);

type Ref = { ref_kind: string; ref: string };
type RecordRow = { record_id: string; kind: string; state: string | null; review_status: string | null; retracted: boolean };
type Compaction = { checkpoint_id: string; created_at_utc_ms: number; previous_compaction_id: string | null; reason?: string; covers: { turn_count: number };
  working_state: { pinned_refs: Ref[]; records: RecordRow[] } };
type Profile = { observations: { observation_id?: string; record_id?: string; run_id?: string | null; review_status: string; retracted?: boolean }[];
  decisions: { decision_id?: string; record_id?: string; decision: string; state: string; review_status?: string | null }[] };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}
const json = async (context: BrowserContext, path: string) => (await context.request.get(path)).json();

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
}

async function compactionsOf(context: BrowserContext, sessionId: string): Promise<Compaction[]> {
  const out: Compaction[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < 10; n += 1) {
    const body = await json(context, `${API}/sessions/${sessionId}/compactions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...((body.items ?? []) as Compaction[]));
    if (body.complete || !body.continuation) break;
    cursor = body.continuation as string;
  }
  return out.sort((a, b) => a.created_at_utc_ms - b.created_at_utc_ms);
}

const idOf = (row: { record_id?: string; observation_id?: string; decision_id?: string }) => row.record_id ?? row.observation_id ?? row.decision_id ?? "";

test("QE-P14-checkpoint-records: checkpoints carry the PROPOSED records with the profile's state; a rejected decision is the profile's state in the next checkpoint; the observation stays PROPOSED", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const library = await json(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`);
  const items = (library.items ?? library.rows ?? []) as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const candidates = items.filter((row) => row.binding?.alpha_id?.startsWith("qe-j05-"));
  let runId = "";
  let alphaId = "";
  for (const item of candidates) {
    const hub = await json(context, `/api/v1/quantbt/runs/${item.run_id}/evidence`);
    if (hub.availability?.state === "AVAILABLE" || hub.readiness === "COMPLETE") { runId = item.run_id; alphaId = item.binding!.alpha_id!; break; }
  }
  expect(runId, "a COMPLETED qe-j05-* run with evidence").toMatch(/^rrun_/);
  const otherRun = items.find((row) => row.run_id !== runId)?.run_id ?? null;

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P14 ${NONCE}: records across checkpoints.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const settled = () => expect.poll(async () => (await json(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const pin = async (refs: Ref[]) => {
    const snapshot = await json(context, `${API}/sessions/${sessionId}/snapshot`);
    const answer = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
    expect(answer.status(), await answer.text()).toBeLessThan(300);
  };
  await pin([{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }]);
  assertions.push(`setup (API, not under test): session ${sessionId} pins RUN ${runId} (evidence available) + ALPHA ${alphaId}`);

  const profileBefore = await json(context, `${API}/profiles/${alphaId}`) as Profile;
  const known = new Set([...profileBefore.observations, ...profileBefore.decisions].map(idOf));
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  await send(page, "scenario:memory_propose decision=PAUSE");
  await expect(page.locator("main")).toContainText("Proposals wait for you; I record nothing.", { timeout: 180_000 });
  await settled();
  const profile1 = await json(context, `${API}/profiles/${alphaId}`) as Profile;
  const observation = profile1.observations.find((row) => !known.has(idOf(row)) && row.run_id === runId);
  const decision = profile1.decisions.find((row) => !known.has(idOf(row)) && row.decision === "PAUSE");
  expect(observation, "a new PROPOSED observation citing the run").toBeTruthy();
  expect(decision, "a new PAUSE decision").toBeTruthy();
  const obsId = idOf(observation!);
  const dcnId = idOf(decision!);
  assertions.push(`05 scenario:memory_propose → observation ${obsId} (review ${observation!.review_status}) and decision ${dcnId} PAUSE (state ${decision!.state}) in the profile of ${alphaId}`);
  expect(observation!.review_status).toBe("PROPOSED");
  expect(decision!.state).toBe("PROPOSED");

  /* Long turns until checkpoint 1. */
  await page.goto(`${ROOT}/s/${sessionId}`);
  let checkpoints: Compaction[] = [];
  let longTurns = 0;
  for (; longTurns < 18 && checkpoints.length === 0; longTurns += 1) {
    await send(page, `scenario:general long turn a${longTurns} · ${FILLER}`);
    await settled();
    checkpoints = await compactionsOf(context, sessionId);
  }
  expect(checkpoints.length, `a checkpoint after ${longTurns} long turns`).toBeGreaterThan(0);
  const c1 = checkpoints[0]!;
  const rec = (c: Compaction, id: string) => c.working_state.records.find((row) => row.record_id === id) ?? null;
  const line = (c: Compaction) => [obsId, dcnId].map((id) => { const r = rec(c, id); return r ? `${id} ${r.kind} state ${r.state} review ${r.review_status}${r.retracted ? " retracted" : ""}` : `${id} ABSENT`; }).join("; ");
  assertions.push(`checkpoint 1 ${c1.checkpoint_id} after ${longTurns} long turns (covers ${c1.covers.turn_count}, ${c1.reason ?? "reason not served"}): ${line(c1)}`);
  expect(rec(c1, obsId)).toMatchObject({ kind: "OBSERVATION", review_status: "PROPOSED", retracted: false });
  expect(rec(c1, dcnId)).toMatchObject({ kind: "DECISION", state: "PROPOSED", retracted: false });

  /* The person rejects the decision; a pin change rebases the checkpoint. */
  const rejected = await context.request.post(`${API}/decisions/${dcnId}/reject`, { headers: await headers(context), data: { reason: "QE-P14: not this time.", idempotency_key: `p14-reject-${NONCE}` } });
  expect(rejected.status(), await rejected.text()).toBeLessThan(300);
  const profile2 = await json(context, `${API}/profiles/${alphaId}`) as Profile;
  const decisionNow = profile2.decisions.find((row) => idOf(row) === dcnId)!;
  const observationNow = profile2.observations.find((row) => idOf(row) === obsId)!;
  assertions.push(`the person rejects ${dcnId} (profile route) → ${rejected.status()}; profile now: decision ${decisionNow.state}, observation review ${observationNow.review_status}`);
  if (otherRun) await pin([{ ref_kind: "RUN", ref: otherRun }]);
  else await pin([{ ref_kind: "UI_SELECTION", ref: "lane:HISTORICAL" }]);
  await page.reload();
  await send(page, "scenario:general");
  await settled();
  checkpoints = await compactionsOf(context, sessionId);
  expect(checkpoints.length, "a rebased checkpoint after the pin change").toBeGreaterThanOrEqual(2);
  const c2 = checkpoints[checkpoints.length - 1]!;
  assertions.push(`pin ${otherRun ? `RUN ${otherRun}` : "UI_SELECTION lane:HISTORICAL"} → checkpoint ${c2.checkpoint_id} (previous ${c2.previous_compaction_id}, ${c2.reason ?? "reason not served"}): ${line(c2)}`);
  expect(c2.previous_compaction_id).toBe(c1.checkpoint_id);
  expect.soft(rec(c2, obsId), "the observation carried, still PROPOSED").toMatchObject({ kind: "OBSERVATION", review_status: observationNow.review_status, retracted: false });
  expect.soft(rec(c2, dcnId), "the decision carried with the profile's state").toMatchObject({ kind: "DECISION", state: decisionNow.state });

  writeReceipt({
    test_id: "QE-P14-checkpoint-records",
    mapped_requirement_ids: ["QE-T069"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["GET /ai-native/sessions/{id}/compactions after each checkpoint", "GET /ai-native/profiles/{alpha} at each step"],
    expected_source_refs: ["GET /ai-native/profiles/{alpha} (record kind, state, review status)", "POST /ai-native/decisions/{id}/reject answer"],
    limitation: "the records come from the scripted memory_propose scenario through the real gateway; the reject is the profile route (06 Next's control is not under test here)",
  });
  await context.close();
});
