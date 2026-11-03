/**
 * A3-F · A3 §7.6: the agent's Search and Freeze reads of a full-verification run keep the selection's scope.
 *
 * The bodies are what the dev cell (er_quantbt_111, images of 6f305579) served on 2026-11-03 for two built-in Delta runs
 * created through the public run API: `rrun_1706551e567797c43768de3842dfc32a` (p10.delta-signal-notional-causal-inner.v1,
 * mode_1_decay · per_fold_causal, 2 outer folds × 3 trials, A3-F probe) and `rrun_787ef3bcd29988b448a86d2f15f5b920`
 * (p10.delta-signal-notional-wfo.v1, mode_1_decay · global, 2 folds, 3 trials, an S12 lane run). They pass the same
 * upstream schemas the REAL readers validate with.
 *
 * What is proven: a per-fold causal selection reaches the model as the per-fold deployment it is (scope, fold, study-local
 * ordinal, every trial's fold), never as one run-global θ; a global calibration keeps its own claim (`oos_used_for_selection:
 * true`, retrospective), so nothing downstream can call it independent OOS. Readers pass bodies verbatim; this pins it.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { buildManifest } from "../src/ai-native/context/manifest";
import { AI_NATIVE_FREEZE_READER, ResearchFreezeReader } from "../src/ai-native/context/readers/freeze";
import { AI_NATIVE_SEARCH_READER, ResearchSearchReader } from "../src/ai-native/context/readers/search";
import type { ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, type ToolExecutionContext, type ToolExecutionOutput } from "../src/ai-native/gateway/tools";
import { AiNativeReadReceiptSchema, type AiNativeContextRef } from "../src/ai-native/session.contract";

const CAUSAL = "rrun_1706551e567797c43768de3842dfc32a";
const GLOBAL = "rrun_787ef3bcd29988b448a86d2f15f5b920";
const MEMBER = { isMember: vi.fn(async () => true) };
const body = (name: string) => JSON.parse(readFileSync(resolve(__dirname, "fixtures/a3f", name), "utf8")) as Record<string, unknown>;

function context(runId: string): ToolExecutionContext {
  const pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: runId }];
  return {
    contextRevision: 2, manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: pins }),
    pinnedRefs: pins, actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: 1_793_700_000_000,
  };
}

function executor(map: Record<symbol, unknown>) {
  const resolver: ToolReaderResolver = { get: <T>(token: symbol) => (map[token] as T | undefined) ?? null };
  return new AiNativeToolExecutor(null, resolver);
}

/** Every page of one read, following the receipt's continuation (bounded). */
async function drain(run: (continuation?: string) => Promise<ToolExecutionOutput>): Promise<Record<string, unknown>[]> {
  const pages: Record<string, unknown>[] = [];
  let continuation: string | undefined;
  for (let index = 0; index < 200; index += 1) {
    const output = await run(continuation);
    pages.push(JSON.parse(output.content) as Record<string, unknown>);
    const receipt = AiNativeReadReceiptSchema.parse(output.card);
    if (receipt.complete || receipt.continuation === null) return pages;
    continuation = receipt.continuation;
  }
  throw new Error("continuation did not terminate");
}

const searchReader = (served: Record<string, unknown>) =>
  new ResearchSearchReader({ detail: vi.fn() } as never, { search: vi.fn(async () => served) } as never, MEMBER);
const freezeReader = (served: Record<string, unknown>) =>
  new ResearchFreezeReader({ detail: vi.fn() } as never, { freeze: vi.fn(async () => served), whatIfBasis: vi.fn() } as never, MEMBER);

describe("A3-F · per-fold causal selection reaches the agent per fold", () => {
  it("research.read_search: the selection is the last fold's deployment with a study-local ordinal, and every trial keeps its fold", async () => {
    const served = body("cell-causal-inner.current-source-search.json");
    const tools = executor({ [AI_NATIVE_SEARCH_READER]: searchReader(served) });
    const pages = await drain((continuation) => tools.execute("research.read_search", { run_id: CAUSAL, lane: "CURRENT_SOURCE", ...(continuation ? { continuation } : {}) }, context(CAUSAL)));
    const first = pages[0]!;
    expect(first.selection).toEqual(served.selection);
    expect(first.selection).toMatchObject({ scope: "LAST_FOLD_DEPLOYMENT", fold_id: "1", selected_trial_ordinal_scope: "STUDY_LOCAL" });
    expect((first.selection as { roles: { raw_best_is: { reason_code: string } } }).roles.raw_best_is.reason_code).toBe("PER_FOLD_STUDIES_HAVE_NO_RUN_GLOBAL_RAW_BEST");
    const contract = pages.map((page) => page.search_contract).find(Boolean) as Record<string, unknown>;
    expect(contract).toMatchObject({ optimization_schedule: "per_fold_causal", n_studies: 2, optuna_trials_scope: "per_fold" });
    const trials = pages.flatMap((page) => (page["ledger.trials"] as Array<{ trial_id: string; facts: { fold_scope: { kind: string; fold_id: string } } }> | undefined) ?? []);
    expect(trials.map((trial) => trial.trial_id)).toEqual(["study_0.trial_0", "study_0.trial_1", "study_0.trial_2", "study_1.trial_0", "study_1.trial_1", "study_1.trial_2"]);
    expect(trials.map((trial) => `${trial.facts.fold_scope.kind}:${trial.facts.fold_scope.fold_id}`)).toEqual(["FOLD:0", "FOLD:0", "FOLD:0", "FOLD:1", "FOLD:1", "FOLD:1"]);
  });

  it("research.read_freeze: the frozen selection names its fold scope and the claims say per-fold, OOS not used for selection", async () => {
    const served = body("cell-causal-inner.current-source-freeze.json");
    const tools = executor({ [AI_NATIVE_FREEZE_READER]: freezeReader(served) });
    const pages = await drain((continuation) => tools.execute("research.read_freeze", { run_id: CAUSAL, lane: "CURRENT_SOURCE", ...(continuation ? { continuation } : {}) }, context(CAUSAL)));
    expect(pages[0]!.frozen_selection).toEqual(served.frozen_selection);
    expect(pages[0]!.frozen_selection).toMatchObject({ scope: "LAST_FOLD_DEPLOYMENT", fold_id: "1" });
    const ordering = pages.map((page) => page.fold_ordering).find(Boolean) as Record<string, unknown>;
    expect(ordering).toMatchObject({ selection_scope: "PER_FOLD", optimization_schedule: "per_fold_causal",
      source_claims: { causality_claim: "strict_nested_fold_local_retraining", oos_used_for_selection: false } });
  });
});

describe("A3-F · a global walk-forward calibration keeps its own claim", () => {
  it("research.read_freeze of a global WFO: selection RUN_GLOBAL, OOS used for selection, retrospective; read verbatim", async () => {
    const served = body("cell-wfo-global.current-source-freeze.json");
    const tools = executor({ [AI_NATIVE_FREEZE_READER]: freezeReader(served) });
    const pages = await drain((continuation) => tools.execute("research.read_freeze", { run_id: GLOBAL, lane: "CURRENT_SOURCE", ...(continuation ? { continuation } : {}) }, context(GLOBAL)));
    expect(pages[0]!.frozen_selection).toMatchObject({ selected_trial_ordinal_scope: "RUN_GLOBAL" });
    const ordering = pages.map((page) => page.fold_ordering).find(Boolean) as Record<string, unknown>;
    expect(ordering).toMatchObject({ selection_scope: "GLOBAL", source_claims: { causality_claim: "retrospective_global_calibration", oos_used_for_selection: true } });
  });

  it("research.read_search of a global WFO: one run-global selection over 3 trials, read verbatim", async () => {
    const served = body("cell-wfo-global.current-source-search.json");
    const tools = executor({ [AI_NATIVE_SEARCH_READER]: searchReader(served) });
    const pages = await drain((continuation) => tools.execute("research.read_search", { run_id: GLOBAL, lane: "CURRENT_SOURCE", ...(continuation ? { continuation } : {}) }, context(GLOBAL)));
    expect(pages[0]!.selection).toEqual(served.selection);
    expect(pages[0]!.selection).toMatchObject({ selected_trial_ordinal_scope: "RUN_GLOBAL" });
    expect(pages.map((page) => page.search_contract).find(Boolean)).toMatchObject({ optimization_schedule: "global", n_studies: 1 });
  });
});
