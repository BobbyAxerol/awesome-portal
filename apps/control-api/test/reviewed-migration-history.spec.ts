import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reviewedResearchMigrationFiles } from "./helpers/reviewed-migration-history";

const source = resolve(__dirname, "../migrations");
const owned: string[] = [];
function copyCatalog(): string {
  const dir = mkdtempSync(join(tmpdir(), "reviewed-migration-history-"));
  owned.push(dir);
  cpSync(source, dir, { recursive: true });
  return dir;
}
afterEach(() => { for (const dir of owned.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("historical ordinal checks cannot hide catalog drift", () => {
  it("keeps the exact Research sequence while the accepted AI sequence coexists", () => {
    const files = reviewedResearchMigrationFiles();
    expect(files).toHaveLength(152);
    expect(files.filter(name => name.startsWith("1723680000146_")))
      .toEqual(["1723680000146_execution-f0-apply-attempts.sql"]);
    expect(files).not.toContain("1723680000146_ai-native-rag-v1.sql");
    expect(files.filter(name => name.startsWith("1723680000012_"))).toEqual([
      "1723680000012_execution-n09-governance-workflow.sql",
      "1723680000012_session-activation-proof.sql",
      "1723680000012_z_n09-governance-workflow-legacy-compatibility.sql",
    ]);
    const ordinals = files.map(name => Number(name.split("_")[0])).filter(number => number >= 1723680000143);
    expect(new Set(ordinals).size).toBe(ordinals.length);
  });
  it("refuses an additional historical collision rather than filtering it out", () => {
    const dir = copyCatalog();
    writeFileSync(join(dir, "1723680000146_unreviewed-collision.sql"), "SELECT 1;\n");
    expect(() => reviewedResearchMigrationFiles(dir)).toThrow(/unreviewed historical catalog entry/);
  });
  it("refuses a changed AI migration even though it is outside the returned Research sequence", () => {
    const dir = copyCatalog();
    writeFileSync(join(dir, "1723680000146_ai-native-rag-v1.sql"), "SELECT 1;\n");
    expect(() => reviewedResearchMigrationFiles(dir)).toThrow(/immutable SQL differs/);
  });
  it("refuses a missing source definition before returning any sequence", () => {
    const dir = copyCatalog();
    rmSync(join(dir, "1723680000147_execution-manager-series-observations.sql"));
    expect(() => reviewedResearchMigrationFiles(dir)).toThrow();
  });
});
