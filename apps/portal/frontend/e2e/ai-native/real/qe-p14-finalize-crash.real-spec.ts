/**
 * QE-T080 · control-api crashes inside the artifact finalize, on the cell (A2 §17; S12-P14).
 * Lane BROWSER_DOMAIN_REAL. The separate analysis worker runs the job; the ingest finalizes a STAGED artifact by hashing it and
 * moving it under the artifact root, then commits the terminal row and the manifest in one transaction (V11 §10.2).
 *
 * Labelled dev-cell fault: a cell psql session holds `LOCK TABLE ai_native.artifact_manifests IN EXCLUSIVE MODE`
 * (on the cell database only: writes to that table wait, reads go on) before the job is created, so the ingest moves the file
 * and then waits on the manifest INSERT inside its transaction; the test sees the file at its storage ref, the staged copy
 * gone and the INSERT waiting on the lock, then kills control-api (`cell.sh compose kill control-api`, SIGKILL: the transaction never commits), ends the
 * lock session and starts control-api again.
 *
 * Expected: before the restart nothing committed (the attempt is not terminal, no manifest row); after it the result kept on
 * the shared volume is ingested again: SUCCEEDED, exactly one READY manifest per artifact key, the digest and size equal to
 * the file already moved (no STAGED_FILE_MISSING), the result marker acked; the stored file and its directory give nothing
 * to other users. 02 reads it after a reload.
 *
 * Setup through the API (not under test, as QE-P12-worker-limits): the job (the 02 form has no series field).
 */
import { execFile, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
/* A 60 s wall: the lease sweep (wall + 30 s) cannot fail the attempt while control-api restarts. */
const LIGHT = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const LOCK_TAG = `qe_p14_finalize_${NONCE}`;

test.setTimeout(15 * 60_000);

const compose = async (...args: string[]) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "--profile", "separate-worker", ...args], { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 })).stdout;
const psql = async (sql: string) =>
  (await compose("exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql)).trim();

const FILES_JS = `
const fs = require("fs"), crypto = require("crypto"), path = require("path");
const [an, att] = process.argv.slice(1);
const root = "/var/lib/ai-native";
const sha = (b) => "sha256:" + crypto.createHash("sha256").update(b).digest("hex");
const out = { stored: [], staged: [], result_marker: fs.existsSync(path.join(root, "transport", "results", att + ".json")), acked: fs.existsSync(path.join(root, "transport", "acked", att + ".json")) };
const walk = (dir, rel) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
  if (rel === "" && (e.name === "staging" || e.name === "transport")) continue;
  const p = path.join(dir, e.name);
  if (e.isDirectory()) walk(p, rel + e.name + "/");
  else if (e.name.startsWith(att + ".")) { const st = fs.statSync(p); out.stored.push({ rel: rel + e.name, sha: sha(fs.readFileSync(p)), size: st.size, mode: (st.mode & 0o777).toString(8), dir_mode: (fs.statSync(dir).mode & 0o777).toString(8) }); }
} };
walk(root, "");
const art = path.join(root, "staging", an, att, "artifacts");
if (fs.existsSync(art)) for (const n of fs.readdirSync(art)) out.staged.push(n);
console.log(JSON.stringify(out));
`;
type Files = { stored: { rel: string; sha: string; size: number; mode: string; dir_mode: string }[]; staged: string[]; result_marker: boolean; acked: boolean };
const files = async (an: string, att: string): Promise<Files> => JSON.parse((await compose("exec", "-T", "control-api", "node", "-e", FILES_JS, an, att)).trim()) as Files;

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

type Read = { status: string; attempts: { attempt_id: string; status: string; terminal_reason: string | null }[];
  artifacts: { artifact_key: string; attempt_id: string; state: string; digest: string | null; size_bytes: number | null; not_persisted_reason: string | null }[] };
const read = async (context: BrowserContext, id: string): Promise<Read> => (await context.request.get(`${API}/analyses/${id}`)).json();

async function healthy(): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    if (/healthy/.test(await compose("ps", "control-api").catch(() => ""))) return;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error("control-api did not report healthy");
}

test("QE-P14-finalize-crash: control-api killed after the staged file moved and before the manifest committed; the restart ingests the kept result once, READY with the moved file's digest", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P14 ${NONCE}: finalize crash.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const token = await csrf(context);

  /* The lock session: held until the test ends it (pg_sleep is cancelled by pg_terminate_backend below). */
  const holder = spawn("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-c",
    `BEGIN; LOCK TABLE ai_native.artifact_manifests IN EXCLUSIVE MODE; SELECT '${LOCK_TAG}', pg_sleep(600); COMMIT;`], { stdio: "ignore" });
  let killed = false;
  let analysisId = "";
  let attemptId = "";
  try {
    await expect.poll(async () => psql(`SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE c.relname = 'artifact_manifests' AND l.mode = 'ExclusiveLock' AND l.granted`), { timeout: 60_000, intervals: [500] }).toBe("1");
    assertions.push(`labelled dev-cell fault: a cell psql session holds LOCK TABLE ai_native.artifact_manifests IN EXCLUSIVE MODE (granted) before the job exists`);

    const created = await context.request.post(`${API}/analyses`, {
      headers: { Origin: ORIGIN, "x-portal-csrf": token },
      data: { session_id: sessionId, idempotency_key: `p14-finalize-${NONCE}`, spec: {
        question: `QE-P14 ${NONCE} finalize crash`, kind: "FORMULA", definition_version: "formula.v1",
        inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: Array.from({ length: 8_192 }, (_, i) => String(((i * 7919) % 1_000) / 10)) }, scalars: {} },
        budget: LIGHT, seed: 7, cutoff_utc_ms: null, labels_allowed: false, parameters: { expression: "a * 3", output_name: "spread" } } },
    });
    expect(created.status(), await created.text()).toBe(202);
    const body = await created.json();
    analysisId = (body.analysis_id ?? body.analysis?.analysis_id) as string;
    attemptId = (body.analysis?.attempts ?? body.attempts ?? []).at(-1)?.attempt_id
      ?? await psql(`SELECT attempt_id FROM ai_native.analysis_attempts WHERE analysis_id = '${analysisId}' ORDER BY seq DESC LIMIT 1`);
    assertions.push(`POST analyses → 202 ${analysisId} attempt ${attemptId} (the create does not touch the locked table)`);

    /* The worker answers; the ingest hashes and moves the staged file, then waits on the manifest INSERT inside its transaction. */
    let moved: Files | null = null;
    for (const deadline = Date.now() + 120_000; Date.now() < deadline;) {
      const now = await files(analysisId, attemptId);
      if (now.stored.length > 0 && now.staged.length === 0) { moved = now; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(moved, "the staged file moved under the artifact root").not.toBeNull();
    await expect.poll(async () => psql(`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'
      AND query ILIKE 'INSERT INTO ai_native.artifact_manifests%'`), { timeout: 30_000, intervals: [500] }).toBe("1");
    assertions.push(`ingest inside its transaction: ${moved!.stored.map((f) => `${f.rel} (${f.size} B)`).join(", ")} already moved, staged copy gone, result marker still unacked (${moved!.result_marker}/${moved!.acked}); one INSERT INTO ai_native.artifact_manifests waits on the lock`);

    await compose("kill", "control-api");
    killed = true;
  } finally {
    await psql(`SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE query LIKE '%${LOCK_TAG}%' AND pid <> pg_backend_pid()`).catch(() => "");
    holder.kill();
  }
  const committed = await psql(`SELECT (SELECT status FROM ai_native.analysis_attempts WHERE attempt_id = '${attemptId}' ORDER BY seq DESC LIMIT 1)
    || ' ' || (SELECT count(*) FROM ai_native.artifact_manifests WHERE attempt_id = '${attemptId}')`);
  assertions.push(`labelled dev-cell fault: cell.sh compose kill control-api (SIGKILL) while the transaction waited; lock session ended; committed state of ${attemptId}: latest row ${committed.split(" ")[0]}, manifest rows ${committed.split(" ")[1]}`);
  expect(killed).toBe(true);
  expect(committed).toMatch(/^(QUEUED|RUNNING) 0$/);

  await compose("start", "control-api");
  await healthy();
  await expect.poll(async () => (await read(context, analysisId)).status, { timeout: 120_000, intervals: [2_000] }).toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
  const after = await read(context, analysisId);
  const now = await files(analysisId, attemptId);
  const rows = await psql(`SELECT artifact_key || ':' || state || ':' || coalesce(digest, '-') FROM ai_native.artifact_manifests WHERE attempt_id = '${attemptId}' ORDER BY artifact_key`);
  const stored = now.stored[0]!;
  const manifest = after.artifacts.find((a) => a.attempt_id === attemptId && a.digest === stored.sha);
  assertions.push(`cell.sh compose start control-api → healthy; ${analysisId} ${after.status} (attempt ${after.attempts.at(-1)!.status} ${after.attempts.at(-1)!.terminal_reason ?? ""}); manifest rows ${rows.split("\n").join(" | ")}; stored ${stored.rel} sha ${stored.sha} size ${stored.size} file mode ${stored.mode} dir mode ${stored.dir_mode}; result marker acked ${now.acked}`);
  expect(after.status).toBe("SUCCEEDED");
  expect(after.artifacts.filter((a) => a.state === "NOT_PERSISTED")).toEqual([]);
  expect(manifest, "a READY manifest with the moved file's digest").toMatchObject({ state: "READY", size_bytes: stored.size });
  const keys = rows.split("\n").map((row) => row.split(":")[0]);
  expect(new Set(keys).size).toBe(keys.length);
  expect(now.stored).toHaveLength(1);
  expect(now.acked).toBe(true);
  expect(Number.parseInt(stored.mode, 8) & 0o007).toBe(0);
  expect(Number.parseInt(stored.dir_mode, 8) & 0o007).toBe(0);

  await page.goto(`${ROOT}/write/${sessionId}`);
  await page.reload();
  const card = page.locator(`[data-analysis-card='${analysisId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  await card.getByRole("group", { name: `Actions of ${analysisId}` }).getByRole("button", { name: "Open code" }).click();
  await expect(page.getByRole("dialog", { name: "Conversation · expanded" }).locator("[data-artifact-head]", { hasText: stored.sha })).toHaveCount(1);
  assertions.push(`after page.reload() the 02 card reads ${analysisId} SUCCEEDED and Open code names the artifact with ${stored.sha.slice(0, 23)}… (= GET analyses/{id} = the moved file)`);
  await page.keyboard.press("Escape");

  writeReceipt({
    test_id: "QE-P14-finalize-crash",
    mapped_requirement_ids: ["QE-T080"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["ai_native.analysis_attempts / artifact_manifests before and after the restart (cell psql)", "GET /ai-native/analyses/{id} after the restart", "page.reload(): the 02 card reads the server"],
    expected_source_refs: ["the moved artifact file (sha256 recomputed in control-api)", "GET /ai-native/analyses/{id} (status, artifacts)", "transport/acked marker"],
    limitation: "the crash point is made reachable by a table lock on the cell database and a container SIGKILL, not a host power loss; the cleanup of staging leftovers is the dry-run / apply tool of QE-T103 (ops_check.sh)",
  });
  await context.close();
});
