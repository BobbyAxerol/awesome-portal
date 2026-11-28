/**
 * QuantBT → AI Native, the links S12-P28 left one way (DX-416, R1–R5).
 *
 *  - R1 the Hub keeps `return_context` through the cursor's own history writes and draws the way back from it;
 *  - R2 the Hub offers `Discuss this run` on the entry route, only for a run the Hub answered;
 *  - R3 Lineage and Alpha Import link 06, R4 Compare links 05: both cold, because the entry's `ref` is a session id and these screens hold none; the alpha travels as `alpha`;
 *  - R5 the legacy subnav carries its run into the AI Native tab.
 *
 * A link reads, pins and creates nothing: nothing here answers an AI Native request, and the entry resolver is the module's own test (crossLinks.test.tsx).
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AI_NATIVE_NEXT, AI_NATIVE_READ, AI_NATIVE_ROOT, AI_NATIVE_START, readResultsPath } from "../features/ai-native/routes";
import { resolveEntry, returnLinkOf, returnLinkWithRun, type ReturnContext } from "../features/ai-native/state/returnContext";
import { QuantBTSubnav } from "../features/quantbt/QuantBTSubnav";
import { AlphaImportRoute } from "./AlphaImportRoute";
import { CompareRoute } from "./CompareRoute";
import { EvidenceFlow } from "./EvidenceFlow";
import { EvidenceFlowRoute } from "./EvidenceFlowRoute";
import { LineageRoute } from "./LineageRoute";
import type { RegistryListResponse } from "./alphaImportClient";
import { compareHref, type Compare } from "./compareClient";
import type { EvidenceHub } from "./evidenceClient";
import { DEFAULT_CURSOR, useEvidenceCursor } from "./evidenceCursor";
import { alphaImportHref, lineageHref, resetLineageCache, type Lineage } from "./lineageClient";
import { forgetRunLabels } from "./runLabels";
import { researchState } from "./state";

const ROOT = join(__dirname, "..", "..", "..", "..", "..");
const contract = <T,>(name: string) => JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", name), "utf8")) as T;
const local = <T,>(name: string) => JSON.parse(readFileSync(join(process.cwd(), "src", "research", name), "utf8")) as T;

const HUB = local<{ hub_evidence: EvidenceHub }>("w3bRealWfo.fixture.json").hub_evidence;
const RUN = HUB.run_id;
const SESSION = "ses_return";
const HUB_URL = `/research/quantbt/runs/${RUN}/evidence`;
const FROM_05: ReturnContext = { origin: "ai_native_read", ref: SESSION };

const q = (selector: string) => document.querySelector(selector);
const href = (selector: string) => q(selector)?.getAttribute("href") ?? null;
const entryOf = (link: string | null) => resolveEntry(new URLSearchParams((link ?? "").split("?")[1] ?? ""));
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refuseEverything = () => vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer({ error: { code: "NOT_FOUND" } }, 404));

beforeEach(() => {
  resetLineageCache();
  forgetRunLabels();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

/** What a click from AI Native leaves in the browser: the router's entry state, then the hub's address. */
function arriveFromAiNative(state: unknown, url = HUB_URL) {
  window.history.pushState({ usr: state, key: "fromai", idx: 1 }, "", url);
}

function Cursor() {
  const { setStage, setFold } = useEvidenceCursor();
  return (
    <>
      <button type="button" onClick={() => setStage("claim")}>stage</button>
      <button type="button" onClick={() => setFold(3)}>fold</button>
    </>
  );
}

function hubRoute() {
  return render(
    <BrowserRouter>
      <Routes>
        <Route path="/research/quantbt/runs/:runId/evidence" element={<EvidenceFlowRoute />} />
      </Routes>
    </BrowserRouter>,
  );
}

async function settledHub() {
  refuseEverything();
  const mounted = hubRoute();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return mounted;
}

describe("R1 · the Hub keeps the way back", () => {
  it("the cursor's mount write, a stage change and a picked fold keep `return_context`", () => {
    arriveFromAiNative({ return_context: FROM_05 });
    const { getByText } = render(<BrowserRouter><Cursor /></BrowserRouter>);
    expect(window.location.hash).toContain("stage=");
    expect(window.history.state?.usr?.return_context).toEqual(FROM_05);
    fireEvent.click(getByText("stage"));
    expect(window.history.state?.usr?.return_context).toEqual(FROM_05);
    const before = window.history.length;
    fireEvent.click(getByText("fold"));
    expect(window.history.length).toBe(before + 1);
    expect(window.history.state?.usr?.return_context).toEqual(FROM_05);
  });

  it("a real router click leaves the state where the cursor looks for it", async () => {
    refuseEverything();
    window.history.pushState(null, "", "/research/quantbt/ai-native/read-results/ses_return");
    render(
      <BrowserRouter>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<Link to={HUB_URL} state={{ return_context: FROM_05 }}>hub</Link>} />
          <Route path="/research/quantbt/runs/:runId/evidence" element={<EvidenceFlowRoute />} />
        </Routes>
      </BrowserRouter>,
    );
    fireEvent.click(document.querySelector("a")!);
    await waitFor(() => expect(window.location.hash).toContain("stage="));
    expect(window.history.state?.usr?.return_context).toEqual(FROM_05);
    expect(href("[data-return-link]")).toBe(readResultsPath(SESSION));
  });

  it("a later arrival after a context was held starts clean: the held context stays on its own entry, Back finds it there", async () => {
    refuseEverything();
    const later = "/research/quantbt/runs/run_later/evidence";
    arriveFromAiNative({ return_context: FROM_05 });
    render(
      <BrowserRouter>
        <Link to={later} data-later>later</Link>
        <Routes>
          <Route path="/research/quantbt/runs/:runId/evidence" element={<EvidenceFlowRoute />} />
        </Routes>
      </BrowserRouter>,
    );
    await waitFor(() => expect(window.location.hash).toContain("stage="));
    expect(href("[data-return-link]")).toBe(readResultsPath(SESSION));
    fireEvent.click(q("[data-later]")!);
    await waitFor(() => expect(window.location.pathname).toBe(later));
    await waitFor(() => expect(window.location.hash).toContain("stage="));
    expect(window.history.state?.usr?.return_context).toBeUndefined();
    await waitFor(() => expect(q("[data-return-link]")).toBeNull());
    act(() => window.history.back());
    await waitFor(() => expect(window.location.pathname).toBe(HUB_URL));
    await waitFor(() => expect(href("[data-return-link]")).toBe(readResultsPath(SESSION)));
  });

  it("an arrival with no context writes null, as it always did", () => {
    window.history.pushState({ usr: { read_focus: "x" }, key: "other", idx: 1 }, "", HUB_URL);
    render(<BrowserRouter><Cursor /></BrowserRouter>);
    expect(window.history.state).toBeNull();
  });

  it("draws `returnLinkOf` on the Hub, before the Hub answers and after a refused read alike", async () => {
    arriveFromAiNative({ return_context: FROM_05 });
    await settledHub();
    const back = q("[data-return-link]");
    expect(back?.getAttribute("href")).toBe(readResultsPath(SESSION));
    expect(back?.textContent).toContain(returnLinkOf(FROM_05)!.label);
    /* A3-F (§7.6): from an AI Native focus the Hub also hands its run back (history state), and the title says so. */
    expect(back?.getAttribute("title")).toBe(returnLinkWithRun(FROM_05, RUN)!.title);
  });

  it("survives a reload, which reads the same history entry", async () => {
    arriveFromAiNative({ return_context: FROM_05 });
    const first = await settledHub();
    first.unmount();
    await settledHub();
    expect(href("[data-return-link]")).toBe(readResultsPath(SESSION));
  });

  it("a cold URL draws no way back and no error", async () => {
    window.history.pushState(null, "", HUB_URL);
    await settledHub();
    expect(q("[data-return-link]")).toBeNull();
    expect(q("[data-screen='evidence-flow']")).not.toBeNull();
  });

  it("history state is not trusted: an origin off the list, or one missing its id, draws nothing", async () => {
    arriveFromAiNative({ return_context: { origin: "https://elsewhere.example", ref: null } });
    const first = await settledHub();
    expect(q("[data-return-link]")).toBeNull();
    first.unmount();
    arriveFromAiNative({ return_context: { origin: "evidence_hub", ref: null } });
    await settledHub();
    expect(q("[data-return-link]")).toBeNull();
  });
});

describe("R2 · Discuss this run", () => {
  function hub(body: EvidenceHub | null, notFound = false) {
    return render(
      <MemoryRouter initialEntries={[HUB_URL]}>
        <EvidenceFlow
          runId={RUN}
          hub={body}
          state={researchState(body ? { kind: "ok", rowCount: 5 } : { kind: "in-flight", hasAcceptedResponse: false })}
          notFound={notFound}
          cursor={DEFAULT_CURSOR}
          onStage={vi.fn()}
          onFold={vi.fn()}
          onResetCursor={vi.fn()}
          series={new Map()}
          ensureSeries={vi.fn()}
          passport={{ state: "idle" }}
          ensurePassport={vi.fn()}
          onReread={vi.fn()}
        />
      </MemoryRouter>,
    );
  }

  it("opens 01 on the run the Hub answered, with the Hub as its origin", () => {
    refuseEverything();
    hub(HUB);
    const link = q("a[data-action='discuss-run']");
    expect(link?.textContent).toContain("Discuss this run");
    expect(link?.getAttribute("title")).toContain("nothing is created");
    expect(entryOf(link?.getAttribute("href") ?? null)).toEqual({ kind: "open", path: AI_NATIVE_START, discussRun: RUN, returnContext: { origin: "evidence_hub", ref: RUN }, ignoredOrigin: null });
  });

  it("carries the server's run id, percent-encoded by the builder", () => {
    refuseEverything();
    hub({ ...HUB, run_id: "run a/b" });
    expect(href("a[data-action='discuss-run']")).toContain("run=run+a%2Fb");
  });

  it("draws nothing while the Hub has not answered, or for a run it does not know", () => {
    refuseEverything();
    const first = hub(null);
    expect(q("[data-action='discuss-run']")).toBeNull();
    first.unmount();
    hub(null, true);
    expect(q("[data-run-not-found]")).not.toBeNull();
    expect(q("[data-action='discuss-run']")).toBeNull();
  });
});

describe("R3 · Lineage and Alpha Import link 06", () => {
  const LINEAGE = contract<Lineage>("research-attempt-lineage.healthy.valid.json");
  const ALPHA = LINEAGE.alpha.alpha_id;

  function lineage(body: unknown, status = 200) {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(body, status));
    render(
      <MemoryRouter initialEntries={[`/research/quantbt/alphas/${ALPHA}/lineage`]}>
        <Routes>
          <Route path="/research/quantbt/alphas/:alphaId/lineage" element={<LineageRoute />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("Lineage opens 06 cold, the alpha never sent as a session id, with the way back to this alpha", async () => {
    lineage(LINEAGE);
    await waitFor(() => expect(q("a[data-action='next-version']")).not.toBeNull());
    const entry = entryOf(href("a[data-action='next-version']"));
    expect(entry).toEqual({ kind: "open", path: AI_NATIVE_NEXT, entryAlpha: ALPHA, returnContext: { origin: "attempt_lineage", ref: ALPHA }, ignoredOrigin: null });
    expect(returnLinkOf({ origin: "attempt_lineage", ref: ALPHA })?.path).toBe(lineageHref(ALPHA));
    expect(q("a[data-action='next-version']")?.getAttribute("title")).toContain("no session is created");
  });

  it("a Lineage the server did not answer draws no link", async () => {
    lineage({ error: { code: "NOT_FOUND" } }, 404);
    await waitFor(() => expect(q("[data-screen='attempt-lineage']")?.getAttribute("data-lineage-state")).not.toBe("loading"));
    expect(q("a[data-action='next-version']")).toBeNull();
  });

  it("each Alpha Import registry row opens 06 cold, with the way back to that alpha's import", async () => {
    const registry = contract<RegistryListResponse>("research-alpha-import.registry.valid.json");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(registry));
    render(
      <MemoryRouter initialEntries={["/research/quantbt/alpha-import"]}>
        <Routes>
          <Route path="/research/quantbt/alpha-import" element={<AlphaImportRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    const row = registry.entries[0]!;
    await waitFor(() => expect(q(`[data-registry-entry="${row.alpha_version_id}"]`)).not.toBeNull());
    const link = q(`[data-registry-entry="${row.alpha_version_id}"] a[data-action='registry-next-version']`);
    expect(entryOf(link?.getAttribute("href") ?? null)).toEqual({ kind: "open", path: AI_NATIVE_NEXT, entryAlpha: row.alpha_id, returnContext: { origin: "alpha_import", ref: row.alpha_id }, ignoredOrigin: null });
    // A3-G (DX-420): Back lands on step 3 (Register), the step whose registry the row was on, not on step 1.
    expect(returnLinkOf({ origin: "alpha_import", ref: row.alpha_id })?.path).toBe(`${alphaImportHref(row.alpha_id)}#step=register`);
    expect(returnLinkOf({ origin: "alpha_import", ref: null })?.path).toBe(alphaImportHref());
  });

  it("A3-G (DX-420): Back to Alpha Import opens that alpha's Register step without a held parse; a bare #step=register still opens step 1", async () => {
    const registry = contract<RegistryListResponse>("research-alpha-import.registry.valid.json");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(registry));
    const row = registry.entries[0]!;
    const back = returnLinkOf({ origin: "alpha_import", ref: row.alpha_id })!.path;
    window.history.replaceState(null, "", back);
    const view = render(
      <MemoryRouter initialEntries={[back]}>
        <Routes>
          <Route path="/research/quantbt/alpha-import" element={<AlphaImportRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(q(`[data-registry-entry="${row.alpha_version_id}"]`)).not.toBeNull());
    expect(q("[data-step='3']")?.hasAttribute("hidden")).toBe(false);
    expect(q("[data-step='1']")?.hasAttribute("hidden")).toBe(true);
    // Nothing is parsed: Register stays refused with its own reason.
    expect((q("[data-action='register']") as HTMLButtonElement | null)?.disabled).toBe(true);
    view.unmount();
    window.history.replaceState(null, "", "/research/quantbt/alpha-import#step=register");
    render(
      <MemoryRouter initialEntries={["/research/quantbt/alpha-import#step=register"]}>
        <Routes>
          <Route path="/research/quantbt/alpha-import" element={<AlphaImportRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(q("[data-step='1']")).not.toBeNull());
    expect(q("[data-step='1']")?.hasAttribute("hidden")).toBe(false);
  });
});

describe("R4 · Compare links 05", () => {
  const COMPARE = contract<Compare>("research-compare.attempts.valid.json");
  const ALPHA = COMPARE.alpha.alpha_id;

  function compare(body: unknown, status = 200) {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(body, status));
    render(
      <MemoryRouter initialEntries={[`/research/quantbt/alphas/${ALPHA}/compare?mode=attempts`]}>
        <Routes>
          <Route path="/research/quantbt/alphas/:alphaId/compare" element={<CompareRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    return waitFor(() => expect(q("[data-screen='compare']")?.getAttribute("aria-busy")).toBe("false"));
  }

  it("opens 05 cold, the alpha never sent as a session id, with the way back to this alpha's Compare", async () => {
    await compare(COMPARE);
    const link = q("a[data-action='open-read-results']");
    expect(link?.getAttribute("title")).toContain("no session is created");
    expect(entryOf(link?.getAttribute("href") ?? null)).toEqual({ kind: "open", path: AI_NATIVE_READ, entryAlpha: ALPHA, returnContext: { origin: "research_compare", ref: ALPHA }, ignoredOrigin: null });
    expect(returnLinkOf({ origin: "research_compare", ref: ALPHA })).toMatchObject({ path: compareHref(ALPHA), label: "Back to Compare" });
    expect(returnLinkOf({ origin: "research_compare", ref: null })).toBeNull();
  });

  it("a Compare the server refused draws no link", async () => {
    await compare({ error: { code: "NOT_FOUND" } }, 404);
    expect(q("a[data-action='open-read-results']")).toBeNull();
  });
});

describe("R5 · the legacy subnav carries its run", () => {
  const tab = () => document.querySelector("nav[aria-label='QuantBT Backtest'] a:last-child");

  it("opens 01 on the route's run, with the way back to its overview", () => {
    render(<MemoryRouter initialEntries={["/research/quantbt/runs/legacy.run_1/overview"]}><QuantBTSubnav runId="legacy.run_1" /></MemoryRouter>);
    expect(tab()?.textContent).toBe("AI Native");
    expect(entryOf(tab()?.getAttribute("href") ?? null)).toEqual({ kind: "open", path: AI_NATIVE_START, discussRun: "legacy.run_1", returnContext: { origin: "run_overview_legacy", ref: "legacy.run_1" }, ignoredOrigin: null });
    expect(returnLinkOf({ origin: "run_overview_legacy", ref: "legacy.run_1" })).toMatchObject({ path: "/research/quantbt/runs/legacy.run_1/overview", label: "Back to Run Overview" });
  });

  it("with no run in the route the tab stays the Loop Map", () => {
    render(<MemoryRouter><QuantBTSubnav runId="" /></MemoryRouter>);
    expect(tab()?.getAttribute("href")).toBe(AI_NATIVE_ROOT);
  });
});
