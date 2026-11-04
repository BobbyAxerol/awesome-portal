/**
 * Query keys are scoped by actor and workspace (HF-V1-14): user A's cached
 * sessions, snapshot or turns can never answer user B.
 */
import { describe, expect, it } from "vitest";

import { actorKey, aiNativeKeys, belongsToScope, SESSION_WORKSPACE } from "../api/queryKeys";
import { SID } from "./fixtures";

describe("ai-native query keys", () => {
  it("differ per actor for every key family", () => {
    const families = [
      (actor: string) => aiNativeKeys.sessions(actor, SESSION_WORKSPACE),
      (actor: string) => aiNativeKeys.snapshot(actor, SESSION_WORKSPACE, SID, "view-1"),
      (actor: string) => aiNativeKeys.usage(actor, SESSION_WORKSPACE, SID),
      (actor: string) => aiNativeKeys.activity(actor, SESSION_WORKSPACE, SID),
      (actor: string) => aiNativeKeys.capability(actor, SESSION_WORKSPACE, "datasets"),
    ];
    for (const key of families) {
      expect(JSON.stringify(key("user-a"))).not.toBe(JSON.stringify(key("user-b")));
      expect(key("user-a").slice(0, 3)).toEqual(["ai-native", "user-a", SESSION_WORKSPACE]);
    }
  });

  it("differ per workspace and per view context", () => {
    expect(aiNativeKeys.sessions("u", "ws1")).not.toEqual(aiNativeKeys.sessions("u", "ws2"));
    expect(aiNativeKeys.snapshot("u", "ws1", SID, "view-1")).not.toEqual(aiNativeKeys.snapshot("u", "ws1", SID, "view-2"));
  });

  it("refuse to build a key without a scope", () => {
    expect(() => aiNativeKeys.sessions("", SESSION_WORKSPACE)).toThrow();
    expect(() => aiNativeKeys.sessions("u", "")).toThrow();
  });

  it("let a cache sweep keep only the current identity's keys", () => {
    const a = aiNativeKeys.sessions("user-a", SESSION_WORKSPACE);
    expect(belongsToScope(a, "user-a", SESSION_WORKSPACE)).toBe(true);
    expect(belongsToScope(a, "user-b", SESSION_WORKSPACE)).toBe(false);
  });

  it("names a missing principal explicitly instead of an empty segment", () => {
    expect(actorKey(null)).toBe("@no-principal");
    expect(actorKey("p-1")).toBe("p-1");
  });
});
