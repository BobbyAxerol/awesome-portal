/**
 * Helpers of the real lanes (S12 P5). They only sign in through the cell's
 * real BFF and observe the network; they never stub, route or inject state.
 * Identities and receipts live in the owner-only cell home, never in Git.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { platform, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import type { BurstEvidence } from "./burst"; // S12-A3 W3E

export const ROOT = "/research/quantbt/ai-native";
export const HOME = process.env.AI_NATIVE_CELL_HOME ?? `${process.env.HOME}/.config/ai-native-cell`;
export const ORIGIN = process.env.AI_NATIVE_CELL_ORIGIN ?? "http://localhost:18490";

export type Actor = "cell-admin" | "cell-researcher" | "cell-outsider" | "cell-revoked";

export interface CellIdentity {
  project: string;
  git_commit: string;
  recorded_at_utc: string;
  images: Record<string, string>;
  last_migration: string;
  /** Recorded by `cell.sh up` since S12-P10 (A2 §11.6, §16.2); absent on an older identity file. */
  data_snapshot?: { label: string; release_manifest_sha256: string | null };
  engine_release?: Record<string, string>;
}

export function cellIdentity(): CellIdentity {
  return JSON.parse(readFileSync(join(HOME, "cell-identity.json"), "utf8")) as CellIdentity;
}

function password(actor: Actor): string {
  const store = JSON.parse(readFileSync(join(HOME, "identities.json"), "utf8")) as Record<string, string>;
  const value = store[actor];
  if (!value) throw new Error(`cell identity ${actor} is not set up (identities.py setup)`);
  return value;
}

/** Personal workspace id per cell identity (written by `cell.sh seed`; not secret). */
export function workspaceOf(actor: Actor): string {
  const map = JSON.parse(readFileSync(join(HOME, "workspaces.json"), "utf8")) as Record<string, string>;
  const value = map[actor];
  if (!value) throw new Error(`no personal workspace recorded for ${actor} (cell.sh seed)`);
  return value;
}

/** AUTH_MODE=dev access subject of the actor (auth.service.ts verifyAccessIdentity). */
export function devEmail(actor: Actor): string {
  return `${actor}@azdag.com`;
}

/** A fresh browser context signed in through POST /api/auth/login (real session + CSRF cookies). */
export async function signedIn(browser: Browser, actor: Actor): Promise<BrowserContext> {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-dev-access-email": devEmail(actor) } });
  const response = await context.request.post("/api/auth/login", {
    headers: { Origin: ORIGIN },
    data: { username: actor, credential: password(actor) },
  });
  if (response.status() !== 201) throw new Error(`login ${actor}: HTTP ${response.status()}`);
  return context;
}

/** CSRF header value of a signed-in context (the `__Host-portal_csrf` cookie). */
export async function csrf(context: BrowserContext): Promise<string> {
  const cookie = (await context.cookies()).find((entry) => entry.name === "__Host-portal_csrf");
  if (!cookie) throw new Error("no CSRF cookie in the context");
  return cookie.value;
}

export interface NetworkLog {
  entries: { method: string; path: string; status: number; requestId: string | null; at: string }[];
}

/** What the pages of the current test showed besides /api responses (A2 §11.6): console errors, failed requests, command ids sent. */
interface Observed {
  console: { type: string; text: string; at: string }[];
  failed: { method: string; path: string; status: number | null; failure: string; at: string }[];
  commands: Set<string>;
  browserVersion: string | null;
  /** The first receipt's qualification id names the attempt folder receipt-reporter.ts writes (one per test). */
  attemptId: string | null;
}

const observedByTest = new Map<string, Observed>();

function observedOfCurrentTest(): Observed {
  const id = test.info().testId;
  let entry = observedByTest.get(id);
  if (!entry) {
    entry = { console: [], failed: [], commands: new Set(), browserVersion: null, attemptId: null };
    observedByTest.set(id, entry);
  }
  return entry;
}

const COMMAND_KEYS = ["idempotency_key", "command_id", "client_request_id"] as const;

/** Records every /api response the page receives, its console errors and failed requests; nothing is altered. */
export function observe(page: Page): NetworkLog {
  const log: NetworkLog = { entries: [] };
  const seen = observedOfCurrentTest();
  seen.browserVersion ??= page.context().browser()?.version() ?? null;
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/")) return;
    log.entries.push({
      method: response.request().method(),
      path: url.pathname,
      status: response.status(),
      requestId: response.headers()["x-request-id"] ?? null,
      at: new Date().toISOString(),
    });
    if (response.status() >= 400) {
      seen.failed.push({ method: response.request().method(), path: url.pathname, status: response.status(), failure: `HTTP ${response.status()}`, at: new Date().toISOString() });
    }
  });
  page.on("request", (request) => {
    if (request.method() === "GET" || !new URL(request.url()).pathname.startsWith("/api/")) return;
    let body: unknown = null;
    try {
      body = request.postDataJSON();
    } catch {
      return;
    }
    if (!body || typeof body !== "object") return;
    for (const key of COMMAND_KEYS) {
      const value = (body as Record<string, unknown>)[key];
      if (typeof value === "string" && value) seen.commands.add(value);
    }
  });
  page.on("requestfailed", (request) => {
    seen.failed.push({ method: request.method(), path: new URL(request.url()).pathname, status: null, failure: request.failure()?.errorText ?? "failed", at: new Date().toISOString() });
  });
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") seen.console.push({ type: message.type(), text: message.text().slice(0, 300), at: new Date().toISOString() });
  });
  page.on("pageerror", (error) => {
    seen.console.push({ type: "pageerror", text: error.message.slice(0, 300), at: new Date().toISOString() });
  });
  return log;
}

/**
 * S12-P25 (QF-GW-38): a new session plays `scenario:bridge_probe`, whose model text states the bridge calls the scripted adapter took for an attempt.
 * The cell has no row for a bridge call, so this is the adapter's word, as `Resumes seen` is; it lives in the process, so a restart of control-api empties it.
 */
export async function bridgeProbe(page: Page, attemptId: string): Promise<{ line: string; counts: Record<string, number>; submits: number[] }> {
  await page.goto(`${ROOT}/start`);
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`scenario:bridge_probe attempt=${attemptId}`);
  await send.click();
  const turn = page.locator("[data-turn][data-role='AGENT']").filter({ hasText: `Bridge calls of ${attemptId}:` });
  await expect(turn).toHaveCount(1, { timeout: 120_000 });
  const line = ((await turn.textContent()) ?? "").replace(/\s+/g, " ");
  const listed = new RegExp(`Bridge calls of ${attemptId}: ([^.]*)\\.`).exec(line)?.[1] ?? "";
  const counts = Object.fromEntries([...listed.matchAll(/([A-Za-z]+) (\d+)/g)].map((match) => [match[1]!, Number(match[2])]));
  const submits = (/submitToolResults at ([\d, ]+)\./.exec(line)?.[1] ?? "").split(",").map((value) => value.trim()).filter(Boolean).map(Number);
  return { line: line.slice(line.indexOf("Bridge calls of")), counts, submits };
}

export interface Receipt {
  test_id: string;
  mapped_requirement_ids: string[];
  /** DOMAIN_API_REAL: checks sent through the cell API from the browser context, with no page step (S12-P9, DX-338). */
  lane: "BROWSER_DOMAIN_REAL" | "BROWSER_QUANTBT_REAL" | "DOMAIN_API_REAL";
  status: "PASS" | "FAIL" | "BLOCKED" | "NOT_RUN";
  actor_roles: string[];
  /** The cell identities the test acts as; the first is the primary actor whose workspace is `workspace_ref`. */
  actors: Actor[];
  /** NATIVE: a provider Bobby binds (A3-W2E live qualification only; every other real spec runs OFF or TEST_ADAPTER). */
  provider_mode: "OFF" | "TEST_ADAPTER" | "NATIVE";
  assertions: string[];
  network: NetworkLog["entries"];
  canonical_run_refs?: string[];
  /** What was re-read after a reload / reopen / second context to show the state is persisted, not local (A2 §11.3). */
  persistence_assertion_refs: string[];
  /** Where each expected value came from (API / producer / receipt the UI was compared with) (A2 §16.2, §16.3). */
  expected_source_refs: string[];
  /** Owner · category when part of the journey could not run (A2 §16.2). */
  blocked_by?: string | null;
  limitation?: string;
  /** S12-A3 W3E (F69, F70, F75, F76): a burst spec's workload, every read's raw lifecycle with its class, and the stream events it read. */
  burst?: BurstEvidence;
}

const TEMPLATE_NOTIONAL = '"notional": {"kind": "fixed", "value": 1000}';

/**
 * Finding F10 (S12-P10, DX-342): the p17 route sizes `signal_notional` as a weight (target notional = weight × alloc_per_trade 2 000 USD on
 * 20 000 capital, leverage 3), so the template's fixed notional 1000 asks for 2 000 000 USD, every order is refused and equity stays flat.
 * The person's draft in these passes uses weight 1 (one allocation per signal unit); the shipped template is a read-only upstream example.
 */
export function unitWeight(source: string): string {
  if (!source.includes(TEMPLATE_NOTIONAL)) throw new Error("the template's fixed notional line changed; update unitWeight");
  return source.replace(TEMPLATE_NOTIONAL, '"notional": {"kind": "fixed", "value": 1}');
}

/** Stable pseudonym of an id: the raw value stays out of the shareable copy (A2 §11.6). */
export function pseudonym(kind: string, raw: string): string {
  return `${kind}:${createHash("sha256").update(raw).digest("hex").slice(0, 12)}`;
}

const ID_PATTERN = /\b([a-z]{2,6})_([a-z0-9]{10,})\b/g;

/** Shareable copy: every typed id (`ses_…`, `dft_…`, `rrun_…`, …) replaced by a pseudonym of the same kind. */
export function redact(text: string): string {
  return text.replace(ID_PATTERN, (_match, kind: string, raw: string) => `${kind}_~${createHash("sha256").update(raw).digest("hex").slice(0, 10)}`);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = join(HERE, "playwright.real.config.ts");

function playwrightVersion(): string {
  try {
    return (createRequire(import.meta.url)("@playwright/test/package.json") as { version: string }).version;
  } catch {
    return "unknown";
  }
}

/** FEATURE_* flags of the cell env at receipt time (boolean values only; nothing else is read). */
function featureSnapshot(): Record<string, boolean> {
  const env = join(HOME, "cell.env");
  if (!existsSync(env)) return {};
  const out: Record<string, boolean> = {};
  for (const line of readFileSync(env, "utf8").split("\n")) {
    const match = /^(FEATURE_[A-Z0-9_]+)=(true|false)$/.exec(line.trim());
    if (match) out[match[1]!] = match[2] === "true";
  }
  return out;
}

/** Earlier attempts of the same journey that did not pass, as kept by receipt-reporter.ts (A2 §11.6: failure artifacts before retry). */
function failedAttempts(dir: string, testId: string): string[] {
  const attempts = join(dir, "attempts");
  if (!existsSync(attempts)) return [];
  const prefix = /^(Q[EF]-P\d+[a-z]?-[^:\s]+|Q[EF]-[A-Z0-9]+(?:-\d+)?)/.exec(testId)?.[1] ?? testId; // S12-P13: as receipt-reporter.ts
  const refs: string[] = [];
  for (const name of readdirSync(attempts).sort()) {
    const file = join(attempts, name, "attempt.json");
    if (!existsSync(file)) continue;
    const attempt = JSON.parse(readFileSync(file, "utf8")) as { test_prefix: string; status: string; error: string | null };
    if (attempt.test_prefix === prefix && attempt.status !== "passed") refs.push(`attempts/${name} (${attempt.status}: ${attempt.error ?? "no error text"})`);
  }
  return refs;
}

/** Writes one qualification receipt (A2 §16.2 shape) bound to the cell's tested commit and images, plus a redacted shareable copy. */
export function writeReceipt(receipt: Receipt): string {
  if (receipt.status === "PASS" && (receipt.persistence_assertion_refs.length === 0 || receipt.expected_source_refs.length === 0)) {
    throw new Error(`${receipt.test_id}: a PASS receipt names its persistence assertions and expected sources (A2 §11.3, §16.2)`);
  }
  const identity = cellIdentity();
  const dir = join(HOME, "receipts", identity.git_commit.slice(0, 12));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = test.info();
  const qualificationId = `${receipt.test_id}-${randomUUID().slice(0, 8)}`;
  info.annotations.push({ type: "qualification_id", description: qualificationId });
  const seen = observedOfCurrentTest();
  seen.attemptId ??= qualificationId;
  const engine = identity.engine_release ?? null;
  const ranQuantbt = receipt.lane === "BROWSER_QUANTBT_REAL" || (receipt.canonical_run_refs?.length ?? 0) > 0;
  const { actors, ...rest } = receipt;
  const body = {
    schema_version: "ai-native.qualification-receipt.v1-proposed",
    qualification_id: qualificationId,
    tested_head_sha: identity.git_commit,
    app_build_digests: identity.images,
    cell_id: identity.project,
    last_migration: identity.last_migration,
    recorded_at_utc: new Date().toISOString(),
    ...rest,
    actor_role: receipt.actor_roles[0] ?? null,
    actor_pseudonyms: actors.map((actor) => pseudonym("actor", actor)),
    workspace_ref: actors[0] ? pseudonym("ws", workspaceOf(actors[0])) : null,
    data_snapshot_refs: identity.data_snapshot ? [`hmd:${identity.data_snapshot.label}#manifest-sha256:${identity.data_snapshot.release_manifest_sha256 ?? "unrecorded"}`] : [],
    engine_release_ref: ranQuantbt && engine ? Object.entries(engine).map(([name, version]) => `${name}==${version}`).join("; ") : null,
    canonical_run_refs: receipt.canonical_run_refs ?? [],
    command_ids: [...seen.commands].sort(),
    request_ids: [...new Set(receipt.network.map((entry) => entry.requestId).filter((id): id is string => Boolean(id)))],
    trace_refs: [`attempts/${seen.attemptId}/trace.zip (copied by receipt-reporter.ts when the test ends)`],
    failed_attempt_refs: failedAttempts(dir, receipt.test_id),
    blocked_by: receipt.blocked_by ?? null,
    console_summary: seen.console,
    failed_network_summary: seen.failed,
    environment: {
      os: `${platform()} ${release()}`,
      browser: seen.browserVersion ? `chromium ${seen.browserVersion}` : null,
      playwright: playwrightVersion(),
      test_config: "apps/portal/frontend/e2e/ai-native/real/playwright.real.config.ts",
      test_config_sha256_16: createHash("sha256").update(readFileSync(CONFIG_FILE)).digest("hex").slice(0, 16),
      spec_file: info.file.slice(info.file.indexOf("apps/portal/frontend/")),
    },
    feature_snapshot: featureSnapshot(),
  };
  const file = join(dir, `${receipt.test_id}.json`);
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
  chmodSync(file, 0o600);
  const shareable = join(dir, `${receipt.test_id}.shareable.json`);
  writeFileSync(shareable, `${redact(JSON.stringify({ ...body, shareable_copy: "typed ids pseudonymized; actors and workspace already pseudonyms" }, null, 2))}\n`);
  chmodSync(shareable, 0o600);
  return file;
}

/* Since C (f3c585ab, ANPI-CITATION-01) the gateway stores and hands a READ_AUTHORIZED tool result as
 * {"kind":"CITED_READ_RESULT","citation":{operation_id, ref, receipt_read_at_utc_ms, complete, truncated, continuation},"content":"<the tool's JSON, verbatim>"};
 * every other effect class keeps the bare body. These unwrap exactly one layer and never repair, re-order or promote the text
 * (A4 integrated acceptance F-G1-05 / F-G8-02: the T specs read the body where the envelope now stands). */
export interface HandedCitation { operation_id: string; ref: Record<string, unknown>; receipt_read_at_utc_ms: number; complete: boolean; truncated: boolean; continuation: string | null }
export function handedCitation(content: string): HandedCitation | null {
  try {
    const parsed = JSON.parse(content) as { kind?: unknown; citation?: unknown; content?: unknown };
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.kind === "CITED_READ_RESULT" && typeof parsed.content === "string") return (parsed.citation ?? null) as HandedCitation | null;
  } catch { /* not JSON: bare bytes */ }
  return null;
}
export function handedContent(content: string): string {
  try {
    const parsed = JSON.parse(content) as { kind?: unknown; content?: unknown };
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.kind === "CITED_READ_RESULT" && typeof parsed.content === "string") return parsed.content;
  } catch { /* not JSON: bare bytes */ }
  return content;
}
export function handedBody<T = unknown>(content: string): T { return JSON.parse(handedContent(content)) as T; }
