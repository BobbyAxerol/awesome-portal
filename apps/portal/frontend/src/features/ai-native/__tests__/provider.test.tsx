/**
 * S8-A1 · provider capability, egress consent, provider switch, usage cost
 * and provider error states, from S8-B1's samples
 * (`packages/contracts/ai-native/provider/samples`) served as the server
 * would — never a fixture switcher. No fake timers: every wait is on a read
 * or a write the screen made. Robust on Node 20 UTC (no locale, no clock).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { AI_NATIVE_CODES, AI_NATIVE_COPY, PROVIDER_COPY, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  ActionAffordance,
  ActivityPage,
  AiNativeActorUsageSummary,
  AiNativeEgressConsent,
  AiNativeEgressConsentPage,
  AiNativeProviderAxis,
  AiNativeProviderCapabilities,
  AiNativeProviderPreference,
  AiNativeUsageCost,
  SessionSnapshot,
  UsageSummary,
} from "../api/types";
import { PortalApiError } from "../../../lib/api";
import { ACTION_REASON_SENTENCES, curatedContextRows, failureLabel, FAILURE_CODES, reasonText } from "../state/axes";
import { costLine, metricLine, metricsRows, policyRow, providerFailureLine, providerRow, PROVIDER_TEXT } from "../state/provider";
import { SWITCH_PROVIDER_NOTE } from "../state/nextVersion";
import { listPage, session } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_prov_a" }, access: { kind: "unavailable", requestId: null } }) };
});

/* ------------------------------------------------------------- samples */

const SAMPLES = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native", "provider", "samples");
function sample<T>(name: string, operationId: string): T {
  const doc = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), "utf8")) as { responses: Record<string, unknown> };
  const body = doc.responses[operationId];
  if (body === undefined) throw new Error(`sample ${name} has no ${operationId}`);
  return structuredClone(body) as T;
}
const snapshotOf = (name: string) => sample<SessionSnapshot>(name, "aiNativeSessionSnapshotGetV1");
const capabilitiesOf = (name: string) => sample<AiNativeProviderCapabilities>(name, "aiNativeProviderCapabilitiesGetV1");
const usageOf = (name: string) => sample<UsageSummary>(name, "aiNativeUsageGetV1");
const activityOf = () => sample<ActivityPage>("turn-failed-egress-consent", "aiNativeActivityListV1");

const CONSENT_SNAPSHOT = snapshotOf("axis-consent-missing");
const PSID = CONSENT_SNAPSHOT.session_id;
const TWO_SNAPSHOT = snapshotOf("capabilities-two-admitted");
const TSID = TWO_SNAPSHOT.session_id;
const PROFILE_A = "profile_test_adapter_a";
const PROFILE_B = "profile_test_adapter_b";

/* -------------------------------------------------------------- server */

const API = "/api/v1/quantbt/ai-native";
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Answer = Response | Promise<Response>;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}
function refusal(status: number, code: string): Response {
  return json(status, { error: { code, message: `server says ${code}` }, request_id: "req-s8" });
}

interface Server {
  snapshot: () => Answer;
  activity: ActivityPage;
  capabilities: AiNativeProviderCapabilities;
  consents: AiNativeEgressConsentPage;
  usage: UsageSummary;
  actorUsage: AiNativeActorUsageSummary;
  createConsent: () => Answer;
  revoke: () => Answer;
  preference: () => Answer;
  /** S12-P4B: the reader's own preferences read (`GET preferences`); absent = 404. */
  userPreferences?: unknown;
}
let server: Server;

function serve(patch: Partial<Server> = {}) {
  calls = [];
  server = {
    snapshot: () => json(200, CONSENT_SNAPSHOT),
    activity: activityOf(),
    capabilities: capabilitiesOf("capabilities-fixture"),
    consents: sample<AiNativeEgressConsentPage>("consent-page", "aiNativeEgressConsentListV1"),
    usage: usageOf("usage-v2-unknown"),
    actorUsage: sample<AiNativeActorUsageSummary>("actor-usage", "aiNativeActorUsageGetV1"),
    createConsent: () => json(201, sample<AiNativeEgressConsent>("consent-created", "aiNativeEgressConsentCreateV1")),
    revoke: () => json(200, sample<AiNativeEgressConsent>("consent-revoked", "aiNativeEgressConsentRevokeV1")),
    preference: () => json(200, sample<AiNativeProviderPreference>("preference-set", "aiNativeSessionProviderSetV1")),
    ...patch,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      if (url === `${API}/preferences`) return server.userPreferences ? json(200, server.userPreferences) : json(404, { error: { code: "NOT_FOUND", message: "no route" }, request_id: "r" }); // S12-P4B
      if (url.startsWith(`${API}/provider/capabilities`)) return json(200, server.capabilities);
      if (url.includes("/revoke") && method === "POST") return server.revoke();
      if (url.startsWith(`${API}/provider/consents`) && method === "POST") return server.createConsent();
      if (url.startsWith(`${API}/provider/consents`)) return json(200, server.consents);
      if (url.startsWith(`${API}/sessions/`) && url.endsWith("/provider") && method === "POST") return server.preference();
      if (url.startsWith(`${API}/usage/actor`)) return json(200, server.actorUsage);
      if (url.includes("/usage")) return json(200, server.usage);
      if (url.includes("/snapshot")) return server.snapshot();
      if (url.includes("/activity")) return json(200, server.activity);
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session({ session_id: PSID }), session({ session_id: TSID })]));
      return json(404, { error: { code: "NOT_FOUND", message: "no route" }, request_id: "r" });
    }),
  );
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openSession(sessionId: string, path: (sid: string) => string = (sid) => `/research/quantbt/ai-native/s/${sid}`) {
  renderAt(path(sessionId));
  await waitFor(() => expect(gets("/snapshot").length).toBeGreaterThan(0));
  await waitFor(() => expect(document.querySelector("[data-screen]")).not.toBeNull());
}
async function openContext() {
  fireEvent.click(await screen.findByRole("tab", { name: "Context" }));
  await waitFor(() => expect(document.querySelector("[data-context-panel]")).not.toBeNull());
}
async function openProviderDrawer() {
  await openContext();
  const opener = await waitFor(() => {
    const element = document.querySelector<HTMLButtonElement>("[data-provider-open]");
    if (!element) throw new Error("no provider opener");
    return element;
  });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}
function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
}
function gets(fragment: string): Call[] {
  return calls.filter((call) => call.method === "GET" && call.url.includes(fragment));
}
function withAction(snapshot: SessionSnapshot, actionId: string, patch: Partial<ActionAffordance>): SessionSnapshot {
  return {
    ...snapshot,
    available_actions: snapshot.available_actions.map((action) => (action.action_id === actionId ? { ...action, ...patch } : action)),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* --------------------------------------------------------- shared maps */

describe("S8 exhaustive maps", () => {
  it("words the four new turn-failed codes and the class refusal (DX-242)", () => {
    expect(FAILURE_CODES).toHaveLength(13);
    expect(failureLabel("EGRESS_CONSENT_REQUIRED")).toBe("egress consent needed");
    expect(failureLabel("EGRESS_POLICY_DENIED")).toBe("not allowed for this provider");
    expect(failureLabel("PROVIDER_PROFILE_UNAVAILABLE")).toBe("selected model unavailable");
    expect(failureLabel("PROVIDER_CONTRACT_INCOMPATIBLE")).toBe("provider contract not supported");
    expect(failureLabel("EGRESS_CLASS_UNKNOWN")).toBe("data class not classified");
    expect(failureLabel("AUTH_REVOKED")).toBe("provider access revoked");
  });

  it("words the five S8 reasons and classifies the seven S8 error codes", () => {
    for (const code of [
      "AI_NATIVE_REASON_SINGLE_PROVIDER",
      "AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED",
      "AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED",
      "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED",
      "AI_NATIVE_REASON_PROVIDER_INCOMPATIBLE",
    ] as const) {
      expect(ACTION_REASON_SENTENCES[code]).toBeTruthy();
      expect(reasonText(code)).not.toContain("not supported by this client");
    }
    expect(reasonText("AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED")).toBe(PROVIDER_TEXT.authRevoked);
    for (const code of ["AI_NATIVE_PROVIDER_NOT_ENABLED", "AI_NATIVE_USAGE_V2_NOT_ENABLED", "PROVIDER_PROFILE_NOT_ADMITTED", "EGRESS_POLICY_CHANGED", "EGRESS_CONSENT_ALREADY_REVOKED", "EGRESS_CLASS_NOT_CONSENTABLE", "EGRESS_CLASS_INVALID"]) {
      expect(AI_NATIVE_CODES).toContain(code);
    }
    expect(toAiNativeRefusal(new PortalApiError("off", 404, "AI_NATIVE_PROVIDER_NOT_ENABLED", null))).toMatchObject({ state: "unavailable", notEnabled: true, mayRetry: false });
    expect(toAiNativeRefusal(new PortalApiError("moved", 409, "EGRESS_POLICY_CHANGED", null))).toMatchObject({ state: "stale", conflict: null, message: PROVIDER_COPY.policyChanged });
    expect(toAiNativeRefusal(new PortalApiError("no", 422, "EGRESS_CLASS_NOT_CONSENTABLE", null))).toMatchObject({ state: "terminal", message: PROVIDER_COPY.classNotConsentable });
  });

  it("scopes every provider key by actor and workspace", () => {
    expect(aiNativeKeys.providerCapabilities("usr_a", "ws", "ses_1")).not.toEqual(aiNativeKeys.providerCapabilities("usr_b", "ws", "ses_1"));
    expect(aiNativeKeys.providerConsents("usr_a", "ws", "ses_1")).not.toEqual(aiNativeKeys.providerConsents("usr_b", "ws", "ses_1"));
    expect(aiNativeKeys.actorUsage("usr_a", "ws", "ws_prov")).not.toEqual(aiNativeKeys.actorUsage("usr_b", "ws", "ws_prov"));
    expect(aiNativeKeys.providerConsents("usr_a", "ws", "ses_1").slice(0, 4)).toEqual(["ai-native", "usr_a", "ws", "provider"]);
  });
});

/* ------------------------------------------------------------ Context */

describe("S8 Context rows", () => {
  const base = { manifest: CONSENT_SNAPSHOT.context.manifest, dataLabel: null, chips: [] as string[], runtimeLabel: "TEST_ADAPTER" as string | null, hasSession: true };

  it("keeps the S7 rows byte for byte without the axis (flag off)", () => {
    const s7 = curatedContextRows(base);
    expect(JSON.stringify(curatedContextRows({ ...base, provider: undefined }))).toBe(JSON.stringify(s7));
    expect(s7.find((row) => row.key === "provider")?.value).toBe("TEST_ADAPTER");
  });

  it("reads the axis into the provider and policy rows; a test adapter is never named a provider", () => {
    const axis = CONSENT_SNAPSHOT.axes.provider!;
    const rows = curatedContextRows({ ...base, provider: axis });
    const provider = rows.find((row) => row.key === "provider")!;
    expect(provider.value).toBe(`TEST_ADAPTER · ${PROFILE_A}`);
    expect(provider.title.startsWith(provider.value)).toBe(true);
    expect(`${provider.value} ${provider.title}`).not.toMatch(/provider/i);
    const policy = rows.find((row) => row.key === "policy")!;
    expect(policy.value).toBe("egress policy · sha256:ab83015ea21c35a9… · consent needed · WORKSPACE_REFERENCE");
    expect(policy.title.startsWith(policy.value)).toBe(true);
  });

  it("draws every absence state as a typed absence with its reason", () => {
    const axis = CONSENT_SNAPSHOT.axes.provider!;
    const cases: [AiNativeProviderAxis["state"], string][] = [
      ["NOT_OBSERVED", "NOT_OBSERVED · no attempt or capability read yet"],
      ["NOT_CONNECTED", "NOT_CONNECTED · no provider connection for you here"],
      ["ADAPTER_NOT_REGISTERED", "ADAPTER_NOT_REGISTERED · no provider adapter in this deployment"],
      ["INCOMPATIBLE", "INCOMPATIBLE · provider contract not supported"],
    ];
    for (const [state, value] of cases) {
      const row = providerRow({ ...axis, state, model_profile_ref: null, runtime_label: null, selection_source: null });
      expect(row).toMatchObject({ value, absent: true });
      expect(row.title.startsWith(value)).toBe(true);
    }
    expect(providerRow({ ...axis, state: "REAL_PROVIDER", runtime_label: "REAL_PROVIDER", model_profile_ref: "profile_paid" }).value).toBe("REAL_PROVIDER · profile_paid");
    expect(policyRow({ ...axis, consent_missing_classes: [] }).value).toBe("egress policy · sha256:ab83015ea21c35a9…");
  });

  it("shows nothing of S8 on a screen whose snapshot has no provider axis, and reads no provider route", async () => {
    const { provider: _drop, ...axes } = CONSENT_SNAPSHOT.axes;
    serve({ snapshot: () => json(200, { ...CONSENT_SNAPSHOT, axes, pending_attention: [] }) });
    await openSession(PSID);
    await openContext();
    expect(document.querySelector("[data-provider-context]")).toBeNull();
    expect(document.querySelector("[data-consent-card]")).toBeNull();
    expect(calls.some((call) => call.url.includes("/provider"))).toBe(false);
  });
});

/* ---------------------------------------------------------- consent card */

describe("S8 egress consent card", () => {
  it("asks once on EGRESS_CONSENT, sends one POST on a double click, and says allowed only after the next snapshot", async () => {
    const gate = deferred<Response>();
    let posted = false;
    serve({
      snapshot: () => (posted ? gate.promise : json(200, CONSENT_SNAPSHOT)),
      createConsent: () => {
        posted = true;
        return json(201, sample<AiNativeEgressConsent>("consent-created", "aiNativeEgressConsentCreateV1"));
      },
    });
    await openSession(PSID);
    const cardElement = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(`[data-consent-card="${PROFILE_A}"]`);
      if (!element) throw new Error("no consent card");
      return element;
    });
    expect(document.querySelectorAll("[data-consent-card]")).toHaveLength(1);
    const card = within(cardElement);
    expect(card.getByText(`Allow WORKSPACE_REFERENCE for ${PROFILE_A}?`)).toBeTruthy();
    expect(card.getByText("egress policy sha256:ab83015ea21c35a9… · only future turns · nothing already sent is recalled")).toBeTruthy();
    const allow = card.getByRole("button", { name: PROVIDER_TEXT.consentAllow });
    act(() => {
      allow.click();
      allow.click();
    });
    await waitFor(() => expect(posts("/provider/consents")).toHaveLength(1));
    expect(posts("/provider/consents")[0].body).toMatchObject({
      session_id: PSID,
      model_profile_ref: PROFILE_A,
      classes: ["WORKSPACE_REFERENCE"],
      egress_policy_digest: CONSENT_SNAPSHOT.axes.provider!.egress_policy_digest,
    });
    await waitFor(() => expect(document.querySelector("[data-consent-sent]")).not.toBeNull());
    expect(document.querySelector("[data-consent-allowed]")).toBeNull();
    expect(document.body.textContent).not.toContain("allowed · egc_");
    const next: SessionSnapshot = {
      ...CONSENT_SNAPSHOT,
      snapshot_revision: CONSENT_SNAPSHOT.snapshot_revision + 1,
      pending_attention: [],
      axes: { ...CONSENT_SNAPSHOT.axes, provider: { ...CONSENT_SNAPSHOT.axes.provider!, consent_missing_classes: [] } },
    };
    await act(async () => {
      gate.resolve(json(200, next));
    });
    await waitFor(() => expect(document.querySelector("[data-consent-allowed]")?.textContent).toBe("allowed · egc_krfportch7sqr6yvv6fk"));
    expect(within(document.querySelector("[data-consent-card]") as HTMLElement).getByRole("button", { name: PROVIDER_TEXT.retryLabel })).toBeTruthy();
    expect(posts("/provider/consents")).toHaveLength(1);
  });

  it("Not now hides the card for this attempt and sends nothing", async () => {
    serve();
    await openSession(PSID);
    const notNow = await waitFor(() => {
      const element = document.querySelector<HTMLButtonElement>("[data-consent-not-now]");
      if (!element) throw new Error("no card");
      return element;
    });
    fireEvent.click(notNow);
    expect(document.querySelector("[data-consent-card]")).toBeNull();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("re-asks on 409 EGRESS_POLICY_CHANGED: the refusal in its own words, the snapshot read again", async () => {
    serve({ createConsent: () => refusal(409, "EGRESS_POLICY_CHANGED") });
    await openSession(PSID);
    const before = gets("/snapshot").length;
    fireEvent.click(await screen.findByRole("button", { name: PROVIDER_TEXT.consentAllow }));
    await waitFor(() => expect(document.querySelector("[data-consent-refusal]")?.textContent).toContain(PROVIDER_COPY.policyChanged));
    await waitFor(() => expect(gets("/snapshot").length).toBeGreaterThan(before));
    expect(document.querySelector("[data-consent-allowed]")).toBeNull();
    expect(screen.getByRole("button", { name: PROVIDER_TEXT.consentAllow })).toBeTruthy();
  });
});

/* -------------------------------------------------------- error states */

describe("S8 provider error states", () => {
  function failedWith(code: string, retryAfter: number | null): ActivityPage {
    const page = activityOf();
    return {
      ...page,
      items: page.items.map((item) =>
        item.type === "turn.failed" ? ({ ...item, payload: { ...item.payload, code, retry_after_seconds: retryAfter, consumer_action: "RECONNECT_CONNECTION" } } as typeof item) : item,
      ),
    };
  }
  const noConsent: SessionSnapshot = {
    ...CONSENT_SNAPSHOT,
    pending_attention: [{ kind: "PROVIDER_FAILED", ref: "att_3btoslizxbpboewazbos" }],
    axes: { ...CONSENT_SNAPSHOT.axes, provider: { ...CONSENT_SNAPSHOT.axes.provider!, consent_missing_classes: [] } },
  };

  it("AUTH_REVOKED: reconnect words, Retry disabled with the server's reason, no fallback", async () => {
    const snap = withAction(noConsent, "turns.retry", { enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED", reason_detail: undefined });
    serve({ snapshot: () => json(200, snap), activity: failedWith("AUTH_REVOKED", null) });
    await openSession(PSID);
    const cardElement = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-provider-failure="AUTH_REVOKED"]');
      if (!element) throw new Error("no failure card");
      return element;
    });
    expect(within(cardElement).getByText("provider access revoked · reconnect in provider settings")).toBeTruthy();
    const retry = within(cardElement).getByRole("button", { name: PROVIDER_TEXT.retryLabel }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect(within(cardElement).getByText(`${PROVIDER_TEXT.retryLabel} · ${PROVIDER_TEXT.authRevoked}`)).toBeTruthy();
    expect(cardElement.textContent).not.toMatch(/switch|another provider|fallback/i);
    expect(document.querySelector("[data-consent-card]")).toBeNull();
  });

  it("QUOTA_EXCEEDED: quota limited with the server's seconds verbatim", () => {
    expect(providerFailureLine({ code: "QUOTA_EXCEEDED", retry_after_seconds: 37 })).toBe("quota limited · retry after 37 s");
    expect(providerFailureLine({ code: "QUOTA_EXCEEDED", retry_after_seconds: null })).toBe("quota limited");
    expect(providerFailureLine({ code: "PROVIDER_PROFILE_UNAVAILABLE", retry_after_seconds: null })).toBe("selected model unavailable · nothing was sent to a provider");
    expect(providerFailureLine({ code: "EGRESS_CONSENT_REQUIRED", retry_after_seconds: null })).toBeNull();
    expect(providerFailureLine({ code: "TIMEOUT", retry_after_seconds: null })).toBeNull();
  });
});

/* -------------------------------------------------------------- switch */

describe("S8 Switch provider", () => {
  it("is the drawn note with the server reason as title while provider.select is disabled, and reads no capability", async () => {
    serve();
    await openSession(PSID);
    await openContext();
    const note = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-switch-note]");
      if (!element) throw new Error("no note");
      return element;
    });
    expect(note.textContent?.startsWith(`Switch provider · ${SWITCH_PROVIDER_NOTE}`)).toBe(true);
    expect(note.getAttribute("title")).toBe(`${reasonText("AI_NATIVE_REASON_SINGLE_PROVIDER")} · one provider profile is admitted by policy`);
    expect(document.querySelector("[data-provider-switch]")).toBeNull();
    expect(gets("/provider/capabilities")).toHaveLength(0);
  });

  it("offers admitted profiles only while enabled, confirms, and sends one POST on a double click", async () => {
    serve({ snapshot: () => json(200, TWO_SNAPSHOT), capabilities: capabilitiesOf("capabilities-two-admitted"), activity: { ...activityOf(), session_id: TSID, items: [] } });
    await openSession(TSID);
    await openContext();
    const select = (await screen.findByLabelText(PROVIDER_TEXT.switchLabel)) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    expect([...select.options].map((option) => option.value)).toEqual([PROFILE_A, PROFILE_B]);
    fireEvent.change(select, { target: { value: PROFILE_B } });
    expect(screen.getByText(`Next turns use ${PROFILE_B}; it needs its own egress consent`)).toBeTruthy();
    const go = document.querySelector<HTMLButtonElement>("[data-switch-go]")!;
    act(() => {
      go.click();
      go.click();
    });
    await waitFor(() => expect(posts(`/sessions/${TSID}/provider`)).toHaveLength(1));
    expect(posts(`/sessions/${TSID}/provider`)[0].body).toMatchObject({ model_profile_ref: PROFILE_B });
    await waitFor(() => expect(document.querySelector("[data-switch-recorded]")?.textContent).toBe("switch recorded · prf_pige6rm2nmn7l53ravum · profile_test_adapter_b · effective at the next attempt"));
    /* Nothing optimistic: the select still shows what the snapshot says. */
    expect(select.value).toBe(PROFILE_A);
  });

  it("shows the busy refusal in its own words and switches nothing", async () => {
    serve({
      snapshot: () => json(200, TWO_SNAPSHOT),
      capabilities: capabilitiesOf("capabilities-two-admitted"),
      activity: { ...activityOf(), session_id: TSID, items: [] },
      preference: () => refusal(409, "AI_NATIVE_TASK_BUSY"),
    });
    await openSession(TSID);
    await openContext();
    const select = (await screen.findByLabelText(PROVIDER_TEXT.switchLabel)) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: PROFILE_B } });
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-switch-go]")!);
    await waitFor(() => expect(document.querySelector("[data-switch-refusal]")?.textContent).toContain(`not switched · ${AI_NATIVE_COPY.taskBusy}`));
    expect(document.querySelector("[data-switch-recorded]")).toBeNull();
  });
});

/* --------------------------------------------- S12-P4B model profile pre-fill (QF-BE-12) */

describe("S12-P4B · the saved default model profile is only a pre-fill", () => {
  const unbound = (): SessionSnapshot => ({ ...TWO_SNAPSHOT, axes: { ...TWO_SNAPSHOT.axes, provider: { ...TWO_SNAPSHOT.axes.provider!, model_profile_ref: null } } }) as SessionSnapshot;
  const userPreferences = (state: string, reason: string | null) => ({
    schema_version: "ai_native.user_preferences.v1", user_id: "u", seq: 1,
    values: { layout: { context_panel: null, details_drawer: null, landing: null }, chart_view: { default_range: null, price_scale: null, volume_pane: null }, model_profile_ref: PROFILE_B, budget_defaults: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null }, display: { theme: null, density: null, time_zone: null, language: null } },
    model_profile: { ref: PROFILE_B, state, reason },
    budget_limits: { analysis_cpu_ms: 30000, analysis_wall_ms: 60000, analysis_max_bars: 8192, batch_max_nodes: 9 },
    budget_effective: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null },
    budget_clamped: [], grants: "NONE", updated_at_utc_ms: 1, etag: "\"p\"", as_of_utc_ms: 1,
  });

  it("ADMITTED and listed: the switch opens pre-filled with the saved ref and posts nothing until Confirm", async () => {
    serve({ snapshot: () => json(200, unbound()), capabilities: capabilitiesOf("capabilities-two-admitted"), activity: { ...activityOf(), session_id: TSID, items: [] }, userPreferences: userPreferences("ADMITTED", null) });
    await openSession(TSID);
    await openContext();
    await waitFor(() => expect(document.querySelector("[data-switch-prefill]")?.textContent).toBe(`pre-filled from your preferences · ${PROFILE_B} · nothing switches until you confirm`));
    expect(screen.getByText(`Next turns use ${PROFILE_B}; it needs its own egress consent`)).toBeTruthy();
    expect(posts(`/sessions/${TSID}/provider`)).toHaveLength(0);
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-switch-go]")!);
    await waitFor(() => expect(posts(`/sessions/${TSID}/provider`)).toHaveLength(1));
    expect(posts(`/sessions/${TSID}/provider`)[0].body).toMatchObject({ model_profile_ref: PROFILE_B });
  });

  it("NOT_ADMITTED: the saved ref is shown with its reason and never pre-selected", async () => {
    serve({ snapshot: () => json(200, unbound()), capabilities: capabilitiesOf("capabilities-two-admitted"), activity: { ...activityOf(), session_id: TSID, items: [] }, userPreferences: userPreferences("NOT_ADMITTED", "NOT_IN_ADMITTED_PROFILES") });
    await openSession(TSID);
    await openContext();
    await waitFor(() => expect(document.querySelector("[data-switch-prefill]")?.textContent).toBe(`your default model profile ${PROFILE_B} · NOT_ADMITTED · NOT_IN_ADMITTED_PROFILES · not pre-filled`));
    expect(document.querySelector("[data-switch-confirm]")).toBeNull();
  });
});

/* ------------------------------------------------------ Details drawer */

describe("S8 Details · Provider", () => {
  for (const name of ["capabilities-absent", "capabilities-incompatible", "capabilities-two-admitted", "capabilities-fixture"]) {
    it(`renders ${name} with typed absences and no connection_ref`, async () => {
      const capabilities = capabilitiesOf(name);
      serve({ capabilities });
      await openSession(PSID);
      await openProviderDrawer();
      const panel = await waitFor(() => {
        const element = document.querySelector<HTMLElement>("[data-provider-panel]");
        if (!element || !element.textContent?.includes("optional integrations")) throw new Error("panel not read yet");
        return element;
      });
      expect(document.body.innerHTML).not.toContain("connection_ref");
      /* Titles start with the value they explain (S7 lead audit). */
      for (const value of panel.querySelectorAll<HTMLElement>(".an-kv .v")) expect(value.getAttribute("title")?.startsWith(value.textContent ?? "")).toBe(true);
      expect(panel.querySelectorAll("[data-provider-profile]")).toHaveLength(capabilities.profiles.length);
      expect(panel.querySelectorAll("[data-provider-connection]")).toHaveLength(capabilities.connections.length);
      for (const item of capabilities.optional_integrations) expect(within(panel).getByText(item.id)).toBeTruthy();
      if (capabilities.absence) expect(panel.textContent).toContain(capabilities.absence);
      if (name === "capabilities-incompatible") expect(panel.textContent).toContain("INCOMPATIBLE · CONTRACT_MAJOR 2.0.0 (consumer 1.0.0-proposed)");
      if (name === "capabilities-fixture" || name === "capabilities-two-admitted") {
        const paid = panel.querySelector<HTMLElement>('[data-provider-profile="profile_paid_api_example"]')!;
        expect(paid.getAttribute("data-admitted")).toBe("false");
        expect(paid.textContent).toContain("not admitted · RUNTIME_NOT_ENABLED · runtime not enabled");
        expect(paid.textContent).toContain("context not published · output not published · tool calls per step not published");
        expect(paid.textContent).not.toMatch(/\bconnected\b/);
        const test = panel.querySelector<HTMLElement>(`[data-provider-profile="${PROFILE_A}"]`)!;
        expect(test.textContent).toContain("test adapter · scripted, in process");
      }
      expect(gets("/provider/capabilities")).toHaveLength(1);
    });
  }

  it("reads nothing while closed and prints usage cost and metrics exactly as the samples send them", async () => {
    serve({ usage: usageOf("usage-v2-priced") });
    await openSession(PSID);
    await openContext();
    expect(gets("/provider/")).toHaveLength(0);
    expect(gets("/usage")).toHaveLength(0);
    await openProviderDrawer();
    await waitFor(() => expect(document.querySelector("[data-session-cost]")?.textContent).toContain("PRICED · 0.002210 USD"));
    const attempt = document.querySelector<HTMLElement>("[data-usage-attempt]")!;
    expect(attempt.textContent).toContain("profile_test_adapter_a · test adapter · scripted, in process · ONLY_ADMITTED");
    expect(attempt.textContent).toContain("cache WARM_READ · receipt REPORTED");
    expect(document.querySelector("[data-session-metrics]")?.textContent).toContain("MEASURED · 8200/8600");
    await waitFor(() => expect(document.querySelector("[data-actor-usage]")?.textContent).toContain("UNKNOWN · PRICING_NOT_CONFIGURED"));
    expect(gets("/usage/actor")[0].url).toContain("workspace_id=ws_prov");
    expect(document.body.textContent).not.toMatch(/cache hit/i);
  });

  it("revokes one valid consent after a confirmation: one POST with the session, the list read again, focus back on Revoke", async () => {
    serve({ snapshot: () => json(200, withAction(CONSENT_SNAPSHOT, "provider.consent_revoke", { enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: undefined })) });
    await openSession(PSID);
    await openProviderDrawer();
    const row = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-consent="egc_krfportch7sqr6yvv6fk"]');
      if (!element) throw new Error("no consent row");
      return element;
    });
    expect(document.querySelector('[data-consent="egc_7bzd2rehde4bppg67rvk"]')?.getAttribute("data-consent-state")).toBe("REVOKED");
    expect(within(document.querySelector('[data-consent="egc_7bzd2rehde4bppg67rvk"]') as HTMLElement).queryByRole("button", { name: PROVIDER_TEXT.revokeLabel })).toBeNull();
    const revoke = within(row).getByRole("button", { name: PROVIDER_TEXT.revokeLabel });
    revoke.focus();
    fireEvent.click(revoke);
    const dialog = screen.getByRole("dialog", { name: "Revoke consent" });
    expect(document.activeElement?.textContent).toBe(PROVIDER_TEXT.revokeKeep);
    expect(within(dialog).getByText(PROVIDER_TEXT.revokeLine)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: PROVIDER_TEXT.revokeKeep }));
    expect(document.activeElement).toBe(revoke);
    expect(posts("/revoke")).toHaveLength(0);

    fireEvent.click(revoke);
    const before = gets("/provider/consents").length;
    const go = document.querySelector<HTMLButtonElement>("[data-confirm-go]")!;
    act(() => {
      go.click();
      go.click();
    });
    await waitFor(() => expect(posts("/revoke")).toHaveLength(1));
    expect(posts("/revoke")[0].url).toContain("/provider/consents/egc_krfportch7sqr6yvv6fk/revoke");
    expect(posts("/revoke")[0].body).toMatchObject({ session_id: PSID });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Revoke consent" })).toBeNull());
    expect(document.activeElement).toBe(revoke);
    await waitFor(() => expect(gets("/provider/consents").length).toBeGreaterThan(before));
  });
});

/* ------------------------------------------------------- cost / metric */

describe("S8 cost and metrics strings", () => {
  it("prints the samples' cost and metrics verbatim, never 0 for an unknown", () => {
    expect(costLine(usageOf("usage-v2-priced").cost)).toEqual({ value: "PRICED · 0.002210 USD", absent: false });
    expect(costLine(usageOf("usage-v2-unknown").cost)).toEqual({ value: "UNKNOWN · PRICING_NOT_CONFIGURED", absent: true });
    expect(costLine(usageOf("usage-v2-subscription").cost).value).toBe("SUBSCRIPTION_QUOTA_NOT_PRICED");
    const partial: AiNativeUsageCost = { state: "PARTIAL", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: null, priced_attempts: 1, attempts: 2 };
    expect(costLine(partial).value).toBe("PARTIAL · 1/2 priced");
    expect(costLine({ ...partial, state: "UNKNOWN", reason: "PRICING_NOT_EFFECTIVE" as AiNativeUsageCost["reason"] }).value).toBe("UNKNOWN · PRICING_NOT_EFFECTIVE");
    expect(costLine(undefined).value).toBe(PROVIDER_TEXT.costNotPublished);
    const metrics = usageOf("usage-v2-priced").metrics!;
    expect(metricsRows(metrics).map((row) => `${row.k} ${row.v}`)).toEqual([
      "token_cache_read_rate MEASURED · 8200/8600",
      "request_cache_hit_rate MEASURED · 1/1",
      "usage_observability MEASURED · 1/1",
    ]);
    expect(metricLine({ state: "NOT_APPLICABLE", numerator: null, denominator: null })).toBe("NOT_APPLICABLE");
    expect(metricLine({ state: "UNKNOWN", numerator: null, denominator: 4 })).toBe("UNKNOWN · not reported/4");
  });

  it("keeps the S8 sources free of number formatting, hex colours, tabindex and cache-hit claims", () => {
    for (const file of ["state/provider.ts", "shell/ProviderPanel.tsx"]) {
      const source = readFileSync(join(process.cwd(), "src", "features", "ai-native", file), "utf8");
      expect(source).not.toMatch(/toFixed|toLocaleString|Intl\.|tabIndex|tabindex|scrollIntoView|#[0-9a-fA-F]{3,6}\b|TradingView|Pine|QuantView|cache hit/);
    }
  });

  it("wraps long provider values, never an ellipsis (S7-A-F1 rule)", () => {
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    const block = css.slice(css.indexOf("/* S8-A1"), css.indexOf("/* end S8-A1 */"));
    expect(block).toMatch(/\[data-provider-panel\] \.an-kv \.v,[\s\S]*?overflow-wrap: anywhere;[\s\S]*?text-overflow: clip;/);
    expect(block).toContain("[data-consent-card] .an-kv .v");
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

/* ----------------------------------------------------------- S8-A-F1 */

describe("S8-A-F1 · PV12 round 1", () => {
  function recordLive(selector: string): { texts: string[]; stop: () => void } {
    const texts: string[] = [];
    const observer = new MutationObserver(() => {
      const region = document.querySelector(selector);
      const text = region?.textContent ?? "";
      if (text && texts[texts.length - 1] !== text) texts.push(text);
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    return { texts, stop: () => observer.disconnect() };
  }
  const allowedSnapshot: SessionSnapshot = {
    ...CONSENT_SNAPSHOT,
    snapshot_revision: CONSENT_SNAPSHOT.snapshot_revision + 1,
    pending_attention: [],
    axes: { ...CONSENT_SNAPSHOT.axes, provider: { ...CONSENT_SNAPSHOT.axes.provider!, consent_missing_classes: [] } },
  };

  it("B1: the consent question wraps (CSS) and its title starts with the full question", async () => {
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    const block = css.slice(css.indexOf("/* S8-A-F1 B1"), css.lastIndexOf("/* end S8-A-F1 */"));
    expect(block).toMatch(/\[data-consent-card\] \.ah \.t \{[^}]*white-space: normal;[^}]*overflow: visible;[^}]*text-overflow: clip;[^}]*overflow-wrap: anywhere;[^}]*word-break: break-word;/);
    serve();
    await openSession(PSID);
    const title = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-consent-card] .ah .t");
      if (!element) throw new Error("no card");
      return element;
    });
    expect(title.textContent).toBe(`Allow WORKSPACE_REFERENCE for ${PROFILE_A}?`);
    expect(title.getAttribute("title")?.startsWith(title.textContent ?? "")).toBe(true);
  });

  it("B2: the consent receipt is said once in the one polite live region", async () => {
    let posted = false;
    serve({
      snapshot: () => json(200, posted ? allowedSnapshot : CONSENT_SNAPSHOT),
      createConsent: () => {
        posted = true;
        return json(201, sample<AiNativeEgressConsent>("consent-created", "aiNativeEgressConsentCreateV1"));
      },
    });
    await openSession(PSID);
    expect(document.querySelectorAll("[data-live-region]")).toHaveLength(1);
    const live = recordLive("[data-live-region]");
    fireEvent.click(await screen.findByRole("button", { name: PROVIDER_TEXT.consentAllow }));
    await waitFor(() => expect(document.querySelector("[data-consent-allowed]")).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
    });
    live.stop();
    expect(live.texts.filter((text) => text === "allowed · egc_krfportch7sqr6yvv6fk")).toHaveLength(1);
    expect(document.querySelectorAll("[data-live-region]")).toHaveLength(1);
  });

  it("B2: the switch receipt is said once, verbatim", async () => {
    serve({ snapshot: () => json(200, TWO_SNAPSHOT), capabilities: capabilitiesOf("capabilities-two-admitted"), activity: { ...activityOf(), session_id: TSID, items: [] } });
    await openSession(TSID);
    await openContext();
    const live = recordLive("[data-live-region]");
    const select = (await screen.findByLabelText(PROVIDER_TEXT.switchLabel)) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: PROFILE_B } });
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-switch-go]")!);
    await waitFor(() => expect(document.querySelector("[data-switch-recorded]")).not.toBeNull());
    live.stop();
    expect(live.texts.filter((text) => text === "switch recorded · prf_pige6rm2nmn7l53ravum · profile_test_adapter_b · effective at the next attempt")).toHaveLength(1);
    expect(document.querySelectorAll("[data-live-region]")).toHaveLength(1);
  });

  it("PV12 r2 (lead): 01 Activity keeps one polite live region with the provider axis; long drawer keys wrap", async () => {
    serve({ snapshot: () => json(200, TWO_SNAPSHOT), capabilities: capabilitiesOf("capabilities-two-admitted"), activity: { ...activityOf(), session_id: TSID, items: [] } });
    await openSession(TSID);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    await waitFor(() => expect(document.querySelector("[data-activity-list]")).not.toBeNull());
    expect(document.querySelector("[data-activity-list]")?.hasAttribute("aria-live")).toBe(false);
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    expect(css).toMatch(/\[data-provider-panel\] \.an-kv \.k \{\s*white-space: normal;\s*overflow-wrap: anywhere;/);
  });

  it("B2: the revoke receipt is said once and stays visible after the dialog closes", async () => {
    const created = sample<AiNativeEgressConsent>("consent-created", "aiNativeEgressConsentCreateV1");
    serve({
      snapshot: () => json(200, withAction(CONSENT_SNAPSHOT, "provider.consent_revoke", { enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: undefined })),
      revoke: () => json(200, { ...created, revoked: { revocation_id: "egr_elvorrg7hxmwxdu5uuv4", reason: null, at_utc_ms: 1792000000095 }, valid: false }),
    });
    await openSession(PSID);
    await openProviderDrawer();
    const row = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-consent="egc_krfportch7sqr6yvv6fk"]');
      if (!element) throw new Error("no consent row");
      return element;
    });
    const live = recordLive("[data-live-region]");
    fireEvent.click(within(row).getByRole("button", { name: PROVIDER_TEXT.revokeLabel }));
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-confirm-go]")!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Revoke consent" })).toBeNull());
    const line = "revoked · egr_elvorrg7hxmwxdu5uuv4 · egc_krfportch7sqr6yvv6fk";
    await waitFor(() => expect(document.querySelector("[data-revoke-receipt]")?.textContent).toBe(line));
    live.stop();
    expect(live.texts.filter((text) => text === line)).toHaveLength(1);
  });

  it("draws one AUTH_REVOKED failure once: the generic recover card stays silent, other failures keep it", async () => {
    const page = activityOf();
    const failed = (code: string): ActivityPage => ({
      ...page,
      items: page.items.map((item) => (item.type === "turn.failed" ? ({ ...item, payload: { ...item.payload, code } } as typeof item) : item)),
    });
    const snap = withAction({ ...CONSENT_SNAPSHOT, axes: { ...CONSENT_SNAPSHOT.axes, provider: { ...CONSENT_SNAPSHOT.axes.provider!, consent_missing_classes: [] } } }, "turns.retry", {
      enabled: false,
      reason_code: "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED",
      reason_detail: undefined,
    });
    serve({ snapshot: () => json(200, snap), activity: failed("AUTH_REVOKED") });
    await openSession(PSID);
    await waitFor(() => expect(document.querySelector('[data-provider-failure="AUTH_REVOKED"]')).not.toBeNull());
    expect(document.querySelector('[data-recover="failed"]')).toBeNull();
    expect(screen.getAllByRole("button", { name: PROVIDER_TEXT.retryLabel })).toHaveLength(1);
    cleanup();
    serve({ snapshot: () => json(200, snap), activity: failed("TIMEOUT") });
    await openSession(PSID);
    await waitFor(() => expect(document.querySelector('[data-recover="failed"]')).not.toBeNull());
    expect(document.querySelector("[data-provider-failure]")).toBeNull();
  });
});

// S9-F12 (F11-01): one Retry per failure. The consent card owns it; the screen's recover card keeps the reason only.
describe("S9-F12 · F11-01 one Retry per failure", () => {
  for (const [name, path] of [
    ["01", (sid: string) => `/research/quantbt/ai-native/s/${sid}`],
    ["05", (sid: string) => `/research/quantbt/ai-native/read-results/${sid}`],
  ] as const) {
    it(`${name}: EGRESS_CONSENT_REQUIRED shows the reason on the recover card and one Retry, on the consent card, once allowed`, async () => {
      const gate = deferred<Response>();
      let posted = false;
      serve({
        snapshot: () => (posted ? gate.promise : json(200, CONSENT_SNAPSHOT)),
        createConsent: () => {
          posted = true;
          return json(201, sample<AiNativeEgressConsent>("consent-created", "aiNativeEgressConsentCreateV1"));
        },
      });
      await openSession(PSID, path);
      const recover = await waitFor(() => {
        const element = document.querySelector<HTMLElement>('[data-recover="failed"]');
        if (!element) throw new Error("no recover card");
        return element;
      });
      expect(recover.textContent).toContain(failureLabel("EGRESS_CONSENT_REQUIRED"));
      expect(within(recover).queryAllByRole("button")).toHaveLength(0);
      expect(recover.querySelector("[data-recover-retry-owner]")?.textContent).toBe(PROVIDER_TEXT.retryOnConsentCard);
      const card = await waitFor(() => {
        const element = document.querySelector<HTMLElement>(`[data-consent-card="${PROFILE_A}"]`);
        if (!element) throw new Error("no consent card");
        return element;
      });
      expect(screen.queryAllByRole("button", { name: PROVIDER_TEXT.retryLabel })).toHaveLength(0);
      fireEvent.click(within(card).getByRole("button", { name: PROVIDER_TEXT.consentAllow }));
      await waitFor(() => expect(posts("/provider/consents")).toHaveLength(1));
      const next: SessionSnapshot = {
        ...CONSENT_SNAPSHOT,
        snapshot_revision: CONSENT_SNAPSHOT.snapshot_revision + 1,
        pending_attention: [],
        axes: { ...CONSENT_SNAPSHOT.axes, provider: { ...CONSENT_SNAPSHOT.axes.provider!, consent_missing_classes: [] } },
      };
      await act(async () => {
        gate.resolve(json(200, next));
      });
      await waitFor(() => expect(document.querySelector("[data-consent-allowed]")).not.toBeNull());
      const retries = screen.getAllByRole("button", { name: PROVIDER_TEXT.retryLabel });
      expect(retries).toHaveLength(1);
      expect((document.querySelector("[data-consent-card]") as HTMLElement).contains(retries[0])).toBe(true);
      expect(within(document.querySelector('[data-recover="failed"]') as HTMLElement).queryAllByRole("button")).toHaveLength(0);
    });
  }
});
// end S9-F12

describe("S10-A1 · F11-03: one consent card state for the inline and the expanded conversation", () => {
  it("Not now inline also hides the card in Expand; nothing is sent", async () => {
    serve();
    await openSession(PSID);
    const notNow = await waitFor(() => {
      const element = document.querySelector<HTMLButtonElement>("[data-consent-not-now]");
      if (!element) throw new Error("no card");
      return element;
    });
    fireEvent.click(notNow);
    expect(document.querySelector("[data-consent-card]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand conversation" }));
    await screen.findByRole("dialog");
    expect(document.querySelector("[data-consent-card]")).toBeNull();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

// A3-W3B (QF-SH-33): the gateway sends EGRESS_CONSENT_REQUIRED with `retryable: false` (consumer_action WAIT_USER: the wait is the person's
// consent). Once the consent is recorded and the server enables turns.retry, the consent card's Retry turn is enabled and sends the retry.
describe("A3-W3B · QF-SH-33: Retry turn on the consent card once allowed", () => {
  it("is enabled when the server's turns.retry row is, although the failure said retryable false, and posts the turn's retry once", async () => {
    const gate = deferred<Response>();
    let posted = false;
    serve({
      snapshot: () => (posted ? gate.promise : json(200, CONSENT_SNAPSHOT)),
      createConsent: () => {
        posted = true;
        return json(201, sample<AiNativeEgressConsent>("consent-created", "aiNativeEgressConsentCreateV1"));
      },
    });
    expect(JSON.stringify(server.activity)).toContain('"retryable":false');
    await openSession(PSID);
    const card = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(`[data-consent-card="${PROFILE_A}"]`);
      if (!element) throw new Error("no consent card");
      return element;
    });
    fireEvent.click(within(card).getByRole("button", { name: PROVIDER_TEXT.consentAllow }));
    await waitFor(() => expect(posts("/provider/consents")).toHaveLength(1));
    const allowed = withAction({
      ...CONSENT_SNAPSHOT,
      snapshot_revision: CONSENT_SNAPSHOT.snapshot_revision + 1,
      pending_attention: [],
      axes: { ...CONSENT_SNAPSHOT.axes, provider: { ...CONSENT_SNAPSHOT.axes.provider!, consent_missing_classes: [] } },
    }, "turns.retry", { enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: undefined });
    await act(async () => {
      gate.resolve(json(200, allowed));
    });
    await waitFor(() => expect(document.querySelector("[data-consent-allowed]")).not.toBeNull());
    const retry = within(document.querySelector("[data-consent-card]") as HTMLElement).getByRole("button", { name: PROVIDER_TEXT.retryLabel });
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(retry);
    await waitFor(() => expect(posts("/retry")).toHaveLength(1));
    expect(posts("/retry")[0]!.url).toContain("/turns/");
  });
});
