/**
 * A3-H · A3 §8.7 the authoring runtime pack against the source the authoring workflow really starts from, no database.
 *
 * The imported signal-notional pack states a grammar and limits taken from the p17 execution profile. This spec takes the
 * published template the 02 / 03 workflow seeds a draft with (`packages/contracts/ai-native/templates`, digest checked) and
 * checks it against every limit the pack states, with the limits read from the recipe table (not from the pack text), and checks
 * that the pack text names those same numbers; then that the preview's own runtime check (`declaredRuntime`) admits the template
 * and refuses a source declaring another pack. Each broken variant breaks exactly the rule it targets.
 *
 * What this does not prove: the restricted loader's verdict (`research_child.py` `_load_imported_entrypoint`, Python) on the same
 * bytes. That is the cell's validation lane (03 Check candidate on a template draft); no A3-H real spec covers it yet (A3-H as-built §5).
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { declaredRuntime } from "../src/ai-native/authoring/authoring.logic";
import { packByRef } from "../src/ai-native/context/packs/registry";
import { executionRecipe } from "../src/research/execution-recipes";
import { IMPORTED_ALPHA_ADAPTER_CONTRACT, IMPORTED_ALPHA_PROFILE_ID } from "../src/research/imported-alpha.profile";

const TEMPLATES = resolve(__dirname, "../../../packages/contracts/ai-native/templates");
const index = JSON.parse(readFileSync(resolve(TEMPLATES, "index.json"), "utf8")) as { templates: Array<{ file: string; source_digest: string; byte_length: number }> };
const recipe = executionRecipe(IMPORTED_ALPHA_PROFILE_ID);
const descriptor = recipe.descriptor as unknown as { source_contract: string; child_limits: { max_source_bytes: number } };
const maxWarmup = (recipe.budgets as { max_warmup_bars: number }).max_warmup_bars;
const COLUMNS = new Set(["open", "high", "low", "close", "volume"]);

/** The pack's grammar statements as checks over source text (the parts a text check can see). */
function packRules(source: string) {
  const contract = /^ALPHA_CONTRACT\s*=\s*\{/m.test(source);
  const schema = /["']schema_version["']\s*:\s*["']([^"']+)["']/.exec(source)?.[1] ?? null;
  const entrypoint = /["']entrypoint["']\s*:\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/.exec(source)?.[1] ?? null;
  const warmup = Number(/["']warmup_bars["']\s*:\s*(\d+)/.exec(source)?.[1] ?? Number.NaN);
  const columns = [...(/["']required_columns["']\s*:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? "").matchAll(/["']([a-z_]+)["']/g)].map((match) => match[1]!);
  const oneArgument = entrypoint !== null && new RegExp(`^def ${entrypoint}\\(\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\):`, "m").test(source);
  return {
    literal_contract: contract,
    schema_version: schema === descriptor.source_contract,
    entrypoint_one_argument: oneArgument,
    warmup_in_range: Number.isInteger(warmup) && warmup >= 0 && warmup <= maxWarmup,
    required_columns: columns.length > 0 && columns.every((column) => COLUMNS.has(column)),
    within_bytes: Buffer.byteLength(source, "utf8") <= descriptor.child_limits.max_source_bytes,
    no_imports: !/^\s*(import|from)\s+\S+/m.test(source),
    no_dunder: !/__[A-Za-z0-9_]+__/.test(source.replace(/^"""[\s\S]*?"""/, "")),
  };
}

describe("A3-H · §8.7 the imported authoring pack on the workflow's real template", () => {
  const entry = index.templates[0]!;
  const source = readFileSync(resolve(TEMPLATES, entry.file), "utf8");

  it("the published template is the bytes the index names", () => {
    expect(`sha256:${createHash("sha256").update(source, "utf8").digest("hex")}`).toBe(entry.source_digest);
    expect(Buffer.byteLength(source, "utf8")).toBe(entry.byte_length);
  });

  it("meets every limit the pack states, read from the recipe; the pack names the same numbers and contracts", () => {
    expect(packRules(source)).toEqual({ literal_contract: true, schema_version: true, entrypoint_one_argument: true, warmup_in_range: true,
      required_columns: true, within_bytes: true, no_imports: true, no_dunder: true });
    const pack = packByRef("runtime:imported_signal_notional_v1:1.1.0")!;
    expect(pack.content).toContain(`warmup_bars (an integer from 0 to ${maxWarmup})`);
    expect(pack.content).toContain(`at most ${descriptor.child_limits.max_source_bytes} bytes`);
    expect(pack.content).toContain(`schema_version ${descriptor.source_contract}`);
    expect(pack.content).toContain(`Security policy ${IMPORTED_ALPHA_ADAPTER_CONTRACT.security_policy} applies to this source only`);
    expect(declaredRuntime(source)).toEqual({ ok: true });
  });

  it("each broken variant breaks exactly its rule; a source declaring another pack is refused by the preview's runtime check", () => {
    const broken: Array<[string, string, string]> = [
      ["warmup_in_range", source.replace(/"warmup_bars": \d+/, `"warmup_bars": ${maxWarmup + 1}`), "warmup above the profile budget"],
      ["required_columns", source.replace(/"required_columns": \[[^\]]*\]/, `"required_columns": ["close", "funding"]`), "a column the context does not carry"],
      ["no_imports", `import os\n${source}`, "an import"],
      ["entrypoint_one_argument", source.replace("def generate_signals(context):", "def generate_signals(context, extra):"), "a second argument"],
    ];
    for (const [rule, variant, why] of broken) {
      const failed = Object.entries(packRules(variant)).filter(([, ok]) => !ok).map(([name]) => name);
      expect(failed, why).toEqual([rule]);
    }
    const foreign = source.replace(`"schema_version": "${descriptor.source_contract}"`, `"schema_version": "research.builtin-delta-rsi.v1"`);
    expect(declaredRuntime(foreign)).toMatchObject({ ok: false, pack: "research.builtin-delta-rsi.v1" });
  });
});
