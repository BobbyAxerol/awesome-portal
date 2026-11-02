/**
 * D5 / R19 on the cell (S12-P30, DX-P2B-06): AI Native binds to the Portal session's workspace. Lane DOMAIN_API_REAL, no page step.
 *
 * `cell-researcher` is a MEMBER of the admin workspace and Research routes honour that (`GET /quantbt/runs?workspace_id=`). The same person naming that workspace on `POST sessions` or `GET sessions`
 * gets the neutral 404 `AI_NATIVE_SESSION_NOT_FOUND`, and no row appears (read-only SQL). Naming their own workspace works, so the refusal is the binding and not the field. An outsider gets the same 404.
 *
 * These are the D5 lines P30C names for QE-J09. They live here because QE-J09 removes a membership by SQL and this pass may not write SQL; this file runs anywhere after `qe-t003` and needs nothing else.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, signedIn, workspaceOf, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(5 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 1024 * 1024 })).stdout.trim();
/** The formula analysis of `scenarios.ts`: needs no market data. */
const FORMULA = {
  question: "QE-P30e: a formula", kind: "FORMULA", definition_version: "formula.v1",
  inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: ["1", "2", "3", "4", "5", "6"], b: ["0.5", "0.5", "1.5", "2", "2.5", "3"] }, scalars: { k: "2" } },
  budget: { cpu_ms: 5000, wall_ms: 10000, memory_bytes: 536870912, output_bytes: 16777216 }, seed: 7, cutoff_utc_ms: null, labels_allowed: false,
  parameters: { expression: "rolling_mean(a, 3) * k - b", output_name: "spread" },
};
const analysisBody = (session: string) => ({ session_id: session, spec: FORMULA, idempotency_key: `p30e-ws-analysis-${NONCE}` });
const rowsIn = async (workspace: string) => Number(await psql(`SELECT count(*) FROM ai_native.sessions WHERE workspace_id = '${workspace}'`));
const rowsWithTitle = async (title: string) => Number(await psql(`SELECT count(*) FROM ai_native.sessions WHERE title = '${title}'`));

test("QE-P30e-session-workspace: naming another workspace on sessions is the neutral 404 for a member and an outsider alike, with no new row; a Research route honours the same membership", async ({ browser }) => {
  const researcher = await signedIn(browser, "cell-researcher");
  const outsider = await signedIn(browser, "cell-outsider");
  const adminWs = workspaceOf("cell-admin");
  const ownWs = workspaceOf("cell-researcher");
  const assertions: string[] = [];
  const network: NetworkLog["entries"] = [];
  const log = (method: string, path: string, response: { status(): number; headers(): Record<string, string> }) => network.push({ method, path, status: response.status(), requestId: response.headers()["x-request-id"] ?? null, at: new Date().toISOString() });

  /* The membership is real: a Research route honours it. */
  const library = await researcher.request.get(`/api/v1/quantbt/runs?workspace_id=${adminWs}&limit=1`);
  log("GET", "/api/v1/quantbt/runs", library);
  expect(library.status()).toBe(200);

  const before = await rowsIn(adminWs);
  const title = `QE-P30e ${NONCE} foreign`;
  const named = await researcher.request.post(`${API}/sessions`, { headers: await headers(researcher), data: { title, mode: "ASK", workspace_id: adminWs, idempotency_key: `p30e-ws-${NONCE}` } });
  log("POST", `${API}/sessions`, named);
  const body = await named.json();
  expect(named.status(), JSON.stringify(body).slice(0, 300)).toBe(404);
  expect(body.error.code).toBe("AI_NATIVE_SESSION_NOT_FOUND");
  expect(JSON.stringify(body)).not.toContain(adminWs);
  expect(await rowsIn(adminWs)).toBe(before);
  expect(await rowsWithTitle(title)).toBe(0);
  assertions.push(`cell-researcher (member of the admin workspace, GET /quantbt/runs?workspace_id= answers ${library.status()}) POST sessions naming it → ${named.status()} ${body.error.code}, no workspace id echoed; ai_native.sessions rows of that workspace ${before} before and after, none with this title (read-only SQL)`);

  const list = await researcher.request.get(`${API}/sessions?workspace_id=${adminWs}`);
  log("GET", `${API}/sessions`, list);
  expect(list.status()).toBe(404);
  expect((await list.json()).error.code).toBe("AI_NATIVE_SESSION_NOT_FOUND");
  assertions.push(`GET sessions?workspace_id=<admin workspace> as the member → ${list.status()} AI_NATIVE_SESSION_NOT_FOUND`);

  const foreign = await outsider.request.post(`${API}/sessions`, { headers: await headers(outsider), data: { title, mode: "ASK", workspace_id: adminWs, idempotency_key: `p30e-ws-out-${NONCE}` } });
  log("POST", `${API}/sessions`, foreign);
  const foreignBody = await foreign.json();
  expect([foreign.status(), foreignBody.error.code]).toEqual([404, "AI_NATIVE_SESSION_NOT_FOUND"]);
  expect(JSON.stringify({ ...foreignBody, request_id: null })).toBe(JSON.stringify({ ...body, request_id: null }));
  expect(await rowsWithTitle(title)).toBe(0);
  assertions.push(`cell-outsider, the same POST → ${foreign.status()} ${foreignBody.error.code}, the same body as the member's apart from its request id: a member learns nothing an outsider does not`);

  /* The refusal is the binding: the person's own workspace, named, is admitted. */
  const ownTitle = `QE-P30e ${NONCE} own`;
  const own = await researcher.request.post(`${API}/sessions`, { headers: await headers(researcher), data: { title: ownTitle, mode: "ASK", workspace_id: ownWs, idempotency_key: `p30e-ws-own-${NONCE}` } });
  log("POST", `${API}/sessions`, own);
  const ownBody = await own.json();
  expect(own.status(), JSON.stringify(ownBody).slice(0, 300)).toBeLessThan(300);
  expect(ownBody.session.workspace_id).toBe(ownWs);
  expect(await rowsWithTitle(ownTitle)).toBe(1);
  const reread = await researcher.request.get(`${API}/sessions/${ownBody.session.session_id}/snapshot`);
  log("GET", `${API}/sessions/{id}/snapshot`, reread);
  expect(reread.status()).toBe(200);
  assertions.push(`control: POST sessions naming the person's own workspace → ${own.status()}, session ${ownBody.session.session_id} in that workspace, one row, GET snapshot ${reread.status()}`);

  /* What a session holds: the member of the workspace addresses it from their own Portal session, and reads nothing of it. */
  const admin = await signedIn(browser, "cell-admin");
  const adminHeaders = await headers(admin);
  const adminSession = await admin.request.post(`${API}/sessions`, { headers: adminHeaders, data: { title: `QE-P30e ${NONCE} held`, mode: "ASK", idempotency_key: `p30e-ws-admin-${NONCE}` } });
  expect(adminSession.status(), await adminSession.text()).toBeLessThan(300);
  const held = (await adminSession.json()).session.session_id as string;
  const draft = await admin.request.post(`${API}/drafts`, { headers: adminHeaders, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: held, idempotency_key: `p30e-ws-draft-${NONCE}` } });
  expect(draft.status(), await draft.text()).toBeLessThan(300);
  const draftId = (await draft.json()).draft_id as string;
  const analysis = await admin.request.post(`${API}/analyses`, { headers: adminHeaders, data: analysisBody(held) });
  expect(analysis.status(), await analysis.text()).toBe(202);
  const analysisId = (await analysis.json()).analysis_id as string;
  const addressed: string[] = [];
  for (const path of [`${API}/sessions/${held}/snapshot`, `${API}/sessions/${held}/activity?after_seq=0&limit=1`, `${API}/analyses?session_id=${held}`, `${API}/analyses/${analysisId}`, `${API}/drafts/${draftId}`, `${API}/capsules/exports?session_id=${held}`]) {
    const refused = await researcher.request.get(path);
    log("GET", path.split("?")[0]!.replace(held, "{session}").replace(analysisId, "{analysis}").replace(draftId, "{draft}"), refused);
    const text = await refused.text();
    expect(refused.status(), `${path}: ${text.slice(0, 200)}`).toBe(404);
    expect(text, "the answer names nothing of the workspace").not.toContain(adminWs);
    addressed.push(`${path.split("?")[0]!.replace(API, "").replace(held, "{session}").replace(analysisId, "{analysis}").replace(draftId, "{draft}")} ${refused.status()} ${(JSON.parse(text) as { error: { code: string } }).error.code}`);
  }
  const controlRead = await admin.request.get(`${API}/analyses?session_id=${held}`);
  log("GET", `${API}/analyses`, controlRead);
  expect(controlRead.status()).toBe(200);
  assertions.push(`cell-researcher, a member of the workspace of cell-admin's session ${held}: ${addressed.join("; ")}; cell-admin's own read of the same list answers ${controlRead.status()}`);
  await admin.close();

  writeReceipt({
    test_id: "QE-P30e-session-workspace", mapped_requirement_ids: ["D5", "R19"], lane: "DOMAIN_API_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher", "cell-outsider", "cell-admin"], actor_roles: ["USER (member of the admin workspace)", "USER (non-member)", "ADMIN (owner of the addressed session, setup and control)"], provider_mode: "OFF", assertions, network,
    persistence_assertion_refs: ["read-only SQL on ai_native.sessions before and after each POST", "GET snapshot of the control session"],
    expected_source_refs: ["read-only SQL: ai_native.sessions", "GET /quantbt/runs?workspace_id= (the membership Research honours)", "the POST and GET responses"],
    limitation: "API only, no page: the screens never send workspace_id; POST and GET sessions are the two routes `boundWorkspaceId` guards; six reads of what a session holds are walked, writes to it and the capsule import route are not; the analysis 404 copy for a real session is closed by reading the code, not by a receipt; a shared-workspace AI Native is a product question (DX-P30C-1), this proves today's refusal and no more; these lines are not in qe-j09 because that spec writes SQL",
  });
  await Promise.all([researcher.close(), outsider.close()]);
});
