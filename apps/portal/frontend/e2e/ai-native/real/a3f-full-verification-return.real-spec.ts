/**
 * A3-F · AI Native → full verification → Split / Search / Freeze → back with context (A3 §7.1–7.3, §7.6; DX-339).
 * Lane BROWSER_QUANTBT_REAL on the dev cell, after the A3 build is deployed there. Written in A3-F, not run against
 * that build (the packet's clone is not on the cell): every step below names what it proves.
 *
 *  1. 05 reads a completed built-in Delta fixed run pinned in a session and says, next to `Send to full verification`,
 *     the search profiles this release admits for that binding, read from `GET research/runs/setup-options`
 *     (on er_quantbt_111: p10.delta-signal-notional-wfo.v1/v2 and p10.delta-signal-notional-causal-inner.v1), plus the
 *     mode × schedule pairs nothing opens (Mode 4 / 5: PROFILE_NOT_OPENED). Nothing is posted by reading it.
 *  2. The button opens New Run (the native setup) with the version, `?from=<run>` (the run's declaration) on the
 *     Optimization step, and the 05 focus as history-state return context; `Back to 05 Read` is drawn there.
 *  3. The person picks the admitted per-fold causal recipe (Mode 1 · per_fold_causal, 3 trials per outer fold) in New Run,
 *     preflights and runs it: one canonical run, CLONE_OF the probe run, through New Run's own preflight and Run.
 *  4. Run Progress keeps the way back and hands the run back: `Back to 05 Read · with <run>`.
 *  5. Back on 05 the run is offered, not pinned; `Pin` is one `context.update`; the snapshot then pins it.
 *  6. The run's Research reads publish Split / Search / Freeze (current-source lane) with per-fold selection and the
 *     run's own claim (strict nested, OOS not used for selection), and the agent's read of the pinned run is a READ_RECEIPT
 *     of the same lane (scripted provider `scenario:read_history`).
 *
 * Not proven here: Mode 4 / Mode 5 and imported-alpha search on the cell (their recipes exist but the cell's flags leave
 * them PROFILE_NOT_OPENED; A3-F inventory), and any claim about edge: the run may well show none (A3 §7.6).
 */
import { expect, test } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const DELTA = { alpha: "delta-rsi-polynomial-alpha", version: "av_delta_rsi_polynomial_alpha_1_0_0" };
const CAUSAL = "p10.delta-signal-notional-causal-inner.v1";
const RUN_ID = /\/research\/quantbt\/runs\/(rrun_[0-9a-f]{32})\/progress/;
const NONCE = Date.now().toString(36);

test.setTimeout(30 * 60_000);

test("A3-F: 05 → Send to full verification → native per-fold causal run → Split/Search/Freeze → back to 05 with the run", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const headers = async () => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

  /* The probe run 05 reads: a completed built-in Delta fixed run of the admin's workspace (QE-J01 leaves one). */
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const probe = (library.items as { run_id: string; binding?: { alpha_version_id?: string } | null; mode?: { protocol?: string } }[])
    .find((item) => item.binding?.alpha_version_id === DELTA.version && item.mode?.protocol === "three_window_decay");
  expect(probe, "a completed Delta fixed run (QE-J01)").toBeTruthy();
  const probeRun = probe!.run_id;

  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`A3-F ${NONCE}: verify this run fully`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(),
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: probeRun }, { ref_kind: "ALPHA", ref: DELTA.alpha }] } });
  expect(pinned.status()).toBe(200);
  assertions.push(`session ${sessionId} pins probe run ${probeRun} and ${DELTA.alpha}`);

  /* 1. 05 says what the release admits for this binding. */
  const setupRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/research/runs/setup-options", { timeout: 60_000 });
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await page.getByRole("button", { name: "Actions" }).click();
  const setup = await (await setupRead).json();
  const offer = page.locator("[data-full-verification-offer]");
  await expect(offer).toContainText(CAUSAL, { timeout: 60_000 });
  const enabled = (setup.profiles as { profile_id: string; state: string; protocol: string }[]).filter((p) => p.state === "ENABLED" && p.protocol === "advanced").map((p) => p.profile_id);
  for (const id of enabled) await expect(offer).toContainText(id);
  await expect(offer).toContainText("walk-forward is not independent OOS");
  assertions.push(`05 offer names the ENABLED advanced profiles GET setup-options served: ${enabled.join(", ")}`);

  /* 2. New Run, bound and copied, on Optimization, with the way back. */
  await page.getByRole("button", { name: "Send to full verification" }).click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new\?/, { timeout: 60_000 });
  const opened = new URL(page.url());
  expect([opened.searchParams.get("alpha"), opened.searchParams.get("av"), opened.searchParams.get("from"), opened.searchParams.get("step")])
    .toEqual([DELTA.alpha, DELTA.version, probeRun, "optimization"]);
  expect(await page.evaluate(() => (window.history.state as { usr?: { return_context?: unknown } } | null)?.usr?.return_context)).toEqual({ origin: "ai_native_read", ref: sessionId });
  await expect(page.locator("[data-return-link]")).toHaveText("← Back to 05 Read");
  assertions.push(`New Run ${opened.search}; history state return_context ai_native_read/${sessionId}; Back to 05 Read drawn`);

  /* 3. The native recipe, preflight and Run (New Run's own controls). */
  await page.locator("[data-step-pill='windows']").click();
  await page.locator(`[data-recipe='${CAUSAL}']`).click();
  /* A copied three-window declaration has no walk-forward span: the person types the one the A3-F probe used
     (2 outer weekly folds after 2026-07-01, 3 trials each, inner 14D rolling, 2 inner folds); nothing is inferred. */
  await page.getByLabel("Analysis start", { exact: true }).fill("2026-06-01T00:00");
  await page.getByLabel("Analysis end exclusive", { exact: true }).fill("2026-07-15T00:00");
  await page.getByLabel("First OOS instant", { exact: true }).fill("2026-07-01T00:00");
  await page.getByLabel("Inner window mode", { exact: true }).selectOption("rolling");
  await page.getByLabel("Inner train width", { exact: true }).fill("14D");
  await page.getByLabel("Minimum inner folds", { exact: true }).fill("2");
  await page.locator("[data-step-pill='review']").click();
  await expect(page.locator("[data-return-link]")).toHaveText("← Back to 05 Read");
  const preflight = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/preflights");
  await page.locator("[data-action='preflight']").click();
  const preflightBody = await (await preflight).json();
  expect(preflightBody.may_create_run, JSON.stringify(preflightBody.run_admission)).toBe(true);
  const create = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/runs");
  await page.locator("[data-action='create-run']").click();
  const createRequest = (await create).request().postDataJSON() as { lineage?: { relation: string; parent_run_id: string } };
  expect(createRequest.lineage).toEqual({ relation: "CLONE_OF", parent_run_id: probeRun });
  await page.waitForURL(RUN_ID, { timeout: 60_000 });
  const runId = RUN_ID.exec(page.url())![1]!;
  assertions.push(`preflight may_create_run true; POST runs CLONE_OF ${probeRun} → ${runId}`);

  /* 4. Run Progress keeps the way back with the run. */
  await expect(page.locator(`[data-return-link][data-returned-run='${runId}']`)).toHaveText(`← Back to 05 Read · with ${runId}`);
  const deadline = Date.now() + 20 * 60_000;
  for (;;) {
    const pill = await page.locator("[data-status-pill]").first().getAttribute("data-status-pill").catch(() => null);
    if (pill === "FAILED" || pill === "CANCELLED") throw new Error(`run ${runId} ended ${pill}`);
    if (pill === "COMPLETED") break;
    if (Date.now() > deadline) throw new Error(`run ${runId} not COMPLETED in time`);
    await page.waitForTimeout(5_000);
  }
  const progress = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
  expect([progress.run.execution_profile_id, progress.run.schedule]).toEqual([CAUSAL, "per_fold_causal"]);

  /* 5. Back on 05: offered, then pinned by the person. */
  await page.locator("[data-return-link]").click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`));
  const offered = page.locator("[data-returned-run]");
  await expect(offered).toContainText(`back from Research with run ${runId}`);
  const before = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect((before.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((r) => r.ref_kind === "RUN").map((r) => r.ref)).toEqual([probeRun]);
  const patch = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await offered.getByRole("button", { name: `Pin ${runId}` }).click();
  expect((await patch).status()).toBe(200);
  const after = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect((after.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((r) => r.ref_kind === "RUN").map((r) => r.ref)).toEqual([runId]);
  assertions.push(`05 offered ${runId} (not pinned: snapshot still ${probeRun}); Pin → PATCH context 200 → snapshot pins ${runId}`);

  /* 6. Split / Search / Freeze of the run, and the agent's read of it. */
  const read = async (path: string) => (await context.request.get(`/api/v1/quantbt/runs/${runId}/current-source/${path}`)).json();
  const [split, search, freeze] = [await read("split"), await read("search"), await read("freeze")];
  expect([split.availability.state, search.availability.state, freeze.availability.state]).toEqual(["AVAILABLE", "AVAILABLE", "AVAILABLE"]);
  expect(search.search_contract.optimization_schedule).toBe("per_fold_causal");
  expect(freeze.fold_ordering).toMatchObject({ selection_scope: "PER_FOLD", source_claims: { oos_used_for_selection: false } });
  assertions.push(`current-source split ${split.fold_plan.folds.length} folds · search ${search.ledger.source_trial_count} trials per_fold · freeze ${freeze.frozen_selection.scope} fold ${freeze.frozen_selection.fold_id}`);
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:read_history tool=search lane=CURRENT_SOURCE limit=2");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(async () => {
    const activity = await (await context.request.get(`${API}/sessions/${sessionId}/activity`)).json();
    return (activity.items as { payload?: { card?: { ref?: { run_id?: string; lane?: string }; operation_id?: string } } }[])
      .some((item) => item.payload?.card?.ref?.run_id === runId && item.payload.card.ref.lane === "CURRENT_SOURCE" && item.payload.card.operation_id === "researchCurrentSourceSearchGetV1");
  }, { timeout: 120_000 }).toBe(true);
  assertions.push(`agent research.read_search of ${runId} CURRENT_SOURCE is a READ_RECEIPT in the session activity`);

  writeReceipt({ test_id: "A3F-full-verification-return", mapped_requirement_ids: ["DX-339", "A3-7.1", "A3-7.2", "A3-7.6", "QE-T012"],
    lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL", actor_roles: ["ADMIN"], actors: ["cell-admin"],
    provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [probeRun, runId],
    persistence_assertion_refs: ["GET sessions/{id}/snapshot before and after Pin", "GET research/runs/{id}/progress"],
    expected_source_refs: ["GET research/runs/setup-options", "POST research/runs request lineage", "GET quantbt/runs/{id}/current-source/split|search|freeze"],
    limitation: "Mode 4 / Mode 5 and imported search are PROFILE_NOT_OPENED on the cell (flags); this run is Mode 1 per-fold causal" });
  await context.close();
});
