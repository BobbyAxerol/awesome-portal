/**
 * The table tabs of Alpha 360: Deployments, Research Evidence, Regime Fit,
 * Positions and Reconciliation.
 *
 * Every figure is a published string. What the backend has not published
 * (stage dates FE-027, deployer FE-021, receipts FE-032, run binding FE-029,
 * regime FE-011) is a sentence with its request id in the cell, never a dash
 * and never a zero. A table shows at most `ROW_CAP` rows and says "top N of
 * total" when it cuts.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { CardsTable, type CardsColumn } from "../../cardsTable";
import { Flag } from "../../Flag";
import { AbsentValue, NaWhy, NotAvailableLine, SectionPanel, type UnavailableFact } from "../../blocks";
import { PanelState } from "../../../components/states";
import { formatAsOf } from "../../boundary";
import { shortDeploymentId } from "../../opaqueId";
import { saveAlphaResearchLink, type ObservedAlphaDeep, type ObservedAlphaItem } from "../../readers/observedAnalytics";
import type { ObservedAsync } from "../../readers/useObservedAnalytics";
import { LiveMarketRegimeBanner, RegimeDeepBlocks } from "./RegimeDeepBlocks";
import { Dec, At, Na } from "./cells";
import { ROW_CAP, type DeploymentFinancial, type DeploymentRow, type PositionRow, type ReconRow } from "./model";
import { Np, WhyMark } from "./np";
import type { AlphaView } from "./view";

/** The words of a body whose relation rows were cut at its byte bound: never "none", never a table. */
function Withheld({ what, reason }: { what: string; reason: string }) {
  return <PanelState status="partial" reason={`${what} are not in this response: the Portal cut it at its size bound (${reason}).`} />;
}

function CapNote({ shown, total, noun }: { shown: number; total: number; noun: string }) {
  if (total <= shown) return null;
  return <p className="exec-alp2-cap"><span>Top {shown} of {total} {noun}</span></p>;
}

/* ── deployments ──────────────────────────────────────────────────────────── */

/** One figure of a deployment's published snapshot row: the exact decimal, or `Not available` with the server's reason. */
function FinancialCell({ f, member, fallbackCurrency, signed = false }: { f: DeploymentFinancial; member: "netPnl" | "equity"; fallbackCurrency: string | null; signed?: boolean }) {
  const value = f[member];
  if (f.state === "UNAVAILABLE" || value === null) return <NaWhy reason={f.reason} />;
  const at = member === "netPnl" && f.atMs !== null ? <small className="exec-alp2-dim"> {formatAsOf(f.atMs)}</small> : null;
  return (
    <>
      <Dec value={value} currency={f.currency ?? fallbackCurrency} signed={signed} />
      {at}
      {f.state === "PARTIAL" && member === "netPnl" ? <WhyMark name="Snapshot, reason" reason={f.reason} /> : null}
    </>
  );
}

export interface DeploymentsTabProps {
  rows: readonly DeploymentRow[];
  linkTo: (href: string) => string;
  /** SCOPED_V2: the money columns the body does not state read `Not published (FE-005)` with its reason; a stage inside the Live book is not named. */
  scopedNoTotals?: string | null;
  /** Rows the body carried that have no deployment id (said under the table, not dropped silently). */
  unplaced?: number;
  /** Set when the response is the bounded shape. */
  withheld?: string | null;
  /** Core Observed alpha item for allocation / net PnL fallback when S7 omits them. */
  observedAlpha?: ObservedAlphaItem | null;
}

export function DeploymentsTab({ rows, linkTo, scopedNoTotals = null, unplaced = 0, withheld = null, observedAlpha = null }: DeploymentsTabProps) {
  const shown = rows.slice(0, ROW_CAP);
  const scoped = scopedNoTotals !== null;
  const obsMatch = (r: DeploymentRow) => observedAlpha !== null && (observedAlpha.deploymentId === r.id || (rows.length === 1 && r.env === "paper"));
  const columns: CardsColumn<DeploymentRow>[] = [
    { key: "stage", label: "Stage", render: (r) => <span className="exec-alp2-stage" data-stage={r.stage ?? "unknown"}><i aria-hidden="true" />{r.stageLabel}{r.stage === null && scoped ? <WhyMark name="Stage, reason" reason="Canary or Live is not stated by the scoped body" /> : null}</span> },
    { key: "deployment", label: "Deployment", render: (r) => <Link className="exec-blk-link" to={linkTo(r.href)} title={r.id}>{shortDeploymentId(r.id)}</Link> },
    {
      key: "account",
      label: "Account · portfolio",
      render: (r) => (
        <>
          {r.accountId !== null ? <Link className="exec-blk-link" to={linkTo(`/deployments/accounts/${encodeURIComponent(r.accountId)}`)}>{r.accountId}</Link> : <Na />}
          {r.portfolio ? <span className="exec-alp2-dim"> · {r.portfolio}</span> : null}
        </>
      ),
    },
    { key: "runtime", label: "Runtime", render: (r) => <Flag kind={r.runtime.kind} label={r.runtime.label} size="sm" /> },
    { key: "venue", label: "Venue", render: (r) => r.venue ?? <Na /> },
    {
      key: "allocation",
      label: "Allocated, current",
      numeric: true,
      render: (r) => {
        if (r.allocation !== null) return <Dec value={r.allocation} currency={r.currency} />;
        if (obsMatch(r) && observedAlpha?.allocation != null) return <Dec value={observedAlpha.allocation} currency={observedAlpha.currency} />;
        return scoped ? <span><Np id="FE-005" /><WhyMark name="Totals, reason" reason={scopedNoTotals} /></span> : <Dec value={r.allocation} currency={r.currency} />;
      },
    },
    {
      key: "net",
      label: "Net PnL, current",
      numeric: true,
      render: (r) => {
        if (!scoped && r.netPnl !== null) return <Dec value={r.netPnl} currency={r.currency} signed />;
        if (scoped && r.financial !== undefined && r.financial.netPnl !== null) return <FinancialCell f={r.financial} member="netPnl" fallbackCurrency={r.currency} signed />;
        if (obsMatch(r) && observedAlpha?.netPnl != null) return <Dec value={observedAlpha.netPnl} currency={observedAlpha.currency} signed />;
        return scoped
          ? r.financial !== undefined ? <FinancialCell f={r.financial} member="netPnl" fallbackCurrency={r.currency} signed /> : <span><Np id="FE-005" /><WhyMark name="Totals, reason" reason={scopedNoTotals} /></span>
          : <Dec value={r.netPnl} currency={r.currency} signed />;
      },
    },
    { key: "equity", label: "Equity", numeric: true, render: (r) => (r.financial !== undefined ? <FinancialCell f={r.financial} member="equity" fallbackCurrency={r.currency} /> : <NaWhy />) },
  ];
  // The equity column exists only when the body publishes a snapshot entry for some deployment.
  // Quiet column: drawn only when the body states a policy or risk profile for some deployment.
  if (rows.some((r) => r.accountPolicyId || r.riskProfileId)) {
    columns.splice(columns.findIndex((c) => c.key === "runtime"), 0, {
      key: "policy",
      label: "Policy · risk profile",
      render: (r) => (r.accountPolicyId || r.riskProfileId
        ? <>{r.accountPolicyId ? <span className="exec-blk-id">{r.accountPolicyId}</span> : <Na />}<span className="exec-alp2-dim"> · </span>{r.riskProfileId ? <span className="exec-blk-id">{r.riskProfileId}</span> : <Na />}</>
        : <Na />),
    });
  }
  const withEquity = rows.some((r) => r.financial !== undefined);
  if (!withEquity) columns.splice(columns.findIndex((c) => c.key === "equity"), 1);
  // Dates, deployer and receipts have no source: ONE line under the table, not a "Not published" cell per row and column (UX audit A).
  const missing: UnavailableFact[] = [
    { label: "Dates", id: "FE-027" },
    { label: "Deployed by", id: "FE-021" },
    { label: "Receipts", id: "FE-032" },
  ];
  return (
    <SectionPanel title="Deployments" aside={withheld ? undefined : `${rows.length} ${rows.length === 1 ? "deployment" : "deployments"}`} flush>
      {withheld ? <Withheld what="Deployments" reason={withheld} /> : (
        <>
      <CardsTable
        columns={columns}
        rows={shown}
        rowKey={(r) => (r.env === undefined ? r.id : `${r.env}:${r.id}`)}
        label="Deployments of this alpha"
        empty={<PanelState status="empty" reason="The source published no deployment for this alpha." />}
      />
      <CapNote shown={shown.length} total={rows.length} noun="deployments" />
      <NotAvailableLine facts={missing} className="exec-alp2-nal" />
      <p className="exec-alp2-cap">
        <span>No allocation total: rows sit in different partitions</span>
        {withEquity ? <span>One snapshot row per deployment, not summed</span> : null}
        {unplaced > 0 ? <span>{unplaced} {unplaced === 1 ? "row" : "rows"} without a deployment id not shown</span> : null}
      </p>
        </>
      )}
    </SectionPanel>
  );
}

/* ── evidence ─────────────────────────────────────────────────────────────── */

export function EvidenceTab({
  view,
  researchReason,
  observedEvidence = null,
  alphaId,
  env = "paper",
}: {
  view: AlphaView | null;
  researchReason: string | null;
  observedEvidence?: ObservedAlphaItem["researchEvidence"] | null;
  alphaId?: string;
  env?: "paper" | "sandbox" | "live";
}) {
  const here = view !== null && view.present ? view : null;
  const targetAlphaId = alphaId ?? here?.alphaId ?? "";
  const [savedOverride, setSavedOverride] = useState<ObservedAlphaItem["researchEvidence"] | null>(null);
  useEffect(() => {
    setSavedOverride(null);
  }, [targetAlphaId, observedEvidence?.runId, observedEvidence?.r1ApprovalId, observedEvidence?.r2ApprovalId]);

  const activeEvidence = savedOverride ?? observedEvidence;
  const linked = activeEvidence?.state === "LINKED";
  const bindingText = researchReason === "N28_RESEARCH_EVIDENCE_JOIN_NOT_ACTIVATED"
    ? "No backtest run linked in Core research registry yet."
    : researchReason;

  const [formResearchAlphaId, setFormResearchAlphaId] = useState(activeEvidence?.researchAlphaId ?? "");
  const [formRunId, setFormRunId] = useState(activeEvidence?.runId ?? "");
  const [formRcId, setFormRcId] = useState(activeEvidence?.releaseCandidateId ?? "");
  const [formR1Id, setFormR1Id] = useState(activeEvidence?.r1ApprovalId ?? "");
  const [formR2Id, setFormR2Id] = useState(activeEvidence?.r2ApprovalId ?? "");
  const [formMode, setFormMode] = useState(activeEvidence?.backtestMode ?? "mode5_fullset");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const handleSaveLink = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!targetAlphaId) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await saveAlphaResearchLink(targetAlphaId, {
        environment: env,
        research_alpha_id: formResearchAlphaId.trim() || null,
        run_id: formRunId.trim() || null,
        release_candidate_id: formRcId.trim() || null,
        r1_approval_id: formR1Id.trim() || null,
        r2_approval_id: formR2Id.trim() || null,
        backtest_mode: formMode.trim() || null,
      });
      const link = res.link;
      if (link) {
        setSavedOverride({
          state: "LINKED",
          runId: (link.run_id as string | null) ?? (formRunId.trim() || null),
          datasetId: (link.dataset_id as string | null) ?? activeEvidence?.datasetId ?? null,
          status: (link.run_status as string | null) ?? (link.r2_status as string | null) ?? (link.r1_status as string | null) ?? "LINKED",
          note: (link.note as string | null) ?? `Linked (${formMode})`,
          researchAlphaId: (link.research_alpha_id as string | null) ?? (formResearchAlphaId.trim() || null),
          releaseCandidateId: (link.release_candidate_id as string | null) ?? (formRcId.trim() || null),
          r1ApprovalId: (link.r1_approval_id as string | null) ?? (formR1Id.trim() || null),
          r1Status: (link.r1_status as string | null) ?? null,
          r2ApprovalId: (link.r2_approval_id as string | null) ?? (formR2Id.trim() || null),
          r2Status: (link.r2_status as string | null) ?? null,
          backtestMode: (link.backtest_mode as string | null) ?? (formMode.trim() || null),
          summaryKpis: (link.summary_kpis as Record<string, unknown> | null) ?? activeEvidence?.summaryKpis ?? null,
        });
      }
      setSaveMessage("Linked to Core database.");
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : "Failed to save link.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionPanel title="Research Evidence" aside={linked ? "Linked" : undefined}>
      {here !== null && here.name === null && here.version === null && !linked ? null : (
        <table className="exec-alp2-kv">
          <tbody>
            {here ? <tr><th scope="row">Alpha version</th><td>{here.titleWithVersion}</td></tr> : null}
            {linked && activeEvidence ? (
              <>
                <tr>
                  <th scope="row">Bound research run</th>
                  <td className="exec-blk-id">
                    {activeEvidence.runId ? (
                      <Link to={`/research/quantbt/runs/${encodeURIComponent(activeEvidence.runId)}`}>{activeEvidence.runId}</Link>
                    ) : <Na />}
                  </td>
                </tr>
                {activeEvidence.researchAlphaId ? (
                  <tr><th scope="row">Research Alpha</th><td className="exec-blk-id">{activeEvidence.researchAlphaId}{activeEvidence.researchAlphaVersionId ? ` · ${activeEvidence.researchAlphaVersionId}` : ""}</td></tr>
                ) : null}
                <tr><th scope="row">Dataset</th><td className="exec-blk-id">{activeEvidence.datasetId ?? <Na />}</td></tr>
                <tr><th scope="row">Run status</th><td>{activeEvidence.status ?? <Na />}</td></tr>
                {activeEvidence.backtestMode ? (
                  <tr><th scope="row">Backtest mode</th><td className="exec-blk-id">{activeEvidence.backtestMode}</td></tr>
                ) : null}
                {activeEvidence.releaseCandidateId ? (
                  <tr><th scope="row">Release candidate (P21)</th><td className="exec-blk-id">{activeEvidence.releaseCandidateId}</td></tr>
                ) : null}
                {activeEvidence.r1ApprovalId ? (
                  <tr>
                    <th scope="row">Gate R1</th>
                    <td>
                      <Link to={`/governance/approvals/${encodeURIComponent(activeEvidence.r1ApprovalId)}/r1`} className="exec-blk-id">
                        {activeEvidence.r1ApprovalId}
                      </Link>
                      {activeEvidence.r1Status ? (
                        <> <Flag kind={activeEvidence.r1Status === "APPROVED" ? "ok" : activeEvidence.r1Status === "REJECTED" ? "rejected" : "pending"} label={activeEvidence.r1Status} size="sm" /></>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
                {activeEvidence.r2ApprovalId ? (
                  <tr>
                    <th scope="row">Gate R2</th>
                    <td>
                      <Link to={`/governance/approvals/${encodeURIComponent(activeEvidence.r2ApprovalId)}/r2`} className="exec-blk-id">
                        {activeEvidence.r2ApprovalId}
                      </Link>
                      {activeEvidence.r2Status ? (
                        <> <Flag kind={activeEvidence.r2Status === "APPROVED" ? "ok" : activeEvidence.r2Status === "REJECTED" ? "rejected" : "pending"} label={activeEvidence.r2Status} size="sm" /></>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
                {activeEvidence.summaryKpis && Object.keys(activeEvidence.summaryKpis).length > 0 ? (
                  <tr>
                    <th scope="row">Backtest KPIs</th>
                    <td className="exec-blk-id">
                      {Object.entries(activeEvidence.summaryKpis)
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(" · ")}
                    </td>
                  </tr>
                ) : null}
              </>
            ) : null}
          </tbody>
        </table>
      )}
      {linked ? null : (
        <NotAvailableLine
          facts={[
            { label: "Bound research run", id: "FE-029" },
            { label: "Parameters", id: "FE-029" },
            { label: "Parameter bundle", id: "FE-029" },
            { label: "Evidence", id: "FE-029" },
            { label: "Provenance", id: "FE-029" },
            { label: "Artifact available", id: "FE-029" },
          ]}
          className="exec-alp2-nal"
        />
      )}
      {activeEvidence?.note ? (
        <p className="exec-alp2-cap"><span>{activeEvidence.note}</span></p>
      ) : bindingText !== null ? (
        <p className="exec-alp2-cap"><span>{bindingText}</span></p>
      ) : null}
      {targetAlphaId ? (
        <details className="exec-alp2-details" data-research-link-drawer>
          <summary>Link QuantBT Backtest / R1-R2 Gate</summary>
          <form onSubmit={handleSaveLink} className="mt-2 flex flex-col gap-2" data-research-link-form>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span>Research Alpha ID</span>
                <input
                  aria-label="Research Alpha ID"
                  data-link-field="research_alpha_id"
                  value={formResearchAlphaId}
                  onChange={(e) => setFormResearchAlphaId(e.target.value)}
                  placeholder="v2_1_q130"
                  className="exec-blk-id border px-2 py-1"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span>QuantBT Run ID</span>
                <input
                  aria-label="QuantBT Run ID"
                  data-link-field="run_id"
                  value={formRunId}
                  onChange={(e) => setFormRunId(e.target.value)}
                  placeholder="rrun_..."
                  className="exec-blk-id border px-2 py-1"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span>Release Candidate ID (P21)</span>
                <input
                  aria-label="Release Candidate ID"
                  data-link-field="release_candidate_id"
                  value={formRcId}
                  onChange={(e) => setFormRcId(e.target.value)}
                  placeholder="rc_..."
                  className="exec-blk-id border px-2 py-1"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span>Gate R1 Approval ID</span>
                <input
                  aria-label="Gate R1 Approval ID"
                  data-link-field="r1_approval_id"
                  value={formR1Id}
                  onChange={(e) => setFormR1Id(e.target.value)}
                  placeholder="apr_..."
                  className="exec-blk-id border px-2 py-1"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span>Gate R2 Approval ID</span>
                <input
                  aria-label="Gate R2 Approval ID"
                  data-link-field="r2_approval_id"
                  value={formR2Id}
                  onChange={(e) => setFormR2Id(e.target.value)}
                  placeholder="apr_..."
                  className="exec-blk-id border px-2 py-1"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px]">
                <span>Backtest Mode</span>
                <input
                  aria-label="Backtest Mode"
                  data-link-field="backtest_mode"
                  value={formMode}
                  onChange={(e) => setFormMode(e.target.value)}
                  placeholder="mode5_fullset"
                  className="exec-blk-id border px-2 py-1"
                />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={saving}
                title={saving ? "Saving research link to Core DB…" : "Save research link to Core DB"}
                data-action="save-research-link"
                className="border px-3 py-1 text-[11px] font-medium"
              >
                {saving ? "Saving…" : "Save link to Core DB"}
              </button>
              {saveMessage ? <span className="text-[11px]" data-research-link-status>{saveMessage}</span> : null}
            </div>
          </form>
        </details>
      ) : null}
      <details className="exec-alp2-details">
        <summary>Provenance</summary>
        <table className="exec-alp2-kv">
          <tbody>
            <tr><th scope="row">Alpha</th><td className="exec-blk-id">{here?.alphaId ?? <AbsentValue />}</td></tr>
            <tr><th scope="row">Version</th><td className="exec-blk-id">{here?.version ?? <AbsentValue />}</td></tr>
          </tbody>
        </table>
      </details>
    </SectionPanel>
  );
}

/* ── regime ───────────────────────────────────────────────────────────────── */

const REGIME_AXES = ["Volatility", "Trend", "Liquidity"] as const;

type RegimeTone = "strong" | "moderate" | "watch";

function clampScore(value: string | number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
}

function toneOfScore(score: number): RegimeTone {
  if (score >= 75) return "strong";
  if (score >= 50) return "moderate";
  return "watch";
}

function tierLabelOfScore(score: number): string {
  if (score >= 75) return "Strong fit";
  if (score >= 50) return "Moderate fit";
  return "Weak fit";
}

function polarPoint(cx: number, cy: number, radius: number, angleDeg: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
}

export function RegimeTab({
  observedRegime = null,
  observedDeep = null,
}: {
  observedRegime?: ObservedAlphaItem["regimeFit"] | null;
  observedDeep?: ObservedAsync<ObservedAlphaDeep> | null;
} = {}) {
  const deepVal = observedDeep?.phase === "ready" ? observedDeep.value.regimeDeep : null;
  if (!observedRegime && !deepVal) {
    return (
      <SectionPanel title="Regime fit" aside="Historical support, not a forecast">
        <p className="exec-alp2-line"><Flag kind="pending" label="Not evaluated" size="sm" /></p>
        <NotAvailableLine facts={[...REGIME_AXES, "Outcome by stage"].map((label) => ({ label, id: "FE-011" as const }))} className="exec-alp2-nal" />
      </SectionPanel>
    );
  }
  if (!observedRegime && deepVal) {
    return (
      <SectionPanel title="Regime fit" aside={`Market benchmark · ${deepVal.benchmark}`}>
        <div className="exec-alp2-reg-wrap">
          <LiveMarketRegimeBanner regimeDeep={deepVal} />
          <RegimeDeepBlocks regimeDeep={deepVal} />
        </div>
      </SectionPanel>
    );
  }
  const regime = observedRegime!;
  const overall = clampScore(regime.overallScore);
  const overallTone = toneOfScore(overall);
  const axes = [
    {
      axis: "Volatility",
      angle: -90,
      hint: "Return dispersion across intraday equity steps",
      scoreNum: clampScore(regime.volatility.score),
      ...regime.volatility,
    },
    {
      axis: "Trend",
      angle: 30,
      hint: "Directional path efficiency across market swings",
      scoreNum: clampScore(regime.trend.score),
      ...regime.trend,
    },
    {
      axis: "Liquidity",
      angle: 150,
      hint: "Execution fill fee drag & participation depth",
      scoreNum: clampScore(regime.liquidity.score),
      ...regime.liquidity,
    },
  ] as const;

  const sortedByScore = [...axes].sort((a, b) => b.scoreNum - a.scoreNum);
  const strongest = sortedByScore[0]!;
  const weakest = sortedByScore[sortedByScore.length - 1]!;
  const summaryCopy =
    weakest.scoreNum < 65
      ? `Strongest on ${strongest.axis.toLowerCase()} (${strongest.label.toLowerCase()}); ${weakest.axis.toLowerCase()} (${weakest.label.toLowerCase()}) is the primary drag.`
      : `Balanced across volatility (${axes[0].label.toLowerCase()}), trend (${axes[1].label.toLowerCase()}) and liquidity (${axes[2].label.toLowerCase()}).`;

  // Ring gauge geometry (r = 46 around 60,60 inside 120x120)
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const arcDash = (overall / 100) * circumference;

  // Radar triangle geometry (rMax = 68 around 150,124 inside 300x230)
  const cx = 150;
  const cy = 124;
  const rMax = 68;
  const rings = [25, 50, 75, 100] as const;
  const dataPolygon = axes
    .map((a) => polarPoint(cx, cy, (a.scoreNum / 100) * rMax, a.angle).map((n) => n.toFixed(1)).join(","))
    .join(" ");

  const out = regime.outcomeByStage;
  const pct = (frac: string | null) => (frac === null ? <Na /> : `${(Number(frac) * 100).toFixed(2)}%`);
  type OutcomeRow = typeof out;
  const outcomeColumns: CardsColumn<OutcomeRow>[] = [
    { key: "stage", label: "Stage", render: (r) => r.stage },
    { key: "pnl", label: "Net PnL", numeric: true, render: (r) => (r.netPnl !== null ? <Dec value={r.netPnl} currency="USDT" signed /> : <Na />) },
    { key: "ret", label: "Return", numeric: true, render: (r) => pct(r.returnFraction) },
    { key: "dd", label: "Max drawdown", numeric: true, render: (r) => pct(r.maxDrawdownFraction) },
    { key: "fills", label: "Fills", numeric: true, render: (r) => r.fillsCount.toLocaleString("en-US") },
    { key: "winrate", label: "Winrate", numeric: true, render: (r) => (r.winRatePct !== null ? `${Number(r.winRatePct).toFixed(1)}%` : <Na />) },
  ];

  return (
    <SectionPanel title="Regime fit" aside={`Observed composite · ${overall.toFixed(1)} / 100`}>
      <div className="exec-alp2-reg-wrap">
        {deepVal ? <LiveMarketRegimeBanner regimeDeep={deepVal} /> : null}
        <div className="exec-alp2-reg-hero">
          <div className="exec-alp2-reg-panel exec-alp2-reg-scorebox">
            <svg
              className="exec-alp2-reg-ring"
              viewBox="0 0 120 120"
              role="img"
              aria-label={`Composite regime fit score ${overall.toFixed(1)} out of 100`}
            >
              <circle className="exec-alp2-reg-ring-track" cx={60} cy={60} r={radius} />
              <circle
                className="exec-alp2-reg-ring-fill"
                data-tone={overallTone}
                cx={60}
                cy={60}
                r={radius}
                strokeDasharray={`${arcDash.toFixed(2)} ${circumference.toFixed(2)}`}
                transform="rotate(-90 60 60)"
              />
              <text x={60} y={58} textAnchor="middle" className="exec-alp2-reg-ring-val">{overall.toFixed(1)}</text>
              <text x={60} y={76} textAnchor="middle" className="exec-alp2-reg-ring-sub">/ 100</text>
            </svg>
            <div className="exec-alp2-reg-summary">
              <div className="exec-alp2-reg-badges">
                <Flag kind={overall >= 75 ? "ok" : overall >= 50 ? "partial" : "attention"} label={`Score ${overall.toFixed(1)}`} size="sm" />
                <span className="exec-alp2-reg-badge" data-tone={overallTone}>{tierLabelOfScore(overall)}</span>
              </div>
              <p className="exec-alp2-reg-copy">{summaryCopy}</p>
              <p className="exec-alp2-reg-hint">Evaluated from observed snapshots &amp; fill diagnostics</p>
            </div>
          </div>

          <div className="exec-alp2-reg-panel exec-alp2-reg-radarbox">
            <svg
              className="exec-alp2-reg-radar"
              viewBox="0 0 300 226"
              role="img"
              aria-label={`Tri-axis regime radar: Volatility ${axes[0].scoreNum.toFixed(1)}, Trend ${axes[1].scoreNum.toFixed(1)}, Liquidity ${axes[2].scoreNum.toFixed(1)}`}
            >
              {rings.map((ring) => {
                const pts = axes
                  .map((a) => polarPoint(cx, cy, (ring / 100) * rMax, a.angle).map((n) => n.toFixed(1)).join(","))
                  .join(" ");
                return <polygon key={ring} className="exec-alp2-reg-gridpoly" points={pts} />;
              })}
              {axes.map((a) => {
                const [ex, ey] = polarPoint(cx, cy, rMax, a.angle);
                const [lx, ly] = polarPoint(cx, cy, rMax + 24, a.angle);
                const anchor = a.axis === "Volatility" ? "middle" : a.axis === "Trend" ? "start" : "end";
                const dy = a.axis === "Volatility" ? -2 : 4;
                return (
                  <g key={a.axis}>
                    <line className="exec-alp2-reg-spoke" x1={cx} y1={cy} x2={ex.toFixed(1)} y2={ey.toFixed(1)} />
                    <text
                      className="exec-alp2-reg-axislabel"
                      x={lx.toFixed(1)}
                      y={(ly + dy).toFixed(1)}
                      textAnchor={anchor}
                    >
                      {a.axis} {a.scoreNum.toFixed(1)}
                    </text>
                  </g>
                );
              })}
              <polygon className="exec-alp2-reg-poly" points={dataPolygon} />
              {axes.map((a) => {
                const [px, py] = polarPoint(cx, cy, (a.scoreNum / 100) * rMax, a.angle);
                return (
                  <circle
                    key={a.axis}
                    className="exec-alp2-reg-dot"
                    data-tone={toneOfScore(a.scoreNum)}
                    cx={px.toFixed(1)}
                    cy={py.toFixed(1)}
                    r={4}
                  />
                );
              })}
            </svg>
          </div>
        </div>

        <div className="exec-alp2-reg-grid" aria-label="Regime axis breakdown">
          {axes.map((axis) => {
            const tone = toneOfScore(axis.scoreNum);
            return (
              <article key={axis.axis} className="exec-alp2-reg-card">
                <header className="exec-alp2-reg-cardhead">
                  <span className="exec-alp2-reg-axisname">{axis.axis}</span>
                  <span className="exec-alp2-reg-badge" data-tone={tone}>{axis.scoreNum.toFixed(1)} / 100</span>
                </header>
                <p className="exec-alp2-reg-state">{axis.label}</p>
                <div className="exec-alp2-reg-meter" role="progressbar" aria-valuenow={Math.round(axis.scoreNum)} aria-valuemin={0} aria-valuemax={100} aria-label={`${axis.axis} score ${axis.scoreNum.toFixed(1)}`}>
                  <span className="exec-alp2-reg-meter-fill" data-tone={tone} style={{ width: `${axis.scoreNum.toFixed(1)}%` }} />
                </div>
                <p className="exec-alp2-reg-detail">{axis.detail}</p>
                <p className="exec-alp2-reg-hint">{axis.hint}</p>
              </article>
            );
          })}
        </div>

        <div className="exec-alp2-reg-outcome">
          <p className="exec-alp2-reg-subhead">Observed outcome by stage</p>
          <CardsTable
            columns={outcomeColumns}
            rows={[out]}
            rowKey={(r) => r.stage}
            label="Observed outcome by stage"
          />
        </div>
        {deepVal ? <RegimeDeepBlocks regimeDeep={deepVal} /> : null}
      </div>
    </SectionPanel>
  );
}

/* ── positions ────────────────────────────────────────────────────────────── */

export function PositionsTab({
  rows, linkTo, unplaced = 0, withheld = null,
}: { rows: readonly PositionRow[]; linkTo: (href: string) => string; unplaced?: number; withheld?: string | null }) {
  const shown = rows.slice(0, ROW_CAP);
  const columns: CardsColumn<PositionRow>[] = [
    { key: "symbol", label: "Symbol", render: (r) => r.symbol },
    { key: "side", label: "Side", render: (r) => r.side },
    {
      key: "account",
      label: "Account",
      render: (r) => (r.accountId ? <Link className="exec-blk-link" to={linkTo(`/deployments/accounts/${encodeURIComponent(r.accountId)}`)}>{r.accountId}</Link> : <Na />),
    },
    { key: "qty", label: "Quantity", numeric: true, render: (r) => <Dec value={r.quantity} unit="qty" /> },
    { key: "entry", label: "Entry", numeric: true, render: (r) => <Dec value={r.entry} /> },
    { key: "mark", label: "Mark", numeric: true, render: (r) => <Dec value={r.mark} why="Not marked" /> },
    { key: "upnl", label: "Unrealized, current", numeric: true, render: (r) => <Dec value={r.unrealized} currency={r.currency} signed /> },
    { key: "notional", label: "Notional", numeric: true, render: (r) => <Dec value={r.notional} currency={r.currency} /> },
  ];
  return (
    <SectionPanel title="Positions" aside="Hedge legs shown apart" flush>
      {withheld ? <Withheld what="Positions" reason={withheld} /> : (
        <>
      <CardsTable
        columns={columns}
        rows={shown}
        rowKey={(r) => r.key}
        label="Current positions of this alpha"
        empty={<PanelState status="empty" reason="No position is present for this alpha in the retained projection window." />}
      />
      <CapNote shown={shown.length} total={rows.length} noun="positions" />
      {unplaced > 0 ? <p className="exec-alp2-cap"><span>{unplaced} {unplaced === 1 ? "row" : "rows"} without an instrument id not shown</span></p> : null}
        </>
      )}
    </SectionPanel>
  );
}

/* ── reconciliation ───────────────────────────────────────────────────────── */

export function ReconciliationTab({ rows, scoped = false, withheld = null }: { rows: readonly ReconRow[]; scoped?: boolean; withheld?: string | null }) {
  const shown = rows.slice(0, ROW_CAP);
  const columns: CardsColumn<ReconRow>[] = [
    { key: "venue", label: "Venue", render: (r) => r.venue },
    {
      key: "kind",
      label: "Finding",
      render: (r) => (
        <>
          {r.kind === null ? <span><Np id="FE-072" /><WhyMark name="Finding type, reason" reason="The scoped reconciliation relation has no finding type" /></span> : r.kind}
          {r.findingId ? <> <span className="exec-blk-id">{r.findingId}</span></> : null}
        </>
      ),
    },
    { key: "status", label: "Result", render: (r) => <Flag kind={r.status.kind} label={r.status.label} size="sm" /> },
    {
      key: "resolved",
      label: "Resolved",
      render: (r) => (r.resolvedAt !== null ? <At iso={new Date(r.resolvedAt).toISOString()} /> : scoped && r.status.label !== "Open" ? <span><Np id="FE-072" /><WhyMark name="Resolution time, reason" reason="The scoped reconciliation relation has no resolution time" /></span> : <Na why="Not resolved" />),
    },
  ];
  return (
    <SectionPanel title="Reconciliation" aside="Ledger and venue only" flush>
      {withheld ? <Withheld what="Reconciliation findings" reason={withheld} /> : (
        <>
      <CardsTable
        columns={columns}
        rows={shown}
        rowKey={(r) => r.key}
        label="Reconciliation findings"
        empty={<PanelState status="empty" reason="No reconciliation finding is present for this alpha. This is an empty source result, not an unavailable screen." />}
      />
      <CapNote shown={shown.length} total={rows.length} noun="findings" />
        </>
      )}
    </SectionPanel>
  );
}
