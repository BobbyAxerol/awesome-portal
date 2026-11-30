/**
 * S12-P4A · the control-api zod schemas, loaded at test time only.
 *
 * The parity tests (`writeContract.test.ts`, `refineContract.test.ts`) parse
 * the frontend fixtures with control-api's own schemas. They must not name
 * control-api as a module: the portal-web image build (`tsc -b`) copies only
 * `apps/portal/frontend` and `packages/contracts`, so a static
 * `import("…/control-api/…")` or `typeof import(…)` fails there with TS2307.
 *
 * Vite's `import.meta.glob` is a transform-time pattern, not a module
 * reference: tsc never resolves it, and in the full repo vitest expands it to
 * lazy loaders of the real schemas. Without control-api the pattern matches
 * nothing (or its zod cannot load) and the loader answers null, so the
 * parity blocks report skipped, never passed (DX-107). The modules are typed
 * through the small `SchemaModule` interface below.
 */

/** The one zod method the parity tests call. */
export interface SafeParser {
  safeParse(value: unknown): { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } };
  parse(value: unknown): unknown;
}

/** A contract module seen as its exported schemas. */
export type SchemaModule = { readonly [exportName: string]: SafeParser };

/* The three contract files the parity tests read, as lazy loaders keyed by their path (empty when control-api is absent). */
const LOADERS: Record<string, () => Promise<unknown>> = import.meta.glob("../../../../../../control-api/src/ai-native/{session.contract,drafts/drafts.contract,authoring/authoring.contract}.ts");

/** `session.contract`, `drafts/drafts.contract`, `authoring/authoring.contract` → the module, or null when it cannot load here. */
export async function loadControlApiContract(relativePath: string): Promise<SchemaModule | null> {
  const key = Object.keys(LOADERS).find((path) => path.endsWith(`/control-api/src/ai-native/${relativePath}.ts`));
  if (key === undefined) return null;
  try {
    return (await LOADERS[key]()) as SchemaModule;
  } catch {
    return null;
  }
}
