/**
 * QE-T042 and QE-T063 on the cell (A2 §9.7, §17). Lane BROWSER_QUANTBT_REAL
 * (real research runs are read; none is made).
 *
 * QE-T042: 05 Read Results on a COMPLETED run of the Run Library. Every cell
 * of the QuantBT Results dock is compared with `GET /quantbt/runs/{id}/evidence`
 * read by the same person: PRESENT values verbatim with the Hub's unit and the
 * evidence ref, typed absences with the Hub's own reason (never 0 / - / N/A),
 * the WFO equity row as the Hub's sampled series link, the claim and
 * certificate as published. The agent's series read (scripted read_more)
 * appears as a REAL receipt whose revision equals the series read
 * `GET …/evidence/series?kind=EQUITY_OOS` (≤ 192 sampled points), and the
 * dock says `series ≤ 192 · sampled`. A reload reads the same cells.
 *
 * QE-T063: a FAILED run of the Run Library is pinned and the scripted
 * read_context retrieves it: REAL receipt cards and exposure rows name the
 * failed run, and 05 shows its typed absences against its own evidence read.
 *
 * Setup through the API (not under test): the pins (the adapter reads pinned
 * refs only; 05 pins from the person's Choose run card in QE-J04).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Availability = { state: string; reason_code: string | null };
type Metric = { key: string; unit: string; value: string | null; availability: Availability };
type Hub = {
  revision: string | null;
  metrics: Metric[];
  oos_performance: { metrics: Metric[] } | null;
  series: { kind: string; availability: Availability }[];
  claim: { state: string; availability: Availability; methodology_certificate: { state: string; grade: string | null; reason_code: string | null } };
  core: { native_execution?: { position_unit: string; target_notional: string; clock: string; execution_route: string } };
};

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  /* Send is offered once the session snapshot is read (a fresh page shows "the session snapshot has not offered Send yet" until then). */
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

/** The words each dock cell must carry, derived from the Hub exactly as state/researchEvidence.ts hubRows publishes them. */
function expectedRows(hub: Hub, runId: string): Record<string, { value: string; absent: boolean; ref?: string }> {
  const ref = (path: string) => `${runId}@${hub.revision ?? "UNREVISIONED"}#HISTORICAL/${path}`;
  const absence = (availability: Availability) => {
    const reason = availability.reason_code;
    if (availability.state === "NOT_APPLICABLE") return `NOT_APPLICABLE · ${reason ?? availability.state}`;
    if (availability.state === "PENDING_SOURCE_CALLBACK" || (reason !== null && reason.startsWith("PENDING"))) return reason ?? availability.state;
    const code = reason ?? availability.state;
    return code === "NOT_PUBLISHED" ? "NOT_PUBLISHED" : `NOT_PUBLISHED · ${code}`;
  };
  const out: Record<string, { value: string; absent: boolean; ref?: string }> = {};
  const cells = [
    { key: "sharpe", metric: "OOS_SHARPE", registry: "oos_performance" },
    { key: "max_drawdown_fraction", metric: "MAX_DRAWDOWN_FRACTION", registry: "metrics" },
    { key: "TRADE_COUNT", metric: "TRADE_COUNT", registry: "metrics" },
    { key: "decay", metric: "OOS_SHARPE_DECAY", registry: "oos_performance" },
  ] as const;
  for (const cell of cells) {
    const source = cell.registry === "metrics" ? hub.metrics : hub.oos_performance?.metrics ?? null;
    const metric = source?.find((item) => item.key === cell.metric);
    if (!metric) out[cell.key] = { value: "NOT_PUBLISHED", absent: true };
    else if (metric.availability.state === "AVAILABLE" && metric.value !== null) out[cell.key] = { value: `PRESENT · ${metric.value} ${metric.unit}`, absent: false, ref: ref(`${cell.registry}/${cell.metric}`) };
    else out[cell.key] = { value: absence(metric.availability), absent: true };
  }
  const equity = hub.series.find((link) => link.kind === "EQUITY_OOS");
  out.wfo_equity = equity && equity.availability.state === "AVAILABLE"
    ? { value: "series EQUITY_OOS · ≤ 192 · sampled · opens in Evidence Hub", absent: false }
    : { value: equity ? absence(equity.availability) : "NOT_PUBLISHED", absent: true };
  out.claim_family = { value: hub.claim.availability.state === "AVAILABLE" ? hub.claim.state : hub.claim.availability.reason_code ?? hub.claim.availability.state,
    absent: hub.claim.availability.state !== "AVAILABLE" || hub.claim.state === "NOT_PUBLISHED" };
  const certificate = hub.claim.methodology_certificate;
  out.certification = { value: certificate.grade ? `${certificate.state} · grade ${certificate.grade}` : certificate.reason_code ? `${certificate.state} · ${certificate.reason_code}` : certificate.state, absent: certificate.state !== "ISSUED" };
  const native = hub.core.native_execution;
  out.notional_unit = native ? { value: `${native.position_unit} · target notional ${native.target_notional}`, absent: false } : { value: "not measured · inferred", absent: true };
  out.fill_timing = native ? { value: `${native.clock} · ${native.execution_route}`, absent: false } : { value: "not measured · inferred", absent: true };
  return out;
}

async function dockRows(page: Page) {
  const cells = page.locator("[data-results-grid] [data-result-row]");
  await expect(cells.first()).toBeVisible({ timeout: 60_000 });
  return Object.fromEntries(await cells.evaluateAll((nodes) => nodes.map((n) => [n.getAttribute("data-result-row") ?? "", {
    value: (n.querySelector(".v")?.textContent ?? "").trim(),
    absent: n.querySelector(".v")?.classList.contains("absent") ?? false,
    ref: n.querySelector("[data-result-ref]")?.textContent?.trim(),
  }] as const))) as Record<string, { value: string; absent: boolean; ref?: string }>;
}

async function compareDock(page: Page, hub: Hub, runId: string) {
  const expected = expectedRows(hub, runId);
  await expect.poll(async () => (await dockRows(page)).sharpe?.value ?? "", { timeout: 60_000 }).toBe(expected.sharpe!.value);
  const shown = await dockRows(page);
  for (const [key, want] of Object.entries(expected)) {
    expect(shown[key], `dock row ${key}`).toBeTruthy();
    expect(shown[key]!.value, `dock row ${key}`).toBe(want.value);
    expect(shown[key]!.absent, `dock row ${key} absent`).toBe(want.absent);
    if (want.ref) expect(shown[key]!.ref, `dock row ${key} ref`).toBe(want.ref);
    if (want.absent) expect(shown[key]!.value).not.toMatch(/^(0|-|N\/A)$/);
  }
  return { expected, shown };
}

test("QE-T042 · QE-T063: 05 cells, units, typed absences and the sampled series equal the evidence reads; a FAILED run is retrieved by read_context", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* Runs from the person's ACL-filtered Run Library (nothing made). */
  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null };
  const completed = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).json()).items ?? []) as Row[];
  const failedRuns = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&status=FAILED&limit=10`)).json()).items ?? []) as Row[];
  /* An imported probe run with trades (J03 / J05 / J10 probes); a J12 / J06 run may be flat, which still compares but shows fewer values. */
  const run = completed.find((item) => /^qe-j(03|05|10)-/.test(item.binding?.alpha_id ?? "")) ?? completed.find((item) => item.binding?.alpha_id);
  expect(run, "a COMPLETED run with an alpha in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-T042 ${NONCE}: read a completed run.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId} (COMPLETED, from the Run Library)`);

  /* 1 · The dock cells against the person's own evidence read. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const hub = (await (await context.request.get(`/api/v1/quantbt/runs/${runId}/evidence`)).json()) as Hub;
  const first = await compareDock(page, hub, runId);
  assertions.push(`05 QuantBT Results of ${runId} = GET /quantbt/runs/{id}/evidence (revision ${hub.revision}): ${Object.entries(first.shown).filter(([k]) => k in first.expected).map(([k, v]) => `${k}=${v.value}${v.absent ? " (typed absence)" : ""}`).join(" | ")}; PRESENT cells carry the Hub unit and the evidence ref`);

  /* 2 · The agent's series read: a REAL receipt bound to the series revision; the dock says the series is sampled. */
  const series = await (await context.request.get(`/api/v1/quantbt/runs/${runId}/evidence/series?kind=EQUITY_OOS`)).json();
  await send(page, "scenario:read_more");
  await expect(page.locator("main")).toContainText("I read the pinned refs page by page.", { timeout: 300_000 });
  const seriesCard = page.locator("[data-receipt-card]").filter({ has: page.locator(".t[title^='research.read_series']") }).last();
  await expect(seriesCard).toBeVisible({ timeout: 60_000 });
  await expect(seriesCard).toHaveAttribute("data-source-kind", "REAL");
  const cardText = ((await seriesCard.textContent()) ?? "").replace(/\s+/g, " ");
  expect(cardText).toContain(runId);
  if (series.availability?.state === "AVAILABLE") {
    expect(cardText).toContain(series.revision);
    expect(series.source_sample.emitted_point_count).toBeLessThanOrEqual(192);
    await page.getByRole("tab", { name: "QuantBT Results" }).click();
    await expect(page.locator("[data-results-head]")).toContainText("series ≤ 192 · sampled");
  }
  assertions.push(`scenario:read_more: research.read_series receipt REAL for ${runId}, revision = GET …/evidence/series?kind=EQUITY_OOS revision ${series.revision} (${series.source_sample?.sampling ?? "?"}: ${series.source_sample?.emitted_point_count ?? "?"} of ${series.source_sample?.source_observation_count ?? "?"} points, ≤ 192); card reads "${cardText.slice(0, 140)}"; the dock head says "series ≤ 192 · sampled"`);

  /* 3 · Reload: the same cells from the same read. */
  await page.reload();
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await compareDock(page, hub, runId);
  assertions.push("after page.reload() the dock cells equal the evidence read again (values, units, refs, typed absences)");

  /* 4 · QE-T063: a FAILED run pinned is retrieved by read_context, and its absences are typed. */
  let failedLine = "no FAILED run in the Run Library";
  const failed = failedRuns[0]?.run_id;
  if (failed) {
    await patchContext(context, sessionId, { unpin: [{ ref_kind: "RUN", ref: runId }], pin: [{ ref_kind: "RUN", ref: failed }] });
    await page.reload();
    const exposuresBefore = ((await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json()).items ?? []) as { exposure_id: string }[];
    await send(page, "scenario:read_context");
    const closing = page.locator("[data-turn][data-role='AGENT']").filter({ hasText: "I read what is pinned; one page is not the whole ledger." }).last();
    await expect(closing).toBeVisible({ timeout: 300_000 });
    const outcome = ((await closing.textContent()) ?? "").replace(/\s+/g, " ").match(/Tool results: [^.]*\./)?.[0] ?? "no outcome line";
    const cards = page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ hasText: failed });
    await expect(cards.first()).toBeVisible({ timeout: 60_000 });
    const cardOps = await cards.evaluateAll((nodes) => nodes.map((n) => n.querySelector(".t")?.getAttribute("title")?.split(" · ")[0] ?? ""));
    const exposures = ((await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json()).items ?? []) as { exposure_id: string; source_ref?: string | null; operation_id?: string | null }[];
    const ofFailed = exposures.filter((row) => !exposuresBefore.some((before) => before.exposure_id === row.exposure_id) && JSON.stringify(row).includes(failed));
    expect(ofFailed.length).toBeGreaterThan(0);
    await page.getByRole("tab", { name: "QuantBT Results" }).click();
    await expect(page.locator("[data-run-line]")).toHaveText(failed, { timeout: 60_000 });
    const failedHubResponse = await context.request.get(`/api/v1/quantbt/runs/${failed}/evidence`);
    let dockLine = `GET evidence of ${failed} → ${failedHubResponse.status()}`;
    if (failedHubResponse.status() === 200) {
      const failedHub = (await failedHubResponse.json()) as Hub;
      const compared = await compareDock(page, failedHub, failed);
      dockLine = `05 dock of ${failed} = its evidence read: ${Object.entries(compared.shown).filter(([k]) => k in compared.expected).map(([k, v]) => `${k}=${v.value}`).join(" | ")}`;
    } else {
      const rows = await dockRows(page);
      for (const row of Object.values(rows)) expect(row.value).not.toMatch(/^(0|-|N\/A)$/);
      dockLine += `; the dock shows no number for it (${Object.entries(rows).slice(0, 4).map(([k, v]) => `${k}=${v.value}`).join(" | ")})`;
    }
    await page.reload();
    await expect(page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ hasText: failed }).first()).toBeVisible({ timeout: 60_000 });
    failedLine = `FAILED run ${failed} pinned → scenario:read_context → ${outcome}; ${cardOps.length} REAL receipt cards name it (${cardOps.join(", ")}); ${ofFailed.length} new exposure rows name it; ${dockLine}; after page.reload() the receipt cards are read back from Activity`;
  }
  assertions.push(failedLine);

  writeReceipt({ test_id: "QE-W4-read-results-series",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: failed ? ["QE-T042", "QE-T063"] : ["QE-T042"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: failed ? [runId, failed] : [runId],
    persistence_assertion_refs: ["page.reload() of 05: dock cells re-read and equal the evidence read", "page.reload() after read_context: the failed run's receipt cards drawn from Activity"],
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence (metrics / oos_performance / series / claim / core.native_execution)", "GET /quantbt/runs/{id}/evidence/series?kind=EQUITY_OOS (revision, source_sample)", "GET /ai-native/sessions/{id}/exposures"],
    limitation: "pins are set through context.update (setup; the person's Choose run card pin is QE-J04); the agent reads are the scripted TEST_ADAPTER read_more / read_context; no bars are readable on the cell (R5), so the 05 chart layers on bars are not compared; Compare's hand-off is QE-J07" });
  await context.close();
});
