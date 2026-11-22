/**
 * S11-C2 · the BRANCH subject (B4-F15-05): a branch created from this session
 * announces `snapshot.invalidated` BRANCH_CHANGED with subject BRANCH; the
 * client re-reads this session's branch list (the `aiNativeKeys.branches`
 * key 06 holds) and the snapshot, nothing else, and still ignores a kind it
 * does not know.
 */

import { describe, expect, it } from "vitest";

import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeEvent } from "../api/types";
import { readsOf, subjectKeys, subjectOf } from "../state/live";

const SID = "ses_aaaaaaaaaaaaaaaaaaaa";

function invalidated(subject: Record<string, unknown>): Pick<AiNativeEvent, "type" | "payload"> {
  return { type: "snapshot.invalidated", payload: { reason_code: "BRANCH_CHANGED", subject } } as unknown as Pick<AiNativeEvent, "type" | "payload">;
}

describe("S11-C2 · BRANCH subject (B4-F15-05)", () => {
  it("re-reads the parent session's branch list and the snapshot", () => {
    expect(readsOf("BRANCH_CHANGED")).toEqual(["snapshot", "subject"]);
    const subject = subjectOf(invalidated({ kind: "BRANCH", id: "brn_aaaaaaaaaaaaaaaaaaaa", parent_id: "ses_bbbbbbbbbbbbbbbbbbbb", revision: null, state: "CREATED" }));
    expect(subject?.kind).toBe("BRANCH");
    expect(subjectKeys("u", "w", SID, subject!)).toEqual([aiNativeKeys.branches("u", "w", SID)]);
  });

  it("an unknown subject kind stays ignored", () => {
    expect(subjectOf(invalidated({ kind: "NEW_KIND", id: "x" }))).toBeNull();
  });
});
