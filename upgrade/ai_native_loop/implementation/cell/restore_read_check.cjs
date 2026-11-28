/*
 * BR-110 step 4.4 (QE-T102, S12-P13): read the RESTORED drill database through the control-api's own analysis repository
 * (the built `dist` code the running control-api uses, unchanged), and check each staged artifact the copy references against
 * the bytes on the artifact volume. Run inside the cell's control-api container, piped on stdin:
 *
 *   docker exec -i -e DRILL_DB=<drill db> ai-native-cell-control-api-1 node - < restore_read_check.cjs
 *
 * Reads only: the repository opens REPEATABLE READ READ ONLY transactions under the runtime role, as the service does; the
 * membership gate is the same `withActor` the HTTP handlers go through. The HTTP layer itself (session cookie, CSRF, rate
 * limits) is not involved. No row content is printed: digests, sizes, counts and outcomes only. Exit 1 on any mismatch.
 */
"use strict";
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { Pool } = require("/opt/control-api/node_modules/pg");
const { AiNativeAnalysisRepository } = require("/opt/control-api/dist/ai-native/analysis/analysis.repository.js");

async function main() {
  const drill = process.env.DRILL_DB;
  if (!drill || !/^ai_native_drill_[0-9a-z]+$/.test(drill)) throw new Error("DRILL_DB must name an ai_native_drill_* database");
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${drill}`;
  const root = process.env.AI_NATIVE_ARTIFACT_ROOT;
  const pool = new Pool({ connectionString: url.toString(), max: 2 });
  const lines = [];
  let failed = 0;
  try {
    const { rows: refs } = await pool.query(`
      SELECT m.artifact_id, m.analysis_id, a.workspace_id, a.actor_user_id,
             (SELECT u.user_id FROM portal_users u WHERE NOT EXISTS (SELECT 1 FROM workspace_members w WHERE w.workspace_id = a.workspace_id AND w.user_id = u.user_id) ORDER BY u.user_id LIMIT 1) AS outsider
        FROM ai_native.artifact_manifests m JOIN ai_native.analyses a USING (analysis_id)
       WHERE m.storage_ref IS NOT NULL ORDER BY m.artifact_id`);
    const repository = new AiNativeAnalysisRepository(pool);
    lines.push(`drill_db=${drill} storage_ref_manifests=${refs.length} artifact_root=${root ? "set" : "unset"}`);
    for (const ref of refs) {
      const scope = { actorUserId: ref.actor_user_id, workspaceId: ref.workspace_id };
      const read = await repository.withActor(scope, "read", async (tx) => ({
        analysis: await tx.getAnalysis(ref.analysis_id),
        listed: await tx.artifacts(ref.analysis_id),
        artifact: await tx.getArtifact(ref.artifact_id),
      }));
      const artifact = read.artifact;
      const listed = read.listed.some((row) => row.artifact_id === ref.artifact_id);
      let bytes = null;
      try {
        bytes = readFileSync(join(root, artifact.storage_ref));
      } catch {
        bytes = null;
      }
      const digest = bytes === null ? null : `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
      const records = bytes === null ? [] : bytes.toString("utf8").split("\n").filter((line) => line.length > 0);
      let parsed = 0;
      for (const record of records) {
        try {
          JSON.parse(record);
          parsed += 1;
        } catch {
          break;
        }
      }
      let outsider = "no outsider in portal_users";
      if (ref.outsider) {
        outsider = await repository
          .withActor({ actorUserId: ref.outsider, workspaceId: ref.workspace_id }, "read", (tx) => tx.getArtifact(ref.artifact_id))
          .then(() => "READ (not refused)", (error) => `refused (${error.constructor.name})`);
      }
      const ok = read.analysis !== null && listed && artifact !== null && artifact.state === "READY" && digest === artifact.digest
        && bytes.length === Number(artifact.size_bytes) && records.length === Number(artifact.rows_count) && parsed === records.length
        && outsider.startsWith("refused");
      if (!ok) failed += 1;
      lines.push([
        `${ok ? "MATCH" : "MISMATCH"} ${ref.artifact_id}`,
        `analysis ${read.analysis ? "read" : "MISSING"} · listed ${listed ? "yes" : "NO"} · state ${artifact?.state}`,
        `file ${bytes === null ? "MISSING" : "present"} · sha256 ${digest === artifact?.digest ? "= manifest digest" : "≠ manifest digest"} (${artifact?.digest?.slice(0, 19)}…)`,
        `bytes ${bytes?.length ?? "–"} vs size_bytes ${artifact?.size_bytes} · records ${records.length} vs rows_count ${artifact?.rows_count} · ${parsed} parse as JSON`,
        `non-member read ${outsider}`,
      ].join(" · "));
    }
  } finally {
    await pool.end();
  }
  lines.push(`restore_read_check=${failed === 0 ? "PASS" : "FAIL"}`);
  process.stdout.write(`${lines.join("\n")}\n`);
  return failed === 0 ? 0 : 1;
}

main().then((code) => process.exit(code), (error) => {
  process.stdout.write(`restore_read_check=ERROR ${error.constructor.name}: ${String(error.message).slice(0, 160)}\n`);
  process.exit(1);
});
