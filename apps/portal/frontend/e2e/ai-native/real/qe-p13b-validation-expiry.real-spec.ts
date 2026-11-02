/**
 * S12-P13 · p13b · 03 Refine Candidate: a PASS gate record that expires (A2 §9.5, §17 QE-T022, QE-T023).
 *
 * The person writes the template source on 02 (Build, first Send, Start from template, Save), opens 03 and presses
 * Check candidate: the native gates answer PASS and the record carries the upstream gate receipt's expiry
 * (`expires_at_utc_ms`, about ten minutes on the cell; read from the server, never guessed). The test waits until the
 * server's validation read says `expired: true`, then reloads 03: the screen must read the record as EXPIRED (gate line
 * `expired HH:MMZ`, the expired note), offer Check candidate and never Review registration on it.
 *
 * QE-T023 stale TTL: the screen offers no registration on the expired record, so the refusal is a labelled API fault
 * probe from the browser context (POST authoring/registrations on the expired validation): the server must answer the
 * typed 409 `REGISTRATION_VALIDATION_EXPIRED`, and the Research registry must hold no version of the alpha id.
 *
 * Then the person presses Check candidate again: a new record (new validation id, new gate receipt, a later expiry) on
 * the same bytes, read again after a reload with no trace of the expired receipt; Review registration is offered on the
 * new record and the person registers the DRAFT; the registry holds exactly one version.
 *
 * Every write under test is the person's click or typing, except the one fault probe named above. Lane
 * BROWSER_DOMAIN_REAL (the native gates and the Research registry are real; no QuantBT run, R5).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.13.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p13b-ttl-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE)
  .replace('"version": "1.0.0"', `"version": "${VERSION}"`)
  .replace('"""Minimal valid imported alpha', `"""QE-P13b ttl ${NONCE} · minimal valid imported alpha`);
const EXPIRED_NOTE = "gate receipt expired · check the same bytes again";

test.setTimeout(40 * 60_000);

type Validation = { validation_id: string; revision_id: string; source_digest: string; outcome: string; expired: boolean; expires_at_utc_ms: number | null;
  upstream_gates: { gate_receipt_id: string; expires_at_utc_ms: number } | null };

/** `HH:MMZ` of an epoch ms, as 03 prints it (`utcTime`, the UTC minute). */
function hhmm(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 16)}Z`;
}

async function save(page: Page, text: string): Promise<string> {
  await page.locator("textarea[name='Source']").fill(text);
  const button = page.getByRole("button", { name: "Save", exact: true });
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await button.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  return ((await response.json()).revision.revision_id) as string;
}

test("QE-P13b-03-expired-ttl: a PASS gate record past its expiry reads EXPIRED after reload, registration on it is refused typed, a new Check makes a new record", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];

  /* 02: a BUILD session by the person's first Send, Start from template, the source typed and saved. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P13b ${NONCE}: I will check a source and let its gate receipt expire.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = ((await (await created).json()) as { draft_id: string }).draft_id;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  const head = await save(page, SOURCE);
  assertions.push(`02: BUILD session ${sessionId} by the first Send; Start from template → ${draftId}; the person saved the source (version ${VERSION}) → head ${head}`);

  /* 03: Check candidate → PASS with the server's expiry. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  const line = page.locator("[data-gate-line]");
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const firstCheck = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const firstResponse = await firstCheck;
  const first = (await firstResponse.json()) as Validation;
  expect(firstResponse.status(), JSON.stringify(first).slice(0, 300)).toBe(201);
  expect(first.outcome).toBe("PASS");
  expect(first.revision_id).toBe(head);
  expect(first.expired).toBe(false);
  expect(first.expires_at_utc_ms, "the PASS record publishes its expiry").not.toBeNull();
  const expiresAt = first.expires_at_utc_ms!;
  const firstReceipt = first.upstream_gates!.gate_receipt_id;
  expect(first.upstream_gates!.expires_at_utc_ms).toBe(expiresAt);
  await expect(line).toContainText(`all_pass true · expires ${hhmm(expiresAt)}`);
  await expect(cta).toHaveText("Review registration");
  const firstLine = ((await line.textContent()) ?? "").trim();
  sources.push(`POST authoring/validations 201: ${first.validation_id} PASS on ${head}, gate receipt ${firstReceipt}, expires_at_utc_ms ${expiresAt} (${new Date(expiresAt).toISOString()})`);
  assertions.push(`03 Check candidate → POST validations 201: ${first.validation_id} PASS, receipt ${firstReceipt}, expires ${new Date(expiresAt).toISOString()} (${Math.round((expiresAt - Date.now()) / 1000)} s after the answer); gate line "${firstLine.slice(0, 150)}"; CTA Review registration`);

  /* Wait until the server says the record expired (its own read, never a local clock alone). */
  const readValidation = async (id: string): Promise<Validation> => {
    const response = await context.request.get(`${API}/authoring/validations/${id}`);
    expect(response.status()).toBe(200);
    return (await response.json()) as Validation;
  };
  const waitMs = Math.max(0, expiresAt - Date.now()) + 5_000;
  expect(waitMs, "the expiry is within the test budget").toBeLessThan(30 * 60_000);
  await page.waitForTimeout(waitMs);
  await expect.poll(async () => (await readValidation(first.validation_id)).expired, { timeout: 180_000, intervals: [5_000] }).toBe(true);
  const expiredRead = await readValidation(first.validation_id);
  sources.push(`GET authoring/validations/${first.validation_id} at ${new Date().toISOString()}: expired ${expiredRead.expired}, outcome ${expiredRead.outcome}, expires_at_utc_ms ${expiredRead.expires_at_utc_ms}`);

  /* Reload: 03 reads the record again from the server, as EXPIRED; Review registration is not offered. */
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(line).toContainText(`expired ${hhmm(expiresAt)}`, { timeout: 60_000 });
  await expect(line).toContainText(firstReceipt);
  /* S12-P30A: expired leads, and the counts read as what the check was. The counts come from the live line of this same record. */
  const passCounts = /· (\d+ PASS(?: · [^·]*)?) · all_pass true · expires/.exec(firstLine)?.[1];
  expect(passCounts, `the live line "${firstLine}" prints the PASS counts`).toBeTruthy();
  await expect(line).toContainText(`expired ${hhmm(expiresAt)} · was ${passCounts} · all_pass true`);
  await expect(line).not.toContainText("· expires");
  const expiredAt = ((await line.textContent()) ?? "").indexOf("expired");
  expect(expiredAt, "expired comes before the counts").toBeLessThan(((await line.textContent()) ?? "").indexOf(passCounts!));
  await expect(page.locator("[data-expired-note]")).toHaveText(EXPIRED_NOTE);
  await expect(cta).toHaveText("Check candidate");
  await expect(cta).toBeEnabled();
  await expect(page.locator("[data-refine-card='review']")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review registration" })).toHaveCount(0);
  const latestExpired = await (await context.request.get(`${API}/authoring/validations?draft_id=${draftId}&revision_id=${head}`)).json();
  expect(latestExpired.validation?.validation_id).toBe(first.validation_id);
  expect(latestExpired.validation?.expired).toBe(true);
  expect(latestExpired.axis).toBe("EXPIRED");
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const registerRow = ((snapshot.available_actions ?? []) as { action_id: string; enabled: boolean; reason_code?: string | null }[]).find((row) => row.action_id === "alpha.register_draft");
  const expiredLine = ((await line.textContent()) ?? "").trim();
  persistence.push(`page.reload() after the expiry: 03 reads ${first.validation_id} as EXPIRED (gate line "expired ${hhmm(expiresAt)}", note "${EXPIRED_NOTE}"), CTA Check candidate`);
  sources.push(`GET authoring/validations?draft_id&revision_id=${head}: validation ${latestExpired.validation?.validation_id} expired ${latestExpired.validation?.expired}, axis ${latestExpired.axis}; snapshot axes.draft_validation ${snapshot.axes?.draft_validation}, alpha.register_draft ${registerRow ? `${registerRow.enabled} ${registerRow.reason_code ?? ""}` : "not listed"}`);
  assertions.push(`after the expiry + reload: gate line "${expiredLine.slice(0, 150)}", expired note shown, CTA Check candidate (enabled), no Review registration and no review card; server latest axis ${latestExpired.axis}, snapshot draft_validation ${snapshot.axes?.draft_validation}, alpha.register_draft ${registerRow ? (registerRow.enabled ? "enabled" : `disabled ${registerRow.reason_code ?? ""}`) : "not listed"}`);

  /* Fault probe (API from the browser context, not a screen step): register on the expired record → typed 409, nothing registered. */
  const probe = await context.request.post(`${API}/authoring/registrations`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { validation_id: first.validation_id, acknowledged_source_digest: first.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p13b-ttl-reg-expired-${NONCE}` } });
  const probeBody = await probe.json();
  expect(probe.status(), JSON.stringify(probeBody).slice(0, 300)).toBe(409);
  expect(probeBody.error?.code).toBe("REGISTRATION_VALIDATION_EXPIRED");
  const registryAfterRefusal = await (await context.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`)).json();
  const versionsAfterRefusal = ((registryAfterRefusal.entries ?? []) as { alpha_version_id: string }[]).map((entry) => entry.alpha_version_id);
  expect(versionsAfterRefusal).toEqual([]);
  const draftAfterRefusal = await (await context.request.get(`${API}/drafts/${draftId}`)).json();
  expect(draftAfterRefusal.registration?.registration_id ?? null).toBeNull();
  sources.push(`fault probe POST authoring/registrations on ${first.validation_id}: HTTP ${probe.status()} ${probeBody.error?.code} "${String(probeBody.error?.message ?? "").slice(0, 100)}"; GET /research/alphas?alpha_id=${ALPHA_ID}: [${versionsAfterRefusal.join(", ")}]`);
  assertions.push(`fault probe (API, browser context): register on the expired ${first.validation_id} → HTTP ${probe.status()} ${probeBody.error?.code}; Research registry for ${ALPHA_ID}: no version; draft registration null`);

  /* A new Check on the same bytes makes a new record; the expired receipt is not reused or shown. */
  const secondCheck = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const secondResponse = await secondCheck;
  const second = (await secondResponse.json()) as Validation;
  expect(secondResponse.status(), JSON.stringify(second).slice(0, 300)).toBe(201);
  expect(second.validation_id).not.toBe(first.validation_id);
  expect(second.outcome).toBe("PASS");
  expect(second.revision_id).toBe(head);
  expect(second.source_digest).toBe(first.source_digest);
  expect(second.expired).toBe(false);
  expect(second.upstream_gates!.gate_receipt_id).not.toBe(firstReceipt);
  expect(second.expires_at_utc_ms!).toBeGreaterThan(expiresAt);
  await expect(line).toContainText(second.upstream_gates!.gate_receipt_id);
  await expect(line).toContainText(`expires ${hhmm(second.expires_at_utc_ms!)}`);
  await expect(line).not.toContainText(firstReceipt);
  await expect(page.locator("[data-expired-note]")).toHaveCount(0);
  await expect(cta).toHaveText("Review registration");
  await page.reload();
  await expect(line).toContainText(second.upstream_gates!.gate_receipt_id, { timeout: 60_000 });
  await expect(line).not.toContainText(firstReceipt);
  await expect(cta).toHaveText("Review registration");
  const latestNew = await (await context.request.get(`${API}/authoring/validations?draft_id=${draftId}&revision_id=${head}`)).json();
  expect(latestNew.validation?.validation_id).toBe(second.validation_id);
  expect(latestNew.axis).toBe("PASS");
  persistence.push(`page.reload() after the new Check: 03 reads ${second.validation_id} (receipt ${second.upstream_gates!.gate_receipt_id}), not the expired ${firstReceipt}`);
  sources.push(`POST authoring/validations 201: ${second.validation_id} PASS on the same bytes, receipt ${second.upstream_gates!.gate_receipt_id}, expires ${new Date(second.expires_at_utc_ms!).toISOString()}; latest axis ${latestNew.axis}`);
  assertions.push(`Check candidate again → POST validations 201: new record ${second.validation_id} (receipt ${second.upstream_gates!.gate_receipt_id}, expires ${hhmm(second.expires_at_utc_ms!)}) on the same digest; the expired receipt is gone from the gate line, also after reload; CTA Review registration`);

  /* Register DRAFT on the new record: exactly one version. */
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/registrations"));
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const registerResponse = await registered;
  const receipt = await registerResponse.json();
  expect(registerResponse.status(), JSON.stringify(receipt).slice(0, 300)).toBeLessThan(300);
  expect(receipt.validation_id ?? second.validation_id).toBe(second.validation_id);
  await expect(page.locator("[data-refine-card='registered']")).toContainText(receipt.alpha_version_id, { timeout: 60_000 });
  const registry = await (await context.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`)).json();
  const versions = ((registry.entries ?? []) as { alpha_version_id: string }[]).map((entry) => entry.alpha_version_id);
  expect(versions).toEqual([receipt.alpha_version_id]);
  persistence.push(`GET /research/alphas?alpha_id=${ALPHA_ID}: exactly [${versions.join(", ")}] after the refusal and the new registration`);
  assertions.push(`Review registration on the new record → alpha id ${ALPHA_ID} → Register DRAFT → ${registerResponse.status()} ${receipt.alpha_version_id} (replayed ${receipt.replayed}); registry holds exactly one version`);

  writeReceipt({
    test_id: "QE-P13b-03-expired-ttl",
    mapped_requirement_ids: ["QE-T022", "QE-T023", "QF-03-02"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "the `was` line is compared with the live line of the same record, not with the record's gate rows; the stale-TTL registration refusal is a labelled API fault probe from the browser context (03 offers no registration on an expired record, which is what the screen part asserts); no QuantBT run (R5): the Q of QE-T022 / QE-T023 rests on the native gates and the Research registry, not on a run",
  });
  await context.close();
});
