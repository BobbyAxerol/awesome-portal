/**
 * Accounts and Account 360 against the e2e double, through the REAL product
 * HTTP client (`createHttpApi` over a stubbed `fetch`): routes, readers, the
 * list, the peek, the sleeve and physical views, and every state the screens
 * must keep apart. Role variants run through `holds()`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SLOW, SLOW_TEST } from "../../waitsTestUtil";

import { answerAccount } from "../../../../../e2e/bffDoubleAccount";
import { simulate } from "../../../../../e2e/bffSimulated";
import { ShellCapabilitiesContext } from "../../../../app/selfNavView";
import { createHttpApi } from "../../../api/httpApi";
import type { ExecutionApi } from "../../../api/ports";
import { V2_ROLE_PRESETS } from "../../shell/roleNav";
import { loadCanonical } from "../../testkit/loadCanonical";
import AccountScreen, { ACCOUNT_SCREEN_KEY } from "./index";
import { DATASET_COLUMNS } from "../fleet/fleetMetricsModel";
import { datasetAnswer, newDatasetDouble, surfaceOfPath, type DoubleAlpha } from "../fleet/datasetDouble.testbase";
import { whyText } from "../../gapWhyTestUtil";
import { DASH, seen } from "../../testkit/absent";

/* ── the session, standing in for useSession ─────────────────────────────── */

const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../../../auth/session", () => ({ useSession: () => session.current }));

function signIn(capabilities: Iterable<string>) {
  session.current = {
    principal: { principalId: "p1", username: "bobby", role: "x", sessionId: "s", mustChangePassword: false, authnMethods: [], issuedAt: "", exp: 0 },
    access: { kind: "ready", access: { userId: "u1", isOwner: false, ownerState: "NOT_OWNER", capabilities: [...capabilities] } },
  };
}

/* ── the product client over the double ──────────────────────────────────── */

const POLICY = {
  policyRevision: 6, queryEnabled: true, projectionIngestionEnabled: true, sseEnabled: false, governanceWriteEnabled: true,
  paperCommandsEnabled: false, sandboxCommandsEnabled: false, liveProtectiveCommandsEnabled: false, liveRiskIncreasingCommandsEnabled: false,
};

interface Stub {
  calls: string[];
  paths(prefix: string): string[];
}

function stubFetch(options: { rewrite?(url: URL): void; answer?(url: URL): { status: number; body: unknown } | null } = {}): Stub {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    options.rewrite?.(url);
    calls.push(`${url.pathname}${url.search}`);
    const custom = options.answer?.(url) ?? null;
    const answer = custom ?? answerAccount("GET", url.pathname, url.searchParams);
    if (answer === null) return new Response(JSON.stringify({ error: { code: "bff_double_gap", message: url.pathname } }), { status: 501, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }));
  return { calls, paths: (prefix) => calls.filter((call) => call.startsWith(prefix)) };
}

const makeApi = (): ExecutionApi => createHttpApi({ policy: POLICY });

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

function mount(entry: string, props: { accountId?: string; binding?: string | null; capabilities?: ReadonlySet<string>; shell?: ReadonlySet<string> } = {}) {
  const { shell = null, ...screenProps } = props;
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <ShellCapabilitiesContext.Provider value={shell}>
        <AccountScreen api={makeApi()} {...screenProps} />
      </ShellCapabilitiesContext.Provider>
      <Where />
    </MemoryRouter>,
  );
}

/** `GET /self-context` as the Portal publishes it (BE-P7): the canonical fixture, with the clock moved to now. */
const CONTEXT_PATH = "/api/admin/profile-access/v2/self-context";
const contextFile = loadCanonical<{ self_context_cases: { case_name: string; value: Record<string, unknown> }[] }>("execution-access.synthetic");
function contextAnswer(patch: Record<string, unknown> = {}): (url: URL) => { status: number; body: unknown } | null {
  return (url) => {
    if (url.pathname !== CONTEXT_PATH) return null;
    const body = contextFile.self_context_cases.find((entry) => entry.case_name === "RESOLVED_SOLE_MEMBERSHIP")!.value;
    return { status: 200, body: { ...body, observed_at_ms: Date.now(), valid_until_ms: Date.now() + 60_000, ...patch } };
  };
}

const where = () => screen.getByTestId("where").textContent ?? "";
const search = () => new URLSearchParams(where().split("?")[1] ?? "");
const MANAGER = V2_ROLE_PRESETS.manager;

beforeEach(() => signIn(MANAGER));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const bindingsTable = () => screen.getByRole("table", { name: "Bindings" });
const bodyRows = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);
const cell = (row: HTMLElement, label: string) => row.querySelector(`td[data-l='${label}']`)?.textContent ?? "";
/** The list's cell with its tooltips and accessible names: an absent figure is a dash and its reason lives there, never in a visible sentence. */
const lcell = (row: HTMLElement, label: string) => seen(row.querySelector(`td[data-l='${label}']`));
const loadedList = async () => screen.findByRole("table", { name: "Bindings" }, SLOW);

/* ═══ Accounts list ═══════════════════════════════════════════════════════ */

describe("Accounts list", () => {
  it("is the account flag's screen", () => {
    expect(ACCOUNT_SCREEN_KEY).toBe("account");
  });

  it("lists the three live bindings with ok, stale and bad credential kept apart", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    const table = await loadedList();
    const rows = bodyRows(table);
    expect(rows).toHaveLength(3);
    expect(cell(rows[0]!, "Binding · Venue")).toContain("bnc_main@BINANCE");
    expect(cell(rows[0]!, "Credential")).toContain("Synced");
    expect(cell(rows[1]!, "Credential")).toContain("Sync delayed");
    expect(cell(rows[2]!, "Credential")).toContain("Expired");
    const flags = rows.map((r) => r.querySelector("td[data-l='Credential'] .exec-flag")?.getAttribute("data-k"));
    expect(new Set(flags).size).toBe(3);
    expect(flags).toEqual(["ok", "stale", "attention"]);
  });

  it("keeps the design's Physical equity, Σ Virtual · Headroom and Check columns, the subtitle, the sleeves count and an active CSV Export button", async () => {
    stubFetch();
    const { container } = mount("/deployments/accounts?env=live");
    const rows = bodyRows(await loadedList());
    expect(screen.getByText("Venue bindings and the sleeves on them")).toBeTruthy();
    expect(screen.queryByText(/Export is not available yet/)).toBeNull();
    expect((screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(false);
    // The sparse default publishes no wallet balance: physical equity and the check are typed absences with their reason.
    await waitFor(() => expect(cell(rows[0]!, "Σ Virtual · Headroom")).toContain("197,500.00"), SLOW);
    expect(cell(rows[0]!, "Σ Virtual · Headroom")).toContain("Headroom 13,880.25");
    expect(cell(rows[0]!, "Physical equity")).toBe(DASH);
    expect(lcell(rows[0]!, "Physical equity")).toContain("venue report is not published");
    expect(cell(rows[0]!, "Check")).toBe(DASH);
    expect(lcell(rows[0]!, "Check")).toContain("Not available");
    expect(cell(rows[0]!, "Account")).toContain("3 sleeves");
    expect(container.textContent).not.toMatch(/\u2013|N\/A/);
    for (const td of Array.from(container.querySelectorAll("td"))) expect(td.textContent?.trim()).not.toMatch(/^(-|\u2013|0)$/);
  });

  it("SIMULATED lane: physical equity from the account's native custody, the exposure's virtual sum and headroom, and the check from an exact comparison", async () => {
    stubFetch({
      answer: (url) => {
        const answer = answerAccount("GET", url.pathname, url.searchParams);
        return answer === null ? null : simulate("GET", url.pathname.replace(/^\/api\/v1\/execution/, ""), url.searchParams, answer);
      },
    });
    mount("/deployments/accounts?env=live");
    const rows = bodyRows(await loadedList());
    await waitFor(() => expect(cell(rows[0]!, "Check")).toContain("Within physical"), SLOW);
    // Physical equity is the venue's native equity (414,010.40); the wallet balance (412,880.25) is a different figure and never stands in.
    expect(cell(rows[0]!, "Physical equity")).toContain("414,010.40");
    expect(cell(rows[0]!, "Physical equity")).not.toContain("412,880.25");
    // The sub account publishes a wallet balance (118,050.00) but no native equity: a typed absence, not the wallet figure.
    expect(cell(rows[1]!, "Binding · Venue")).toContain("bnc_sub");
    await waitFor(() => expect(cell(rows[1]!, "Physical equity")).toContain(DASH), SLOW);
    expect(cell(rows[1]!, "Physical equity")).not.toContain("118,050.00");
    expect(cell(rows[0]!, "Σ Virtual · Headroom")).toContain("197,500.00");
    expect(cell(rows[0]!, "Σ Virtual · Headroom")).toContain("Headroom 216,510.40");
    // The expired-credential binding has no broker report: its check stays a typed absence.
    await waitFor(() => expect(lcell(rows[2]!, "Check")).toContain("Not available"), SLOW);
    expect(lcell(rows[2]!, "Physical equity")).toContain("venue report is not published");
  });

  it("shows the server's counts and the environment it answered", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    await loadedList();
    expect(screen.getByText("3 of 3 bindings")).toBeTruthy();
    // The environment is the selected tab, not repeated in the as-of line.
    expect(screen.queryByText(/Live environment/)).toBeNull();
    expect(screen.getByText(/As of 22 Aug 09:56Z/)).toBeTruthy();
  });

  it("stays on Paper by default even when Paper has no bindings; switching tabs updates the URL", async () => {
    const stub = stubFetch({
      answer: (url) => {
        if (url.pathname !== "/api/v1/execution/broker-bindings" || url.searchParams.get("environment") !== "paper") return null;
        const real = answerAccount("GET", url.pathname, url.searchParams) as { status: number; body: Record<string, any> };
        return { status: real.status, body: { ...real.body, page: { ...real.body.page, rows: [], total_count: 0, filtered_count: 0, next_cursor: null, has_more: false } } };
      },
    });
    mount("/deployments/accounts");
    await screen.findByText(/No bindings yet/);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
    expect(search().get("env")).toBeNull();
    expect(stub.paths("/api/v1/execution/broker-bindings").every((c) => c.includes("environment=paper"))).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: /^Real-funded/ }));
    await waitFor(() => expect(search().get("env")).toBe("live"), SLOW);
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(3), SLOW);
  });

  it("does not walk away from an environment the address names, even when it is empty", async () => {
    const stub = stubFetch({
      answer: (url) => {
        if (url.pathname !== "/api/v1/execution/broker-bindings" || url.searchParams.get("environment") !== "live") return null;
        const real = answerAccount("GET", url.pathname, url.searchParams) as { status: number; body: Record<string, any> };
        return { status: real.status, body: { ...real.body, page: { ...real.body.page, rows: [], total_count: 0, filtered_count: 0, next_cursor: null, has_more: false } } };
      },
    });
    mount("/deployments/accounts?env=live");
    await waitFor(() => expect(stub.paths("/api/v1/execution/broker-bindings").length).toBeGreaterThan(0), SLOW);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(stub.paths("/api/v1/execution/broker-bindings").every((c) => c.includes("environment=live"))).toBe(true);
  });

  it("reads one environment per tab and writes it to the URL; All environments is not offered", async () => {
    const stub = stubFetch();
    mount("/deployments/accounts");
    await loadedList();
    expect(stub.paths("/api/v1/execution/broker-bindings")[0]).toContain("environment=paper");
    // The three environments are the whole strip: no disabled "All environments" tab (a dead control).
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent?.replace(/\d+$/, ""))).toEqual(["Real-funded", "Paper", "Sandbox"]);
    expect(screen.queryByRole("tab", { name: "All environments" })).toBeNull();
    expect(screen.getByRole("tab", { name: /^Paper/ }).getAttribute("aria-selected")).toBe("true");
    expect(cell(bodyRows(bindingsTable())[0]!, "Binding · Venue")).toContain("pap_sim@BINANCE");
    fireEvent.click(screen.getByRole("tab", { name: /^Real-funded/ }));
    await waitFor(() => expect(search().get("env")).toBe("live"), SLOW);
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(3), SLOW);
    expect(cell(bodyRows(bindingsTable())[0]!, "Binding · Venue")).toContain("bnc_main@BINANCE");
    expect(stub.paths("/api/v1/execution/broker-bindings").some((c) => c.includes("environment=live"))).toBe(true);
    expect(screen.getByRole("tab", { name: /^Real-funded/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: /^Paper/ }));
    await waitFor(() => expect(search().get("env")).toBeNull(), SLOW);
  });

  it("keeps a suspended binding with no credential word distinct from the ok ones", async () => {
    stubFetch();
    mount("/deployments/accounts?env=sandbox");
    const rows = bodyRows(await loadedList());
    expect(cell(rows[0]!, "State")).toContain("Suspended");
    expect(cell(rows[0]!, "Credential")).toBe(DASH);
    expect(lcell(rows[0]!, "Credential")).toContain("no credential state");
    expect(rows[0]!.querySelector("td[data-l='Credential'] .exec-flag")).toBeNull();
  });

  it("pages by keyset: Load more appends, never repeats, and stops when the source does", async () => {
    stubFetch({ rewrite: (url) => { if (url.pathname.endsWith("/broker-bindings")) url.searchParams.set("limit", "2"); } });
    mount("/deployments/accounts?env=live");
    const table = await loadedList();
    expect(bodyRows(table)).toHaveLength(2);
    const more = screen.getByRole("button", { name: "Load more" });
    fireEvent.click(more);
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(3), SLOW);
    expect(bodyRows(bindingsTable()).map((r) => r.querySelector("td[data-l='Binding · Venue'] .exec-acct-name")?.textContent)).toEqual(["bnc_main@BINANCE", "bnc_sub@BINANCE", "okx_main@OKX"]);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("a failed next page keeps the rows and says so", async () => {
    let n = 0;
    stubFetch({
      rewrite: (url) => { if (url.pathname.endsWith("/broker-bindings")) url.searchParams.set("limit", "2"); },
      answer: (url) => {
        if (url.pathname.endsWith("/broker-bindings") && url.searchParams.has("after")) {
          n += 1;
          return { status: 503, body: { error: { code: "BINDINGS_UNAVAILABLE", message: "later" } } };
        }
        return null;
      },
    });
    mount("/deployments/accounts?env=live");
    await loadedList();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByRole("alert");
    expect(n).toBe(1);
    expect(screen.getByRole("alert").textContent).toContain("BINDINGS_UNAVAILABLE");
    expect(bodyRows(bindingsTable())).toHaveLength(2);
  });

  it("Issues only narrows the loaded rows and the count line says so", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    await loadedList();
    fireEvent.click(screen.getByRole("button", { name: /^Issues only/ }));
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(2), SLOW);
    expect(search().get("issues")).toBe("1");
    expect(screen.getByText(/2 with issues in the 3 loaded rows, 3 on the server/)).toBeTruthy();
    const credentials = bodyRows(bindingsTable()).map((r) => cell(r, "Credential"));
    expect(credentials).toHaveLength(2);
    expect(credentials[0]).toContain("Sync delayed");
    expect(credentials[1]).toContain("Expired");
  });

  it("the credential filter splits Synced from Needs attention", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    await loadedList();
    fireEvent.change(screen.getByLabelText("Credential"), { target: { value: "attention" } });
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(2), SLOW);
    fireEvent.change(screen.getByLabelText("Credential"), { target: { value: "ok" } });
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(1), SLOW);
    expect(search().get("credential")).toBe("ok");
  });

  // Whole-suite flake 2026-10-21 (DEBT-UXM07-032): a multi-step flow of SLOW waits; explicit per-test budget.
  it("search and venue go to the server; a miss is empty, with a way back", async () => {
    const stub = stubFetch();
    mount("/deployments/accounts?env=live");
    await loadedList();
    // The venue options are collected from the rows after they render; choosing before OKX is an option selects nothing.
    await waitFor(() => expect(within(screen.getByLabelText("Venue")).getByRole("option", { name: "OKX" })).toBeTruthy(), SLOW);
    fireEvent.change(screen.getByLabelText("Venue"), { target: { value: "OKX" } });
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(1), SLOW);
    expect(stub.paths("/api/v1/execution/broker-bindings").some((c) => c.includes("venue=OKX"))).toBe(true);
    fireEvent.change(screen.getByLabelText("Search binding or account"), { target: { value: "zzz" } });
    await waitFor(() => expect(search().get("q")).toBe("zzz"), SLOW);
    await screen.findByText("No bindings match these filters.", {}, SLOW);
    expect(screen.getAllByRole("button", { name: "Clear filters" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Clear all" })[0]!);
    await waitFor(() => expect(search().get("q")).toBeNull(), SLOW);
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(3), SLOW);
    expect(search().get("venue")).toBeNull();
  }, SLOW_TEST);

  it("an empty source is an empty set, said as a fact", async () => {
    stubFetch({
      answer: (url) => {
        if (!url.pathname.endsWith("/broker-bindings")) return null;
        const live = answerAccount("GET", url.pathname, new URLSearchParams({ environment: "live", search: "zzz" }))!;
        return { status: 200, body: live.body };
      },
    });
    mount("/deployments/accounts");
    await screen.findByText(/No bindings yet/);
  });

  it("an unavailable source is Unavailable with its code, not an empty table", async () => {
    stubFetch({ answer: (url) => (url.pathname.endsWith("/broker-bindings") ? { status: 503, body: { error: { code: "BINDINGS_UNAVAILABLE", message: "down" } } } : null) });
    mount("/deployments/accounts");
    await screen.findByText(/BINDINGS_UNAVAILABLE/);
    expect(screen.queryByRole("table", { name: "Bindings" })).toBeNull();
  });

  it("a body the reader refuses is unavailable, never an empty list", async () => {
    stubFetch({ answer: (url) => (url.pathname.endsWith("/broker-bindings") ? { status: 200, body: { schema_version: "something.else" } } : null) });
    mount("/deployments/accounts");
    await screen.findByText(/could not be read/i);
    expect(screen.queryByRole("table", { name: "Bindings" })).toBeNull();
  });

  it("links an account to its Account 360 and keeps the row click for the peek", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    const row = bodyRows(await loadedList())[0]!;
    const link = within(row).getByRole("link", { name: "acc_bnc_core" });
    expect(link.getAttribute("href")).toBe("/deployments/accounts/acc_bnc_core?from=accounts&env=live");
    fireEvent.click(link);
    expect(search().get("sel")).toBeNull();
  });

  it("cards at 660px and below: every cell carries its column label", async () => {
    stubFetch();
    const { container } = mount("/deployments/accounts");
    await loadedList();
    const labels = Array.from(container.querySelectorAll("tbody tr:first-child td")).map((td) => td.getAttribute("data-l"));
    expect(labels).toEqual(["Binding · Venue", "Account", "State", "Credential", "Physical equity", "Σ Virtual · Headroom", "Check", "Updated"]);
    expect(container.querySelector("table.exec-cards")).not.toBeNull();
  });

  it("caps DOM rows at 200 and says how many the server holds", async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      binding_id: `b${String(i).padStart(3, "0")}@BINANCE`, account_id: `a${i}`, venue: "BINANCE", state: "ACTIVE", credential_state: "SYNC_SYNCED", updated_at: "2026-10-17T09:00:00.000Z",
    }));
    stubFetch({
      answer: (url) => {
        if (!url.pathname.endsWith("/broker-bindings")) return null;
        const base = answerAccount("GET", url.pathname, new URLSearchParams({ environment: "live" }))!.body as { page: Record<string, unknown> };
        return { status: 200, body: { ...base, page: { ...base.page, rows: many, total_count: 5000, filtered_count: 5000, has_more: true, next_cursor: "more" } } };
      },
    });
    mount("/deployments/accounts");
    const table = await loadedList();
    expect(bodyRows(table)).toHaveLength(200);
    expect(screen.getByText(/Top 200 of 5000 bindings/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(screen.getByText(/Showing the first 200 rows/)).toBeTruthy();
  });
});

/* ═══ the binding peek ════════════════════════════════════════════════════ */

describe("binding peek (Binding Detail, merged)", () => {
  it("opens from a row, reads the binding, and keeps the broker reference out", async () => {
    stubFetch();
    const { container } = mount("/deployments/accounts?env=live");
    const row = bodyRows(await loadedList())[0]!;
    fireEvent.click(row);
    expect(search().get("sel")).toBe("bnc_main@BINANCE");
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByText("Capital invariant: Σ virtual ≤ physical");
    expect(within(drawer).getByText(/Withheld\. The portal never shows the broker account reference\./)).toBeTruthy();
    expect(within(drawer).getByText("Live binance usdm")).toBeTruthy();
    const invariant = await within(drawer).findByRole("table", { name: "Capital invariant by currency" });
    expect(within(invariant).getAllByRole("row")).toHaveLength(3);
    expect(within(invariant).getAllByText("Within physical")).toHaveLength(2);
    expect(container.textContent).not.toMatch(/external_|external_account_ref/);
    expect(document.body.textContent).not.toMatch(/external_1|external_okx/);
  });

  it("says a partial population is partial: 2 of 3 sleeves", async () => {
    stubFetch();
    mount("/deployments/accounts?sel=bnc_main%40BINANCE");
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByText(/Covering 2 of 3 sleeves/);
    expect(within(drawer).getByText(/part of the binding, not its total/)).toBeTruthy();
    expect(within(drawer).getByText(/published no aggregate verdict/)).toBeTruthy();
  });

  it("marks a negative published headroom Exceeded and the bad credential Expired", async () => {
    stubFetch();
    mount("/deployments/accounts?sel=okx_main%40OKX");
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByText("Exceeded");
    expect(within(drawer).getAllByText("Expired").length).toBeGreaterThan(0);
  });

  it("opens a binding that is not on the loaded page by reading it", async () => {
    stubFetch();
    mount("/deployments/accounts?sel=pap_sim%40BINANCE");
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByText(/BINANCE · acc_pap_sim/);
    expect(within(drawer).getAllByText("Synced").length).toBeGreaterThan(0);
  });

  it("the V1 ?binding= deep link opens the peek once, and closing it keeps it closed", async () => {
    stubFetch();
    mount("/deployments/accounts?binding=bnc_sub%40BINANCE", { binding: "bnc_sub@BINANCE" });
    await screen.findByRole("complementary");
    expect(search().get("sel")).toBe("bnc_sub@BINANCE");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull(), SLOW);
    expect(search().get("sel")).toBeNull();
  });

  it("an unknown binding is a reason, not a blank drawer", async () => {
    stubFetch();
    mount("/deployments/accounts?sel=nope%40X");
    const drawer = await screen.findByRole("complementary");
    expect((await within(drawer).findAllByText(/BINDING_NOT_FOUND/)).length).toBeGreaterThan(0);
  });

  it("offers Open account and the physical-binding view; Rotate credential is off with its reason", async () => {
    stubFetch();
    mount("/deployments/accounts?sel=bnc_main%40BINANCE");
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByRole("link", { name: "Open account" });
    expect(within(drawer).getByRole("link", { name: "Open account" }).getAttribute("href")).toBe("/deployments/accounts/acc_bnc_core?from=accounts");
    expect(within(drawer).getByRole("link", { name: "Physical binding" }).getAttribute("href")).toBe("/deployments/accounts/acc_bnc_core?view=physical&from=accounts");
    const rotate = within(drawer).getByRole("button", { name: "Rotate credential" }) as HTMLButtonElement;
    expect(rotate.disabled).toBe(true);
    expect(drawer.textContent).toContain("Not allowed. Your access does not include managing accounts.");
    expect(rotate.getAttribute("aria-describedby")).toBeTruthy();
  });

  it("the old management token no longer exists: holding it changes nothing (the control is off for everyone, with the same reason)", async () => {
    stubFetch();
    mount("/deployments/accounts?sel=bnc_main%40BINANCE", { capabilities: new Set([...MANAGER, "execution.accounts.manage"]) });
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByRole("link", { name: "Open account" });
    expect((within(drawer).getByRole("button", { name: "Rotate credential" }) as HTMLButtonElement).disabled).toBe(true);
    expect(drawer.textContent).toContain("Not allowed. Your access does not include managing accounts.");
    expect(drawer.textContent).not.toContain("Not published");
  });

  it("when the Portal published the typed absence, the reason is 'Not offered in the portal yet', for a holder of every read too", async () => {
    stubFetch({ answer: contextAnswer() });
    mount("/deployments/accounts?sel=bnc_main%40BINANCE", { capabilities: new Set([...MANAGER, "execution.accounts.manage", "governance.r2.decide"]) });
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByRole("link", { name: "Open account" });
    await waitFor(() => expect(drawer.textContent).toContain("Not offered in the portal yet"), SLOW);
    const rotate = within(drawer).getByRole("button", { name: "Rotate credential" }) as HTMLButtonElement;
    expect(rotate.disabled).toBe(true);
    expect(document.getElementById(rotate.getAttribute("aria-describedby")!)?.textContent).toContain("Not offered in the portal yet");
    expect(drawer.textContent).not.toContain("Your access does not include managing accounts");
    // A refusal that holds for everyone is not "go and ask for access": no My access link goes with it.
    expect(within(drawer).queryByRole("link", { name: "My access" })).toBeNull();
  });

  it("a context read that failed, or whose ceiling has passed, leaves the control's earlier reason (and still off)", async () => {
    stubFetch({ answer: (url) => (url.pathname === CONTEXT_PATH ? { status: 503, body: { error: { code: "ACCESS_UNAVAILABLE", message: "x" } } } : null) });
    mount("/deployments/accounts?sel=bnc_main%40BINANCE");
    const drawer = await screen.findByRole("complementary");
    await within(drawer).findByRole("link", { name: "Open account" });
    expect(drawer.textContent).toContain("Not allowed. Your access does not include managing accounts.");
    cleanup();
    stubFetch({ answer: contextAnswer({ observed_at_ms: 1, valid_until_ms: 2 }) });
    mount("/deployments/accounts?sel=bnc_main%40BINANCE");
    const later = await screen.findByRole("complementary");
    await within(later).findByRole("link", { name: "Open account" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(later.textContent).toContain("Not allowed. Your access does not include managing accounts.");
    expect((within(later).getByRole("button", { name: "Rotate credential" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the context is asked once per drawer, with no query and no polling", async () => {
    const stub = stubFetch({ answer: contextAnswer() });
    mount("/deployments/accounts?sel=bnc_main%40BINANCE");
    const drawer = await screen.findByRole("complementary");
    await waitFor(() => expect(drawer.textContent).toContain("Not offered in the portal yet"), SLOW);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(stub.paths(CONTEXT_PATH)).toEqual([CONTEXT_PATH]);
  });

  it("keyboard: Enter on a row opens the peek, Escape closes it", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    const row = bodyRows(await loadedList())[1]!;
    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    await screen.findByRole("complementary");
    expect(search().get("sel")).toBe("bnc_sub@BINANCE");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull(), SLOW);
  });
});

/* ═══ roles ═══════════════════════════════════════════════════════════════ */

describe("roles through holds()", () => {
  it.each([
    ["manager", true],
    ["operator", true],
    ["researcher", false],
    ["reviewer", false],
  ] as const)("%s may open Accounts: %s", async (preset, allowed) => {
    stubFetch();
    signIn(V2_ROLE_PRESETS[preset]);
    mount("/deployments/accounts");
    if (allowed) {
      await loadedList();
      expect(screen.queryByText("You can't open this page")).toBeNull();
    } else {
      await screen.findByText("You can't open this page");
      expect(screen.getByRole("heading", { level: 1, name: "Accounts" })).toBeTruthy();
      expect(screen.getByText("Your access does not include Accounts.")).toBeTruthy();
      expect(screen.getByRole("link", { name: "See what you can access" }).getAttribute("href")).toContain("/administration/profile-access");
      expect(screen.queryByRole("table", { name: "Bindings" })).toBeNull();
    }
  });

  it("a denied session makes no read at all", async () => {
    const stub = stubFetch();
    signIn(V2_ROLE_PRESETS.researcher);
    mount("/deployments/accounts/acc_bnc_core", { accountId: "acc_bnc_core" });
    await screen.findByText("You can't open this page");
    expect(screen.getByRole("heading", { level: 1, name: "Account 360" })).toBeTruthy();
    expect(stub.calls).toEqual([]);
  });

  it("access still loading is a skeleton; access unreadable is not a denial", async () => {
    stubFetch();
    session.current = { principal: null, access: { kind: "loading" } };
    mount("/deployments/accounts");
    expect(screen.getByRole("status", { name: "Reading your access" })).toBeTruthy();
    cleanup();
    session.current = { principal: null, access: { kind: "unavailable", requestId: null } };
    mount("/deployments/accounts");
    expect(screen.getByText(/This is not a denial/)).toBeTruthy();
    expect(screen.queryByText("You can't open this page")).toBeNull();
  });

  it("the owner anchor opens Accounts although the session list holds no menu token (the projection says HIDDEN for an owner)", async () => {
    stubFetch();
    session.current = {
      principal: null,
      access: { kind: "ready", access: { userId: "u1", isOwner: true, ownerState: "OWNER", capabilities: ["governance.r1.read"] } },
    };
    mount("/deployments/accounts");
    await loadedList();
    expect(screen.queryByText("You can't open this page")).toBeNull();
  });

  it("a non-owner with no menu token is still denied, owner-looking capability names notwithstanding", async () => {
    stubFetch();
    session.current = {
      principal: null,
      access: { kind: "ready", access: { userId: "u1", isOwner: false, ownerState: "NOT_OWNER", capabilities: ["governance.r1.read", "administration.profile_access.manage"] } },
    };
    mount("/deployments/accounts");
    await screen.findByText("You can't open this page");
  });

  it("a non-owner whose live self-navigation row is ENTERABLE opens Accounts through the shell's set", async () => {
    stubFetch();
    session.current = {
      principal: null,
      access: { kind: "ready", access: { userId: "u1", isOwner: false, ownerState: "NOT_OWNER", capabilities: [] } },
    };
    mount("/deployments/accounts", { shell: new Set(["nav:EXECUTION_ACCOUNTS_BINDINGS"]) });
    await loadedList();
  });

  it("a caller may hand the capabilities in (tests, embedding pages)", async () => {
    stubFetch();
    session.current = { principal: null, access: { kind: "unavailable", requestId: null } };
    mount("/deployments/accounts", { capabilities: MANAGER });
    await loadedList();
  });
});

/* ═══ Account 360 ═════════════════════════════════════════════════════════ */

const account = (id: string, query = "") => mount(`/deployments/accounts/${id}${query}`, { accountId: id });
const loaded360 = async (title: string | RegExp = "Binance-02 sleeve") => screen.findByRole("heading", { level: 1, name: title }, SLOW);

describe("Account 360: the shared sleeve", () => {
  it("names the sleeve, the portfolio and the domain", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    expect(screen.getByText("pf_core · USDT · Real-funded")).toBeTruthy();
    expect(screen.getByRole("link", { name: "← Accounts" }).getAttribute("href")).toBe("/deployments/accounts");
  });

  it("says it is shared, stale and 14 minutes old, from two published instants", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    expect(screen.getByText(/Shared account · 3 sleeves.*\. Native figures are not sleeve capital\./)).toBeTruthy();
    expect(screen.getByText("Stale 14 min")).toBeTruthy();
    expect(screen.getByText("As of 22 Aug 09:56Z")).toBeTruthy();
    expect(screen.getByText("Broker sync: Synced")).toBeTruthy();
  });

  it("keeps the three authorities apart: PM capital lists the published allocation and says budget, gross and long/short are not published; native custody headlines the wallet balance", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const strip = screen.getByRole("group", { name: "Authorities" });
    const terms = within(strip).getAllByRole("term").map((t) => t.textContent);
    expect(terms).toEqual(["Internal ledger · this sleeve", "Native custody · whole account", "PM capital · this sleeve"]);
    expect(strip.textContent).toContain("88,200.00");
    // Native custody: the headline is the wallet balance (not published); the published buying power sits under it, named as such.
    const native = within(strip).getByText("Native custody · whole account").nextElementSibling as HTMLElement;
    expect(native.querySelector(".exec-blk-kpi-value")?.textContent).toContain(DASH);
    expect(native.querySelector(".exec-blk-kpi-value")?.textContent).not.toContain("301,100.00");
    expect(native.textContent).toContain("Buying power: 301,100.00");
    expect(native.textContent).toContain("Native equity:");
    // PM capital: the allocation row the read publishes (portfolio_allocations.allocated_capital), not summed; the rest typed absences.
    const pm = within(strip).getByText("PM capital · this sleeve").nextElementSibling as HTMLElement;
    expect(pm.textContent).toContain("Budget used / approved");
    expect(seen(pm.querySelector(".exec-blk-kpi-value"))).toContain("Not published");
    expect(pm.textContent).toContain("Allocated · dep_btc_live: 80,000.00");
    expect(seen(pm)).toContain("Gross exposure:");
    expect(seen(pm)).toContain("Not published");
    expect(seen(pm)).toContain("Long / Short:");
    // "Shared by 3 sleeves" is the banner's, once; the strip does not repeat it.
    expect(strip.textContent).not.toContain("Shared by 3 sleeves");
  });

  it("SIMULATED lane (FIXTURE_LAB): wallet balance, native equity, budget, exposure, names and a drawdown series fill the tiles through the same readers", async () => {
    stubFetch({
      answer: (url) => {
        const answer = answerAccount("GET", url.pathname, url.searchParams);
        return answer === null ? null : simulate("GET", url.pathname.replace(/^\/api\/v1\/execution/, ""), url.searchParams, answer);
      },
    });
    account("acc_bnc_core");
    await loaded360();
    const strip = screen.getByRole("group", { name: "Authorities" });
    const native = within(strip).getByText("Native custody · whole account").nextElementSibling as HTMLElement;
    expect(native.querySelector(".exec-blk-kpi-value")?.textContent).toContain("412,880.25");
    expect(native.textContent).toContain("Native equity: 414,010.40");
    expect(native.textContent).toContain("Buying power: 301,100.00");
    const pm = within(strip).getByText("PM capital · this sleeve").nextElementSibling as HTMLElement;
    expect(pm.querySelector(".exec-blk-kpi-value")?.textContent).toContain("80,000.00 / 100,000.00");
    expect(pm.textContent).toContain("Gross exposure: 96,400.00");
    expect(pm.textContent).toContain("Long / Short: 61,300.00 / 35,100.00");
    expect(pm.textContent).toContain("Allocated · BTC Trend live: 80,000.00");
    expect(pm.textContent).not.toContain("Not published");
    expect(screen.getByRole("link", { name: "Core" })).toBeTruthy();
    const panel = (await screen.findByRole("heading", { name: "Drawdown" }, SLOW)).closest("section") as HTMLElement;
    await waitFor(() => expect(within(panel).getByRole("img", { name: /Account drawdown/ }).className).not.toContain("exec-c2-na"), SLOW);
  });

  it("PM capital with no allocation row says so for the allocation only; it does not print a zero", async () => {
    stubFetch();
    account("acc_pap_sim");
    const strip = await screen.findByRole("group", { name: "Authorities" }, SLOW);
    const pm = within(strip).getByText("PM capital · this sleeve").nextElementSibling as HTMLElement;
    expect(pm.textContent).toContain("Allocated: Not available");
    expect(pm.textContent).not.toMatch(/Allocated[^:]*: 0/);
  });

  it("shows the display names the read publishes instead of raw ids, and the id where it publishes none", async () => {
    stubFetch({
      answer: (url) => {
        const answer = answerAccount("GET", url.pathname, url.searchParams);
        if (answer === null || !url.pathname.endsWith("/resources/accounts/acc_bnc_core")) return answer;
        const body = JSON.parse(JSON.stringify(answer.body)) as { data: Record<string, Record<string, unknown>[]> };
        for (const row of body.data.deployments ?? []) row.portfolio_name = "Core";
        for (const row of body.data.portfolio_allocations ?? []) { row.deployment_name = "BTC Trend live"; row.portfolio_name = "Core"; }
        return { status: answer.status, body };
      },
    });
    account("acc_bnc_core");
    await loaded360();
    const strip = screen.getByRole("group", { name: "Authorities" });
    expect(strip.textContent).toContain("Allocated · BTC Trend live: 80,000.00");
    expect(strip.textContent).not.toContain("dep_btc_live");
    expect(screen.getByRole("link", { name: "Core" })).toBeTruthy();
  });

  it("the Drawdown sub-panel reads the route's drawdown metric; a payload that echoes another metric is a typed absence, never the equity series", async () => {
    const stub = stubFetch();
    account("acc_bnc_core");
    await loaded360();
    await screen.findByRole("img", { name: /Account drawdown/ }, SLOW);
    expect(stub.paths("/api/v1/execution/views/equity-chart").some((call) => call.includes("metric=drawdown"))).toBe(true);
    cleanup();
    stubFetch({
      answer: (url) => {
        const answer = answerAccount("GET", url.pathname, url.searchParams);
        if (answer === null || url.pathname !== "/views/equity-chart" || url.searchParams.get("metric") !== "drawdown") return answer;
        return { status: answer.status, body: { ...(answer.body as Record<string, unknown>), metric: "equity" } };
      },
    });
    account("acc_bnc_core");
    await loaded360();
    const panel = (await screen.findByRole("heading", { name: "Drawdown" }, SLOW)).closest("section") as HTMLElement;
    await waitFor(() => expect(panel.textContent).toContain("Not available"), SLOW);
    expect(within(panel).getByRole("img", { name: /Account drawdown/ }).className).toContain("exec-c2-na");
  });

  it("the sleeves table never attributes native balance to a sleeve: the attribution column is a typed Not available / No source, and not totalled", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const table = screen.getByRole("table", { name: "Sleeves on this binding" });
    const rows = bodyRows(table);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => cell(r, "Internal balance"))).toEqual(["88,200.00 USDT", "61,400.00 USDT", "47,900.00 USDT"]);
    for (const row of rows) expect(cell(row, "Native attribution"), "no sleeve gets a native figure").toBe("Not availableNo source");
    expect(within(table.closest("section")!).getByText(/Not totalled: native balance is not split among sleeves/)).toBeTruthy();
    expect(within(rows[1]!).getByRole("link", { name: "Binance-02b sleeve" }).getAttribute("href")).toBe("/deployments/accounts/acc_bnc_sat");
    expect(within(rows[0]!).queryByRole("link")).toBeNull();
  });

  it("margin is exact; margin ratio is Not published; coverage is the source's verdict", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const margin = screen.getByRole("region", { name: "Margin" });
    expect(margin.textContent).toContain("4,100.00");
    expect(margin.textContent).toContain("2,050.00");
    expect(seen(margin)).toContain("Not published");
    expect(margin.textContent).toContain("Covered");
    expect(margin.textContent).toContain("Cross margin");
  });

  it("draws the equity series with its gap and never draws a second currency into it", async () => {
    const stub = stubFetch();
    account("acc_bnc_core");
    await loaded360();
    await screen.findByRole("img", { name: /Account equity/ });
    expect(screen.getByRole("button", { name: "Expand Account equity" })).toBeTruthy();
    expect(stub.paths("/api/v1/execution/views/equity-chart")[0]).toContain("subject_id=acc_bnc_core");
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "USDC" } });
    await waitFor(() => expect(search().get("ccy")).toBe("USDC"), SLOW);
    await screen.findByText(/No series is published for this currency/);
  });

  it("a second currency changes the ledger KPI and the sleeves, and nothing is added across them", async () => {
    stubFetch();
    account("acc_bnc_core", "?ccy=USDC");
    await loaded360();
    const strip = screen.getByRole("group", { name: "Authorities" });
    expect(strip.textContent).toContain("5,000.00");
    expect(strip.textContent).not.toContain("88,200.00");
    const rows = bodyRows(screen.getByRole("table", { name: "Sleeves on this binding" }));
    expect(cell(rows[1]!, "Internal balance")).toContain(DASH);
  });

  it("a sleeve view and a physical view are one route: view=physical swaps the sleeve for the binding", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    expect(screen.getByRole("heading", { level: 3, name: "Logical sleeve" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Physical binding" }));
    await waitFor(() => expect(search().get("view")).toBe("physical"), SLOW);
    await screen.findByRole("heading", { level: 1, name: "Binance account" });
    expect(screen.getByText("3 sleeves · 1 physical binding")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 3, name: "Logical sleeve" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sleeve" }));
    await waitFor(() => expect(search().get("view")).toBeNull(), SLOW);
  });
});

describe("Account 360: the physical binding view", () => {
  it("shows the binding's facts, its credential state word and the capital invariant; the broker reference is withheld", async () => {
    stubFetch();
    const { container } = account("acc_bnc_core", "?view=physical");
    await screen.findByRole("heading", { level: 1, name: "Binance account" });
    const panel = await screen.findByRole("region", { name: "Physical binding" });
    await within(panel).findByText("LIVE_BINANCE_USDM");
    expect(panel.textContent).toContain("bnc_main@BINANCE");
    expect(panel.textContent).toContain("Withheld");
    expect(whyText(within(panel).getByText("Withheld"))).toBe("Withheld. The portal never shows the broker account reference.");
    expect(panel.textContent).toContain("Not published");
    expect(panel.textContent).toContain("Not published");
    expect(panel.textContent).toContain("Real-funded");
    expect(within(panel).getAllByText("Synced").length).toBeGreaterThan(0);
    const invariant = await screen.findByRole("region", { name: "Capital invariant: Σ virtual ≤ physical" });
    await within(invariant).findByRole("table", { name: "Capital invariant by currency" });
    expect(invariant.textContent).toContain("Covering 2 of 3 sleeves");
    expect(document.body.textContent).not.toMatch(/external_/);
    expect(container.textContent).not.toMatch(/N\/A/);
  });

  it("only the native custody authority is shown, and every binding action is off with its reason", async () => {
    stubFetch();
    account("acc_bnc_core", "?view=physical");
    await screen.findByRole("heading", { level: 1, name: "Binance account" });
    const strip = screen.getByRole("group", { name: "Authorities" });
    expect(within(strip).getAllByRole("term").map((t) => t.textContent)).toEqual(["Native custody · whole account"]);
    for (const [name, reason] of [
      ["Rotate credential", "Not allowed. Your access does not include managing accounts."],
      ["Sync now", "Not published"],
      ["Dry-run reconcile", "Not published"],
    ] as const) {
      const button = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toContain(reason);
    }
  });

  it("with the Portal's typed absence published, Rotate credential reads 'Not offered in the portal yet' (still off, the others unchanged)", async () => {
    stubFetch({ answer: contextAnswer() });
    account("acc_bnc_core", "?view=physical");
    await screen.findByRole("heading", { level: 1, name: "Binance account" });
    await waitFor(() => {
      const rotate = screen.getByRole("button", { name: "Rotate credential" }) as HTMLButtonElement;
      expect(document.getElementById(rotate.getAttribute("aria-describedby")!)?.textContent).toContain("Not offered in the portal yet");
    });
    expect((screen.getByRole("button", { name: "Rotate credential" }) as HTMLButtonElement).disabled).toBe(true);
    const sync = screen.getByRole("button", { name: "Sync now" }) as HTMLButtonElement;
    expect(document.getElementById(sync.getAttribute("aria-describedby")!)?.textContent).toContain("Not published");
  });

  it("a bad credential is its own alarm, an expired word on the physical panel and a banner above everything", async () => {
    stubFetch();
    account("acc_okx_main");
    await loaded360("OKX main");
    // The binding is also over its physical equity in the double, which is a second, separate alert.
    const banner = (await screen.findAllByRole("alert")).find((node) => /needs attention/.test(node.textContent ?? ""))!;
    expect(banner.textContent).toContain("needs attention (EXPIRED)");
    expect(banner.querySelector(".exec-flag")?.getAttribute("data-k")).toBe("attention");
  });

  it("a stale credential is a different banner from a bad one", async () => {
    stubFetch();
    account("acc_bnc_sub");
    await loaded360("Binance sub account");
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Broker sync for this binding is delayed (SYNC_STALE)");
    expect(banner.querySelector(".exec-flag")?.getAttribute("data-k")).toBe("stale");
  });

  it("an ok credential raises no alarm", async () => {
    stubFetch();
    account("acc_pap_sim");
    await loaded360("Paper simulator");
    await waitFor(() => expect(screen.getByText("Paper")).toBeTruthy(), SLOW);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Account 360: states", () => {
  it("loading, then the body", async () => {
    stubFetch();
    account("acc_bnc_core");
    expect(screen.getByRole("heading", { level: 1, name: "acc_bnc_core" })).toBeTruthy();
    await loaded360();
  });

  it("an unavailable resource is Unavailable with the code and a way to try again; never a blank page", async () => {
    stubFetch();
    account("acc_err");
    await screen.findByText(/ACCOUNT_RESOURCE_UNAVAILABLE/);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("an unknown account is a reason, not a blank page", async () => {
    stubFetch();
    account("acc_nowhere");
    await screen.findByText(/ACCOUNT_NOT_FOUND/);
  });

  it("an empty resource is Nothing to show, said once", async () => {
    stubFetch();
    account("acc_tn_bnc");
    await screen.findByText("The account resource published no rows for this account.");
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("a partial resource keeps its body under a Partial line, and names the gap without leaking raw machine codes", async () => {
    stubFetch();
    account("acc_okx_main");
    await loaded360("OKX main");
    await screen.findByText(/Source status:/);
    expect(document.querySelector(".exec-acct-note[data-code*='BROKER_SYNC_UNAVAILABLE']")).not.toBeNull();
    expect(document.querySelector(".exec-acct-note")?.textContent).not.toMatch(/^Source reasons:/);
    expect(document.body.textContent).not.toMatch(/\bEDS0[47]_[A-Z0-9_]+\b/);
    expect(whyText(screen.getByText("No data: Broker sync").parentElement)).toContain("Broker sync: broker sync unavailable");
    expect(screen.getByRole("tablist", { name: "Account sections" })).toBeTruthy();
    expect(screen.getByText("Broker sync \u2014")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Authorities" }).textContent).toContain("Not available");
  });

  it("a stale resource keeps its body under a Stale line", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    expect(document.querySelector(".exec-blk-boundary[data-status='stale']")).not.toBeNull();
    expect(document.querySelector(".exec-blk-demoted")).not.toBeNull();
  });

  it("a failed refresh keeps the last good read and says why", async () => {
    let fail = false;
    stubFetch({ answer: (url) => (fail && url.pathname.endsWith("/resources/accounts/acc_bnc_sub") ? { status: 503, body: { error: { code: "ACCOUNT_RESOURCE_UNAVAILABLE", message: "x" } } } : null) });
    account("acc_bnc_sub");
    await loaded360("Binance sub account");
    fail = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(whyText((await screen.findByText("Showing the last good read")).parentElement)).toMatch(/The last refresh failed \(ACCOUNT_RESOURCE_UNAVAILABLE/);
    expect(screen.getByRole("heading", { level: 1, name: "Binance sub account" })).toBeTruthy();
  });

  it("a margin source gap is said in plain language, and the margin cells are Not available", async () => {
    stubFetch();
    account("acc_bnc_sub");
    await loaded360("Binance sub account");
    expect(whyText(screen.getByText("No data: Margin").parentElement)).toContain("Margin: margin source gap");
    const margin = screen.getByRole("region", { name: "Margin" });
    expect(margin.textContent).toContain("Initial margin\u2014");
    expect(margin.textContent).toContain("Maintenance\u2014");
    // B-A3 (d): the card's figure is the account's margin headroom, not the list's capital headroom: it says which.
    expect(margin.textContent).toContain("Margin headroom");
    expect(margin.textContent).not.toMatch(/(^|[^n] )Headroom/);
  });
});

describe("Account 360: tabs", () => {
  const openTab = async (name: string) => {
    fireEvent.click(screen.getByRole("tab", { name }));
    return screen.findByRole("tabpanel");
  };

  it("a tablist with the six sections; Overview is the default and stays out of the URL", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const tabs = within(screen.getByRole("tablist", { name: "Account sections" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Overview", "Positions", "Allocations", "Fees & funding", "Reconciliation", "Activity"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(search().get("tab")).toBeNull();
    await openTab("Reconciliation");
    expect(search().get("tab")).toBe("rec");
  });

  it("arrow keys move between tabs", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const first = screen.getByRole("tab", { name: "Overview" });
    first.focus();
    fireEvent.keyDown(screen.getByRole("tablist", { name: "Account sections" }), { key: "ArrowRight" });
    await waitFor(() => expect(search().get("tab")).toBe("pos"), SLOW);
    expect(screen.getByRole("tab", { name: "Positions" }).getAttribute("aria-selected")).toBe("true");
  });

  it("an unknown tab is explained and falls back to Overview; the sentence survives the URL being made canonical (M1)", async () => {
    stubFetch();
    account("acc_bnc_core", "?tab=risk");
    await loaded360();
    await screen.findByText('Tab "risk" is not available. Showing Overview.');
    await waitFor(() => expect(search().get("tab")).toBeNull(), SLOW);
    // after the rewrite, and after further renders, the notice is still there
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.getByText('Tab "risk" is not available. Showing Overview.')).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Physical binding" }));
    await waitFor(() => expect(search().get("view")).toBe("physical"), SLOW);
    expect(screen.getByText('Tab "risk" is not available. Showing Overview.')).toBeTruthy();
  });

  it("picking a tab clears the unknown-tab sentence", async () => {
    stubFetch();
    account("acc_bnc_core", "?tab=risk");
    await loaded360();
    await screen.findByText('Tab "risk" is not available. Showing Overview.');
    await waitFor(() => expect(search().has("tab")).toBe(false), SLOW);
    fireEvent.click(screen.getByRole("tab", { name: "Positions" }));
    await waitFor(() => expect(search().get("tab")).toBe("pos"), SLOW);
    expect(screen.queryByText('Tab "risk" is not available. Showing Overview.')).toBeNull();
  });

  it("Positions: as published, with long, short and gross totals named once as not available (A360-1)", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Positions");
    const table = within(panel).getByRole("table", { name: "Positions of this sleeve" });
    const rows = bodyRows(table);
    expect(rows.map((r) => [cell(r, "Symbol"), cell(r, "Side"), cell(r, "Notional")])).toEqual([
      ["BTCUSDT", "LONG", "61,300.00 USDT"],
      ["ETHUSDT", "SHORT", "35,100.00 USDT"],
    ]);
    expect(cell(rows[1]!, "Unrealized PnL")).toContain("120.50");
    const gap = within(panel).getByTestId("not-available-line");
    expect(gap.textContent).toContain("No data: Long, short and gross notional");
    expect(whyText(gap)).not.toContain("A360-1");
    fireEvent.click(within(panel).getByRole("button", { name: "Whole account" }));
    const sleeves = panel.querySelector(".exec-acct-pad .exec-acct-na")!;
    expect(sleeves.textContent).toBe("Not available");
    expect(whyText(sleeves)).toBe("No source attributes native positions to sleeves");
    expect(within(panel).queryByRole("table")).toBeNull();
  });

  /** The Manager dataset the Allocations tab reads (ACCOUNT surface), from the Fleet's own dataset double; every row sits on `acc_bnc_core`. */
  const datasetStub = (population: DoubleAlpha[]) => {
    const state = newDatasetDouble({ live: population });
    state.mutate = (body) => {
      for (const row of body.items) for (const child of row.children) child.account_id = "acc_bnc_core";
    };
    const answer = (url: URL) => {
      const path = url.pathname.replace(/^\/api\/v1\/execution/, "");
      if (surfaceOfPath(path) === null) return null;
      state.calls.push({ path, query: url.searchParams, filters: null, sort: null, window: null });
      return datasetAnswer(path, url.searchParams, state);
    };
    return { state, answer };
  };

  it("Allocations (WP-3): the Alpha Fleet table filtered to this account by the server, with the Fleet's columns, a link to Alpha 360 and no claim on native balance", async () => {
    const { state, answer } = datasetStub([
      { id: "btc_trend", name: "btc_trend", owner: "asmith", health: "READY", stages: ["LIVE"], portfolio: "pf_core", version: "v3" },
      { id: "eth_mean", name: "eth_mean", owner: "asmith", health: "ATTENTION", stages: ["CANARY"], portfolio: "pf_core", version: "v1" },
    ]);
    stubFetch({ answer });
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Allocations");
    const table = await within(panel).findByRole("table", { name: "Alphas on account acc_bnc_core" }, SLOW);
    const heads = [...table.querySelectorAll("th")].map((th) => th.textContent?.replace(/[↑↓\d]+$/, "").trim());
    expect(heads).toEqual(DATASET_COLUMNS.filter((column) => !column.optional && column.key !== "select").map((column) => (column.key === "equity" ? "Equity 30D" : column.label)));
    const rows = bodyRows(table);
    expect(rows).toHaveLength(2);
    const btc = rows.find((row) => cell(row, "Alpha").startsWith("btc_trend"))!;
    expect(within(btc).getByRole("link", { name: "btc_trend" }).getAttribute("href")).toBe("/deployments/alphas/btc_trend");
    expect(cell(btc, "Portfolio")).toContain("pf_core");
    expect(within(panel).getByText("No claim on the native balance").getAttribute("title")).toBe("Logical allocations are no claim on the native balance.");
    // The scope is the server's: the ACCOUNT route of this account, one environment (the account's own), no client filter.
    const ask = state.calls.filter((call) => call.query.get("limit") !== "1").pop()!;
    expect(ask.path).toBe("/manager/accounts/acc_bnc_core/overview");
    expect(ask.query.get("environment")).toBe("live");
    expect(ask.query.has("filters")).toBe(false);
    expect(ask.query.has("window")).toBe(false);
  });

  it("Allocations (WP-3): an account the dataset holds no alpha for says so, and a refused dataset read is its own state", async () => {
    const empty = datasetStub([]);
    stubFetch({ answer: empty.answer });
    account("acc_bnc_core");
    await loaded360();
    let panel = await openTab("Allocations");
    await waitFor(() => expect(panel.textContent).toContain("The Manager dataset holds no alpha on this account in this environment."), SLOW);
    cleanup();
    const refused = datasetStub([]);
    refused.state.variant = "status:503";
    stubFetch({ answer: refused.answer });
    account("acc_bnc_core");
    await loaded360();
    panel = await openTab("Allocations");
    await waitFor(() => expect(panel.textContent).toMatch(/unavailable|503|could not/i), SLOW);
    expect(within(panel).queryByRole("table", { name: "Alphas on account acc_bnc_core" })).toBeNull();
    expect(within(panel).queryByRole("table", { name: "Allocations on this account" })).toBeNull();
  });

  it("Fees & funding: windowed figures are one 'Not available' line (FE-025); current ones are labelled current", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Fees & funding");
    const gap = within(panel).getByTestId("not-available-line");
    expect(gap.textContent).toContain("No data: Fees, funding and borrow over a window");
    expect(whyText(gap)).toContain("publishes no window total");
    expect(panel.textContent).toContain("Fees, current");
    expect(panel.textContent).toContain("388.20");
    expect(panel.textContent).toContain("224.20");
    expect(within(panel).getByRole("heading", { name: "Current" }).getAttribute("title")).toContain("Not a window");
  });

  it("Reconciliation: the Triad on a shared binding says Not computed · SHARED_BINDING and never a zero difference", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Reconciliation");
    const triad = within(panel).getByRole("group", { name: "Reconciliation" });
    expect(within(triad).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Internal", "Broker", "Difference"]);
    expect(triad.textContent).toContain("Not computed");
    expect(triad.textContent).not.toContain("SHARED_BINDING");
    expect(whyText(within(triad).getAllByText("Not computed")[0]!)).toBe("SHARED_BINDING");
    const difference = triad.querySelector("[data-col='difference']")!;
    expect(difference.textContent).not.toMatch(/\b0(\.00)?\b/);
    expect(triad.querySelector("[data-col='internal']")!.textContent).toContain("80,000.00");
    expect(panel.textContent).toContain("Shared binding: the balance difference is not computed.");
    expect(panel.textContent).toContain("No verdict");
  });

  it("Reconciliation: where scopes match, the difference is the source's own", async () => {
    stubFetch();
    account("acc_bnc_sub");
    await loaded360("Binance sub account");
    const panel = await openTab("Reconciliation");
    const difference = within(panel).getByRole("group", { name: "Reconciliation" }).querySelector("[data-col='difference']")!;
    expect(difference.textContent).toContain("0.20");
    expect(panel.textContent).toContain("Differs");
  });

  it("Reconciliation: sync history newest first, a row without a time says so, and the cap is stated", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Reconciliation");
    const table = within(panel).getByRole("table", { name: "Sync history" });
    const rows = bodyRows(table);
    expect(rows).toHaveLength(7);
    expect(cell(rows[0]!, "When (UTC)")).toContain("22 Aug 09:56Z");
    // The reason is a disclosure on the cell, not a title and not hidden text: open it and read it.
    const noTime = rows.map((r) => r.querySelector("td[data-l='When (UTC)'] .exec-acct-na")).find((n) => n !== null && n !== undefined);
    expect(noTime).toBeTruthy();
    expect(noTime!.textContent).toContain("Not available");
    expect(whyText(noTime!)).toBe("Time not published");
    expect(rows.some((r) => cell(r, "When (UTC)").includes("Time not published"))).toBe(false);
    const results = rows.map((r) => r.querySelector("td[data-l='Result'] .exec-flag")?.getAttribute("data-k"));
    expect(results).toContain("stale");
    expect(results).toContain("rejected");
    expect(results).toContain("pending");
  });

  it("Activity: orders in the source's order, then fills; actor and receipt are Not published", async () => {
    const stub = stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Activity");
    const table = await within(panel).findByRole("table", { name: "Events for acc_bnc_core" });
    expect(bodyRows(table).map((r) => cell(r, "Target"))).toEqual(["BTCUSDT", "ETHUSDT", "BTCUSDT"]);
    expect(bodyRows(table).map((r) => r.querySelector("td[data-l='Kind'] .exec-flag")?.getAttribute("data-k"))).toEqual(["applied", "pending", "rejected"]);
    expect(panel.textContent).toContain("Not published");
    expect(panel.textContent).toContain("Not published");
    expect(panel.textContent).toContain("Retained current window, not an audit trail");
    expect(stub.paths("/api/v1/execution/resources/accounts/acc_bnc_core/orders")[0]).toContain("environment=live");
    fireEvent.click(within(panel).getByRole("button", { name: "Fills" }));
    await waitFor(() => expect(within(panel).getByRole("table", { name: "Events for acc_bnc_core" })).toBeTruthy(), SLOW);
    await waitFor(() => expect(bodyRows(within(panel).getByRole("table", { name: "Events for acc_bnc_core" }))).toHaveLength(1), SLOW);
    expect(stub.paths("/api/v1/execution/resources/accounts/acc_bnc_core/fills")).toHaveLength(1);
  });

  it("Activity: keyset Load more appends the next page", async () => {
    stubFetch({ rewrite: (url) => { if (url.pathname.endsWith("/orders")) url.searchParams.set("limit", "2"); } });
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Activity");
    const table = await within(panel).findByRole("table", { name: "Events for acc_bnc_core" });
    expect(bodyRows(table)).toHaveLength(2);
    fireEvent.click(within(panel).getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(bodyRows(within(panel).getByRole("table", { name: "Events for acc_bnc_core" }))).toHaveLength(3), SLOW);
    expect(within(panel).queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("Activity: an account with no orders is an empty feed, said as a fact", async () => {
    stubFetch();
    account("acc_pap_sim");
    await loaded360("Paper simulator");
    const panel = await openTab("Activity");
    await within(panel).findByText("No orders recorded for acc_pap_sim in the retained window.");
  });

  it("Activity: a failed read is Unavailable with its code", async () => {
    stubFetch({ answer: (url) => (url.pathname.endsWith("/orders") ? { status: 503, body: { error: { code: "SUBJECT_UNAVAILABLE", message: "x" } } } : null) });
    account("acc_bnc_core");
    await loaded360();
    const panel = await openTab("Activity");
    await within(panel).findByText(/SUBJECT_UNAVAILABLE/);
  });
});

describe("Account 360: copy and scale", () => {
  it("no dash, N/A or bare zero stands in for an unavailable value on any tab", async () => {
    stubFetch();
    const { container } = account("acc_bnc_sub");
    await loaded360("Binance sub account");
    for (const name of ["Overview", "Positions", "Allocations", "Fees & funding", "Reconciliation", "Activity"]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(container.textContent, name).not.toMatch(/N\/A/);
      for (const td of Array.from(container.querySelectorAll("td, dd"))) expect(td.textContent?.trim(), name).not.toMatch(/^(-|–)$/);
    }
  });

  it("every table cell carries its column label for the cards layout", async () => {
    stubFetch();
    const { container } = account("acc_bnc_core");
    await loaded360();
    const unlabeled = Array.from(container.querySelectorAll("table.exec-cards tbody td")).filter((td) => !td.getAttribute("data-l") && !td.classList.contains("exec-cards-empty"));
    expect(unlabeled).toEqual([]);
  });

  it("caps positions and sync rows at the DOM budget", async () => {
    const big = Array.from({ length: 260 }, (_, i) => ({ position_id: `p${i}`, account_id: "acc_bnc_core", instrument_id: `S${i}`, side: "LONG", quantity: "1.00", notional: "1.00", currency: "USDT" }));
    const sync = Array.from({ length: 260 }, (_, i) => ({ sync_id: `s${i}`, source: "BROKER", status: "SYNCED", buying_power: "1.00", synced_at_ms: 1_788_000_000_000 + i * 1000 }));
    stubFetch({
      answer: (url) => {
        if (!url.pathname.endsWith("/resources/accounts/acc_bnc_core")) return null;
        const base = answerAccount("GET", url.pathname, url.searchParams)!.body as { data: Record<string, unknown> };
        return { status: 200, body: { ...base, data: { ...base.data, positions: big, broker_sync: sync } } };
      },
    });
    account("acc_bnc_core");
    await loaded360();
    fireEvent.click(screen.getByRole("tab", { name: "Positions" }));
    const positions = await screen.findByRole("table", { name: "Positions of this sleeve" });
    expect(bodyRows(positions)).toHaveLength(200);
    fireEvent.click(screen.getByRole("tab", { name: "Reconciliation" }));
    const history = await screen.findByRole("table", { name: "Sync history" });
    expect(bodyRows(history)).toHaveLength(10);
    expect(screen.getByText("Showing the newest 10 of 200")).toBeTruthy();
  });
});

/* ═══ Accounts list: honesty and accessibility fixes (audit batch) ═════════ */

describe("Accounts list: the Issues only count", () => {
  const issuesButton = () => screen.getByRole("button", { name: /^Issues only/ });

  it("prints no count while the rows are loading, and never 0", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    mount("/deployments/accounts");
    const button = issuesButton();
    expect(button.querySelector(".exec-acct-tab-count")).toBeNull();
    expect(button.textContent).toBe("Issues");
    expect(button.getAttribute("aria-label")).not.toMatch(/\d/);
    expect(button.getAttribute("title")).not.toMatch(/\d/);
    expect(button.getAttribute("title")).toContain("The server does not filter on this");
  });

  it("prints no count when the read failed", async () => {
    stubFetch({ answer: (url) => (url.pathname.endsWith("/broker-bindings") ? { status: 503, body: { error: { code: "BINDINGS_UNAVAILABLE", message: "down" } } } : null) });
    mount("/deployments/accounts");
    await screen.findByText(/BINDINGS_UNAVAILABLE/);
    const button = issuesButton();
    expect(button.querySelector(".exec-acct-tab-count")).toBeNull();
    expect(button.getAttribute("aria-label")).not.toMatch(/\d/);
  });

  it("counts the loaded rows once ready, and carries a plus while more pages exist", async () => {
    stubFetch({ rewrite: (url) => { if (url.pathname.endsWith("/broker-bindings")) url.searchParams.set("limit", "2"); } });
    mount("/deployments/accounts?env=live");
    await loadedList();
    const button = issuesButton();
    // Page one holds bnc_sub (stale) and bnc_main (ok): one issue so far, more behind the cursor.
    expect(button.querySelector(".exec-acct-tab-count")?.textContent).toBe("1+");
    expect(button.getAttribute("aria-label")).toBe("Issues only, 1+ in the 2 loaded rows");
    expect(button.getAttribute("title")).toContain("The server does not filter on this");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(bodyRows(bindingsTable())).toHaveLength(3), SLOW);
    expect(issuesButton().getAttribute("aria-label")).toBe("Issues only, 2 in the 3 loaded rows");
  });
});

describe("Accounts list: when it was read, and how old a row is", () => {
  it("prints the read time beside the source time, and explains it on the Updated header", async () => {
    stubFetch();
    mount("/deployments/accounts");
    await loadedList();
    expect(screen.getByText(/As of 22 Aug 09:56Z · Read 22 Aug 10:10Z$/)).toBeTruthy();
    const head = within(bindingsTable()).getByRole("columnheader", { name: "Updated" });
    expect(head.getAttribute("title")).toContain("22 Aug 10:10Z");
    expect(head.getAttribute("title")).toContain("not the browser clock");
  });

  it("measures ages against the read, with hours floored", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    const rows = bodyRows(await loadedList());
    expect(cell(rows[0]!, "Updated")).toContain("14 min ago");
    expect(cell(rows[1]!, "Updated")).toContain("3 h ago");
    // 09:14 - 21:30 the day before is 11 h 44 min: floor, not 12 h.
    expect(cell(rows[2]!, "Updated")).toContain("11 h ago");
  });

  it("shows a stale row as a hollow diamond and says (stale) in words; a fresh row is a filled square", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    const rows = bodyRows(await loadedList());
    const dot = (row: HTMLElement) => row.querySelector(".exec-acct-dot");
    expect(dot(rows[0]!)?.getAttribute("data-shape")).toBe("square");
    expect(dot(rows[0]!)?.getAttribute("data-stale")).toBeNull();
    expect(cell(rows[0]!, "Updated")).not.toContain("(stale)");
    expect(dot(rows[1]!)?.getAttribute("data-shape")).toBe("diamond");
    expect(dot(rows[1]!)?.getAttribute("data-stale")).toBe("true");
    expect(cell(rows[1]!, "Updated")).toContain("(stale)");
  });

  it("the stale dot differs from the fresh one in shape in the stylesheet, with tokens only", () => {
    const css = readFileSync(resolve(__dirname, "../../css/account.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const stale = css.match(/\.exec-acct-dot\[data-stale="true"\]\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(stale).toMatch(/transform:\s*rotate\(45deg\)/);
    expect(stale).toMatch(/background:\s*transparent/);
    expect(stale).toMatch(/border:\s*2px solid var\(--warn\)/);
    const outline = css.match(/\.exec-acct-tab:focus-visible\s*\{\s*outline-offset:\s*(-?\d+px)/)?.[1];
    expect(outline).toBe("-2px");
  });
});

describe("Accounts list: the environment tablist is keyboard-operable", () => {
  it("roves tabindex: only the selected tab is in the tab order", async () => {
    stubFetch();
    mount("/deployments/accounts");
    await loadedList();
    const list = screen.getByRole("tablist", { name: "Environment" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("tabindex"))).toEqual(["-1", "0", "-1"]);
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
  });

  it("ArrowRight selects and focuses the next environment, ArrowLeft wraps", async () => {
    stubFetch();
    mount("/deployments/accounts");
    await loadedList();
    const list = screen.getByRole("tablist", { name: "Environment" });
    fireEvent.keyDown(list, { key: "ArrowRight" });
    await waitFor(() => expect(search().get("env")).toBe("sandbox"), SLOW);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: /^Sandbox/ })), SLOW);
    expect(screen.getByRole("tab", { name: /^Sandbox/ }).getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    await waitFor(() => expect(search().get("env")).toBe("live"), SLOW);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: /^Real-funded/ })), SLOW);
    fireEvent.keyDown(list, { key: "ArrowRight" });
    await waitFor(() => expect(search().get("env")).toBeNull(), SLOW);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: /^Paper/ })), SLOW);
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    await waitFor(() => expect(search().get("env")).toBe("live"), SLOW);
  });
});

/* ═══ Back by source and the canary route (flow audit #8, M4) ═════════════ */

describe("Account 360: Back by source", () => {
  const backLink = () => screen.getByRole("link", { name: /^←/ });

  it("with no origin it is 'Accounts'", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    expect(backLink().textContent).toBe("← Accounts");
    expect(backLink().getAttribute("href")).toBe("/deployments/accounts");
  });

  it("from the Accounts list it restores the list's filters", async () => {
    stubFetch();
    account("acc_bnc_core", `?from=accounts&back=${encodeURIComponent("q=bnc&issues=1&venue=BINANCE&sel=zzz")}`);
    await loaded360();
    expect(backLink().textContent).toBe("← Accounts");
    const url = new URL(backLink().getAttribute("href")!, "http://x");
    expect(url.pathname).toBe("/deployments/accounts");
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: "bnc", issues: "1", venue: "BINANCE" });
  });

  it("from a portfolio it goes back to that portfolio", async () => {
    stubFetch();
    account("acc_bnc_core", `?from=${encodeURIComponent("portfolio:pf_core")}`);
    await loaded360();
    expect(backLink().textContent).toBe("← Portfolio pf_core");
    expect(backLink().getAttribute("href")).toBe("/deployments/portfolios/pf_core");
  });

  it("from the cockpit it goes back to Approvals", async () => {
    stubFetch();
    account("acc_bnc_core", `?from=cockpit&back=${encodeURIComponent("view=live")}`);
    await loaded360();
    expect(backLink().textContent).toBe("← Approvals");
    expect(backLink().getAttribute("href")).toBe("/governance/approvals?view=live");
  });

  it("a source this screen does not honour, or a hostile one, is ignored and not echoed", async () => {
    for (const from of ["fleet", "https://evil.example/", "//evil.example", "nonsense"]) {
      stubFetch();
      const view = account("acc_bnc_core", `?from=${encodeURIComponent(from)}&back=q%3Dx`);
      await loaded360();
      expect(backLink().getAttribute("href"), from).toBe("/deployments/accounts");
      expect([...document.querySelectorAll("a")].map((a) => a.getAttribute("href")).join(" ")).not.toContain("evil.example");
      view.unmount();
      cleanup();
    }
  });

  it("onward links (portfolio, deployment) do not inherit the origin", async () => {
    stubFetch();
    account("acc_bnc_core", `?from=accounts&back=${encodeURIComponent("q=bnc")}`);
    await loaded360();
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a.exec-acct-link")].map((a) => a.getAttribute("href") ?? "");
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) {
      expect(href, href).not.toContain("from=");
      expect(href, href).not.toContain("back=");
    }
  });

  it("the Accounts list writes from=accounts and its filters on the account link", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live&q=bnc&issues=1");
    const row = bodyRows(await loadedList())[0]!;
    const url = new URL(within(row).getByRole("link").getAttribute("href")!, "http://x");
    expect(url.pathname.startsWith("/deployments/accounts/")).toBe(true);
    expect(url.searchParams.get("from")).toBe("accounts");
    expect(Object.fromEntries(new URLSearchParams(url.searchParams.get("back") ?? ""))).toEqual({ q: "bnc", issues: "1" });
  });
});

describe("Accounts list: WP-F2 strip and URL", () => {
  const simulated = () => stubFetch({
    answer: (url) => {
      const answer = answerAccount("GET", url.pathname, url.searchParams);
      return answer === null ? null : simulate("GET", url.pathname.replace(/^\/api\/v1\/execution/, ""), url.searchParams, answer);
    },
  });

  it("the Issues lens is part of the tab strip, beside the three environments, and the other environments carry the published counts", async () => {
    simulated();
    mount("/deployments/accounts");
    await loadedList();
    const strip = document.querySelector(".exec-acct-tabrow")!;
    expect(within(strip as HTMLElement).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Real-funded3", "Paper1", "Sandbox1"]);
    expect(within(strip as HTMLElement).getByRole("button", { name: /Issues only/ })).toBeTruthy();
  });

  it("does not render the developer URL disclosure on product Accounts view", async () => {
    stubFetch();
    mount("/deployments/accounts?venue=BINANCE");
    await loadedList();
    expect(document.querySelector(".exec-acct-url")).toBeNull();
  });
});

/* ═══ WP-F2: Account 360 identity, margin ratio, native attribution, provenance ═══ */

describe("Account 360: WP-F2 simulated identity and margin (FIXTURE_LAB)", () => {
  const simulated = () => stubFetch({
    answer: (url) => {
      const answer = answerAccount("GET", url.pathname, url.searchParams);
      return answer === null ? null : simulate("GET", url.pathname.replace(/^\/api\/v1\/execution/, ""), url.searchParams, answer);
    },
  });

  it("prints the product, the network with its proof time, the margin ratio and the sleeve portfolio names from the account row", async () => {
    simulated();
    account("acc_bnc_core");
    await loaded360();
    const physical = screen.getByText("Physical binding", { selector: "h2, h3, .exec-blk-ph-title" }).closest("section")!;
    expect(physical.textContent).toContain("USDT-M futures · hedge");
    expect(physical.textContent).toMatch(/Real-funded · Mainnet · proof 22 Aug [01]\d:\d\dZ/);
    expect(physical.textContent).not.toContain("Not published");
    const margin = screen.getByText("Margin", { selector: "h2, h3, .exec-blk-ph-title" }).closest("section")!;
    expect(margin.textContent).toMatch(/5\.10\s?%/);
    expect(margin.textContent).not.toContain("A360-2");
    const rows = bodyRows(screen.getByRole("table", { name: "Sleeves on this binding" }));
    expect(rows.map((r) => cell(r, "Portfolio"))).toEqual(["Core", "Satellite", "Canary"]);
  });

  it("the native account stays Withheld on purpose, and the physical panel opens a provenance disclosure that says so", async () => {
    simulated();
    account("acc_bnc_core");
    await loaded360();
    expect(screen.getByText("Withheld")).toBeTruthy();
    fireEvent.click(screen.getAllByText("Provenance").at(-1)!);
    expect(document.body.textContent).toContain("The portal never shows the broker account reference.");
    expect(document.body.textContent).toContain("Record authority");
  });

  it("without the simulated lane the product and the margin ratio stay typed (Not published, with their request ids)", async () => {
    stubFetch();
    account("acc_bnc_core");
    await loaded360();
    const physical = screen.getByText("Physical binding", { selector: "h2, h3, .exec-blk-ph-title" }).closest("section")!;
    expect(seen(physical)).toContain("Not published");
    expect(seen(screen.getByText("Margin", { selector: "h2, h3, .exec-blk-ph-title" }).closest("section")!)).toContain("Not published");
  });
});

/* ═══ WP-F2 (QA2 R4-03, R4-11): no "undefined" in a title, no ticket id in rendered text ═══ */

const TICKET = /\b(?:FE|A360|BR-EX|ELP2-REQ-FE)-?\d+\b/;

describe("Account 360 and Accounts: rendered text hygiene", () => {
  const simulated = () => stubFetch({
    answer: (url) => {
      const answer = answerAccount("GET", url.pathname, url.searchParams);
      return answer === null ? null : simulate("GET", url.pathname.replace(/^\/api\/v1\/execution/, ""), url.searchParams, answer);
    },
  });

  it.each(["acc_bnc_core", "acc_bnc_sat", "acc_pap_sim", "acc_tn_bnc"])("%s: the title and the Name fact never contain the word undefined", async (id) => {
    simulated();
    account(id);
    const heading = await screen.findByRole("heading", { level: 1 }, SLOW);
    await waitFor(() => expect(heading.textContent ?? "").not.toBe(""), SLOW);
    expect(heading.textContent).not.toMatch(/undefined/i);
    expect(document.body.textContent).not.toMatch(/\bundefined\b/i);
  });

  it.each(["", "?tab=pos", "?tab=all", "?tab=fee", "?tab=rec", "?tab=act", "?view=physical"])("Account 360 %s prints no request or ticket id", async (query) => {
    stubFetch();
    account("acc_bnc_core", query);
    await loaded360(query === "?view=physical" ? /account$/ : undefined);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(document.body.textContent).not.toMatch(TICKET);
  });

  it("the freshness area says how many loaded bindings are stale, so a fresh read never hides old bindings (QA2 R4-10)", async () => {
    stubFetch();
    mount("/deployments/accounts?env=live");
    await loadedList();
    expect(document.querySelector(".exec-acct-fresh")?.textContent).toMatch(/\d+ of 3 last updated over 30 min before the read/);
    // One chip for the worst of what is loaded: never Fresh beside stale bindings (QA4 R4-04).
    expect(document.querySelector(".exec-acct-fresh")?.textContent).not.toMatch(/Fresh/);
  });

  it("Account 360 says so when the binding's published headroom is below zero, as the Accounts list does (QA3 R4-11)", async () => {
    stubFetch({
      answer: (url) => {
        const answer = answerAccount("GET", url.pathname, url.searchParams);
        if (answer === null || !url.pathname.endsWith("/exposure")) return answer;
        const body = JSON.parse(JSON.stringify(answer.body)) as { analytics: { data: { buckets: { currency: string; headroom: string }[] } } };
        for (const bucket of body.analytics.data.buckets) if (bucket.currency === "USDT") bucket.headroom = "-185.30";
        return { status: answer.status, body };
      },
    });
    account("acc_bnc_core");
    await loaded360();
    const banner = await screen.findByText(/exceed its physical equity in USDT/, {}, SLOW);
    expect(banner.closest("[role='alert']")?.textContent).toContain("Exceeded");
  });

  it("the Accounts list prints no request or ticket id", async () => {
    stubFetch();
    mount("/deployments/accounts");
    await loadedList();
    expect(document.body.textContent).not.toMatch(TICKET);
  });
});
