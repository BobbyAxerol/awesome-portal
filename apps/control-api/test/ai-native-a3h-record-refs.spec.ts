/**
 * A3-H · C1 (A3 §8.5): bounded `record_refs` on the READ_RECEIPT of `aiNativeProfileGetV1` (profiles.read and research.diagnose), no database.
 *
 * - profiles.read: the receipt names the records the model was given (BODY, or TOMBSTONE for a retracted one), the records on the page the
 *   tool budget cut (NOT_DELIVERED) and the kinds with more records than the page (beyond_page); `row_count` counts what reached the model.
 * - research.diagnose: the receipt names the records its document cites (ID_ONLY: ids and stances, never a body).
 * - A receipt is ids only: a follow-up read re-reads the profile with the reader's current access, so a lost alpha or a lost membership
 *   refuses it whatever the receipt says. No second receipt table: the refs ride on the card of the tool.call.completed event.
 */

import { describe, expect, it } from "vitest";

import { newAiNativeId } from "../src/ai-native/ids";
import { MEMORY_TOOL_MAX_CHARS } from "../src/ai-native/memory/memory.tools.args";
import { PROFILE_PAGE_LIMIT } from "../src/ai-native/profile/profile.service";
import { AiNativeReadReceiptSchema, type AiNativeReadReceipt } from "../src/ai-native/session.contract";
import { ALPHA, harness, observation, RUN_A, seedSmall, USER, WS } from "./ai-native-a3h.harness";
import { openApiValidator } from "./research-rf05-openapi";

const receiptOf = (card: unknown): AiNativeReadReceipt => {
  const parsed = AiNativeReadReceiptSchema.safeParse(card);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
  openApiValidator("ai-native-session.openapi.json", "AiNativeReadReceipt").assert(card);
  return parsed.data;
};
const itemsOf = (receipt: AiNativeReadReceipt) => Object.fromEntries((receipt.record_refs?.items ?? []).map((item) => [item.record_id, `${item.kind}:${item.delivery}`]));

describe("A3-H · C1 profiles.read names the records it gave the model", () => {
  it("lists every record on the page: BODY, TOMBSTONE for a retracted one; row_count is what reached the model; schema-valid (zod + OpenAPI)", async () => {
    const h = harness();
    const ids = await seedSmall(h);
    const out = await h.tools.execute("profiles.read", { alpha_id: ALPHA }, h.context());
    const receipt = receiptOf(out.card);
    expect(itemsOf(receipt)).toEqual({ [ids.o1]: "OBSERVATION:BODY", [ids.o2]: "OBSERVATION:TOMBSTONE", [ids.a1]: "ASSESSMENT:BODY" });
    expect(receipt.record_refs).toMatchObject({ page_limit: PROFILE_PAGE_LIMIT, beyond_page: [], complete: true });
    expect([receipt.row_count, receipt.complete, receipt.truncated]).toEqual([3, true, false]);
    // The content the model got holds the same ids (the receipt describes the read, it does not add to it).
    for (const id of Object.keys(itemsOf(receipt))) expect(out.content).toContain(id);
  });

  it("a records section the tool budget cut is NOT_DELIVERED (row_count 0, never the page size); more than a page is beyond_page; the list stays bounded", async () => {
    const h = harness();
    const long = "x".repeat(400);
    const observations: string[] = [];
    for (let index = 0; index < PROFILE_PAGE_LIMIT + 3; index += 1) {
      const id = newAiNativeId("obs");
      observations.push(id);
      await h.record({ record_id: id, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_A, session_id: null, body: observation(id, `${index} ${long}`) });
    }
    const out = await h.tools.execute("profiles.read", { alpha_id: ALPHA }, h.context());
    expect(out.content.length).toBeLessThanOrEqual(MEMORY_TOOL_MAX_CHARS);
    expect(out.content).not.toContain(observations.at(-1));
    const receipt = receiptOf(out.card);
    const deliveries = new Set(Object.values(itemsOf(receipt)));
    expect([...deliveries]).toEqual(["OBSERVATION:NOT_DELIVERED"]);
    expect(receipt.record_refs!.items).toHaveLength(PROFILE_PAGE_LIMIT);
    expect(receipt.record_refs).toMatchObject({ beyond_page: ["OBSERVATION"], complete: false });
    expect([receipt.row_count, receipt.complete, receipt.truncated]).toEqual([0, false, true]);
  });

  it("an empty profile is a complete read of zero records (no refs invented)", async () => {
    const h = harness();
    const receipt = receiptOf((await h.tools.execute("profiles.read", { alpha_id: ALPHA }, h.context())).card);
    expect(receipt.record_refs).toEqual({ items: [], page_limit: PROFILE_PAGE_LIMIT, beyond_page: [], complete: true });
    expect(receipt.row_count).toBe(0);
  });
});

describe("A3-H · C1 research.diagnose names the records its document cites", () => {
  it("cites ids only (ID_ONLY), the retracted observation it excluded too; indirect_evidence stays false", async () => {
    const h = harness();
    const ids = await seedSmall(h);
    const uncited = newAiNativeId("obs");
    await h.record({ record_id: uncited, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_A, session_id: null, body: observation(uncited) });
    const out = await h.tools.execute("research.diagnose", { alpha_id: ALPHA, intent: "COST_VS_SIGNAL", run_ids: [RUN_A] }, h.context());
    const receipt = receiptOf(out.card);
    expect(receipt.indirect_evidence).toBe(false);
    expect(itemsOf(receipt)).toEqual({ [ids.a1]: "ASSESSMENT:ID_ONLY", [ids.o1]: "OBSERVATION:ID_ONLY", [ids.o2]: "OBSERVATION:ID_ONLY" });
    expect(receipt.record_refs).toMatchObject({ page_limit: PROFILE_PAGE_LIMIT, beyond_page: [], complete: true });
    expect(receipt.row_count).toBe(3);
  });
});

describe("A3-H · C1 a receipt never grants a follow-up read", () => {
  it("the profile behind the refs is re-read with current access: a denied alpha and a lost membership both refuse it", async () => {
    const h = harness();
    await seedSmall(h);
    const receipt = receiptOf((await h.tools.execute("profiles.read", { alpha_id: ALPHA }, h.context())).card);
    expect(receipt.record_refs!.items.length).toBeGreaterThan(0);
    expect((await h.profileService.profile(USER, WS, ALPHA, undefined)).body.alpha_id).toBe(ALPHA);
    h.access.denied.add(ALPHA);
    await expect(h.profileService.profile(USER, WS, ALPHA, undefined)).rejects.toMatchObject({ status: 404 });
    await expect(h.tools.execute("profiles.read", { alpha_id: ALPHA }, h.context())).rejects.toMatchObject({ outcome: "FAILED" });
    h.access.denied.clear();
    h.profiles.removeMember(WS, USER.actorUserId);
    await expect(h.profileService.profile(USER, WS, ALPHA, undefined)).rejects.toMatchObject({ status: 404 });
  });
});
