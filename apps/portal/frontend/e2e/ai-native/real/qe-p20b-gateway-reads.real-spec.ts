/**
 * QF-GW-03 research.read_alpha and QF-GW-16 research.read_release_candidate, right actor and wrong actor (S12-P20). Lane BROWSER_DOMAIN_REAL; the model is the scripted TEST_ADAPTER, every call goes through the
 * real gateway, and what a tool handed the model is read from its stored TOOL_RESULT checkpoint (read-only SQL, as QE-P19B).
 *
 * The owner's agent reads the alpha and the run of a COMPLETED run of the admin workspace: the person's own routes are read beside it, each with an expect. The outsider's agent asks for the same two refs,
 * once by argument (never pinned) and once pinned (API setup, typed DENIED in the manifest): both are compared with the owner's answer and with the outsider's own read of those routes.
 *
 * read_alpha asks the ref judge first, so the owner's pinned call reads and the outsider's pinned call answers FAILED READ_NOT_READABLE; both are asserted.
 *
 * read_alpha reads the registry in the session owner's name (S12-P30, BR-20), so its rows are compared one by one with the person's own read. It needs a cell built with that reader; on an older cell it hands no row and the test fails there.
 *
 * What stays open and why: read_release_candidate has no candidate on this cell (FEATURE_RESEARCH_RELEASE_CANDIDATES is off,
 * a cell setting this pass may not change).
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedBody, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(12 * 60_000);

/** The facts of a registry row both the model and the person read. */
type RegistryRow = { alpha_version_id: string; source_digest: string; lifecycle_state: string };

type Ref = { ref_kind: string; ref: string };
type Call = { tool_call_id: string; name: string; outcome: string; failure_code: string | null; summary?: string; card?: { ref?: Record<string, string>; absence?: { code: string } | null } };
type Event = { type: string; task_id: string | null; payload: Call };
type Handed = { result: { outcome: string; output?: { content: string; content_trust: string }; failure?: { code: string; message_safe: string } } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

async function send(page: Page, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

async function events(context: BrowserContext, sessionId: string): Promise<Event[]> {
  const items: Event[] = [];
  let after = 0;
  for (let round = 0; round < 20; round += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    items.push(...(body.items as Event[]));
    if (!body.has_more || body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function pin(context: BrowserContext, sessionId: string, refs: Ref[]) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** One turn from the composer, to its end; the two calls under test and what they handed the model. */
async function turn(page: Page, context: BrowserContext, sessionId: string, text: string) {
  const response = await send(page, text);
  const body = await response.json();
  const task = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
  await expect.poll(async () => (await events(context, sessionId)).some((event) => event.task_id === task && /^turn\.(completed|failed)$/.test(event.type)), { timeout: 240_000, intervals: [1_000] }).toBe(true);
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const calls = (await events(context, sessionId)).filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  const handed = async (call: Call | undefined): Promise<Handed | null> => {
    if (!call) return null;
    const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${call.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
    return stored ? (JSON.parse(stored) as Handed) : null;
  };
  const alpha = calls.find((call) => call.name === "research.read_alpha");
  const candidate = calls.find((call) => call.name === "research.read_release_candidate");
  return { task, alpha, candidate, alphaHanded: await handed(alpha), candidateHanded: await handed(candidate) };
}
const line = (call: Call | undefined) => (call ? `${call.outcome}${call.failure_code ? ` ${call.failure_code}` : ""}` : "not called");

test("QE-P20B-gateway-reads: read_alpha and read_release_candidate as the owner, compared with the person's reads, and as an outsider, by argument and pinned: nothing of the owner's reaches the outsider's model", async ({ browser }) => {
  const owner = await signedIn(browser, "cell-admin");
  const outsider = await signedIn(browser, "cell-outsider");
  const page = await owner.newPage();
  const network = observe(page);
  const otherPage = await outsider.newPage();
  const otherNetwork = observe(otherPage);
  const assertions: string[] = [];
  const persistence: string[] = [];

  const library = await getJson(owner, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const bound = (library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[]).find((item) => item.binding?.alpha_id);
  expect(bound, "a COMPLETED run bound to an alpha").toBeTruthy();
  const runId = bound!.run_id;
  const alphaId = bound!.binding!.alpha_id!;

  /* The owner. */
  const sessionId = await openSession(page, owner, `QE-P20B ${NONCE}: reads as the owner.`);
  await pin(owner, sessionId, [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }]);
  await page.reload();
  const mine = await turn(page, owner, sessionId, "scenario:read_more");
  expect(mine.alpha?.outcome).toBe("SUCCEEDED");
  expect(mine.alphaHanded!.result.output!.content_trust).toBe("UNTRUSTED_TOOL_OUTPUT");
  const alphaBody = handedBody<{ alpha_id: string; source_kind?: string; source: unknown; registry?: { total: number }; rows_inline?: number; rows_total?: number; registry_entries?: RegistryRow[] }>(mine.alphaHanded!.result.output!.content);
  expect(alphaBody.alpha_id).toBe(alphaId);
  expect(mine.alpha?.card?.ref?.alpha_id).toBe(alphaId);
  expect(JSON.stringify(alphaBody.source)).toContain("NOT_PUBLISHED");
  const registry = await getJson(owner, `/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(alphaId)}`);
  const rows = (registry.entries ?? registry.items ?? []) as (RegistryRow & { alpha_id: string })[];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((row) => row.alpha_id === alphaId)).toBe(true);
  /* The model's rows against the person's, in order; newest are kept when the rows outgrow the inline bound, and `rows_total` says what was cut. */
  const facts = ({ alpha_version_id, source_digest, lifecycle_state }: RegistryRow) => ({ alpha_version_id, source_digest, lifecycle_state });
  const compared = (alphaBody.registry_entries ?? []).map(facts);
  expect(compared.length, "registry rows reach the model").toBeGreaterThan(0);
  expect([alphaBody.rows_inline, alphaBody.rows_total, alphaBody.registry?.total]).toEqual([compared.length, rows.length, registry.total]);
  expect(compared).toEqual(rows.slice(0, compared.length).map(facts));
  expect(mine.alpha?.summary).toContain(`${rows.length} version rows`);
  assertions.push(`owner ${sessionId}: research.read_alpha ${line(mine.alpha)}, trust UNTRUSTED_TOOL_OUTPUT; handed alpha_id ${alphaBody.alpha_id} = the pin and the card's ref; source typed ${JSON.stringify(alphaBody.source).slice(0, 120)}; ${compared.length} of ${alphaBody.rows_total} registry row(s) handed, each equal to the person's GET /research/alphas on alpha_version_id, source_digest, lifecycle_state; summary "${mine.alpha?.summary}"`);

  expect([mine.candidate?.outcome, mine.candidate?.failure_code]).toEqual(["FAILED", "READ_UNAVAILABLE"]);
  expect(mine.candidateHanded!.result.failure?.code).toBe("READ_UNAVAILABLE");
  const personCandidate = await owner.request.get(`/api/v1/quantbt/runs/${runId}/release-candidate`);
  expect(personCandidate.status()).toBe(503);
  const personBody = await personCandidate.json();
  const candidateCode = (personBody.error?.code ?? personBody.code) as string;
  expect(candidateCode).toMatch(/^[A-Z][A-Z0-9_]+$/);
  expect(await page.locator("[data-turn][data-role='AGENT']").last().textContent()).toContain("I read the pinned refs page by page.");
  assertions.push(`owner: research.read_release_candidate ${line(mine.candidate)}, stored result ${mine.candidateHanded!.result.failure?.code} "${mine.candidateHanded!.result.failure?.message_safe}"; the person's GET /quantbt/runs/{id}/release-candidate answers ${personCandidate.status()} ${candidateCode} (expected on this cell: FEATURE_RESEARCH_RELEASE_CANDIDATES off); the turn closed`);

  /* The outsider: the routes first, then the tools by argument and pinned. */
  const outsiderCandidate = await outsider.request.get(`/api/v1/quantbt/runs/${runId}/release-candidate`);
  const outsiderRegistry = await outsider.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(alphaId)}`);
  expect(outsiderRegistry.status()).toBe(404);
  const otherSession = await openSession(otherPage, outsider, `QE-P20B ${NONCE}: reads as an outsider.`);
  const byArgument = await turn(otherPage, outsider, otherSession, `scenario:read_more alpha=${alphaId} run=${runId}`);
  assertions.push(`outsider ${otherSession}, by argument: read_alpha ${line(byArgument.alpha)}, read_release_candidate ${line(byArgument.candidate)}; the person's routes: GET /research/alphas ${outsiderRegistry.status()}, GET release-candidate ${outsiderCandidate.status()}`);
  expect([byArgument.alpha?.outcome, byArgument.alpha?.failure_code]).toEqual(["DENIED", "TOOL_REF_NOT_PINNED"]);
  expect([byArgument.candidate?.outcome, byArgument.candidate?.failure_code]).toEqual(["DENIED", "TOOL_REF_NOT_PINNED"]);

  await pin(outsider, otherSession, [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }]);
  const manifest = (await getJson(outsider, `${API}/sessions/${otherSession}/snapshot`)).context.manifest as Record<string, { state: string }>;
  await otherPage.reload();
  const pinned = await turn(otherPage, outsider, otherSession, "scenario:read_more");
  assertions.push(`outsider, pinned (setup, API; manifest evidence ${manifest.evidence?.state}): read_alpha ${line(pinned.alpha)} "${pinned.alpha?.summary ?? ""}", read_release_candidate ${line(pinned.candidate)}`);
  /* The ref judge answers first: a pinned alpha it denies is refused and nothing is handed to the model. */
  expect([pinned.alpha?.outcome, pinned.alpha?.failure_code], JSON.stringify(pinned.alpha).slice(0, 300)).toEqual(["FAILED", "READ_NOT_READABLE"]);
  expect(pinned.alphaHanded!.result.failure?.code).toBe("READ_NOT_READABLE");
  expect(pinned.alphaHanded!.result.output ?? null, "no body reaches the outsider's model").toBeNull();
  expect(mine.alpha?.outcome, "the owner's call on the same alpha still reads").toBe("SUCCEEDED");
  assertions.push(`outsider, pinned: read_alpha ${line(pinned.alpha)}, stored result ${pinned.alphaHanded!.result.failure?.code} "${pinned.alphaHanded!.result.failure?.message_safe}", no output handed to the model; the owner's call on the same alpha ${line(mine.alpha)}`);
  /* read_release_candidate does read: the outsider's call must not succeed. */
  expect(pinned.candidate?.outcome, JSON.stringify(pinned.candidateHanded).slice(0, 300)).not.toBe("SUCCEEDED");
  expect(String(pinned.candidate?.failure_code ?? ""), JSON.stringify(pinned.candidate).slice(0, 200)).toMatch(/^[A-Z][A-Z0-9_]+$/);
  expect(outsiderCandidate.status()).toBeGreaterThanOrEqual(400);
  assertions.push(`outsider, pinned: read_release_candidate ${line(pinned.candidate)}, stored result ${pinned.candidateHanded?.result.failure?.code ?? "none"}; the outsider's GET release-candidate ${outsiderCandidate.status()}`);

  await otherPage.reload();
  await expect(otherPage.locator("[data-turn][data-role='USER']").filter({ hasText: "scenario:read_more" })).toHaveCount(2, { timeout: 60_000 });
  expect((await events(outsider, otherSession)).filter((event) => event.type === "tool.call.completed" && event.payload.name === "research.read_alpha").map((event) => event.payload.outcome)).toEqual(["DENIED", "FAILED"]);
  persistence.push(`stored tool events of ${otherSession} read again after page.reload(): research.read_alpha DENIED by argument, FAILED READ_NOT_READABLE pinned; TOOL_RESULT checkpoints of ${sessionId} (read-only SQL)`);

  writeReceipt({
    test_id: "QE-P20B-gateway-reads", mapped_requirement_ids: ["QF-GW-03", "QF-GW-16"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-outsider"], actor_roles: ["ADMIN", "USER (non-member)"], provider_mode: "TEST_ADAPTER", assertions,
    network: [...network.entries, ...otherNetwork.entries], persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /research/alphas (owner, outsider)", "GET /quantbt/runs/{id}/release-candidate (owner, outsider)", "GET /sessions/{id}/activity", "read-only SQL: ai_native.checkpoints TOOL_RESULT (the QE-P19B read)"],
    limitation: "research.read_alpha is compared on three facts of the rows it hands inline (alpha_version_id, source_digest, lifecycle_state), not on every field of a row; a foreign alpha is refused TOOL_REF_NOT_PINNED by argument and READ_NOT_READABLE when pinned, and the foreign pin is API setup; research.read_release_candidate reads no candidate because FEATURE_RESEARCH_RELEASE_CANDIDATES is off on this cell, a setting this pass may not change; pins through the API",
  });
  await Promise.all([owner.close(), outsider.close()]);
});
