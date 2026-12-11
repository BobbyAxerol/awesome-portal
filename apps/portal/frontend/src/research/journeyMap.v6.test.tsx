import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { JourneyMap } from "./JourneyMap";
import type { JourneyResponse } from "./foundationClient";
import { ResearchSubnav } from "./ResearchSubnav";
import { researchState } from "./state";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function fixture(name: string): JourneyResponse {
  return JSON.parse(
    readFileSync(join(process.cwd(), "..", "..", "..", "packages", "contracts", "fixtures", name), "utf8"),
  ) as JourneyResponse;
}

const V4 = fixture("research-foundation.journey-v4.valid.json");
const V6 = fixture("research-foundation.journey-v6.valid.json");

describe("JourneyMap revision >= 5 cleanup & ResearchSubnav", () => {
  it("hides login, duplicate SHIPPED cards, and paper-soon (when preview enabled) on revision 6 while keeping AI Native cards", () => {
    vi.stubEnv("VITE_EXECUTION_PREVIEW_ENABLED", "true");
    render(
      <MemoryRouter>
        <JourneyMap descriptor={V6.descriptor} inspection={null} state={researchState({ kind: "ok", rowCount: 1 })} runId="rrun_1" />
      </MemoryRouter>,
    );

    expect(document.querySelector('[data-research-loop-strip]')).not.toBeNull();
    expect(document.querySelector('[data-loop-approvals]')?.getAttribute("href")).toBe("/governance/approvals");

    for (const hiddenId of ["login", "paper-soon", "alpha-imports-shipped", "run-library-shipped", "new-run-shipped", "run-progress-shipped"]) {
      expect(document.querySelector(`[data-card="${hiddenId}"]`), hiddenId).toBeNull();
    }
    for (const keptId of ["alpha-import", "run-library", "new-run", "run-progress", "ai-native-loop", "ai-native-next", "ai-native-start", "ai-native-read"]) {
      expect(document.querySelector(`[data-card="${keptId}"]`), keptId).not.toBeNull();
    }
  });

  it("retains legacy SHIPPED cards on revision 4", () => {
    render(
      <MemoryRouter>
        <JourneyMap descriptor={V4.descriptor} inspection={null} state={researchState({ kind: "ok", rowCount: 1 })} runId={null} />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-card="login"]')).not.toBeNull();
    expect(document.querySelector('[data-card="run-library-shipped"]')).not.toBeNull();
  });

  it("highlights New Run rather than Run Library on /research/quantbt/runs/new", () => {
    render(
      <MemoryRouter initialEntries={["/research/quantbt/runs/new?workspace_id=ws_1"]}>
        <ResearchSubnav />
      </MemoryRouter>,
    );
    const newRunTab = document.querySelector('[data-subnav-tab="new-run"]');
    const runsTab = document.querySelector('[data-subnav-tab="runs"]');
    expect(newRunTab?.getAttribute("aria-current")).toBe("page");
    expect(runsTab?.getAttribute("aria-current")).toBeNull();
    expect(newRunTab?.getAttribute("href")).toBe("/research/quantbt/runs/new?workspace_id=ws_1");
  });
});
