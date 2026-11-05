/**
 * A3 W2D · the full verification is recorded on the experiment the probe belonged to (A3 §7.1, §7.6).
 * Lane BROWSER_QUANTBT_REAL on the dev cell, after the A3 wave-2 build is deployed there. Written in W2D, not run against
 * that build (the packet's clone is not on the cell): every step names what it proves.
 *
 *  1. An AI Native experiment of the admin (QE-J03/J04 leave one) whose probe command linked a COMPLETED run; its session's
 *     05 pins that probe run. Nothing is posted by reading.
 *  2. `Send to full verification` opens New Run on the probe's copy (`?from=`). The probe is an imported p17 run: the cell
 *     admits only p17 for imported alphas (A3-F inventory), so the offer names no search and the link carries no protocol;
 *     the copy is a fixed three-window re-run, CLONE_OF the probe, created through New Run's own preflight and Run.
 *  3. Back on 05 with the run: `Record as full verification` is one POST experiments/{id}/full-verifications; the server
 *     answers 201 with relation CLONE_OF, the probe's plan revision and command, the lane and the declared protocol; a
 *     repeat answers 200 replayed with the same row.
 *  4. The experiment axis names it (`[data-full-verification-run]`), with its evidence typed while it is not read (or the
 *     receipt's state once read); `GET experiments/{id}` lists it; 06 of the same session draws the same line.
 *  (The agent's `experiments.read` section `full_verifications` is proven in the control-api unit
 *  `ai-native-a3w2d-full-verification.spec.ts`: the scripted provider has no scenario that only reads an experiment.)
 *  6. Fault: recording a run that is not a copy of the probe (another completed run of the workspace) answers 409
 *     FULL_VERIFICATION_NOT_A_CLONE (or 409 FULL_VERIFICATION_VERSION_MISMATCH for another version) and writes nothing.
 *
 * A4-D (QA-07, D2) · the second test is the imported-search admitted branch, ready for the owner's grant (AR-1): while
 * setup-options serves no ENABLED advanced profile for the imported probe's version it records BLOCKED with its owner
 * (never PASS) and skips; once one is admitted it runs it from 05, asserts the search the run executed from its own
 * current-source evidence (per fold for Mode 4, selected ≠ raw best for Mode 5), that 05 reads it, and records it on the
 * probe's experiment.
 */
import { expect, test } from "@playwright/test";

import { AR1_BLOCKER, admitted, closedPairs, protocolOn05, repin, runFromOffer, searchExecuted, type SetupOptions } from "./a4d-admitted";
import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const RUN_ID = /\/research\/quantbt\/runs\/(rrun_[0-9a-f]{32})\/progress/;

test.setTimeout(30 * 60_000);

test("A3 W2D: the copy made from 05 is recorded on the probe's experiment and read back on 05, 06 and by the agent", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const headers = async () => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

  /* 1. The newest experiment of the admin with an ADMITTED probe whose run COMPLETED, and its session. */
  /* The list pages at 50 (A3 closing 2: the cell held 77 experiments, the J03/J04 ones past the first page); every page is read. */
  const items: { experiment_id: string; session_id: string | null }[] = [];
  for (let cursor: string | null = null, pages = 0; pages < 20; pages += 1) {
    const listPage = await (await context.request.get(`${API}/experiments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).json();
    items.push(...(listPage.items as typeof items));
    cursor = listPage.continuation as string | null;
    if (cursor === null) break;
  }
  let found: { experimentId: string; sessionId: string; probeRun: string } | null = null;
  for (const item of items) {
    if (item.session_id === null) continue;
    const detail = await (await context.request.get(`${API}/experiments/${item.experiment_id}`)).json();
    const admitted = (detail.commands as { state: string; run_id: string | null }[]).find((command) => command.state === "ADMITTED" && command.run_id);
    if (!admitted) continue;
    const progress = await (await context.request.get(`/api/v1/research/runs/${admitted.run_id}/progress`)).json();
    /* Closing 3: the progress body says the run's state in `current.effective_status` (as every other real spec reads it); `status` /
       `run.status` are not fields of it, so the old predicate found no COMPLETED run among 55 admitted ones. */
    if (progress.current?.effective_status !== "COMPLETED") continue;
    found = { experimentId: item.experiment_id, sessionId: item.session_id, probeRun: admitted.run_id! };
    break;
  }
  expect(found, "an AI Native experiment with a COMPLETED probe run (QE-J03/J04)").not.toBeNull();
  const { experimentId, sessionId, probeRun } = found!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot?experiment_id=${experimentId}`)).json();
  if (!(snapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).some((ref) => ref.ref_kind === "RUN" && ref.ref === probeRun)) {
    const pin = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(),
      data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: probeRun }] } });
    expect(pin.status()).toBe(200);
  }
  assertions.push(`experiment ${experimentId} (session ${sessionId}) linked probe run ${probeRun}`);

  /* 2. Send to full verification → New Run copy → preflight → Run (CLONE_OF the probe). */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await page.getByRole("button", { name: "Actions" }).click();
  await expect(page.locator("[data-full-verification-offer]")).toContainText("full verification on", { timeout: 60_000 });
  await page.getByRole("button", { name: "Send to full verification" }).click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new\?/, { timeout: 60_000 });
  expect(new URL(page.url()).searchParams.get("from")).toBe(probeRun);
  await page.locator("[data-step-pill='review']").click();
  const preflight = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/preflights");
  await page.locator("[data-action='preflight']").click();
  const preflightBody = await (await preflight).json();
  expect(preflightBody.may_create_run, JSON.stringify(preflightBody.run_admission)).toBe(true);
  const create = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/runs");
  await page.locator("[data-action='create-run']").click();
  expect(((await create).request().postDataJSON() as { lineage?: unknown }).lineage).toEqual({ relation: "CLONE_OF", parent_run_id: probeRun });
  await page.waitForURL(RUN_ID, { timeout: 60_000 });
  const runId = RUN_ID.exec(page.url())![1]!;
  assertions.push(`New Run copy of ${probeRun} → ${runId} (CLONE_OF)`);

  /* 3. Back on 05 with the run (still running is fine: the record does not wait for evidence); one POST. */
  await page.locator("[data-return-link]").click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`));
  const record = page.locator("[data-record-full-verification]");
  await expect(record).toContainText(`run ${runId} · not recorded on experiment ${experimentId} yet`);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments/${experimentId}/full-verifications`);
  await record.getByRole("button", { name: "Record as full verification" }).click();
  const answer = await posted;
  expect(answer.status()).toBe(201);
  const receipt = await answer.json();
  expect(receipt.verification).toMatchObject({ experiment_id: experimentId, run_id: runId, parent_run_id: probeRun, relation: "CLONE_OF" });
  const again = await context.request.post(`${API}/experiments/${experimentId}/full-verifications`, { headers: await headers(),
    data: { run_id: runId, parent_run_id: probeRun, lane: receipt.verification.lane, idempotency_key: `w2d-real-${Date.now().toString(36)}` } });
  expect([again.status(), (await again.json()).verification.verification_id]).toEqual([200, receipt.verification.verification_id]);
  assertions.push(`POST full-verifications 201 ${receipt.verification.verification_id} rev ${receipt.verification.plan_revision_id} cmd ${receipt.verification.command_id}; repeat 200 same row`);

  /* 4. The axis, the experiment read and 06 name it; evidence typed until read. */
  const line = page.locator(`[data-full-verification-run='${runId}']`);
  await expect(line).toContainText(`CLONE_OF probe run ${probeRun} · plan revision ${receipt.verification.plan_revision_id}`);
  const evidence = await line.getAttribute("data-full-verification");
  expect(["NOT_OBSERVED", "PENDING", "AVAILABLE", "PARTIAL", "UNAVAILABLE_IN_LANE", "ABSENT"]).toContain(evidence);
  const after = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot?experiment_id=${experimentId}`)).json();
  expect(after.axes.experiment.full_verification).toMatchObject({ run_id: runId, parent_run_id: probeRun, relation: "CLONE_OF" });
  const detail = await (await context.request.get(`${API}/experiments/${experimentId}`)).json();
  expect((detail.full_verifications as { run_id: string }[])[0]?.run_id).toBe(runId);
  await page.goto(`${ROOT}/next/${sessionId}`); // closing 3 rerun: 06 is `next/:sessionId` (AiNativeModule); `next-version` fell to the catch-all and 00
  await expect(page.locator(`[data-full-verification-run='${runId}']`)).toBeVisible({ timeout: 60_000 });
  assertions.push(`axis full_verification ${runId} evidence ${evidence}; experiment read lists it; 06 draws it`);

  /* 6. Fault: a run that is not a copy of the probe is refused, nothing written. */
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const other = (library.items as { run_id: string }[]).find((item) => item.run_id !== probeRun && item.run_id !== runId);
  if (other) {
    const refused = await context.request.post(`${API}/experiments/${experimentId}/full-verifications`, { headers: await headers(),
      data: { run_id: other.run_id, parent_run_id: probeRun, lane: "HISTORICAL", idempotency_key: `w2d-real-x-${Date.now().toString(36)}` } });
    expect(refused.status()).toBe(409);
    expect(["FULL_VERIFICATION_NOT_A_CLONE", "FULL_VERIFICATION_VERSION_MISMATCH"]).toContain((await refused.json()).error.code);
    const still = await (await context.request.get(`${API}/experiments/${experimentId}`)).json();
    expect((still.full_verifications as { run_id: string }[]).map((row) => row.run_id)).not.toContain(other.run_id);
    assertions.push(`fault: ${other.run_id} refused 409, not recorded`);
  }

  writeReceipt({ test_id: "A3W2D-experiment-full-verification", mapped_requirement_ids: ["DX-339", "A3-7.1", "A3-7.6"],
    lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL", actor_roles: ["ADMIN"], actors: ["cell-admin"],
    provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [probeRun, runId],
    persistence_assertion_refs: ["GET ai-native/experiments/{id} full_verifications", "GET sessions/{id}/snapshot axes.experiment.full_verification"],
    expected_source_refs: ["POST ai-native/experiments/{id}/full-verifications", "POST research/runs request lineage"],
    limitation: "imported probes admit only p17 on the cell, so the recorded copy is a fixed re-run; a search copy is proven by a3f-full-verification-return when its probe is an experiment's" });
  await context.close();
});

test("A4-D · admitted branch (AR-1): imported search beyond p17 executed, read from the run's evidence, on 05 and on the experiment", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const headers = async () => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
  const items: { experiment_id: string; session_id: string | null }[] = [];
  for (let cursor: string | null = null, pages = 0; pages < 20; pages += 1) {
    const listPage = await (await context.request.get(`${API}/experiments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).json();
    items.push(...(listPage.items as typeof items));
    cursor = listPage.continuation as string | null;
    if (cursor === null) break;
  }
  let found: { experimentId: string; sessionId: string; probeRun: string } | null = null;
  for (const item of items) {
    if (item.session_id === null) continue;
    const detail = await (await context.request.get(`${API}/experiments/${item.experiment_id}`)).json();
    const linked = (detail.commands as { state: string; run_id: string | null }[]).find((command) => command.state === "ADMITTED" && command.run_id);
    if (!linked) continue;
    const progress = await (await context.request.get(`/api/v1/research/runs/${linked.run_id}/progress`)).json();
    if (progress.current?.effective_status !== "COMPLETED") continue;
    found = { experimentId: item.experiment_id, sessionId: item.session_id, probeRun: linked.run_id! };
    break;
  }
  expect(found, "an AI Native experiment with a COMPLETED imported probe run (QE-J03/J04)").not.toBeNull();
  const { experimentId, sessionId, probeRun } = found!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot?experiment_id=${experimentId}`)).json();
  if (!(snapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).some((ref) => ref.ref_kind === "RUN" && ref.ref === probeRun)) {
    const pin = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(),
      data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: probeRun }] } });
    expect(pin.status()).toBe(200);
  }
  const setupRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/research/runs/setup-options", { timeout: 60_000 });
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await page.getByRole("button", { name: "Actions" }).click();
  const setup = (await (await setupRead).json()) as SetupOptions;
  const profile = admitted(setup, null)[0];
  const base = { test_id: "A4D-imported-search-admitted", mapped_requirement_ids: ["QA-07", "QE-J07", "A3-7.1", "A3-7.6"], lane: "BROWSER_QUANTBT_REAL" as const,
    actor_roles: ["ADMIN"], actors: ["cell-admin" as const], provider_mode: "TEST_ADAPTER" as const,
    expected_source_refs: ["GET research/runs/setup-options", "GET quantbt/runs/{id}/current-source/split|search|freeze", "POST ai-native/experiments/{id}/full-verifications"] };
  if (!profile) {
    /* The refusal branch: the imported probe admits p17 only; the evidence while the grant is pending, labelled with its owner. */
    assertions.push(`BLOCKED-with-owner: setup-options for the imported probe ${probeRun} serves no ENABLED advanced profile (${setup.profiles.map((row) => `${row.profile_id} ${row.state}${row.reason_code ? ` ${row.reason_code}` : ""}`).join(", ")}); pairs ${closedPairs(setup).join(", ") || "none listed"}`);
    writeReceipt({ ...base, status: "BLOCKED", assertions, network: network.entries, canonical_run_refs: [probeRun], persistence_assertion_refs: [],
      blocked_by: AR1_BLOCKER, limitation: "nothing about imported search is claimed while it is PROFILE_NOT_OPENED" });
    await context.close();
    test.skip(true, "imported search PROFILE_NOT_OPENED on this cell (AR-1)");
    return;
  }
  const runId = await runFromOffer(page, context, sessionId, probeRun, profile);
  assertions.push(`${profile.profile_id} (${profile.optimization_mode} · ${profile.optimization_schedule}) from 05 → ${runId} COMPLETED, CLONE_OF ${probeRun}`);
  assertions.push(...await searchExecuted(context, runId, profile));
  const recorded = await context.request.post(`${API}/experiments/${experimentId}/full-verifications`, { headers: await headers(),
    data: { run_id: runId, parent_run_id: probeRun, lane: "CURRENT_SOURCE", idempotency_key: `a4d-imported-${Date.now().toString(36)}` } });
  expect(recorded.status(), await recorded.text()).toBe(201);
  const verification = (await recorded.json()).verification;
  expect(verification.protocol).toMatchObject({ protocol: "advanced", optimization_mode: profile.optimization_mode, optimization_schedule: profile.optimization_schedule });
  const detail = await (await context.request.get(`${API}/experiments/${experimentId}`)).json();
  expect((detail.full_verifications as { run_id: string }[]).map((row) => row.run_id)).toContain(runId);
  assertions.push(`recorded on ${experimentId}: ${verification.verification_id} protocol ${JSON.stringify(verification.protocol)}; the experiment read lists it`);
  await repin(context, headers, sessionId, probeRun, runId);
  assertions.push(...await protocolOn05(page, context, sessionId, runId));
  writeReceipt({ ...base, status: test.info().errors.length === 0 ? "PASS" : "FAIL", assertions, network: network.entries, canonical_run_refs: [probeRun, runId],
    persistence_assertion_refs: ["GET research/runs/{id}/progress COMPLETED", "GET ai-native/experiments/{id} full_verifications", "05 after re-pin reads the run"],
    limitation: "a small A3-F span; the claim is execution and selection, not edge (A3 §7.6)" });
  await context.close();
});
