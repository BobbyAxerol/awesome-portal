import { createHash } from "node:crypto";

import {
  RESEARCH_JOURNEY_DESCRIPTOR as previous,
  RESEARCH_JOURNEY_DESCRIPTOR_ID,
  RESEARCH_JOURNEY_SCHEMA_VERSION,
  type ResearchJourneyDescriptorV5,
} from "./journey.descriptor.v5";
import type { ResearchJourneyCardV4 } from "./journey.descriptor.v4";

export { RESEARCH_JOURNEY_DESCRIPTOR_ID, RESEARCH_JOURNEY_SCHEMA_VERSION };
export const RESEARCH_JOURNEY_DESCRIPTOR_REVISION = 6;
export type ResearchJourneyDescriptorV6 = Omit<ResearchJourneyDescriptorV5, "revision"> & {
  revision: typeof RESEARCH_JOURNEY_DESCRIPTOR_REVISION;
};

// A3-G (A3 §12.1 B2, AP-03, U-R7): V3–V5 remain immutable. Revision 6 appends
// one AI Native Loop card to four existing phases; every revision-5 card,
// phase and mapping row is unchanged. The cards need neither a run nor an
// alpha (each AI Native screen has a cold entry), so `requires_run` and
// `requires_alpha` are false; the browser's route table decides where a key
// opens and whether a run in scope binds it. AVAILABLE is the mounted-product
// state; whether the server serves AI Native right now is the shell's runtime
// read (`aiNativeAvailabilityGetV1`), never this static descriptor.
const appended: Readonly<Record<string, ResearchJourneyCardV4>> = {
  access_command: aiNativeCard("ai-native-loop", "AI Native Loop", "agent-assisted loop over QuantBT evidence: start, write, refine, verify, read results, next version", "ai_native_loop"),
  alpha_intake: aiNativeCard("ai-native-next", "AI Native · Next version", "pick an alpha and its version, then plan the next one with the agent; nothing is registered until you approve", "ai_native_next"),
  pick_run: aiNativeCard("ai-native-start", "AI Native · Discuss a run", "open a research conversation, with the run in scope when one is picked; nothing is created before your first Send", "ai_native_start"),
  evidence: aiNativeCard("ai-native-read", "AI Native · Read results", "read a session's or an alpha's QuantBT results with the agent: claims, cited metrics, what is missing", "ai_native_read"),
};

function aiNativeCard(card_id: string, title: string, description: string, target_key: string): ResearchJourneyCardV4 {
  return { card_id, title, description, target_kind: "RESEARCH_SCREEN", target_key, availability: "AVAILABLE", requires_run: false, target_fragment: null, requires_alpha: false };
}

export const RESEARCH_JOURNEY_DESCRIPTOR: ResearchJourneyDescriptorV6 = Object.freeze({
  ...previous,
  revision: RESEARCH_JOURNEY_DESCRIPTOR_REVISION,
  phases: previous.phases.map((phase) => {
    const card = appended[phase.phase_id];
    return card ? { ...phase, cards: [...phase.cards, card] } : phase;
  }),
});

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, nested]) => JSON.stringify(key) + ":" + canonicalize(nested)).join(",") + "}";
  }
  return JSON.stringify(value);
}
export const RESEARCH_JOURNEY_DESCRIPTOR_SHA256 = createHash("sha256")
  .update(canonicalize(RESEARCH_JOURNEY_DESCRIPTOR), "utf8").digest("hex");
