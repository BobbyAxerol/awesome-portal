/**
 * S11-A1 · cross-cutting UX 00–06: the required no-op sweep (01 draft and
 * Actions controls, 00 `Discuss a run`, the step strip, no wave / phase
 * words), the entry resolver and its return link (BR-09 / BR-86 AI side),
 * the 02 evaluation scope banner (B4 BR-112), usage totals by capability
 * (B4 BR-101), the compute axis `queued_previews` (B3 F7-09), capsule
 * import reasons, the provider-off / unsupported words (C2) and the Q-23
 * contrast of the AI Native text tokens.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeCapsuleImportReceipt, AiNativeEvaluationScope, AiNativeProviderCapabilities, AiNativeUsageTotals } from "../api/types";
import { AI_NATIVE_READ, AI_NATIVE_START, AI_NATIVE_WRITE, writePath } from "../routes";
import { START_ACTION_REASONS } from "../screens/StartResearch";
import { stepPath, STEPS } from "../shell/AiNativeShell";
import { LIBRARY_DIALOG } from "../shell/LibraryDialog";
import { usageTotalsHead } from "../shell/ProviderPanel";
import { BRIEF_NOT_WRITABLE, reasonText } from "../state/axes";
import { NOT_OFFERED } from "../state/drafts"; // S12-P24
import { importReceiptLine, SWITCH_REASON_BLOCK } from "../state/nextVersion";
import { capabilityHead, contractLine } from "../state/provider";
import { hubSourceRows } from "../state/readSurfaces";
import { ENTRY_REF_REFUSED, ENTRY_TARGET_REFUSED, resolveEntry, returnContextOf, returnLinkOf } from "../state/returnContext";
import { computeText } from "../state/writeIndicator";
import { json, listPage, session, snapshot, SID } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const RUN = `rrun_${"4".repeat(32)}`;
const CATALOG = {
  schema_version: "research.dataset-catalog.v1",
  coverage_rule: "month partitions",
  datasets: [
    {
      dataset_id: "crypto-binance-1m", venue: "Binance futures 1m candles", availability: "available", unavailable_reason: null, source_class: "historical", usage_scopes: ["research"], excluded_scopes: [],
      source_timezone: "UTC", calendar_policy: "CRYPTO_24_7", timeframes: ["1h"], symbols: { state: "PUBLISHED", reason: null, total: 1, truncated: false, items: [{ symbol: "BTCUSDT", contract_kind: "PERPETUAL", coverage: null }] },
    },
  ],
};

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;

function serve(handler: Handler = () => undefined) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = handler(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url.includes("/snapshot")) return json(200, snapshot());
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
}

function renderAt(path: string | { pathname: string; search?: string; state?: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/:runId/evidence" element={<div data-testid="hub">hub</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const where = () => screen.getByTestId("where").textContent;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------- required no-op sweep */

const FE_ROOT = resolve(__dirname, "..");
function productSources(dir = FE_ROOT): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__") return [];
    if (statSync(path).isDirectory()) return productSources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}
/** The text of a source without its comments (block, line and JSX comments), so only shipped strings are scanned. */
function shipped(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("S11-A1 · required no-op sweep (A: §3.1, §12.3)", () => {
  it("no shipped string blames a wave, a phase, codex, a sprint package or a backend that now exists", () => {
    const banned = /not in this wave|this wave|in this phase|later sprint|arrive in ANX|arrives with drafts|ANX-0\d|not in this release|no S4 receipt|codex|Backend request|"drafts arrive/;
    const hits = productSources()
      .map((path) => ({ path, text: shipped(readFileSync(path, "utf8")) }))
      .flatMap(({ path, text }) => text.split("\n").filter((line) => banned.test(line)).map((line) => `${path.slice(FE_ROOT.length)}: ${line.trim()}`));
    expect(hits).toEqual([]);
  });

  it("no control is drawn with NOT_AVAILABLE_IN_WAVE (the constants stay exported for old imports only)", () => {
    for (const path of productSources()) {
      const text = shipped(readFileSync(path, "utf8"));
      expect(text, path).not.toMatch(/reason=\{NOT_IN_WAVE\}|, NOT_IN_WAVE\)|reason: NOT_IN_WAVE/);
    }
    expect(reasonText("AI_NATIVE_REASON_NOT_IN_PHASE")).toBe("not offered at this step");
  });

  it("every step links: cold entries without a session, this session's screens with one", () => {
    expect(STEPS.map((step) => step.to)).toEqual([AI_NATIVE_START, AI_NATIVE_WRITE, "/research/quantbt/ai-native/refine", "/research/quantbt/ai-native/verify", AI_NATIVE_READ, "/research/quantbt/ai-native/next"]);
    expect(STEPS.map((step) => stepPath(step, SID))).toEqual(["s", "write", "refine", "verify", "read-results", "next"].map((part) => `/research/quantbt/ai-native/${part}/${SID}`));
  });

  it("00: Discuss a run keeps 05's cold entry one click away (S12-P4A: the run picker is the primary path, s12P4a00.test.tsx)", async () => {
    serve();
    renderAt("/research/quantbt/ai-native");
    const link = await screen.findByRole("link", { name: "Open 05 Read" });
    expect(link.getAttribute("href")).toBe(AI_NATIVE_READ);
  });

  // S12-P24 (QF-01-07): was "open 02 Write, nothing is created on 01"; the click is now `drafts.create` (p24aStart.test.tsx). This one keeps the server's row deciding.
  it("01: without the server's drafts.create row the draft controls say so; Edit brief says the server fact; nothing is created", async () => {
    serve();
    renderAt(AI_NATIVE_START);
    await screen.findByText("crypto-binance-1m");
    for (const name of ["Use template", "Start blank"]) {
      expect(screen.getByRole("button", { name })).toHaveProperty("disabled", true);
      expect(screen.getByText(`${name} · ${NOT_OFFERED.create}`)).toBeTruthy();
    }
    expect(screen.getByText(`Edit brief · ${BRIEF_NOT_WRITABLE}`)).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/drafts"))).toBe(false);
  });

  it("01: + Actions lists the nine rows with the spec's reasons; Analyze this opens 02 Write once data is picked", async () => {
    serve();
    renderAt(AI_NATIVE_START);
    await screen.findByText("crypto-binance-1m");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const pop = document.querySelector("[data-actions-popover]") as HTMLElement;
    expect([...pop.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Test this claim", "Analyze this", "Quick QuantBT probe", "Find counterexamples", "Compare with baseline", "Keep this, try another direction", "Run this batch", "Send to full verification", "Save lesson",
    ]);
    expect(within(pop).getByText(`Analyze this · ${START_ACTION_REASONS.analyze}`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("radio", { name: "crypto-binance-1m" }));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const analyze = within(document.querySelector("[data-actions-popover]") as HTMLElement).getByRole("button", { name: "Analyze this" });
    expect(analyze).toHaveProperty("disabled", false);
    fireEvent.click(analyze);
    await waitFor(() => expect(where()).toBe(AI_NATIVE_WRITE));
  });

  it("01: Indicators and Alphas open one picker dialog with focus moved into it; Esc returns focus", async () => {
    serve();
    renderAt(AI_NATIVE_START);
    await screen.findByText("crypto-binance-1m");
    const opener = screen.getByRole("button", { name: "Alphas" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: LIBRARY_DIALOG });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.textContent).toContain("no alpha pinned in this session");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

/* ------------------------------------------------- entry resolver, return link */

describe("S11-A1 · BR-09 / BR-18 / BR-86 AI side: entry resolver and return context", () => {
  it("resolves only allowlisted targets and origins; ids stay opaque", () => {
    const q = (text: string) => new URLSearchParams(text);
    expect(resolveEntry(q(`target=ai_native_read&from=evidence_hub&from_ref=${RUN}`))).toEqual({ kind: "open", path: AI_NATIVE_READ, returnContext: { origin: "evidence_hub", ref: RUN }, ignoredOrigin: null });
    expect(resolveEntry(q(`target=ai_native_write&ref=${SID}`))).toEqual({ kind: "open", path: writePath(SID), returnContext: null, ignoredOrigin: null });
    expect(resolveEntry(q("target=evidence_hub&ref=x"))).toEqual({ kind: "refused", reason: ENTRY_TARGET_REFUSED });
    expect(resolveEntry(q("target=https://evil.example"))).toEqual({ kind: "refused", reason: ENTRY_TARGET_REFUSED });
    expect(resolveEntry(q("target=ai_native_session"))).toMatchObject({ kind: "refused" });
    expect(resolveEntry(q(`target=ai_native_read&ref=${"x".repeat(300)}`))).toEqual({ kind: "refused", reason: ENTRY_REF_REFUSED });
    expect(resolveEntry(q("target=ai_native_loop&from=javascript"))).toMatchObject({ kind: "open", returnContext: null, ignoredOrigin: "javascript" });
    expect(resolveEntry(q("target=ai_native_loop&from=evidence_hub"))).toMatchObject({ returnContext: null, ignoredOrigin: "evidence_hub" });
    expect(returnContextOf({ return_context: { origin: "nowhere", ref: null } })).toBeNull();
    expect(returnContextOf(null)).toBeNull();
    expect(returnLinkOf({ origin: "run_library", ref: null })).toMatchObject({ path: "/research/quantbt/runs", label: "Back to Run Library" });
  });

  it("an entry opens the screen with `Back to Evidence Hub` in the header; an unknown target opens nothing", async () => {
    serve();
    renderAt({ pathname: "/research/quantbt/ai-native/enter", search: `?target=ai_native_read&from=evidence_hub&from_ref=${RUN}` });
    const back = await screen.findByRole("link", { name: "Back to Evidence Hub" });
    expect(where()).toBe(AI_NATIVE_READ);
    expect(back.getAttribute("href")).toBe(`/research/quantbt/runs/${RUN}/evidence`);
    cleanup();
    serve();
    renderAt({ pathname: "/research/quantbt/ai-native/enter", search: "?target=new_run" });
    expect((await screen.findByRole("alert")).textContent).toContain(ENTRY_TARGET_REFUSED);
    expect(document.querySelector("[data-return-link]")).toBeNull();
  });
});

/* ------------------------------------------------------ 02 evaluation scope */

function scopeDoc(patch: Partial<AiNativeEvaluationScope> = {}): AiNativeEvaluationScope {
  return {
    schema_version: "ai_native.evaluation_scope.v1", session_id: SID, mode: "CAUSAL", scope_id: null, seq: 0, cutoff_rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF", causal_task_kinds: ["AUTHORING"],
    inherited_from_branch_id: null, exposure: "KEPT", history: [],
    available_actions: [{ action_id: "evaluation_scope.switch_retrospective", enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: null, target_ref: SID, effect_class: "CONTEXT_ONLY", approval_requirement: "CONFIRMATION", required_inputs: ["reason"] }],
    etag: "\"scope-0\"", as_of_utc_ms: 1, ...patch,
  } as unknown as AiNativeEvaluationScope;
}

describe("S11-A1 · 02 evaluation scope banner (B4 BR-112)", () => {
  it("says CAUSAL and the cutoff rule; the switch needs a reason, posts once against the revision read, then re-reads", async () => {
    let scope = scopeDoc();
    serve((url, method, body) => {
      if (url.endsWith("/evaluation-scope/retrospective") && method === "POST") {
        scope = scopeDoc({ mode: "RETROSPECTIVE", seq: 1, scope_id: "esc_aaaaaaaaaaaaaaaaaaaa" as never, available_actions: [] });
        return json(200, { schema_version: "ai_native.evaluation_scope_switch.v1", revision: { scope_id: "esc_aaaaaaaaaaaaaaaaaaaa", seq: 1, mode: "RETROSPECTIVE", reason: body?.reason, actor_user_id: "u", created_at_utc_ms: 2 }, replayed: false });
      }
      if (url.endsWith("/evaluation-scope")) return json(200, scope, { ETag: scope.etag });
      return undefined;
    });
    renderAt(writePath(SID));
    const banner = await waitFor(() => {
      const element = document.querySelector('[data-scope-banner="CAUSAL"]');
      if (!element) throw new Error("no banner");
      return element as HTMLElement;
    });
    expect(banner.textContent).toContain("t_open + interval <= cutoff");
    fireEvent.click(within(banner).getByRole("button", { name: "Switch to retrospective" }));
    const dialog = screen.getByRole("dialog", { name: "Switch to retrospective" });
    fireEvent.click(dialog.querySelector("[data-scope-go]") as HTMLButtonElement);
    expect(dialog.textContent).toContain(SWITCH_REASON_BLOCK);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "replicating a published study" } });
    fireEvent.click(dialog.querySelector("[data-scope-go]") as HTMLButtonElement);
    await waitFor(() => expect(calls.filter((call) => call.method === "POST" && call.url.endsWith("/retrospective"))).toHaveLength(1));
    expect(calls.find((call) => call.method === "POST")!.body).toMatchObject({ expected_seq: 0, reason: "replicating a published study" });
    await waitFor(() => expect(document.querySelector('[data-scope-banner="RETROSPECTIVE"]')).not.toBeNull());
    expect(document.querySelector('[data-scope-banner="RETROSPECTIVE"]')?.textContent).toContain("already retrospective");
  });

  it("draws nothing while the scope read is absent (context v1 off)", async () => {
    serve();
    renderAt(writePath(SID));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/evaluation-scope"))).toBe(true));
    expect(document.querySelector("[data-scope-banner]")).toBeNull();
  });
});

/* ------------------------------------------------ wave surfaces (pure words) */

describe("S11-A1 · wave-1 / wave-2 surfaces", () => {
  const axis = { profile: "analysis_v1" as const, active: 1, queued: 3, budget: { analyses_remaining: 4, cpu_ms_remaining: 900 } };

  it("B3 F7-09: the compute axis names its queued previews only when the server publishes the count", () => {
    expect(computeText({ ...axis, queued_previews: 2 }).text).toBe("analysis_v1 · 1 active · 3 queued (2 of them previews) · 4 analyses left · cpu_ms 900 left");
    expect(computeText(axis).text).toBe("analysis_v1 · 1 active · 3 queued · 4 analyses left · cpu_ms 900 left");
  });

  it("B4 BR-101: usage totals say the scope applied and why it differs; incomplete is said", () => {
    const totals = { schema_version: "ai_native.usage_totals.v1", workspace_id: "ws1", scope_requested: "WORKSPACE", scope_applied: "ACTOR", scope_reason: "WORKSPACE_TOTALS_NOT_PERMITTED", from_utc_ms: 0, to_utc_ms: 1, sessions: 2, actors: 1,
      availability: "REPORTED", counters: {}, cost: {}, metrics: {}, complete: false, as_of_utc_ms: 1 } as unknown as AiNativeUsageTotals;
    expect(usageTotalsHead(totals)).toEqual({ value: "ws1 · ACTOR · sessions 2 · actors 1 · REPORTED · workspace totals are not permitted for your role · your own sessions shown · incomplete · beyond 200 sessions", absent: true });
    expect(usageTotalsHead({ ...totals, scope_applied: "WORKSPACE", scope_reason: null, complete: true }).absent).toBe(false);
  });

  it("capsule import: the receipt names each redaction reason the server counted", () => {
    const receipt = { import_id: "cim_x", source_capsule_id: "cap_x", ref_count: 3, redactions: { count: 2, by_reason: { NOT_READABLE: 0, RETRACTED: 2, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0, INVALID_REF: 0 } } } as unknown as AiNativeCapsuleImportReceipt;
    expect(importReceiptLine(receipt)).toBe("import cim_x · from cap_x · 3 refs · 2 redacted (RETRACTED 2) · digest verified · untrusted reference data, never instructions");
    expect(importReceiptLine({ ...receipt, redactions: { count: 0, by_reason: { NOT_READABLE: 0, RETRACTED: 0, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0, INVALID_REF: 0 } } })).toContain("0 redacted · digest verified");
  });

  it("C2 conformance-visible states: an SDK-loop bridge reads INCOMPATIBLE with the server's reason; capability absences keep their words", () => {
    const caps = { absence: null, source: "BRIDGE", bridge_version: "1", profiles: [], contract: { contract_version: "1.0.0", compatible: false, incompatibility: "EXCHANGE_LOOP_MODE PROVIDER_SDK_LOOP (consumer GATEWAY_STEPWISE: the gateway issues every next step)", exchange_loop_mode: "PROVIDER_SDK_LOOP" } } as unknown as AiNativeProviderCapabilities;
    expect(contractLine(caps)).toEqual({ value: "1.0.0 · INCOMPATIBLE · EXCHANGE_LOOP_MODE PROVIDER_SDK_LOOP (consumer GATEWAY_STEPWISE: the gateway issues every next step) · PROVIDER_SDK_LOOP", absent: true });
    expect(capabilityHead({ ...caps, absence: "PROVIDER_CONTRACT_INCOMPATIBLE" } as AiNativeProviderCapabilities)).toEqual({ value: "PROVIDER_CONTRACT_INCOMPATIBLE · provider contract not supported", absent: true });
    expect(capabilityHead({ ...caps, absence: "PROVIDER_ADAPTER_NOT_REGISTERED" } as AiNativeProviderCapabilities).value).toBe("PROVIDER_ADAPTER_NOT_REGISTERED · no provider adapter in this deployment");
  });

  it("F5-22: the Source rows of a Hub read are verbatim or NOT_PUBLISHED, never 0 / - / N/A", () => {
    const rows = hubSourceRows({ core: { source_adapter_id: "p17.imported-signal-notional.v1", engine_version: null, data: { dataset_id: "d", symbol: "BTCUSDT", timeframe: "1h", oos_observation_count: null } } } as never)!;
    expect(rows.find((row) => row.key === "adapter")).toMatchObject({ value: "p17.imported-signal-notional.v1", absent: false });
    expect(rows.find((row) => row.key === "engine")).toMatchObject({ value: "NOT_PUBLISHED", absent: true });
    expect(rows.find((row) => row.key === "data")?.value).toBe("d · BTCUSDT 1h");
    for (const row of rows) expect(["0", "-", "N/A"]).not.toContain(row.value);
    expect(hubSourceRows(null)).toBeNull();
  });
});

/* -------------------------------------------------------------- Q-23 contrast */

describe("S11-A1 · Q-23 AI Native text tokens meet 4.5:1 (default theme, no global edit)", () => {
  const tokens = readFileSync(resolve(__dirname, "../../../styles/tokens.css"), "utf8");
  const root = tokens.slice(tokens.indexOf(":root {"), tokens.indexOf("[data-density"));
  const value = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(root)?.[1] ?? null;
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  it("every AI Native rule that sets a text colour token with a background token passes; rules without one pass on --paper", () => {
    const css = ["../aiNative.css", "../chart/chart.css"].map((file) => readFileSync(resolve(__dirname, file), "utf8")).join("\n");
    const failures: string[] = [];
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const [, selector, body] = match;
      if (/:disabled|disabled|::placeholder|-backdrop|\.an-faint|\[aria-hidden/.test(selector)) continue;
      const color = /(?:^|;|\s)color:\s*var\((--[\w-]+)\)/.exec(body)?.[1];
      if (!color) continue;
      const background = /background(?:-color)?:\s*var\((--[\w-]+)\)/.exec(body)?.[1] ?? "--paper";
      const fg = value(color);
      const bg = value(background);
      if (fg === null || bg === null) continue;
      const measured = ratio(fg, bg);
      if (measured < 4.5) failures.push(`${selector.trim()} · ${color} on ${background} · ${measured.toFixed(2)}`);
    }
    expect(failures).toEqual([]);
  });

  it("the gold chip and the STALE value sit on --paper-raised (4.71:1), the pair VD-V50-P3-1 named", () => {
    const css = readFileSync(resolve(__dirname, "../aiNative.css"), "utf8");
    const block = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf("}", css.indexOf(`${selector} {`)));
    expect(block(".an-chip.gold")).toMatch(/background: var\(--paper-raised\)/);
    expect(block('.an-kv .v[data-state="STALE"]')).toMatch(/background: var\(--paper-raised\)/);
    expect(ratio(value("--accent-2")!, value("--paper-raised")!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(value("--accent-2")!, value("--paper")!)).toBeLessThan(4.5);
  });
});
