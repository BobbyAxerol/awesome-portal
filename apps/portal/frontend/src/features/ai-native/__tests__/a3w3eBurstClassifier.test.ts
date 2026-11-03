/**
 * S12-A3 W3E (F69, F70, F75; A3 §9.4): the request classifier of the real burst spec (`e2e/ai-native/real/burst.ts`), driven
 * by a stand-in page that emits Playwright's request lifecycle events in the order Chromium does. The real spec cannot run
 * here; this pins what each class means so a receipt's counts read the same way on every run.
 */
import { EventEmitter } from "node:events";

import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { largestGap, recordReads } from "../../../../e2e/ai-native/real/burst";

const SID = "ses_aaaaaaaaaaaaaaaaaaaa";
const OTHER = "ses_bbbbbbbbbbbbbbbbbbbb";
const ORIGIN = "http://localhost:18490";
const snap = (session: string) => `${ORIGIN}/api/v1/quantbt/ai-native/sessions/${session}/snapshot?view_context_id=v1`;

class FakePage extends EventEmitter {
  location = `${ORIGIN}/research/quantbt/ai-native/s/${SID}`;
  url() {
    return this.location;
  }
  /** One request: what it sent, then (in order) its status, its end or its failure. */
  send(url: string, ifNoneMatch: string | null = null) {
    const request = {
      url: () => url,
      method: () => "GET",
      headers: () => (ifNoneMatch ? { "if-none-match": ifNoneMatch } : {}),
      failure: () => (this.failures.get(request) ? { errorText: this.failures.get(request)! } : null),
    };
    this.emit("request", request);
    return {
      answer: (status: number, etag: string | null = null) => this.emit("response", { request: () => request, status: () => status, headers: () => (etag ? { etag } : {}), json: async () => ({}) }),
      finish: () => this.emit("requestfinished", request),
      fail: (errorText: string) => {
        this.failures.set(request, errorText);
        this.emit("requestfailed", request);
      },
    };
  }
  failures = new Map<object, string>();
  navigate(to: string) {
    this.location = to;
    this.emit("framenavigated", { parentFrame: () => null });
  }
  off(name: string, listener: (...args: unknown[]) => void) {
    return this.removeListener(name, listener);
  }
}

function log(page: FakePage) {
  return recordReads(page as unknown as Page, (_method, path) => (path.endsWith("/snapshot") ? "snapshot" : null));
}

describe("A3 §9.4 · the burst spec's classes", () => {
  it("a 304 is a valid cache only with the ETag a 200 of the same URL gave this page; Chromium's ERR_ABORTED after it does not make it a cancel (F75)", () => {
    const page = new FakePage();
    const reads = log(page);
    const first = page.send(snap(SID));
    first.answer(200, '"e1"');
    first.finish();
    const cached = page.send(snap(SID), '"e1"');
    cached.answer(304, '"e1"');
    cached.fail("net::ERR_ABORTED");
    const stranger = page.send(snap(SID), '"never-given"');
    stranger.answer(304, '"never-given"');
    stranger.fail("net::ERR_ABORTED");
    const otherUrl = page.send(snap(OTHER), '"e1"');
    otherUrl.answer(304, '"e1"');
    expect(reads.classify(true)).toEqual({ snapshot: { OK_200: 1, CACHE_304_VALID: 1, CACHE_304_INVALID: 2 } });
  });

  it("compares entity tags weakly (RFC 9110 §8.8.3.2): a 304 whose ETag drops the W/ of the 200 it confirms is still a valid cache (closing 3, stability run 3)", () => {
    const page = new FakePage();
    const reads = log(page);
    const first = page.send(snap(SID));
    first.answer(200, 'W/"an-snap-7a69"');
    first.finish();
    const cached = page.send(snap(SID), 'W/"an-snap-7a69"');
    cached.answer(304, '"an-snap-7a69"');
    cached.fail("net::ERR_ABORTED");
    const other = page.send(snap(SID), 'W/"an-snap-7a69"');
    other.answer(304, '"an-snap-ffff"');
    other.fail("net::ERR_ABORTED");
    expect(reads.classify(true)).toEqual({ snapshot: { OK_200: 1, CACHE_304_VALID: 1, CACHE_304_INVALID: 1 } });
  });

  it("keeps ERR_NETWORK_CHANGED, 503, a timeout, a navigation, a scope switch and the app's own cancel apart", () => {
    const page = new FakePage();
    const reads = log(page);
    page.send(snap(SID)).fail("net::ERR_NETWORK_CHANGED");
    page.send(snap(SID)).answer(503);
    page.send(snap(SID)).fail("net::ERR_TIMED_OUT");
    page.send(snap(SID)).fail("net::ERR_ABORTED");
    const leaving = page.send(snap(SID));
    page.navigate(`${ORIGIN}/research/quantbt/ai-native/s/${OTHER}`);
    leaving.fail("net::ERR_ABORTED");
    const late = page.send(snap(SID));
    late.fail("net::ERR_ABORTED");
    page.send(snap(OTHER));
    expect(reads.classify(false).snapshot).toEqual({ NETWORK_CHANGED: 1, HTTP_503: 1, TIMEOUT: 1, APP_CANCELLED: 1, NAVIGATION_ABORT: 1, SCOPE_SWITCH: 1, OPEN: 1 });
    expect(reads.classify(true).snapshot?.TIMEOUT, "a read with no end by the close is a timeout").toBe(2);
    expect(reads.records.map((record) => record.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("measures the largest gap inside a window, its edges included", () => {
    expect(largestGap([1_200, 1_900, 4_000], 1_000, 4_500)).toBe(2_100);
    expect(largestGap([], 0, 700)).toBe(700);
  });
});
