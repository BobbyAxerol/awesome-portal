/**
 * AI Native lane · recovery CTAs (`G:1815` "all recovery CTAs", UXB-T080).
 *
 * Table-driven: every typed failure that a contract sample can produce,
 * shown on the screen that meets it.
 *
 * - Turn failures (01, live stub engine, provider flag on): the `turn.failed`
 *   error of each bridge / provider transcript that ends in one
 *   (`bridge/fixtures/transcript_{quota,timeout,malformed_tool}.json`,
 *   `provider/fixtures/transcript_{auth_revoked,capability_unsupported,
 *   context_too_large,provider_unavailable}.json`) and the S8 sample
 *   `turn-failed-egress-consent` (with the `axis-consent-missing` axis).
 * - Error bodies on their writes: `experiments/batch-reuse-unavailable` and
 *   `batch-run-budget-exhausted` (04 Approve batch), `memory/decision-accept-
 *   conflict` (06 Accept), `memory/finding-value-mismatch` (05 Record
 *   observation).
 *
 * Each row asserts: the failure's typed words are on screen; the way on is a
 * server-offered CTA or the composer (never a dead end); never two Retry
 * buttons for one failure. F11-01 (recover card and provider card both
 * offering Retry) is recorded as a finding, not fixed here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { SID } from "../../src/features/ai-native/__tests__/fixtures";

import { lane, open, quiet, receipt, screenRoot, tail, until } from "./harness";
import { CONTRACTS, FRONTEND } from "./paths";
import { batchScenario } from "./sc-batch";
import { memoryScenario } from "./sc-memory";
import { providerScenario } from "./sc-provider";
import type { FailureFields } from "./world";

const ROOT = "/research/quantbt/ai-native";
const STRICT = process.env.AI_NATIVE_E2E_STRICT === "1";

function finding(key: string, id: string, text: string): void {
  tail("findings.txt", `recovery · ${key} · ${id} · ${text}`);
  if (STRICT) expect.soft(text, `finding ${id}`).toBe("");
}

const retryButtons = (page: Page) => page.getByRole("button", { name: /^Retry\b/ });

/*
 * The screen's own words, read from the FE source (its modules read
 * `import.meta.env` and cannot load in the runner): `FAILURE_WORDS` of
 * `state/axes.ts` and the copy objects of `api/aiNativeRefusal.ts`.
 */
const AXES = readFileSync(join(FRONTEND, "src", "features", "ai-native", "state", "axes.ts"), "utf8");
const REFUSAL = readFileSync(join(FRONTEND, "src", "features", "ai-native", "api", "aiNativeRefusal.ts"), "utf8");
const TASK_PROVIDER = /provider:\s*"([^"]+)"/.exec(AXES.slice(AXES.indexOf("TASK_LABELS")))?.[1] ?? "provider unavailable";
function failureLabel(code: string): string {
  const block = AXES.slice(AXES.indexOf("const FAILURE_WORDS"), AXES.indexOf("const FAILURE_LABEL"));
  const m = new RegExp(`${code}:\\s*(?:"([^"]+)"|TASK_LABELS\\.provider)`).exec(block);
  if (!m) throw new Error(`no FAILURE_WORDS entry for ${code}`);
  return m[1] ?? TASK_PROVIDER;
}
function copyOf(key: string): string {
  const m = new RegExp(`\\n\\s*${key}:\\s*"([^"]+)"`).exec(REFUSAL);
  if (!m) throw new Error(`no copy ${key} in aiNativeRefusal.ts`);
  return m[1];
}
const BATCH_COPY = { reuseUnavailable: copyOf("reuseUnavailable"), runBudgetExhausted: copyOf("runBudgetExhausted") };
const MEMORY_COPY = { findingValueMismatch: copyOf("findingValueMismatch") };

/* ----------------------------------------------------- turn failure rows */

interface TurnRow {
  source: string;
  code: string;
  fields: FailureFields;
  axis?: string;
}

function turnRows(): TurnRow[] {
  const rows: TurnRow[] = [];
  const files = [
    ["bridge", "fixtures", "transcript_quota.json"],
    ["bridge", "fixtures", "transcript_timeout.json"],
    ["bridge", "fixtures", "transcript_malformed_tool.json"],
    ["provider", "fixtures", "transcript_auth_revoked.json"],
    ["provider", "fixtures", "transcript_capability_unsupported.json"],
    ["provider", "fixtures", "transcript_context_too_large.json"],
    ["provider", "fixtures", "transcript_provider_unavailable.json"],
  ];
  for (const parts of files) {
    const events = JSON.parse(readFileSync(join(CONTRACTS, "ai-native", ...parts), "utf8")) as Array<{ type?: string; payload?: { error?: Record<string, unknown> } }>;
    const failed = events.find((e) => e.type === "turn.failed");
    if (!failed?.payload?.error) continue;
    const e = failed.payload.error;
    rows.push({
      source: parts.join("/"),
      code: String(e.code),
      fields: { retryable: Boolean(e.retryable), consumer_action: String(e.consumer_action), side_effect_state: String(e.side_effect_state), retry_after_seconds: (e.retry_after_seconds as number | null) ?? null, message_safe: `transcript ${String(e.code)} · ${parts[2]}` },
    });
  }
  const egress = JSON.parse(readFileSync(join(CONTRACTS, "ai-native", "provider", "samples", "turn-failed-egress-consent.json"), "utf8")) as { responses: { aiNativeActivityListV1: { items: Array<{ type: string; payload: Record<string, unknown> }> } } };
  const item = egress.responses.aiNativeActivityListV1.items.find((i) => i.type === "turn.failed")!;
  const { code, ...rest } = item.payload as unknown as { code: string } & FailureFields;
  rows.push({ source: "provider/samples/turn-failed-egress-consent.json", code, fields: rest, axis: "axis-consent-missing" });
  return rows;
}

test.describe("recovery · turn failures on 01 (provider flag on)", () => {
  for (const row of turnRows()) {
    test(`turn.failed ${row.code} (${row.source})`, async ({ browser }) => {
      const l = await lane(browser, providerScenario({ code: row.code, failure: row.fields, tool: false, name: `recovery-${row.code}`, axis: row.axis }), { width: 1440, height: 900 });
      try {
        await open(l.page, l.stub, `${ROOT}/s/${SID}`, screenRoot("01 Start Research"));
        await l.page.getByRole("textbox", { name: "Message" }).fill("Read the evidence of the pinned run");
        await l.page.getByRole("button", { name: "Send", exact: true }).click();
        const s = l.stub.world.byId.get(SID)!;
        await until(async () => s.latestAttempt?.status === "FAILED", 15_000, "attempt FAILED");
        await quiet(l.page, l.stub);
        await l.page.waitForTimeout(600);
        const label = failureLabel(row.code);
        await expect(l.page.getByText(label, { exact: false }).first(), `${row.code}: typed words "${label}" on screen`).toBeVisible({ timeout: 10_000 });
        const retries = await retryButtons(l.page).count();
        const enabledRetries = await retryButtons(l.page).evaluateAll((els) => els.filter((el) => !(el as HTMLButtonElement).disabled).length);
        if (row.fields.retryable) {
          expect(enabledRetries, `${row.code}: a retryable failure offers Retry`).toBeGreaterThanOrEqual(1);
        } else {
          expect(enabledRetries, `${row.code}: a non-retryable failure offers no enabled Retry`).toBe(0);
        }
        if (retries > 1) finding(row.code, "F11-01", `${retries} Retry buttons for one failure (recover card + provider card)`);
        /* never a dead end: an enabled Retry, an enabled CTA in a failure card, or the composer */
        await l.page.getByRole("textbox", { name: "Message" }).fill("Try a smaller scope");
        const sendEnabled = await l.page.getByRole("button", { name: "Send", exact: true }).isEnabled();
        const cardCtas = await l.page.locator("[data-recover] button:not([disabled]), [data-provider-failure] button:not([disabled]), [data-consent-card] button:not([disabled])").count();
        expect(enabledRetries + cardCtas + (sendEnabled ? 1 : 0), `${row.code}: a way on (Retry, card CTA or composer)`).toBeGreaterThan(0);
        expect(l.stub.net.writes().filter((r) => /\/experiments|\/approvals|\/analyses|\/runs/.test(r.path)), "no compute on a turn failure").toEqual([]);
        receipt("recovery.json", `turn-${row.code}`, {
          result: retries > 1 ? "PASS · fixture · F11-01 recorded" : "PASS · fixture",
          source: row.source,
          retryable: row.fields.retryable,
          consumer_action: row.fields.consumer_action,
          label,
          retry_buttons: retries,
          enabled_retry: enabledRetries,
          card_ctas: cardCtas,
          composer_send_enabled: sendEnabled,
          zod_fail: l.stub.ledger.fail,
        });
        expect.soft(l.stub.ledger.fail, `${row.code}: zod failures ${JSON.stringify(l.stub.ledger.failures.slice(0, 2))}`).toBe(0);
        expect.soft(l.stub.unhandled, `${row.code}: every request answered`).toEqual([]);
      } finally {
        await l.close();
      }
    });
  }
});

/* ------------------------------------------------------ error body rows */

test.describe("recovery · contract error samples on their writes", () => {
  for (const name of ["batch-reuse-unavailable", "batch-run-budget-exhausted"] as const) {
    test(`04 Approve batch → ${name}`, async ({ browser }) => {
      const l = await lane(browser, batchScenario({ start: "ready", refuseApprovals: name }), { width: 1440, height: 900 });
      try {
        await open(l.page, l.stub, `${ROOT}/verify/${SID}`, screenRoot("04 Verify with QuantBT"));
        const cta = l.page.locator("[data-header-cta] button").first();
        await expect(cta).toBeEnabled({ timeout: 15_000 });
        await cta.click();
        const copy = name === "batch-reuse-unavailable" ? BATCH_COPY.reuseUnavailable : BATCH_COPY.runBudgetExhausted;
        await expect(l.page.locator("[data-verify-refusal]").first()).toContainText(copy, { timeout: 10_000 });
        expect(l.stub.bodiesOf("POST", "/approvals").length).toBe(1);
        expect(await retryButtons(l.page).count(), "no Retry for a refusal that approved nothing").toBeLessThanOrEqual(1);
        const enabled = await l.page.locator(".an-root button:not([disabled])").allTextContents();
        expect(enabled.some((t) => /fresh run|Run the rest/i.test(t)), "no fallback offered").toBe(false);
        expect(enabled.length, "the screen keeps a way on (chat, Actions, picker)").toBeGreaterThan(0);
        receipt("recovery.json", `error-${name}`, { result: "PASS · fixture", copy, approvals_posted: 1 });
      } finally {
        await l.close();
      }
    });
  }

  test("06 Accept decision → decision-accept-conflict (409 PROFILE_REVISION_CONFLICT): merge view with Reload and review", async ({ browser }) => {
    const l = await lane(browser, memoryScenario({ proposed: true, refuse: "accept" }), { width: 1440, height: 900 });
    try {
      await open(l.page, l.stub, `${ROOT}/next/${SID}`, screenRoot("06 Next Version"));
      const card = l.page.locator('[data-next-card="decision"]').first();
      await card.getByRole("button", { name: "Accept decision" }).click();
      const merge = l.page.locator('[data-next-card="conflict"]').first();
      await expect(merge).toBeVisible({ timeout: 10_000 });
      await expect(merge.getByRole("button", { name: /Reload and review/ })).toBeEnabled();
      await expect(card.getByRole("button", { name: "Accept decision" })).toBeDisabled();
      expect(l.stub.bodiesOf("POST", "/accept").length).toBe(1);
      expect(await retryButtons(l.page).count()).toBeLessThanOrEqual(1);
      receipt("recovery.json", "error-decision-accept-conflict", { result: "PASS · fixture", cta: "Reload and review", accept_posts: 1 });
    } finally {
      await l.close();
    }
  });

  test("05 Record observation → finding-value-mismatch (422): what was not saved, read the lane again", async ({ browser }) => {
    const l = await lane(browser, memoryScenario({ refuse: "observation" }), { width: 1440, height: 900 });
    try {
      await open(l.page, l.stub, `${ROOT}/read-results/${SID}`, screenRoot("05 Read Results"));
      await l.page.locator('[data-result-row="sharpe"]').first().waitFor({ timeout: 15_000 });
      const card = l.page.locator("[data-memory-readout]").first();
      await card.getByRole("button", { name: "Save lesson" }).click();
      const form = l.page.getByRole("form", { name: "Save lesson" });
      await form.getByRole("textbox", { name: "lesson" }).fill("net return held on b.w2");
      await form.getByRole("combobox", { name: "role" }).selectOption("STRENGTH");
      await form.getByRole("combobox", { name: "value" }).selectOption("sharpe");
      await form.getByRole("button", { name: "Record observation" }).click();
      const refusal = l.page.locator("[data-lesson-refusal]").first();
      await expect(refusal).toContainText(MEMORY_COPY.findingValueMismatch, { timeout: 10_000 });
      await expect(refusal).toContainText("read the lane again");
      expect(l.stub.bodiesOf("POST", "/observations").length).toBe(1);
      expect(await retryButtons(l.page).count()).toBeLessThanOrEqual(1);
      receipt("recovery.json", "error-finding-value-mismatch", { result: "PASS · fixture", observation_posts: 1 });
    } finally {
      await l.close();
    }
  });
});
