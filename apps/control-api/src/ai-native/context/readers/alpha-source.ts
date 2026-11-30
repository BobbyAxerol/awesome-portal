/**
 * A3 U-R3 (BR-11, A3 §5.4) · reader of the source text of one registered
 * AlphaVersion, including a version registered outside AI Native (Alpha
 * Import), for the agent tool `research.read_alpha_source` (pinned
 * ALPHA_VERSION, egress SOURCE) and the 02 / 03 read-only editor route.
 *
 * The REAL reader re-checks membership and asks
 * `ResearchAlphaImportService.registeredSource`, which reads the immutable
 * stored bytes (`research.import_sources`, retained with the version) and
 * checks alpha/version association, digest, size and encoding. Its typed
 * outcomes pass through unchanged: AVAILABLE with text, NOT_PUBLISHED (the
 * built-in kernel, or a pre-import P03 row, has no stored bytes) or REFUSED (retention gone,
 * digest mismatch, too large, not UTF-8) with no text. Digests leave as
 * `sha256:<hex>`, the AI Native spelling.
 *
 * The FIXTURE reader has no contracts fixture of source bytes and answers
 * NOT_AVAILABLE_IN_FIXTURE.
 *
 * What it never does: read a protected table directly, copy the bytes into a
 * draft, write anything, or tell a forbidden version from a missing one.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { WorkspacesRepository } from "../../../repos/workspaces";
import { ResearchAlphaImportService, type ResearchRegisteredAlphaSource } from "../../../research/alpha-import.service";
import { AiNativeReadError, assertReaderMember, classifyResearchReadError, type ReaderInput, type ReaderSourceKind } from "./receipt";

export const AI_NATIVE_REGISTERED_SOURCE_READER = Symbol("AI_NATIVE_REGISTERED_SOURCE_READER");
export const REGISTERED_SOURCE_OPERATION_ID = "aiNativeRegisteredSourceGetV1";

export interface RegisteredSourceReadInput extends ReaderInput {
  /** null: the version id alone (unique in its workspace) names it, as a draft origin does. */
  alphaId: string | null;
  alphaVersionId: string;
}

/** The producer answer with AI Native digests (`sha256:<hex>`); FIXTURE has its own absence. */
export type RegisteredSourceRead =
  | (Omit<Extract<ResearchRegisteredAlphaSource, { state: "AVAILABLE" }>, "source_digest"> & { source_digest: string })
  | (Omit<Extract<ResearchRegisteredAlphaSource, { state: "NOT_PUBLISHED" }>, "code_digest"> & { code_digest: string })
  | (Omit<Extract<ResearchRegisteredAlphaSource, { state: "REFUSED" }>, "code_digest"> & { code_digest: string })
  | { state: "NOT_AVAILABLE_IN_FIXTURE"; alpha_id: string | null; alpha_version_id: string; reason_code: "NOT_AVAILABLE_IN_FIXTURE" };

export interface AiNativeRegisteredSourceReader {
  readonly kind: ReaderSourceKind;
  read(input: RegisteredSourceReadInput): Promise<RegisteredSourceRead>;
}

const prefixed = (hex: string) => `sha256:${hex}`;

@Injectable()
export class ResearchRegisteredSourceReader implements AiNativeRegisteredSourceReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
    @Optional() @Inject(ResearchAlphaImportService) private readonly imports: Pick<ResearchAlphaImportService, "registeredSource"> | null = null,
  ) {}

  async read(input: RegisteredSourceReadInput): Promise<RegisteredSourceRead> {
    await assertReaderMember(this.workspaces, input);
    if (!this.imports) throw new AiNativeReadError("UNAVAILABLE");
    let read: ResearchRegisteredAlphaSource;
    try {
      read = await this.imports.registeredSource({ workspaceId: input.workspaceId, actorUserId: input.actorUserId },
        { alphaId: input.alphaId, alphaVersionId: input.alphaVersionId });
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    if ((input.alphaId !== null && read.alpha_id !== input.alphaId) || read.alpha_version_id !== input.alphaVersionId) throw new AiNativeReadError("UNAVAILABLE");
    if (read.state === "AVAILABLE") return { ...read, source_digest: prefixed(read.source_digest) };
    return { ...read, code_digest: prefixed(read.code_digest) };
  }
}

export class FixtureRegisteredSourceReader implements AiNativeRegisteredSourceReader {
  readonly kind = "FIXTURE" as const;

  async read(input: RegisteredSourceReadInput): Promise<RegisteredSourceRead> {
    return { state: "NOT_AVAILABLE_IN_FIXTURE", alpha_id: input.alphaId, alpha_version_id: input.alphaVersionId, reason_code: "NOT_AVAILABLE_IN_FIXTURE" };
  }
}
