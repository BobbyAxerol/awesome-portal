import { Inject, Injectable, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Pool } from "pg";

import { ControlApiConfig, querySigningKeys } from "../config";
import { KeysetCursorCodec, queryFingerprint } from "../query";
import { PortalUser } from "../domain";
import { newUlid } from "../id";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../tokens";
import { isAlphaGovernanceReviewer } from "./alpha-governance-authority";
import {
  researchAlphaImportAttestation,
  type ResearchAlphaActivateResponse,
  type ResearchAlphaAnalysis,
  type ResearchAlphaImportGateRow,
  type ResearchAlphaImportGatesResponse,
  type ResearchAlphaImportParseResponse,
  type ResearchAlphaImportRegisterResponse,
  type ResearchAlphaRegistryEntry,
  type ResearchAlphaRegistryListResponse,
} from "./alpha-import.contract";
import {
  projectResearchAlphaVersionDeclaration,
  ResearchAlphaVersionDeclarationError,
} from "./alpha-version-declaration";
import { ResearchAlphaAnalysisClient } from "./alpha-analysis.client";
import { ResearchAlphaImportError } from "./alpha-import.error";
import { type ResearchScope, ResearchMetadataError } from "./contracts";
import { ResearchMetadataRepository } from "./repository";
import { researchRunVersionPrecheck } from "./version-admission";
import {
  IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
  IMPORTED_ALPHA_ADAPTER_ID,
} from "./imported-alpha.profile";

const STATIC_SCAN_DISCLOSURE = "Static scan — runtime causality is proven per run at Stage 3/4." as const;
const SKIPPED_MESSAGE = "SKIPPED because a prior gate failed; no provisional registration is available.";
const GATE_NAMES = [
  "contract-complete",
  "entrypoint-importable",
  "digest-unique",
  "parameter-space-sane",
  "determinism-declared",
  "data-contract-known",
  "no-lookahead-static-scan",
] as const;

/** A3 U-R3: the import bound (`research.import_sources` CHECK 1…262 144 bytes); a caller may ask for less. */
export const RESEARCH_REGISTERED_SOURCE_MAX_BYTES = 256 * 1024;

/** A3 U-R3 (BR-11) · server-only answer of `registeredSource`; `code_digest` is the version's immutable sha256 (hex). */
export type ResearchRegisteredAlphaSource =
  | {
      state: "AVAILABLE"; alpha_id: string; alpha_version_id: string; source_digest: string; byte_length: number; source_text: string;
      entrypoint: string; lifecycle_state: string; registered_at_utc_ms: number; origin: "ALPHA_IMPORT"; retention: "RETAINED_WITH_VERSION";
    }
  | { state: "NOT_PUBLISHED"; alpha_id: string; alpha_version_id: string; code_digest: string; reason_code: "SOURCE_NOT_STORED" }
  | {
      state: "REFUSED"; alpha_id: string; alpha_version_id: string; code_digest: string;
      reason_code: "SOURCE_RETENTION_GONE" | "SOURCE_DIGEST_MISMATCH" | "SOURCE_TOO_LARGE" | "SOURCE_NOT_UTF8";
      byte_length?: number; max_bytes?: number;
    };

/**
 * This is deliberately the exact predicate enforced by `activate`, not a UI
 * hint derived from object lifecycle. The controller proves workspace
 * membership before either read or mutation reaches this service.
 */
export function mayActivateResearchAlpha(user: Pick<PortalUser, "role">): boolean {
  return user.role === "ADMIN";
}

@Injectable()
export class ResearchAlphaImportService {
  constructor(
    private readonly repository: ResearchMetadataRepository,
    private readonly analyzer: ResearchAlphaAnalysisClient,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Optional() @Inject(CONTROL_API_POOL) private readonly pool?: Pool,
  ) {}

  async parse(
    user: PortalUser,
    scope: ResearchScope,
    input: { originalFilename: string; sourceText: string; expectedSourceDigest?: string },
    requestId: string,
  ): Promise<ResearchAlphaImportParseResponse> {
    this.assertSourceSize(input.sourceText);
    if (input.expectedSourceDigest !== undefined &&
        input.expectedSourceDigest !== createHash("sha256").update(Buffer.from(input.sourceText, "utf8")).digest("hex")) {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_IMPORT_DIGEST_MISMATCH",
        "Submitted source bytes do not match the declared SHA-256 digest; reselect the exact file before parsing.",
        409,
      );
    }
    // Keep temporary single-file custody bounded even if a UI repeatedly
    // re-parses drafts. Only expired, unbound rows owned by this actor move.
    await this.repository.cleanupExpiredUnboundAlphaImportSources(
      scope,
      Math.min(8, this.config.RESEARCH_ALPHA_IMPORT_MAXIMUM_ACTIVE_SOURCES_PER_ACTOR),
    );
    const analysis = await this.analyzer.analyze(user, { ...input, requestId });
    this.assertExactAnalysis(input.sourceText, analysis);
    const expiresAt = new Date(Date.now() + this.config.RESEARCH_ALPHA_IMPORT_TTL_SECONDS * 1_000);
    const source = await this.repository.storeAlphaImportSource(scope, {
      sourceFileRef: newUlid("rasrc"),
      originalFilename: input.originalFilename,
      sourceBytes: Buffer.from(input.sourceText, "utf8"),
      sourceDigest: analysis.source_digest,
      analysisDigest: analysis.analysis_digest,
      declaredContract: analysis.declared_contract,
      parsedMirror: analysis.mirror,
      expiresAt,
      maximumActiveSources: this.config.RESEARCH_ALPHA_IMPORT_MAXIMUM_ACTIVE_SOURCES_PER_ACTOR,
    });
    return {
      schema_version: "research.alpha-source.v1",
      source_file_ref: source.sourceFileRef,
      source_digest: source.sourceDigest,
      analysis_digest: source.analysisDigest,
      parse_ok: analysis.parse_ok,
      expires_at_utc_ms: source.expiresAt.getTime(),
      mirror: analysis.mirror,
    };
  }

  async parseBundle(
    user: PortalUser,
    scope: ResearchScope,
    input: { originalFilename: string; bundleBase64: string },
    requestId: string,
  ): Promise<ResearchAlphaImportParseResponse> {
    const normalized = await this.analyzer.normalizeBundle(user, {
      originalFilename: input.originalFilename,
      bundleBase64: input.bundleBase64,
      requestId,
    });
    const parsed = await this.parse(
      user,
      scope,
      {
        originalFilename: normalized.original_filename,
        sourceText: normalized.source_text,
        expectedSourceDigest: normalized.source_digest,
      },
      requestId,
    );
    return {
      ...parsed,
      bundle_metadata: normalized.bundle_metadata,
    };
  }

  async gates(
    user: PortalUser,
    scope: ResearchScope,
    sourceFileRef: string,
    requestId: string,
  ): Promise<ResearchAlphaImportGatesResponse> {
    const source = await this.repository.loadAlphaImportSource(scope, sourceFileRef);
    const analysis = await this.analyzeStoredSource(user, source, requestId);
    const gates = await this.runOrderedGates(scope, analysis);
    const allPass = gates.every((gate) => gate.state === "PASS");
    const expiresAt = new Date(Math.min(
      source.expiresAt.getTime(),
      Date.now() + this.config.RESEARCH_ALPHA_IMPORT_TTL_SECONDS * 1_000,
    ));
    const receiptId = newUlid("rgate");
    await this.repository.recordAlphaImportGates(scope, {
      importSessionId: receiptId,
      sourceFileRef: source.sourceFileRef,
      sourceDigest: source.sourceDigest,
      sourceAnalysisDigest: source.analysisDigest,
      gateResults: {
        schema_version: "research.alpha-import-gates.v1",
        all_pass: allPass,
        gates,
        static_scan_disclosure: STATIC_SCAN_DISCLOSURE,
      },
      expiresAt,
    });
    return {
      schema_version: "research.alpha-import-gates.v1",
      gate_receipt_id: receiptId,
      source_file_ref: source.sourceFileRef,
      source_digest: source.sourceDigest,
      analysis_digest: source.analysisDigest,
      gates,
      all_pass: allPass,
      expires_at_utc_ms: expiresAt.getTime(),
      static_scan_disclosure: STATIC_SCAN_DISCLOSURE,
    };
  }

  async register(
    user: PortalUser,
    scope: ResearchScope,
    input: { sourceFileRef: string; alphaId: string; gateReceiptId?: string },
    requestId: string,
  ): Promise<ResearchAlphaImportRegisterResponse> {
    const source = await this.repository.loadAlphaImportSource(scope, input.sourceFileRef);
    // Re-run the private parser before durable registration. Immutable DB
    // bytes make TOCTOU impossible after this comparison; a stale or changed
    // parser result has to repeat parse/gates rather than bind a false receipt.
    const analysis = await this.analyzeStoredSource(user, source, requestId);
    if (!analysis.parse_ok || !analysis.gate_facts.contract_complete ||
        !analysis.gate_facts.entrypoint_restricted_definition_load ||
        !analysis.gate_facts.parameter_space_sane || !analysis.gate_facts.determinism_declared ||
        !analysis.gate_facts.data_contract_known || !analysis.gate_facts.no_lookahead_static_scan) {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_IMPORT_GATES_REQUIRED",
        "The exact source no longer satisfies the required parser facts; parse and run the gates again.",
        409,
      );
    }
    const version = analysis.declared_contract.version;
    const entrypoint = analysis.declared_contract.entrypoint;
    if (typeof version !== "string" || typeof entrypoint !== "string") {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_REJECTED", "Research Alpha analysis omitted its required contract identity.", 502);
    }
    const versionLabel = `av_${version.replaceAll(".", "_")}`;
    const alphaVersionId = `av_${input.alphaId.replaceAll("-", "_")}_${version.replaceAll(".", "_")}`;
    const registration = await this.repository.registerImportedAlphaVersion(scope, {
      alphaId: input.alphaId,
      name: input.alphaId,
      executionSubjectId: `research:${scope.workspaceId}:${input.alphaId}`,
      alphaVersionId,
      versionLabel,
      sourceFileRef: source.sourceFileRef,
      sourceDigest: source.sourceDigest,
      analysisDigest: source.analysisDigest,
      gateReceiptId: input.gateReceiptId,
      entrypoint,
      // Server-owned E17 binding permits evidence execution while DRAFT;
      // publication still requires the independent ACTIVE lifecycle.
      dependencyRef:
        analysis.declared_contract.schema_version === "research.alpha-source.v2"
          ? "research.alpha-source.v2:quantbt-130"
          : "research.alpha-source.v1:restricted-definition",
      declaredContract: analysis.declared_contract,
    }, {
      adapterId: IMPORTED_ALPHA_ADAPTER_ID,
      adapterContractDigest: IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
    });
    return {
      schema_version: "research.alpha-registration.v1",
      alpha_id: registration.alphaId,
      alpha_version_id: registration.alphaVersionId,
      version_label: versionLabel,
      source_digest: registration.sourceDigest,
      lifecycle_state: "DRAFT",
      supersedes: registration.supersedes,
      alpha_revision: registration.alphaRevision,
      replayed: registration.replayed,
      may_activate: mayActivateResearchAlpha(user),
      may_activate_reason: mayActivateResearchAlpha(user) ? null : "ROLE_NOT_ADMIN",
      import_attestation: researchAlphaImportAttestation(registration.sourceDigest),
    };
  }

  async activate(
    user: PortalUser,
    scope: ResearchScope,
    input: { alphaVersionId: string; expectedAlphaRevision: number },
  ): Promise<ResearchAlphaActivateResponse> {
    if (!mayActivateResearchAlpha(user)) {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_IMPORT_ACTIVATION_FORBIDDEN",
        "Only a Research workspace administrator may activate an AlphaVersion.",
        403,
      );
    }
    if (this.config.FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL === "true" && this.pool) {
      const reviewer = await isAlphaGovernanceReviewer(this.pool, user);
      if (!reviewer) {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_IMPORT_ACTIVATION_FORBIDDEN",
          "Direct activation requires an accepted Alpha Admission Letter reviewed by Bobby or Stan.",
          403,
        );
      }
    }
    const activation = await this.repository.activateImportedAlphaVersion(scope, input, {
      adapterId: IMPORTED_ALPHA_ADAPTER_ID,
      adapterContractDigest: IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
    });
    return {
      schema_version: "research.alpha-activation.v1",
      alpha_id: activation.alphaId,
      alpha_version_id: activation.alphaVersionId,
      lifecycle_state: "ACTIVE",
      superseded_alpha_version_id: activation.supersededAlphaVersionId,
      alpha_revision: activation.alphaRevision,
      replayed: activation.replayed,
    };
  }

  async list(
    user: PortalUser,
    scope: ResearchScope,
    alphaId?: string,
    workspaceIds?: readonly string[],
  ): Promise<readonly ResearchAlphaRegistryEntry[]> {
    return (await this.listPage(user, scope, alphaId, undefined, workspaceIds)).entries;
  }

  async listPage(
    user: PortalUser, scope: ResearchScope, alphaId?: string, cursor?: string, workspaceIds?: readonly string[],
  ): Promise<ResearchAlphaRegistryListResponse> {
    const normalizedWs = workspaceIds ? [...new Set(workspaceIds)].sort() : undefined;
    const multiWs = normalizedWs && normalizedWs.length > 0 ? normalizedWs : undefined;
    const resourceId = "research.alpha-registry.v1";
    const filters = [
      ...(alphaId ? [{ field: "alpha_id", op: "eq" as const, value: alphaId, values: [alphaId] }] : []),
      ...(multiWs ? [{ field: "workspace_ids", op: "in" as const, value: multiWs.join(","), values: multiWs }] : []),
    ];
    const fingerprint = queryFingerprint({
      resourceId, limit: 200,
      filters,
      sort: [{ field: "registered_at", direction: "desc" }, { field: "alpha_version_id", direction: "desc" }],
    });
    let boundary: { registeredAt: string; alphaVersionId: string } | null = null;
    if (cursor) {
      try {
        const [timestamp, versionId] = this.registryCursorCodec().decode(cursor, {
          resourceId, workspaceId: scope.workspaceId, direction: "after", queryFingerprint: fingerprint, boundarySize: 2,
        });
        if (typeof timestamp !== "string" || typeof versionId !== "string"
          || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(timestamp)
          || !Number.isFinite(Date.parse(timestamp)) || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/.test(versionId)) {
          throw new Error("invalid Alpha registry boundary");
        }
        boundary = { registeredAt: timestamp, alphaVersionId: versionId };
      } catch {
        throw new ResearchAlphaImportError("RESEARCH_ALPHA_REGISTRY_CURSOR_INVALID", "Alpha registry cursor is invalid or expired for this workspace or filter.", 400);
      }
    }
    const page = await this.repository.listImportedAlphaVersions(scope, alphaId, boundary, multiWs);
    const approvalRequired = this.config.FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL === "true";
    const reviewerAuthority = this.pool ? await isAlphaGovernanceReviewer(this.pool, user).catch(() => false) : false;
    const latestLetters = new Map<string, NonNullable<ResearchAlphaRegistryEntry["latest_admission_letter"]>>();
    if (this.pool && page.rows.length > 0) {
      try {
        const versionIds = Array.from(new Set(page.rows.map((r) => r.alphaVersionId)));
        const res = await this.pool.query<{
          version_id: string;
          letter_id: string;
          status: "PENDING" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";
          decided_by_username: string | null;
          decision_note: string | null;
          created_at: Date;
          decided_at: Date | null;
        }>(
          `SELECT DISTINCT ON (version_id)
                  version_id, letter_id, status, decided_by_username, decision_note, created_at, decided_at
             FROM research.alpha_admission_letters
            WHERE version_id = ANY($1::text[])
            ORDER BY version_id, created_at DESC`,
          [versionIds],
        );
        for (const lr of res.rows) {
          latestLetters.set(lr.version_id, {
            letter_id: lr.letter_id,
            status: lr.status,
            decided_by_username: lr.decided_by_username,
            decision_note: lr.decision_note,
            created_at_utc_ms: lr.created_at.getTime(),
            decided_at_utc_ms: lr.decided_at ? lr.decided_at.getTime() : null,
          });
        }
      } catch {
        // Ignore when running against pre-209 fixtures/mocks without alpha_admission_letters.
      }
    }
    try {
      const entries: ResearchAlphaRegistryEntry[] = page.rows.map((row) => {
        const runAdmission = researchRunVersionPrecheck(user, this.config, {
          alphaId: row.alphaId,
          alphaVersionId: row.alphaVersionId,
          lifecycleState: row.lifecycleState,
          declaredContract: row.declaredContract,
          entrypoint: row.entrypoint,
          sourceDigest: row.isImported ? row.sourceDigest : null,
          binding: row.binding,
        });
        const latestLetter = latestLetters.get(row.alphaVersionId) ?? null;
        const canDirectActivate = mayActivateResearchAlpha(user) &&
          (!approvalRequired || !this.pool || reviewerAuthority);
        return {
          alpha_id: row.alphaId,
          alpha_version_id: row.alphaVersionId,
          display_name: row.displayName,
          strategy_id: row.alphaId,
          source_digest: row.sourceDigest,
          supersedes: row.supersedes,
          supersedes_state: row.supersedesRecorded ? "RECORDED" : "HISTORICAL_NOT_RECORDED",
          version_label: row.versionLabel,
          lifecycle_state: row.lifecycleState,
          entrypoint: row.entrypoint,
          declaration: projectResearchAlphaVersionDeclaration(row.declaredContract, row.entrypoint),
          source_digest_prefix: row.sourceDigestPrefix,
          alpha_revision: row.alphaRevision,
          registered_at_utc_ms: row.registeredAt.getTime(),
          may_activate: canDirectActivate && row.isImported &&
            (row.lifecycleState === "DRAFT" || (row.lifecycleState === "ACTIVE" && row.isCurrentActive)),
          may_activate_reason: !mayActivateResearchAlpha(user) ? "ROLE_NOT_ADMIN"
            : !row.isImported ? "VERSION_NOT_IMPORTED"
            : approvalRequired && this.pool && !reviewerAuthority && row.lifecycleState === "DRAFT"
              ? "VERSION_NOT_ACTIVATABLE"
            : row.lifecycleState === "DRAFT" || (row.lifecycleState === "ACTIVE" && row.isCurrentActive)
              ? null
              : "VERSION_NOT_ACTIVATABLE",
          ...(this.pool ? {
            may_archive: reviewerAuthority && row.lifecycleState !== "RETIRED",
            may_request_admission: user.role === "ADMIN" && user.status === "ACTIVE" && row.isImported &&
              row.lifecycleState === "DRAFT" && latestLetter?.status !== "PENDING",
            admission_approval_required: approvalRequired,
            latest_admission_letter: latestLetter,
          } : {}),
          import_attestation: researchAlphaImportAttestation(row.sourceDigest),
          run_admission: { may_create_run: runAdmission.may_create_run, code: runAdmission.code },
          ...(row.workspaceId ? { workspace_id: row.workspaceId } : {}),
          ...(row.workspaceName !== undefined ? { workspace_name: row.workspaceName } : {}),
          ...(row.registeredBy
            ? {
                registered_by: {
                  user_id: row.registeredBy.userId,
                  username: row.registeredBy.username,
                  display_name: row.registeredBy.displayName,
                },
              }
            : {}),
        };
      });
      const last = page.rows[page.rows.length - 1];
      return {
        schema_version: "research.alpha-registry.v1", entries, total: page.total,
        next_cursor: page.hasMore && last ? this.registryCursorCodec().encode({
          resource_id: resourceId, workspace_id: scope.workspaceId, direction: "after",
          query_fingerprint: fingerprint, boundary: [last.registeredAtCursor, last.alphaVersionId],
        }) : null,
      };
    } catch (error) {
      if (error instanceof ResearchAlphaVersionDeclarationError) {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_IMPORT_ANALYSIS_REJECTED",
          "An immutable Alpha declaration is incompatible with the published safe registry contract.",
          502,
        );
      }
      throw error;
    }
  }

  /**
   * A3 U-R3 (BR-11): the source text of one registered AlphaVersion of this
   * workspace, server-only (no Research route; AI Native serves it under its
   * own ACL). Members read; a forbidden workspace keeps the scoped 403, an
   * unknown version or one of another alpha (when `alphaId` is given; a
   * version id is unique in its workspace) is the existing neutral 404.
   * Typed outcomes, never a partial or guessed text: a version with no bound
   * source row (the installed built-in kernel, a pre-P07 registration) has no
   * stored bytes here (`SOURCE_NOT_STORED`, its
   * code digest given); a bound source row that is gone, bytes whose sha256
   * is not the version's code digest, bytes over `maxBytes` or not UTF-8
   * are REFUSED with their reason and no text.
   */
  async registeredSource(
    scope: ResearchScope, input: { alphaId?: string | null; alphaVersionId: string; maxBytes?: number },
  ): Promise<ResearchRegisteredAlphaSource> {
    const maxBytes = Math.min(input.maxBytes ?? RESEARCH_REGISTERED_SOURCE_MAX_BYTES, RESEARCH_REGISTERED_SOURCE_MAX_BYTES);
    const row = await this.repository.loadRegisteredAlphaSource(scope, { alphaVersionId: input.alphaVersionId });
    if (!row || (input.alphaId != null && row.alphaId !== input.alphaId)) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND", "Alpha source was not found.", 404);
    }
    const ids = { alpha_id: row.alphaId, alpha_version_id: row.alphaVersionId };
    if (!row.hasSourceRef) return { state: "NOT_PUBLISHED", ...ids, code_digest: row.codeDigest, reason_code: "SOURCE_NOT_STORED" };
    if (row.sourceBytes === null || row.sourceDigest === null) return { state: "REFUSED", ...ids, code_digest: row.codeDigest, reason_code: "SOURCE_RETENTION_GONE" };
    const actual = createHash("sha256").update(row.sourceBytes).digest("hex");
    if (actual !== row.sourceDigest || actual !== row.codeDigest) {
      return { state: "REFUSED", ...ids, code_digest: row.codeDigest, reason_code: "SOURCE_DIGEST_MISMATCH" };
    }
    if (row.sourceBytes.byteLength > maxBytes) {
      return { state: "REFUSED", ...ids, code_digest: row.codeDigest, reason_code: "SOURCE_TOO_LARGE", byte_length: row.sourceBytes.byteLength, max_bytes: maxBytes };
    }
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(row.sourceBytes); }
    catch { return { state: "REFUSED", ...ids, code_digest: row.codeDigest, reason_code: "SOURCE_NOT_UTF8" }; }
    return {
      state: "AVAILABLE", ...ids, source_digest: actual, byte_length: row.sourceBytes.byteLength, source_text: text, entrypoint: row.entrypoint,
      lifecycle_state: row.lifecycleState, registered_at_utc_ms: row.registeredAt.getTime(), origin: "ALPHA_IMPORT", retention: "RETAINED_WITH_VERSION",
    };
  }

  private registryCursorCodec(): KeysetCursorCodec {
    return new KeysetCursorCodec({
      activeKeyId: this.config.QUERY_CURSOR_ACTIVE_KEY_ID,
      keys: querySigningKeys(this.config),
      ttlSeconds: this.config.QUERY_CURSOR_TTL_SECONDS,
    });
  }

  private async analyzeStoredSource(
    user: PortalUser,
    source: { originalFilename: string; sourceBytes: Buffer; sourceDigest: string; analysisDigest: string },
    requestId: string,
  ): Promise<ResearchAlphaAnalysis> {
    const sourceText = source.sourceBytes.toString("utf8");
    const analysis = await this.analyzer.analyze(user, {
      originalFilename: source.originalFilename,
      sourceText,
      requestId,
    });
    this.assertExactAnalysis(sourceText, analysis);
    if (analysis.source_digest !== source.sourceDigest || analysis.analysis_digest !== source.analysisDigest) {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_IMPORT_GATES_REQUIRED",
        "The source parser result changed; parse and gate the exact bytes again.",
        409,
      );
    }
    return analysis;
  }

  private async runOrderedGates(
    scope: ResearchScope,
    analysis: ResearchAlphaAnalysis,
  ): Promise<ResearchAlphaImportGateRow[]> {
    const gates: ResearchAlphaImportGateRow[] = [];
    let failed = false;
    const add = async (
      n: ResearchAlphaImportGateRow["n"],
      stateAndMessage: () => Promise<{ pass: boolean; message: string }>,
    ): Promise<void> => {
      const name = GATE_NAMES[n - 1];
      if (failed) {
        gates.push({ n, name, state: "SKIPPED", message: SKIPPED_MESSAGE, ms: 0, timing_source: null, analyser_us: null });
        return;
      }
      const started = performance.now();
      const outcome = await stateAndMessage();
      const localMs = performance.now() - started;
      // CG-P07-04: a parser gate's time is the analyser's own measurement of
      // that check (gate 1 includes the parse); gate 3 is timed here.
      const analyserUs = ANALYSER_TIMING_KEYS[n - 1]
        .reduce<number | null>((sum, key) => {
          const value = analysis.gate_timings_us?.[key];
          return typeof value === "number" ? (sum ?? 0) + value : sum;
        }, null);
      // `ms` stays the contract's whole milliseconds; `analyser_us` keeps precision.
      const ms = Math.max(0, Math.round(analyserUs === null ? localMs : analyserUs / 1000));
      const quarantineCodes = ["QUARANTINED_CONTRACT", "QUARANTINED_ENTRYPOINT", "QUARANTINED_DIGEST_ALREADY_REGISTERED", "QUARANTINED_PARAMETER_SPACE", "QUARANTINED_DETERMINISM", "QUARANTINED_DATA_CONTRACT", "QUARANTINED_LOOKAHEAD"] as const;
      gates.push({
        n, name, state: outcome.pass ? "PASS" : "FAIL", message: outcome.message, ms,
        timing_source: analyserUs === null ? "CONTROL_API" : "ANALYSER",
        analyser_us: analyserUs,
        ...(!outcome.pass ? { quarantine_code: quarantineCodes[n - 1] } : {}),
      });
      if (!outcome.pass) failed = true;
    };
    await add(1, async () => ({ pass: analysis.parse_ok && analysis.gate_facts.contract_complete, message: analysis.gate_facts.contract_message }));
    await add(2, async () => ({ pass: analysis.gate_facts.entrypoint_restricted_definition_load, message: analysis.gate_facts.entrypoint_message }));
    await add(3, async () => {
      const existing = await this.repository.findImportedAlphaDigestClaim(scope, analysis.source_digest);
      return existing
        ? { pass: false, message: `identical artifact already registered as ${existing} — re-registering is forbidden; bump the code, not the label.` }
        : { pass: true, message: "Source digest is not registered in this workspace." };
    });
    await add(4, async () => ({ pass: analysis.gate_facts.parameter_space_sane, message: analysis.gate_facts.parameter_message }));
    await add(5, async () => ({ pass: analysis.gate_facts.determinism_declared, message: analysis.gate_facts.determinism_message }));
    await add(6, async () => ({ pass: analysis.gate_facts.data_contract_known, message: analysis.gate_facts.data_contract_message }));
    await add(7, async () => ({ pass: analysis.gate_facts.no_lookahead_static_scan, message: analysis.gate_facts.no_lookahead_message }));
    return gates;
  }

  private assertSourceSize(sourceText: string): void {
    if (Buffer.byteLength(sourceText, "utf8") > 256 * 1024) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Source exceeds the 256 KiB single-file limit.", 400);
    }
  }

  private assertExactAnalysis(sourceText: string, analysis: ResearchAlphaAnalysis): void {
    const digest = createHash("sha256").update(Buffer.from(sourceText, "utf8")).digest("hex");
    if (analysis.source_digest !== digest) {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_IMPORT_ANALYSIS_REJECTED",
        "Research Alpha analysis did not attest to the submitted source bytes.",
        502,
      );
    }
  }
}

/** Convert only known repository errors into the bounded P07 HTTP vocabulary. */
/** CG-P07-04: analyser check names per gate, in gate order (gate 3 has none). */
const ANALYSER_TIMING_KEYS: readonly (readonly string[])[] = [
  ["parse", "contract_complete"],
  ["entrypoint_restricted_definition_load"],
  [],
  ["parameter_space_sane"],
  ["determinism_declared"],
  ["data_contract_known"],
  ["no_lookahead_static_scan"],
];

export function asResearchAlphaImportError(error: unknown): never {
  if (error instanceof ResearchAlphaImportError) throw error;
  if (error instanceof ResearchMetadataError) {
    const mapped = {
      RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND: "RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND",
      RESEARCH_ALPHA_IMPORT_SOURCE_EXPIRED: "RESEARCH_ALPHA_IMPORT_SOURCE_EXPIRED",
      RESEARCH_ALPHA_IMPORT_GATES_REQUIRED: "RESEARCH_ALPHA_IMPORT_GATES_REQUIRED",
      RESEARCH_ALPHA_IMPORT_GATES_FAILED: "RESEARCH_ALPHA_IMPORT_GATES_FAILED",
      RESEARCH_ALPHA_IMPORT_DIGEST_ALREADY_REGISTERED: "RESEARCH_ALPHA_IMPORT_DIGEST_ALREADY_REGISTERED",
      RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT: "RESEARCH_ALPHA_IMPORT_VERSION_CONFLICT",
      RESEARCH_ADMISSION_SATURATED: "RESEARCH_ALPHA_IMPORT_ADMISSION_SATURATED",
      RESEARCH_ALPHA_IMPORT_ACTIVATION_CONFLICT: "RESEARCH_ALPHA_IMPORT_ACTIVATION_CONFLICT",
    } as const;
    const code = mapped[error.code as keyof typeof mapped];
    if (code) throw new ResearchAlphaImportError(code, error.message, error.status);
  }
  throw error;
}
