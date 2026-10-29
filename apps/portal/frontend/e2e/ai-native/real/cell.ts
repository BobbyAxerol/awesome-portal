/**
 * Helpers of the real lanes (S12 P5). They only sign in through the cell's
 * real BFF and observe the network; they never stub, route or inject state.
 * Identities and receipts live in the owner-only cell home, never in Git.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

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

/** Records every /api response the page receives; nothing is altered. */
export function observe(page: Page): NetworkLog {
  const log: NetworkLog = { entries: [] };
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
  });
  return log;
}

export interface Receipt {
  test_id: string;
  mapped_requirement_ids: string[];
  /** DOMAIN_API_REAL: checks sent through the cell API from the browser context, with no page step (S12-P9, DX-338). */
  lane: "BROWSER_DOMAIN_REAL" | "BROWSER_QUANTBT_REAL" | "DOMAIN_API_REAL";
  status: "PASS" | "FAIL" | "BLOCKED" | "NOT_RUN";
  actor_roles: string[];
  provider_mode: "OFF" | "TEST_ADAPTER";
  assertions: string[];
  network: NetworkLog["entries"];
  canonical_run_refs?: string[];
  limitation?: string;
}

/** Writes one qualification receipt (A2 §16.2 shape) bound to the cell's tested commit and images. */
export function writeReceipt(receipt: Receipt): string {
  const identity = cellIdentity();
  const dir = join(HOME, "receipts", identity.git_commit.slice(0, 12));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${receipt.test_id}.json`);
  writeFileSync(file, `${JSON.stringify({
    schema_version: "ai-native.qualification-receipt.v1-proposed",
    tested_head_sha: identity.git_commit,
    app_build_digests: identity.images,
    cell_id: identity.project,
    last_migration: identity.last_migration,
    recorded_at_utc: new Date().toISOString(),
    ...receipt,
  }, null, 2)}\n`);
  chmodSync(file, 0o600);
  return file;
}
