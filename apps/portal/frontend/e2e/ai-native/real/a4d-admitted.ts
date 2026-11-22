/**
 * A4-D (QA-07, D2) · the admitted branch of the full verification specs: what a search profile beyond p17 must show once
 * the owner admits it (access request AR-1: the WFO / FULL05 profiles; Modes 4 / 5 and imported search are
 * PROFILE_NOT_OPENED on the cell until then). Every check reads the run's own evidence (split / search / freeze of the
 * current-source lane, the Evidence Hub), never the record that names the run; a closed profile is a BLOCKED receipt
 * with its owner, never PASS.
 */
import { expect, type BrowserContext, type Page } from "@playwright/test";

export type SetupProfile = {
  profile_id: string; state: string; reason_code?: string | null; protocol: string; optimization_mode: string; optimization_schedule: string;
  max_span_days?: number | null;
};
export type SetupOptions = {
  profiles: SetupProfile[];
  engine_options?: { optimization_pairs: { optimization_mode: string; optimization_schedule: string; state: string; reason_code: string | null; profile_ids: string[] }[] };
};

export const MODE_4 = "mode_4_is_only_robust";
export const MODE_5 = "mode_5_full_robust";
/** The owner and category a closed profile is blocked on (A4 §4 QA-07, AR-1). */
export const AR1_BLOCKER = "Bobby · owner grant (AR-1: WFO / FULL05 search profiles; Modes 4 / 5 and imported search PROFILE_NOT_OPENED on the cell)";

/** The ENABLED advanced profiles of a mode (any schedule), as setup-options served them. */
export function admitted(setup: SetupOptions, mode: string | null): SetupProfile[] {
  return setup.profiles.filter((profile) => profile.state === "ENABLED" && profile.protocol === "advanced" && (mode === null || profile.optimization_mode === mode));
}

/** The served refusal of the Mode 4 / Mode 5 pairs (the BLOCKED evidence while the grant is pending). */
export function closedPairs(setup: SetupOptions): string[] {
  return (setup.engine_options?.optimization_pairs ?? []).filter((pair) => pair.optimization_mode === MODE_4 || pair.optimization_mode === MODE_5)
    .map((pair) => `${pair.optimization_mode} · ${pair.optimization_schedule} ${pair.state}${pair.reason_code ? ` ${pair.reason_code}` : ""}`);
}

const get = async (context: BrowserContext, path: string): Promise<any> => {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return response.json();
};

/**
 * The search the run executed, read back from its current-source evidence: the declared mode and schedule; for Mode 4
 * per-fold causal, every outer fold carries its own executed IS-only selection (`mode4_selection`, outer OOS not used,
 * strict fold-local retraining) and a published score, and Freeze orders per fold; for Mode 5, the selected candidate is
 * not the raw IS best (`roles.raw_best_is_equals_selected === false`, two different trial ids).
 */
export async function searchExecuted(context: BrowserContext, runId: string, profile: SetupProfile): Promise<string[]> {
  const lines: string[] = [];
  const base = `/api/v1/quantbt/runs/${runId}/current-source`;
  const [split, search, freeze] = [await get(context, `${base}/split`), await get(context, `${base}/search`), await get(context, `${base}/freeze`)];
  expect([split.availability?.state, search.availability?.state, freeze.availability?.state]).toEqual(["AVAILABLE", "AVAILABLE", "AVAILABLE"]);
  expect([search.search_contract.optimization_mode, search.search_contract.optimization_schedule]).toEqual([profile.optimization_mode, profile.optimization_schedule]);
  const folds = split.fold_plan.folds as { fold_id: string; score: { state: string; oos_sharpe: string | null }; mode4_selection?: Record<string, unknown> }[];
  lines.push(`run ${runId} current-source: split ${folds.length} folds (${split.fold_plan.chronology}); search ${search.search_contract.optimization_mode} · ${search.search_contract.optimization_schedule}, ledger ${search.ledger.source_trial_count} trials; freeze ${freeze.frozen_selection?.scope ?? "no frozen selection"}`);
  if (profile.optimization_mode === MODE_4) {
    expect(split.fold_plan.chronology).toBe("SOURCE_OBSERVED_ADVANCED_WFO");
    expect(folds.length).toBeGreaterThanOrEqual(2);
    for (const fold of folds) {
      expect(fold.mode4_selection, `fold ${fold.fold_id}: its own Mode 4 selection`).toMatchObject({ scope: "OUTER_FOLD_SELECTION", outer_oos_used_for_selection: false,
        causality_claim: "strict_fold_local_retraining" });
      expect(fold.score.state, `fold ${fold.fold_id}: executed (score published)`).toBe("AVAILABLE");
    }
    if (profile.optimization_schedule === "per_fold_causal") {
      expect(freeze.fold_ordering).toMatchObject({ selection_scope: "PER_FOLD", optimization_schedule: "per_fold_causal", source_claims: { oos_used_for_selection: false } });
    }
    lines.push(`Mode 4 executed per fold: ${folds.map((fold) => `${fold.fold_id} selected ${String(fold.mode4_selection?.selected_trial_id)} (IS-only, OOS ${fold.score.oos_sharpe ?? "not published"})`).join("; ")}`);
  }
  if (profile.optimization_mode === MODE_5) {
    const roles = search.selection.roles as { raw_best_is: { trial_id: string | null }; selected: { trial_id: string | null }; raw_best_is_equals_selected: boolean | null };
    expect(roles.raw_best_is_equals_selected, "Mode 5 selects a robust candidate, not the raw IS best").toBe(false);
    expect(roles.selected.trial_id).not.toBeNull();
    expect(roles.selected.trial_id).not.toBe(roles.raw_best_is.trial_id);
    lines.push(`Mode 5: selected ${roles.selected.trial_id} ≠ raw IS best ${roles.raw_best_is.trial_id} (raw_best_is_equals_selected false, objective ${search.selection.objective_kind})`);
  }
  return lines;
}

/**
 * The same run on 05: the dock's protocol row names the run's protocol, the readout's fold row equals the Hub's
 * `core.fold_navigation`, and the agent's search read of the run on the current-source lane is a READ_RECEIPT
 * (scripted provider `scenario:read_history`), i.e. Split / Search / Freeze reach 05 from the API.
 */
export async function protocolOn05(page: Page, context: BrowserContext, sessionId: string, runId: string): Promise<string[]> {
  const api = "/api/v1/quantbt/ai-native";
  const hub = await get(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  await page.goto(`/research/quantbt/ai-native/read-results/${sessionId}`);
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const protocol = page.locator("[data-results-grid] [data-result-row='protocol'] .v");
  await expect(protocol).toHaveText("advanced", { timeout: 60_000 });
  const folds = hub.core.fold_navigation as { availability: { state: string }; published_fold_count: number | null; observed_folds: string[] } | undefined;
  const foldRow = page.locator("[data-memory-readout] [data-readout-row='fold'] .v");
  if (folds?.availability.state === "AVAILABLE") {
    await expect(foldRow).toContainText(`AVAILABLE · ${folds.published_fold_count === null ? "count not published" : `${folds.published_fold_count} published`}`, { timeout: 60_000 });
  }
  await page.getByRole("tab", { name: "Conversation" }).first().click();
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:read_history tool=search lane=CURRENT_SOURCE limit=2");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(async () => {
    const activity = await get(context, `${api}/sessions/${sessionId}/activity`);
    return (activity.items as { payload?: { card?: { ref?: { run_id?: string; lane?: string }; operation_id?: string } } }[])
      .some((item) => item.payload?.card?.ref?.run_id === runId && item.payload.card.ref.lane === "CURRENT_SOURCE" && item.payload.card.operation_id === "researchCurrentSourceSearchGetV1");
  }, { timeout: 120_000 }).toBe(true);
  return [`05 on ${runId}: dock protocol "advanced"; fold row from core.fold_navigation (${folds?.availability.state ?? "not published"}); the agent's search read of the run on CURRENT_SOURCE is a READ_RECEIPT in the session activity`];
}

const RUN_ID = /\/research\/quantbt\/runs\/(rrun_[0-9a-f]{32})\/progress/;

/**
 * The person's path from 05 for one admitted profile, as A3-F walks it for the per-fold causal one: the offer names the
 * profile, `Send to full verification` opens New Run with the profile's mode and schedule, the recipe arrives selected,
 * the small A3-F span (2026-06-01 → 2026-07-15, first OOS 2026-07-01) is set, preflight admits it and Run creates one
 * run CLONE_OF the probe; then the run is waited COMPLETED (Research progress `current.effective_status`).
 */
export async function runFromOffer(page: Page, context: BrowserContext, sessionId: string, probeRun: string, profile: SetupProfile): Promise<string> {
  await page.goto(`/research/quantbt/ai-native/read-results/${sessionId}`);
  await page.getByRole("button", { name: "Actions" }).click();
  const offer = page.locator("[data-full-verification-offer]");
  await expect(offer).toContainText(profile.profile_id, { timeout: 60_000 });
  const select = page.locator("[data-full-verification-profile] select");
  if (await select.count()) await select.selectOption(profile.profile_id);
  await expect(offer).toContainText(`opens New Run on ${profile.profile_id}`);
  await page.getByRole("button", { name: "Send to full verification" }).click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new\?/, { timeout: 60_000 });
  const opened = new URL(page.url());
  expect(["from", "protocol", "mode", "schedule", "profile"].map((name) => opened.searchParams.get(name)))
    .toEqual([probeRun, "advanced", profile.optimization_mode, profile.optimization_schedule, profile.profile_id]);
  await expect(page.locator(`[data-recipe='${profile.profile_id}']`)).toHaveAttribute("data-selected", "true", { timeout: 60_000 });
  await page.getByLabel("Analysis start", { exact: true }).fill("2026-06-01");
  await page.getByLabel("Analysis end exclusive", { exact: true }).fill("2026-07-15");
  await page.getByLabel("First OOS instant", { exact: true }).fill("2026-07-01");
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
  await expect.poll(async () => (await get(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status,
    { timeout: 25 * 60_000, intervals: [10_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED)$/);
  const progress = await get(context, `/api/v1/research/runs/${runId}/progress`);
  expect(progress.current.effective_status, `run ${runId}`).toBe("COMPLETED");
  return runId;
}

/** Setup (API, not under test): 05 of this session reads `runId` instead of the run pinned before. */
export async function repin(context: BrowserContext, headers: () => Promise<Record<string, string>>, sessionId: string, from: string, to: string): Promise<void> {
  const snapshot = await get(context, `/api/v1/quantbt/ai-native/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`/api/v1/quantbt/ai-native/sessions/${sessionId}/context`, { headers: await headers(),
    data: { expected_revision: snapshot.context.revision, unpin: [{ ref_kind: "RUN", ref: from }], pin: [{ ref_kind: "RUN", ref: to }] } });
  expect(response.status(), await response.text()).toBe(200);
}
