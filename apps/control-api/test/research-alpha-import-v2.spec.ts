import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import { ResearchAlphaImportParseRequestSchema } from "../src/research/alpha-import.contract";
import type { ResearchAlphaAnalysisClient } from "../src/research/alpha-analysis.client";
import { ResearchAlphaImportService } from "../src/research/alpha-import.service";
import { projectResearchAlphaVersionDeclaration } from "../src/research/alpha-version-declaration";
import type { ResearchScope } from "../src/research/contracts";
import type { ResearchMetadataRepository } from "../src/research/repository";

describe("Phase 2B Alpha Import v2 & .zip bundle contract", () => {
  it("projects research.alpha-source.v2 declarations with up to 64 parameters while keeping v1 bounded at 12", () => {
    const paramSpace20 = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`p_${i}`, { kind: "fixed", value: i }]),
    );
    const v2 = projectResearchAlphaVersionDeclaration(
      {
        schema_version: "research.alpha-source.v2",
        version: "2.1.0",
        entrypoint: "generate_signals",
        timeframes: ["1h"],
        required_columns: ["open", "high", "low", "close", "volume"],
        warmup_bars: 300,
        determinism: { seed_required: true },
        parameter_space: paramSpace20,
      },
      "generate_signals",
    );
    expect(Object.keys(v2.parameter_space)).toHaveLength(20);

    expect(() =>
      projectResearchAlphaVersionDeclaration(
        {
          schema_version: "research.alpha-source.v1",
          entrypoint: "generate_signals",
          timeframes: ["1h"],
          required_columns: ["open", "high", "low", "close", "volume"],
          warmup_bars: 300,
          determinism: { seed_required: true },
          parameter_space: paramSpace20,
        },
        "generate_signals",
      ),
    ).toThrow(/parameter_space/);
  });

  it("validates both .py source_text and .zip bundle_base64 parse requests", () => {
    expect(
      ResearchAlphaImportParseRequestSchema.safeParse({
        original_filename: "alpha.py",
        source_text: "ALPHA_CONTRACT = {}",
      }).success,
    ).toBe(true);
    expect(
      ResearchAlphaImportParseRequestSchema.safeParse({
        original_filename: "v2_1_okx.zip",
        bundle_base64: "UEsDBBQAAAAIAAAAAAAAAAAAAAAAAAAA",
      }).success,
    ).toBe(true);
    expect(
      ResearchAlphaImportParseRequestSchema.safeParse({
        original_filename: "v2_1_okx.txt",
        bundle_base64: "UEsDBBQAAAAIAAAAAAAAAAAAAAAAAAAA",
      }).success,
    ).toBe(false);
  });

  it("normalizes .zip bundle and delegates to parse() + custody storage with bundle_metadata", async () => {
    const sourceText = 'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v2"}\ndef generate_signals(c): return c\n';
    const digest = createHash("sha256").update(Buffer.from(sourceText, "utf8")).digest("hex");
    const analysisDigest = "b".repeat(64);
    const expiresAt = new Date("2026-12-12T00:00:00Z");

    const normalizeBundle = vi.fn().mockResolvedValue({
      original_filename: "bb_scalping.py",
      source_text: sourceText,
      source_digest: digest,
      bundle_metadata: { bundle_sha256: "c".repeat(64), quantbt_version: "1.3.0", venue: "OKX" },
    });
    const analyze = vi.fn().mockResolvedValue({
      schema_version: "research.alpha-analysis.v1",
      source_digest: digest,
      analysis_digest: analysisDigest,
      parse_ok: true,
      declared_contract: { schema_version: "research.alpha-source.v2", version: "2.1.0", entrypoint: "generate_signals" },
      mirror: [],
      gate_facts: {
        contract_complete: true,
        contract_message: "ok",
        entrypoint_restricted_definition_load: true,
        entrypoint_message: "ok",
        parameter_space_sane: true,
        parameter_message: "ok",
        determinism_declared: true,
        determinism_message: "ok",
        data_contract_known: true,
        data_contract_message: "ok",
        no_lookahead_static_scan: true,
        no_lookahead_message: "ok",
      },
    });
    const storeAlphaImportSource = vi.fn().mockResolvedValue({
      sourceFileRef: "rasrc_1",
      sourceDigest: digest,
      analysisDigest,
      expiresAt,
    });

    const service = new ResearchAlphaImportService(
      {
        cleanupExpiredUnboundAlphaImportSources: vi.fn().mockResolvedValue(undefined),
        storeAlphaImportSource,
      } as unknown as ResearchMetadataRepository,
      { normalizeBundle, analyze } as unknown as ResearchAlphaAnalysisClient,
      { RESEARCH_ALPHA_IMPORT_TTL_SECONDS: 600, RESEARCH_ALPHA_IMPORT_MAXIMUM_ACTIVE_SOURCES_PER_ACTOR: 8 } as ControlApiConfig,
    );

    const res = await service.parseBundle(
      { userId: "u1" } as PortalUser,
      { workspaceId: "w1", actorUserId: "u1" } as ResearchScope,
      { originalFilename: "bb_scalping.zip", bundleBase64: "UEsDBBQAAAAIAAAAAAAAAAAAAAAAAAAA" },
      "req_1",
    );
    expect(res.source_file_ref).toBe("rasrc_1");
    expect(res.source_digest).toBe(digest);
    expect(res.bundle_metadata).toMatchObject({ quantbt_version: "1.3.0", venue: "OKX" });
  });
});
