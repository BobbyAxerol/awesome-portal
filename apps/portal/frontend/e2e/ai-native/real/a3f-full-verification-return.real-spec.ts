/**
 * A3-F · AI Native → full verification → Split / Search / Freeze → back with context (A3 §7.1–7.3, §7.6; DX-339).
 * Lane BROWSER_QUANTBT_REAL on the dev cell, after the A3 build is deployed there. Written in A3-F, selectors and steps
 * updated in A3 W2D (protocol named by the link, span derived from the copy, the run recorded on the experiment); not run
 * against that build (the packets' clones are not on the cell): every step below names what it proves.
 *
 *  1. 05 reads a completed built-in Delta fixed run pinned in a session and says, next to `Send to full verification`,
 *     the search profiles this release admits for that binding, read from `GET research/runs/setup-options`
 *     (on er_quantbt_111: p10.delta-signal-notional-wfo.v1/v2 and p10.delta-signal-notional-causal-inner.v1), plus the
 *     mode × schedule pairs nothing opens (Mode 4 / 5: PROFILE_NOT_OPENED). Nothing is posted by reading it.
 *  2. The person names the per-fold causal search in 05 (`[data-full-verification-profile]`, W2D); the button opens New Run
 *     (the native setup) with the version, `?from=<run>` (the run's declaration) and `&protocol=advanced&mode=mode_1_decay
 *     &schedule=per_fold_causal&profile=<causal>` on the Walk-forward step, and the 05 focus as history-state return
 *     context; `Back to 05 Read` is drawn there.
 *  3. W2D: after the copy lands the causal recipe arrives selected (`[data-recipe=<causal>][data-selected=true]`, no
 *     click), and the walk-forward span is either derived from the copied run's windows (`[data-walk-forward-derived]`:
 *     analysis IS start → OOS end, first OOS instant = OOS start, holdout left out; asserted against the probe's own
 *     requested spec) or asked for with its reason (`[data-walk-forward-span-needed]`); the person then sets the small
 *     span the A3-F probe used, preflights and runs it: one canonical run, CLONE_OF the probe run.
 *  4. Run Progress keeps the way back and hands the run back: `Back to 05 Read · with <run>`.
 *  5. Back on 05 the run is offered, not pinned; `Pin` is one `context.update`; the snapshot then pins it.
 *  5b. W2D: `Record as full verification` is one POST experiments/{id}/full-verifications; the server reads the CLONE_OF
 *     lineage first; the experiment axis then names the run (`[data-full-verification]`, relation, plan revision, lane,
 *     declared protocol) and the experiment read lists it; its evidence is typed until a read is persisted.
 *  6. The run's Research reads publish Split / Search / Freeze (current-source lane) with per-fold selection and the
 *     run's own claim (strict nested, OOS not used for selection), and the agent's read of the pinned run is a READ_RECEIPT
 *     of the same lane (scripted provider `scenario:read_history`).
 *
 * Not proven here: Mode 4 / Mode 5 and imported-alpha search on the cell (their recipes exist but the cell's flags leave
 * them PROFILE_NOT_OPENED; A3-F inventory), and any claim about edge: the run may well show none (A3 §7.6).
 *
 * A4-D (QA-07, D2) · the second test is the admitted branch, ready for the owner's grant (AR-1): while setup-options
 * serves no ENABLED Mode 4 / Mode 5 profile for the binding it records BLOCKED with the served pair refusals and its
 * owner (never PASS) and skips; once admitted it runs each admitted mode from 05 and asserts, from the run's own
 * current-source evidence, that Mode 4 per-fold causal was executed fold by fold and that Mode 5 selected a candidate
 * other than the raw IS best, then that 05 reads the run's protocol, fold navigation and the agent's search read.
 */
import { expect, test } from "@playwright/test";

import { AR1_BLOCKER, MODE_4, MODE_5, admitted, closedPairs, protocolOn05, repin, runFromOffer, searchExecuted, type SetupOptions } from "./a4d-admitted";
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

  /* 2. New Run, bound and copied, with the causal search named, on Walk-forward, with the way back (W2D). */
  if (enabled.length > 1) await page.locator("[data-full-verification-profile] select").selectOption(CAUSAL);
  await expect(offer).toContainText(`opens New Run on ${CAUSAL}`);
  await page.getByRole("button", { name: "Send to full verification" }).click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new\?/, { timeout: 60_000 });
  const opened = new URL(page.url());
  expect(["alpha", "av", "from", "protocol", "mode", "schedule", "profile", "step"].map((name) => opened.searchParams.get(name)))
    .toEqual([DELTA.alpha, DELTA.version, probeRun, "advanced", "mode_1_decay", "per_fold_causal", CAUSAL, "windows"]);
  expect(await page.evaluate(() => (window.history.state as { usr?: { return_context?: unknown } } | null)?.usr?.return_context)).toEqual({ origin: "ai_native_read", ref: sessionId });
  await expect(page.locator("[data-return-link]")).toHaveText("← Back to 05 Read");
  assertions.push(`New Run ${opened.search}; history state return_context ai_native_read/${sessionId}; Back to 05 Read drawn`);

  /* 3. The named recipe arrives selected over the copy; the span is derived from the copy or asked for (W2D); preflight and Run. */
  await expect(page.locator(`[data-recipe='${CAUSAL}']`)).toHaveAttribute("data-selected", "true", { timeout: 60_000 });
  await expect(page.locator("[data-linked-protocol-refused]")).toHaveCount(0);
  const probeSpec = (await (await context.request.get(`/api/v1/research/runs/${probeRun}/requested-spec`)).json()).requested_spec as
    { windows?: { is: { start: string; end_exclusive: string }; oos: { start: string; end_exclusive: string } } };
  const causalProfile = (setup.profiles as { profile_id: string; max_span_days: number | null }[]).find((p) => p.profile_id === CAUSAL)!;
  const w = probeSpec.windows;
  const spanDays = w ? (Date.parse(w.oos.end_exclusive) - Date.parse(w.is.start)) / 86_400_000 : Infinity;
  const derivable = w !== undefined && w.is.end_exclusive === w.oos.start && (causalProfile.max_span_days === null || spanDays <= causalProfile.max_span_days);
  const day = (instant: string) => instant.slice(0, 10);
  if (derivable) {
    await expect(page.locator("[data-walk-forward-derived]")).toContainText("stays outside the analysis");
    await expect(page.getByLabel("Analysis start", { exact: true })).toHaveValue(day(w!.is.start));
    await expect(page.getByLabel("Analysis end exclusive", { exact: true })).toHaveValue(day(w!.oos.end_exclusive));
    await expect(page.getByLabel("First OOS instant", { exact: true })).toHaveValue(day(w!.oos.start));
    assertions.push(`New Run: ${CAUSAL} selected over the copy; span derived from ${probeRun}'s windows (IS start → OOS end, split OOS start)`);
  } else {
    await expect(page.locator("[data-walk-forward-span-needed]")).toContainText("walk-forward span not derived");
    assertions.push(`New Run: ${CAUSAL} selected over the copy; span not derivable from ${probeRun} (said with its reason)`);
  }
  /* The person sets the small span the A3-F probe used (2 outer weekly folds after 2026-07-01, 3 trials each, inner weekly 14D rolling,
     2 inner folds) so the run stays inside the budget; the derived span above is the copy's, this one is the person's edit. */
  await page.getByLabel("Analysis start", { exact: true }).fill("2026-06-01");
  await page.getByLabel("Analysis end exclusive", { exact: true }).fill("2026-07-15");
  await page.getByLabel("First OOS instant", { exact: true }).fill("2026-07-01");
  // A3 closing 2: the copy carries inner `quarterly`, one inner fold over a 30-day outer IS (QuantBT 1.1.1 refuses
  // inner_min_folds=2, RESEARCH_PREFLIGHT_TOPOLOGY_UNSUPPORTED); weekly gives the probe's folds (3 on outer fold 0).
  await page.getByLabel("Inner frequency", { exact: true }).selectOption("weekly");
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

  /* 5b. W2D: recorded on the probe's experiment only when the snapshot has one (QE-J01's probe came from an AI Native experiment
     when it was dispatched there; a library-only probe has none, and the offer is then absent by design). */
  const experimentAxis = after.axes.experiment as { experiment_id: string } | undefined;
  if (experimentAxis && after.axes.run?.run_id === probeRun) {
    const record = page.locator("[data-record-full-verification]");
    await expect(record).toContainText(`run ${runId} · not recorded on experiment ${experimentAxis.experiment_id} yet`);
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments/${experimentAxis.experiment_id}/full-verifications`);
    await record.getByRole("button", { name: "Record as full verification" }).click();
    const receipt = await (await posted).json();
    expect(receipt.verification).toMatchObject({ run_id: runId, parent_run_id: probeRun, relation: "CLONE_OF", protocol: { protocol: "advanced", optimization_schedule: "per_fold_causal" } });
    await expect(page.locator(`[data-full-verification-run='${runId}']`)).toContainText(`CLONE_OF probe run ${probeRun}`);
    const detail = await (await context.request.get(`${API}/experiments/${experimentAxis.experiment_id}`)).json();
    expect((detail.full_verifications as { run_id: string }[]).map((row) => row.run_id)).toContain(runId);
    assertions.push(`POST full-verifications → ${receipt.verification.verification_id} CLONE_OF ${probeRun} rev ${receipt.verification.plan_revision_id}; axis + detail name ${runId}`);
  } else {
    assertions.push("no AI Native experiment links the probe run in this session: Record as full verification not offered (by design)");
  }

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
    expected_source_refs: ["GET research/runs/setup-options", "POST research/runs request lineage", "GET quantbt/runs/{id}/current-source/split|search|freeze",
      "POST ai-native/experiments/{id}/full-verifications (W2D)", "GET ai-native/experiments/{id} full_verifications (W2D)"],
    limitation: "Mode 4 / Mode 5 and imported search are PROFILE_NOT_OPENED on the cell (flags); this run is Mode 1 per-fold causal" });
  await context.close();
});

test("A4-D · admitted branch (AR-1): Mode 4 per-fold causal executed fold by fold and Mode 5 selected ≠ raw best, from the run's evidence and on 05", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const headers = async () => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const probe = (library.items as { run_id: string; binding?: { alpha_version_id?: string } | null; mode?: { protocol?: string } }[])
    .find((item) => item.binding?.alpha_version_id === DELTA.version && item.mode?.protocol === "three_window_decay");
  expect(probe, "a completed Delta fixed run (QE-J01)").toBeTruthy();
  const probeRun = probe!.run_id;
  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`A4-D ${NONCE}: Mode 4 / Mode 5 full verification`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(),
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: probeRun }, { ref_kind: "ALPHA", ref: DELTA.alpha }] } });
  expect(pinned.status()).toBe(200);
  const setupRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/research/runs/setup-options", { timeout: 60_000 });
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await page.getByRole("button", { name: "Actions" }).click();
  const setup = (await (await setupRead).json()) as SetupOptions;
  const chosen = [admitted(setup, MODE_4).find((row) => row.optimization_schedule === "per_fold_causal") ?? admitted(setup, MODE_4)[0], admitted(setup, MODE_5)[0]]
    .filter((row): row is NonNullable<typeof row> => row !== undefined);
  const base = { test_id: "A4D-mode4-mode5-admitted", mapped_requirement_ids: ["QA-07", "QE-J07", "A3-7.2", "A3-7.6"], lane: "BROWSER_QUANTBT_REAL" as const,
    actor_roles: ["ADMIN"], actors: ["cell-admin" as const], provider_mode: "TEST_ADAPTER" as const,
    expected_source_refs: ["GET research/runs/setup-options", "GET quantbt/runs/{id}/current-source/split|search|freeze", "GET quantbt/runs/{id}/evidence"] };
  if (chosen.length === 0) {
    /* The refusal branch: the evidence while the grant is pending, labelled with its owner. */
    assertions.push(`BLOCKED-with-owner: setup-options for ${DELTA.version} serves no ENABLED Mode 4 / Mode 5 profile; pairs ${closedPairs(setup).join(", ") || "none listed"}`);
    writeReceipt({ ...base, status: "BLOCKED", assertions, network: network.entries, canonical_run_refs: [probeRun], persistence_assertion_refs: [],
      blocked_by: AR1_BLOCKER, limitation: "nothing about Mode 4 / Mode 5 execution is claimed while they are PROFILE_NOT_OPENED" });
    await context.close();
    test.skip(true, "Mode 4 / Mode 5 PROFILE_NOT_OPENED on this cell (AR-1)");
    return;
  }
  const runs: string[] = [];
  let pinnedRun = probeRun;
  for (const profile of chosen) {
    const runId = await runFromOffer(page, context, sessionId, probeRun, profile);
    runs.push(runId);
    assertions.push(`${profile.profile_id} (${profile.optimization_mode} · ${profile.optimization_schedule}) from 05 → ${runId} COMPLETED, CLONE_OF ${probeRun}`);
    assertions.push(...await searchExecuted(context, runId, profile));
    await repin(context, headers, sessionId, pinnedRun, runId);
    pinnedRun = runId;
    assertions.push(...await protocolOn05(page, context, sessionId, runId));
  }
  const missing = [MODE_4, MODE_5].filter((mode) => !chosen.some((row) => row.optimization_mode === mode));
  if (missing.length > 0) assertions.push(`BLOCKED-with-owner: ${missing.join(", ")} not admitted for ${DELTA.version} (${closedPairs(setup).join(", ")})`);
  writeReceipt({ ...base, status: test.info().errors.length > 0 ? "FAIL" : missing.length > 0 ? "BLOCKED" : "PASS", assertions, network: network.entries,
    canonical_run_refs: [probeRun, ...runs], persistence_assertion_refs: ["GET research/runs/{id}/progress COMPLETED", "05 after re-pin reads the run (dock, readout, activity)"],
    blocked_by: missing.length > 0 ? AR1_BLOCKER : null,
    limitation: "a small A3-F span (two outer weekly folds); the claim is execution and selection, not edge (A3 §7.6)" });
  await context.close();
});
