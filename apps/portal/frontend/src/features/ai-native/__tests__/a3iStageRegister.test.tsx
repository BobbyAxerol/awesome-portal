/**
 * A3-I · QF-04-06 · 04 stage strip, inline step `register DRAFT` (reopens
 * DX-P4A-17 / DX-400). A plan whose source is the session draft's head
 * registers here through `alpha.register_draft` after one confirmation; the
 * receipt is the server's; nothing is checked, compiled, approved or run; a
 * step the server does not offer stays disabled with its reason and keeps
 * `Register on 03`.
 * [UI_FIXTURE lane: fetch stubs] — fixture evidence, never a real-lane receipt.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ActionAffordance, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { verifyPath } from "../routes";
import { STAGE_REGISTER_LABEL, STAGE_REGISTER_NOT_HEAD, STAGE_REGISTER_OTHER_BYTES, STAGE_REGISTERED_NEXT } from "../screens/StageRegister";
import { REGISTER_GO } from "../state/nextVersion";
import { REGISTER_ON_03 } from "../state/verify";
import {
  affordance,
  DFT,
  DR,
  draftDoc,
  json,
  listPage,
  R3_ALPHA_VERSION,
  R3_REG,
  R3_VAL,
  r3Registration,
  r3Sources,
  r3Validation,
  revisionHeader,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Snapshot,
  S4_SOURCE_CANDIDATE,
  S5_PL,
  S5_XPT,
  session,
  sha,
  SID,
} from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

const API = "/api/v1/quantbt/ai-native";
const WAIT = { timeout: 2000 };
const DIGEST = sha(S4_SOURCE_CANDIDATE);
const SOURCE = { kind: "WORKSPACE_REVISION" as const, draft_id: DFT, revision_id: DR(2), digest: DIGEST };

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));

function draftPlan(): AiNativePlanRevision {
  const plan = s5ReadyPlan();
  return { ...plan, compilation_status: "INCOMPLETE", nodes: [], execution_manifest_digest: null, missing: [{ field_path: ["source", "registration"], reason_code: "AI_NATIVE_REASON_NO_REGISTERED_VERSION" }] as never, spec: { ...plan.spec, source: SOURCE } as AiNativePlanRevision["spec"] };
}

function stageSnapshot(register: Partial<ActionAffordance> | null, head = DR(2)): SessionSnapshot {
  const base = s5Snapshot({ plan: draftPlan(), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } });
  return {
    ...base,
    axes: { ...base.axes, draft_validation: "PASS", draft: { draft_id: DFT, head_revision_id: head, head_seq: 2, head_digest: DIGEST, registration: { state: "NOT_REGISTERED", alpha_version_id: null } } },
    available_actions: [
      ...base.available_actions,
      ...(register ? [affordance({ action_id: "alpha.register_draft", target_ref: R3_VAL(1), effect_class: "REGISTER_DRAFT", approval_requirement: "CONFIRMATION", ...register })] : []),
    ],
  };
}

interface Server {
  snapshot: SessionSnapshot;
  validation: ReturnType<typeof r3Validation>;
  onRegister: () => Response;
}
let server: Server;

function serve(patch: Partial<Server> = {}) {
  calls = [];
  server = {
    snapshot: stageSnapshot({}),
    validation: r3Validation("PASS", { draft_id: DFT, revision_id: DR(2) }),
    onRegister: () => json(201, r3Registration({ draft_id: DFT, revision_id: DR(2) })),
    ...patch,
  };
  const detail = s5ReadyDetail();
  const plan = draftPlan();
  const draft = draftDoc(revisionHeader({ revision_id: DR(2), seq: 2, kind: "SAVE", parent_revision_id: DR(1) }, S4_SOURCE_CANDIDATE));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      if (url.includes("/snapshot")) return json(200, server.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url === `${API}/authoring/registrations` && method === "POST") return server.onRegister();
      if (url.startsWith(`${API}/authoring/validations/`)) return json(200, server.validation);
      if (url.startsWith(`${API}/authoring/registrations/`)) return json(200, r3Registration({ draft_id: DFT, revision_id: DR(2) }));
      if (url.startsWith(`${API}/drafts/${DFT}`) && method === "GET" && !url.includes("/revisions") && !url.includes("/previews")) return json(200, draft);
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [detail.experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${S5_XPT}`) return json(200, detail);
      if (url === `${API}/plans/${S5_PL}`) return json(200, plan);
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], []));
      return json(200, listPage([session()]));
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[verifyPath(SID)]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openRegisterStage() {
  await waitFor(() => expect(document.querySelector("[data-stage='register']")).not.toBeNull(), WAIT);
  fireEvent.click(document.querySelector("[data-stage='register']") as HTMLButtonElement);
  return document.querySelector("[data-stage-register]") as HTMLElement;
}
const go = () => document.querySelector("[data-stage-register-go]") as HTMLButtonElement;
const reason = () => document.querySelector("[data-stage-register] [data-reason]")?.textContent ?? "";
const noCompute = () => {
  expect(posts("/plans")).toHaveLength(0);
  expect(posts("/approvals")).toHaveLength(0);
  expect(calls.filter((call) => call.method === "POST" && call.url === `${API}/experiments`)).toHaveLength(0);
};

describe("A3-I · QF-04-06 inline register DRAFT on 04's stage strip", () => {
  it("registers the plan's exact bytes after one confirmation; the receipt is the server's; nothing is checked, compiled or run", async () => {
    serve();
    const stage = await openRegisterStage();
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    expect(within(stage).queryByRole("button", { name: REGISTER_ON_03 })).toBeNull();
    expect(go().textContent).toBe(STAGE_REGISTER_LABEL);

    fireEvent.click(go());
    let dialog = screen.getByRole("dialog", { name: STAGE_REGISTER_LABEL });
    expect(dialog.textContent).toContain(`${DFT} · ${DR(2)} · the plan's exact bytes`);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: STAGE_REGISTER_LABEL })).toBeNull();
    expect(posts("/authoring/registrations")).toHaveLength(0);

    fireEvent.click(go());
    dialog = screen.getByRole("dialog", { name: STAGE_REGISTER_LABEL });
    fireEvent.click(within(dialog).getByRole("button", { name: REGISTER_GO }));
    await waitFor(() => expect(document.querySelector("[data-stage-registered]")).not.toBeNull(), WAIT);
    expect(posts("/authoring/registrations")).toHaveLength(1);
    expect(posts("/authoring/registrations")[0].body).toMatchObject({ validation_id: R3_VAL(1), acknowledged_source_digest: DIGEST });
    const line = document.querySelector("[data-stage-registered]")?.textContent ?? "";
    expect(line).toContain(R3_REG);
    expect(line).toContain(R3_ALPHA_VERSION);
    expect(line).toContain(STAGE_REGISTERED_NEXT);
    noCompute();
  });

  it("a refused registration keeps the dialog and prints the code; nothing reads as registered", async () => {
    serve({ onRegister: () => json(409, { error: { code: "REGISTRATION_VALIDATION_STALE", message: "x" }, request_id: "r1" }) });
    await openRegisterStage();
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    fireEvent.click(go());
    fireEvent.click(within(screen.getByRole("dialog", { name: STAGE_REGISTER_LABEL })).getByRole("button", { name: REGISTER_GO }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: STAGE_REGISTER_LABEL }).textContent).toContain("REGISTRATION_VALIDATION_STALE"), WAIT);
    expect(document.querySelector("[data-stage-registered]")).toBeNull();
    noCompute();
  });

  it("the server's disabled row is the reason; Register on 03 stays; nothing is posted", async () => {
    serve({ snapshot: stageSnapshot({ enabled: false, target_ref: null, reason_code: "AI_NATIVE_REASON_VALIDATION_REQUIRED", reason_detail: "gates required · Check candidate first" }) });
    const stage = await openRegisterStage();
    await waitFor(() => expect(reason()).toContain(STAGE_REGISTER_LABEL), WAIT);
    expect(go().disabled).toBe(true);
    expect(within(stage).getByRole("button", { name: REGISTER_ON_03 })).toBeTruthy();
    fireEvent.click(go());
    expect(posts("/authoring/registrations")).toHaveLength(0);
  });

  it("bytes that are not the session head, or a check of other bytes, are never registered here", async () => {
    serve({ snapshot: stageSnapshot({}, DR(3)) });
    await openRegisterStage();
    await waitFor(() => expect(reason()).toContain(STAGE_REGISTER_NOT_HEAD), WAIT);
    expect(go().disabled).toBe(true);
    cleanup();
    vi.unstubAllGlobals();

    serve({ validation: r3Validation("PASS", { draft_id: DFT, revision_id: DR(2), source_digest: sha("other bytes") }) });
    const stage = await openRegisterStage();
    await waitFor(() => expect(reason()).toContain(STAGE_REGISTER_OTHER_BYTES), WAIT);
    expect(go().disabled).toBe(true);
    expect(within(stage).getByRole("button", { name: REGISTER_ON_03 })).toBeTruthy();
    expect(posts("/authoring/registrations")).toHaveLength(0);
  });
});
