/**
 * QE-J07 · search / protocol and readout (A2 §10) on the cell. AI Native
 * plans run one fixed profile (p17.imported-signal-notional.v1:
 * three_window_decay · mode_1_decay · global schedule · 1 trial); modes 4 / 5,
 * walk-forward and per-fold causal are not offered by the contract (the probe
 * and batch specs carry no mode field). This pass reads what is admitted:
 * the protocol a run actually used, fixed windows that are never called
 * folds, the agent's search / freeze / split / compare reads with their
 * typed outcomes, Open in Compare, and the typed refusal of a request that
 * names a mode. It never opens an unadmitted mode to pass. Lane
 * BROWSER_QUANTBT_REAL.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-J07: actual protocol of a run, fixed windows not folds, search/freeze/split reads, Compare, unadmitted mode refused", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const items = (library.items ?? []) as { run_id: string; binding?: { alpha_id?: string | null; alpha_version_id?: string | null } | null }[];
  const imported = items.filter((item) => item.binding?.alpha_id?.startsWith("qe-j0"));
  /* Research Compare is alpha-scoped (S12-P11): both runs come from one imported alpha (QE-J06 leaves a baseline and batch runs). */
  const byAlpha = new Map<string, typeof imported>();
  for (const item of imported) byAlpha.set(item.binding!.alpha_id!, [...(byAlpha.get(item.binding!.alpha_id!) ?? []), item]);
  const pair = [...byAlpha.values()].find((runs) => runs.length >= 2);
  expect(pair, "an imported alpha with two completed runs in the admin workspace (QE-J06 leaves them)").toBeTruthy();
  const [runA, runB] = [pair![0]!.run_id, pair![1]!.run_id];
  const alpha = pair![0]!.binding!.alpha_id!;

  /* The protocol the run actually used, from the authority (expected values never from the agent). */
  const spec = (await (await context.request.get(`/api/v1/research/runs/${runA}/requested-spec`)).json()).requested_spec;
  assertions.push(`requested spec of ${runA}: protocol ${spec.protocol} · ${spec.optimization_mode} · schedule ${spec.optimization_schedule} · trials ${spec.optuna_trials} · route ${spec.execution_route}`);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-J07 ${NONCE}: which protocol did this run use?`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const patched = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runA }, { ref_kind: "ALPHA", ref: alpha }] } });
  expect(patched.status()).toBeLessThan(300);

  /* 05: the protocol as published, fixed windows never called folds. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const main = page.locator("main");
  await expect(main).toContainText(spec.protocol, { timeout: 60_000 });
  const chip = page.locator("[data-window-chip]").first();
  await expect(chip).toHaveAttribute("title", /fixed windows are never folds/);
  await expect.soft(chip, "the window chip carries the requested spec's windows (DX-335 #28)").toContainText(spec.windows.oos.start.slice(0, 10), { timeout: 30_000 });
  await expect(main).not.toContainText(/\bfold 1\b/i);
  assertions.push(`05 shows protocol ${spec.protocol} as published; window chip "${(await chip.textContent())?.trim()}" (title: fixed windows are never folds); no fold label`);

  /* The agent's reads of search / freeze / split / compare: each a gateway tool call with its typed outcome, verbatim. */
  await send(page, "scenario:read_context");
  await expect(main).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 120_000 });
  const contextLine = /Tool results: [^.]*\./.exec((await main.textContent()) ?? "")?.[0] ?? "";
  await send(page, "scenario:read_more");
  await expect(main).toContainText("I read the pinned refs page by page.", { timeout: 180_000 });
  const moreLine = [...((await main.textContent()) ?? "").matchAll(/Tool results: [^.]*\./g)].at(-1)?.[0] ?? "";
  const exposures = await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json();
  const operations = [...new Set((exposures.items as { operation_id: string | null }[]).map((row) => row.operation_id).filter(Boolean))];
  assertions.push(`read_context (spec, search, freeze, lineage): ${contextLine}`);
  assertions.push(`read_more (capabilities, runs, lexical, alpha, compare, profile, bundle, split, replay, series, report, release candidate, progress, readout): ${moreLine}`);
  assertions.push(`exposure rows by operation: ${operations.join(", ")}`);
  expect(operations.length).toBeGreaterThan(3);

  /* Open in Compare: the person picks the second run; Research Compare opens in pair mode. */
  const openCompare = page.locator("[data-open-compare]").first();
  if (await openCompare.isEnabled().catch(() => false)) {
    await openCompare.click();
    const picker = page.getByRole("group", { name: "Compare with" });
    await expect(picker).toBeVisible({ timeout: 30_000 });
    await expect(picker.locator("[data-compare-scope]")).toContainText(alpha);
    const compared = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/research/alphas/${alpha}/compare`, { timeout: 60_000 });
    await picker.locator(`[data-compare-run='${runB}']`).getByRole("button", { name: "Compare with this run" }).click();
    await page.waitForURL(/\/research\/quantbt\/.*compare/i, { timeout: 30_000 });
    const compareResponse = await compared;
    expect(compareResponse.status(), "Research Compare reads the pair").toBe(200);
    await expect(page.locator("body")).toContainText(runB.slice(0, 13), { timeout: 60_000 });
    assertions.push(`Open in Compare lists completed runs of ${alpha} only → picked ${runB} → ${new URL(page.url()).pathname} (Research Compare, pair mode); GET /research/alphas/${alpha}/compare ${compareResponse.status()}`);
    await page.goBack();
  } else {
    assertions.push(`Open in Compare not offered: ${await openCompare.getAttribute("title").catch(() => "no reason")}`);
  }

  /* A request that names an unadmitted mode is refused typed; the server never widens the profile. */
  const h = await headers(context);
  const created = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-J07 mode 4 request", idempotency_key: `j07-x-${NONCE}` } })).json();
  const xpt = created.experiment.experiment_id as string;
  const modeRequest = await context.request.post(`${API}/experiments/${xpt}/plans`, { headers: h, data: { expected_head_plan_revision_id: null, idempotency_key: `j07-p-${NONCE}`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alpha, alpha_version_id: pair![0]!.binding!.alpha_version_id, digest: `sha256:${"0".repeat(64)}` },
      data: spec.data, windows: spec.windows, random_seed: 7, baseline_run_id: null, pins: {}, optimization_mode: "mode_4_walk_forward" } } });
  expect(modeRequest.status()).toBe(400);
  const modeCode = (await modeRequest.json()).error?.code;
  expect(modeCode).toBe("AI_NATIVE_EXPERIMENTS_INVALID");
  assertions.push(`plan request naming optimization_mode mode_4_walk_forward → ${modeRequest.status()} ${modeCode}; modes 4 / 5, walk-forward and per-fold causal are not in the AI Native contract (fixed profile p17)`);
  expect(network.entries.filter((e) => e.method === "POST" && /\/research\/runs$/.test(e.path))).toHaveLength(0);

  writeReceipt({ test_id: "QE-J07-protocol-readout",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["05 readout of a persisted run: GET /research/runs/{id}/requested-spec and the read_context receipts"],
    expected_source_refs: ["GET /research/runs/{id}/requested-spec (protocol, optimization mode, schedule, trials)", "POST /ai-native/experiments/{id}/plans refusal for mode_4_walk_forward"],
    blocked_by: "consumer gap · modes 4 / 5 and walk-forward not in the AI Native experiment contract (decision DX-339)", mapped_requirement_ids: ["QE-J07"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL", // a soft expectation that failed makes the receipt FAIL
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runA, runB],
    limitation: "AI Native plans admit one fixed profile (p17 three_window_decay · mode_1_decay · 1 trial): search trials, raw best vs selected, folds and modes 4 / 5 are refused by the AI Native contract (a consumer gap, not NOT_APPLICABLE); Search / Freeze / Split render only as agent tool receipts on 05, not as screens (Research owns those screens)" });
  await context.close();
});
