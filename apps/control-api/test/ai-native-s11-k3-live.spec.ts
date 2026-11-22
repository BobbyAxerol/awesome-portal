/**
 * S11-K3 · provider smoke runner live checks and exit codes, benchmark
 * provider lane (addendum A: §5.5, CA-22; code audit C-L7), no database.
 *
 * Proves: the bridge lane lists four live-capable unscripted checks (capability
 * read, usage receipt shape, cache receipt shape, auth revoked → typed), each
 * NOT_RUN with its reason when no module is configured or the check is not
 * switched on; with a module they run against whatever it answers and FAIL on
 * a broken receipt (unknown counted as 0, double count, cache outcome against
 * its quantities) or an untyped revoke; a run where nothing ran exits 3 unless
 * `--allow-not-run`; the benchmark provider lane loads a bridge module the way
 * the smoke runner does, behind its budget gate.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { AgentBridgePort, Capabilities, UsageReceiptV1 } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR } from "../src/ai-native/bridge/fixture-bridge";
import {
  cacheReceiptProblems,
  LIVE_CHECK_IDS,
  liveCheckSettingsFromEnv,
  runLiveChecks,
  usageReceiptProblems,
  type LiveCheckSettings,
} from "../src/ai-native/provider/conformance/live-checks";
import { CONFORMANCE_SCENARIOS } from "../src/ai-native/provider/conformance/scenarios";
import { main as smokeMain, SMOKE_EXIT } from "../src/ai-native/provider/conformance/smoke.cli";
import { ProviderTestAdapter, scriptUsage, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { providerLane, providerLaneLive } from "./ai-native-benchmark.harness";
import { SMOKE_REVOKED_HANDLE } from "./ai-native-s11-k3.smoke-bridge";

const MODULE = resolve(__dirname, "ai-native-s11-k3.smoke-bridge.ts");
const ALL: LiveCheckSettings = { enabled: new Set(LIVE_CHECK_IDS), revokedConnectionRef: SMOKE_REVOKED_HANDLE, prompt: "Say hello.", policy: "" };

async function captured(run: () => Promise<number>): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const spyOut = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write);
  const spyErr = vi.spyOn(process.stderr, "write").mockImplementation(((chunk: string | Uint8Array) => { err.push(String(chunk)); return true; }) as typeof process.stderr.write);
  try {
    return { code: await run(), out: out.join(""), err: err.join("") };
  } finally {
    spyOut.mockRestore();
    spyErr.mockRestore();
  }
}

const jsonOf = (out: string) => JSON.parse(out.slice(out.indexOf("{"))) as { lane: string; totals: Record<string, number>; results: Array<{ id: string; status: string; label: string; reason: string | null }> };
const END: ScriptItem = { event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] } };

describe("S11-K3 · smoke exit codes (C-L7)", () => {
  it("a run where nothing ran exits 3 (documented), unless --allow-not-run; a FAIL stays 1, a PASS 0", async () => {
    expect(SMOKE_EXIT).toEqual({ OK: 0, FAILED: 1, RUNNER_ERROR: 2, NOTHING_RAN: 3 });
    const env = { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: "/nonexistent/s11k3/adapter.module.js" };
    const empty = await captured(() => smokeMain(["--json"], env));
    expect(empty.code).toBe(3);
    expect(empty.err).toContain("nothing ran");
    const summary = jsonOf(empty.out);
    expect([summary.totals.PASS, summary.totals.FAIL, summary.totals.NOT_RUN]).toEqual([0, 0, CONFORMANCE_SCENARIOS.length + LIVE_CHECK_IDS.length]);
    expect((await captured(() => smokeMain(["--json", "--allow-not-run"], env))).code).toBe(0);
    expect((await captured(() => smokeMain(["--only=S01_TEXT_STREAMING"], {}))).code).toBe(0);
    expect((await captured(() => smokeMain(["--only=NO_SUCH_SCENARIO"], {}))).code).toBe(3);
  });
});

describe("S11-K3 · live-capable unscripted checks in the bridge lane (CA-22)", () => {
  it("lists the four live checks NOT_RUN with their reason: no module, not switched on, no revoked handle", async () => {
    const none = await captured(() => smokeMain(["--json", "--allow-not-run"], { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: "/nonexistent/x.js",
      AI_NATIVE_SMOKE_LIVE_CHECKS: "all" }));
    const live = jsonOf(none.out).results.filter((row) => row.id.startsWith("L"));
    expect(live.map((row) => [row.id, row.status])).toEqual(LIVE_CHECK_IDS.map((id) => [id, "NOT_RUN"]));
    expect(live.every((row) => row.reason?.includes("AI_NATIVE_SMOKE_BRIDGE_MODULE"))).toBe(true);
    const off = await runLiveChecks({ lane: "BRIDGE", bridge: () => new ProviderTestAdapter(() => []), settings: { ...ALL, enabled: new Set() } });
    expect(off.every((row) => row.status === "NOT_RUN" && row.reason === "not switched on (AI_NATIVE_SMOKE_LIVE_CHECKS)")).toBe(true);
    const noHandle = await runLiveChecks({ lane: "BRIDGE", bridge: () => new ProviderTestAdapter(() => []), settings: { ...ALL, revokedConnectionRef: null }, only: ["L4_AUTH_REVOKED"] });
    expect(noHandle[0]).toMatchObject({ status: "NOT_RUN", reason: expect.stringContaining("AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF") });
  });

  it("parses the switch by alias or id and reports unknown names (never guesses)", () => {
    const parsed = liveCheckSettingsFromEnv({ AI_NATIVE_SMOKE_LIVE_CHECKS: "capability, cache,L4_AUTH_REVOKED,bogus", AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF: " h1 " });
    expect([...parsed.enabled].sort()).toEqual(["L1_CAPABILITY_READ", "L3_CACHE_RECEIPT", "L4_AUTH_REVOKED"]);
    expect(parsed.unknown).toEqual(["bogus"]);
    expect(parsed.revokedConnectionRef).toBe("h1");
    expect(liveCheckSettingsFromEnv({}).enabled.size).toBe(0);
  });

  it("a module loaded by configuration runs S01 / S10 and the four live checks: PASS · live bridge (unscripted checks only)", async () => {
    const run = await captured(() => smokeMain(["--json"], { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: MODULE, AI_NATIVE_SMOKE_LIVE_CHECKS: "all",
      AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF: SMOKE_REVOKED_HANDLE }));
    const summary = jsonOf(run.out);
    const live = summary.results.filter((row) => row.id.startsWith("L"));
    expect(live.map((row) => [row.id, row.status, row.reason])).toEqual(LIVE_CHECK_IDS.map((id) => [id, "PASS", null]));
    expect(live.every((row) => row.label === "PASS · live bridge (unscripted checks only)")).toBe(true);
    const auth = (summary.results.find((row) => row.id === "L4_AUTH_REVOKED") as unknown as { checks: Array<{ name: string; ok: boolean }> }).checks;
    expect(auth.map((check) => check.name)).toContain("a retry after AUTH_REVOKED is refused typed");
    expect(summary.results.filter((row) => row.status === "PASS").map((row) => row.id)).toEqual(["S01_TEXT_STREAMING", "S10_STOP", ...LIVE_CHECK_IDS]);
    expect(run.code).toBe(0);
  });

  it("the test adapter lane runs them only when switched on (a self-test of the checks, labelled test adapter)", async () => {
    expect(await runLiveChecks({ lane: "TEST_ADAPTER", bridge: null, settings: { ...ALL, enabled: new Set() } })).toEqual([]);
    const self = await runLiveChecks({ lane: "TEST_ADAPTER", bridge: null, settings: ALL });
    expect(self.map((row) => [row.id, row.status, row.label])).toEqual(LIVE_CHECK_IDS.map((id) => [id, "PASS", "PASS · test adapter"]));
    expect(self[3].checks.map((check) => check.name)).toContain("refused before any turn: a typed absence (no startTurn)");
  });

  it("L2 FAILs when a bridge counts an unknown as 0 or a request's revisions are summed (double count); L3 when the cache outcome disagrees", async () => {
    const zeroUnknown = (): AgentBridgePort => new ProviderTestAdapter((context) => {
      const usage = scriptUsage(context, 0, 1, "FINAL", { ordinary: 50, read: null, write: 0, output: 2 }) as { receipt: UsageReceiptV1 };
      usage.receipt.quantities.cache_read_input_tokens = 0; // basis stays UNKNOWN: an unknown counted as 0
      usage.receipt.cache_outcome = "WARM_READ";
      return [{ event: "turn.started", payload: {} }, { event: "text.delta", payload: { block_index: 0, text: "x" } }, { event: "usage.updated", payload: usage }, END];
    });
    const rows = await runLiveChecks({ lane: "BRIDGE", bridge: zeroUnknown, settings: ALL, only: ["L2_USAGE_RECEIPT", "L3_CACHE_RECEIPT"] });
    expect(rows.map((row) => row.status)).toEqual(["FAIL", "FAIL"]);
    expect(rows[0].checks.find((check) => !check.ok)?.detail).toContain("basis UNKNOWN");
    expect(rows[1].checks.find((check) => !check.ok)?.detail).toContain("WARM_READ needs cache read > 0");
    // A cumulative snapshot then the FINAL of the same request: the session counts the latest revision once (no double count).
    const repeated = (): AgentBridgePort => new ProviderTestAdapter((context) => [{ event: "turn.started", payload: {} },
      { event: "usage.updated", payload: scriptUsage(context, 0, 1, "CUMULATIVE_SNAPSHOT", { ordinary: 10, read: 0, write: 0, output: 1 }) },
      { event: "usage.updated", payload: scriptUsage(context, 0, 2, "FINAL", { ordinary: 40, read: 0, write: 0, output: 3 }) }, END]);
    const ok = await runLiveChecks({ lane: "BRIDGE", bridge: repeated, settings: ALL, only: ["L2_USAGE_RECEIPT"] });
    expect(ok[0]).toMatchObject({ status: "PASS" });
    expect(ok[0].checks.find((check) => check.name.startsWith("the session usage"))?.ok).toBe(true);
  });

  it("L1 FAILs on a bridge that answers no document; L4 FAILs when a revoked handle still completes a turn", async () => {
    const down = (): AgentBridgePort => new ProviderTestAdapter(() => [], { capabilities: () => { throw new Error("connection refused"); } });
    const l1 = await runLiveChecks({ lane: "BRIDGE", bridge: down, settings: ALL, only: ["L1_CAPABILITY_READ"] });
    expect(l1[0]).toMatchObject({ status: "FAIL" });
    const ignoresRevoke = (): AgentBridgePort => new ProviderTestAdapter((context) => [{ event: "turn.started", payload: {} },
      { event: "usage.updated", payload: scriptUsage(context, 0, 1, "FINAL", { ordinary: 1, read: 0, write: 0, output: 1 }) }, END]);
    const l4 = await runLiveChecks({ lane: "BRIDGE", bridge: ignoresRevoke, settings: ALL, only: ["L4_AUTH_REVOKED"] });
    expect(l4[0]).toMatchObject({ status: "FAIL" });
    expect(l4[0].reason).toContain("never completed");
  });

  it("the pure receipt rules accept every canonical cache and transcript receipt of the bridge fixtures", () => {
    const capabilities = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8")) as Capabilities;
    let receipts = 0;
    for (const file of readdirSync(DEFAULT_FIXTURE_DIR).filter((name) => /^(cache|transcript)_.*\.json$/.test(name))) {
      const items = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, file), "utf8")) as Array<{ type?: string; payload?: { receipt?: UsageReceiptV1 } }>;
      for (const item of items) {
        if (item.type !== "usage.updated" || !item.payload?.receipt) continue;
        receipts += 1;
        expect(usageReceiptProblems(item.payload.receipt), file).toEqual([]);
        const profile = capabilities.model_profiles.find((entry) => entry.model_profile_ref === item.payload!.receipt!.model_profile_ref) ?? null;
        if (item.payload.receipt.marker === "FINAL") expect(cacheReceiptProblems(item.payload.receipt, profile ? { ...profile, usage: { mapping_version: item.payload.receipt.mapping_version } } : null), file).toEqual([]);
      }
    }
    expect(receipts).toBeGreaterThan(10);
  });
});

describe("S11-K3 · the benchmark provider lane loads a bridge the way the smoke runner does (CA-22)", () => {
  it("behind both switches and a module: the live checks run (LIVE_UNSCRIPTED_CHECKS_ONLY); without a module the S8 NOT_RUN stands; an unloadable module says why", async () => {
    const gate = { AI_NATIVE_BENCH_BRIDGE: "provider", AI_NATIVE_BENCH_BUDGET_APPROVED: "1" };
    expect(await providerLaneLive({})).toEqual(providerLane({}));
    expect(await providerLaneLive({ AI_NATIVE_BENCH_BRIDGE: "provider", AI_NATIVE_SMOKE_BRIDGE_MODULE: MODULE })).toMatchObject({ state: "NOT_RUN", reason: "BUDGET_NOT_APPROVED" });
    expect(await providerLaneLive(gate)).toEqual({ state: "NOT_RUN", reason: "ADAPTER_NOT_REGISTERED", gap: "BR-10" });
    expect(await providerLaneLive({ ...gate, AI_NATIVE_SMOKE_BRIDGE_MODULE: "/nonexistent/k3.js" })).toMatchObject({ state: "NOT_RUN", reason: "BRIDGE_MODULE_NOT_LOADABLE" });
    const live = await providerLaneLive({ ...gate, AI_NATIVE_SMOKE_BRIDGE_MODULE: MODULE, AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF: SMOKE_REVOKED_HANDLE });
    expect(live).toMatchObject({ state: "PASS", evidence: "LIVE_UNSCRIPTED_CHECKS_ONLY", bridge_module: MODULE });
    expect((live as { checks: Array<{ id: string; status: string }> }).checks.map((row) => [row.id, row.status])).toEqual(LIVE_CHECK_IDS.map((id) => [id, "PASS"]));
  });
});
