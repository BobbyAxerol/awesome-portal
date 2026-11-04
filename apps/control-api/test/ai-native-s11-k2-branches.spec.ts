/**
 * S11-K2 (C-L1) · a branch's pins are checked and copied on the same turn.
 *
 * `branches.create` re-checks the parent's pins for the creator outside the
 * write unit (the access port answers from in-process facts), then opens the
 * write unit. Before S11-K2 the write unit picked the settled turn again, so
 * a newer AGENT turn that settled in between gave the child that turn's pins
 * with a denied set built for the older turn's pins. The turn chosen by the
 * read unit is now carried into the write unit.
 */

import { describe, expect, it } from "vitest";

import { AiNativeBranchesService } from "../src/ai-native/branches/branches.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { refKey } from "../src/ai-native/context/manifest";
import type { AiNativeRefAccess } from "../src/ai-native/context/ref-access";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";

const WS = "ws_s11k2_branch";
const USER = { actorUserId: "usr_s11k2_branch" };
const RUN_OLD = `rrun_${"3".repeat(32)}`;
const RUN_NEW_DENIED = `rrun_${"4".repeat(32)}`;
let keySeq = 0;
const key = (prefix: string) => `s11k2-${prefix}-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  constructor(public t = 1_795_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

/** Denies RUN_NEW_DENIED; on its first call (between the read and the write unit) runs `between` once. */
class InterleavingAccess implements AiNativeRefAccess {
  readonly asked: string[][] = [];
  constructor(private between: (() => Promise<void>) | null) {}
  async deniedRefs(input: { refs: readonly AiNativeContextRef[] }): Promise<ReadonlySet<string>> {
    this.asked.push(input.refs.map(refKey));
    const run = this.between;
    this.between = null;
    if (run) await run();
    return new Set(input.refs.map(refKey).filter((item) => item === refKey({ ref_kind: "RUN", ref: RUN_NEW_DENIED })));
  }
}

function harness(between: (sessions: AiNativeMemoryStore, sessionId: string) => Promise<void>) {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const member of [sessions, profiles, experiments]) member.addMember(WS, USER.actorUserId);
  const clock = new StepClock();
  const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_BRANCHES: "true" };
  let parentId = "";
  const access = new InterleavingAccess(() => between(sessions, parentId));
  const branches = new AiNativeBranchesService(new AiNativeContextMemoryStore(sessions, profiles, experiments), clock, config as never, access);
  const sessionService = new AiNativeSessionService(sessions, new AiNativeEventsFanout(), clock);
  return {
    sessions, access, branches,
    createParent: async () => {
      parentId = (await sessionService.create(USER, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session.session_id;
      return parentId;
    },
  };
}

/** A finished CHAT task with a USER and an AGENT turn; the pins are bound to the task (the b4 spec's `settle`). */
async function settle(sessions: AiNativeMemoryStore, sessionId: string, at: number, pins: AiNativeContextRef[]) {
  return sessions.withSystem(async (tx) => {
    const session = await tx.getSession(sessionId);
    const context = await tx.getContext(sessionId, session!.context_revision);
    const taskId = newAiNativeId("tsk");
    await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
      binding: { context_revision: session!.context_revision, context_manifest_id: context!.context_manifest_ref, mode: "ASK", pinned_refs: pins },
      created_by: session!.owner_user_id, created_at: at, updated_at: at, stopped_at: null });
    let agentTurnId = "";
    for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
      const turnId = newAiNativeId("trn");
      await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
        text: `${role.toLowerCase()} turn`, context_manifest_ref: context!.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
      if (role === "AGENT") agentTurnId = turnId;
    }
    return agentTurnId;
  });
}

describe("S11-K2 · C-L1 branch pins are checked on the turn they are copied from", () => {
  it("a newer turn that settles between the access check and the write unit is not the branch point", async () => {
    const h = harness(async (sessions, sessionId) => {
      await settle(sessions, sessionId, 1_780_000_009_000, [{ ref_kind: "RUN", ref: RUN_NEW_DENIED }]);
    });
    const parent = await h.createParent();
    const first = await settle(h.sessions, parent, 1_780_000_000_000, [{ ref_kind: "RUN", ref: RUN_OLD }]);
    const created = await h.branches.create(USER, WS, parent, { idempotency_key: key("br") });
    // The access port was asked about the first turn's pins only.
    expect(h.access.asked).toEqual([[refKey({ ref_kind: "RUN", ref: RUN_OLD })]]);
    // The child starts at the turn whose pins were checked, with exactly those pins.
    expect(created.branch.parent_turn_id).toBe(first);
    const childContext = h.sessions.state.contexts.find((row) => row.session_id === created.child_session.session_id)!;
    expect(childContext.pinned_refs).toEqual([{ ref_kind: "RUN", ref: RUN_OLD }]);
  });

  it("an explicit parent_turn_id is unchanged; no settled turn at the check is still 409 even if one settles before the write", async () => {
    const named = harness(async () => undefined);
    const parent = await named.createParent();
    const older = await settle(named.sessions, parent, 1_780_000_000_000, [{ ref_kind: "RUN", ref: RUN_OLD }]);
    await settle(named.sessions, parent, 1_780_000_005_000, []);
    expect((await named.branches.create(USER, WS, parent, { parent_turn_id: older, idempotency_key: key("br") })).branch.parent_turn_id).toBe(older);

    const late = harness(async (sessions, sessionId) => {
      await settle(sessions, sessionId, 1_780_000_009_000, [{ ref_kind: "RUN", ref: RUN_NEW_DENIED }]);
    });
    const empty = await late.createParent();
    const refused = await late.branches.create(USER, WS, empty, { idempotency_key: key("br") }).then(() => null, (error: unknown) => error);
    expect(refused).toMatchObject({ code: "AI_NATIVE_BRANCH_PARENT_NOT_SETTLED", status: 409 });
    expect(late.sessions.state.branches ?? []).toHaveLength(0);
  });
});
