/**
 * AI Native lane · VS-E partial: a 01 session with a pinned run whose agent
 * turn read the Evidence Hub (an evidence card on `tool.call.completed`) →
 * Open evidence → the Research route → browser Back: the session scope, the
 * pins and the unsent composer draft are kept.
 *
 * Bodies: the FE fixture event builders (`ev`, `toolCompletedWithCard`,
 * `evidenceCard`) with the card's `revision` / `etag` raised to the contract
 * patterns (`p13r1_<64 hex>`, `W/"p13h1_<64 hex>"`; the FE fixture keeps
 * readable placeholders below them, and an `oos_observation_count` of 0 the
 * contract refuses as not positive). The Research route reads are the
 * Research lane's own e2e fixtures (`e2e/research-foundation/evidence-hub
 * .json`, `evidence-series-*.json`, `progress-read.json`,
 * `progress-console.json`, read only, answered the way `e2e/fixtures.ts`
 * answers them) and the FE `requestedSpec()` body. Entries from inside Research screens into AI Native are
 * NOT_APPLICABLE (BR-86).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AGENT_TRN, evidenceCard, readFixture, RUN_A, SID, TID, toolCompletedWithCard, TRN } from "../../src/features/ai-native/__tests__/fixtures";

import { FRONTEND } from "./paths";

import { type Reply, type RouteCtx, type Scenario } from "./stubs";
import type { World } from "./world";

export const EVIDENCE_REVISION = `p13r1_${"a1".repeat(32)}`;
export const EVIDENCE_ETAG = `W/"p13h1_${"b2".repeat(32)}"`;

export function seedEvidence(world: World): void {
  const s = world.newSession({ id: SID, title: "Read the pinned run", mode: "ASK", pinned: [{ ref_kind: "RUN", ref: RUN_A }] });
  const base = evidenceCard();
  const card = evidenceCard({ revision: EVIDENCE_REVISION, etag: EVIDENCE_ETAG, workspace_id: s.workspace_id, data: { ...base.data, oos_observation_count: 1440 } });
  const agent = (type: string, payload: Record<string, unknown>) => ({ task_id: TID, turn_id: AGENT_TRN, attempt_id: null, type, payload });
  const events = [
    { task_id: TID, turn_id: TRN, attempt_id: null, type: "turn.accepted", payload: { turn_id: TRN, task_id: TID, client_message_id: "cm-evidence-01", text: "Read the evidence of the pinned run", mode: "ASK", created_at_utc_ms: 1760000001000 } },
    agent("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }),
    agent("tool.call.requested", { tool_call_id: "tc_read_evidence_1", name: "research.read_evidence", effect_class: "READ_AUTHORIZED", arguments_complete: true, checkpoint_id: "chk_aaaaaaaaaaaaaaaaaaaa", summary: null }),
    agent("turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_interaction_id: null, notices: [] }),
    { ...agent("tool.call.completed", (toolCompletedWithCard(5, card) as unknown as { payload: Record<string, unknown> }).payload) },
    agent("turn.started", { step_index: 1, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "TOOL_RESULTS" }),
    agent("text.delta", { step_index: 1, block_index: 0, text: `Evidence of ${RUN_A} is COMPLETE.` }),
    agent("turn.completed", { terminal_reason: "END_TURN", pending_interaction_id: null, notices: [] }),
  ];
  for (const e of events) world.appendRaw(s, e);
  s.ext.origin = "ENGINE snapshot + FE_FIXTURE ev / toolCompletedWithCard (card revision / etag at contract pattern)";
}

const RF = join(FRONTEND, "e2e", "research-foundation");
const research = (file: string): Reply => ({ status: 200, body: JSON.parse(readFileSync(join(RF, file), "utf8")), origin: `REPO e2e/research-foundation/${file} (research lane fixture, read only)` });

export function evidenceRoutes(ctx: RouteCtx): Reply | null {
  const { method, path, url } = ctx;
  if (method !== "GET") return null;
  if (path.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence/series`)) {
    const kind = url.searchParams.get("kind");
    return research(kind === "MONTHLY_RETURNS" ? "evidence-series-monthly.json" : kind === "ROLLING_RETURNS_20" ? "evidence-series-rolling.json" : "evidence-series-equity.json");
  }
  if (path.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return { status: 404, body: { error: { code: "RESEARCH_CURRENT_SOURCE_NOT_ADMITTED", message: "This run was produced by the fixed P04 profile, which the retained-source lane does not admit." } }, origin: "REPO e2e/fixtures.ts current-source 404 (verbatim)" };
  if (path.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return research("evidence-hub.json");
  if (path.startsWith(`/api/v1/research/runs/${RUN_A}/progress`)) return research("progress-read.json");
  if (path.startsWith(`/api/v1/research/runs/${RUN_A}/console`)) return research("progress-console.json");
  if (path.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) {
    const spec = readFixture("available").requestedSpec;
    return { status: spec.status, body: spec.body, origin: "FE_FIXTURE requestedSpec() (research contract; the Research lane serves none)" };
  }
  return null;
}

export function evidenceScenario(): Scenario {
  return {
    name: "vs-e",
    world: { workspace: "ws1" },
    setup(world) {
      seedEvidence(world);
    },
    route: (ctx) => evidenceRoutes(ctx),
  };
}
