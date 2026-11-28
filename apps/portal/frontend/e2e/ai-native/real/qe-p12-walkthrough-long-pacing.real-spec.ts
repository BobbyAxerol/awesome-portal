/**
 * S12-P12 · p12b · A2 §11.4 clear-flow walk-through, the two rows the P11 map
 * (phase-reports/S12_P11.md §4) left open: "long source" (NOT_RUN) and
 * "2 jobs in parallel" (partial: whether 04 names the pacing reason).
 *
 * A. QE-P12-long-source (BROWSER_DOMAIN_REAL; no QuantBT run). The person's
 *    own source on 02: the template through `unitWeight()` plus a long block
 *    of comments (≈ 2 400 lines, > 64 KiB), pasted into the editor, a line
 *    typed at its end, saved; the editor must scroll inside its pane at
 *    1440×900 with Save, Check, the composer and the header CTA reachable
 *    (boxes measured like qe-w5-layout-keyboard); 03 Check candidate runs
 *    the native gates on exactly those bytes (digest computed here = the
 *    revision's = the validation's); Review registration names them; a
 *    reload reads the same bytes back. Then the limits found in the code:
 *    `source_text` ≤ 262 144 UTF-8 bytes (drafts.contract.ts:368, drafts.
 *    logic.ts:65 `DRAFT_SOURCE_TOO_LARGE` 413; research_alpha_analyzer.py
 *    MAX_SOURCE_BYTES 256 KiB; the Zod string max 262 144 counts UTF-16
 *    units): exactly 262 144 ASCII bytes is saved and checked; 262 145 ASCII
 *    characters and 262 144 characters holding multibyte text (> 262 144
 *    bytes) are each refused with a typed line on 02, the head unchanged.
 *
 * B. QE-P12-pacing-reason (BROWSER_QUANTBT_REAL). One AI Native run of
 *    cell-admin is made active (session A, long windows, as QF-04-15); on a
 *    second session's experiment the person presses Approve & run. The
 *    server keeps that command READY `PACING_RUN_ACTIVE` with a DEFER
 *    pacing receipt naming run A (GET command, GET experiment, snapshot).
 *    A2: the person must see what is pending and why. The spec is written
 *    for the FE fix of this pass (VerifyProbe: chip `waiting · pacing`, the
 *    run cell, message, Context and Next name the server's reason and run A,
 *    Retry dispatch from the server's `commands.retry_dispatch` row); on the
 *    d1113d4a images those checks fail (soft, so the rest still runs) and the
 *    texts 04 showed are logged. Then run A ends (the person cancels it on
 *    04 while RUN_CANCEL allows, or it completes first), the spec records whether the server
 *    sends the waiting command by itself (it has no sweeper for a probe,
 *    DX-171), and the person presses Retry dispatch: 04 binds the run.
 *
 * Setup through the API (not under test), labelled where it happens: B's
 * draft / Check / DRAFT registration / experiments / pins; a route-9 retry
 * only if run A itself was deferred behind another agent's run; cleanup
 * cancels any run of this test still active, so other specs are not paced
 * behind it.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const SEQ = Number.parseInt(NONCE, 36) % 100000;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const LIMIT = 262_144;
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

test.setTimeout(45 * 60_000);

type Ref = { ref_kind: string; ref: string };

function digestOf(text: string): string {
  return `sha256:${createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex")}`;
}

function bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** The template (unit weight) with this pass's version and a tagged docstring. */
function baseSource(version: string, tag: string): string {
  return unitWeight(TEMPLATE)
    .replace('"version": "1.0.0"', `"version": "${version}"`)
    .replace('"""Minimal valid imported alpha', `"""${tag} ${NONCE} · minimal valid imported alpha`);
}

/** A comment line of the harmless padding block (ASCII only; comments add no AST node). */
function padLine(index: number, extra = ""): string {
  return `# note ${String(index).padStart(5, "0")}: the regime gate compares the fast and slow means of known closes only${extra}`;
}

/** `base` + a comment block of `lines` lines. */
function withComments(base: string, lines: number): string {
  const out = [base.endsWith("\n") ? base.slice(0, -1) : base, "", "# ---- design notes (comments only) ----"];
  for (let i = 1; i <= lines; i += 1) out.push(padLine(i));
  return `${out.join("\n")}\n`;
}

/** `base` + comments to exactly `target` UTF-8 bytes (ASCII; the last line is padded with `x`). */
function exactBytes(base: string, target: number): string {
  let text = `${base.endsWith("\n") ? base.slice(0, -1) : base}\n\n# ---- design notes (comments only) ----\n`;
  let i = 1;
  while (bytes(text) + padLine(i).length + 1 <= target - 40) {
    text += `${padLine(i)}\n`;
    i += 1;
  }
  const rest = target - bytes(text) - 1; // the final newline
  text += `${`# end of notes ${"x".repeat(200)}`.slice(0, rest)}\n`;
  if (bytes(text) !== target) throw new Error(`exactBytes: ${bytes(text)} != ${target}`);
  return text;
}

/* -------------------------------------------------------------- helpers */

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

interface Box { x: number; y: number; w: number; h: number }

async function boxOf(page: Page, locator: Locator): Promise<{ box: Box | null; visible: boolean; inside: boolean }> {
  const viewport = page.viewportSize()!;
  if ((await locator.count()) === 0) return { box: null, visible: false, inside: false };
  const target = locator.first();
  const visible = await target.isVisible();
  const raw = await target.boundingBox();
  const box = raw ? { x: Math.round(raw.x), y: Math.round(raw.y), w: Math.round(raw.width), h: Math.round(raw.height) } : null;
  const inside = raw !== null && raw.x >= 0 && raw.y >= 0 && raw.x + raw.width <= viewport.width + 0.5 && raw.y + raw.height <= viewport.height + 0.5;
  return { box, visible, inside };
}

const fmt = (b: Box | null) => (b ? `${b.x},${b.y} ${b.w}×${b.h}` : "no box");

/* =================================================================== A */

test("QE-P12-long-source: a long valid source pasted and typed on 02 saves, scrolls in its pane, is checked on 03 byte for byte, reads back after reload; over 262 144 bytes is a typed refusal", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  /* The person pastes from the clipboard (Control+V): the browser's clipboard is filled first, which changes no app state. */
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  const version = `1.9.${SEQ}`;

  /* The person's BUILD session on 02, then Start from template. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P12 ${NONCE}: I will paste a long source by hand.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = ((await (await created).json()) as { draft_id: string }).draft_id;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  assertions.push(`BUILD session ${sessionId} by the first Send on 02; Start from template → ${draftId}`);

  const editor = page.locator("textarea[name='Source']");
  const saveButton = page.getByRole("button", { name: "Save", exact: true });

  /** Select all in the editor and paste `text` with Control+V (a real paste event, insertFromPaste). */
  async function paste(text: string): Promise<number> {
    await page.evaluate((value) => navigator.clipboard.writeText(value), text);
    await editor.click();
    const started = Date.now();
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+V");
    await expect(editor).toHaveValue(text, { timeout: 120_000 });
    return Date.now() - started;
  }

  async function saveBuffer(): Promise<{ status: number; body: Record<string, unknown> }> {
    await expect(saveButton).toBeEnabled({ timeout: 30_000 });
    const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
    await saveButton.click();
    const response = await written;
    return { status: response.status(), body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function readRevision(revisionId: string): Promise<{ source_text: string; source_digest: string; byte_length: number; line_count?: number }> {
    const response = await context.request.get(`${API}/drafts/${draftId}/revisions/${revisionId}`);
    expect(response.status()).toBe(200);
    const body = await response.json();
    return (body.revision ?? body) as { source_text: string; source_digest: string; byte_length: number; line_count?: number };
  }

  async function headOf(): Promise<string> {
    return ((await (await context.request.get(`${API}/drafts/${draftId}`)).json()) as { head: { revision_id: string } }).head.revision_id;
  }

  /* --- 1. paste the long source, type one line at its end ------------------------------------------------ */
  const pasted = withComments(baseSource(version, "QE-P12 long"), 2_400);
  const typed = "# typed by the person at the end of the long source";
  const LONG = `${pasted}${typed}\n`;
  expect(bytes(LONG)).toBeGreaterThan(64 * 1024);
  expect(bytes(LONG)).toBeLessThan(LIMIT);
  const longLines = LONG.split("\n").length - (LONG.endsWith("\n") ? 1 : 0);
  const pasteMs = await paste(pasted);
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(`${typed}\n`, { delay: 5 });
  await expect(editor).toHaveValue(LONG, { timeout: 30_000 });
  await expect(page.locator("[data-buffer-state='UNSAVED']")).toHaveText("unsaved · local buffer");
  const linesLabel = ((await page.locator(".an-src-lines").first().textContent()) ?? "").trim();
  assertions.push(`02: pasted ${bytes(pasted)} B (template + 2 400 comment lines) with Control+V (value in ${pasteMs} ms), then typed "${typed}" after Control+End → buffer ${bytes(LONG)} B, chip "unsaved · local buffer", editor bar "${linesLabel}"`);

  /* --- 2. layout at 1440×900 with the caret at the end ---------------------------------------------------- */
  const scroll = await editor.evaluate((el) => ({ top: (el as HTMLTextAreaElement).scrollTop, height: (el as HTMLTextAreaElement).scrollHeight, client: (el as HTMLTextAreaElement).clientHeight }));
  const pageScroll = await page.evaluate(() => ({ height: document.scrollingElement!.scrollHeight, inner: window.innerHeight, width: document.scrollingElement!.scrollWidth, innerWidth: window.innerWidth }));
  const toolbar = page.getByRole("group", { name: "Editor toolbar" });
  const measured = {
    editor: await boxOf(page, editor),
    save: await boxOf(page, saveButton),
    check: await boxOf(page, toolbar.getByRole("button", { name: "Check", exact: true }).or(toolbar.getByRole("link", { name: "Check", exact: true }))),
    composer: await boxOf(page, page.getByRole("textbox", { name: "Message" })),
    send: await boxOf(page, page.getByRole("button", { name: "Send", exact: true })),
    cta: await boxOf(page, page.locator("[data-header-cta] button").first()),
  };
  /* Save and Check sit in the 02 dock: they must also lie inside the dock body's visible rectangle (not scrolled away inside it). */
  const pane = await page.locator(".an-dock-body").filter({ has: editor }).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), scrollTop: Math.round(el.scrollTop), scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  });
  const inPane = (row: { box: Box | null }) => row.box !== null && row.box.y >= pane.top - 0.5 && row.box.y + row.box.h <= pane.bottom + 0.5;
  const layoutLine = `dock body y ${pane.top}–${pane.bottom} (scrollTop ${pane.scrollTop} of ${pane.scrollHeight}, clientHeight ${pane.clientHeight}); editor ${fmt(measured.editor.box)} (scrollTop ${scroll.top} of scrollHeight ${scroll.height}, clientHeight ${scroll.client}); page scrollHeight ${pageScroll.height} / innerHeight ${pageScroll.inner}, scrollWidth ${pageScroll.width} / ${pageScroll.innerWidth}; Save ${fmt(measured.save.box)} inside=${measured.save.inside}; Check ${fmt(measured.check.box)} inside=${measured.check.inside}; composer ${fmt(measured.composer.box)} inside=${measured.composer.inside}; Send ${fmt(measured.send.box)} inside=${measured.send.inside}; header CTA ${fmt(measured.cta.box)} inside=${measured.cta.inside}`;
  console.log(`P12B layout ${layoutLine}`);
  expect.soft(scroll.height, `the editor holds the long text in its own scroll area: ${layoutLine}`).toBeGreaterThan(scroll.client);
  expect.soft(scroll.top, `Control+End scrolled the editor itself: ${layoutLine}`).toBeGreaterThan(0);
  expect.soft(measured.editor.box !== null && measured.editor.box.h <= 900, `the editor box fits the 900 px viewport: ${layoutLine}`).toBe(true);
  expect.soft(pageScroll.width, `no sideways page scroll: ${layoutLine}`).toBeLessThanOrEqual(pageScroll.innerWidth);
  for (const [name, row] of Object.entries({ Save: measured.save, Check: measured.check, composer: measured.composer, Send: measured.send, "header CTA": measured.cta })) {
    expect.soft(row.visible && row.inside, `${name} reachable at 1440×900 with the caret at line ${longLines}: ${layoutLine}`).toBe(true);
  }
  expect.soft(inPane(measured.save) && inPane(measured.check), `Save and Check inside the dock body's visible area: ${layoutLine}`).toBe(true);
  assertions.push(`layout 1440×900, caret at the end: ${layoutLine}`);

  /* --- 3. Save; the server keeps exactly these bytes ------------------------------------------------------- */
  const longSaved = await saveBuffer();
  expect(longSaved.status, JSON.stringify(longSaved.body).slice(0, 300)).toBeLessThan(300);
  const longRevision = (longSaved.body.revision as { revision_id: string; source_digest: string; byte_length: number }).revision_id;
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible({ timeout: 60_000 });
  const longRead = await readRevision(longRevision);
  expect(longRead.source_text).toBe(LONG);
  expect(longRead.source_digest).toBe(digestOf(LONG));
  expect(longRead.byte_length).toBe(bytes(LONG));
  await expect(page.locator("[data-source-base]")).toContainText(longRevision);
  await expect(page.locator("[data-source-base]")).toContainText(digestOf(LONG).slice(0, 15));
  sources.push(`GET drafts/${draftId}/revisions/${longRevision}: source_text === the buffer, digest ${digestOf(LONG).slice(0, 19)}…, byte_length ${longRead.byte_length}`);
  assertions.push(`Save → POST revisions ${longSaved.status} → ${longRevision}; server bytes = the buffer (digest computed here ${digestOf(LONG).slice(0, 19)}… = server's; ${longRead.byte_length} B${longRead.line_count !== undefined ? `, line_count ${longRead.line_count}` : ""}); editor bar names ${longRevision} · ${digestOf(LONG).slice(0, 15)}…`);

  /* --- 4. reload: the same bytes come back ------------------------------------------------------------------ */
  await page.reload();
  await expect(editor).toHaveValue(LONG, { timeout: 60_000 });
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  persistence.push(`page.reload() on 02: the editor reads ${longRevision} back byte for byte (${bytes(LONG)} B), chip saved`);

  /* --- 5. 02 Check → 03 Check candidate on exactly these bytes --------------------------------------------- */
  await toolbar.getByRole("button", { name: "Check", exact: true }).or(toolbar.getByRole("link", { name: "Check", exact: true })).first().click();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 60_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const checkResponse = await checked;
  const validation = await checkResponse.json();
  expect(checkResponse.status(), JSON.stringify(validation).slice(0, 400)).toBeLessThan(300);
  expect(validation.revision_id).toBe(longRevision);
  expect(validation.source_digest).toBe(digestOf(LONG));
  const gates = ((validation.upstream_gates?.gates ?? []) as { n: number; state: string; message?: string }[]);
  const gateLine = page.locator("[data-gate-line]");
  await expect(gateLine).toContainText(longRevision, { timeout: 60_000 });
  const gateText = ((await gateLine.textContent()) ?? "").trim();
  expect(validation.outcome, `native gates on the long bytes: ${gates.map((g) => `${g.n} ${g.state} ${g.message ?? ""}`).join("; ")}`).toBe("PASS");
  await expect(gateLine).toContainText("all_pass true");
  sources.push(`POST authoring/validations ${checkResponse.status()}: validation ${validation.validation_id} revision ${validation.revision_id} digest ${String(validation.source_digest).slice(0, 19)}… outcome ${validation.outcome}`);
  assertions.push(`02 Check → 03; Check candidate → POST validations ${checkResponse.status()}: native gates on ${longRevision}, digest = the bytes saved (${String(validation.source_digest).slice(0, 19)}…), outcome ${validation.outcome} [${gates.map((g) => `${g.n} ${g.state}`).join(", ")}]; gate line "${gateText.slice(0, 160)}"`);

  /* --- 6. Review registration names those bytes; Cancel sends nothing -------------------------------------- */
  await expect(cta).toHaveText("Review registration", { timeout: 60_000 });
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  const hex = digestOf(LONG).replace(/^sha256:/, "");
  const bytesRow = review.locator(".an-kv").filter({ hasText: /^bytes/ });
  await expect(bytesRow).toContainText(longRevision);
  await expect(bytesRow).toContainText(hex.slice(0, 8));
  expect(await bytesRow.innerHTML()).toContain(hex);
  const reviewBytes = ((await bytesRow.textContent()) ?? "").replace(/\s+/g, " ").trim();
  const before = network.entries.filter((e) => e.method === "POST" && e.path.endsWith("/authoring/registrations")).length;
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toHaveCount(0);
  expect(network.entries.filter((e) => e.method === "POST" && e.path.endsWith("/authoring/registrations")).length).toBe(before);
  assertions.push(`Review registration: bytes row "${reviewBytes}" (full digest in its markup); Cancel → no POST registrations`);

  /* --- 7. exactly 262 144 bytes: saved and checked ---------------------------------------------------------- */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(editor).toHaveValue(LONG, { timeout: 60_000 });
  const AT = exactBytes(baseSource(`1.10.${SEQ}`, "QE-P12 at-limit"), LIMIT);
  assertions.push(`pasted ${LIMIT} B with Control+V (value in ${await paste(AT)} ms)`);
  const atSaved = await saveBuffer();
  expect(atSaved.status, JSON.stringify(atSaved.body).slice(0, 300)).toBeLessThan(300);
  const atRevision = (atSaved.body.revision as { revision_id: string }).revision_id;
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible({ timeout: 60_000 });
  const atRead = await readRevision(atRevision);
  expect(atRead.byte_length).toBe(LIMIT);
  expect(atRead.source_digest).toBe(digestOf(AT));
  expect(atRead.source_text === AT).toBe(true);
  await page.reload();
  await expect(editor).toHaveValue(AT, { timeout: 60_000 });
  persistence.push(`page.reload() on 02: ${atRevision} (${LIMIT} B) read back byte for byte`);
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  await expect(cta).toHaveText("Check candidate", { timeout: 60_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const atChecked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const atCheckResponse = await atChecked;
  const atValidation = await atCheckResponse.json();
  expect(atCheckResponse.status(), JSON.stringify(atValidation).slice(0, 400)).toBeLessThan(300);
  expect(atValidation.revision_id).toBe(atRevision);
  expect(atValidation.source_digest).toBe(digestOf(AT));
  const atGateText = ((await gateLine.textContent()) ?? "").trim();
  expect(["PASS", "FAIL", "PARSE_FAILED"]).toContain(atValidation.outcome);
  if (atValidation.outcome !== "PASS") await expect(page.locator("[data-problem]").first()).toBeVisible();
  sources.push(`GET revision ${atRevision}: byte_length ${atRead.byte_length}; POST validations: outcome ${atValidation.outcome} digest = the ${LIMIT} B`);
  assertions.push(`at the limit: ${LIMIT} ASCII bytes → Save ${atSaved.status} → ${atRevision} (byte_length ${atRead.byte_length}, digest = computed here); Check candidate → ${atCheckResponse.status()} outcome ${atValidation.outcome} on those bytes; gate line "${atGateText.slice(0, 140)}"`);
  expect.soft(atValidation.outcome, "the native gates accept a source of exactly 262 144 bytes (MAX_SOURCE_BYTES 256 KiB)").toBe("PASS");

  /* --- 8. over the limit: typed refusals, head unchanged ---------------------------------------------------- */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(editor).toHaveValue(AT, { timeout: 60_000 });
  const overAscii = exactBytes(baseSource(`1.11.${SEQ}`, "QE-P12 over"), LIMIT + 1);
  const overChars = overAscii.length;
  await paste(overAscii);
  const overA = await saveBuffer();
  const refusal = page.locator("[data-save-refusal]");
  await expect(refusal).toBeVisible({ timeout: 30_000 });
  const overAText = ((await refusal.textContent()) ?? "").trim();
  const overACode = (overA.body as { error?: { code?: string } }).error?.code ?? null;
  expect(overA.status).toBeGreaterThanOrEqual(400);
  expect(overACode).not.toBeNull();
  await expect(refusal).toHaveAttribute("data-save-refusal", overACode!);
  expect(overAText.startsWith(`${overACode} · `)).toBe(true);
  /* p12b FE fix: the fixed copy names the limit and that nothing was saved (on d1113d4a: "The server refused this request."). */
  expect.soft(overAText, "the refusal names the byte limit").toBe(`${overACode} · the source is larger than 262 144 UTF-8 bytes · nothing was saved · shorten it, then Save again`);
  expect(await headOf()).toBe(atRevision);
  await expect(page.locator("[data-buffer-state='UNSAVED']")).toBeVisible();
  sources.push(`POST revisions (${LIMIT + 1} ASCII chars): HTTP ${overA.status} ${overACode}; GET drafts/${draftId} head still ${atRevision}`);
  assertions.push(`over by one byte (${LIMIT + 1} ASCII chars = ${bytes(overAscii)} B): Save → HTTP ${overA.status} ${overACode}; 02 shows "${overAText.slice(0, 200)}"; head still ${atRevision}; buffer kept "unsaved · local buffer"`);

  /* Multibyte: at most 262 144 characters but more than 262 144 bytes — the byte limit (413) answers, not the character count. */
  const multi = exactBytes(baseSource(`1.12.${SEQ}`, "QE-P12 multibyte"), LIMIT - 2_000).replace(/\n$/, "\n# café ".concat("é".repeat(1_100), "\n"));
  expect(multi.length).toBeLessThanOrEqual(LIMIT);
  expect(bytes(multi)).toBeGreaterThan(LIMIT);
  await paste(multi);
  const overB = await saveBuffer();
  await expect(refusal).toBeVisible({ timeout: 30_000 });
  const overBCode = (overB.body as { error?: { code?: string } }).error?.code ?? null;
  await expect(refusal).toHaveAttribute("data-save-refusal", overBCode ?? "UNKNOWN");
  const overBText = ((await refusal.textContent()) ?? "").trim();
  expect(overB.status).toBe(413);
  expect(overBCode).toBe("DRAFT_SOURCE_TOO_LARGE");
  expect(overBText).toContain("DRAFT_SOURCE_TOO_LARGE");
  expect.soft(overBText, "the refusal names the byte limit").toBe("DRAFT_SOURCE_TOO_LARGE · the source is larger than 262 144 UTF-8 bytes · nothing was saved · shorten it, then Save again");
  expect(await headOf()).toBe(atRevision);
  sources.push(`POST revisions (${multi.length} chars, ${bytes(multi)} B): HTTP ${overB.status} ${overBCode}; head still ${atRevision}`);
  assertions.push(`multibyte over the byte limit (${multi.length} chars ≤ ${LIMIT}, ${bytes(multi)} B): Save → HTTP ${overB.status} ${overBCode}; 02 shows "${overBText.slice(0, 200)}"; head still ${atRevision}`);

  /* After reload the server head is still the at-limit bytes; the tab keeps the person's refused buffer as unsaved (DX-335). */
  await page.reload();
  await expect(page.locator("[data-source-base]")).toContainText(atRevision, { timeout: 60_000 });
  const afterChip = ((await page.locator("[data-buffer-state]").first().textContent()) ?? "").trim();
  persistence.push(`page.reload() after the refusals: the editor's base is ${atRevision} (the server head); chip "${afterChip}"`);
  assertions.push(`after reload: editor base ${atRevision}, chip "${afterChip}" (${overChars} / ${multi.length} chars were never stored)`);

  writeReceipt({
    test_id: "QE-P12-long-source",
    mapped_requirement_ids: ["A2-11.4-long-source"],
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
    limitation: "Paste is a real Control+V after the spec wrote the text to the browser clipboard (navigator.clipboard.writeText, no app state); the typed part is keyboard input. The over-limit bytes are refused by the server; the FE has no own size check. No QuantBT run (R5: no bars on the cell), so no preview or chart on the long source.",
  });
  await context.close();
});

/* =================================================================== B */

const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const LONG_WINDOWS = { is: { start: "2025-01-01T00:00:00Z", end_exclusive: "2025-10-01T00:00:00Z" }, oos: { start: "2025-10-01T00:00:00Z", end_exclusive: "2026-03-01T00:00:00Z" }, holdout: { start: "2026-03-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" } };
const SHORT_WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };

type Command = { command_id: string; node_id: string; state: string; reason_code: string | null; run_id: string | null; seq: number };
type PacingReceipt = { pacing_id: string; node_id: string; decision: string; reason_code: string | null; limit: number; active: { command_id: string; run_id: string | null; state: string; native_status: string | null }[]; at_utc_ms: number };

test("QE-P12-pacing-reason: an Approve & run deferred behind the person's active run shows what waits and why on 04, and runs on Retry dispatch once that run ended", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  const runs: string[] = [];
  const shown: string[] = [];
  const toCancel = new Map<string, string>(); // command → run, cancelled in cleanup if still active
  const version = `1.13.${SEQ}`;
  const alphaId = `qe-p12-pace-${NONCE}`;
  let thrown: unknown = null;

  async function command(id: string): Promise<Command> {
    const response = await context.request.get(`${API}/commands/${id}`);
    expect(response.status()).toBe(200);
    return response.json();
  }
  async function effectiveStatus(runId: string): Promise<string> {
    const progress = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
    return (progress.current?.effective_status ?? progress.run?.status ?? "") as string;
  }
  async function newSession(text: string): Promise<string> {
    await page.goto(`${ROOT}/start`);
    await send(page, text);
    await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
    return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  }
  async function pin(sessionId: string, refs: Ref[]) {
    const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
    const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
    expect(response.status(), await response.text()).toBeLessThan(300);
  }
  /** Approve & run on 04 by the header CTA; resolves with the POST approvals answer. */
  async function approveOn04(sessionId: string): Promise<{ status: number; body: { command?: Command; dispatch?: { outcome: string; reason_code: string | null } } }> {
    await page.goto(`${ROOT}/verify/${sessionId}`);
    const cta = page.locator("[data-header-cta] button").first();
    await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
    await expect(cta).toBeEnabled({ timeout: 30_000 });
    const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 180_000 });
    await cta.click();
    const response = await approved;
    return { status: response.status(), body: await response.json() };
  }
  const text = async (locator: Locator) => ((await locator.first().textContent().catch(() => null)) ?? "(not rendered)").replace(/\s+/g, " ").trim();
  async function screenTexts(label: string): Promise<Record<string, string>> {
    const rows: Record<string, string> = {
      chip: await text(page.locator("[data-activity-chip]")),
      "header CTA reason": await text(page.locator("[data-header-cta] [data-reason]")),
      "run_id cell": `${await text(page.locator("[data-result='run_id'] .v"))} | note: ${await text(page.locator("[data-result='run_id'] .n"))}`,
      message: await text(page.locator("[data-entry='experiment'] .txt")),
      next: await text(page.locator("[data-next-line]")),
      "Retry dispatch": (await page.getByRole("button", { name: "Retry dispatch" }).count()) > 0 ? "rendered" : "not rendered",
    };
    await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Context" }).click();
    const contextRun = page.locator("[data-context-panel] .an-kv").filter({ has: page.locator(".k", { hasText: /^run$/ }) }).locator(".v");
    rows["Context run"] = await text(contextRun);
    await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Conversation" }).click();
    const line = `${label}: ${Object.entries(rows).map(([k, v]) => `${k} = "${v}"`).join(" · ")}`;
    console.log(`P12B 04 ${line}`);
    shown.push(line);
    return rows;
  }

  try {
    /* ---------- session A: one AI Native run of cell-admin made active --------------------------------------------- */
    const sessionA = await newSession(`QE-P12 ${NONCE} A: a long probe that keeps my run slot busy.`);
    const h = await headers(context);
    /* Setup (API, not under test): template draft → revision → Check → DRAFT registration → long probe → pins. */
    const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionA, idempotency_key: `p12b-draft-${NONCE}` } })).json();
    const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: baseSource(version, "QE-P12 pacing"), idempotency_key: `p12b-save-${NONCE}` } })).json();
    const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h, data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionA, idempotency_key: `p12b-check-${NONCE}` } })).json();
    expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
    const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h, data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `p12b-reg-${NONCE}` } })).json();
    expect(registration.alpha_version_id, JSON.stringify(registration).slice(0, 300)).toMatch(/^av_/);
    const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
    const probeA = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionA, question: "QE-P12 pacing · the active run", spec: { source, data: DATA, windows: LONG_WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p12b-probe-a-${NONCE}` } })).json();
    await pin(sessionA, [{ ref_kind: "EXPERIMENT", ref: probeA.experiment.experiment_id }, { ref_kind: "DRAFT", ref: made.draft_id }]);
    assertions.push(`setup (API, not under test): DRAFT ${registration.alpha_version_id} of ${alphaId}; session A ${sessionA} with long probe ${probeA.experiment.experiment_id} (2025-01 → 2026-08)`);

    const approvedA = await approveOn04(sessionA);
    expect(approvedA.status, JSON.stringify(approvedA.body).slice(0, 300)).toBeLessThan(300);
    const commandA = approvedA.body.command!.command_id;
    let a = await command(commandA);
    if (a.state === "READY" && a.reason_code !== null && a.reason_code.startsWith("PACING")) {
      /* Run A itself waited behind another agent's cell-admin run: setup (API, not under test) retries route 9 until it is admitted. */
      assertions.push(`note: run A's command ${commandA} was itself deferred (${a.reason_code}) behind another cell-admin run of a concurrent spec; route 9 retried by setup (API)`);
      await expect.poll(async () => {
        const current = await command(commandA);
        if (current.state === "READY" && current.reason_code?.startsWith("PACING")) {
          await context.request.post(`${API}/commands/${commandA}/dispatch`, { headers: await headers(context), data: { expected_command_seq: current.seq, idempotency_key: `p12b-a-retry-${NONCE}-${current.seq}-${Date.now()}` } });
        }
        return (await command(commandA)).state;
      }, { timeout: 25 * 60_000, intervals: [30_000] }).toBe("ADMITTED");
      await page.reload();
    }
    const runCell = page.locator("[data-result='run_id'] .v");
    await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
    const runA = (await runCell.textContent())!.trim();
    toCancel.set(commandA, runA);
    runs.push(runA);
    a = await command(commandA);
    expect(a.run_id).toBe(runA);
    const statusA = await effectiveStatus(runA);
    expect(TERMINAL.has(statusA), `run A ${runA} already ${statusA}`).toBe(false);
    assertions.push(`session A: Approve & run on 04 → ${commandA} ADMITTED, run cell ${runA} (research ${statusA})`);

    /* ---------- session B: the second Approve & run while run A is active ------------------------------------------ */
    const sessionB = await newSession(`QE-P12 ${NONCE} B: a second probe while my other run is busy.`);
    /* Setup (API, not under test): a short probe of the same registered version, pinned. */
    const probeB = await (await context.request.post(`${API}/experiments`, { headers: await headers(context), data: { session_id: sessionB, question: "QE-P12 pacing · the waiting run", spec: { source, data: DATA, windows: SHORT_WINDOWS, random_seed: 11, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p12b-probe-b-${NONCE}` } })).json();
    const experimentB = probeB.experiment.experiment_id as string;
    await pin(sessionB, [{ ref_kind: "EXPERIMENT", ref: experimentB }]);
    assertions.push(`setup (API, not under test): session B ${sessionB} with short probe ${experimentB} of the same version`);

    const approvedB = await approveOn04(sessionB);
    expect(approvedB.status, JSON.stringify(approvedB.body).slice(0, 300)).toBeLessThan(300);
    const commandB = approvedB.body.command!.command_id;
    const dispatchB = approvedB.body.dispatch ?? null;
    /* The server's state: READY with the pacing reason, a DEFER receipt naming run A, the snapshot's node READY on that command. */
    const b0 = await command(commandB);
    expect(b0.state).toBe("READY");
    expect(b0.reason_code).toBe("PACING_RUN_ACTIVE");
    expect(b0.run_id).toBeNull();
    const detailB = await (await context.request.get(`${API}/experiments/${experimentB}`)).json();
    const defers = ((detailB.pacing ?? []) as PacingReceipt[]).filter((item) => item.node_id === b0.node_id && item.decision === "DEFER").sort((l, r) => l.at_utc_ms - r.at_utc_ms);
    const defer = defers[defers.length - 1];
    expect(defer, JSON.stringify(detailB.pacing ?? null).slice(0, 300)).toBeTruthy();
    expect(defer!.reason_code).toBe("PACING_RUN_ACTIVE");
    expect(defer!.active.map((item) => item.run_id)).toContain(runA);
    const snapB = await (await context.request.get(`${API}/sessions/${sessionB}/snapshot`)).json();
    const retryRow = ((snapB.available_actions ?? []) as { action_id: string; target_ref: string | null; enabled: boolean; reason_code: string }[]).find((row) => row.action_id === "commands.retry_dispatch");
    const activeText = defer!.active.map((item) => `${item.run_id ?? item.command_id} ${item.native_status ?? item.state}`).join(" · ");
    sources.push(`POST approvals ${approvedB.status}: command ${commandB} dispatch ${JSON.stringify(dispatchB)}`);
    sources.push(`GET commands/${commandB}: READY · PACING_RUN_ACTIVE · run_id null · seq ${b0.seq}`);
    sources.push(`GET experiments/${experimentB}: pacing ${defer!.pacing_id} DEFER PACING_RUN_ACTIVE limit ${defer!.limit} active [${activeText}]`);
    sources.push(`GET sessions/${sessionB}/snapshot: node ${snapB.axes?.node?.state ?? "?"} command ${snapB.axes?.node?.command_id ?? "?"}; commands.retry_dispatch enabled ${retryRow?.enabled ?? "row absent"} (${retryRow?.reason_code ?? "-"})`);
    assertions.push(`session B: Approve & run on 04 → POST approvals ${approvedB.status}, dispatch ${dispatchB?.outcome ?? "?"} ${dispatchB?.reason_code ?? ""}; server: ${commandB} READY PACING_RUN_ACTIVE, DEFER receipt ${defer!.pacing_id} names ${runA}; snapshot retry row enabled ${retryRow?.enabled ?? "absent"}`);

    /* What 04 tells the person while it waits (texts logged first, then the fixed behaviour asserted, soft). */
    await page.waitForTimeout(8_000);
    const waiting = await screenTexts("B waiting behind A");
    expect.soft(waiting.chip, "the chip names the pacing wait").toBe("waiting · pacing");
    expect.soft(waiting["run_id cell"], "the run cell names the server's reason and run A").toMatch(new RegExp(`waiting · another run of yours was in flight at \\d\\d:\\d\\dZ · ${runA}`));
    expect.soft(waiting["run_id cell"]).toContain("PACING_RUN_ACTIVE · nothing submitted");
    expect.soft(waiting.message, "the receipt message names the wait and how it moves on").toContain("Nothing is sent by itself; Retry dispatch asks the server again once that run has ended.");
    expect.soft(waiting.next).toBe("Next: Retry dispatch once your other run has ended → 05 Read");
    expect.soft(waiting["Context run"]).toContain("PACING_RUN_ACTIVE");
    expect.soft(waiting["Context run"]).not.toBe("UNBOUND");
    expect.soft(waiting["Retry dispatch"]).toBe("rendered");

    /* The person presses Retry dispatch while run A is still active: the server refuses (pacing re-checked), 04 says why. */
    const retry = page.getByRole("button", { name: "Retry dispatch" });
    if ((await retry.count()) > 0 && !TERMINAL.has(await effectiveStatus(runA))) {
      await expect(retry).toBeEnabled({ timeout: 30_000 });
      const early = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/commands/${commandB}/dispatch`));
      await retry.click();
      const earlyResponse = await early;
      const earlyBody = await earlyResponse.json().catch(() => ({}));
      const refusal = page.locator("[data-verify-refusal]");
      if (earlyResponse.status() === 409) {
        await expect(refusal).toContainText("DISPATCH_PACING_ACTIVE", { timeout: 30_000 });
        await expect(refusal).toContainText(runA);
      }
      const refusalText = await text(refusal);
      shown.push(`B Retry dispatch while A active: HTTP ${earlyResponse.status()} ${(earlyBody as { error?: { code?: string } }).error?.code ?? ""} · refusal line = "${refusalText}"`);
      assertions.push(`Retry dispatch on 04 while ${runA} is active → POST dispatch ${earlyResponse.status()} ${(earlyBody as { error?: { code?: string } }).error?.code ?? ""}; 04: "${refusalText.slice(0, 220)}"; ${commandB} still ${(await command(commandB)).state}`);
    }

    /* ---------- the first run ends: the person cancels run A on its 04 (unless it already finished) -------------------- */
    await page.goto(`${ROOT}/verify/${sessionA}`);
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runA, { timeout: 60_000 });
    const cancel = page.locator("[data-cancel-run]");
    const beforeCancel = await effectiveStatus(runA);
    if (!TERMINAL.has(beforeCancel) && (await cancel.isVisible().catch(() => false) || (await cancel.waitFor({ state: "visible", timeout: 60_000 }).then(() => true).catch(() => false)))) {
      await cancel.click();
      const dialog = page.getByRole("dialog");
      const cancelled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/commands\/[^/]+\/cancel-run$/.test(new URL(r.url()).pathname));
      await dialog.getByRole("button", { name: "cancel run" }).click();
      const cancelResponse = await cancelled;
      expect(cancelResponse.status()).toBe(202);
      assertions.push(`session A 04: cancel run → confirm → POST cancel-run ${cancelResponse.status()} (run was ${beforeCancel})`);
    } else {
      assertions.push(`session A: ${runA} was ${beforeCancel || "not cancellable from 04"} before cancel; it ends by itself`);
    }
    await expect.poll(async () => TERMINAL.has(await effectiveStatus(runA)), { timeout: 20 * 60_000, intervals: [3_000] }).toBe(true);
    const endedAs = await effectiveStatus(runA);
    toCancel.delete(commandA);
    const endedAt = Date.now();
    sources.push(`GET research/runs/${runA}/progress: ${endedAs}`);
    assertions.push(`run A ${runA} ended: research ${endedAs}`);

    /* Does the server send B by itself once A ended? (No sweeper exists for a probe, DX-171; recorded, not assumed.) */
    let selfDispatched = false;
    for (let i = 0; i < 6; i += 1) {
      await page.waitForTimeout(10_000);
      const current = await command(commandB);
      if (current.state !== "READY") {
        selfDispatched = true;
        break;
      }
    }
    const b1 = await command(commandB);
    sources.push(`GET commands/${commandB} ${Math.round((Date.now() - endedAt) / 1000)} s after ${runA} ${endedAs}: ${b1.state} · ${b1.reason_code ?? "no reason"} · run ${b1.run_id ?? "null"}`);
    assertions.push(`${Math.round((Date.now() - endedAt) / 1000)} s after run A ended, ${commandB} is ${b1.state} ${b1.reason_code ?? ""} (${selfDispatched ? "the server dispatched it by itself" : "nothing sent it by itself"})`);

    await page.goto(`${ROOT}/verify/${sessionB}`);
    await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(5_000);
    await screenTexts(`B after ${runA} ended`);

    /* The person presses Retry dispatch (again on a 409 caused by another agent's run, at most every 30 s); 04 binds the run. */
    if (!selfDispatched) {
      const retryAgain = page.getByRole("button", { name: "Retry dispatch" });
      await expect(retryAgain, "04 offers the control that sends the waiting command").toBeVisible({ timeout: 30_000 });
      const deadline = Date.now() + 15 * 60_000;
      for (;;) {
        await expect(retryAgain).toBeEnabled({ timeout: 60_000 });
        const answer = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/commands/${commandB}/dispatch`));
        await retryAgain.click();
        const response = await answer;
        const body = await response.json().catch(() => ({}));
        assertions.push(`Retry dispatch on 04 → POST dispatch ${response.status()} ${(body as { error?: { code?: string } }).error?.code ?? (body as { command?: Command }).command?.state ?? ""}`);
        if (response.status() < 300) break;
        expect((body as { error?: { code?: string } }).error?.code).toBe("DISPATCH_PACING_ACTIVE");
        if (Date.now() > deadline) throw new Error("another cell-admin run kept the slot for 15 min");
        await page.waitForTimeout(30_000);
      }
    }
    const runCellB = page.locator("[data-result='run_id'] .v");
    await expect(runCellB).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
    const runB = (await runCellB.textContent())!.trim();
    runs.push(runB);
    const b2 = await command(commandB);
    expect(b2.state).toBe("ADMITTED");
    expect(b2.run_id).toBe(runB);
    toCancel.set(commandB, runB);
    await screenTexts("B dispatched");
    await page.reload();
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runB, { timeout: 60_000 });
    persistence.push(`page.reload() on session B's 04: the run cell binds ${runB} read from the server (command ${commandB} ADMITTED)`);
    sources.push(`GET commands/${commandB}: ADMITTED · run ${runB}`);
    assertions.push(`04 of session B binds ${runB}; GET command ADMITTED with that run; after reload still ${runB}`);
  } catch (error) {
    thrown = error;
    assertions.push(`stopped: ${String((error as Error).message ?? error).split("\n")[0]!.slice(0, 300)}`);
  } finally {
    /* Cleanup (API, not under test): no run of this test keeps cell-admin's slot for the other specs. */
    for (const [commandId, runId] of toCancel) {
      if (TERMINAL.has(await effectiveStatus(runId).catch(() => "COMPLETED"))) continue;
      const response = await context.request.post(`${API}/commands/${commandId}/cancel-run`, { headers: await headers(context), data: { idempotency_key: `p12b-cleanup-${commandId}-${NONCE}` } }).catch(() => null);
      assertions.push(`cleanup (API, not under test): cancel-run ${runId} → ${response ? response.status() : "no answer"}`);
    }
  }

  writeReceipt({
    test_id: "QE-P12-pacing-reason",
    mapped_requirement_ids: ["A2-11.4-two-jobs-parallel"],
    lane: "BROWSER_QUANTBT_REAL",
    status: thrown === null && test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions: [...assertions, ...shown.map((line) => `04 showed · ${line}`)],
    network: network.entries,
    canonical_run_refs: runs,
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "Written for the p12b FE fix (VerifyProbe pacing wait + Retry dispatch on a deferred probe); on the d1113d4a images the 04 checks fail and the logged texts are the old screen. The server has no sweeper for a pacing-deferred probe (DX-171): the waiting command moves only on route 9. Setup through the API: B's draft / Check / registration / experiments / pins, and cleanup cancels.",
  });
  await context.close();
  if (thrown !== null) throw thrown;
});
