/**
 * AI Native ↔ QuantBT cross links (the UI split keeps every source linked).
 *
 *  - every run, alpha and registered version AI Native names opens its QuantBT
 *    screen through an allowlisted target, and opens nothing without an id;
 *  - a link out carries the focus it left from (04_PORTAL_WIRING §8.3);
 *  - the entry a Research screen links to can carry a run (§8.4 `Discuss this run`);
 *  - no route is spelled outside `routes.ts`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lineageRunHref } from "../../../research/runLinks";
import type { AiNativeAlphaProfile, AiNativeBaselineComparability, AiNativeObservation, AiNativeResearchLineage, ContextRef } from "../api/types";
import { AI_NATIVE_READ, AI_NATIVE_ROOT, AI_NATIVE_START, ALPHA_IMPORT_PATH, NAVIGATION_TARGETS, nextPath, readResultsPath, refinePath, resolveNavigationTarget, sessionPath, verifyPath, writePath } from "../routes";
import { BaselineDrawer } from "../screens/BaselineCompare";
import { ChooseRunCard, runOpenTarget } from "../screens/ChooseRunCard";
import { EntryResolver } from "../screens/EntryResolver";
import { LineageList } from "../screens/LineageDock";
import { LoopMap } from "../screens/LoopMap";
import { ObservationCard, ProfileRecords } from "../screens/ProfileRecords";
import { ReceiptCard } from "../screens/ReceiptCard";
import { LibraryButton, ResolveLink } from "../shell/LibraryDialog";
import type { ReceiptEntry } from "../state/conversation";
import { aiNativeEntryPath, RESEARCH_TARGETS, resolveEntry, returnContextAt, returnContextOf, returnLinkOf, RETURN_ORIGINS } from "../state/returnContext";
import { COLD_TITLES } from "../state/writeIndicator";
import { RUN_A, SID } from "./fixtures";

const ALPHA = "alpha_cross";
const VERSION = "av_cross";

const library = vi.hoisted(() => ({ items: [] as unknown[], hasMore: false }));
vi.mock("../../../research/useRunLibrary", () => ({
  useRunLibrary: () => ({
    response: { schema_version: "research.run-library.v1", items: library.items, page: { has_more: library.hasMore } },
    state: { state: "available", reason: null, mayRetry: false, retainsContent: true },
    items: library.items,
    reload: () => undefined,
  }),
}));

const registered = vi.hoisted(() => ({ entries: [] as unknown[] }));
vi.mock("../state/drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/drafts")>()),
  useAuthoringSources: () => ({ data: { body: { registered: { availability: "AVAILABLE", entries: registered.entries, next_cursor: null, total: null, absence: null } } }, error: null }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  library.items = [];
  library.hasMore = false;
  registered.entries = [];
});

function Arrived() {
  const location = useLocation();
  return <div data-testid="arrived" data-state={JSON.stringify(location.state ?? null)}>{`${location.pathname}${location.search}`}</div>;
}

function Focus() {
  const location = useLocation();
  return <div data-testid="focus" data-state={JSON.stringify(location.state ?? null)}>{location.pathname}</div>;
}

function mount(node: ReactNode, at = "/research/quantbt/ai-native/write/ses_cross") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/next/:sessionId" element={<Focus />} />
          <Route path="/research/quantbt/ai-native/*" element={node} />
          <Route path="*" element={<Arrived />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const hrefOf = (element: Element | null) => element?.getAttribute("href") ?? null;

describe("targets", () => {
  it("an alpha and a version open Attempt Lineage, the version bound by `?av=`; no id opens nothing", () => {
    expect(resolveNavigationTarget("attempt_lineage", ALPHA)).toBe(lineageRunHref(ALPHA));
    expect(resolveNavigationTarget("attempt_lineage", null, { alpha_id: ALPHA, alpha_version_id: VERSION })).toBe(`/research/quantbt/alphas/${ALPHA}/lineage?av=${VERSION}`);
    expect(resolveNavigationTarget("attempt_lineage", null)).toBeNull();
    expect(resolveNavigationTarget("attempt_lineage", "a/b")).toBe("/research/quantbt/alphas/a%2Fb/lineage");
  });

  it("never targets the shipped alpha version page: it answers 404 for a research alpha", () => {
    expect(resolveNavigationTarget("alpha_version_legacy", ALPHA, { alpha_id: ALPHA, alpha_version_id: VERSION })).toBeNull();
  });

  it("a legacy run opens its workspace, the atlas opens without a ref", () => {
    expect(resolveNavigationTarget("run_overview_legacy", "legacy_1")).toBe("/research/quantbt/runs/legacy_1/overview");
    expect(resolveNavigationTarget("run_overview_legacy", null)).toBeNull();
    expect(resolveNavigationTarget("engine_atlas", null)).toBe("/research/quantbt/atlas");
  });

  it("a legacy run id the published RunId admits opens its workspace, percent-encoded, as RunLibrary `openTarget` builds it", () => {
    expect(resolveNavigationTarget("run_overview_legacy", "legacy.run_1.0.8")).toBe("/research/quantbt/runs/legacy.run_1.0.8/overview");
    expect(resolveNavigationTarget("run_overview_legacy", "a b")).toBe("/research/quantbt/runs/a%20b/overview");
  });

  it("the Research destinations are Research's own helpers, unchanged on the wire", () => {
    expect(NAVIGATION_TARGETS.run_library()).toBe("/research/quantbt/runs");
    expect(NAVIGATION_TARGETS.alpha_import()).toBe("/research/quantbt/alpha-import");
    expect(NAVIGATION_TARGETS.new_run()).toBe("/research/quantbt/runs/new");
    expect(NAVIGATION_TARGETS.new_run(null, { alpha_id: ALPHA, alpha_version_id: VERSION })).toBe(`/research/quantbt/runs/new?alpha=${ALPHA}&av=${VERSION}`);
    expect(ALPHA_IMPORT_PATH).toBe("/research/quantbt/alpha-import");
    expect(COLD_TITLES.import).toBe("/research/quantbt/alpha-import");
  });

  it("no route is spelled outside routes.ts", () => {
    const root = join(process.cwd(), "src", "features", "ai-native");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) return entry === "__tests__" ? [] : walk(full);
        return /\.tsx?$/.test(entry) ? [full] : [];
      });
    const spelled = walk(root)
      .filter((file) => !file.endsWith("routes.ts"))
      .flatMap((file) =>
        readFileSync(file, "utf8")
          .split("\n")
          .filter((line) => !/^\s*(\*|\/\/|\/\*|\{\/\*)/.test(line) && line.includes("/research/quantbt"))
          .map((line) => `${relative(root, file)}: ${line.trim().slice(0, 80)}`),
      );
    expect(spelled).toEqual([]);
  });
});

describe("the return path a link out carries", () => {
  it("names every focus, session or cold, and goes back to it", () => {
    expect(returnContextAt(AI_NATIVE_ROOT)).toEqual({ origin: "ai_native_loop", ref: null });
    expect(returnContextAt(AI_NATIVE_START)).toEqual({ origin: "ai_native_session", ref: null });
    expect(returnContextAt(AI_NATIVE_READ)).toEqual({ origin: "ai_native_read", ref: null });
    const bound: [string, string][] = [[sessionPath(SID), "ai_native_session"], [writePath(SID), "ai_native_write"], [refinePath(SID), "ai_native_refine"], [verifyPath(SID), "ai_native_verify"], [readResultsPath(SID), "ai_native_read"], [nextPath(SID), "ai_native_next"]];
    for (const [path, origin] of bound) {
      const context = returnContextAt(path);
      expect(context).toEqual({ origin, ref: SID });
      expect(returnLinkOf(context)?.path).toBe(path);
    }
    expect(returnLinkOf({ origin: "ai_native_session", ref: null })?.path).toBe(AI_NATIVE_START);
    expect(returnContextAt("/research/quantbt/runs")).toBeNull();
  });

  it("every target that leaves the module is one the resolver knows, and the origin survives the reader's check", () => {
    for (const key of RESEARCH_TARGETS) expect(Object.keys(NAVIGATION_TARGETS)).toContain(key);
    for (const origin of Object.keys(RETURN_ORIGINS)) {
      const carried = { return_context: { origin, ref: SID } };
      expect(returnContextOf(carried)).toEqual({ origin, ref: SID });
    }
  });

  it("a click on a link to QuantBT arrives with the focus it left from; a focus-to-focus link does not", async () => {
    mount(<ResolveLink target="evidence_hub" targetRef={RUN_A}>hub</ResolveLink>, writePath(SID));
    fireEvent.click(screen.getByRole("link", { name: "hub" }));
    const arrived = await screen.findByTestId("arrived");
    expect(arrived.textContent).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(JSON.parse(arrived.getAttribute("data-state") ?? "null")).toEqual({ return_context: { origin: "ai_native_write", ref: SID } });
    cleanup();

    mount(<ResolveLink target="ai_native_next" targetRef={SID}>next</ResolveLink>, writePath(SID));
    fireEvent.click(screen.getByRole("link", { name: "next" }));
    const focus = await screen.findByTestId("focus");
    expect(focus.textContent).toBe(nextPath(SID));
    expect(focus.getAttribute("data-state")).toBe("null");
  });

  it("keeps the state a caller handed the link", async () => {
    mount(<ResolveLink target="evidence_hub" targetRef={RUN_A} state={{ read_focus: "x" }}>hub</ResolveLink>, readResultsPath(SID));
    fireEvent.click(screen.getByRole("link", { name: "hub" }));
    const arrived = await screen.findByTestId("arrived");
    expect(JSON.parse(arrived.getAttribute("data-state") ?? "null")).toEqual({ read_focus: "x", return_context: { origin: "ai_native_read", ref: SID } });
  });
});

describe("the entry a Research screen links to", () => {
  const q = (href: string) => new URLSearchParams(href.split("?")[1]);

  it("round-trips the builder, percent-encoding the ids", () => {
    const href = aiNativeEntryPath("ai_native_read", { ref: SID, from: "attempt_lineage", fromRef: "alpha a/b" });
    expect(href.startsWith(`${AI_NATIVE_ROOT}/enter?`)).toBe(true);
    expect(href).not.toContain(" ");
    expect(resolveEntry(q(href))).toEqual({ kind: "open", path: readResultsPath(SID), returnContext: { origin: "attempt_lineage", ref: "alpha a/b" }, ignoredOrigin: null });
    expect(returnLinkOf({ origin: "attempt_lineage", ref: ALPHA })).toMatchObject({ path: lineageRunHref(ALPHA), label: "Back to Attempt Lineage" });
  });

  it("carries a run only to 01, refuses a run that is not an opaque id, and carries nothing else", () => {
    expect(resolveEntry(q(aiNativeEntryPath("ai_native_start", { run: RUN_A, from: "run_library" })))).toMatchObject({ kind: "open", path: AI_NATIVE_START, discussRun: RUN_A, returnContext: { origin: "run_library", ref: null } });
    expect(resolveEntry(q(aiNativeEntryPath("ai_native_read", { ref: SID, run: RUN_A })))).not.toHaveProperty("discussRun");
    expect(resolveEntry(q(aiNativeEntryPath("ai_native_start", { run: "x".repeat(300) })))).toMatchObject({ kind: "refused" });
    expect(resolveEntry(q(aiNativeEntryPath("ai_native_start")))).not.toHaveProperty("discussRun");
  });

  it("opens 01 with the run in the state 00 Discuss a run hands it, and the return context beside it", async () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[aiNativeEntryPath("ai_native_start", { run: RUN_A, from: "run_library" })]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/enter" element={<EntryResolver />} />
            <Route path="*" element={<Arrived />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const arrived = await screen.findByTestId("arrived");
    expect(arrived.textContent).toBe(AI_NATIVE_START);
    expect(JSON.parse(arrived.getAttribute("data-state") ?? "null")).toEqual({ discuss_run_ref: RUN_A, return_context: { origin: "run_library", ref: null } });
  });
});

describe("Choose run", () => {
  const row = (over: object) => ({
    run_id: RUN_A,
    display_label: null,
    status: "COMPLETED",
    source_kind: "RESEARCH_DURABLE",
    status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } },
    created_at_utc_ms: 1760000000000,
    ...over,
  });

  it("opens a run where Research opens it: evidence when sealed, progress when not, the workspace for a legacy run", () => {
    expect(runOpenTarget({ source_kind: "RESEARCH_DURABLE", status: "COMPLETED" })).toBe("evidence_hub");
    for (const status of ["RUNNING", "QUEUED", "RECOVERY_REQUIRED", "FAILED", "CANCELLED"] as const) expect(runOpenTarget({ source_kind: "RESEARCH_DURABLE", status })).toBe("run_progress");
    expect(runOpenTarget({ source_kind: "LEGACY_1_0_8_METADATA", status: "COMPLETED" })).toBe("run_overview_legacy");
  });

  it("a legacy row whose id carries a dot still draws its link", () => {
    library.items = [row({ run_id: "legacy.run_1", source_kind: "LEGACY_1_0_8_METADATA" })];
    mount(<ChooseRunCard workspaceId={null} pinnedRunId={null} pinBlockedReason={null} pending={false} onPin={() => undefined} />);
    expect(hrefOf(document.querySelector('[data-run-open="legacy.run_1"]'))).toBe("/research/quantbt/runs/legacy.run_1/overview");
  });

  it("each row links to the run without pinning it, and the overflow line links to the Run Library", () => {
    library.items = [row({}), row({ run_id: "rrun_failed", status: "FAILED" })];
    library.hasMore = true;
    const onPin = vi.fn();
    mount(<ChooseRunCard workspaceId={null} pinnedRunId={null} pinBlockedReason={null} pending={false} onPin={onPin} />);
    expect(hrefOf(document.querySelector(`[data-run-open="${RUN_A}"]`))).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(hrefOf(document.querySelector('[data-run-open="rrun_failed"]'))).toBe("/research/quantbt/runs/rrun_failed/progress");
    expect(hrefOf(document.querySelector("[data-run-library-link]"))).toBe("/research/quantbt/runs");
    expect(onPin).not.toHaveBeenCalled();
  });
});

describe("receipts and records", () => {
  const entry = (ref: object, over: object = {}) =>
    ({
      key: "k",
      toolCallId: "tc",
      toolName: "research.read_evidence",
      sequence: 1,
      receipt: { source_kind: "REAL", operation_id: "op", group: "evidence_claims", complete: true, truncated: false, read_at_utc_ms: 1760000000000, ref, ...over },
    }) as unknown as ReceiptEntry;

  it("a receipt links the run and alpha it read", () => {
    mount(<ReceiptCard entry={entry({ run_id: RUN_A, alpha_id: ALPHA })} />);
    expect(hrefOf(document.querySelector("[data-receipt-run-link]"))).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(hrefOf(document.querySelector("[data-receipt-alpha-link]"))).toBe(lineageRunHref(ALPHA));
  });

  it("no id, a fixture read or an absent read draws no link, and the row keeps its typed words", () => {
    mount(<ReceiptCard entry={entry({})} />);
    expect(screen.queryByRole("link", { name: /open/ })).toBeNull();
    expect(screen.getByText("no run in this read")).toBeTruthy();
    cleanup();
    mount(<ReceiptCard entry={entry({ run_id: RUN_A }, { source_kind: "FIXTURE" })} />);
    expect(screen.queryByRole("link", { name: /open/ })).toBeNull();
    cleanup();
    mount(<ReceiptCard entry={entry({ run_id: RUN_A }, { absence: { code: "NOT_READ", detail: "d", lane_state: null } })} />);
    expect(screen.queryByRole("link", { name: /open/ })).toBeNull();
  });

  const observation = (run_id: string | null) =>
    ({ record_id: "obs_1", review_status: "RECORDED", assertion: "a", value: null, method: null, scope: { lane: null, window: null, fold: null }, run_id, refs: [], author: { source: "USER" }, created_at_utc_ms: 1760000000000 }) as unknown as AiNativeObservation;

  it("a finding opens the run it cites where the screen has no source handler (06), and nothing without a run", () => {
    mount(<ObservationCard record={observation(RUN_A)} runtime={null} />);
    expect(hrefOf(document.querySelector('a[data-record-source="obs_1"]'))).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    cleanup();
    mount(<ObservationCard record={observation(null)} runtime={null} />);
    expect(document.querySelector('[data-record-source="obs_1"]')).toBeNull();
    expect(screen.getByText("no run cited")).toBeTruthy();
  });

  it("a finding of a fixture session opens no real QuantBT screen, with or without a source handler, and keeps its run words", () => {
    mount(<ObservationCard record={observation(RUN_A)} runtime="FIXTURE" />);
    expect(document.querySelector('[data-record-source="obs_1"]')).toBeNull();
    expect(screen.getByText(RUN_A)).toBeTruthy();
    cleanup();
    const actions = { actor: "usr_a", retractAffordance: null, onRetract: async () => null, onOpenSource: vi.fn() };
    mount(<ObservationCard record={observation(RUN_A)} runtime="FIXTURE" actions={actions} />);
    expect(document.querySelector('[data-record-source="obs_1"]')).toBeNull();
    cleanup();
    mount(<ProfileRecords runtime="FIXTURE" profile={{ alpha_id: ALPHA, profile_revision: null, observations: [observation(RUN_A)], assessments: [], decisions: [], complete: true, continuation: null } as unknown as AiNativeAlphaProfile} />);
    expect(document.querySelector('[data-record-source="obs_1"]')).toBeNull();
  });

  const baselineBody = () => {
    const side = (run_id: string | null) => ({ node_key: "probe", run_id, evidence: null });
    return {
      status: "NOT_COMPARABLE",
      absence: null,
      values: "NOT_COMPUTED",
      complete: true,
      pairs: [{ status: "NOT_COMPARABLE", window_key: "w1", plan_comparability_status: null, candidate: side(RUN_A), baseline: side(null), facts: [], differing: [], uncontrolled_differences: [], missing: [], intended_differences: [], interpretation_limits: [] }],
    } as unknown as AiNativeBaselineComparability;
  };

  it("a baseline pair of a fixture session links neither side and keeps the run in its line", () => {
    mount(<BaselineDrawer body={baselineBody()} runtime="FIXTURE" onClose={() => undefined} />);
    expect(document.querySelector("[data-baseline-run]")).toBeNull();
    expect(screen.getByText(new RegExp(RUN_A))).toBeTruthy();
  });

  it("each side of a baseline pair links its run; a side with no run says so and links nothing", () => {
    mount(<BaselineDrawer body={baselineBody()} runtime="REAL" onClose={() => undefined} />);
    expect(hrefOf(document.querySelector('[data-baseline-run="candidate"]'))).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(document.querySelector('[data-baseline-run="baseline"]')).toBeNull();
    expect(screen.getByText(/run not linked/)).toBeTruthy();
  });
});

describe("06 lineage dock", () => {
  const lineage = {
    nodes: [
      { kind: "RUN", id: RUN_A, label: null, digest: null, registry_state: null },
      { kind: "REGISTERED_VERSION", id: VERSION, label: "1.0.0", digest: null, registry_state: null },
      { kind: "WORKSPACE_DRAFT", id: "dft_1", label: null, digest: null, registry_state: "NOT_REGISTERED" },
    ],
    research_edges: [],
    registry_lifecycle: { absence: "NOT_READ", detail: "d" },
    as_of_utc_ms: 1760000000000,
    complete: true,
    continuation: null,
  } as unknown as AiNativeResearchLineage;

  it("a run opens its Evidence Hub, a registered version its Lineage; a workspace draft has no QuantBT screen", () => {
    mount(<LineageList lineage={lineage} absence={null} childDraftId={null} runtime="REAL" alphaId={ALPHA} />);
    expect(hrefOf(document.querySelector(`[data-lineage-open="${RUN_A}"]`))).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(hrefOf(document.querySelector(`[data-lineage-open="${VERSION}"]`))).toBe(`/research/quantbt/alphas/${ALPHA}/lineage?av=${VERSION}`);
    expect(document.querySelector('[data-lineage-open="dft_1"]')).toBeNull();
  });

  it("a fixture lineage links neither its run nor its registered version, even with the alpha in hand", () => {
    mount(<LineageList lineage={lineage} absence={null} childDraftId={null} runtime="FIXTURE" alphaId={ALPHA} />);
    expect(document.querySelector(`[data-lineage-open="${RUN_A}"]`)).toBeNull();
    expect(document.querySelector(`[data-lineage-open="${VERSION}"]`)).toBeNull();
  });

  it("a registered version needs its alpha", () => {
    mount(<LineageList lineage={lineage} absence={null} childDraftId={null} runtime="REAL" alphaId={null} />);
    expect(document.querySelector(`[data-lineage-open="${VERSION}"]`)).toBeNull();
  });
});

describe("Library dialog", () => {
  const openLibrary = (pins: readonly ContextRef[]) => {
    mount(<LibraryButton label="Indicators" pins={pins} sessionId={SID} />);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    return screen.getByRole("dialog");
  };

  it("a pinned run and a pinned alpha link to QuantBT", () => {
    const dialog = openLibrary([{ ref_kind: "RUN", ref: RUN_A }, { ref_kind: "ALPHA", ref: ALPHA }]);
    expect(hrefOf(dialog.querySelector(`[data-library-open-run="${RUN_A}"]`))).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(hrefOf(dialog.querySelector(`[data-library-open-alpha="${ALPHA}"]`))).toBe(lineageRunHref(ALPHA));
  });

  it("a pinned version links only when the registered list names its alpha", () => {
    let dialog = openLibrary([{ ref_kind: "ALPHA_VERSION", ref: VERSION }]);
    expect(dialog.querySelector(`[data-library-open-alpha="${VERSION}"]`)).toBeNull();
    cleanup();
    registered.entries = [{ alpha_id: ALPHA, alpha_version_id: VERSION }];
    dialog = openLibrary([{ ref_kind: "ALPHA_VERSION", ref: VERSION }]);
    expect(hrefOf(dialog.querySelector(`[data-library-open-alpha="${VERSION}"]`))).toBe(`/research/quantbt/alphas/${ALPHA}/lineage?av=${VERSION}`);
  });
});

describe("00 capability card", () => {
  it("`Engine has` links the Engine Atlas before the atlas read answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" }), { status: 404, headers: { "Content-Type": "application/json" } })));
    mount(<LoopMap actor="usr_a" workspaceKey="w" />, `${AI_NATIVE_ROOT}#capability`);
    const card = await waitFor(() => document.querySelector("[data-capability]") as HTMLElement);
    expect(hrefOf(within(card).getByRole("link", { name: "open the Engine Atlas" }))).toBe("/research/quantbt/atlas");
  });
});
