/**
 * AI Native lane · VS-F: the provider fails after a completed tool call.
 *
 * The first Send of the session replays, on the live engine, `turn.started`
 * → `tool.call.requested` → `turn.completed AWAITING_TOOL_RESULTS` →
 * `tool.call.completed` with an evidence card → `turn.started` (step 1) →
 * `turn.failed PROVIDER_UNAVAILABLE` (retryable, NEW_ATTEMPT,
 * NONE_DISPATCHED); the task waits for input and `turns.retry` is offered.
 * Retry is one new attempt of the same agent turn (no new user turn, no
 * compute). The provider rows are the S8-B1 samples verbatim
 * (`capabilities-two-admitted` snapshot axis and `provider.*` affordances,
 * capabilities, `consent-page`, `actor-usage`, `preference-set` re-keyed to
 * this session); `provider.select` is offered only while no task runs (the
 * busy row is BUILT with the contract reason `AI_NATIVE_REASON_TASK_BUSY`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ActionAffordance, SessionSnapshot } from "../../src/features/ai-native/api/types";
import { evidenceCard, RUN_A, SID } from "../../src/features/ai-native/__tests__/fixtures";

import { CONTRACTS } from "./paths";
import { EVIDENCE_ETAG, EVIDENCE_REVISION } from "./sc-evidence";
import { ok, refuse, type Reply, type RouteCtx, type Scenario } from "./stubs";
import type { FailureFields, GatewayEvent, StubSession, World } from "./world";

const PROVIDER = join(CONTRACTS, "ai-native", "provider", "samples");
function providerSample<T>(name: string, op: string): T {
  const doc = JSON.parse(readFileSync(join(PROVIDER, `${name}.json`), "utf8")) as { responses: Record<string, unknown> };
  if (doc.responses[op] === undefined) throw new Error(`provider sample ${name} has no ${op}`);
  return structuredClone(doc.responses[op]) as T;
}

interface ProviderState {
  failed: boolean;
  preferences: number;
}

export function providerState(s: StubSession): ProviderState {
  return s.ext.provider as ProviderState;
}

/** The attempt's completed tool call, as the gateway persists it (FE evidence test shapes, contract-valid card). */
export function toolBeforeFailure(workspace: string): GatewayEvent[] {
  const base = evidenceCard();
  const card = evidenceCard({ revision: EVIDENCE_REVISION, etag: EVIDENCE_ETAG, workspace_id: workspace, data: { ...base.data, oos_observation_count: 1440 } });
  return [
    { type: "tool.call.requested", payload: { tool_call_id: "tc_read_evidence_1", name: "research.read_evidence", effect_class: "READ_AUTHORIZED", arguments_complete: true, checkpoint_id: "chk_aaaaaaaaaaaaaaaaaaaa", summary: null } },
    { type: "turn.completed", payload: { terminal_reason: "AWAITING_TOOL_RESULTS", pending_interaction_id: null, notices: [] } },
    { type: "tool.call.completed", payload: { tool_call_id: "tc_read_evidence_1", name: "research.read_evidence", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: `evidence of ${RUN_A} read`, card } },
    { type: "turn.started", payload: { step_index: 1, model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0", continuation_of: "TOOL_RESULTS" } },
  ];
}

function providerRows(s: StubSession): ActionAffordance[] {
  const two = providerSample<SessionSnapshot>((s.ext.providerAxis as string | undefined) ?? "capabilities-two-admitted", "aiNativeSessionSnapshotGetV1");
  const running = s.latestTask?.state === "RUNNING";
  return two.available_actions
    .filter((a) => a.action_id.startsWith("provider."))
    .map((a) =>
      a.action_id === "provider.select" && running
        ? ({ ...a, enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY", context_revision: s.context_revision } as ActionAffordance)
        : ({ ...a, context_revision: s.context_revision } as ActionAffordance),
    );
}

export function providerRoutes(ctx: RouteCtx): Reply | null {
  const { method, sub, world } = ctx;
  if (!sub) return null;
  const s = world.byId.get(SID);
  if (!s?.ext.provider) return null;
  const x = providerState(s);
  if (method === "GET" && sub.startsWith("/provider/capabilities")) return ok(providerSample("capabilities-two-admitted", "aiNativeProviderCapabilitiesGetV1"), "SAMPLE provider/capabilities-two-admitted#aiNativeProviderCapabilitiesGetV1");
  if (method === "GET" && sub.startsWith("/provider/consents")) return ok(providerSample("consent-page", "aiNativeEgressConsentListV1"), "SAMPLE provider/consent-page#aiNativeEgressConsentListV1");
  if (method === "GET" && sub.startsWith("/usage/actor")) return ok(providerSample("actor-usage", "aiNativeActorUsageGetV1"), "SAMPLE provider/actor-usage#aiNativeActorUsageGetV1");
  if (method === "POST" && sub === `/sessions/${SID}/provider`) {
    if (s.latestTask?.state === "RUNNING") return refuse(409, "AI_NATIVE_TASK_BUSY", "A task is running in this session.");
    x.preferences += 1;
    const body = ctx.body as { model_profile_ref?: string };
    const pref = { ...providerSample<Record<string, unknown>>("preference-set", "aiNativeSessionProviderSetV1"), session_id: SID, model_profile_ref: body?.model_profile_ref ?? "profile_test_adapter_b" };
    world.invalidate(s, "PROVIDER_CHANGED");
    return ok(pref, "SAMPLE provider/preference-set#aiNativeSessionProviderSetV1 (session id re-keyed)");
  }
  return null;
}

export interface ProviderOptions {
  /** The failure of the first turn (default PROVIDER_UNAVAILABLE after a completed tool). */
  code?: string;
  failure?: FailureFields;
  tool?: boolean;
  name?: string;
  /** The provider sample whose snapshot axis and `provider.*` rows are served (default capabilities-two-admitted). */
  axis?: string;
}

export function providerScenario(options: ProviderOptions = {}): Scenario {
  return {
    name: options.name ?? "vs-f",
    world: { workspace: "ws1", principal: "usr_prov_a" },
    setup(world: World) {
      const s = world.newSession({ id: SID, title: "Provider failure after a tool", mode: "ASK", pinned: [{ ref_kind: "RUN", ref: RUN_A }] });
      s.ext.provider = { failed: false, preferences: 0 } satisfies ProviderState;
      s.ext.origin = "ENGINE snapshot + SAMPLE provider/capabilities-two-admitted (provider axis and rows)";
      const two = providerSample<SessionSnapshot>(options.axis ?? "capabilities-two-admitted", "aiNativeSessionSnapshotGetV1");
      s.ext.providerAxis = options.axis ?? "capabilities-two-admitted";
      world.exts.push({
        name: "provider",
        snapshot: (sess, snap) => {
          if (!sess.ext.provider) return snap;
          const live = snap.available_actions.filter((a) => !a.action_id.startsWith("provider."));
          return { ...snap, axes: { ...snap.axes, provider: two.axes.provider }, available_actions: [...live, ...providerRows(sess)] };
        },
        transcriptFor: (sess) => {
          const x = sess.ext.provider as ProviderState | undefined;
          if (!x || x.failed) return null;
          x.failed = true;
          return { events: [], fail: options.code ?? "PROVIDER_UNAVAILABLE", failure: options.failure, before: options.tool === false ? [] : toolBeforeFailure(sess.workspace_id) };
        },
      });
    },
    route: (ctx) => providerRoutes(ctx),
  };
}
