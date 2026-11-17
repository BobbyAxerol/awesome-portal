/** ANPI-NIGHT-01/N2. Main owns cell admission, dump/restore and teardown.
 * SEED and COMPARE are separate invocations with an immutable CELL.json.
 * Ordinary hooks discover this file but do not acquire a database connection.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { runControlApiMigrations } from "../src/cli/migrate";

const BASELINE = "e88f6458f4e5e6053616976cd1581ed78e30d4ab";
const MARKER = "TEST_ONLY_DISPOSABLE_TWO_CLUSTERS";
const MANIFEST = "/evidence/CELL.json";
const migrations = join(__dirname, "../migrations");
const requested = process.env.ANPI_NIGHT_TEST_CELL !== undefined || process.env.ANPI_NIGHT_ISOLATED_MANIFEST !== undefined;
type Target = { container: string; system_identifier: string; url: string; database: string; user?: string };
type Cell = { schema_version: string; owner: string; phase: string; baseline: string; network: string;
  source: Target; restored: Target; disposable: boolean; public_ports: boolean; vendor_egress: boolean;
  restore_bootstrap_role?: string };
type Facts = Record<string, unknown>;
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const ident = (value: string) => `"${value.replaceAll('"', '""')}"`;
const tableName = (schema: string, name: string) => `${ident(schema)}.${ident(name)}`;
const stable = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const sortRows = (rows: unknown[]) => rows.map(stable).sort();

// Diagnostics only: never used as the acceptance predicate or to normalize
// the snapshots. Preserve missing keys separately from serialized values.
function diagnoseSnapshots(source: Facts, restored: Facts) {
  const categories = [...new Set([...Object.keys(source), ...Object.keys(restored)])].sort().map(name => {
    const sourcePresent = Object.prototype.hasOwnProperty.call(source, name);
    const restoredPresent = Object.prototype.hasOwnProperty.call(restored, name);
    const sourceBytes = JSON.stringify(source[name]);
    const restoredBytes = JSON.stringify(restored[name]);
    return { name, source_present: sourcePresent, restored_present: restoredPresent,
      source_count: Array.isArray(source[name]) ? source[name].length : null,
      restored_count: Array.isArray(restored[name]) ? restored[name].length : null,
      source_serialized_sha256: sourceBytes === undefined ? null : sha(sourceBytes),
      restored_serialized_sha256: restoredBytes === undefined ? null : sha(restoredBytes),
      differs: sourcePresent !== restoredPresent || sourceBytes !== restoredBytes };
  });
  return { categories, differing_categories: categories.filter(value => value.differs).map(value => value.name) };
}

// R3 is an explicitly approved representation-comparison rule. Raw snapshots
// and their raw equality verdict are retained separately, never called equal.
const SEMANTIC_RULE = "anpi.night.verified-structural-equivalence.v2";
const CHECK_TARGETS = [
  ["ai_native", "artifact_manifests", "artifact_manifests_storage_ref_shape_check"],
  ["public", "execution_instance_registration_commands", "execution_instance_registration_commands_check1"],
  ["public", "execution_pending_recall_commands", "execution_pending_recall_commands_check1"],
  ["public", "governance_approval_analytics_scopes", "governance_approval_analytics_scopes_currency_check"],
  ["public", "governance_approval_analytics_scopes", "governance_approval_analytics_scopes_portfolio_id_check"],
] as const;
const ACL_TARGET = ["public", "portal_migration_history_joins_v1"] as const;
// A replacement callback keeps SQL's dollar-plus-quote literal; String.replace
// otherwise expands it as the suffix special replacement pattern.
const narrowedCurrencyPattern = (definition: string) =>
  definition.replace("'^[A-Z0-9]+$'", () => "'^[A-Z]+$'");
type CheckProof = { identity: readonly string[]; source: string; restored: string;
  source_canonical: string; restored_canonical: string };
type AclProof = { owner: string; acl: unknown; acl_is_default: boolean; effective: string[] };
type SemanticProof = { rule: string; checks: CheckProof[]; acl: { source: AclProof; restored: AclProof } };

function factRows(facts: Facts, category: string): Facts[] {
  expect(Array.isArray(facts[category]), category).toBe(true);
  return (facts[category] as unknown[]).map(value => {
    expect(typeof value, "serialized catalog row").toBe("string");
    return JSON.parse(value as string) as Facts;
  });
}

function namedRow(facts: Facts, category: string, identity: readonly string[]): Facts {
  const rows = factRows(facts, category).filter(row => row.nspname === identity[0]
    && row.relname === identity[1] && (identity.length === 2 || row.conname === identity[2]));
  expect(rows, "one exact catalog identity").toHaveLength(1);
  return rows[0];
}

function verifiedSnapshots(source: Facts, restored: Facts, proof: SemanticProof): [Facts, Facts] {
  expect(proof.rule).toBe(SEMANTIC_RULE);
  expect(proof.checks).toHaveLength(CHECK_TARGETS.length);
  expect(new Set(proof.checks.map(row => stable(row.identity))).size).toBe(CHECK_TARGETS.length);
  const normalized: [Facts, Facts] = [structuredClone(source), structuredClone(restored)];
  for (const identity of CHECK_TARGETS) {
    const matches = proof.checks.filter(row => stable(row.identity) === stable(identity));
    expect(matches).toHaveLength(1);
    const record = matches[0];
    const a = namedRow(source, "constraints", identity), b = namedRow(restored, "constraints", identity);
    expect([a.contype, a.convalidated, a.condeferrable, a.condeferred]).toEqual(["c", true, false, false]);
    expect([b.contype, b.convalidated, b.condeferrable, b.condeferred]).toEqual(["c", true, false, false]);
    expect(record.source).toBe(a.definition);
    expect(record.restored).toBe(b.definition);
    expect(record.source_canonical.startsWith("CHECK (")).toBe(true);
    expect(record.restored_canonical).toBe(record.source_canonical);
    for (const facts of normalized) facts.constraints = factRows(facts, "constraints").map(row =>
      stable(row.nspname === identity[0] && row.relname === identity[1] && row.conname === identity[2]
        ? { ...row, definition: record.source_canonical } : row)).sort();
  }
  for (const [index, key] of (["source", "restored"] as const).entries()) {
    const row = namedRow(index === 0 ? source : restored, "relations", ACL_TARGET);
    const record = proof.acl[key];
    expect({ owner: record.owner, acl: record.acl, acl_is_default: record.acl_is_default })
      .toEqual({ owner: row.owner, acl: row.acl, acl_is_default: row.acl_is_default });
    expect(record.effective.length).toBeGreaterThan(0);
    normalized[index].relations = factRows(normalized[index], "relations").map(value =>
      stable(value.nspname === ACL_TARGET[0] && value.relname === ACL_TARGET[1]
        ? { ...value, acl: record.effective.slice().sort(), acl_is_default: "VERIFIED_EFFECTIVE_ACL" } : value)).sort();
  }
  expect(proof.acl.restored.effective.slice().sort()).toEqual(proof.acl.source.effective.slice().sort());
  // Any extra identity, category, owner, bit, state, dependency or value fails.
  expect(normalized[1], "R3 exact remainder plus server-verified representations").toEqual(normalized[0]);
  return normalized;
}

async function canonicalCheck(db: Pool, schema: string, table: string, definition: string): Promise<string> {
  expect(definition.startsWith("CHECK (") && definition.length <= 16_384).toBe(true);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path=pg_catalog");
    // Empty TEMP clone only: no source table DDL, no writes to seeded rows.
    await client.query(`CREATE TEMP TABLE anpi_n2_check_proof (LIKE ${tableName(schema, table)}) ON COMMIT DROP`);
    const roundTrip = async (value: string): Promise<string> => {
      await client.query(`ALTER TABLE pg_temp.anpi_n2_check_proof ADD CONSTRAINT n2_proof ${value}`);
      const rows = (await client.query(`SELECT pg_get_constraintdef(oid,false) AS definition FROM pg_constraint
        WHERE conrelid='pg_temp.anpi_n2_check_proof'::regclass AND conname='n2_proof'`)).rows;
      expect(rows).toHaveLength(1);
      await client.query("ALTER TABLE pg_temp.anpi_n2_check_proof DROP CONSTRAINT n2_proof");
      return rows[0].definition as string;
    };
    const once = await roundTrip(definition);
    expect(await roundTrip(once), "server canonical form must be stable").toBe(once);
    return once;
  } finally { await client.query("ROLLBACK"); client.release(); }
}

async function effectiveAcl(db: Pool): Promise<AclProof> {
  const args = [...ACL_TARGET];
  const raw = (await db.query(`SELECT pg_get_userbyid(c.relowner) AS owner,c.relacl IS NULL AS acl_is_default,
    ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text) AS acl
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND c.relname=$2 AND c.relkind='r'`, args)).rows;
  expect(raw).toHaveLength(1);
  const entries = (await db.query(`SELECT pg_get_userbyid(x.grantor) AS grantor,
    CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
    x.privilege_type,x.is_grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) x
    WHERE n.nspname=$1 AND c.relname=$2 AND c.relkind='r'`, args)).rows;
  return { ...raw[0], effective: sortRows(entries) } as AclProof;
}

async function semanticProof(source: Pool, restored: Pool, a: Facts, b: Facts): Promise<SemanticProof> {
  const checks: CheckProof[] = [];
  for (const identity of CHECK_TARGETS) {
    const left = namedRow(a, "constraints", identity).definition as string;
    const right = namedRow(b, "constraints", identity).definition as string;
    checks.push({ identity, source: left, restored: right,
      source_canonical: await canonicalCheck(source, identity[0], identity[1], left),
      restored_canonical: await canonicalCheck(restored, identity[0], identity[1], right) });
  }
  return { rule: SEMANTIC_RULE, checks, acl: { source: await effectiveAcl(source), restored: await effectiveAcl(restored) } };
}

describe("ANPI NIGHT N2 restore diagnostics without a database", () => {
  it("exposes ACL/dependency/role/sequence/content and missing/extra differences without altering inputs", () => {
    const source: Facts = { acl: ["portal=r/portal"], dependencies: ["owner:portal", "grant:runtime"],
      roles: [{ name: "runtime", superuser: false }], sequence_values: [{ last_value: "7", is_called: true }],
      table_content: [{ count: 2, sorted_content_sha256: "a".repeat(64) }] };
    const before = JSON.stringify(source);
    expect(diagnoseSnapshots(source, structuredClone(source)).differing_categories).toEqual([]);
    const mutations: [string, (value: Facts) => void][] = [
      ["acl", value => { value.acl = ["portal=arwdDxt/portal"]; }],
      ["dependencies", value => { value.dependencies = ["owner:portal"]; }],
      ["dependencies", value => { value.dependencies = ["owner:portal", "grant:runtime", "grant:foreign"]; }],
      ["roles", value => { value.roles = [{ name: "runtime", superuser: true }]; }],
      ["sequence_values", value => { value.sequence_values = [{ last_value: "8", is_called: true }]; }],
      ["table_content", value => { value.table_content = [{ count: 2, sorted_content_sha256: "b".repeat(64) }]; }],
      ["acl", value => { delete value.acl; }],
      ["extra", value => { value.extra = []; }],
    ];
    for (const [category, mutate] of mutations) {
      const restored = structuredClone(source);
      mutate(restored);
      const report = diagnoseSnapshots(source, restored);
      expect(report.differing_categories).toEqual([category]);
      const row = report.categories.find(value => value.name === category)!;
      expect(row.source_present).toBe(category !== "extra");
      expect(row.restored_present).toBe(Object.prototype.hasOwnProperty.call(restored, category));
      expect(row.source_serialized_sha256).not.toBe(row.restored_serialized_sha256);
      expect(JSON.stringify(source)).toBe(before);
    }
  });

  it("R3 proofs remain bound to raw facts and reject semantic, authority and unknown deltas", () => {
    expect(narrowedCurrencyPattern("CHECK (currency ~ '^[A-Z0-9]+$'::text)"))
      .toBe("CHECK (currency ~ '^[A-Z]+$'::text)");
    const definition = "CHECK (((x > 0) AND (x < 9)))";
    const canonical = "CHECK ((x > 0) AND (x < 9))";
    const source: Facts = { constraints: CHECK_TARGETS.map(([nspname, relname, conname]) => stable({
      nspname, relname, conname, contype: "c", convalidated: true, condeferrable: false, condeferred: false, definition })),
      relations: [stable({ nspname: ACL_TARGET[0], relname: ACL_TARGET[1], owner: "portal",
        acl: ["portal=arwdDxt/portal"], acl_is_default: false })],
      roles: [stable({ role: "runtime", superuser: false })], functions: [stable({ owner: "portal" })],
      dependencies: ["owner", "grant"], sequence_values: [{ last_value: "7" }], table_content: [{ hash: "source" }] };
    const restored = structuredClone(source);
    restored.constraints = factRows(source, "constraints").map(row => stable({ ...row, definition: canonical }));
    restored.relations = [stable({ ...namedRow(source, "relations", ACL_TARGET), acl: [], acl_is_default: true })];
    const effective = [stable({ grantor: "portal", grantee: "portal", privilege_type: "SELECT", is_grantable: false })];
    const proof: SemanticProof = { rule: SEMANTIC_RULE, checks: CHECK_TARGETS.map(identity => ({ identity,
      source: definition, restored: canonical, source_canonical: canonical, restored_canonical: canonical })),
    acl: { source: { owner: "portal", acl: ["portal=arwdDxt/portal"], acl_is_default: false, effective },
      restored: { owner: "portal", acl: [], acl_is_default: true, effective: [...effective] } } };
    const before = stable([source, restored, proof]);
    verifiedSnapshots(source, restored, proof);
    const mutations: ((facts: Facts, evidence: SemanticProof) => void)[] = [
      facts => { facts.roles = [stable({ role: "runtime", superuser: true })]; },
      facts => { facts.functions = [stable({ owner: "night_restore" })]; },
      facts => { facts.dependencies = ["owner"]; }, facts => { facts.dependencies = ["owner", "grant", "extra"]; },
      facts => { facts.sequence_values = [{ last_value: "8" }]; }, facts => { facts.table_content = [{ hash: "changed" }]; },
      facts => { facts.extra = []; }, facts => { delete facts.roles; },
      facts => { (facts.constraints as string[]).pop(); },
      facts => { (facts.constraints as string[]).push(stable({ conname: "extra" })); },
      facts => { facts.constraints = factRows(facts, "constraints").map(row => stable({ ...row, convalidated: false })); },
      facts => { facts.constraints = factRows(facts, "constraints").map(row => stable({ ...row, definition: "CHECK (x > 1)" })); },
      (_facts, evidence) => { evidence.checks[0].restored_canonical = "CHECK (x > 1)"; },
      (_facts, evidence) => { evidence.checks.pop(); },
      (_facts, evidence) => { evidence.checks[0] = structuredClone(evidence.checks[1]); },
      (_facts, evidence) => { evidence.acl.restored.owner = "night_restore"; },
      (_facts, evidence) => { evidence.acl.restored.acl_is_default = false; },
      (_facts, evidence) => { evidence.acl.restored.effective = []; },
      (_facts, evidence) => { evidence.acl.restored.effective.push(stable({ grantee: "PUBLIC", privilege_type: "SELECT" })); },
      ...["grantor", "grantee", "privilege_type", "is_grantable"].map(key => (_facts: Facts, evidence: SemanticProof) => {
        evidence.acl.restored.effective[0] = stable({ ...JSON.parse(effective[0]), [key]: key === "is_grantable" ? true : "changed" });
      }),
    ];
    for (const mutate of mutations) {
      const facts = structuredClone(restored), evidence = structuredClone(proof);
      mutate(facts, evidence);
      expect(() => verifiedSnapshots(source, facts, evidence)).toThrow();
      expect(stable([source, restored, proof])).toBe(before);
    }
  });
});

function loadCell(): Cell {
  expect(process.env.ANPI_NIGHT_TEST_CELL, "night marker").toBe(MARKER);
  expect(process.env.ANPI_NIGHT_ISOLATED_MANIFEST, "explicit manifest").toBe(MANIFEST);
  expect(lstatSync(MANIFEST).isFile(), "manifest must not be a symlink").toBe(true);
  const cell = JSON.parse(readFileSync(MANIFEST, "utf8")) as Cell;
  expect(cell.schema_version).toBe("anpi.night.cell.v1");
  expect(cell.phase).toBe("N2");
  expect(cell.baseline).toBe(BASELINE);
  expect(isAbsolute(cell.owner) && /^\/tmp\/anpi-night-n2-[A-Za-z0-9_]+$/.test(cell.owner)).toBe(true);
  expect(cell.network).toMatch(/^anpi-night-n2-[a-z0-9]+$/);
  expect([cell.disposable, cell.public_ports, cell.vendor_egress]).toEqual([true, false, false]);
  for (const target of [cell.source, cell.restored]) {
    const url = new URL(target.url);
    expect(["postgres:", "postgresql:"]).toContain(url.protocol);
    expect(target.container).toMatch(/^control-api-test-postgres-[0-9]+$/);
    expect(url.hostname).toBe(target.container);
    expect(url.port).toBe("5432");
    expect(target.database).toMatch(/^portal_anpi_night_[a-z0-9_]+$/);
    expect(target.database.length).toBeLessThanOrEqual(63);
    expect(url.pathname).toBe(`/${target.database}`);
    expect(url.search + url.hash).toBe("");
    expect(url.username.length).toBeGreaterThan(0);
    if (target.user !== undefined) expect(decodeURIComponent(url.username)).toBe(target.user);
    expect(target.system_identifier).toMatch(/^[0-9]+$/);
  }
  expect(cell.source.container).not.toBe(cell.restored.container);
  expect(cell.source.system_identifier).not.toBe(cell.restored.system_identifier);
  expect(cell.source.database).toBe(cell.restored.database);
  if (process.env.TEST_DATABASE_URL !== undefined) expect(process.env.TEST_DATABASE_URL).toBe(cell.source.url);
  return cell;
}

function pool(target: Target, bootstrap = false): Pool {
  const url = new URL(target.url);
  if (bootstrap) url.pathname = "/postgres";
  return new Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 10_000,
    application_name: "ANPI_NIGHT_N2_TEST_ONLY", options: "-c timezone=UTC -c statement_timeout=30000" });
}

async function identity(db: Pool, target: Target, bootstrap = false): Promise<Facts> {
  const row = (await db.query(`SELECT current_database() AS database, current_user AS login,
    (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier,
    pg_get_userbyid(d.datdba) AS owner, current_setting('server_version_num') AS version,
    current_setting('session_replication_role') AS replication_role
    FROM pg_database d WHERE d.datname=current_database()`)).rows[0] as Facts;
  expect(row.database).toBe(bootstrap ? "postgres" : target.database);
  expect(row.system_identifier).toBe(target.system_identifier);
  expect(row.replication_role).toBe("origin");
  expect(row.login).toBe(decodeURIComponent(new URL(target.url).username));
  return row;
}

const USER = "TEST_ONLY_ANPI_NIGHT_N2_USER";
const WS = "TEST_ONLY_ANPI_NIGHT_N2_WORKSPACE";
const sid = (prefix: string) => `${prefix}_${"a".repeat(20)}`;
const digest = `sha256:${"0".repeat(64)}`;
const providerTables = [
  ["provider_attempt_bindings", "binding_id", sid("acx")],
  ["egress_consents", "consent_id", sid("egc")],
  ["egress_consent_revocations", "revocation_id", sid("egr")],
  ["session_provider_preferences", "preference_id", sid("prf")],
] as const;

async function seed(db: Pool): Promise<void> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO public.portal_users(user_id,username,display_name,role,status,must_change_password)
      VALUES ($1,$1,$1,'USER','ACTIVE',false)`, [USER]);
    await client.query("INSERT INTO public.workspaces(workspace_id,name,owner_user_id) VALUES ($1,$1,$2)", [WS, USER]);
    await client.query("INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'OWNER')", [WS, USER]);
    await client.query(`INSERT INTO ai_native.sessions(session_id,workspace_id,owner_user_id,title,mode,status,
      context_revision,snapshot_revision,created_at,updated_at,last_activity_at)
      VALUES ($1,$2,$3,'TEST_ONLY ANPI NIGHT N2','ASK','ACTIVE',1,0,now(),now(),now())`, [sid("ses"), WS, USER]);
    await client.query(`INSERT INTO ai_native.session_context(session_id,context_revision,context_manifest_ref,mode,manifest,pinned_refs,created_by,created_at)
      VALUES ($1,1,$2,'ASK','{"TEST_ONLY":"ANPI_NIGHT_N2"}','[]',$3,now())`, [sid("ses"), sid("ctx"), USER]);
    await client.query(`INSERT INTO ai_native.tasks(task_id,session_id,kind,state,binding,created_by,created_at,updated_at)
      VALUES ($1,$2,'CHAT','IDLE','{"TEST_ONLY":"ANPI_NIGHT_N2"}',$3,now(),now())`, [sid("tsk"), sid("ses"), USER]);
    await client.query(`INSERT INTO ai_native.turns(turn_id,task_id,session_id,role,text,context_manifest_ref,status,created_at)
      VALUES ($1,$2,$3,'AGENT','TEST_ONLY synthetic; no provider call',$4,'PENDING',now())`,
    [sid("trn"), sid("tsk"), sid("ses"), sid("ctx")]);
    await client.query(`INSERT INTO ai_native.turn_attempts(attempt_id,turn_id,ordinal,request_key,status,bridge_last_sequence)
      VALUES ($1,$2,1,'TEST_ONLY_ANPI_NIGHT_N2_ATTEMPT','PENDING',0)`, [sid("att"), sid("trn")]);
    await client.query(`INSERT INTO ai_native.egress_consents(consent_id,workspace_id,actor_user_id,model_profile_ref,
      classes,egress_policy_digest,idempotency_key,created_at_utc_ms)
      VALUES ($1,$2,$3,'TEST_ONLY_ANPI_NIGHT_N2','["CONVERSATION"]',$4,'TEST_ONLY_N2_CONSENT',1)`, [sid("egc"), WS, USER, digest]);
    // Revoked immediately: the fixture cannot stand for permission to send.
    await client.query(`INSERT INTO ai_native.egress_consent_revocations(revocation_id,consent_id,workspace_id,actor_user_id,
      reason,idempotency_key,at_utc_ms) VALUES ($1,$2,$3,$4,'TEST_ONLY NO EGRESS','TEST_ONLY_N2_REVOCATION',2)`,
    [sid("egr"), sid("egc"), WS, USER]);
    await client.query(`INSERT INTO ai_native.session_provider_preferences(preference_id,session_id,workspace_id,actor_user_id,
      model_profile_ref,idempotency_key,created_at_utc_ms) VALUES ($1,$2,$3,$4,'TEST_ONLY_ANPI_NIGHT_N2','TEST_ONLY_N2_PREFERENCE',1)`,
    [sid("prf"), sid("ses"), WS, USER]);
    await client.query(`INSERT INTO ai_native.provider_attempt_bindings(binding_id,attempt_id,session_id,workspace_id,actor_user_id,
      connection_owner,model_profile_ref,runtime_label,capability_revision,policy_revision,contract_version,egress_policy_digest,
      consent_ids,selection_source,created_at_utc_ms)
      VALUES ($1,$2,$3,$4,$5,'USER','TEST_ONLY_ANPI_NIGHT_N2','TEST_ADAPTER','TEST_ONLY_N2','TEST_ONLY_N2','1.1.0',$6,'[]','ONLY_ADMITTED',1)`,
    [sid("acx"), sid("att"), sid("ses"), WS, USER, digest]);
    await client.query("COMMIT");
    // A real positive control: authority-changing SQL works without custody.
    await client.query("BEGIN");
    const changed = await client.query("UPDATE public.portal_users SET role='ADMIN' WHERE user_id=$1 RETURNING role", [USER]);
    expect(changed.rows).toEqual([{ role: "ADMIN" }]);
    await client.query("ROLLBACK");
    // LAST: unresolved PREPARED custody only; never issue, settle or grant.
    await client.query(`INSERT INTO public.portal_native_current_read_obligations(lease_id,attempt_id,flight_id,
      source_config_digest,base_digest,base_body,authority_fingerprint,phase)
      VALUES ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
      '00000000-0000-4000-8000-000000000003',$1,$1,'TEST_ONLY_ANPI_NIGHT_N2_NO_SOURCE_NO_GRANT',$1,'PREPARED')`, [digest]);
  } finally { await client.query("ROLLBACK"); client.release(); }
}

async function refusal(db: Pool, sql: string, values: unknown[], code: string, role?: string, message?: string): Promise<Facts> {
  const client = await db.connect();
  let caught: { code?: string; message?: string } | undefined;
  try {
    await client.query("BEGIN");
    expect((await client.query("SHOW session_replication_role")).rows[0].session_replication_role).toBe("origin");
    if (role) {
      await client.query(`SET LOCAL ROLE ${ident(role)}`);
      expect((await client.query("SELECT current_user AS role")).rows[0].role).toBe(role);
    }
    try { await client.query(sql, values); } catch (error) { caught = error as typeof caught; }
  } finally { await client.query("ROLLBACK"); client.release(); }
  expect(caught?.code, sql).toBe(code);
  if (message) expect(caught?.message).toContain(message);
  return { sqlstate: caught?.code, message: caught?.message, role: role ?? "migration_owner" };
}

async function capabilities(db: Pool): Promise<Facts> {
  const history = require("../migrations/support/history-join-v1.cjs") as { order: (a: string, b: string) => number };
  const expected = readdirSync(migrations).filter(name => /\.(sql|js)$/.test(name)).map(name => name.replace(/\.(sql|js)$/, "")).sort(history.order);
  const ledger = (await db.query("SELECT id,name,run_on::text FROM public.pgmigrations ORDER BY run_on,id")).rows;
  expect(ledger.map(row => row.name)).toEqual(expected);
  const joinReceipt = (await db.query("SELECT receipt FROM public.portal_migration_history_joins_v1")).rows;
  expect(joinReceipt).toHaveLength(1);
  expect(joinReceipt[0].receipt).toMatchObject({ lineage: "combined", executed_names: [] });
  const roles = (await db.query(`SELECT rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls
    FROM pg_roles WHERE rolname='portal_research_runtime'`)).rows;
  expect(roles).toEqual([{ rolname: "portal_research_runtime", rolsuper: false, rolinherit: false, rolcreaterole: false,
    rolcreatedb: false, rolcanlogin: false, rolreplication: false, rolbypassrls: false }]);
  const provider: Facts[] = [];
  for (const [table, key, value] of providerTables) {
    const name = `ai_native.${table}`;
    expect((await db.query(`SELECT count(*)::int AS n FROM ${tableName("ai_native", table)} WHERE ${ident(key)}=$1`, [value])).rows[0].n).toBe(1);
    const grants = (await db.query(`SELECT has_table_privilege('portal_research_runtime',$1,'SELECT') AS read,
      has_table_privilege('portal_research_runtime',$1,'INSERT') AS insert,
      has_table_privilege('portal_research_runtime',$1,'UPDATE') AS update,
      has_table_privilege('portal_research_runtime',$1,'DELETE') AS delete,
      has_table_privilege('portal_research_runtime',$1,'TRUNCATE') AS truncate`, [name])).rows[0];
    expect(grants).toEqual({ read: true, insert: true, update: false, delete: false, truncate: false });
    const guards = (await db.query(`SELECT tgname,tgenabled FROM pg_trigger WHERE tgrelid=$1::regclass AND NOT tgisinternal ORDER BY tgname`, [name])).rows;
    expect(guards).toContainEqual({ tgname: `ai_native_${table}_append_only_guard`, tgenabled: "O" });
    if (table !== "egress_consents") expect(guards).toContainEqual({ tgname: `ai_native_${table}_target_guard`, tgenabled: "O" });
    provider.push({ table, grants, guards });
  }
  expect((await db.query(`SELECT phase,source_settled,source_digest,terminal_receipt_id,source_ack_digest,base_body
    FROM public.portal_native_current_read_obligations`)).rows).toEqual([{
    phase: "PREPARED", source_settled: false, source_digest: null, terminal_receipt_id: null, source_ack_digest: null,
    base_body: "TEST_ONLY_ANPI_NIGHT_N2_NO_SOURCE_NO_GRANT",
  }]);
  const authority = (await db.query(`SELECT tgname,tgenabled FROM pg_trigger
    WHERE tgrelid='public.portal_users'::regclass AND tgname='native_current_authority_guard'`)).rows;
  expect(authority).toEqual([{ tgname: "native_current_authority_guard", tgenabled: "O" }]);
  return { ledger, join_receipt: joinReceipt, runtime_role: roles, provider, authority };
}

async function negativeWrites(db: Pool): Promise<Facts> {
  const checks: Facts = {};
  for (const [table, key, value] of providerTables) {
    const name = tableName("ai_native", table);
    for (const [verb, sql] of [
      ["UPDATE", `UPDATE ${name} SET ${ident(key)}=${ident(key)} WHERE ${ident(key)}=$1`],
      ["DELETE", `DELETE FROM ${name} WHERE ${ident(key)}=$1`],
    ]) {
      checks[`${table}_${verb}_owner`] = await refusal(db, sql, [value], "55000");
      checks[`${table}_${verb}_runtime`] = await refusal(db, sql, [value], "42501", "portal_research_runtime");
    }
    checks[`${table}_TRUNCATE_runtime`] = await refusal(db, `TRUNCATE ${name}`, [], "42501", "portal_research_runtime");
    const prefix = value.slice(0, 4);
    const clone = `INSERT INTO ${name} SELECT (jsonb_populate_record(NULL::${name},to_jsonb(t)||$2::jsonb)).*
      FROM ${name} t WHERE ${ident(key)}=$1`;
    const patch = { [key]: `${prefix}${"b".repeat(20)}` };
    checks[`${table}_duplicate`] = await refusal(db, clone, [value, JSON.stringify(patch)], "23505");
    const shape = table === "provider_attempt_bindings" ? { consent_ids: {} }
      : table === "egress_consents" ? { classes: [] }
        : table === "egress_consent_revocations" ? { reason: "" } : { model_profile_ref: "-" };
    checks[`${table}_shape`] = await refusal(db, clone, [value, JSON.stringify({ ...patch, ...shape })], "23514");
    if (table !== "egress_consents") checks[`${table}_target`] = await refusal(db, clone,
      [value, JSON.stringify({ ...patch, actor_user_id: "TEST_ONLY_FOREIGN_ACTOR" })], "23514");
  }
  const before = (await db.query("SELECT to_jsonb(u)::text AS row FROM public.portal_users u WHERE user_id=$1", [USER])).rows;
  checks.current_authority_drain = await refusal(db, "UPDATE public.portal_users SET role='ADMIN' WHERE user_id=$1", [USER],
    "P0001", undefined, "NATIVE_CURRENT_READ_DRAIN_REQUIRED");
  expect((await db.query("SELECT to_jsonb(u)::text AS row FROM public.portal_users u WHERE user_id=$1", [USER])).rows).toEqual(before);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    expect((await client.query("UPDATE public.portal_users SET display_name='TEST_ONLY harmless display' WHERE user_id=$1 RETURNING user_id", [USER])).rowCount).toBe(1);
  } finally { await client.query("ROLLBACK"); client.release(); }
  checks.harmless_display_update_rolled_back = true;
  expect((await db.query("SELECT to_jsonb(u)::text AS row FROM public.portal_users u WHERE user_id=$1", [USER])).rows).toEqual(before);
  return checks;
}

// No catalog OID is serialized. PostgreSQL identifies dependency endpoints by
// object type, schema and SQL identity; ACL entries carry role names.
const userSchema = "n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'";
async function snapshot(db: Pool, ignoredRole: string | null = null): Promise<Facts> {
  const client = await db.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL search_path=pg_catalog");
    const queries: Record<string, string> = {
      database: `SELECT datname,pg_get_userbyid(datdba) AS owner,pg_encoding_to_char(encoding) AS encoding,
        datcollate,datctype,datconnlimit,datallowconn,datistemplate,datlocprovider,daticulocale,datcollversion,
        datacl IS NULL AS acl_is_default,ARRAY(SELECT x::text FROM unnest(datacl) x ORDER BY x::text) AS acl FROM pg_database WHERE datname=current_database()`,
      schemas: `SELECT nspname,pg_get_userbyid(nspowner) AS owner,nspacl IS NULL AS acl_is_default,
        ARRAY(SELECT x::text FROM unnest(nspacl) x ORDER BY x::text) AS acl FROM pg_namespace n WHERE ${userSchema}`,
      relations: `SELECT n.nspname,c.relname,c.relkind,c.relpersistence,c.relreplident,c.relrowsecurity,c.relforcerowsecurity,
        c.relispopulated,c.reloptions,pg_get_userbyid(c.relowner) AS owner,c.relacl IS NULL AS acl_is_default,
        ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text) AS acl,
        ts.spcname AS tablespace,pg_get_partkeydef(c.oid) AS partition_key,pg_get_expr(c.relpartbound,c.oid) AS partition_bound
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_tablespace ts ON ts.oid=c.reltablespace WHERE ${userSchema}`,
      columns: `SELECT n.nspname,c.relname,row_number() OVER (PARTITION BY c.oid ORDER BY a.attnum) AS ordinal,
        a.attname,format_type(a.atttypid,a.atttypmod) AS type,
        a.attnotnull,a.attidentity,a.attgenerated,a.attstorage,a.attcompression,a.attstattarget,
        cn.nspname AS collation_schema,co.collname AS collation,pg_get_expr(d.adbin,d.adrelid) AS default_expression,
        a.attacl IS NULL AS acl_is_default,ARRAY(SELECT x::text FROM unnest(a.attacl) x ORDER BY x::text) AS acl
        FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
        LEFT JOIN pg_collation co ON co.oid=a.attcollation LEFT JOIN pg_namespace cn ON cn.oid=co.collnamespace
        WHERE ${userSchema} AND a.attnum>0 AND NOT a.attisdropped`,
      constraints: `SELECT n.nspname,k.conname,k.contype,c.relname,t.typname,k.condeferrable,k.condeferred,k.convalidated,
        pg_get_constraintdef(k.oid,false) AS definition FROM pg_constraint k JOIN pg_namespace n ON n.oid=k.connamespace
        LEFT JOIN pg_class c ON c.oid=k.conrelid LEFT JOIN pg_type t ON t.oid=k.contypid WHERE ${userSchema}`,
      indexes: `SELECT n.nspname,c.relname,pg_get_indexdef(i.indexrelid) AS definition,i.indisvalid,i.indisready,i.indislive,
        i.indisclustered,i.indisreplident FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema}`,
      views: `SELECT n.nspname,c.relname,pg_get_viewdef(c.oid,false) AS definition FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema} AND c.relkind IN ('v','m')`,
      rules: `SELECT n.nspname,c.relname,r.rulename,r.ev_enabled,pg_get_ruledef(r.oid,false) AS definition
        FROM pg_rewrite r JOIN pg_class c ON c.oid=r.ev_class JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema}`,
      inheritance: `SELECT n.nspname,c.relname,i.inhseqno,p.oid::regclass::text AS parent FROM pg_inherits i
        JOIN pg_class c ON c.oid=i.inhrelid JOIN pg_class p ON p.oid=i.inhparent JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema}`,
      functions: `SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
        pg_get_functiondef(p.oid) AS definition,pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proleakproof,p.provolatile,p.proparallel,
        p.proconfig,p.proacl IS NULL AS acl_is_default,ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text) AS acl
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE ${userSchema} AND p.prokind IN ('f','p','w')`,
      triggers: `SELECT n.nspname,c.relname,CASE WHEN t.tgisinternal THEN k.conname ELSE t.tgname END AS name,
        t.tgenabled,t.tgisinternal,t.tgtype,t.tgdeferrable,t.tginitdeferred,t.tgfoid::regprocedure::text AS function,
        ARRAY(SELECT a.attname FROM unnest(t.tgattr::smallint[]) WITH ORDINALITY x(num,seq)
          JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=x.num ORDER BY x.seq) AS columns,
        encode(t.tgargs,'hex') AS arguments,t.tgconstrrelid::regclass::text AS referenced_table,
        CASE WHEN NOT t.tgisinternal THEN pg_get_triggerdef(t.oid,false) END AS definition
        FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        LEFT JOIN pg_constraint k ON k.oid=t.tgconstraint WHERE ${userSchema}`,
      event_triggers: `SELECT evtname,evtevent,evtenabled,pg_get_userbyid(evtowner) AS owner,evtfoid::regprocedure::text AS function,evttags FROM pg_event_trigger`,
      policies: `SELECT n.nspname,c.relname,p.polname,p.polcmd,p.polpermissive,
        ARRAY(SELECT CASE WHEN x=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x) END FROM unnest(p.polroles) x ORDER BY 1) AS roles,
        pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression
        FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema}`,
      default_acl: `SELECT pg_get_userbyid(d.defaclrole) AS owner,n.nspname,d.defaclobjtype,
        ARRAY(SELECT x::text FROM unnest(d.defaclacl) x ORDER BY x::text) AS acl FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace`,
      sequences: `SELECT n.nspname,c.relname,format_type(s.seqtypid,NULL) AS type,s.seqstart::text,s.seqincrement::text,
        s.seqmax::text,s.seqmin::text,s.seqcache::text,s.seqcycle FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema}`,
      types: `SELECT n.nspname,t.typname,t.typtype,t.typcategory,t.typnotnull,format_type(t.typbasetype,t.typtypmod) AS base,
        t.typdefault,pg_get_userbyid(t.typowner) AS owner,t.typacl IS NULL AS acl_is_default,
        ARRAY(SELECT x::text FROM unnest(t.typacl) x ORDER BY x::text) AS acl,
        ARRAY(SELECT e.enumlabel FROM pg_enum e WHERE e.enumtypid=t.oid ORDER BY e.enumsortorder) AS labels
        FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE ${userSchema}`,
      extensions: `SELECT e.extname,e.extversion,n.nspname,e.extrelocatable,pg_get_userbyid(e.extowner) AS owner
        FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE ${userSchema}`,
      dependencies: `SELECT o.type AS object_type,o.schema AS object_schema,
        CASE WHEN ot.tgisinternal THEN format('%s:%I:%s:%s',ot.tgrelid::regclass,ok.conname,ot.tgtype,ot.tgfoid::regprocedure)
          WHEN o.schema='pg_toast' AND d.classid='pg_class'::regclass THEN
            (SELECT format('TOAST %s OF %s',o.type,c.oid::regclass) FROM pg_class c WHERE c.reltoastrelid=d.objid
              OR c.reltoastrelid=(SELECT indrelid FROM pg_index WHERE indexrelid=d.objid)) ELSE o.identity END AS object,
        r.type AS referenced_type,r.schema AS referenced_schema,
        CASE WHEN rt.tgisinternal THEN format('%s:%I:%s:%s',rt.tgrelid::regclass,rk.conname,rt.tgtype,rt.tgfoid::regprocedure)
          WHEN r.schema='pg_toast' AND d.refclassid='pg_class'::regclass THEN
            (SELECT format('TOAST %s OF %s',r.type,c.oid::regclass) FROM pg_class c WHERE c.reltoastrelid=d.refobjid
              OR c.reltoastrelid=(SELECT indrelid FROM pg_index WHERE indexrelid=d.refobjid)) ELSE r.identity END AS referenced,d.deptype
        FROM pg_depend d CROSS JOIN LATERAL pg_identify_object(d.classid,d.objid,d.objsubid) o
        CROSS JOIN LATERAL pg_identify_object(d.refclassid,d.refobjid,d.refobjsubid) r
        LEFT JOIN pg_trigger ot ON d.classid='pg_trigger'::regclass AND ot.oid=d.objid LEFT JOIN pg_constraint ok ON ok.oid=ot.tgconstraint
        LEFT JOIN pg_trigger rt ON d.refclassid='pg_trigger'::regclass AND rt.oid=d.refobjid LEFT JOIN pg_constraint rk ON rk.oid=rt.tgconstraint
        WHERE (o.schema IS NOT NULL AND o.schema !~ '^pg_' AND o.schema <> 'information_schema')
           OR (r.schema IS NOT NULL AND r.schema !~ '^pg_' AND r.schema <> 'information_schema')
           OR (d.classid='pg_namespace'::regclass AND d.objid IN (SELECT oid FROM pg_namespace n WHERE ${userSchema}))
           OR (d.refclassid='pg_namespace'::regclass AND d.refobjid IN (SELECT oid FROM pg_namespace n WHERE ${userSchema}))`,
      ownership_and_acl_dependencies: `WITH local_dependencies AS MATERIALIZED (
        SELECT * FROM pg_shdepend WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
          OR (classid='pg_database'::regclass AND objid=(SELECT oid FROM pg_database WHERE datname=current_database())))
        SELECT o.type AS object_type,o.schema AS object_schema,o.identity AS object,
        r.type AS referenced_type,r.identity AS referenced,d.deptype FROM local_dependencies d
        CROSS JOIN LATERAL pg_identify_object(d.classid,d.objid,d.objsubid) o
        CROSS JOIN LATERAL pg_identify_object(d.refclassid,d.refobjid,0) r
        WHERE (d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND
          ((o.schema IS NOT NULL AND o.schema !~ '^pg_' AND o.schema <> 'information_schema') OR d.classid IN ('pg_namespace'::regclass,'pg_default_acl'::regclass)))
          OR (d.classid='pg_database'::regclass AND d.objid=(SELECT oid FROM pg_database WHERE datname=current_database()))`,
      roles: `SELECT to_jsonb(r)-ARRAY['oid','rolpassword'] AS role FROM pg_roles r WHERE rolname IS DISTINCT FROM $1`,
      memberships: `SELECT a.rolname AS role,b.rolname AS member,
        CASE WHEN a.rolname ~ '^pg_' AND b.rolname ~ '^pg_' AND m.grantor=10
          THEN 'INITDB_BOOTSTRAP_ADMIN' ELSE g.rolname END AS grantor,
        to_jsonb(m)-ARRAY['oid','roleid','member','grantor'] AS options FROM pg_auth_members m
        JOIN pg_roles a ON a.oid=m.roleid JOIN pg_roles b ON b.oid=m.member JOIN pg_roles g ON g.oid=m.grantor`,
      role_settings: `SELECT COALESCE(r.rolname,'ALL') AS role,COALESCE(d.datname,'ALL') AS database,s.setconfig
        FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid=s.setrole LEFT JOIN pg_database d ON d.oid=s.setdatabase`,
    };
    const facts: Facts = {};
    for (const [key, sql] of Object.entries(queries)) facts[key] = sortRows((await client.query(sql, key === "roles" ? [ignoredRole] : [])).rows);
    const sequences = (await client.query(`SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema} AND c.relkind='S' ORDER BY 1,2`)).rows;
    facts.sequence_values = [];
    for (const row of sequences) (facts.sequence_values as unknown[]).push({ schema: row.nspname, name: row.relname,
      ...(await client.query(`SELECT last_value::text,is_called FROM ${tableName(row.nspname, row.relname)}`)).rows[0] });
    const tables = (await client.query(`SELECT n.nspname,c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema} AND c.relkind IN ('r','p','m') ORDER BY 1,2`)).rows;
    const content: Facts[] = [];
    for (const row of tables) {
      const rows = (await client.query(`SELECT to_jsonb(t)::text AS row FROM ${tableName(row.nspname, row.relname)} t ORDER BY to_jsonb(t)::text COLLATE "C"`)).rows;
      const hash = createHash("sha256");
      for (const value of rows) hash.update(value.row).update("\n");
      content.push({ schema: row.nspname, table: row.relname, count: rows.length, sorted_content_sha256: hash.digest("hex") });
    }
    facts.table_content = content;
    await client.query("COMMIT");
    return facts;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function verifyBootstrapExclusion(source: Pool, restored: Pool, cell: Cell): Promise<string | null> {
  const role = cell.restore_bootstrap_role;
  if (role === undefined) return null;
  expect(role).toBe(decodeURIComponent(new URL(cell.restored.url).username));
  expect(role).not.toBe(decodeURIComponent(new URL(cell.source.url).username));
  expect((await source.query("SELECT rolname FROM pg_roles WHERE rolname=$1", [role])).rows).toEqual([]);
  expect((await restored.query("SELECT rolname,rolsuper,rolcanlogin,oid=10 AS initdb_admin FROM pg_roles WHERE rolname=$1", [role])).rows)
    .toEqual([{ rolname: role, rolsuper: true, rolcanlogin: true, initdb_admin: true }]);
  // Initial system-to-system pg_monitor memberships may name initdb's admin as
  // grantor. Compare their options and identities, normalizing only that
  // bootstrap grantor. Any application membership or membership OF it refuses.
  expect((await restored.query(`SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid IN (m.roleid,m.member,m.grantor)
    JOIN pg_roles a ON a.oid=m.roleid JOIN pg_roles b ON b.oid=m.member
    WHERE r.rolname=$1 AND NOT (r.oid=10 AND m.grantor=r.oid AND a.rolname ~ '^pg_' AND b.rolname ~ '^pg_')`, [role])).rows).toEqual([]);
  const uses = (await restored.query(`WITH local_dependencies AS MATERIALIZED (
      SELECT * FROM pg_shdepend WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
        OR (classid='pg_database'::regclass AND objid=(SELECT oid FROM pg_database WHERE datname=current_database())))
    SELECT o.type,o.schema,o.identity,d.deptype FROM local_dependencies d
    JOIN pg_roles r ON d.refclassid='pg_authid'::regclass AND r.oid=d.refobjid
    CROSS JOIN LATERAL pg_identify_object(d.classid,d.objid,d.objsubid) o
    WHERE r.rolname=$1 AND ((d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND
      ((o.schema IS NOT NULL AND o.schema !~ '^pg_' AND o.schema <> 'information_schema')
        OR d.classid IN ('pg_namespace'::regclass,'pg_default_acl'::regclass)))
      OR (d.classid='pg_database'::regclass AND d.objid=(SELECT oid FROM pg_database WHERE datname=current_database())))`, [role])).rows;
  expect(uses, "bootstrap role must own/grant no application object").toEqual([]);
  // Pinned initdb roles have no pg_shdepend ownership edges. Check owner
  // columns directly as well; R2 exposed extension members hidden by that fact.
  const directOwners = (await restored.query(`SELECT kind,object FROM (
      SELECT 'relation' AS kind,format('%I.%I',n.nspname,c.relname) AS object,c.relowner AS owner
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${userSchema}
      UNION ALL SELECT 'function',p.oid::regprocedure::text,p.proowner
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE ${userSchema}
      UNION ALL SELECT 'type',format('%I.%I',n.nspname,t.typname),t.typowner
        FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE ${userSchema}
      UNION ALL SELECT 'schema',n.nspname,n.nspowner FROM pg_namespace n WHERE ${userSchema}
      UNION ALL SELECT 'extension',e.extname,e.extowner FROM pg_extension e
        JOIN pg_namespace n ON n.oid=e.extnamespace WHERE ${userSchema}
      UNION ALL SELECT 'event_trigger',evtname,evtowner FROM pg_event_trigger
      UNION ALL SELECT 'default_acl',d.oid::text,d.defaclrole FROM pg_default_acl d
      UNION ALL SELECT 'database',datname,datdba FROM pg_database WHERE datname=current_database()
    ) objects WHERE owner=(SELECT oid FROM pg_roles WHERE rolname=$1)`, [role])).rows;
  expect(directOwners, "bootstrap role must directly own no application object, including pinned dependencies").toEqual([]);
  expect((await restored.query("SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole WHERE r.rolname=$1", [role])).rows).toEqual([]);
  return role;
}

describe.skipIf(!requested)("ANPI NIGHT N2 complete restore authority on two disposable physical clusters", () => {
  it("runs the requested SEED or unmigrated COMPARE stage without weakening any guard", async () => {
    const cell = loadCell();
    const stage = process.env.ANPI_NIGHT_RESTORE_STAGE;
    expect(["SEED", "COMPARE"]).toContain(stage);
    const result: Facts = { schema_version: "anpi.night.restore-result.v1", phase: "N2", stage, baseline: BASELINE,
      owner: cell.owner, manifest_sha256: sha(readFileSync(MANIFEST)), status: "FAIL",
      synthetic: "TEST_ONLY", native_requests: 0, compute_runs: 0, vendor_egress: false };
    const source = pool(cell.source);
    const restored = pool(cell.restored, stage === "SEED");
    try {
      result.source = await identity(source, cell.source);
      result.restored = await identity(restored, cell.restored, stage === "SEED");
      expect((result.source as Facts).owner).toBe(decodeURIComponent(new URL(cell.source.url).username));
      if (stage === "SEED") {
        expect((await source.query("SELECT to_regclass('public.pgmigrations') AS ledger")).rows[0].ledger, "SEED requires a fresh source DB").toBeNull();
        await runControlApiMigrations(cell.source.url, migrations, () => {});
        await seed(source);
        result.capabilities = await capabilities(source);
        const before = await snapshot(source);
        result.negative_writes = await negativeWrites(source);
        expect(await snapshot(source), "negative probes must roll back completely").toEqual(before);
        result.snapshot_sha256 = sha(stable(before));
        result.table_content = before.table_content;
        result.positive_authority_control_before_custody = true;
      } else {
        expect((result.source as Facts).owner).toBe(decodeURIComponent(new URL(cell.source.url).username));
        expect((result.restored as Facts).owner).toBe((result.source as Facts).owner);
        expect((result.restored as Facts).version).toBe((result.source as Facts).version);
        const ignored = await verifyBootstrapExclusion(source, restored, cell);
        result.ignored_bootstrap_role = ignored;
        // COMPARE never calls the migrator or seed. Bind to the completed SEED.
        const seedResult = JSON.parse(readFileSync("/evidence/n2-restore-SEED-result.json", "utf8")) as Facts;
        expect(seedResult).toMatchObject({ status: "PASS", baseline: BASELINE, owner: cell.owner,
          manifest_sha256: result.manifest_sha256, stage: "SEED" });
        result.source_capabilities = await capabilities(source);
        result.restored_capabilities = await capabilities(restored);
        expect(result.restored_capabilities).toEqual(result.source_capabilities);
        const original = await snapshot(source);
        const copy = await snapshot(restored, ignored);
        expect(sha(stable(original)), "source unchanged since SEED").toBe(seedResult.snapshot_sha256);
        const structures = JSON.stringify({ schema_version: "anpi.night.restore-structures.v1",
          baseline: BASELINE, owner: cell.owner, manifest_sha256: result.manifest_sha256, stage: "COMPARE",
          synthetic: "TEST_ONLY", vendor_egress: false, source_snapshot: original, restored_snapshot: copy,
          source_stable_sha256: sha(stable(original)), diagnostic: diagnoseSnapshots(original, copy) }, null, 2) + "\n";
        writeFileSync("/evidence/n2-restore-COMPARE-structures.json", structures, { mode: 0o600, flag: "wx" });
        result.structures_sha256 = sha(structures);
        let rawEqual = true;
        try {
          expect(copy, "full structural, ACL, dependency, role and content equivalence").toEqual(original);
        } catch (error) {
          if (!(error instanceof Error) || error.name !== "AssertionError") throw error;
          rawEqual = false;
        }
        result.raw_snapshot_equality = rawEqual ? "PASS" : "FAIL";
        const proof = await semanticProof(source, restored, original, copy);
        verifiedSnapshots(original, copy, proof);
        const equivalence = JSON.stringify({ schema_version: SEMANTIC_RULE, baseline: BASELINE,
          owner: cell.owner, manifest_sha256: result.manifest_sha256, structures_sha256: result.structures_sha256,
          raw_snapshot_equality: result.raw_snapshot_equality, proof, status: "PASS",
          synthetic: "TEST_ONLY", vendor_egress: false }, null, 2) + "\n";
        writeFileSync("/evidence/n2-restore-COMPARE-equivalence.json", equivalence, { mode: 0o600, flag: "wx" });
        result.equivalence_sha256 = sha(equivalence);
        result.acceptance_rule = SEMANTIC_RULE;
        result.snapshot_sha256 = sha(stable(original));
        result.table_content = original.table_content;
        result.compared_categories = Object.keys(original);
        result.source_negative_writes = await negativeWrites(source);
        result.restored_negative_writes = await negativeWrites(restored);
        expect(await snapshot(source)).toEqual(original);
        expect(await snapshot(restored, ignored)).toEqual(copy);
        result.migrations_or_seed_in_compare = 0;
      }
      result.status = "PASS";
    } catch (error) {
      // No connection strings, credentials or stack are included in receipts.
      result.failure = { name: error instanceof Error ? error.name : "UnknownError",
        message: error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/g, "[REDACTED_TEST_DATABASE_URL]") : "unknown" };
      throw error;
    } finally {
      await Promise.all([source.end(), restored.end()]);
      writeFileSync(`/evidence/n2-restore-${stage}-result.json`, JSON.stringify(result, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    }
  }, 180_000);

  it("uses real PostgreSQL canonical CHECK parsing and rejects changed predicates", async () => {
    const cell = loadCell(), db = pool(cell.source);
    try {
      const before = await snapshot(db);
      const nested = "CHECK ((((octet_length(currency) >= 2) AND (octet_length(currency) <= 12)) AND (currency ~ '^[A-Z0-9]+$'::text)))";
      const flat = "CHECK (((octet_length(currency) >= 2) AND (octet_length(currency) <= 12) AND (currency ~ '^[A-Z0-9]+$'::text)))";
      const canonical = await canonicalCheck(db, "public", "governance_approval_analytics_scopes", nested);
      expect(await canonicalCheck(db, "public", "governance_approval_analytics_scopes", flat)).toBe(canonical);
      const changed = [
        flat.replace(">= 2", ">= 3"), flat.replace("<= 12", "<= 11"),
        flat.replace(" AND ", " OR "), flat.replace("octet_length", "char_length"),
        narrowedCurrencyPattern(flat),
        "CHECK (((octet_length(currency) >= 2) AND (currency ~ '^[A-Z0-9]+$'::text)))",
      ];
      for (const definition of changed)
        expect(await canonicalCheck(db, "public", "governance_approval_analytics_scopes", definition)).not.toBe(canonical);
      expect(await snapshot(db), "TEMP proof/negative checks leave full source facts unchanged").toEqual(before);
    } finally { await db.end(); }
  }, 180_000);
});
