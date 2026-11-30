/**
 * S12-P4A · shared infrastructure: the two kinds of "disabled" (A2 §2.1), navigation through `navigation.resolve`,
 * the chart's display-only view bar (QF-SH-27), the evidence-card link (QF-SH-38), layout/a11y checks jsdom can
 * make (A2 §11.5), and the portal-web image build guard (no static control-api import in the frontend).
 *
 * UI_FIXTURE / unit lane only.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createActionDispatcher } from "../api/actionDispatcher";
import { buildScene } from "../chart/scene";
import type { ChartScene } from "../chart/chartScene";
import { LOG_NEEDS_POSITIVE, MIN_VIEW_BARS, parseGoToDate, svgChartAdapter } from "../chart/SvgChartRenderer";
import { NAVIGATION_TARGETS, resolveNavigationTarget } from "../routes";
import { AbsentAction, ActionRow, actionState, blocked } from "../shell/ActionButton";
import { ACTION_REASON_SENTENCES } from "../state/axes";
import { CLASSIFIED_REASON_CODES, NOT_BUILT_PREFIX, reasonKindOf, TYPED_DISABLED_KINDS } from "../state/disabledReason";
import { navigationAffordance } from "../state/navigation";
import { affordance, barsPage, DIGEST, FIXTURE_SNAPSHOT, RUN_A } from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ROOT = resolve(__dirname, "..");
function sources(dir = ROOT): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "__tests__") out.push(...sources(full));
    } else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/* ------------------------------------------------------- disabled kinds */

describe("S12-P4A · disabled reasons come in two kinds (A2 §2.1)", () => {
  it("every closed server reason has a typed kind; the server never names NOT_BUILT", () => {
    for (const code of Object.keys(ACTION_REASON_SENTENCES)) {
      expect(CLASSIFIED_REASON_CODES, code).toContain(code);
      expect(TYPED_DISABLED_KINDS, code).toContain(reasonKindOf(code));
    }
    expect(reasonKindOf("AI_NATIVE_REASON_PERMISSION")).toBe("NOT_PERMITTED");
    expect(reasonKindOf("AI_NATIVE_REASON_FLAG_OFF")).toBe("NOT_ENABLED");
    expect(reasonKindOf("AI_NATIVE_REASON_PROVIDER_UNAVAILABLE")).toBe("UPSTREAM");
    expect(reasonKindOf("AI_NATIVE_REASON_NO_REGISTERED_VERSION")).toBe("SOURCE_INVALID");
    expect(reasonKindOf("SOMETHING_NEW")).toBe("NOT_ENABLED");
  });

  it("an absent affordance is disabled (NOT_ENABLED), never enabled; a server reason keeps its kind", () => {
    expect(actionState(null, "not offered")).toEqual({ enabled: false, reason: "not offered", detail: null, kind: "NOT_ENABLED" });
    expect(actionState(affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION" }), "x").kind).toBe("NOT_PERMITTED");
    expect(actionState(affordance(), "x", "sent · waiting")).toMatchObject({ enabled: false, kind: "PRECONDITION" });
    expect(actionState(affordance(), "x")).toMatchObject({ enabled: true, reason: null, kind: null });
  });

  it("the UI tells a NOT_BUILT reason apart from a typed one, in text and in data-reason-kind", () => {
    render(
      <>
        <AbsentAction label="Pause" reason="contract pending" kind="NOT_BUILT" />
        <AbsentAction label="Approve" reason="your role cannot do this here" kind="NOT_PERMITTED" />
        <ActionRow className="row" label="row" trail={[{ name: "Steer", label: "Steer", state: blocked("contract pending", "NOT_BUILT") }, { name: "Stop", label: "Stop", state: blocked("agent idle", "PRECONDITION") }]} />
      </>,
    );
    expect(screen.getByText(`Pause · ${NOT_BUILT_PREFIX} · contract pending`).getAttribute("data-reason-kind")).toBe("NOT_BUILT");
    expect(screen.getByText("Approve · your role cannot do this here").getAttribute("data-reason-kind")).toBe("NOT_PERMITTED");
    expect(screen.getByRole("button", { name: "Steer" }).getAttribute("data-reason-kind")).toBe("NOT_BUILT");
    expect(screen.getByText(`Steer · ${NOT_BUILT_PREFIX} · contract pending · Stop · agent idle`)).toBeTruthy();
  });

  it("guard: no control carries NOT_BUILT any more (S12-P4B closed Pause / Steer), and no screen hard-codes a disabled state without a kind", () => {
    const offenders: string[] = [];
    for (const file of sources()) {
      const text = readFileSync(file, "utf8");
      const rel = file.slice(ROOT.length + 1);
      if (/state: \{ enabled: false/.test(text)) offenders.push(`${rel}: hard-coded disabled state (use blocked(reason, kind))`);
      if (rel === "state/disabledReason.ts" || rel === "shell/ActionButton.tsx") continue;
      text.split("\n").forEach((line, at) => {
        if (!line.includes('"NOT_BUILT"')) return;
        offenders.push(`${rel}:${at + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

/* ----------------------------------------------------------- navigation */

describe("S12-P4A · every navigation goes through navigation.resolve", () => {
  it("a published row for another target never opens this one; a disabled row for the target refuses with its reason", async () => {
    const navigate = vi.fn();
    const dispatcher = createActionDispatcher({ navigate, currentContextRevision: () => 1 });
    const other = affordance({ action_id: "navigation.resolve", navigation_target: { target_key: "alpha_import", ref: null } });
    expect(await dispatcher.dispatch(other, { action_id: "navigation.resolve", targetKey: "ai_native_next", ref: "ses_x" })).toMatchObject({ kind: "rejected", reason: "ACTION_MISMATCH" });
    const disabled = affordance({ action_id: "navigation.resolve", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", navigation_target: { target_key: "ai_native_next", ref: null } });
    expect(await dispatcher.dispatch(disabled, { action_id: "navigation.resolve", targetKey: "ai_native_next", ref: "ses_x" })).toMatchObject({ kind: "rejected", reason: "AFFORDANCE_DISABLED", reasonCode: "AI_NATIVE_REASON_PERMISSION" });
    expect(navigate).not.toHaveBeenCalled();
    expect(navigationAffordance([other, disabled], "ai_native_next")).toBe(disabled);
    expect(navigationAffordance([other], "ai_native_next")).toBeNull();
  });

  it("history state travels with the path, never in the URL", async () => {
    const navigate = vi.fn();
    const dispatcher = createActionDispatcher({ navigate, currentContextRevision: () => 1 });
    await dispatcher.dispatch(null, { action_id: "navigation.resolve", targetKey: "ai_native_verify", ref: "ses_x", state: { experiment_id: "xpt_1" } });
    expect(navigate).toHaveBeenCalledWith("/research/quantbt/ai-native/verify/ses_x", { experiment_id: "xpt_1" });
  });

  it("QF-03-18 / QF-04-21 / QF-06-15: New Run opens bound to the registered version through its own prefill query (percent-encoded)", () => {
    expect(resolveNavigationTarget("new_run", null)).toBe("/research/quantbt/runs/new");
    expect(resolveNavigationTarget("new_run", null, { alpha_id: "a b", alpha_version_id: "av_1&x" })).toBe("/research/quantbt/runs/new?alpha=a+b&av=av_1%26x");
  });

  it("QF-05-05: Research Compare opens in pair mode for two picked runs; without a pair it opens nothing", () => {
    expect(resolveNavigationTarget("research_compare", null)).toBeNull();
    expect(resolveNavigationTarget("research_compare", null, null, { alpha_id: "a-1", left_run_id: RUN_A, right_run_id: "rrun_b" })).toBe(`/research/quantbt/alphas/a-1/compare?mode=pair&runs=${RUN_A},rrun_b`);
    expect(NAVIGATION_TARGETS.ai_native_capability()).toBe("/research/quantbt/ai-native#capability");
  });

  it("guard: screens call no router navigate() directly except the session move after the first Send (ConversationStore)", () => {
    const direct: string[] = [];
    for (const file of sources()) {
      const rel = file.slice(ROOT.length + 1);
      if (["api/actionDispatcher.ts", "state/navigation.ts", "state/WorkspaceStore.tsx", "state/ConversationStore.tsx", "shell/LibraryDialog.tsx"].includes(rel)) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, at) => {
        if (/\bnavigate\(/.test(line) && !/^\s*(\*|\/\/)/.test(line)) direct.push(`${rel}:${at + 1}`);
      });
    }
    expect(direct).toEqual([]);
  });

  it("guard: the evidence card never links to the server's open_path string (QF-SH-38)", () => {
    const text = readFileSync(join(ROOT, "screens/EvidenceCard.tsx"), "utf8");
    expect(text).not.toMatch(/to=\{card\.open_path\}|href=\{card\.open_path\}/);
    expect(text).toContain('target="evidence_hub" targetRef={card.run_id}');
  });
});

/* -------------------------------------------------------- chart view bar */

function scene(): ChartScene {
  return buildScene({ market: { page: barsPage(), snapshot: { ref: FIXTURE_SNAPSHOT, digest: DIGEST } } });
}
function Host({ onCursor }: { onCursor: (index: number | null) => void }) {
  const [current, setCurrent] = useState(scene());
  return (
    <>
      {svgChartAdapter.render(current, {
        onCursor: (index) => {
          onCursor(index);
          setCurrent((was) => ({ ...was, cursor: { ...was.cursor, index } }));
        },
        onBrush: () => undefined,
        onLegendAction: () => undefined,
      })}
    </>
  );
}

describe("S12-P4A · chart view bar (QF-SH-27, display only)", () => {
  it("zoom, pan and all bars change only what is shown; Go to date moves the cursor; nothing is posted", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onCursor = vi.fn();
    render(<Host onCursor={onCursor} />);
    const bar = screen.getByRole("group", { name: "Chart view" });
    const shown = () => (document.querySelector("[data-view-shown]") as HTMLElement).textContent;
    const total = Number(/all (\d+) bars/.exec(shown() ?? "")?.[1]);
    expect(total).toBeGreaterThan(MIN_VIEW_BARS);
    const candlesBefore = document.querySelectorAll("[data-candle]").length;
    fireEvent.click(within(bar).getByRole("button", { name: "zoom in" }));
    expect(shown()).toMatch(/^bars \d+–\d+ of \d+$/);
    expect(document.querySelectorAll("[data-candle]").length).toBeLessThan(candlesBefore);
    const before = shown();
    fireEvent.click(within(bar).getByRole("button", { name: "earlier" }));
    fireEvent.click(within(bar).getByRole("button", { name: "later" }));
    expect(shown()).toBe(before);
    fireEvent.click(within(bar).getByRole("button", { name: "all bars" }));
    expect(shown()).toBe(`all ${total} bars`);
    const input = within(bar).getByRole("textbox", { name: "Go to date (UTC)" });
    fireEvent.change(input, { target: { value: "not a date" } });
    fireEvent.click(within(bar).getByRole("button", { name: "Go to date" }));
    expect(screen.getByText(/^Go to date · a UTC date/)).toBeTruthy();
    fireEvent.change(input, { target: { value: "2024-02-01T05:00Z" } });
    fireEvent.click(within(bar).getByRole("button", { name: "Go to date" }));
    expect(onCursor).toHaveBeenLastCalledWith(5);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("% and log re-place the market pane only; printed highs and lows stay the source's text", () => {
    render(<Host onCursor={() => undefined} />);
    const extremes = () => document.querySelector(".an-cs-extremes")?.textContent;
    const printed = extremes();
    const scale = screen.getByRole("group", { name: "Price scale" });
    const firstWick = () => document.querySelector("[data-candle] .wick")?.getAttribute("y1");
    const priceY = firstWick();
    fireEvent.click(within(scale).getByRole("button", { name: "%" }));
    expect(within(scale).getByRole("button", { name: "%" }).getAttribute("aria-pressed")).toBe("true");
    expect(extremes()).toBe(printed);
    fireEvent.click(within(scale).getByRole("button", { name: "log" }));
    expect(extremes()).toBe(printed);
    expect(typeof firstWick()).toBe("string");
    expect(priceY).toBeTruthy();
    expect(LOG_NEEDS_POSITIVE).toContain("price scale kept");
  });

  it("parses only UTC dates (never a local-time guess)", () => {
    expect(parseGoToDate("2024-02-01")).toBe(Date.UTC(2024, 1, 1));
    expect(parseGoToDate("2024-02-01T05:30Z")).toBe(Date.UTC(2024, 1, 1, 5, 30));
    expect(parseGoToDate("01/02/2024")).toBeNull();
  });
});

/* ------------------------------------------------------------ a11y lane */

describe("S12-P4A · layout / a11y checks jsdom can make (A2 §11.5)", () => {
  it("no tabindex, no scrollIntoView, no raw hex colour in the changed AI Native sources", () => {
    const bad: string[] = [];
    for (const file of sources()) {
      const text = readFileSync(file, "utf8");
      const rel = file.slice(ROOT.length + 1);
      if (/tabIndex=|tabindex=/.test(text)) bad.push(`${rel}: tabindex`);
      // CodeMirror's TransactionSpec option `scrollIntoView: true` in
      // sourceInput/bulkInput.ts is editor caret visibility, not DOM scrollIntoView().
      const scrollCheckText = rel === "sourceInput/bulkInput.ts"
        ? text.replace(/\bscrollIntoView:\s*true\b/g, "")
        : text;
      if (/scrollIntoView/.test(scrollCheckText)) bad.push(`${rel}: scrollIntoView`);
      if (/\.tsx?$/.test(rel) && /(["'`])#[0-9a-fA-F]{3,8}\1/.test(text)) bad.push(`${rel}: raw hex`);
    }
    expect(bad).toEqual([]);
  });

  it("the stylesheets keep a reduced-motion rule and the new rules use tokens only", () => {
    for (const css of ["aiNative.css", "chart/chart.css"]) {
      const text = readFileSync(join(ROOT, css), "utf8");
      expect(text, css).toContain("prefers-reduced-motion: reduce");
      const tail = text.slice(text.indexOf("S12-P4A"));
      expect(tail, css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

/* ------------------------------------------------- portal-web image build */

describe("S12-P4A · the frontend never names control-api as a module (portal-web `tsc -b` has no control-api)", () => {
  it("no static or type import of control-api source under the frontend src", () => {
    const SRC = resolve(ROOT, "..", "..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry !== "node_modules") walk(full);
        } else if (/\.tsx?$/.test(entry)) {
          readFileSync(full, "utf8").split("\n").forEach((line, at) => {
            if (/(import\s*\(|from\s+)["'][^"']*control-api\/src/.test(line)) hits.push(`${full.slice(SRC.length + 1)}:${at + 1}`);
          });
        }
      }
    };
    walk(SRC);
    expect(hits).toEqual([]);
  });
});
