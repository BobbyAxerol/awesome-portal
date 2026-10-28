/**
 * S4-A2 · the screen 03 fixture bodies parsed by the control-api zod schemas
 * themselves (`apps/control-api/src/ai-native/authoring/authoring.contract.ts`
 * as S4-B2 built it): every Check candidate record (PASS, FAIL at gate 2 with
 * five SKIPPED, REGISTERED_BYTES, PARSE_FAILED, expired), both registration
 * modes, the E2 parity preview and its list, the picker read, and the 03
 * request bodies the screen sends. Plus the product-code text guards of
 * 03-A09 / 03-A02 on the screen 03 sources. Test-only import; product code
 * never reads control-api (the boundary test checks that).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { loadControlApiContract, type SchemaModule } from "./controlApiContracts";

// Loaded dynamically: the control-api schemas resolve zod from control-api's own
// node_modules. A frontend-only checkout without them skips this block (reported
// as skipped, never as passed) instead of failing the lane (DX-107).
// S12-P4A: no static control-api reference (the portal-web `tsc -b` has no control-api); see controlApiContracts.ts.
type Authoring = SchemaModule;
const authoring: Authoring | null = await loadControlApiContract("authoring/authoring.contract");
const A = authoring as Authoring;

import { DFT, DR, MKT, pathAFixture, r3Parity, r3ParityList, r3Registration, r3Sources, r3Validation, R3_VAL, S4_SOURCE_CANDIDATE, sha } from "./fixtures";

function issues(result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }): string {
  return result.success ? "" : (result.error?.issues ?? []).map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n");
}

describe.skipIf(authoring === null)("screen 03 fixtures follow the S4-B2 authoring contract", () => {
  it("parses every Check candidate record", () => {
    for (const outcome of ["PASS", "FAIL", "REGISTERED_BYTES", "PARSE_FAILED"] as const) {
      expect(issues(A.AiNativeValidationSchema.safeParse(r3Validation(outcome))), outcome).toBe("");
    }
    expect(issues(A.AiNativeValidationSchema.safeParse(r3Validation("PASS", { expired: true })))).toBe("");
  });

  it("keeps the upstream gate order, SKIPPED and the quarantine code verbatim", () => {
    const gates = r3Validation("FAIL").upstream_gates!;
    expect(gates.gates.map((gate) => gate.state)).toEqual(["PASS", "FAIL", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED"]);
    const parsed = A.AiNativeUpstreamGatesSchema.parse(gates) as typeof gates;
    expect(parsed.gates[1]).toMatchObject({ n: 2, name: "entrypoint-importable", quarantine_code: "QUARANTINED_ENTRYPOINT" });
  });

  it("parses NEW and REUSED_EXISTING registration receipts, and refuses a NEW one without the upstream answer", () => {
    expect(issues(A.AiNativeRegistrationReceiptSchema.safeParse(r3Registration()))).toBe("");
    expect(issues(A.AiNativeRegistrationReceiptSchema.safeParse(r3Registration({ mode: "REUSED_EXISTING", replayed: true })))).toBe("");
    expect(A.AiNativeRegistrationReceiptSchema.safeParse({ ...r3Registration(), upstream: null }).success).toBe(false);
  });

  it("parses the parity preview, its list and the picker read", () => {
    expect(issues(A.AiNativePreviewSchema.safeParse(r3Parity()))).toBe("");
    expect(issues(A.AiNativePreviewListPageSchema.safeParse(r3ParityList([r3Parity()])))).toBe("");
    expect(issues(A.AiNativeAuthoringSourcesSchema.safeParse(r3Sources([pathAFixture("applied").draft])))).toBe("");
  });

  it("accepts the request bodies the screen sends", () => {
    expect(
      issues(
        A.AiNativeValidationCreateRequestSchema.safeParse({ draft_id: DFT, revision_id: DR(2), expected_source_digest: sha(S4_SOURCE_CANDIDATE), idempotency_key: "intent-key-0001" }),
      ),
    ).toBe("");
    expect(issues(A.AiNativeRegistrationCreateRequestSchema.safeParse({ validation_id: R3_VAL(1), acknowledged_source_digest: sha(S4_SOURCE_CANDIDATE), idempotency_key: "intent-key-0002" }))).toBe("");
    const target = pathAFixture("applied").previews[1];
    expect(
      issues(
        A.AiNativePreviewCreateRequestSchema.safeParse({
          draft_id: DFT,
          target: { kind: "WORKSPACE_REVISION", revision_id: DR(2) },
          mode: "REFACTOR_PARITY",
          pins: target.spec.pins,
          baseline_revision_id: DR(1),
          baseline_pins: target.spec.pins,
          binding_ref: MKT,
          window: target.spec.window,
          idempotency_key: "intent-key-0003",
        }),
      ),
    ).toBe("");
  });
});

describe("screen 03 product-code guards", () => {
  const ROOT = join(process.cwd(), "src", "features", "ai-native");
  const FILES = ["screens/RefineCandidate.tsx", "state/refine.ts", "api/authoringClient.ts"].map((name) => ({ name, text: readFileSync(join(ROOT, name), "utf8") }));

  it("never spells a gate total, a performance metric or a frozen DRAFT state of its own", () => {
    for (const file of FILES) {
      expect(file.text, file.name).not.toMatch(/7\/7|\bPnL\b|Sharpe|profit factor|win rate/);
      expect(file.text, file.name).not.toMatch(/lifecycle_state:\s*"DRAFT"/);
    }
  });

  it("never fakes the local syntax advisory chip (no local check exists in this wave)", () => {
    for (const file of FILES) expect(file.text, file.name).not.toMatch(/local syntax · ok/);
  });
});
