/**
 * R12 / BR-11, thanhvuong half: `scenario:alpha_source` on the cell (S12-P30). Lane BROWSER_DOMAIN_REAL; the model is the scripted TEST_ADAPTER, every call goes through the real gateway, and what a tool
 * handed the model is read from its stored TOOL_RESULT checkpoint (read-only SQL, as QE-P20B).
 *
 * One alpha with two versions registered through AI Native. With the alpha pinned and its draft not, `research.read_alpha` names the draft revisions and `draft.read` is refused TOOL_REF_NOT_PINNED, nothing
 * handed. With the draft pinned, `draft.read` hands the lines of the registered revision: their digest equals `GET /research/alphas` `source_digest`, and the bytes the person reads hash to the same value.
 * An alpha imported outside AI Native names no draft revision and stays NOT_PUBLISHED.
 *
 * Setup through the API (not under test): the drafts, their Checks and registrations, the built-in alpha, the pins.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedBody, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const ALPHA = `qe-p30e-src-${NONCE}`;

test.setTimeout(12 * 60_000);

type Call = { tool_call_id: string; name: string; outcome: string; failure_code: string | null; summary?: string; card?: { kind?: string; ref?: Record<string, string>; complete?: boolean; absence?: { code: string } | null } };
type Event = { type: string; task_id: string | null; payload: Call };
type Handed = { result: { outcome: string; output?: { content: string; content_trust: string }; failure?: { code: string; message_safe: string } } };
type DraftSource = { alpha_version_id: string; draft_id: string; revision_id: string; source_digest: string };
type AlphaBody = { alpha_id: string; source: { state: string }; draft_sources: DraftSource[] | null; draft_sources_cut: boolean; registry_entries?: { alpha_version_id: string; source_digest: string }[] };
type ReadBody = { draft_id: string; revision_id: string; source_digest: string; line_count: number; next_line_from: number | null; lines: string[] };
type Row = { alpha_id: string; alpha_version_id: string; source_digest: string };
type Registered = { draftId: string; revisionId: string; digest: string; alphaVersionId: string };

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
const settledTask = /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/;

async function send(page: Page, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(settledTask);
  return sessionId;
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

async function pin(context: BrowserContext, sessionId: string, refs: { ref_kind: string; ref: string }[]) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** Setup (not under test): one version of `ALPHA`, or of the alpha named, through the four authoring routes. */
async function register(context: BrowserContext, sessionId: string, version: string, alpha: string = ALPHA): Promise<Registered> {
  const h = await headers(context);
  const key = `p30e-src-${NONCE}-${alpha}-${version}`;
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `${key}-draft` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P30e ${NONCE} ${version} · minimal valid imported alpha`), idempotency_key: `${key}-save` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `${key}-check` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alpha, idempotency_key: `${key}-reg` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  return { draftId: made.draft_id, revisionId: saved.revision.revision_id, digest: saved.revision.source_digest, alphaVersionId: (await registration.json()).alpha_version_id };
}

/** One turn from the composer, to its end; both calls and what they handed the model. */
async function turn(page: Page, context: BrowserContext, sessionId: string) {
  const response = await send(page, "scenario:alpha_source");
  const body = await response.json();
  const task = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
  await expect.poll(async () => (await events(context, sessionId)).some((event) => event.task_id === task && /^turn\.(completed|failed)$/.test(event.type)), { timeout: 240_000, intervals: [1_000] }).toBe(true);
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(settledTask);
  const calls = (await events(context, sessionId)).filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  const handed = async (call: Call | undefined): Promise<Handed | null> => {
    if (!call) return null;
    const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${call.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
    return stored ? (JSON.parse(stored) as Handed) : null;
  };
  const alpha = calls.find((call) => call.name === "research.read_alpha");
  const read = calls.find((call) => call.name === "draft.read");
  return { alpha, read, alphaHanded: await handed(alpha), readHanded: await handed(read) };
}
const line = (call: Call | undefined) => (call ? `${call.outcome}${call.failure_code ? ` ${call.failure_code}` : ""}` : "not called");
const bare = (digest: string) => digest.replace(/^sha256:/, "");

test("QE-P30e-alpha-source: a registered version's bytes reach the model only through draft.read of the pinned draft, at the digest the registry publishes", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const sessionId = await openSession(page, context, `QE-P30e ${NONCE}: the source of a registered version.`);
  const older = await register(context, sessionId, "1.0.0");
  const newer = await register(context, sessionId, "1.0.1");
  await pin(context, sessionId, [{ ref_kind: "ALPHA", ref: ALPHA }]);
  await page.reload();
  assertions.push(`setup (API, not under test): ${ALPHA} holds ${older.alphaVersionId} (draft ${older.draftId}) and ${newer.alphaVersionId} (draft ${newer.draftId}); session ${sessionId} pins the ALPHA only`);

  const registry = await getJson<{ entries: Row[]; total: number }>(context, `/api/v1/research/alphas?workspace_id=${workspace}&alpha_id=${encodeURIComponent(ALPHA)}`);
  expect(registry.entries.map((row) => row.alpha_version_id).sort()).toEqual([older.alphaVersionId, newer.alphaVersionId].sort());
  const registryRow = (id: string) => registry.entries.find((row) => row.alpha_version_id === id)!;

  /* Alpha pinned, draft not. */
  const first = await turn(page, context, sessionId);
  expect(first.alpha?.outcome).toBe("SUCCEEDED");
  const body = handedBody<AlphaBody>(first.alphaHanded!.result.output!.content);
  expect(body.source.state, "read_alpha itself never hands source").toBe("NOT_PUBLISHED");
  expect(body.draft_sources_cut).toBe(false);
  expect(first.alpha?.card?.complete, "a list that is not cut leaves the receipt whole").toBe(true);
  const listed = body.draft_sources ?? [];
  expect(listed.map((row) => row.alpha_version_id).sort()).toEqual([older.alphaVersionId, newer.alphaVersionId].sort());
  for (const row of listed) {
    expect(bare(row.source_digest), `${row.alpha_version_id} digest`).toBe(registryRow(row.alpha_version_id).source_digest);
    const stored = await getJson(context, `${API}/drafts/${row.draft_id}/revisions/${row.revision_id}`);
    expect(bare(stored.source_digest)).toBe(registryRow(row.alpha_version_id).source_digest);
  }
  /* The rows the model reads, against the person's, in order (two rows, so the order is exercised; QE-P20B's alpha may hold one). */
  expect((body.registry_entries ?? []).map(({ alpha_version_id, source_digest }) => ({ alpha_version_id, source_digest }))).toEqual(registry.entries.map(({ alpha_version_id, source_digest }) => ({ alpha_version_id, source_digest })));
  expect(first.alpha?.summary).toContain(`${registry.entries.length} version rows`);
  expect(first.alpha?.summary).toContain(`${listed.length} readable as a draft revision`);
  const named = listed[0]!;
  assertions.push(`alpha pinned, draft not: research.read_alpha ${line(first.alpha)}, source NOT_PUBLISHED; draft_sources ${listed.map((row) => row.alpha_version_id).join(", ")}, each digest = GET /research/alphas source_digest = GET drafts/{id}/revisions/{id}; ${body.registry_entries?.length} registry rows equal the person's, in order; summary "${first.alpha?.summary}"`);

  expect([first.read?.outcome, first.read?.failure_code]).toEqual(["DENIED", "TOOL_REF_NOT_PINNED"]);
  expect(first.readHanded?.result.output ?? null, "no line reaches the model").toBeNull();
  assertions.push(`draft.read of ${named.draft_id} with the draft not pinned: ${line(first.read)}, stored result ${first.readHanded?.result.failure?.code ?? "none"}, no output handed to the model`);

  /* The draft pinned. */
  await pin(context, sessionId, [{ ref_kind: "DRAFT", ref: named.draft_id }]);
  await page.reload();
  const second = await turn(page, context, sessionId);
  expect(second.read?.outcome, JSON.stringify(second.read).slice(0, 300)).toBe("SUCCEEDED");
  expect(second.readHanded!.result.output!.content_trust).toBe("UNTRUSTED_TOOL_OUTPUT");
  const lines = handedBody<ReadBody>(second.readHanded!.result.output!.content);
  expect([lines.draft_id, lines.revision_id]).toEqual([named.draft_id, named.revision_id]);
  const row = registryRow(named.alpha_version_id);
  expect(bare(lines.source_digest), "draft.read digest = registry source_digest").toBe(row.source_digest);
  const person = await getJson<{ source_text: string; source_digest: string }>(context, `${API}/drafts/${named.draft_id}/revisions/${named.revision_id}`);
  const hash = createHash("sha256").update(person.source_text, "utf8").digest("hex");
  const personLines = person.source_text.split("\n");
  const handedLines = lines.lines.map((text) => text.slice(text.indexOf("\t") + 1));
  expect(handedLines.length).toBeGreaterThan(10);
  expect(handedLines).toEqual(personLines.slice(0, handedLines.length));
  expect(hash, "the person's bytes hash to the registry digest").toBe(row.source_digest);
  /* The only way in: whatever `read_alpha` handed, on either turn, holds no line of the source, before or after the draft was pinned. */
  const secondBody = handedBody<AlphaBody>(second.alphaHanded!.result.output!.content);
  expect((secondBody.draft_sources ?? []).map((source) => source.alpha_version_id).sort(), "the pointer stands once the draft is pinned").toEqual(listed.map((source) => source.alpha_version_id).sort());
  const sourceLines = [...new Set(personLines.map((text) => text.trim()).filter((text) => text.length > 24))];
  expect(sourceLines.length).toBeGreaterThan(5);
  for (const content of [first.alphaHanded!.result.output!.content, second.alphaHanded!.result.output!.content]) {
    for (const text of sourceLines) {
      expect(content.includes(text) || content.includes(JSON.stringify(text).slice(1, -1)), `read_alpha handed a source line: ${text}`).toBe(false);
    }
  }
  assertions.push(`read_alpha's stored results on both turns hold none of the ${sourceLines.length} source lines over 24 characters; draft_sources still names ${listed.length} versions after the pin`);
  assertions.push(`draft pinned: research.read_alpha ${line(second.alpha)}, draft.read ${line(second.read)}, trust UNTRUSTED_TOOL_OUTPUT; ${named.draft_id} / ${named.revision_id} of ${named.alpha_version_id}: handed digest ${bare(lines.source_digest).slice(0, 16)}… = GET /research/alphas source_digest = sha256 of the text the person reads; ${handedLines.length} of ${lines.line_count} lines equal the person's revision text`);

  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("The source read is done.", { timeout: 60_000 });
  await page.reload();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: "scenario:alpha_source" })).toHaveCount(2, { timeout: 60_000 });
  const stored = (await events(context, sessionId)).filter((event) => event.type === "tool.call.completed" && event.payload.name === "draft.read").map((event) => event.payload.outcome);
  expect(stored).toEqual(["DENIED", "SUCCEEDED"]);

  /* An alpha imported outside AI Native: no draft revision, the text stays out. */
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: await headers(context), data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const external = (await install.json()).alpha_id as string;
  const other = await openSession(page, context, `QE-P30e ${NONCE}: an alpha imported elsewhere.`);
  await pin(context, other, [{ ref_kind: "ALPHA", ref: external }]);
  await page.reload();
  const third = await turn(page, context, other);
  expect(third.alpha?.outcome).toBe("SUCCEEDED");
  const externalBody = handedBody<AlphaBody>(third.alphaHanded!.result.output!.content);
  expect(externalBody.draft_sources).toEqual([]);
  expect(externalBody.source.state).toBe("NOT_PUBLISHED");
  expect(third.read, "no draft to read").toBeUndefined();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("No draft revision holds this alpha's source.", { timeout: 60_000 });
  assertions.push(`alpha ${external} imported outside AI Native, pinned in ${other}: research.read_alpha ${line(third.alpha)}, draft_sources [], source NOT_PUBLISHED, draft.read not called, the turn closes "No draft revision holds this alpha's source."`);

  writeReceipt({
    test_id: "QE-P30e-alpha-source", mapped_requirement_ids: ["BR-11", "R12"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: [`after page.reload() both turns are drawn; GET activity of ${sessionId}: draft.read DENIED, then SUCCEEDED`, "TOOL_RESULT checkpoints (read-only SQL)"],
    expected_source_refs: ["GET /research/alphas (source_digest)", "GET drafts/{id}/revisions/{id}", "GET activity", "read-only SQL: ai_native.checkpoints TOOL_RESULT (the QE-P20B read)"],
    limitation: "versions registered through AI Native only: source text of a version registered outside stays open (R3, Bobby); the pins are API setup, the agent cannot pin a draft itself; a list cut at 12 and a failed registrations lookup need 13 versions or a fault and are unit only; only the first page of lines is compared when a revision outgrows one read; only the owner reads here, an outsider's refusal of read_alpha is QE-P20B and of a pinned foreign draft QE-P17 and QE-P13a-T070; 05's Source surface still shows SOURCE_TEXT_ABSENT and is not exercised; the model is the scripted adapter, so nothing shows a real model using the pointer",
  });
  await context.close();
});

test("QE-P30e-alpha-source-member: a USER's own alpha, registered here with no run, reads through the gateway as that person", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-researcher");
  const alpha = `${ALPHA}-member`;

  const sessionId = await openSession(page, context, `QE-P30e ${NONCE}: a member's own alpha.`);
  const version = await register(context, sessionId, "1.0.0", alpha);
  await pin(context, sessionId, [{ ref_kind: "ALPHA", ref: alpha }]);
  await page.reload();
  const runs = await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}`);
  expect(runs.status()).toBe(200);
  expect(await runs.text(), "the alpha has no run").not.toContain(alpha);
  const registry = await getJson<{ entries: Row[] }>(context, `/api/v1/research/alphas?workspace_id=${workspace}&alpha_id=${encodeURIComponent(alpha)}`);
  expect(registry.entries.map((row) => row.alpha_version_id)).toEqual([version.alphaVersionId]);
  assertions.push(`setup (API, not under test): cell-researcher, a USER, registers ${version.alphaVersionId} of ${alpha} in their own workspace and pins the alpha; GET /quantbt/runs names no run of it`);

  const { alpha: call, alphaHanded } = await turn(page, context, sessionId);
  expect(call?.outcome, JSON.stringify(call).slice(0, 300)).toBe("SUCCEEDED");
  const body = handedBody<AlphaBody>(alphaHanded!.result.output!.content);
  expect((body.registry_entries ?? []).map(({ alpha_version_id, source_digest }) => ({ alpha_version_id, source_digest }))).toEqual(registry.entries.map(({ alpha_version_id, source_digest }) => ({ alpha_version_id, source_digest })));
  expect((body.draft_sources ?? []).map((row) => row.alpha_version_id)).toEqual([version.alphaVersionId]);
  assertions.push(`research.read_alpha ${line(call)} for the USER: the row handed the model equals the person's GET /research/alphas on version and digest, and draft_sources names it; no ADMIN in this turn`);

  writeReceipt({
    test_id: "QE-P30e-alpha-source-member", mapped_requirement_ids: ["F20", "BR-20", "QF-GW-03"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["TOOL_RESULT checkpoint (read-only SQL)", "GET /research/alphas after the registration"],
    expected_source_refs: ["GET /research/alphas (entries)", "GET /quantbt/runs (no run of the alpha)"],
    limitation: "one version in the person's own workspace; a USER who is a member of another workspace reads it only through a session bound to their own (DX-433); the Run Library half of F20 is a Research read model",
  });
  await context.close();
});
