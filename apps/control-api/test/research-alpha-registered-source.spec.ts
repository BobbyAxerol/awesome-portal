/**
 * A3 U-R3 (BR-11, A3 §5.4) · `ResearchAlphaImportService.registeredSource`:
 * exact stored bytes of a registered version, or a typed outcome with no
 * text. Faults: forbidden workspace, wrong alpha/version association, digest
 * mismatch, retention gone, oversize, not UTF-8, built-in kernel. The DB half
 * is `ai-native-a3b-registered-source.db.spec.ts`.
 */

import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { ResearchAlphaImportService } from "../src/research/alpha-import.service";

const scope = { workspaceId: "ws_src", actorUserId: "usr_src" };
const SOURCE = 'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v1", "entrypoint": "alpha"}\n\ndef alpha(context):\n    return {}\n';
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function row(over: Record<string, unknown> = {}) {
  const bytes = Buffer.from(SOURCE, "utf8");
  return { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0", codeDigest: sha(bytes), entrypoint: "alpha",
    lifecycleState: "DRAFT", registeredAt: new Date(1_790_000_000_000), hasSourceRef: true, sourceBytes: bytes, sourceDigest: sha(bytes), ...over };
}

function subject(value: unknown) {
  const repository = { loadRegisteredAlphaSource: vi.fn(async () => (value instanceof Error ? Promise.reject(value) : value)) };
  return { service: new ResearchAlphaImportService(repository as never, {} as never, {} as never), repository };
}

describe("A3 U-R3 · registeredSource", () => {
  it("answers the exact stored text with its digest, size, retention and provenance", async () => {
    const { service, repository } = subject(row());
    const read = await service.registeredSource(scope, { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0" });
    expect(read).toEqual({ state: "AVAILABLE", alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0", source_digest: sha(Buffer.from(SOURCE)),
      byte_length: Buffer.byteLength(SOURCE), source_text: SOURCE, entrypoint: "alpha", lifecycle_state: "DRAFT", registered_at_utc_ms: 1_790_000_000_000,
      origin: "ALPHA_IMPORT", retention: "RETAINED_WITH_VERSION" });
    expect(repository.loadRegisteredAlphaSource).toHaveBeenCalledWith(scope, { alphaVersionId: "av_imported_alpha_1_0_0" });
    // Without an alpha id (a draft origin names the version only) the stored association answers.
    expect(await service.registeredSource(scope, { alphaVersionId: "av_imported_alpha_1_0_0" })).toMatchObject({ state: "AVAILABLE", alpha_id: "imported-alpha" });
  });

  it("a version of another alpha (wrong association) and an unknown version are the same neutral 404", async () => {
    for (const value of [row({ alphaId: "other-alpha" }), null]) {
      const { service } = subject(value);
      await expect(service.registeredSource(scope, { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0" }))
        .rejects.toMatchObject({ code: "RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND", status: 404 });
    }
  });

  it("a forbidden workspace keeps the scoped 403 of the repository", async () => {
    const forbidden = Object.assign(new Error("Access denied."), { code: "RESEARCH_WORKSPACE_FORBIDDEN", status: 403 });
    const { service } = subject(forbidden);
    await expect(service.registeredSource(scope, { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0" })).rejects.toMatchObject({ status: 403 });
  });

  it("digest mismatch, retention gone, oversize and non-UTF-8 bytes are REFUSED with no text; the built-in kernel is NOT_PUBLISHED with its code digest", async () => {
    const bad = Buffer.from([0xff, 0xfe, 0x41]);
    const cases: Array<[Record<string, unknown>, string, number | undefined]> = [
      [{ sourceDigest: "b".repeat(64) }, "SOURCE_DIGEST_MISMATCH", undefined],
      [{ codeDigest: "c".repeat(64) }, "SOURCE_DIGEST_MISMATCH", undefined],
      [{ sourceBytes: Buffer.from(`${SOURCE}# tampered\n`) }, "SOURCE_DIGEST_MISMATCH", undefined],
      [{ sourceBytes: null, sourceDigest: null }, "SOURCE_RETENTION_GONE", undefined],
      [{}, "SOURCE_TOO_LARGE", 16],
      [{ sourceBytes: bad, sourceDigest: sha(bad), codeDigest: sha(bad) }, "SOURCE_NOT_UTF8", undefined],
    ];
    for (const [over, reason, maxBytes] of cases) {
      const { service } = subject(row(over));
      const read = await service.registeredSource(scope, { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0", ...(maxBytes ? { maxBytes } : {}) });
      expect(read).toMatchObject({ state: "REFUSED", reason_code: reason });
      expect(read).not.toHaveProperty("source_text");
      if (reason === "SOURCE_TOO_LARGE") expect(read).toMatchObject({ byte_length: Buffer.byteLength(SOURCE), max_bytes: 16 });
    }
    const { service } = subject(row({ hasSourceRef: false, sourceBytes: null, sourceDigest: null, alphaId: "delta-rsi-polynomial-alpha",
      alphaVersionId: "av_delta_rsi_polynomial_alpha_1_0_1", codeDigest: "3".repeat(64) }));
    expect(await service.registeredSource(scope, { alphaId: "delta-rsi-polynomial-alpha", alphaVersionId: "av_delta_rsi_polynomial_alpha_1_0_1" }))
      .toEqual({ state: "NOT_PUBLISHED", alpha_id: "delta-rsi-polynomial-alpha", alpha_version_id: "av_delta_rsi_polynomial_alpha_1_0_1", code_digest: "3".repeat(64),
        reason_code: "SOURCE_NOT_STORED" });
  });

  it("a caller cannot raise the byte bound above the import bound", async () => {
    const { service } = subject(row());
    expect(await service.registeredSource(scope, { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0", maxBytes: 10 * 1024 * 1024 }))
      .toMatchObject({ state: "AVAILABLE" });
    const big = Buffer.alloc(256 * 1024 + 1, 0x61);
    const over = subject(row({ sourceBytes: big, sourceDigest: sha(big), codeDigest: sha(big) }));
    expect(await over.service.registeredSource(scope, { alphaId: "imported-alpha", alphaVersionId: "av_imported_alpha_1_0_0", maxBytes: 10 * 1024 * 1024 }))
      .toMatchObject({ state: "REFUSED", reason_code: "SOURCE_TOO_LARGE", max_bytes: 256 * 1024 });
  });
});
