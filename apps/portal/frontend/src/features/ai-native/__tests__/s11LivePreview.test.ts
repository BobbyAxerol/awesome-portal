/**
 * S11 lead · the PREVIEW subject (S11-B3, BR-53): a preview attempt
 * transition re-reads the preview and its draft's preview list, keyed exactly
 * as `draftKeys` keys them, and a subject of another kind is still ignored.
 */

import { describe, expect, it } from "vitest";

import type { AiNativeEvent } from "../api/types";
import { draftKeys } from "../state/drafts";
import { subjectKeys, subjectOf } from "../state/live";

const SID = "ses_aaaaaaaaaaaaaaaaaaaa";

function invalidated(subject: Record<string, unknown>): Pick<AiNativeEvent, "type" | "payload"> {
  return { type: "snapshot.invalidated", payload: { reason_code: "AUTHORING_CHANGED", subject } } as unknown as Pick<AiNativeEvent, "type" | "payload">;
}

describe("S11 · PREVIEW subject (BR-53)", () => {
  it("re-reads the preview and the draft's previews with the draftKeys shape", () => {
    const subject = subjectOf(invalidated({ kind: "PREVIEW", id: "pv_aaaaaaaaaaaaaaaaaaaa", parent_id: "dft_aaaaaaaaaaaaaaaaaaaa", revision: 2, state: "RUNNING" }));
    expect(subject?.kind).toBe("PREVIEW");
    expect(subjectKeys("u", "w", SID, subject!)).toEqual([draftKeys.preview("u", "w", "pv_aaaaaaaaaaaaaaaaaaaa"), draftKeys.previews("u", "w", "dft_aaaaaaaaaaaaaaaaaaaa")]);
  });

  it("without a draft it re-reads the preview only; an unknown kind stays ignored", () => {
    const subject = subjectOf(invalidated({ kind: "PREVIEW", id: "pv_bbbbbbbbbbbbbbbbbbbb", parent_id: null, revision: 1, state: "QUEUED" }));
    expect(subjectKeys("u", "w", SID, subject!)).toEqual([draftKeys.preview("u", "w", "pv_bbbbbbbbbbbbbbbbbbbb")]);
    expect(subjectOf(invalidated({ kind: "NEW_KIND", id: "x" }))).toBeNull();
  });
});
