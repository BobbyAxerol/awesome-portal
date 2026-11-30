/**
 * Paths of the lane, computed from this file (never from the caller's cwd).
 *
 * The FE test fixtures (`src/features/ai-native/__tests__/fixtures.ts`) read
 * contract samples relative to `process.cwd()`, which must be the frontend
 * package; the lane runs from there (see the rerun command in the config
 * header), and this module pins it so a run started elsewhere still reads the
 * same samples.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const FRONTEND = join(HERE, "..", "..");
export const REPO = join(FRONTEND, "..", "..", "..");
export const CONTRACTS = join(REPO, "packages", "contracts");
export const AI_SAMPLES = join(CONTRACTS, "ai-native");

if (process.cwd() !== FRONTEND) process.chdir(FRONTEND);
