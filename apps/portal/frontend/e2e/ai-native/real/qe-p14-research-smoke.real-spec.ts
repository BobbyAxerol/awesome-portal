/**
 * QE-T094 · manual Research with the AI Native flag ON, then OFF, on the same cell: no regression (A2 §17; S12-P14).
 * Lane BROWSER_QUANTBT_REAL. No model, no AI Native call is needed on any of these screens.
 *
 * Runs once per cell configuration, right after QE-J01 of that configuration (`AI_NATIVE_CELL_FLAG=ON|OFF`):
 * - ON: the newest COMPLETED Delta baseline run of the admin workspace (the one QE-J01 ON just made) is the reference run;
 *   each manual screen is opened — New Run (setup), Alpha Import, Run Library, Run Progress, Evidence Hub, Report, Search,
 *   Freeze, Replay (execute), Compare, Lineage — and what it showed is recorded: the screen root, every non-AI-Native API
 *   read (method, path with the run id generalized, status), the exact metric strings (`data-exact`, `data-headline-value`)
 *   and page errors. The observation is kept beside the receipts of this commit (owner-only).
 * - OFF: the same screens on the same reference run must show the same roots, the same API reads with the same statuses and
 *   the same exact strings, with no AI Native request at all; and the Delta run QE-J01 OFF just made is compared with the
 *   reference run: same requested spec digest → the same evidence headline values.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { HOME, cellIdentity, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const FLAG = process.env.AI_NATIVE_CELL_FLAG === "OFF" ? "OFF" : "ON";
const DELTA_ALPHA = "delta-rsi-polynomial-alpha";

test.setTimeout(20 * 60_000);

/* `alpha`: the screen lists every run of the alpha, so runs made between the passes (QE-J01 OFF and the specs between) add rows. */
type Screen = { name: string; path: (run: string) => string; root: string; alpha?: true };
const SCREENS: Screen[] = [
  { name: "New Run (setup)", path: () => "/research/quantbt/runs/new", root: "new-run" },
  { name: "Alpha Import", path: () => "/research/quantbt/alpha-import", root: "alpha-import" },
  { name: "Run Library", path: () => "/research/quantbt/runs", root: "run-library" },
  { name: "Run Progress", path: (run) => `/research/quantbt/runs/${run}/progress`, root: "run-progress" },
  { name: "Evidence Hub", path: (run) => `/research/quantbt/runs/${run}/evidence`, root: "evidence-flow" },
  { name: "Report", path: (run) => `/research/quantbt/runs/${run}/report`, root: "run-report" },
  { name: "Search", path: (run) => `/research/quantbt/runs/${run}/search`, root: "search-detail" },
  { name: "Freeze", path: (run) => `/research/quantbt/runs/${run}/freeze`, root: "freeze-detail" },
  { name: "Replay", path: (run) => `/research/quantbt/runs/${run}/execute`, root: "execute-replay" },
  { name: "Compare", path: () => `/research/quantbt/alphas/${DELTA_ALPHA}/compare`, root: "compare", alpha: true },
  { name: "Lineage", path: () => `/research/quantbt/alphas/${DELTA_ALPHA}/lineage`, root: "attempt-lineage", alpha: true },
];

type Seen = { name: string; url: string; root_visible: boolean; reads: string[]; ai_native_calls: number; availability_reads?: number; exact: string[]; page_errors: string[]; text_digest: string };
type Observation = { flag: "ON" | "OFF"; reference_run: string; screens: Seen[]; alpha_runs?: number };

const smokeDir = () => join(HOME, "receipts", cellIdentity().git_commit.slice(0, 12), "smoke");
const smokeFile = (flag: string) => join(smokeDir(), `research-smoke-${flag}.json`);

async function deltaRuns(context: BrowserContext): Promise<string[]> {
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const items = (library.items ?? library.rows ?? []) as { run_id: string; created_at?: string; binding?: { alpha_id?: string | null } | null }[];
  return items.filter((item) => item.binding?.alpha_id === DELTA_ALPHA).map((item) => item.run_id);
}

async function visit(page: Page, screen: Screen, run: string): Promise<Seen> {
  const reads = new Set<string>();
  let aiNative = 0;
  let availability = 0;
  const errors: string[] = [];
  const onResponse = (response: { url(): string; status(): number; request(): { method(): string } }) => {
    const path = new URL(response.url()).pathname;
    if (!path.startsWith("/api/")) return;
    /* A3-G (B1, B4; DX-453): the shell and the Research screens read availability to draw their AI Native word or link, with the flag
       OFF too ("AI Native off"); it writes nothing and is counted apart. Any other AI Native request still counts. */
    if (path === "/api/v1/quantbt/ai-native/availability" && response.request().method() === "GET") { availability += 1; return; }
    if (path.startsWith("/api/v1/quantbt/ai-native")) { aiNative += 1; return; }
    reads.add(`${response.request().method()} ${path.split(run).join(":run")} ${response.status()}`);
  };
  const onError = (error: Error) => errors.push(error.message.slice(0, 200));
  page.on("response", onResponse);
  page.on("pageerror", onError);
  await page.goto(screen.path(run));
  const root = page.locator(`[data-screen='${screen.root}']`).first();
  const visible = await root.waitFor({ state: "visible", timeout: 60_000 }).then(() => true, () => false);
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => null);
  const exact = await page.locator("[data-exact], [data-headline-value]").evaluateAll((nodes) =>
    nodes.map((node) => `${node.closest("[data-metric],[data-headline]")?.getAttribute("data-metric") ?? node.closest("[data-headline]")?.getAttribute("data-headline") ?? "?"}=${node.getAttribute("data-exact") ?? node.getAttribute("data-headline-value") ?? ""}`));
  const text = visible ? (await root.innerText()).replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?/g, "<t>").replace(/\b\d+ (s|min|h|d) ago\b/g, "<ago>") : "";
  page.off("response", onResponse);
  page.off("pageerror", onError);
  return { name: screen.name, url: screen.path(":run"), root_visible: visible, reads: [...reads].sort(), ai_native_calls: aiNative, availability_reads: availability, exact: exact.sort(), page_errors: errors,
    text_digest: createHash("sha256").update(text).digest("hex").slice(0, 16) };
}

test(`QE-P14-research-smoke-${FLAG}: manual Research screens with the AI Native flag ${FLAG}`, async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const moduleStatus = (await context.request.get("/api/v1/quantbt/ai-native/sessions")).status();
  expect(moduleStatus).toBe(FLAG === "OFF" ? 404 : 200);
  assertions.push(`cell configuration read from the server: GET /api/v1/quantbt/ai-native/sessions ${moduleStatus} (flag ${FLAG})`);

  const runs = await deltaRuns(context);
  const reference: Observation | null = FLAG === "OFF" && existsSync(smokeFile("ON")) ? JSON.parse(readFileSync(smokeFile("ON"), "utf8")) as Observation : null;
  if (FLAG === "OFF") expect(reference, `the ON observation of this commit (${smokeFile("ON")})`).not.toBeNull();
  const run = reference?.reference_run ?? runs[0]!;
  expect(run, "a COMPLETED Delta baseline run in the admin workspace (QE-J01 makes one)").toBeTruthy();

  const screens: Seen[] = [];
  for (const screen of SCREENS) {
    const seen = await visit(page, screen, run);
    screens.push(seen);
    assertions.push(`${FLAG} · ${seen.name} ${seen.url}: root ${seen.root_visible ? "shown" : "MISSING"}; reads ${seen.reads.join(", ") || "none"}; AI Native calls ${seen.ai_native_calls} (+ ${seen.availability_reads ?? 0} GET availability); exact strings ${seen.exact.length}; page errors ${seen.page_errors.length}; text ${seen.text_digest}`);
    expect.soft(seen.root_visible, `${seen.name} renders its screen`).toBe(true);
    expect.soft(seen.page_errors, `${seen.name} page errors`).toEqual([]);
    expect.soft(seen.reads.filter((read) => / 5\d\d$/.test(read)), `${seen.name} server errors`).toEqual([]);
    if (FLAG === "OFF") expect.soft(seen.ai_native_calls, `${seen.name}: no AI Native request with the flag off`).toBe(0);
  }

  if (FLAG === "ON") {
    mkdirSync(smokeDir(), { recursive: true, mode: 0o700 });
    writeFileSync(smokeFile("ON"), JSON.stringify({ flag: "ON", reference_run: run, screens, alpha_runs: runs.length } satisfies Observation, null, 1), { mode: 0o600 });
    assertions.push(`reference run ${run} (newest COMPLETED ${DELTA_ALPHA} run); observation kept for the OFF pass (receipts/<commit>/smoke, owner-only)`);
  } else {
    for (const off of screens) {
      const on = reference!.screens.find((item) => item.name === off.name)!;
      const identical = JSON.stringify(on.exact) === JSON.stringify(off.exact);
      /* An alpha-wide screen keeps every value the ON pass read; rows of runs made since may be added (S12-P14 closing run). */
      const left = [...off.exact];
      const kept = on.exact.every((value) => { const at = left.indexOf(value); if (at < 0) return false; left.splice(at, 1); return true; });
      const alphaScreen = SCREENS.find((item) => item.name === off.name)?.alpha === true;
      const exactOk = identical || (alphaScreen && kept);
      const same = on.root_visible === off.root_visible && JSON.stringify(on.reads) === JSON.stringify(off.reads) && exactOk;
      const exactWords = identical ? `identical (${off.exact.length})`
        : alphaScreen ? `${kept ? "every ON value kept" : "ON values MISSING"} (ON ${on.exact.length} · OFF ${off.exact.length}; Delta runs ${reference!.alpha_runs ?? "not recorded"} → ${runs.length})`
          : "DIFFER";
      assertions.push(`ON vs OFF · ${off.name}: root ${on.root_visible}/${off.root_visible}; reads ${JSON.stringify(on.reads) === JSON.stringify(off.reads) ? "identical" : `ON [${on.reads.join(", ")}] OFF [${off.reads.join(", ")}]`}; exact strings ${exactWords}; text ${on.text_digest}/${off.text_digest}; AI Native calls ${on.ai_native_calls}/${off.ai_native_calls}`);
      expect.soft(same, `${off.name}: the same screen, reads and exact values with the flag ON and OFF`).toBe(true);
    }
    /* The Delta run QE-J01 OFF just made against the reference run made with the flag ON. */
    const offRun = runs.find((id) => id !== run);
    if (offRun) {
      const evidence = async (id: string) => (await context.request.get(`/api/v1/quantbt/runs/${id}/evidence`)).json() as Promise<Record<string, unknown>>;
      const progress = async (id: string) => (await (await context.request.get(`/api/v1/research/runs/${id}/progress`)).json()) as { run: { requested_spec_digest?: string | null; execution_profile_id?: string } };
      const [refProgress, offProgress] = [await progress(run), await progress(offRun)];
      const headline = (body: Record<string, unknown>) => JSON.stringify((body.headline ?? body.metrics ?? body.summary ?? null));
      const [refEvidence, offEvidence] = [await evidence(run), await evidence(offRun)];
      const sameSpec = refProgress.run.requested_spec_digest !== undefined && refProgress.run.requested_spec_digest === offProgress.run.requested_spec_digest;
      assertions.push(`Delta ON run ${run} vs OFF run ${offRun}: requested spec digest ${refProgress.run.requested_spec_digest ?? "not served"} / ${offProgress.run.requested_spec_digest ?? "not served"}; profile ${refProgress.run.execution_profile_id} / ${offProgress.run.execution_profile_id}; evidence headline ${headline(refEvidence) === headline(offEvidence) ? "identical" : "differs"}`);
      if (sameSpec) expect.soft(headline(offEvidence), "the same requested spec gives the same evidence headline with the flag OFF").toBe(headline(refEvidence));
    } else {
      assertions.push("no second Delta run in the admin workspace to compare (QE-J01 OFF did not leave one)");
    }
  }

  writeReceipt({
    test_id: `QE-P14-research-smoke-${FLAG}`,
    mapped_requirement_ids: ["QE-T094"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: FLAG === "OFF" ? "OFF" : "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [run],
    persistence_assertion_refs: ["each screen opened by URL (a fresh read of the server)", FLAG === "OFF" ? "compared with the ON observation of the same commit" : "observation kept for the OFF pass"],
    expected_source_refs: ["the screens' own API reads (method, path, status)", "GET /quantbt/runs/{id}/evidence and /research/runs/{id}/progress (Delta ON vs OFF)", "GET /ai-native/sessions (200 ON / 404 OFF)"],
    limitation: "a smoke of each manual screen (root, reads, exact strings), not every control on it; the alpha-wide screens (Compare, Lineage) list every run of the alpha, so the OFF pass must keep every ON value and may add rows of runs made since; the flag is switched by recreating control-api with FEATURE_AI_NATIVE false, as QE-J01 OFF",
  });
  await context.close();
});
