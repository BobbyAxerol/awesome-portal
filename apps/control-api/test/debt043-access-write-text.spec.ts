import { describe, expect, it } from "vitest";
import {
  accessPreview,
  accessProposal,
  accessRevoke,
  accessText,
  accessWriteText,
  grantChange,
} from "../src/execution-v2/access.contract";

const VALID_DIGEST = `sha256:${"a".repeat(64)}`;

function baseGrantChange(overrides: Record<string, unknown> = {}) {
  return {
    subject_user_id: "usr_stan_01",
    action: "portfolio.read",
    effect: "ALLOW",
    selector: { kind: "EXPLICIT_RESOURCE_SET", resource_kind: "PORTFOLIO", ids: ["pf_core_01"] },
    environments: ["paper"],
    valid_from_ms: 1_788_000_000_000,
    valid_until_ms: null,
    delegable_actions: [],
    ceiling_grant_id: "grant_root_bobby",
    expected_ceiling_revision: "rev_ceil_01",
    expected_policy_revision: "rev_pol_01",
    expected_ts_membership_revision: null,
    reason: "Cấp quyền xem danh mục Paper cho Stan.",
    ...overrides,
  };
}

describe("DEBT-UXM07-043: access write-side unsafe text parity with FE strict readers", () => {
  const UNSAFE_SAMPLES = [
    ["whitespace-only", "   "],
    ["bidi override RLO", "usr_\u202eadmin"],
    ["bidi isolate LRI", "pf_\u2066core"],
    ["Arabic letter mark", "pf_\u061c01"],
    ["Mongolian vowel separator", "pf_\u180e01"],
    ["zero-width space", "usr\u200b_01"],
    ["BOM / ZWNBSP", "usr_\ufeff01"],
    ["C0 control NUL", "usr_\u000001"],
    ["DEL character", "usr_\u007f01"],
    ["C1 control NEL", "usr_\u008501"],
    ["lone high surrogate", "usr_\ud80001"],
    ["lone low surrogate", "usr_\udfff01"],
  ] as const;

  it.each(UNSAFE_SAMPLES)("rejects %s in accessWriteText while preserving decoded legacy accessText", (_label, bad) => {
    expect(accessWriteText.safeParse(bad).success).toBe(false);
  });

  it("accepts clean ASCII and UTF-8 Vietnamese strings without trimming or mutating bytes", () => {
    const clean = "  Cấp quyền đọc Paper — Portfolio Chính (UTF-8) ";
    expect(accessWriteText.parse(clean)).toBe(clean);
  });

  it("keeps legacy accessText non-breaking for historical C1/bidi stored records while guarding all browser write schemas", () => {
    expect(accessText.safeParse("legacy\u0085fact").success).toBe(true);
    expect(accessWriteText.safeParse("legacy\u0085fact").success).toBe(false);
  });

  it("enforces write safety on grantChange, accessPreview, accessProposal, and accessRevoke", () => {
    for (const [, bad] of UNSAFE_SAMPLES) {
      expect(grantChange.safeParse(baseGrantChange({ subject_user_id: bad })).success).toBe(false);
      expect(grantChange.safeParse(baseGrantChange({ ceiling_grant_id: bad })).success).toBe(false);
      expect(grantChange.safeParse(baseGrantChange({ reason: bad })).success).toBe(false);
      expect(grantChange.safeParse(baseGrantChange({
        selector: { kind: "EXPLICIT_RESOURCE_SET", resource_kind: "PORTFOLIO", ids: [bad] },
      })).success).toBe(false);
      expect(grantChange.safeParse(baseGrantChange({
        selector: { kind: "PORTFOLIO_MEMBERSHIP", portfolio_ids: [bad] },
      })).success).toBe(false);
      expect(grantChange.safeParse(baseGrantChange({
        selector: { kind: "ROOT_SCOPE", root_id: bad },
      })).success).toBe(false);
      expect(accessRevoke.safeParse({
        workspace_id: bad,
        expected_policy_revision: "rev_1",
        expected_grant_revision: "rev_2",
        reason: "Thu hồi quyền",
      }).success).toBe(false);
      expect(accessRevoke.safeParse({
        workspace_id: "ws_core",
        expected_policy_revision: "rev_1",
        expected_grant_revision: "rev_2",
        reason: bad,
      }).success).toBe(false);
    }

    const validChange = baseGrantChange();
    expect(grantChange.safeParse(validChange).success).toBe(true);
    expect(accessPreview.safeParse({ workspace_id: "ws_core", change: validChange }).success).toBe(true);
    expect(accessProposal.safeParse({
      workspace_id: "ws_core",
      change: validChange,
      preview_digest: VALID_DIGEST,
    }).success).toBe(true);
    expect(accessPreview.safeParse({ workspace_id: " ", change: validChange }).success).toBe(false);
    expect(accessProposal.safeParse({
      workspace_id: "usr_\u202eadmin",
      change: validChange,
      preview_digest: VALID_DIGEST,
    }).success).toBe(false);
  });
});
