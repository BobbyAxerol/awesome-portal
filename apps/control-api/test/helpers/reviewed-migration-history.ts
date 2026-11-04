import { resolve } from "node:path";

const history = require("../../migrations/support/history-join-v1.cjs") as {
  manifest: { lineages: { research: string[] } };
  verifyCatalog: (directory: string) => void;
};

/** Historical ordinal checks apply to their source lineage. Validate the whole
 * physical catalog first: filtering must not hide changed or unreviewed SQL. */
export function reviewedResearchMigrationFiles(directory = resolve(__dirname, "../../migrations")): string[] {
  history.verifyCatalog(directory);
  return history.manifest.lineages.research.map(name => `${name}.sql`).sort();
}
