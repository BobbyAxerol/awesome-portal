/** ANPI-NIGHT-01/N5: real current-bundle reads, never provider/run dispatch.
 * The private runner supplies a new internal TEST cell and a digest-bound
 * manifest. No ambient cell HOME, fixture API, HAR or route fulfillment.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";

const ROOT = "/research/quantbt/ai-native";
const API = "/api/v1/quantbt/ai-native";
interface Actor { username: string; password: string; workspace: string }
interface Manifest {
  kind: "TEST_ONLY_ANPI_NIGHT_N5";
  head: string;
  origin: string;
  offOrigin: string;
  actor: Actor;
  outsider: Actor;
  session: string;
  draft: string;
  versions: { alpha: string; version: string; source: string; digest: string }[];
  registeredTotal: number;
}
const manifestPath = process.env.ANPI_N5_MANIFEST;
const manifestHash = process.env.ANPI_N5_MANIFEST_SHA256;
if (!manifestPath || !manifestHash) throw new Error("N5 requires an explicitly bound TEST manifest");
const raw = readFileSync(manifestPath);
if (createHash("sha256").update(raw).digest("hex") !== manifestHash) throw new Error("N5 manifest digest differs");
const cell = JSON.parse(raw.toString("utf8")) as Manifest;
if (cell.kind !== "TEST_ONLY_ANPI_NIGHT_N5" || cell.head !== process.env.ANPI_N5_HEAD
  || new URL(cell.origin).hostname !== "localhost" || new URL(cell.offOrigin).hostname !== "localhost"
  || cell.actor.workspace === cell.outsider.workspace || cell.versions.length !== 201) {
  throw new Error("N5 TEST scope/candidate/origin is not bound");
}
const failures = new WeakMap<BrowserContext, string[]>();

/** Login is the sole allowed browser setup write, before read-only admission. */
async function signedIn(browser: Browser, actor = cell.actor, origin = cell.origin) {
  const context = await browser.newContext({ baseURL: origin, serviceWorkers: "block",
    extraHTTPHeaders: { "x-dev-access-email": `${actor.username}@azdag.com` } });
  const response = await context.request.post(`${origin}/api/auth/login`, {
    headers: { Origin: origin }, data: { username: actor.username, credential: actor.password },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(201);
  expect((await response.json()).state).toBe("AUTHENTICATED");
  const blocked: string[] = [];
  failures.set(context, blocked);
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    // Refuse rather than simulate a response. A refused request fails the test.
    const wrongWorkspace = [...url.searchParams].some(([key, value]) =>
      /workspace/i.test(key) && value !== actor.workspace);
    if (url.origin !== origin || !["GET", "HEAD"].includes(request.method()) || wrongWorkspace
      || /\/(messages|run-dispatch|bridge-probe)(\/|$)/.test(url.pathname)) {
      blocked.push(`${request.method()} ${url.origin}${url.pathname}`);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  await context.routeWebSocket("**/*", socket => {
    blocked.push("WebSocket is outside the N5 read lane");
    socket.close();
  });
  return context;
}

/** APIRequestContext is not intercepted by page routes: bind every read here. */
async function read(context: BrowserContext, path: string, origin = cell.origin) {
  if (![cell.origin, cell.offOrigin].includes(origin) || !path.startsWith(`${API}/`)
    || path.includes("://") || path.includes("..") || path.includes("workspace_id=")) {
    throw new Error("Unbound N5 API read");
  }
  return context.request.get(`${origin}${path}`, { maxRedirects: 0 });
}

test.afterEach(async ({}, info) => {
  // Browser contexts are closed by each case so cookies cannot cross actors.
  await info.attach("candidate", { body: JSON.stringify({ candidate: cell.head,
    manifest_sha256: manifestHash, native: 0, compute: 0 }), contentType: "application/json" });
});

for (const width of [390, 660, 1280, 1440, 1680]) {
  test(`real TEST picker ${width}px: bounded windows and explicit server page`, async ({ browser }) => {
    const context = await signedIn(browser);
    try {
      const page = await context.newPage();
      await page.setViewportSize({ width, height: 900 });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (["error", "warning"].includes(message.type())) errors.push(message.text()); });
      let serverReads = 0;
      page.on("request", request => {
        if (new URL(request.url()).pathname === `${API}/authoring/sources`) serverReads++;
      });
      await page.goto(`${cell.origin}${ROOT}/start`);
      await page.getByRole("button", { name: "Open existing alpha", exact: true }).click();
      const list = page.locator("[data-source-picker] [data-registered-list]");
      await expect(list).toHaveAttribute("data-registered-loaded", "200");
      await expect(list.locator(".an-registered-item")).toHaveCount(50);
      await expect(list.locator("[data-registered-count]")).toContainText(`${cell.registeredTotal} registered`);
      const firstReads = serverReads;
      for (let window = 1; window <= 3; window++) {
        await list.locator("[data-registered-next]").click();
        await expect(list.locator(".an-registered-item").first()).toHaveAttribute("aria-posinset", String(window * 50 + 1));
        await expect(list.locator(".an-registered-item")).toHaveCount(50);
        expect(serverReads).toBe(firstReads);
      }
      await list.locator("[data-registered-next-page]").click();
      await expect(list).toHaveAttribute("data-registered-loaded", String(cell.registeredTotal));
      expect(serverReads).toBe(firstReads + 1);
      await list.locator("[data-registered-next]").click();
      await expect(list.locator(".an-registered-item")).toHaveCount(cell.registeredTotal - 200);
      const lastLabels = await list.locator(".an-registered-item").allTextContents();
      expect(lastLabels.join(" ")).toMatch(/night-n5-test-/);
      await expect(list.locator("[data-registered-next-page]")).toHaveAttribute("aria-disabled", "true");
      await list.getByRole("searchbox").fill("night-n5-test-000");
      await expect(list.locator(".an-registered-item")).toHaveCount(1);
      await expect(list.locator("[data-registered-count]")).toContainText("filter applies to loaded rows only");
      expect(serverReads).toBe(firstReads + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      expect(failures.get(context)).toEqual([]);
      expect(errors).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`picker-${width}.png`), fullPage: true });
    } finally { await context.close(); }
  });
}

test("real source bytes/digest/identity agree; reads are stable", async ({ browser }) => {
  const context = await signedIn(browser);
  try {
    const version = cell.versions[0]!;
    const path = `${API}/alpha-versions/${encodeURIComponent(version.version)}/source?alpha_id=${encodeURIComponent(version.alpha)}`;
    const first = await read(context, path);
    expect(first.status()).toBe(200);
    const source = await first.json();
    expect(source.state).toBe("AVAILABLE");
    const sources = await read(context, `${API}/authoring/sources`);
    expect(sources.status()).toBe(200);
    expect((await sources.json()).workspace_id).toBe(cell.actor.workspace);
    expect(source.alpha_version_id).toBe(version.version);
    expect(source.alpha_id).toBe(version.alpha);
    expect(source.source_text).toBe(version.source);
    expect(source.source_digest.replace(/^sha256:/, "")).toBe(version.digest);
    expect(createHash("sha256").update(source.source_text).digest("hex")).toBe(version.digest);
    const again = await read(context, path);
    expect(again.status()).toBe(200);
    expect(await again.json()).toEqual(source);
    expect(failures.get(context)).toEqual([]);
  } finally { await context.close(); }
});

test("real preseeded session deep-link, reload and Back retain identity without writes", async ({ browser }) => {
  const context = await signedIn(browser);
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (["error", "warning"].includes(message.type())) errors.push(message.text()); });
    const identity = async () => {
      await expect(page).toHaveURL(`${cell.origin}${ROOT}/s/${cell.session}`);
      const response = await read(context, `${API}/sessions/${cell.session}/snapshot`);
      expect(response.status()).toBe(200);
      const snapshot = await response.json();
      expect(snapshot.schema_version).toBe("ai_native.session_snapshot.v1");
      expect(snapshot.session_id).toBe(cell.session);
      expect(snapshot.workspace_id).toBe(cell.actor.workspace);
      expect(snapshot.snapshot_revision).toEqual(expect.any(Number));
      expect(snapshot.event_cursor).toEqual(expect.any(Number));
      await expect(page.locator(".an-footer")).toContainText(
        `snapshot ${snapshot.snapshot_revision} · cursor ${snapshot.event_cursor} · as_of`,
      );
      // Compare published durable identity/state, not observation times or view tokens.
      return { session: snapshot.session_id, workspace: snapshot.workspace_id,
        revision: snapshot.snapshot_revision, cursor: snapshot.event_cursor,
        context: snapshot.context, selected: snapshot.selected, axes: snapshot.axes };
    };
    await page.goto(`${cell.origin}${ROOT}/s/${cell.session}`);
    const first = await identity();
    await page.reload();
    expect(await identity()).toEqual(first);
    await page.goto(`${cell.origin}${ROOT}/start`);
    await page.goBack();
    expect(await identity()).toEqual(first);
    const draft = await read(context, `${API}/drafts/${cell.draft}`);
    expect(draft.status()).toBe(200);
    expect((await draft.json()).workspace_id).toBe(cell.actor.workspace);
    expect(errors).toEqual([]);
    expect(failures.get(context)).toEqual([]);
  } finally { await context.close(); }
});

test("real foreign identities get neutral refusal and no foreign source bytes", async ({ browser }) => {
  const context = await signedIn(browser, cell.outsider);
  try {
    const version = cell.versions[0]!;
    const response = await read(context, `${API}/alpha-versions/${version.version}/source?alpha_id=${version.alpha}`);
    expect(response.status()).toBe(404);
    const body = await response.text();
    expect(body).not.toContain(version.source);
    expect(body).not.toContain(cell.actor.workspace);
    const draft = await read(context, `${API}/drafts/${cell.draft}`);
    expect(draft.status()).toBe(404);
    const session = await read(context, `${API}/sessions/${cell.session}/snapshot`);
    expect(session.status()).toBe(404);
    expect(failures.get(context)).toEqual([]);
  } finally { await context.close(); }
});

test("real OFF instance refuses AI Native reads before authority or dispatch", async ({ browser }) => {
  const context = await signedIn(browser, cell.actor, cell.offOrigin);
  try {
    const response = await read(context, `${API}/authoring/sources`, cell.offOrigin);
    expect(response.status()).toBe(404);
    expect((await response.json()).error.code).toBe("AI_NATIVE_NOT_ENABLED");
    expect(failures.get(context)).toEqual([]);
  } finally { await context.close(); }
});
