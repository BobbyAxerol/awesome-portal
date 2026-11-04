/**
 * QE-T079 · the worker's result must be the job's, on the cell (A2 §17; S12-P14, DX-371).
 * Lane BROWSER_DOMAIN_REAL. The separate analysis worker (`cell.sh worker separate`) runs every job here.
 *
 * 1. The job's own result: a FORMULA job of 8 192 rows (a STAGED artifact) SUCCEEDS; the attempt's reproducibility names the
 *    analysis worker package, its code digest equals the analysis's code digest and its job digest equals the canonical digest
 *    of the job document staged for that attempt (recomputed here from the file, not read from the API); the READY artifact's
 *    digest and size equal the stored file's; 02 `Open code` shows the same code digest, image and artifact digest.
 * 2. A labelled dev-cell fault: control-api is paused (`cell.sh compose pause control-api`) while a job runs, so the worker's
 *    result waits on the shared volume; the result document is then edited before control-api reads it, and control-api is
 *    unpaused. (a) its code digest replaced → the attempt ends FAILED `WORKER_RESULT_MISMATCH`, no artifact is admitted, the
 *    staged file is not moved under the artifact root, the edited digest stays visible on the attempt; (b) one byte of the
 *    staged artifact changed (same size) → the artifact is NOT_PERSISTED `ARTIFACT_DIGEST_MISMATCH`, never READY, and 02 says so.
 *    A reload reads the server each time.
 *
 * Setup through the API (not under test, as QE-P12-worker-limits): the jobs (the 02 form has no series field).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const LIGHT = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const HEAVY = "rolling_std(a, 4000) + rolling_std(a, 3999) + rolling_std(a, 3998) + rolling_std(a, 3997)";
const FORGED = `sha256:${"0".repeat(64)}`;

test.setTimeout(20 * 60_000);

const compose = async (...args: string[]) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "--profile", "separate-worker", ...args], { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 })).stdout;

/** Stored files of an attempt, read in control-api (the artifact root): the staged job's canonical digest and every file named by the attempt. */
const FILES_JS = `
const fs = require("fs"), crypto = require("crypto"), path = require("path");
const [an, att] = process.argv.slice(1);
const root = "/var/lib/ai-native";
const canon = (v) => Array.isArray(v) ? "[" + v.map(canon).join(",") + "]"
  : v !== null && typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v);
const sha = (b) => "sha256:" + crypto.createHash("sha256").update(b).digest("hex");
const staging = path.join(root, "staging", an, att);
const jobFile = path.join(staging, "job.json");
const out = { job_digest: fs.existsSync(jobFile) ? sha(canon(JSON.parse(fs.readFileSync(jobFile, "utf8")))) : null, stored: [], staged: [] };
const walk = (dir, rel) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
  if (rel === "" && (e.name === "staging" || e.name === "transport")) continue;
  const p = path.join(dir, e.name);
  if (e.isDirectory()) walk(p, rel + e.name + "/");
  else if (e.name.startsWith(att + ".")) { const st = fs.statSync(p); out.stored.push({ rel: rel + e.name, sha: sha(fs.readFileSync(p)), size: st.size, mode: (st.mode & 0o777).toString(8), uid: st.uid, dir_mode: (fs.statSync(dir).mode & 0o777).toString(8) }); }
} };
walk(root, "");
const art = path.join(staging, "artifacts");
if (fs.existsSync(art)) for (const n of fs.readdirSync(art)) out.staged.push(n);
console.log(JSON.stringify(out));
`;

/** Worker side (same uid as the worker, shared volume): wait for the result marker, then edit what control-api has not read yet. */
const TAMPER_PY = `
import json, os, pathlib, sys, time
mode, an, att = sys.argv[1:4]
root = pathlib.Path("/var/lib/ai-native")
marker = root / "transport" / "results" / (att + ".json")
deadline = time.time() + 90
while not marker.exists() and time.time() < deadline:
    time.sleep(0.2)
if not marker.exists():
    print("NO_RESULT_MARKER"); sys.exit(2)
staging = root / "staging" / an / att
result = json.loads((staging / "result.json").read_text())
if mode == "code":
    before = result["reproducibility"]["code_digest"]
    result["reproducibility"]["code_digest"] = "${FORGED}"
    tmp = staging / "result.json.edit"
    tmp.write_text(json.dumps(result))
    os.replace(tmp, staging / "result.json")
    print("EDITED", result["status"], "code_digest", before, "->", result["reproducibility"]["code_digest"])
else:
    staged = [a for a in result["artifacts"] if a["storage"] == "STAGED"][0]
    path = staging / "artifacts" / staged["staged_ref"]
    data = bytearray(path.read_bytes())
    index = next(i for i, b in enumerate(data) if 48 <= b <= 57)
    data[index] = 48 + ((data[index] - 48 + 1) % 10)
    path.write_bytes(bytes(data))
    print("EDITED", result["status"], "artifact", staged["artifact_key"], "byte", index, "size", len(data), "declared", staged["size_bytes"])
`;

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function newSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

function spec(label: string, expression: string) {
  return {
    question: `QE-P14 ${NONCE} worker result ${label}`, kind: "FORMULA", definition_version: "formula.v1",
    inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: Array.from({ length: 8_192 }, (_, i) => String(((i * 7919) % 1_000) / 10)) }, scalars: {} },
    budget: LIGHT, seed: 7, cutoff_utc_ms: null, labels_allowed: false,
    parameters: { expression, output_name: "spread" },
  };
}

async function create(context: BrowserContext, sessionId: string, label: string, expression: string): Promise<string> {
  const response = await context.request.post(`${API}/analyses`, {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { session_id: sessionId, spec: spec(label, expression), idempotency_key: `p14-result-${label}-${NONCE}` },
  });
  expect(response.status(), await response.text()).toBe(202);
  const body = await response.json();
  return (body.analysis_id ?? body.analysis?.analysis_id) as string;
}

type Artifact = { artifact_id: string; artifact_key: string; state: string; digest: string | null; size_bytes: number | null; not_persisted_reason: string | null };
type Read = {
  status: string; code: { digest: string; image: string };
  attempts: { attempt_id: string; ordinal: number; status: string; terminal_reason: string | null;
    reproducibility: { worker_package: string; worker_version: string; code_digest: string; job_digest: string } | null }[];
  artifacts: Artifact[];
};
const read = async (context: BrowserContext, id: string): Promise<Read> => (await context.request.get(`${API}/analyses/${id}`)).json();
const files = async (an: string, att: string) =>
  JSON.parse((await compose("exec", "-T", "control-api", "node", "-e", FILES_JS, an, att)).trim()) as
    { job_digest: string | null; stored: { rel: string; sha: string; size: number; mode: string; uid: number; dir_mode: string }[]; staged: string[] };

/** Pause control-api once the job runs, edit the waiting result on the worker side, unpause; the attempt's terminal read. */
async function faulted(context: BrowserContext, sessionId: string, mode: "code" | "artifact", assertions: string[]) {
  const id = await create(context, sessionId, `fault-${mode}`, HEAVY);
  await expect.poll(async () => (await read(context, id)).status, { timeout: 90_000, intervals: [300] }).toBe("RUNNING");
  const attemptId = (await read(context, id)).attempts.at(-1)!.attempt_id;
  let paused = false;
  let edited = "";
  try {
    await compose("pause", "control-api");
    paused = true;
    edited = (await compose("exec", "-T", "ai-native-worker", "python3", "-I", "-c", TAMPER_PY, mode, id, attemptId)).trim();
  } finally {
    if (paused) await compose("unpause", "control-api");
  }
  assertions.push(`labelled dev-cell fault (cell.sh compose pause control-api while ${id} attempt ${attemptId} ran; the worker wrote its result; worker-side edit before control-api read it; unpause): ${edited}`);
  expect(edited).toMatch(/^EDITED /);
  await expect.poll(async () => (await read(context, id)).status, { timeout: 120_000, intervals: [1_000] }).toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
  return { id, attemptId, edited, view: await read(context, id) };
}

test("QE-P14-worker-result: the job's own result is admitted with matching digests; an edited code digest fails WORKER_RESULT_MISMATCH and an edited artifact is NOT_PERSISTED", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* --- 1. the job's own result ------------------------------------------------------------------------------------ */
  const own = await newSession(page, `QE-P14 ${NONCE}: the worker's own result.`);
  const ownId = await create(context, own, "own", "a * 2");
  await expect.poll(async () => (await read(context, ownId)).status, { timeout: 180_000, intervals: [1_000] }).toBe("SUCCEEDED");
  const ownView = await read(context, ownId);
  const ownAttempt = ownView.attempts.at(-1)!;
  const ownFiles = await files(ownId, ownAttempt.attempt_id);
  const repro = ownAttempt.reproducibility!;
  const stored = ownFiles.stored[0]!;
  const artifact = ownView.artifacts.find((item) => item.state === "READY" && item.digest === stored?.sha)!;
  expect(artifact, `a READY manifest with the stored file's digest among ${ownView.artifacts.map((a) => `${a.artifact_key} ${a.state} ${a.digest}`).join(", ")}`).toBeTruthy();
  assertions.push(`${ownId} SUCCEEDED on the separate worker: reproducibility ${repro.worker_package}@${repro.worker_version}; code digest ${repro.code_digest} = analysis code digest ${ownView.code.digest}; job digest ${repro.job_digest} = canonical sha256 of the staged job.json recomputed in this test ${ownFiles.job_digest}`);
  expect(repro.worker_package).toBe("ai_native_analysis");
  expect(repro.code_digest).toBe(ownView.code.digest);
  expect(ownFiles.job_digest).not.toBeNull();
  expect(repro.job_digest).toBe(ownFiles.job_digest);
  expect(ownView.code.image).toBe(`${repro.worker_package}@${repro.worker_version}`);
  assertions.push(`READY artifact ${artifact.artifact_key} digest ${artifact.digest} size ${artifact.size_bytes} = stored file ${stored.rel} sha ${stored.sha} size ${stored.size} (file mode ${stored.mode}, dir mode ${stored.dir_mode}, uid ${stored.uid}); staged copies left ${ownFiles.staged.length}`);
  expect(ownFiles.stored).toHaveLength(1);
  expect(artifact.digest).toBe(stored.sha);
  expect(artifact.size_bytes).toBe(stored.size);
  expect(ownFiles.staged).toEqual([]);
  expect(Number.parseInt(stored.mode, 8) & 0o007).toBe(0);

  await page.goto(`${ROOT}/write/${own}`);
  const ownCard = page.locator(`[data-analysis-card='${ownId}']`);
  await expect(ownCard).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  await ownCard.getByRole("group", { name: `Actions of ${ownId}` }).getByRole("button", { name: "Open code" }).click();
  const expanded = page.getByRole("dialog", { name: "Conversation · expanded" });
  await expect(expanded.locator("[data-analysis-code-digest]")).toContainText(ownView.code.digest);
  await expect(expanded.locator("[data-analysis-code-digest]")).toContainText(`image ${ownView.code.image}`);
  await expect(expanded.locator("[data-artifact-head]", { hasText: artifact.digest! })).toHaveCount(1);
  assertions.push(`02 Open code on ${ownId}: code digest ${ownView.code.digest.slice(0, 23)}…, image ${ownView.code.image}, artifact head with ${artifact.digest!.slice(0, 23)}… (= GET analyses/{id} = the stored file)`);
  await page.keyboard.press("Escape");

  /* --- 2a. an edited code digest → FAILED WORKER_RESULT_MISMATCH -------------------------------------------------- */
  const faults = await newSession(page, `QE-P14 ${NONCE}: an edited worker result.`);
  const code = await faulted(context, faults, "code", assertions);
  const codeAttempt = code.view.attempts.at(-1)!;
  const codeFiles = await files(code.id, code.attemptId);
  assertions.push(`${code.id}: ${code.view.status} · ${codeAttempt.terminal_reason}; attempt reproducibility code digest ${codeAttempt.reproducibility?.code_digest} (the edited one, visible) vs analysis ${code.view.code.digest}; READY artifacts ${code.view.artifacts.filter((a) => a.state === "READY").length}, manifests ${code.view.artifacts.length}; stored files ${codeFiles.stored.length}, staged file kept ${codeFiles.staged.join(",") || "none"}`);
  expect(code.view.status).toBe("FAILED");
  expect(codeAttempt.terminal_reason).toBe("WORKER_RESULT_MISMATCH");
  expect(codeAttempt.reproducibility?.code_digest).toBe(FORGED);
  expect(code.view.artifacts).toEqual([]);
  expect(codeFiles.stored).toEqual([]);

  /* --- 2b. one byte of the staged artifact changed → NOT_PERSISTED ARTIFACT_DIGEST_MISMATCH ----------------------- */
  const bytes = await faulted(context, faults, "artifact", assertions);
  const bytesFiles = await files(bytes.id, bytes.attemptId);
  const notPersisted = bytes.view.artifacts.filter((a) => a.state === "NOT_PERSISTED");
  assertions.push(`${bytes.id}: ${bytes.view.status} · ${bytes.view.attempts.at(-1)!.terminal_reason ?? "no reason"}; manifests ${bytes.view.artifacts.map((a) => `${a.artifact_key} ${a.state}${a.not_persisted_reason ? ` ${a.not_persisted_reason}` : ""}`).join(", ")}; stored files ${bytesFiles.stored.length}`);
  const editedKey = / artifact (\S+) /.exec(bytes.edited)![1]!;
  expect(bytes.view.artifacts.filter((a) => a.artifact_key === editedKey && a.state === "READY")).toEqual([]);
  expect(notPersisted.filter((a) => a.artifact_key === editedKey).map((a) => a.not_persisted_reason)).toEqual(["ARTIFACT_DIGEST_MISMATCH"]);
  expect(bytesFiles.stored).toEqual([]);

  await page.goto(`${ROOT}/write/${faults}`);
  await page.reload();
  const codeCard = page.locator(`[data-analysis-card='${code.id}']`);
  await expect(codeCard).toHaveAttribute("data-analysis-status", "FAILED", { timeout: 60_000 });
  await expect(codeCard).toContainText("WORKER_RESULT_MISMATCH");
  const bytesCard = page.locator(`[data-analysis-card='${bytes.id}']`);
  await expect(bytesCard).toHaveAttribute("data-analysis-status", bytes.view.status, { timeout: 60_000 });
  await bytesCard.getByRole("group", { name: `Actions of ${bytes.id}` }).getByRole("button", { name: "Open code" }).click();
  await expect(page.getByRole("dialog", { name: "Conversation · expanded" })).toContainText("not persisted · ARTIFACT_DIGEST_MISMATCH");
  assertions.push(`after page.reload() 02 reads ${code.id} FAILED · WORKER_RESULT_MISMATCH and ${bytes.id} ${bytes.view.status} with "not persisted · ARTIFACT_DIGEST_MISMATCH" in Open code (= GET analyses/{id})`);
  await page.keyboard.press("Escape");

  writeReceipt({
    test_id: "QE-P14-worker-result",
    mapped_requirement_ids: ["QE-T079"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET /ai-native/analyses/{id} after each fault", "the stored and staged files under the artifact root (control-api container)", "page.reload(): the 02 cards read the server"],
    expected_source_refs: ["GET /ai-native/analyses/{id} (code digest, attempt reproducibility, artifacts)", "staged job.json under <root>/staging/<analysis>/<attempt> (canonical digest recomputed in the test)", "the stored artifact file (sha256 recomputed in control-api)"],
    limitation: "the faults are dev-cell edits of the worker's result on the shared volume while control-api is paused (a forged or corrupted result), not a second worker image; a worker build that predates a fix is refused only for label-gated kinds (DX-S11-K4-1), which need readable bars (R5)",
  });
  await context.close();
});
