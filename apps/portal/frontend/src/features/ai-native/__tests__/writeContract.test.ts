/**
 * S3-A1-F1 · the screen 02 fixture bodies parsed by the control-api zod
 * schemas themselves (`apps/control-api/src/ai-native/session.contract.ts`,
 * S3-B1-F1): every analysis document (attempt `enforcement`, `code.rendered`,
 * PLOT_SPEC rows), the market binding, the bars page and the analysis list of
 * the four views. Test-only import; product code never reads control-api
 * (the boundary test checks that).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

// Loaded dynamically: the control-api schemas resolve zod from control-api's own
// node_modules. A frontend-only checkout without those dependencies skips this
// file (reported as skipped, never as passed) instead of failing the lane (DX-107).
type Contract = typeof import("../../../../../../control-api/src/ai-native/session.contract");
let contract: Contract | null = null;
try {
  contract = await import("../../../../../../control-api/src/ai-native/session.contract");
} catch {
  contract = null;
}
const C = contract as Contract;
import {
  agentAnalysis,
  ANA,
  analysisDoc,
  analysisList,
  ART,
  attempt,
  meanPath,
  meanPathPlot,
  MEAN_PATH_PLOT_ROW,
  notPersisted,
  rescopedAnalysis,
  timedOutAnalysis,
  writeFixture,
} from "./fixtures";

function issues(result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }): string {
  return result.success ? "" : (result.error?.issues ?? []).map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n");
}

describe.skipIf(contract === null)("screen 02 fixtures follow the S3-B1-F1 contract", () => {
  for (const view of ["study", "ask-region", "agent", "recover"] as const) {
    it(`${view}: binding, bars, analyses and the analysis list parse`, () => {
      const fixture = writeFixture(view);
      expect(issues(C.AiNativeMarketBindingSchema.safeParse(fixture.binding))).toBe("");
      expect(issues(C.AiNativeBarsPageSchema.safeParse(fixture.bars))).toBe("");
      for (const analysis of fixture.analyses) {
        expect(issues(C.AiNativeAnalysisSchema.safeParse(analysis)), analysis.analysis_id).toBe("");
      }
      expect(issues(C.AiNativeAnalysisListPageSchema.safeParse(analysisList(fixture.analyses)))).toBe("");
    });
  }

  it("carries enforcement filled, null and absent, and code.rendered present and absent", () => {
    expect(agentAnalysis().attempts[0].enforcement).toMatchObject({ rlimit_as: "ENFORCED", network: "NOT_ENFORCED" });
    expect(timedOutAnalysis().attempts[0].enforcement).toMatchObject({ network: "BEST_EFFORT" });
    expect(rescopedAnalysis().attempts[0].enforcement).toBeNull();
    expect("enforcement" in analysisDoc().attempts[0]).toBe(false);
    expect(analysisDoc().code.rendered).toBeUndefined();
    for (const doc of [agentAnalysis(), rescopedAnalysis()]) {
      const rendered = doc.code.rendered ?? "";
      expect(rendered.length).toBeGreaterThan(0);
      /* code.digest = sha256(rendered); rendered = canonical JSON of kind + definition_version + parameters. */
      expect(doc.code.digest).toBe(`sha256:${createHash("sha256").update(rendered, "utf8").digest("hex")}`);
      expect(Object.keys(JSON.parse(rendered))).toEqual(["definition_version", "kind", "parameters"]);
    }
  });

  it("uses the worker's PLOT_SPEC row and a mean_path SERIES with at least one null y", () => {
    expect(issues(C.AiNativePlotSpecRowSchema.safeParse(MEAN_PATH_PLOT_ROW))).toBe("");
    const doc = agentAnalysis();
    const spec = doc.artifacts.find((item) => item.kind === "PLOT_SPEC");
    const data = doc.artifacts.find((item) => item.artifact_key === "mean_path");
    expect(spec?.inline_rows?.[0]).toEqual(MEAN_PATH_PLOT_ROW);
    expect(data?.kind).toBe("SERIES");
    expect(data?.attempt_id).toBe(spec?.attempt_id);
    expect(data?.inline_rows?.some((row) => row.mean_rel_close === null)).toBe(true);
    /* recover: plot spec READY, its data NOT_PERSISTED. */
    const recover = rescopedAnalysis();
    expect(recover.artifacts.find((item) => item.kind === "PLOT_SPEC")?.state).toBe("READY");
    expect(recover.artifacts.find((item) => item.artifact_key === "mean_path")).toMatchObject({ state: "NOT_PERSISTED", not_persisted_reason: "OUTPUT_CAP_EXCEEDED" });
  });

  it("rejects what the screen must never receive as READY: a loose plot spec, an extra key, an unknown enforcement state", () => {
    const loose = meanPathPlot(ANA(7), ART(17), { columns: ["bucket", "count"], inline_rows: [{ bucket: "0.4", count: 3 }] });
    expect(C.AiNativeArtifactManifestSchema.safeParse(loose).success).toBe(false);
    expect(C.AiNativePlotSpecRowSchema.safeParse({ ...MEAN_PATH_PLOT_ROW, color: "accent" }).success).toBe(false);
    /* The server's answer to a loose spec: NOT_PERSISTED with PLOT_SPEC_INVALID. */
    expect(issues(C.AiNativeArtifactManifestSchema.safeParse(notPersisted({ ...loose, inline_rows: null }, "PLOT_SPEC_INVALID")))).toBe("");
    expect(issues(C.AiNativeArtifactManifestSchema.safeParse(notPersisted(meanPath(ANA(7), ART(27)), "TIMED_OUT_BEFORE_WRITE")))).toBe("");
    const bad = { ...agentAnalysis(), attempts: [attempt({ attempt_id: ANA(7), runner: "WORKER", enforcement: { rlimit_as: "MAYBE" } as never })] };
    expect(C.AiNativeAnalysisSchema.safeParse(bad).success).toBe(false);
  });
});

/* ------------------------------------------------------------ S4-A1 · Path A
 * The screen 02 Path A fixtures parsed by the S4-B1 / S4-B2 zod schemas
 * (drafts.contract.ts, authoring.contract.ts, session.contract.ts): draft,
 * revisions, proposal detail, previews, preview list, write receipts, the
 * PROPOSAL card and the snapshot with the `proposal` / `draft` / `preview`
 * axes. Skipped (never passed) when control-api's dependencies are absent.
 */
type DraftsContract = typeof import("../../../../../../control-api/src/ai-native/drafts/drafts.contract");
type AuthoringContract = typeof import("../../../../../../control-api/src/ai-native/authoring/authoring.contract");
let drafts: DraftsContract | null = null;
let authoring: AuthoringContract | null = null;
try {
  drafts = await import("../../../../../../control-api/src/ai-native/drafts/drafts.contract");
  authoring = await import("../../../../../../control-api/src/ai-native/authoring/authoring.contract");
} catch {
  drafts = null;
  authoring = null;
}
import { DR, draftRevision, pathAFixture, proposalCard, revisionHeader, S4_SOURCE_BASE, writeReceipt } from "./fixtures";

describe.skipIf(contract === null || drafts === null || authoring === null)("screen 02 Path A fixtures follow the S4-B1/B2 contract", () => {
  for (const view of ["proposal", "applied", "example"] as const) {
    it(`${view}: draft, revisions, proposal, previews, preview list and snapshot parse`, () => {
      const D = drafts as DraftsContract;
      const A = authoring as AuthoringContract;
      const fixture = pathAFixture(view);
      expect(issues(D.AiNativeDraftSchema.safeParse(fixture.draft))).toBe("");
      for (const revision of fixture.revisions) expect(issues(D.AiNativeDraftRevisionSchema.safeParse(revision)), revision.revision_id).toBe("");
      expect(issues(D.AiNativeProposalDetailSchema.safeParse(fixture.proposal))).toBe("");
      for (const preview of fixture.previews) expect(issues(A.AiNativePreviewSchema.safeParse(preview)), preview.preview_id).toBe("");
      expect(issues(A.AiNativePreviewListPageSchema.safeParse(fixture.list))).toBe("");
      expect(issues(C.AiNativeSessionSnapshotSchema.safeParse(fixture.snapshot))).toBe("");
    });
  }

  it("write receipts, the PROPOSAL card and a RESTORE header parse; a warmup 0 is refused", () => {
    const D = drafts as DraftsContract;
    const A = authoring as AuthoringContract;
    expect(issues(D.AiNativeDraftWriteReceiptSchema.safeParse(writeReceipt(revisionHeader({ revision_id: DR(5), seq: 3, kind: "RESTORE", parent_revision_id: DR(2), restored_from_revision_id: DR(1) }, S4_SOURCE_BASE))))).toBe("");
    expect(issues(C.AiNativeProposalCardSchema.safeParse(proposalCard()))).toBe("");
    expect(issues(D.AiNativeDraftRevisionSchema.safeParse(draftRevision()))).toBe("");
    const preview = pathAFixture("applied").previews[1];
    const zeroWarmup = { ...preview, series: [{ ...preview.series[0], points_page: { ...preview.series[0].points_page, points: [{ ...preview.series[0].points_page.points[0], value: "0.0" }] } }] };
    expect(A.AiNativePreviewSchema.safeParse(zeroWarmup).success).toBe(false);
  });
});
/* end S4-A1 */
