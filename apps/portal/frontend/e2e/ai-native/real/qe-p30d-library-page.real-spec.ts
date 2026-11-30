/**
 * F47 · the Library dialog's `Next page` on more registered versions than one page (S12-P30D). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * The server's page is 200 versions (`LIMIT 201` in research `listImportedAlphaVersions`; the route takes no limit). The dialog lists one row per alpha, in the server's order. The spec reads
 * page 1 and page 2 from GET authoring/sources itself, opens the dialog, compares rows and the count line, clicks `Next page` once, checks that the click sent the server's cursor, and compares
 * again. A row that exists on page 2 only must be there after the click and not before.
 *
 * Ids in lower-case d: the attempt prefix of `cell.ts` and `receipt-reporter.ts` then keeps each test apart.
 *
 * The burst (S12-A3 W3E, F76; A3 §9.1, §9.2, §9.4): every run registers the closing workload of new versions through the API, max(202, `P30D_BURST`, the largest workload an earlier receipt of
 * this test records), each through the four routes of `registerVersion` in `qe-p19d-*`, while the page stands on its session, so every write reaches it as stream events. The burst is never skipped and
 * never smaller: a rerun on the same volumes registers the same number again and the dialog then has more pages, which the pagination part walks to the end. Cell-outsider's personal workspace takes
 * them: no other spec reads a source list there, while cell-admin's list is the first page of every composer on the cell. `P30D_SETUP_PARALLEL` (4, as the closing) sets how many go at once; a
 * different value is written into the run's limitation. `P30D_RUN_TAG` names the run (`stability_burst.sh` sets one per run).
 *
 * What the burst proves, each against the server's own read, never a header alone (`burst.ts` records and classifies):
 * - never: no snapshot or analyses-list read of the session is cancelled by the app (APP_CANCELLED 0), no 304 without the ETag this page held for that URL, no 5xx, no read left without an end;
 *   ERR_NETWORK_CHANGED, navigation and scope-switch aborts are counted apart and kept raw (F69, F70, F75).
 * - floor: every `snapshot.invalidated` on the stream is followed within 2 s by a snapshot answer that leaves the page holding that revision (a body, not a header); at least one list read starts
 *   after the page took its last revision and answers; snapshot reads stay within one per event and list reads within one per revision move, each plus a little (coalesced, no cancel loop).
 * - latest: after the stream and the page are quiet, the snapshot the page holds has an event cursor at least the last event's sequence and a revision at least the last announced one, and equals
 *   the server's own snapshot read on revision, cursor, context revision, pins and actions; the footer, the Activity rows, the Context pins and the analyses rows on the page equal the server's
 *   snapshot, Activity and analyses reads.
 * The receipt keeps the raw lifecycle of every read and every stream event (`burst`), and is written on failure too.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { largestGap, recordReads, recordStream, type BurstEvidence, type ReadRecord, type StreamLog } from "./burst";
import { HOME, ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${process.env.P30D_RUN_TAG ?? ""}${Date.now().toString(36)}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DIALOG = "Indicators, helpers and alphas";
/** The server's page (research `listImportedAlphaVersions`). */
const PAGE = 200;
const TEST_ID = "QE-P30d-library-next-page";
/** The workload of this test's closing receipt (S12, DX-442: 202 versions, the retry ran 58): the floor of every run (A3 §9.2). */
const CLOSING_WORKLOAD = 202;
/** The closing's setup ran four registrations at once. */
const CLOSING_PARALLEL = 4;
/** An event is followed by an answered snapshot read within this (was: an average of one answer per 2 s over the whole burst). */
const FOLLOW_MS = 2_000;
/** Quiet: no stream event and no snapshot or list read in flight for this long, waited for at most QUIET_MAX_MS. */
const QUIET_MS = 3_000;
const QUIET_MAX_MS = 60_000;
/** The event types 01's Activity draws no row for (`state/axes.ts` activityRow); an unknown type gets a row. */
const ROWLESS = new Set(["turn.accepted", "text.delta", "usage.updated", "snapshot.invalidated"]);
const MINUTES = 47;

test.setTimeout((MINUTES + 3) * 60_000);

type Entry = { alpha_id: string; alpha_version_id: string };
type Registered = { availability: string; entries: Entry[]; total: number | null; next_cursor: string | null; absence: unknown };

const sourceBytes = (version: string, tag: string) => unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P30D ${tag} · minimal valid imported alpha`);
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const distinct = (entries: Entry[]) => [...new Set(entries.map((entry) => entry.alpha_id))];
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

const registeredPage = async (context: BrowserContext, cursor: string | null = null) =>
  (await getJson<{ registered: Registered }>(context, `${API}/authoring/sources${cursor ? `?registered_cursor=${encodeURIComponent(cursor)}` : ""}`)).registered;

/** One registered version of a new alpha; the four setup routes, each timed. Resolves at the registration's receipt. */
async function registerOne(context: BrowserContext, sessionId: string, index: number, spent: Record<string, number[]>): Promise<void> {
  const tag = `${NONCE}-${index}`;
  const timed = async (step: string, path: string, data: unknown) => {
    const at = Date.now();
    const body = await postJson(context, path, data);
    (spent[step] ??= []).push(Date.now() - at);
    return body;
  };
  const made = await timed("draft", "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p30d-draft-${tag}` });
  const saved = await timed("save", `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(`1.30.${index}`, tag), idempotency_key: `p30d-save-${tag}` });
  const validation = await timed("check", "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p30d-check-${tag}` });
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  await timed("register", "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: `qe-p30d-lib-${tag}`, idempotency_key: `p30d-reg-${tag}` });
}

async function newSession(page: Page): Promise<string> {
  await page.goto(`${ROOT}/start`);
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P30D ${NONCE}: more versions than one page.`);
  await send.click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** The workload this run must drive: the closing floor, the env, and the largest workload any earlier receipt of this test records (its `burst.workload`, or the count an older receipt wrote). */
function workloadOfRun(): { workload: number; source: string } {
  const seen: { value: number; ref: string }[] = [];
  const receipts = join(HOME, "receipts");
  for (const commit of existsSync(receipts) ? readdirSync(receipts) : []) {
    const file = join(receipts, commit, `${TEST_ID}.json`);
    if (!existsSync(file)) continue;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as { burst?: { workload?: number }; assertions?: string[] };
      const older = /(\d+) registered in/.exec(body.assertions?.[0] ?? "")?.[1];
      const value = body.burst?.workload ?? (older ? Number(older) : null);
      if (value !== null && Number.isFinite(value)) seen.push({ value, ref: `${commit}/${TEST_ID}.json` });
    } catch {
      /* an unreadable receipt names no workload */
    }
  }
  const env = Number(process.env.P30D_BURST ?? 0) || 0;
  const recorded = seen.reduce((best, entry) => (entry.value > best.value ? entry : best), { value: 0, ref: "none" });
  const workload = Math.max(CLOSING_WORKLOAD, env, recorded.value);
  return { workload, source: `max(closing ${CLOSING_WORKLOAD}, P30D_BURST ${env || "unset"}, largest earlier receipt ${recorded.value || "none"}${recorded.value ? ` in ${recorded.ref}` : ""}) = ${workload}` };
}

type SnapshotBody = { snapshot_revision: number; event_cursor: number; context: { revision: number; pinned_refs: { ref_kind: string; ref: string }[] }; available_actions: { action_id: string; enabled: boolean }[] };
const snapshotFacts = (body: SnapshotBody) => ({
  snapshot_revision: body.snapshot_revision,
  event_cursor: body.event_cursor,
  context_revision: body.context.revision,
  pins: body.context.pinned_refs.map((pin) => `${pin.ref_kind}:${pin.ref}`).sort(),
  actions: body.available_actions.map((action) => `${action.action_id}:${action.enabled}`).sort(),
});

/** Every Activity item of the session, page by page, as the server answers it. */
async function activityOf(context: BrowserContext, sessionId: string): Promise<{ sequence: number; type: string }[]> {
  const items: { sequence: number; type: string }[] = [];
  let after = 0;
  for (let page = 0; page < 500; page += 1) {
    const body = await getJson<{ items: { sequence: number; type: string }[]; has_more: boolean; next_after_seq: number | null }>(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    items.push(...body.items);
    if (!body.has_more || body.next_after_seq === null) return items;
    after = body.next_after_seq;
  }
  throw new Error("the Activity has more than 500 pages");
}

const answered = (record: ReadRecord) => record.class === "OK_200" || record.class === "CACHE_304_VALID";

test("QE-P30d-library-next-page: the closing workload of registrations reaches the open page as stream events, no read is cancelled, every event is read and the page ends on the server's latest payload; Next page walks every page with the server's cursors, rows and count line equal GET authoring/sources page by page", async ({ browser }) => {
  const started = Date.now();
  const context = await signedIn(browser, "cell-outsider");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const limits: string[] = [];
  const { workload, source } = workloadOfRun();
  const parallel = Number(process.env.P30D_SETUP_PARALLEL ?? CLOSING_PARALLEL);
  if (parallel !== CLOSING_PARALLEL) limits.push(`this run registered ${parallel} at once where the closing ran ${CLOSING_PARALLEL}: the event rate differs from the closing`);
  assertions.push(`target of this run: ${workload} versions (${source}) at ${parallel} at once; never: 0 app-cancelled, invalid-304, 4xx, 5xx, timed-out, navigation and scope-switch reads of the session; every announced revision held within ${FOLLOW_MS} ms; quiet ${QUIET_MS} ms within ${QUIET_MAX_MS / 1000} s`);
  /* From before the session exists, so every 304 of the page has its 200 in the record. */
  const reads = recordReads(page, (method, path) => {
    if (method !== "GET") return null;
    if (/^\/api\/v1\/quantbt\/ai-native\/sessions\/[^/]+\/snapshot$/.test(path)) return "snapshot";
    if (/^\/api\/v1\/quantbt\/ai-native\/sessions\/[^/]+\/events$/.test(path)) return "events";
    return path === `${API}/analyses` ? "list" : null;
  }, ["snapshot", "list"]);
  let stream: StreamLog | null = null;
  const acknowledged: { n: number; ack_ms: number }[] = [];
  let burstStart = 0;
  let burstEnd = 0;
  let quiet = false;
  let failure: unknown = null;

  try {
    const sessionId = await newSession(page);
    const ofSession = (kind: string) => reads.of(kind).filter((record) => record.session === sessionId && record.started_ms >= burstStart);
    const head = await getJson<SnapshotBody>(context, `${API}/sessions/${sessionId}/snapshot`);
    stream = await recordStream(context, "cell-outsider", sessionId, head.event_cursor);

    /* The burst: the closing workload, every run, while the page stands on its session. */
    const before = await registeredPage(context);
    expect(before.availability, JSON.stringify(before.absence)).toBe("AVAILABLE");
    const startTotal = before.total!;
    const spent: Record<string, number[]> = {};
    const deadline = started + MINUTES * 60_000;
    let next = 0;
    burstStart = Date.now();
    await Promise.all(Array.from({ length: Math.min(parallel, workload) }, async () => {
      while (next < workload && Date.now() < deadline) {
        next += 1;
        const n = next;
        await registerOne(context, sessionId, startTotal + n, spent);
        acknowledged.push({ n, ack_ms: Date.now() });
      }
    }));
    burstEnd = Date.now();
    const burstSeconds = Math.round((burstEnd - burstStart) / 1000);
    const cost = Object.entries(spent).map(([step, values]) => `${step} median ${median(values)} ms max ${Math.max(...values)} ms`).join(" · ");
    assertions.push(`burst: ${startTotal} versions listed at the start, ${acknowledged.length} registered in ${burstSeconds} s at ${parallel} at once (${(burstSeconds / Math.max(1, acknowledged.length)).toFixed(2)} s per version; ${cost})`);
    console.log(assertions[assertions.length - 1]);
    expect(acknowledged.length, `the burst runs the whole workload (${source}); a smaller one says nothing about the closing`).toBe(workload);

    /* Quiet: no stream event and no snapshot or list read in flight for QUIET_MS. */
    const lastMove = () => Math.max(stream!.lastAt(), ...[...ofSession("snapshot"), ...ofSession("list")].map((record) => record.answered_ms ?? record.ended_ms ?? record.started_ms));
    const quietFrom = Date.now();
    while (Date.now() - quietFrom < QUIET_MAX_MS) {
      if (reads.inFlight(["snapshot", "list"]).length === 0 && Date.now() - lastMove() >= QUIET_MS) {
        quiet = true;
        break;
      }
      await page.waitForTimeout(250);
    }
    expect.soft(quiet, `the stream and the page are quiet within ${QUIET_MAX_MS / 1000} s of the last receipt (reads that never stop are a loop)`).toBe(true);
    if (stream.terminal() !== null) limits.push(`the spec's own stream reader ended on ${stream.terminal()}: events after it are not in this receipt`);

    /* Never: each read of the session from the first write on, by class (burst.ts). */
    reads.classify(true);
    const snaps = ofSession("snapshot");
    const lists = ofSession("list");
    const pageStreams = ofSession("events").length;
    for (const [name, records] of [["snapshot", snaps], ["analyses list", lists]] as const) {
      const by: Record<string, number> = {};
      for (const record of records) by[record.class] = (by[record.class] ?? 0) + 1;
      for (const never of ["APP_CANCELLED", "CACHE_304_INVALID", "HTTP_4XX", "HTTP_503", "HTTP_5XX", "TIMEOUT", "NAVIGATION_ABORT", "SCOPE_SWITCH", "OTHER_FAILURE"]) {
        expect.soft(by[never] ?? 0, `${name} reads of the session: ${never} never happens (${JSON.stringify(by)})`).toBe(0);
      }
      assertions.push(`never: ${records.length} ${name} reads of the session from the first write to quiet, by class ${JSON.stringify(by)}`);
      if ((by.NETWORK_CHANGED ?? 0) > 0) limits.push(`${by.NETWORK_CHANGED} ${name} read(s) ended ERR_NETWORK_CHANGED (F70), counted apart and kept raw in burst.request_lifecycle; the payload checks still apply`);
    }

    /* Floor and bounds. */
    const events = stream.events.filter((event) => event.received_ms >= burstStart);
    expect(events.length, "the writes reach the session's stream").toBeGreaterThan(0);
    const answers = snaps.filter(answered).map((record) => record.answered_ms!);
    /* Each answer with the snapshot it leaves the page holding (a valid 304 keeps its 200): an invalidation is followed when the page holds its revision. */
    const held = snaps.filter(answered).map((record) => ({ at: record.answered_ms!, body: reads.bodyFor(record.url, record.class === "OK_200" ? record.etag : record.if_none_match) as SnapshotBody | null }));
    const invalidations = events.filter((event) => event.type === "snapshot.invalidated" && event.snapshot_revision !== null);
    const unfollowed = invalidations.filter((event) => !held.some((answer) => answer.at >= event.received_ms && answer.at <= event.received_ms + FOLLOW_MS && (answer.body?.snapshot_revision ?? -1) >= event.snapshot_revision!));
    expect.soft(invalidations.length, "the writes announce snapshot revisions on the stream").toBeGreaterThan(0);
    expect.soft(unfollowed.length, `every snapshot.invalidated is followed within ${FOLLOW_MS} ms by an answer that leaves the page holding its revision (first one not: ${JSON.stringify(unfollowed[0] ?? null)})`).toBe(0);
    expect.soft(snaps.length, "bounded: at most one snapshot read per event, plus two per stream the page reopened, plus two").toBeLessThanOrEqual(events.length + 2 * pageStreams + 2);
    const gap = largestGap(answers, events[0]!.received_ms, events[events.length - 1]!.received_ms);
    const revisions: { at: number; revision: number }[] = [];
    for (const record of snaps.filter((item) => item.class === "OK_200").sort((a, b) => a.answered_ms! - b.answered_ms!)) {
      const body = reads.bodyFor(record.url, record.etag) as SnapshotBody | null;
      if (body !== null && body.snapshot_revision !== (revisions[revisions.length - 1]?.revision ?? head.snapshot_revision)) revisions.push({ at: record.answered_ms!, revision: body.snapshot_revision });
    }
    expect.soft(revisions.length, "the writes move the snapshot revision the page holds (the closing's event pattern)").toBeGreaterThan(0);
    const lastTaken = revisions[revisions.length - 1]?.at ?? Number.POSITIVE_INFINITY;
    const listAnswers = lists.filter(answered);
    expect.soft(listAnswers.length, "lower bound: 01's analyses list is read again while the revision moves").toBeGreaterThanOrEqual(1);
    expect.soft(listAnswers.some((record) => record.started_ms >= lastTaken), "a list read starts after the page took its last revision, and answers").toBe(true);
    expect.soft(lists.length, "upper bound: at most one list read per revision move, plus two (coalesced)").toBeLessThanOrEqual(revisions.length + 2);
    assertions.push(`floor: ${events.length} stream events from the first write (last sequence ${events[events.length - 1]!.sequence}), ${invalidations.length} of them snapshot.invalidated; ${answers.length} snapshot answers, ${unfollowed.length} invalidations whose revision the page did not hold within ${FOLLOW_MS} ms, largest gap between answers inside the burst ${gap} ms; the page held ${revisions.length} new revisions; ${listAnswers.length} of ${lists.length} list reads answered, ${listAnswers.some((record) => record.started_ms >= lastTaken) ? "one" : "none"} after the last revision; the page opened its stream ${pageStreams} time(s) in that time`);
    if (pageStreams > 0) limits.push(`the page reopened its event stream ${pageStreams} time(s) during the burst (a gap or a transport error): the reads it caused are in the counts above`);

    /* Latest: the payload the page holds, against the server's own reads after quiet. */
    const lastEvent = events.reduce((best, event) => (event.sequence > best.sequence ? event : best), events[0]!);
    const lastAnnounced = Math.max(...events.map((event) => event.snapshot_revision ?? -1));
    const heldSnap = snaps.filter(answered).sort((a, b) => a.answered_ms! - b.answered_ms!).pop();
    expect(heldSnap, "an answered snapshot read").toBeDefined();
    const heldBody = reads.bodyFor(heldSnap!.url, heldSnap!.class === "OK_200" ? heldSnap!.etag : heldSnap!.if_none_match) as SnapshotBody | null;
    expect(heldBody, "the page's last answer names a body it holds (a 304 names the 200 it keeps)").not.toBeNull();
    const pageFacts = snapshotFacts(heldBody!);
    expect.soft(pageFacts.event_cursor, "the snapshot the page holds has read the last event").toBeGreaterThanOrEqual(lastEvent.sequence);
    expect.soft(pageFacts.snapshot_revision, "the snapshot the page holds is at least the last announced revision").toBeGreaterThanOrEqual(lastAnnounced);
    const server = await getJson<SnapshotBody>(context, heldSnap!.url);
    const serverFacts = snapshotFacts(server);
    expect.soft(pageFacts, "the snapshot the page holds equals the server's own read of the same URL").toEqual(serverFacts);
    await expect.soft(page.locator("footer.an-footer"), "01's footer shows the server's revision and cursor").toContainText(`snapshot ${server.snapshot_revision} · cursor ${server.event_cursor}`);
    const listUrl = lists.filter(answered).sort((a, b) => a.answered_ms! - b.answered_ms!).pop();
    const serverList = await getJson<{ items: { analysis_id: string }[] }>(context, listUrl?.url ?? `${API}/analyses?session_id=${sessionId}`);
    const serverIds = serverList.items.map((item) => item.analysis_id);
    if (listUrl) {
      const pageList = reads.bodyFor(listUrl.url, listUrl.class === "OK_200" ? listUrl.etag : listUrl.if_none_match) as { items: { analysis_id: string }[] } | null;
      expect.soft(pageList?.items.map((item) => item.analysis_id) ?? null, "the list the page holds equals the server's own list read").toEqual(serverIds);
    }
    const agent = page.getByRole("tablist", { name: "Agent" });
    const drawnList = await page.locator("[data-session-analysis]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-session-analysis")));
    expect.soft(drawnList, "01 draws the server's analyses, in its order").toEqual(serverIds);
    await agent.getByRole("tab", { name: "Activity", exact: true }).click();
    const drawnActivity = await page.locator("#an-agent-panel [data-activity-seq]").evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("data-activity-seq"))));
    const activity = await activityOf(context, sessionId);
    const drawable = activity.filter((item) => !ROWLESS.has(item.type)).map((item) => item.sequence);
    expect.soft(drawnActivity, "01's Activity rows are the server's Activity items that draw a row, in order").toEqual(drawable);
    await agent.getByRole("tab", { name: "Context", exact: true }).click();
    const drawnPins = (await page.locator("#an-agent-panel [data-pinned-ref]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-pinned-ref") ?? ""))).sort();
    expect.soft(drawnPins, "01's Context pins (the selection) equal the server's snapshot pins").toEqual(serverFacts.pins);
    await agent.getByRole("tab", { name: "Conversation", exact: true }).click();
    assertions.push(`latest, after quiet: the stream's last event ${lastEvent.sequence} (${lastEvent.type}${lastEvent.reason_code ? ` ${lastEvent.reason_code}` : ""}), last announced revision ${lastAnnounced}; the page holds snapshot ${pageFacts.snapshot_revision} cursor ${pageFacts.event_cursor} context ${pageFacts.context_revision} (${heldSnap!.class}); the server's own read of the same URL: snapshot ${serverFacts.snapshot_revision} cursor ${serverFacts.event_cursor} context ${serverFacts.context_revision}, ${serverFacts.pins.length} pins, ${serverFacts.actions.length} actions; footer, ${drawnActivity.length} Activity rows of ${activity.length} items (${drawable.length} drawable), ${drawnPins.length} Context pins and ${drawnList.length} analyses rows compared with the server's reads`);

    /* The server's pages, read before the dialog: every page to the end. */
    const pages: Registered[] = [await registeredPage(context)];
    while (pages[pages.length - 1]!.next_cursor !== null) {
      expect(pages.length, "a bounded number of pages").toBeLessThan(100);
      const nextPage = await registeredPage(context, pages[pages.length - 1]!.next_cursor);
      expect(nextPage.availability).toBe("AVAILABLE");
      pages.push(nextPage);
    }
    const total = pages[0]!.total!;
    expect(total, "the workspace holds more than a page").toBeGreaterThan(PAGE);
    expect(pages[0]!.entries).toHaveLength(PAGE);
    expect(pages.reduce((count, item) => count + item.entries.length, 0), "the pages hold every version once").toBe(total);
    const rowsUpTo = (last: number) => distinct(pages.slice(0, last + 1).flatMap((item) => item.entries));
    const versionsUpTo = (last: number) => pages.slice(0, last + 1).reduce((count, item) => count + item.entries.length, 0);
    const firstRows = rowsUpTo(0);
    const onlyLast = rowsUpTo(pages.length - 1).filter((alpha) => !rowsUpTo(pages.length - 2).includes(alpha));
    expect(onlyLast.length, "an alpha only the last page lists").toBeGreaterThan(0);
    assertions.push(`GET authoring/sources: ${pages.length} pages at the server's cursors, ${pages.map((item) => item.entries.length).join(" + ")} = ${total} versions; ${onlyLast.length} alpha(s) on the last page only`);

    /* Page 1 in the dialog. A cursor is signed and stamped per read (`KeysetCursorCodec`), so each cursor sent must be one the page's own reads answered. */
    const pageCursors = new Set<string>();
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (url.pathname !== `${API}/authoring/sources` || response.status() !== 200) return;
      void response.json().then((body: { registered: Registered }) => {
        if (body.registered.next_cursor) pageCursors.add(body.registered.next_cursor);
      }, () => undefined);
    });
    await page.goto(`${ROOT}/s/${sessionId}`);
    await page.getByRole("button", { name: "Alphas", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: DIALOG });
    await expect(dialog).toBeVisible();
    const rows = dialog.locator("[data-library-alpha]");
    const shown = () => rows.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-library-alpha")));
    const section = dialog.locator("[data-library-registered]");
    await expect(rows).toHaveCount(firstRows.length, { timeout: 60_000 });
    expect(await shown(), "page 1 rows in the server's order").toEqual(firstRows);
    await expect(section).toContainText(`first page · ${PAGE} of ${total} registered versions`);
    await expect(dialog.locator(`[data-library-alpha='${onlyLast[0]}']`)).toHaveCount(0);
    const nextPage = section.getByRole("button", { name: "Next page", exact: true });
    await expect(nextPage).toBeEnabled();
    await expect.poll(() => pageCursors.size, { timeout: 10_000 }).toBeGreaterThan(0);
    assertions.push(`dialog before a click: ${firstRows.length} rows equal page 1 in the server's order; reads "first page · ${PAGE} of ${total} registered versions"; ${onlyLast[0]} is not there`);

    /* One click per page, one read at a cursor the page was answered. */
    const pageReads = () => network.entries.filter((entry) => entry.method === "GET" && entry.path === `${API}/authoring/sources`);
    for (let reached = 1; reached < pages.length; reached += 1) {
      const readsBefore = pageReads().length;
      const read = page.waitForRequest((request) => new URL(request.url()).pathname === `${API}/authoring/sources` && new URL(request.url()).searchParams.has("registered_cursor"), { timeout: 30_000 });
      await nextPage.click();
      const sentCursor = new URL((await read).url()).searchParams.get("registered_cursor");
      expect([...pageCursors], `click ${reached} sends a cursor the server issued to this page`).toContain(sentCursor);
      const expected = rowsUpTo(reached);
      await expect(rows).toHaveCount(expected.length, { timeout: 60_000 });
      expect(await shown(), `${reached + 1} pages' rows in the server's order`).toEqual(expected);
      await expect(section).toContainText(`${reached + 1} pages · ${versionsUpTo(reached)} of ${total} registered versions`);
      await expect.poll(() => pageReads().length - readsBefore, { timeout: 10_000 }).toBe(1);
    }
    await expect(dialog.locator(`[data-library-alpha='${onlyLast[0]}']`)).toHaveCount(1);
    await expect(nextPage, "no further cursor, no control").toHaveCount(0);
    await expect(dialog.locator("[data-library-page-refusal]")).toHaveCount(0);
    assertions.push(`Next page clicked ${pages.length - 1} time(s) → one GET authoring/sources per click with a registered_cursor the page's own reads answered; ${rowsUpTo(pages.length - 1).length} rows equal the pages in the server's order; reads "${pages.length} pages · ${total} of ${total} registered versions"; ${onlyLast[0]} is there; the control is gone (next_cursor null)`);

    /* A reopened dialog starts from the first page again: the pages are held by the open dialog, not stored. */
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "Alphas", exact: true }).click();
    await expect(section).toContainText(`first page · ${PAGE} of ${total} registered versions`, { timeout: 30_000 });
    await expect(rows).toHaveCount(firstRows.length);
    await expect(nextPage).toBeEnabled();
    assertions.push("dialog closed and opened again: back to the first page and the Next page control");
  } catch (error) {
    failure = error;
  } finally {
    stream?.stop();
    reads.stop();
  }

  /* Written on failure too: the raw records are the evidence a failed run leaves (A3 §9.2). */
  const evidence: BurstEvidence = {
    workload, workload_source: source, parallel, started_ms: burstStart, ended_ms: burstEnd, quiet_reached: quiet, acknowledged,
    class_counts: reads.classify(true), request_lifecycle: reads.records, stream_events: stream?.events ?? [], stream_terminal: stream?.terminal() ?? null,
  };
  if (failure !== null) limits.push(`the run stopped early: ${String(failure instanceof Error ? failure.message : failure).split("\n")[0]!.slice(0, 240)}`);
  writeReceipt({
    test_id: TEST_ID, mapped_requirement_ids: ["F47", "F76", "QF-SH-36"], lane: "BROWSER_DOMAIN_REAL", status: failure === null && test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-outsider"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: [
      "after the burst and a wait for quiet, the snapshot the page holds (its last 200 body, or the 200 a valid 304 keeps) compared field by field with the spec's own GET of the same URL",
      "01's footer, Activity rows, Context pins and analyses rows compared with the spec's own GET snapshot, activity (every page) and analyses",
      "dialog rows and count compared with GET authoring/sources pages read by the spec, not with the page's own copy",
    ],
    expected_source_refs: [
      `GET ${API}/sessions/<session>/snapshot (the page's URL), read by the spec after quiet`,
      `GET ${API}/sessions/<session>/events, read by the spec beside the page (burst.stream_events)`,
      `GET ${API}/sessions/<session>/activity, every page, read by the spec`,
      `GET ${API}/analyses?session_id=<session>, read by the spec`,
      `GET ${API}/authoring/sources and every registered_cursor page, read by the spec`,
      "the page's own GET authoring/sources answers (their next_cursor)",
    ],
    burst: evidence,
    limitation: [
      ...limits,
      "the burst's writes are registrations through the API by the same user (the closing's event pattern); a second user writing at the same time is not this spec",
      "a refused page is not provoked; pinning a row of a later page is not clicked; other users of `useRegisteredPages` are not this spec",
    ].join("; "),
  });
  await context.close();
  if (failure !== null) throw failure;
});
