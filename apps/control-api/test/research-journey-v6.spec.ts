/**
 * A3-G (A3 §12.1 B2, AP-03, U-R7) · Journey revision 6: the AI Native Loop
 * cards. Proves: revisions 3–5 keep their exact content and hashes; revision
 * 6 is revision 5 plus exactly four appended cards (one per named phase), each
 * an opaque `ai_native_*` key that needs neither a run nor an alpha; the
 * migration appends the exact pin and changes no historical row; the service
 * serves revision 6 and refuses a revision-5 (or any other) registry pin
 * before it reads anything else.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ResearchFoundationService } from "../src/research/foundation.service";
import { RESEARCH_JOURNEY_DESCRIPTOR as v5, RESEARCH_JOURNEY_DESCRIPTOR_SHA256 as v5Hash } from "../src/research/journey.descriptor.v5";
import { RESEARCH_JOURNEY_DESCRIPTOR as v6, RESEARCH_JOURNEY_DESCRIPTOR_SHA256 as v6Hash } from "../src/research/journey.descriptor.v6";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const fixture = (revision: number) => JSON.parse(readFileSync(resolve(contractsRoot,
  `fixtures/research-foundation.journey-v${revision}.valid.json`), "utf8"));
const scope = { workspaceId: "journey-workspace", actorUserId: "journey-member" };
const registry = { descriptorId: "quantbt_journey", schemaVersion: "research.journey.v1", revision: 6, contentSha256: v6Hash };

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, nested]) => `${JSON.stringify(key)}:${canonical(nested)}`).join(",")}}`;
  return JSON.stringify(value);
}
const sha = (value: unknown) => createHash("sha256").update(canonical(value), "utf8").digest("hex");
function makeService(overrides = {}) {
  const repository = { loadJourneyDescriptor: vi.fn(async () => ({ ...registry, ...overrides })), isTrialAmbiguous: vi.fn(async () => false) };
  const atlasClient = { read: vi.fn() };
  return { service: new ResearchFoundationService(repository as never, atlasClient as never, {} as never), repository, atlasClient };
}

const APPENDED: Record<string, string> = {
  access_command: "ai_native_loop", alpha_intake: "ai_native_next", pick_run: "ai_native_start", evidence: "ai_native_read",
};

describe("A3-G · immutable Journey v6 with the AI Native Loop cards", () => {
  it("keeps v5 exact and gives v6 its own canonical hash, equal to its fixture", () => {
    expect(v5Hash).toBe("7e408074d63ee35cf3074de84a70d98d5481472df31d38c8a6c3ab91da01c9be");
    const { content_sha256, ...stored } = fixture(6).descriptor;
    expect(stored).toEqual(v6);
    expect(sha(v6)).toBe(v6Hash);
    expect(content_sha256).toBe(v6Hash);
    expect(v6Hash).toBe("291b1e13edbb9d7b9ca81d54b086e1eade47b16ccc94e2d94c9d3cb1ba6a37ba");
  });

  it("is v5 plus four appended cards; every other phase, card and mapping row is unchanged", () => {
    expect(v6.phases).toHaveLength(v5.phases.length);
    expect(v6.mapping).toEqual(v5.mapping);
    v6.phases.forEach((phase, index) => {
      const previous = v5.phases[index]!;
      const { cards, ...identity } = phase;
      const { cards: previousCards, ...previousIdentity } = previous;
      expect(identity).toEqual(previousIdentity);
      const added = APPENDED[phase.phase_id];
      expect(cards.slice(0, previousCards.length)).toEqual(previousCards);
      expect(cards.length).toBe(previousCards.length + (added ? 1 : 0));
      if (added) {
        expect(cards.at(-1)).toMatchObject({ target_kind: "RESEARCH_SCREEN", target_key: added, availability: "AVAILABLE",
          requires_run: false, requires_alpha: false, target_fragment: null });
        expect(cards.length).toBeLessThanOrEqual(12); // the OpenAPI maxItems of a phase
      }
    });
    expect(v6.phases.flatMap((phase) => phase.cards)).toHaveLength(28 + 4);
  });

  it("publishes only opaque keys: no URL, no private route, no authority", () => {
    for (const card of v6.phases.flatMap((phase) => phase.cards)) expect(card.target_key).toMatch(/^[a-z][a-z0-9_]*$/);
    for (const forbidden of ["https://", "//", "../", "/internal/", "/research/quantbt/ai-native", "FEATURE_AI_NATIVE"]) {
      expect(JSON.stringify(v6)).not.toContain(forbidden);
    }
  });

  it("appends the exact immutable v6 registry pin without updating historical rows", () => {
    const migration = readFileSync(resolve(__dirname, "../migrations/1723680000198_ai-native-journey-descriptor-v6.sql"), "utf8");
    expect(migration).toContain("INSERT INTO research.journey_descriptor_registry");
    expect(migration).toContain("'quantbt_journey', 'research.journey.v1', 6");
    expect(migration).toContain(v6Hash);
    expect(migration).not.toMatch(/\b(UPDATE|DELETE|DROP|TRUNCATE)\b/i);
  });

  it("serves the canonical v6 response from a scoped read with no Atlas request", async () => {
    const { service, repository, atlasClient } = makeService();
    expect(await service.journey(scope, {})).toEqual(fixture(6));
    expect(repository.loadJourneyDescriptor).toHaveBeenCalledExactlyOnceWith(scope);
    expect(atlasClient.read).not.toHaveBeenCalled();
  });

  it.each([{ revision: 5, contentSha256: v5Hash }, { revision: 5 }, { revision: 7 }, { contentSha256: v5Hash }])(
    "refuses a registry pin mismatch %j (a database not migrated to 198) with the typed 503", async (mismatch) => {
      const { service, repository } = makeService(mismatch);
      await expect(service.journey(scope, { run_id: "run_one", trial: "trial_one" }))
        .rejects.toMatchObject({ status: 503, code: "RESEARCH_FOUNDATION_DESCRIPTOR_MISMATCH" });
      expect(repository.isTrialAmbiguous).not.toHaveBeenCalled();
    });
});
