/** Disposable PostgreSQL integration spec for Bobby/Stan Alpha Admission Letters & Archive/Retire Governance. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import type { PortalUser } from "../src/domain";
import { buildPool } from "../src/db/pool";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { ResearchAlphaAdmissionService } from "../src/research/alpha-admission.service";
import { isAlphaGovernanceReviewer } from "../src/research/alpha-governance-authority";
import { ResearchAlphaImportService } from "../src/research/alpha-import.service";
import {
  IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
  IMPORTED_ALPHA_ADAPTER_ID,
} from "../src/research/imported-alpha.profile";
import { ResearchMetadataRepository } from "../src/research/repository";
import { researchRunVersionPrecheck } from "../src/research/version-admission";
import { migrateTestDatabase, testConfig, truncateAll } from "./harness";

const config = testConfig({
  FEATURE_RESEARCH_RUN_PRODUCER: "true",
  FEATURE_RESEARCH_PROGRESS: "true",
  FEATURE_RESEARCH_RETAINED_ARTIFACTS: "true",
  FEATURE_RESEARCH_EVIDENCE: "true",
  FEATURE_RESEARCH_IMPORTED_EXECUTION: "true",
  FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL: "true",
  QUERY_CURSOR_ACTIVE_KEY_ID: "admission-pg",
  QUERY_CURSOR_KEYS_JSON: '{"admission-pg":"TEST_ONLY-alpha-admission-letters-pg-key-32b"}',
});

function makeUser(overrides: Partial<PortalUser> & Pick<PortalUser, "userId" | "username" | "role" | "status">): PortalUser {
  const now = new Date();
  return {
    displayName: overrides.username,
    mustChangePassword: false,
    failedLoginCount: 0,
    lockedUntil: null,
    sessionVersion: 1,
    createdAt: now,
    updatedAt: now,
    disabledAt: null,
    accountRevision: 1,
    archivedAt: null,
    ...overrides,
  };
}

const BOBBY = makeUser({ userId: "usr_bobby", username: "bobby", role: "ADMIN", status: "ACTIVE" });
const STAN_INVITED = makeUser({ userId: "usr_stan", username: "stan", role: "USER", status: "INVITED" });
const STAN_ACTIVE = makeUser({ userId: "usr_stan", username: "stan", role: "USER", status: "ACTIVE" });
const RESEARCHER_ADMIN = makeUser({ userId: "usr_research_admin", username: "research-admin", role: "ADMIN", status: "ACTIVE" });
const PLAIN_USER = makeUser({ userId: "usr_plain", username: "plain-user", role: "USER", status: "ACTIVE" });

const WS_A = "ws_research_a";
const WS_B = "ws_bobby_b";
const ALPHA_ID = "alpha-unified-scalper";
const VERSION_1 = "av_unified_001";
const VERSION_2 = "av_unified_002";
const DIGEST_1 = "1".repeat(64);
const DIGEST_2 = "2".repeat(64);
const CONTRACT_1 = {
  schema_version: "research.alpha-source.v1",
  version: "1.0.0",
  entrypoint: "generate_signals",
  required_columns: ["open", "high", "low", "close", "volume"],
  timeframes: ["1h", "4h"],
  warmup_bars: 300,
  determinism: { seed_required: true, external_io: false },
  parameter_space: {
    fast_len: { kind: "int_range", low: 5, high: 20, step: 1 },
  },
  provenance: {
    ast_classes: ["StrategyParameters", "IndicatorEngine", "RegimeClassifier", "UnifiedStrategy"],
  },
};

let pool: Pool;
let admissionService: ResearchAlphaAdmissionService;
let importService: ResearchAlphaImportService;
let metadataRepo: ResearchMetadataRepository;

beforeAll(async () => {
  await migrateTestDatabase(config.DATABASE_URL);
  pool = buildPool(config.DATABASE_URL);
  await truncateAll(pool);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO public.portal_users (user_id, username, display_name, role, status, must_change_password)
       VALUES
         ('usr_bobby', 'bobby', 'Bobby', 'ADMIN', 'ACTIVE', false),
         ('usr_stan', 'stan', 'Stan', 'USER', 'INVITED', false),
         ('usr_research_admin', 'research-admin', 'Research Admin', 'ADMIN', 'ACTIVE', false),
         ('usr_plain', 'plain-user', 'Plain User', 'USER', 'ACTIVE', false)`,
    );
    await client.query(
      `INSERT INTO public.portal_owner_anchor (anchor_id, user_id) VALUES ('PORTAL_OWNER', 'usr_bobby')`,
    );
    await client.query(
      `INSERT INTO public.workspaces (workspace_id, name, owner_user_id)
       VALUES ($1, 'Research Workspace A', 'usr_research_admin'), ($2, 'Bobby Workspace B', 'usr_bobby')`,
      [WS_A, WS_B],
    );
    await client.query(
      `INSERT INTO public.workspace_members (workspace_id, user_id, role)
       VALUES ($1, 'usr_research_admin', 'OWNER'), ($1, 'usr_plain', 'MEMBER'), ($2, 'usr_bobby', 'OWNER')`,
      [WS_A, WS_B],
    );
    await client.query(
      `INSERT INTO public.research_visibility_grants
         (grant_id, user_id, scope, access_level, workspace_ids, state, note, granted_by_user_id)
       VALUES
         ('rvg_bobby', 'usr_bobby', 'ALL_WORKSPACES', 'FULL_ACCESS', ARRAY[]::text[], 'ACTIVE', 'owner', 'usr_bobby'),
         ('rvg_stan', 'usr_stan', 'ALL_WORKSPACES', 'FULL_ACCESS', ARRAY[]::text[], 'ACTIVE', 'stan', 'usr_bobby')`,
    );
    await client.query(
      `INSERT INTO public.portal_capability_grants
         (grant_id, grantee_user_id, capability, workspace_id, state, grant_revision, issued_by)
       VALUES
         ('grn_stan_pa', 'usr_stan', 'administration.profile_access.manage', NULL, 'ACTIVE', 1, 'usr_bobby')`,
    );

    await client.query(
      `INSERT INTO research.alphas (workspace_id, alpha_id, name, owner_user_id, execution_subject_id)
       VALUES ($1, $2, 'Unified Scalper Alpha', 'usr_research_admin', 'IMPORTED:' || $2)`,
      [WS_A, ALPHA_ID],
    );

    for (const [srcRef, digest] of [["src_ref_1", DIGEST_1], ["src_ref_2", DIGEST_2]] as const) {
      await client.query(
        `INSERT INTO research.import_sources (
           workspace_id, source_file_ref, actor_user_id, original_filename, source_bytes,
           source_digest, source_schema_version, analysis_digest, declared_contract, parsed_mirror, expires_at
         ) VALUES (
           $1, $2, 'usr_research_admin', 'unified_strategy.py', '\\x616263',
           $3, 'research.alpha-source.v1', $3, $4::jsonb, '[]'::jsonb, now() + interval '7 days'
         )`,
        [WS_A, srcRef, digest, JSON.stringify(CONTRACT_1)],
      );
    }

    for (const [verId, srcRef, digest] of [[VERSION_1, "src_ref_1", DIGEST_1], [VERSION_2, "src_ref_2", DIGEST_2]] as const) {
      await client.query(
        `INSERT INTO research.alpha_versions (
           workspace_id, alpha_version_id, alpha_id, code_digest, entrypoint, dependency_ref,
           declared_contract, source_file_ref, lifecycle_state, registered_by_user_id
         ) VALUES (
           $1, $2, $3, $4, 'generate_signals', 'q130.v1', $5::jsonb, $6, 'DRAFT', 'usr_research_admin'
         )`,
        [WS_A, verId, ALPHA_ID, digest, JSON.stringify(CONTRACT_1), srcRef],
      );
      await client.query(
        `INSERT INTO research.execution_adapter_bindings
           (workspace_id, alpha_version_id, adapter_id, contract_digest, installed_by_user_id)
         VALUES ($1, $2, $3, $4, 'usr_research_admin')`,
        [WS_A, verId, IMPORTED_ALPHA_ADAPTER_ID, IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const workspacesRepo = new WorkspacesRepository(pool, config);
  metadataRepo = new ResearchMetadataRepository(pool);
  admissionService = new ResearchAlphaAdmissionService(pool, workspacesRepo, config);
  importService = new ResearchAlphaImportService(metadataRepo, {} as never, config, pool);
}, 120_000);

afterAll(async () => {
  await pool?.end();
});

describe("Bobby & Stan Alpha Admission Letters and Archive/Retire governance", () => {
  it("recognizes ACTIVE Bobby & Stan as governance reviewers while excluding INVITED Stan, ordinary ADMINs, and USERs", async () => {
    expect(await isAlphaGovernanceReviewer(pool, BOBBY)).toBe(true);
    expect(await isAlphaGovernanceReviewer(pool, STAN_INVITED)).toBe(false);
    // Still INVITED in DB -> refused even if session object claims ACTIVE
    expect(await isAlphaGovernanceReviewer(pool, STAN_ACTIVE)).toBe(false);
    await pool.query(`UPDATE public.portal_users SET status = 'ACTIVE' WHERE user_id = 'usr_stan'`);
    expect(await isAlphaGovernanceReviewer(pool, STAN_ACTIVE)).toBe(true);
    await pool.query(`UPDATE public.portal_users SET status = 'INVITED' WHERE user_id = 'usr_stan'`);
    expect(await isAlphaGovernanceReviewer(pool, RESEARCHER_ADMIN)).toBe(false);
    expect(await isAlphaGovernanceReviewer(pool, PLAIN_USER)).toBe(false);

    // Full-access research visibility WITHOUT delegated manager/governance capability must NOT grant reviewer authority.
    await pool.query(
      `INSERT INTO public.research_visibility_grants
         (grant_id, user_id, scope, access_level, workspace_ids, state, note, granted_by_user_id)
       VALUES
         ('rvg_research_only_temp', 'usr_research_admin', 'ALL_WORKSPACES', 'FULL_ACCESS', ARRAY[]::text[], 'ACTIVE', 'research-only', 'usr_bobby')`,
    );
    try {
      expect(await isAlphaGovernanceReviewer(pool, RESEARCHER_ADMIN)).toBe(false);
    } finally {
      await pool.query(`DELETE FROM public.research_visibility_grants WHERE grant_id = 'rvg_research_only_temp'`);
    }
  });

  it("blocks DRAFT imported alpha runs when approval gate is active, requires letter, enforces Bobby/Stan Accept/Reject/Archive/Retire & blocks runs unconditionally on ARCHIVED/RETIRED", async () => {
    const scopeA = { workspaceId: WS_A, actorUserId: RESEARCHER_ADMIN.userId };
    const eligBefore = await metadataRepo.loadRunAdapterEligibility(scopeA, ALPHA_ID, VERSION_1);
    expect(eligBefore).not.toBeNull();

    // 1. DRAFT blocked behind Bobby/Stan admission gate
    const draftPrecheck = researchRunVersionPrecheck(RESEARCHER_ADMIN, config, eligBefore!);
    expect(draftPrecheck.may_create_run).toBe(false);
    expect(draftPrecheck.code).toBe("RESEARCH_RUN_ALPHA_NOT_ACTIVE");
    expect(draftPrecheck.message).toContain("ALPHA_ADMISSION_APPROVAL_REQUIRED");

    // 2. Non-reviewer ADMIN cannot self-activate when approval gate is active
    await expect(
      importService.activate(RESEARCHER_ADMIN, scopeA, { alphaVersionId: VERSION_1, expectedAlphaRevision: 1 }),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_IMPORT_ACTIVATION_FORBIDDEN", status: 403 });

    // 3. Plain USER cannot submit admission letter
    await expect(
      admissionService.requestLetter(PLAIN_USER, { workspaceId: WS_A, actorUserId: PLAIN_USER.userId }, {
        alphaVersionId: VERSION_1,
        requestSummary: "Please approve v1",
      }),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_ADMISSION_FORBIDDEN", status: 403 });

    // 4. Workspace admin requests admission letter for VERSION_1
    const submitted1 = await admissionService.requestLetter(RESEARCHER_ADMIN, scopeA, {
      alphaVersionId: VERSION_1,
      requestSummary: "7-class unified strategy ready for Bobby/Stan review",
    });
    expect(submitted1.letter.status).toBe("PENDING");
    expect(submitted1.letter.technical_checklist.ast_classes).toContain("UnifiedStrategy");
    expect(submitted1.letter.technical_checklist.parameter_count).toBe(1);

    // Duplicate PENDING letter blocked (409)
    await expect(
      admissionService.requestLetter(RESEARCHER_ADMIN, scopeA, {
        alphaVersionId: VERSION_1,
        requestSummary: "Duplicate letter attempt",
      }),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_ADMISSION_CONFLICT", status: 409 });

    // 5. Non-reviewer ADMIN cannot accept/reject/archive
    await expect(
      admissionService.acceptLetter(RESEARCHER_ADMIN, submitted1.letter.letter_id, {}),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_ADMISSION_FORBIDDEN", status: 403 });
    await expect(
      admissionService.rejectLetter(RESEARCHER_ADMIN, submitted1.letter.letter_id, { note: "unauthorized reject" }),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_ADMISSION_FORBIDDEN", status: 403 });
    await expect(
      admissionService.archiveOrRetireVersion(RESEARCHER_ADMIN, VERSION_1, "ARCHIVED", { note: "unauthorized archive" }),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_ADMISSION_FORBIDDEN", status: 403 });

    // 6. INVITED Stan cannot accept
    await expect(
      admissionService.acceptLetter(STAN_INVITED, submitted1.letter.letter_id, {}),
    ).rejects.toMatchObject({ code: "RESEARCH_ALPHA_ADMISSION_FORBIDDEN", status: 403 });

    // 7. Bobby rejects VERSION_1 letter -> stays DRAFT & run still blocked
    const bobbyInbox = await admissionService.listLetters(BOBBY, { workspaceId: WS_B, actorUserId: BOBBY.userId });
    expect(bobbyInbox.reviewer_authority).toBe(true);
    expect(bobbyInbox.letters.some((l) => l.letter_id === submitted1.letter.letter_id)).toBe(true);

    const rejected = await admissionService.rejectLetter(BOBBY, submitted1.letter.letter_id, {
      note: "Need wider parameter sweep check before activation.",
    });
    expect(rejected.letter.status).toBe("REJECTED");
    expect(rejected.letter.version_lifecycle_state).toBe("DRAFT");
    expect(researchRunVersionPrecheck(RESEARCHER_ADMIN, config, eligBefore!).may_create_run).toBe(false);

    // 8. Activate Stan in DB; Researcher submits letter for VERSION_2; Stan accepts across workspaces -> ACTIVE!
    await pool.query(`UPDATE public.portal_users SET status = 'ACTIVE' WHERE user_id = 'usr_stan'`);
    const submitted2 = await admissionService.requestLetter(RESEARCHER_ADMIN, scopeA, {
      alphaVersionId: VERSION_2,
      requestSummary: "Fixed unified strategy v2 request",
    });

    const accepted2 = await admissionService.acceptLetter(STAN_ACTIVE, submitted2.letter.letter_id, {
      note: "Verified 7 classes & replay parity.",
    });
    expect(accepted2.letter.status).toBe("ACCEPTED");
    expect(accepted2.letter.version_lifecycle_state).toBe("ACTIVE");
    expect(accepted2.letter.decided_by_username).toBe("stan");

    const eligAfterAccept = await metadataRepo.loadRunAdapterEligibility(scopeA, ALPHA_ID, VERSION_2);
    expect(eligAfterAccept?.lifecycleState).toBe("ACTIVE");
    expect(researchRunVersionPrecheck(RESEARCHER_ADMIN, config, eligAfterAccept!).may_create_run).toBe(true);

    // Registry surface reflects may_archive & latest_admission_letter
    const regPage = await importService.listPage(BOBBY, { workspaceId: WS_B, actorUserId: BOBBY.userId }, ALPHA_ID, undefined, [WS_A, WS_B]);
    const v2Entry = regPage.entries.find((e) => e.alpha_version_id === VERSION_2);
    expect(v2Entry?.may_archive).toBe(true);
    expect(v2Entry?.latest_admission_letter?.status).toBe("ACCEPTED");

    // 9. Bobby archives ACTIVE VERSION_2 across workspaces -> immediately blocks runs even with approval flag off!
    const archived = await admissionService.archiveOrRetireVersion(BOBBY, VERSION_2, "ARCHIVED", {
      note: "Superseded risk profile; do not execute further.",
    });
    expect(archived.lifecycle_state).toBe("ARCHIVED");
    const eligArchived = await metadataRepo.loadRunAdapterEligibility(scopeA, ALPHA_ID, VERSION_2);
    expect(eligArchived?.lifecycleState).toBe("ARCHIVED");
    expect(
      researchRunVersionPrecheck(RESEARCHER_ADMIN, { ...config, FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL: "false" }, eligArchived!).may_create_run,
    ).toBe(false);

    // 10. Submit letter for VERSION_1 again then Stan RETIREs VERSION_1 -> withdraws pending letter & audit guard blocks DELETE
    const submitted1b = await admissionService.requestLetter(RESEARCHER_ADMIN, scopeA, {
      alphaVersionId: VERSION_1,
      requestSummary: "Retry v1 letter before retire",
    });
    const retired = await admissionService.archiveOrRetireVersion(STAN_ACTIVE, VERSION_1, "RETIRED", {
      note: "Deprecated lineage.",
    });
    expect(retired.lifecycle_state).toBe("RETIRED");
    expect(retired.withdrawn_letter_id).toBe(submitted1b.letter.letter_id);

    // Audit log is strictly append-only (UPDATE/DELETE forbidden by trigger)
    await expect(
      pool.query(`DELETE FROM research.alpha_lifecycle_audit_events WHERE event_id = $1`, [retired.event.event_id]),
    ).rejects.toThrow(/immutable/);
  });
});
