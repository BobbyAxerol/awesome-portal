/**
 * QE-T076 (provider OFF half) · with no provider path at all the loop fails every turn typed and nothing leaves the cell
 * (A2 §17; S12-P13). Lane BROWSER_DOMAIN_REAL. Run only on a cell set to `cell.sh adapter off` (fixture bridge and test
 * adapter both off), then `cell.sh adapter test` again; the cell run script does both around this spec.
 *
 * The person sends a message on 00. The server creates the session, the turn fails typed (PROVIDER_UNAVAILABLE) with no
 * tool call requested and no model usage reported, and the screen says the provider is unavailable instead of drawing an
 * answer. Capabilities admit no profile. The person's manual QuantBT surfaces still answer (Run Library). A reload reads
 * the same failure.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ROOT, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

type ActivityEvent = { sequence: number; type: string; task_id: string | null; payload: Record<string, unknown> };

async function activity(context: BrowserContext, sessionId: string): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = [];
  let cursor = 0;
  for (let n = 0; n < 20; n += 1) {
    const body = await (await context.request.get(`${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`)).json();
    out.push(...((body.items ?? []) as ActivityEvent[]));
    if (!body.has_more || body.next_after_seq === null || body.next_after_seq === undefined) break;
    cursor = body.next_after_seq as number;
  }
  return out;
}

test("QE-P13-provider-off: with no provider every turn fails typed, nothing is dispatched or reported as model usage, manual QuantBT still answers", async ({ browser }) => {
  test.skip(process.env.QE_PROVIDER_OFF !== "1", "runs only on a cell set to cell.sh adapter off (QE_PROVIDER_OFF=1)");
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P13 ${NONCE}: provider off.`);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const created = await posted;
  assertions.push(`first Send → POST ${new URL(created.url()).pathname} ${created.status()}`);
  expect(created.status()).toBeLessThan(300);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* The turn ends typed; the session is not left running. */
  await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 120_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const events = await activity(context, sessionId);
  const failures = events.filter((e) => /failed|stopped/i.test(e.type)).map((e) => `${e.type} ${JSON.stringify(e.payload.failure_code ?? e.payload.code ?? e.payload.reason_code ?? (e.payload.failure as { code?: string } | undefined)?.code ?? null)}`);
  const requested = events.filter((e) => e.type === "tool.call.requested").length;
  const deltas = events.filter((e) => /delta|message\.completed/.test(e.type) && e.task_id !== null).length;
  assertions.push(`session ${sessionId}: task axis ${snapshot.axes.task}; provider axis ${snapshot.axes.provider?.state ?? "absent"}; activity types [${[...new Set(events.map((e) => e.type))].join(", ")}]; failures [${failures.join("; ")}]; tool.call.requested ${requested}; agent text events ${deltas}`);
  expect(failures.join(" ")).toContain("PROVIDER_UNAVAILABLE");
  expect(requested).toBe(0);
  expect(snapshot.axes.provider?.state).not.toBe("TEST_ADAPTER");

  /* No model usage is reported for a provider that never ran (typed absence, never 0 tokens from a model). */
  const usage = await (await context.request.get(`${API}/sessions/${sessionId}/usage`)).json();
  const reported = JSON.stringify(usage).match(/"input_tokens":\s*[1-9]/g) ?? [];
  assertions.push(`GET usage: availability ${JSON.stringify(usage.availability ?? usage.session?.availability ?? null)}; reported input token counters above 0: ${reported.length}`);
  expect(reported).toHaveLength(0);

  const capabilities = await (await context.request.get(`${API}/provider/capabilities?session_id=${sessionId}`)).json();
  const profiles = (capabilities.profiles ?? []) as { model_profile_ref: string; runtime_label: string; admitted: boolean; not_admitted_reason: string | null }[];
  assertions.push(`GET provider/capabilities: ${profiles.map((p) => `${p.model_profile_ref} ${p.runtime_label} admitted ${p.admitted} ${p.not_admitted_reason ?? ""}`.trim()).join("; ") || "no profile"}`);
  expect(profiles.filter((p) => p.admitted)).toHaveLength(0);

  /* The screen names the failure; no answer is drawn. */
  await expect(page.getByText(/provider unavailable|no AI provider is connected/i).first()).toBeVisible({ timeout: 30_000 });
  const shown = ((await page.getByText(/provider unavailable|no AI provider is connected/i).first().textContent()) ?? "").trim();
  assertions.push(`00/01 shows "${shown}"`);
  await page.reload();
  await expect(page.getByText(/provider unavailable|no AI provider is connected/i).first()).toBeVisible({ timeout: 60_000 });
  assertions.push("after page.reload() the same failure is drawn from the server");

  /* Manual QuantBT is not touched by the AI provider switch. */
  const library = await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=1`);
  assertions.push(`manual surface: GET /api/v1/quantbt/runs (Run Library) → ${library.status()}`);
  expect(library.status()).toBe(200);

  writeReceipt({
    test_id: "QE-P13-provider-off",
    mapped_requirement_ids: ["QE-T076"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "OFF",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET /ai-native/sessions/{id}/activity and /snapshot after the turn", "page.reload(): the failure is redrawn"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/activity (typed failure, no tool.call.requested)", "GET /ai-native/sessions/{id}/usage", "GET /ai-native/provider/capabilities"],
    limitation: "egress is shown as the absence of any provider call (no adapter bound, no tool dispatched, no usage); the cell's network traffic is not captured",
  });
  await context.close();
});
