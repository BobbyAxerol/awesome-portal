/**
 * W3A · QF-05-14 (A2 §9.7, QE-T044): Open in 05 from Research Attempt Lineage. The selected attempt's run carries the same
 * AI Native entry the Run Library draws (A3-G B1, `RunEntryLink`, one run-origins read for the lineage's runs), here into 05
 * Read Results on the reader's own session that ran it, with the run and `from=attempt_lineage` (Back returns to this alpha's
 * lineage). Another member's session, a run no AI Native command admitted, or AI Native off: the Library's words, no 05 link.
 * UI_FIXTURE lane (fetch stubs); the real spec is `qe-p20b-nav-lane.real-spec.ts`.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readResultsPath } from "../features/ai-native/routes";
import { resetAiNativeAvailability } from "../features/ai-native/state/entryAvailability";
import { resolveEntry } from "../features/ai-native/state/returnContext";
import { RUN_ENTRY_COPY } from "../features/ai-native/shell/RunEntryLink";
import { LineageRoute } from "./LineageRoute";
import { lineageHref, resetLineageCache, type Lineage } from "./lineageClient";
import { forgetRunLabels } from "./runLabels";

const ROOT = join(__dirname, "..", "..", "..", "..", "..");
const LINEAGE = JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", "research-attempt-lineage.healthy.valid.json"), "utf8")) as Lineage;
const ALPHA = LINEAGE.alpha.alpha_id;
const RUN = "run-att_01";
const SESSION = "ses_w3alineageaaaaaaaaa";

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const AVAILABLE = { schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state: "AVAILABLE", reason_code: null };
const OFF = { schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state: "UNAVAILABLE", reason_code: "AI_NATIVE_NOT_ENABLED" };
const origin = (patch: Record<string, unknown> = {}) => ({ run_id: RUN, origin: "AI_NATIVE", experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", session_id: SESSION, session_access: "OWNER", ...patch });

let urls: string[] = [];
function serve(availability: unknown, items: unknown[]) {
  urls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith("/api/v1/quantbt/ai-native/availability")) return answer(availability);
    if (url.startsWith("/api/v1/quantbt/ai-native/run-origins")) return answer({ schema_version: "ai_native.run_origins.v1", workspace_id: "ws1", items });
    return answer(LINEAGE);
  });
  render(
    <MemoryRouter initialEntries={[`/research/quantbt/alphas/${ALPHA}/lineage?attempt=att_01`]}>
      <Routes>
        <Route path="/research/quantbt/alphas/:alphaId/lineage" element={<LineageRoute />} />
      </Routes>
    </MemoryRouter>,
  );
}
const actions = () => document.querySelector(`[data-panel="selected"] [data-run-actions="${RUN}"]`) as HTMLElement | null;
const entry = () => actions()?.querySelector<HTMLElement>("[data-ai-native-entry]") ?? null;

beforeEach(() => {
  resetLineageCache();
  forgetRunLabels();
  resetAiNativeAvailability();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W3A · QF-05-14 Attempt Lineage → 05 Read Results", () => {
  it("the reader's own session: Open in 05 Read on that session with the run, from attempt_lineage; one origins read for the lineage's runs", async () => {
    serve(AVAILABLE, [origin()]);
    await waitFor(() => expect(entry()?.getAttribute("data-ai-native-entry")).toBe("session-read"));
    const link = entry()!;
    expect(link.textContent).toBe(RUN_ENTRY_COPY.openRead);
    expect(link.getAttribute("title")).toBe(RUN_ENTRY_COPY.openReadTitle);
    const resolved = resolveEntry(new URLSearchParams(link.getAttribute("href")!.split("?")[1]));
    expect(resolved).toEqual({ kind: "open", path: readResultsPath(SESSION), returnContext: { origin: "attempt_lineage", ref: ALPHA }, ignoredOrigin: null, returnedRun: RUN });
    const reads = urls.filter((url) => url.startsWith("/api/v1/quantbt/ai-native/run-origins"));
    expect(reads).toHaveLength(1);
    const ids = new URL(reads[0]!, "http://x").searchParams.get("run_ids")!.split(",");
    expect(ids).toContain(RUN);
    expect(ids).not.toContain("null");
  });

  it("another member's session: the origin fact and Discuss this run, no 05 link and no session id", async () => {
    serve(AVAILABLE, [origin({ session_id: null, session_access: "NOT_OWNER" })]);
    await waitFor(() => expect(actions()?.textContent).toContain(RUN_ENTRY_COPY.notOwner));
    expect(entry()?.getAttribute("data-ai-native-entry")).toBe("discuss");
    expect(actions()?.querySelector('[data-action="open-ai-native-read"]')).toBeNull();
    expect(actions()?.textContent).not.toContain("ses_");
  });

  it("AI Native off: a word with the reason, no link, and no origins read", async () => {
    serve(OFF, [origin()]);
    await waitFor(() => expect(entry()?.getAttribute("data-ai-native-entry")).toBe("off"));
    expect(entry()?.tagName).toBe("SPAN");
    expect(urls.some((url) => url.startsWith("/api/v1/quantbt/ai-native/run-origins"))).toBe(false);
  });

  it("Back from 05 names Attempt Lineage and returns to this alpha's lineage", () => {
    const resolved = resolveEntry(new URLSearchParams(`target=ai_native_read&ref=${SESSION}&run=${RUN}&from=attempt_lineage&from_ref=${ALPHA}`));
    expect(resolved.kind === "open" && resolved.returnContext).toEqual({ origin: "attempt_lineage", ref: ALPHA });
    /* A run travels to 05 only with a session (05 offers it there); a cold 05 takes an alpha, never a run; 01 keeps discussRun. */
    expect(resolveEntry(new URLSearchParams(`target=ai_native_read&run=${RUN}`))).not.toHaveProperty("returnedRun");
    expect(resolveEntry(new URLSearchParams(`target=ai_native_start&run=${RUN}`))).toMatchObject({ discussRun: RUN });
    expect(lineageHref(ALPHA)).toContain(ALPHA);
  });
});
