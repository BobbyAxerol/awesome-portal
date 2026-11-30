/** ANPI-NIGHT-01 N3 · UI_FIXTURE only. Held promises deliberately ignore abort.
 * These assertions do not qualify the real API or change selection authority. */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { REFUSAL_COPY } from "../../../research/researchRefusal";
import { NOT_MODIFIED } from "../api/aiNativeClient";
import { draftsApi } from "../api/draftsClient";
import type { AiNativeAuthoringSources } from "../api/types";
import { RegisteredVersionList, registeredCountLine } from "../screens/RegisteredVersionList";
import { mergeRegisteredPages, useRegisteredPages } from "../state/drafts";
import { json, r3Sources } from "./fixtures";

type Answer = Awaited<ReturnType<typeof draftsApi.sources>>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const entry = (n: number) => ({ alpha_id: `alpha-${String(n).padStart(5, "0")}`, alpha_version_id: `av_${n}`, version_label: "1.0.0", lifecycle_state: "REGISTERED" });
function page(from = 1, size = 200, total: number | null = 500, cursor: string | null = "opaque/next?+", workspace = "ws1", etag = '"first"'): AiNativeAuthoringSources {
  return { ...r3Sources([], Array.from({ length: size }, (_, i) => entry(from + i))), workspace_id: workspace, etag,
    registered: { availability: "AVAILABLE", entries: Array.from({ length: size }, (_, i) => entry(from + i)), total, next_cursor: cursor, absence: null } };
}
const fresh = (body: AiNativeAuthoringSources): Answer => ({ body, etag: body.etag });
const registered = () => screen.getByRole("list", { name: "Registered versions" });
const rows = () => within(registered()).getAllByRole("listitem");
const nextWindow = () => screen.getByRole("button", { name: /^Next$/ });
const previous = () => screen.getByRole("button", { name: /^Previous$/ });
const serverPage = () => screen.getByRole("button", { name: "Read next server page" });
const filter = () => screen.getByRole("searchbox");
const count = () => document.querySelector("[data-registered-count]")?.textContent ?? "";
function picker(first = page(), alphaId: string | null = null, select = vi.fn()) {
  return <RegisteredVersionList first={first} alphaId={alphaId} idPrefix="night" renderRow={(row) => <button type="button" onClick={() => select(row.versionId)}>{row.label}</button>} />;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("N3 registered page scope and cursor", () => {
  it("merges server order and the last page metadata, retaining the first document and accepting different page ETags", () => {
    const first = page();
    const second = page(201, 200, 500, "opaque-third", "ws1", '"second"');
    const third = page(401, 100, 500, null, "ws1", '"third"');
    const merged = mergeRegisteredPages(first, [second, third]);
    expect(merged.etag).toBe(first.etag);
    expect(merged.drafts).toBe(first.drafts);
    expect(merged.registered.entries).toEqual([first, second, third].flatMap((p) => p.registered.entries));
    expect(merged.registered.total).toBe(500);
    expect(merged.registered.next_cursor).toBeNull();
    expect(first.registered.entries).toHaveLength(200);
    expect(mergeRegisteredPages(first, [])).toBe(first);
  });

  it("a foreign workspace page cannot add entries or advance the merge cursor", () => {
    const first = page();
    expect(mergeRegisteredPages(first, [page(201, 1, 201, null, "ws2"), page(202, 1, 202, null)]).registered).toEqual(first.registered);
  });

  it("reads one opaque cursor on one explicit GET, sends the alpha scope, and never automatically follows the next cursor", async () => {
    const response = deferred<Response>();
    const fetcher = vi.fn(() => response.promise); // intentionally ignores abort
    vi.stubGlobal("fetch", fetcher);
    const { result } = renderHook(() => useRegisteredPages(page(), "alpha-a"));
    expect(fetcher).not.toHaveBeenCalled();
    let request!: Promise<void>;
    act(() => { request = result.current.next(); void result.current.next(); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const query = new URL(url, "https://fixture.invalid").searchParams;
    expect(query.get("registered_cursor")).toBe("opaque/next?+");
    expect(query.get("alpha_id")).toBe("alpha-a");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({}); // no first-page validator on a different page
    await act(async () => { response.resolve(json(200, page(201, 200, 500, "third", "ws1", '"different-page"'))); await request; });
    expect(result.current.sources?.registered.entries).toHaveLength(400);
    expect(result.current.pageCount).toBe(2);
    expect(result.current.pending).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["workspace", "etag", "alpha", "null"] as const)("%s change aborts and hides old pages/refusal/pending immediately", async (change) => {
    const old = deferred<Answer>();
    const current = deferred<Answer>();
    const read = vi.spyOn(draftsApi, "sources").mockResolvedValueOnce(fresh(page(201, 1, 500, "third"))).mockImplementationOnce(() => old.promise).mockImplementationOnce(() => current.promise);
    const first = page();
    const { result, rerender } = renderHook(({ first, alpha }: { first: AiNativeAuthoringSources | null; alpha: string | null }) => useRegisteredPages(first, alpha), { initialProps: { first: first as AiNativeAuthoringSources | null, alpha: null as string | null } });
    await act(async () => { await result.current.next(); });
    expect(result.current.pageCount).toBe(2);
    let oldRequest!: Promise<void>;
    act(() => { oldRequest = result.current.next(); });
    const oldSignal = read.mock.calls[1][0]?.signal;
    const changed = change === "null" ? null : { ...first, ...(change === "workspace" ? { workspace_id: "ws2" } : {}), ...(change === "etag" ? { etag: '"new-first"' } : {}) };
    rerender({ first: changed, alpha: change === "alpha" ? "alpha-b" : null });
    expect(oldSignal?.aborted).toBe(true);
    expect(result.current.pageCount).toBe(1);
    expect(result.current.sources).toBe(changed);
    expect(result.current.pending).toBe(false);
    expect(result.current.refusal).toBeNull();
    let currentRequest: Promise<void> | undefined;
    if (changed) act(() => { currentRequest = result.current.next(); });
    await act(async () => { old.resolve(fresh(page(202, 1, 500, null))); await oldRequest; });
    if (changed) {
      expect(result.current.pending).toBe(true); // old finally cannot unlock the current flight
      expect(result.current.sources).toBe(changed);
      act(() => { void result.current.next(); });
      expect(read).toHaveBeenCalledTimes(3);
      await act(async () => { current.resolve(fresh(page(201, 1, 201, null, changed.workspace_id))); await currentRequest; });
      expect(result.current.pageCount).toBe(2);
      expect(result.current.pending).toBe(false);
    } else expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["alpha", "resolve"], ["alpha", "reject"],
    ["workspace", "resolve"], ["workspace", "reject"],
    ["etag", "resolve"], ["etag", "reject"],
  ] as const)("%s A → B → A has a new identity; obsolete %s and finally cannot affect the new A", async (change, settlement) => {
    const old = deferred<Answer>();
    const newer = deferred<Answer>();
    const read = vi.spyOn(draftsApi, "sources").mockImplementationOnce(() => old.promise).mockImplementationOnce(() => newer.promise);
    const first = page();
    const { result, rerender } = renderHook(({ first, alpha }) => useRegisteredPages(first, alpha), { initialProps: { first, alpha: "a" } });
    const oldNext = result.current.next;
    const oldScope = result.current.scope;
    let requestA!: Promise<void>;
    act(() => { requestA = result.current.next(); });
    rerender({ first: { ...first, ...(change === "workspace" ? { workspace_id: "ws2" } : {}), ...(change === "etag" ? { etag: '"b"' } : {}) }, alpha: change === "alpha" ? "b" : "a" });
    expect(read.mock.calls[0][0]?.signal?.aborted).toBe(true);
    rerender({ first, alpha: "a" });
    expect(result.current.scope).not.toBe(oldScope);
    await act(async () => { await oldNext(); }); // a retained callback cannot read for an obsolete scope
    expect(read).toHaveBeenCalledTimes(1);
    let requestNewA!: Promise<void>;
    act(() => { requestNewA = result.current.next(); });
    await act(async () => { if (settlement === "resolve") old.resolve(fresh(page(201, 1, 201, null))); else old.reject(new Error("obsolete refusal")); await requestA; });
    expect(result.current.pending).toBe(true);
    expect(result.current.refusal).toBeNull();
    expect(result.current.sources).toBe(first);
    act(() => { void result.current.next(); });
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => { newer.resolve(fresh(page(201, 1, 201, null, "ws1", '"later"'))); await requestNewA; });
    expect(result.current.sources?.registered.entries).toHaveLength(201);
  });

  it("refreshing the first object with the same workspace/ETag/alpha keeps the current flight and held pages", async () => {
    const pending = deferred<Answer>();
    const read = vi.spyOn(draftsApi, "sources").mockResolvedValueOnce(fresh(page(201, 1, 500, "third"))).mockImplementationOnce(() => pending.promise);
    const first = page();
    const { result, rerender } = renderHook(({ first }) => useRegisteredPages(first, "a"), { initialProps: { first } });
    await act(async () => { await result.current.next(); });
    let request!: Promise<void>;
    act(() => { request = result.current.next(); });
    const scope = result.current.scope;
    rerender({ first: { ...first } });
    expect(result.current.scope).toBe(scope);
    expect(result.current.pageCount).toBe(2);
    expect(result.current.pending).toBe(true);
    expect(read.mock.calls[1][0]?.signal?.aborted).toBe(false);
    await act(async () => { pending.resolve(fresh(page(202, 1, 500, null))); await request; });
    expect(result.current.pageCount).toBe(3);
    expect(result.current.sources?.registered.entries).toHaveLength(202);
  });

  it.each(["304", "http-refusal", "section-refusal", "workspace-mismatch"] as const)("%s keeps loaded entries and the cursor retryable", async (kind) => {
    const rejected = page(201, 1, 201, null, kind === "workspace-mismatch" ? "ws2" : "ws1");
    if (kind === "section-refusal") rejected.registered = { availability: "UNAVAILABLE", entries: [], total: null, next_cursor: null, absence: { code: "VALIDATION_UPSTREAM_REFUSED", native_code: "CURSOR_INVALID", message: "not read" } };
    const read = vi.spyOn(draftsApi, "sources");
    if (kind === "http-refusal") read.mockRejectedValueOnce(new PortalApiError("private upstream details", 400, "VALIDATION_UPSTREAM_REFUSED", "req-night-refusal"));
    else read.mockResolvedValueOnce(kind === "304" ? NOT_MODIFIED : fresh(rejected));
    read.mockResolvedValueOnce(fresh(page(201, 1, 201, null)));
    const first = page();
    const { result, rerender } = renderHook(({ first }) => useRegisteredPages(first), { initialProps: { first } });
    await act(async () => { await result.current.next(); });
    expect(result.current.sources).toBe(first);
    expect(result.current.sources?.registered.next_cursor).toBe("opaque/next?+");
    expect(result.current.refusal).toContain("next page not read");
    if (kind === "304") expect(result.current.refusal).toBe("next page not read · response 304 without a held copy");
    if (kind === "workspace-mismatch") expect(result.current.refusal).toBe("next page not read · response workspace mismatch");
    if (kind === "304" || kind === "workspace-mismatch") expect(result.current.refusal).not.toContain(REFUSAL_COPY.transport);
    if (kind === "http-refusal") {
      expect(result.current.refusal).toBe(`next page not read · VALIDATION_UPSTREAM_REFUSED · ${REFUSAL_COPY.terminal}`);
      expect(result.current.refusal).not.toContain(REFUSAL_COPY.transport);
      expect(result.current.refusal).not.toContain("private upstream details");
    }
    expect(result.current.pending).toBe(false);
    await act(async () => { await result.current.next(); });
    expect(read.mock.calls.map(([options]) => options?.registeredCursor)).toEqual(["opaque/next?+", "opaque/next?+"]);
    expect(result.current.pageCount).toBe(2);
    expect(result.current.refusal).toBeNull();
    rerender({ first: { ...first, etag: '"reset"' } });
    expect(result.current.pageCount).toBe(1);
    expect(result.current.refusal).toBeNull();
  });

  it("scope change clears an existing refusal; unmount aborts and ignores a late answer", async () => {
    const read = vi.spyOn(draftsApi, "sources").mockRejectedValueOnce(new Error("visible refusal"));
    const first = page();
    const { result, rerender, unmount } = renderHook(({ first }) => useRegisteredPages(first), { initialProps: { first } });
    await act(async () => { await result.current.next(); });
    expect(result.current.refusal).toBe(`next page not read · no code · ${REFUSAL_COPY.transport}`);
    expect(result.current.refusal).not.toContain("visible refusal");
    rerender({ first: { ...first, workspace_id: "ws2" } });
    expect(result.current.refusal).toBeNull();
    const held = deferred<Answer>();
    read.mockImplementationOnce(() => held.promise);
    let request!: Promise<void>;
    act(() => { request = result.current.next(); });
    const signal = read.mock.calls[1][0]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => { held.resolve(fresh(page(201, 1, 201, null, "ws2"))); await request; });
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("N3 bounded registered windows", () => {
  it.each([201, 500, 5000])("%i labelled fixture rows stay accessible with at most 50 mounted through every local window", async (population) => {
    let nextFrom = 201;
    const read = vi.spyOn(draftsApi, "sources").mockImplementation(async () => {
      const from = nextFrom;
      const size = Math.min(200, population - from + 1);
      nextFrom += size;
      return fresh(page(from, size, population, nextFrom <= population ? `opaque-${nextFrom}` : null, "ws1", `"page-${from}"`));
    });
    const selected = vi.fn();
    render(picker(page(1, 200, population), null, selected));
    expect(rows()).toHaveLength(50);
    expect(read).not.toHaveBeenCalled();
    // Only explicit clicks read pages; the mounted window never expands.
    for (let loaded = 200; loaded < population; loaded += 200) {
      await act(async () => { fireEvent.click(serverPage()); });
      expect(rows()).toHaveLength(50);
      expect(rows()[0].textContent).toContain("alpha-00001");
      expect(read).toHaveBeenCalledTimes(Math.ceil(Math.min(loaded + 200, population) / 200) - 1);
    }
    expect(serverPage().getAttribute("aria-disabled")).toBe("true");
    const readCount = read.mock.calls.length;
    nextWindow().focus();
    for (let start = 50; start < population; start += 50) {
      fireEvent.click(nextWindow());
      expect(rows()).toHaveLength(Math.min(50, population - start));
      expect(rows()[0].textContent).toContain(`alpha-${String(start + 1).padStart(5, "0")}`);
      expect(document.activeElement).toBe(nextWindow());
    }
    const last = within(registered()).getByRole("button", { name: `alpha-${String(population).padStart(5, "0")} · 1.0.0 · REGISTERED` });
    fireEvent.click(last);
    expect(selected).toHaveBeenCalledWith(`av_${population}`);
    fireEvent.click(nextWindow());
    expect(read).toHaveBeenCalledTimes(readCount);
    fireEvent.change(filter(), { target: { value: `av_${population}` } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain(`alpha-${String(population).padStart(5, "0")}`);
    expect(count()).toContain("filter applies to loaded rows only");
    fireEvent.change(filter(), { target: { value: "" } });
    expect(rows()).toHaveLength(50);
    expect(previous().getAttribute("aria-disabled")).toBe("true");
    expect(selected).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(readCount);
  });

  it("a pending page completion keeps a changed filter and window, scroll and focus", async () => {
    const pending = deferred<Answer>();
    const read = vi.spyOn(draftsApi, "sources").mockImplementation(() => pending.promise);
    render(picker());
    fireEvent.click(serverPage());
    fireEvent.change(filter(), { target: { value: "REGISTERED" } });
    fireEvent.click(nextWindow());
    nextWindow().focus();
    const scroll = document.querySelector(".an-registered-rows") as HTMLElement;
    scroll.scrollTop = 73;
    await act(async () => { pending.resolve(fresh(page(201, 200, 500, "third", "ws1", '"second"'))); });
    expect((filter() as HTMLInputElement).value).toBe("REGISTERED");
    expect(rows()).toHaveLength(50);
    expect(rows()[0].textContent).toContain("alpha-00051");
    expect(count()).toContain("showing 51–100 of 400 matching loaded");
    expect(scroll.scrollTop).toBe(73);
    expect(document.activeElement).toBe(nextWindow());
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a terminal partial 201 of 500 and an unpublished total remain honest; filter alone never reads", async () => {
    const read = vi.spyOn(draftsApi, "sources").mockResolvedValue(fresh(page(201, 1, 500, null)));
    render(picker(page(1, 200, null)));
    expect(count()).toContain("total not published");
    expect(count()).toContain("more on the server");
    fireEvent.change(filter(), { target: { value: "no-match" } });
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(count()).toContain("showing 0–0 of 0 matching loaded · 200 loaded");
    expect(document.querySelector("[data-registered-no-match]")?.textContent).toContain("more pages on the server are not searched");
    expect(read).not.toHaveBeenCalled();
    serverPage().focus();
    await act(async () => { fireEvent.click(serverPage()); });
    expect(document.activeElement).toBe(serverPage());
    expect(count()).toContain("partial · 201 of 500 loaded");
    expect(count()).toContain("no further server page published");
    expect(count()).not.toContain("more on the server");
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(serverPage().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(serverPage());
    expect(read).toHaveBeenCalledTimes(1);
    expect(registeredCountLine({ start: 0, shown: 0, matching: 0, loaded: 0, total: null, filter: "", more: false, pageCount: 1 })).toContain("total not published");
  });

  it("a new first-page scope resets the local filter and window without leaking held pages", async () => {
    vi.spyOn(draftsApi, "sources").mockResolvedValue(fresh(page(201, 1, 201, null)));
    const first = page();
    const { rerender } = render(picker(first));
    await act(async () => { fireEvent.click(serverPage()); });
    fireEvent.change(filter(), { target: { value: "REGISTERED" } });
    fireEvent.click(nextWindow());
    rerender(picker({ ...first, workspace_id: "ws2" }));
    expect((filter() as HTMLInputElement).value).toBe("");
    expect(count()).toContain("showing 1–50 of 200 matching loaded · 200 loaded");
    expect(rows()[0].textContent).toContain("alpha-00001");
    expect(previous().getAttribute("aria-disabled")).toBe("true");
  });
});
