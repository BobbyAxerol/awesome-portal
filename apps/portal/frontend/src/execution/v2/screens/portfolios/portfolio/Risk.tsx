/**
 * Risk and Health: exposure and margin as current facts per deployment and per
 * account, reconciliation as the sync and findings the resource carried, and
 * the correlation read, whose usual honest answer today is "no data source".
 *
 * Nothing here is a ratio the browser worked out: margin utilization and a
 * portfolio gross exposure need a denominator or a sum across currencies, so
 * they are named as not published instead of drawn.
 */
import { CorrelationState } from "./Correlation";
import { ExactNumber, SectionPanel } from "../../../blocks";
import { CardsTable, type CardsColumn } from "../../../cardsTable";
import { Flag } from "../../../Flag";
import { PF_FE } from "../fe";
import { PartitionFigures, figureSource } from "../PartitionFigures";
import { Absent, Money, Np } from "../format";
import { shiftDecimalTwo } from "../../series/seriesModel";
import type { TabCtx } from "./ctx";
import { contributionByCurrency, type AccountView, type DeploymentView } from "./model";
import { CapNote, InternalLink, capped } from "./parts";

import "../../../css/portfolios.css";
import { formatInstant } from "../../../boundary";

const stripPlus = (s: string) => (s.startsWith("+") ? s.slice(1) : s);
const bareId = (s: string) => (s.includes("@") ? s.split("@").pop() ?? s : s);

function ObservedPct({ fraction, label }: { fraction: string; label?: string }) {
  const n = Number(fraction);
  if (!Number.isFinite(n)) return <Absent reason="unreadable observed ratio" />;
  const pct = shiftDecimalTwo(stripPlus(fraction)) ?? (n * 100).toFixed(2);
  const tone = n > 0 ? "pos" : n < 0 ? "neg" : undefined;
  return (
    <span className="exec-pf-num" data-tone={tone} title={label ? `${fraction} · ${label}` : fraction}>
      <ExactNumber value={pct} kind="pct" unit="%" />
    </span>
  );
}

export function RiskTab({ ctx }: { ctx: TabCtx }) {
  // The window's maximum drawdown is the dataset's own published figure; falls back to Core Observed when unpublished.
  const read = ctx.reads.dataset;
  const dataset = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
  const maxDrawdown = figureSource(dataset, "max_drawdown_pct", ctx.portfolioId);
  const obs = ctx.observedPortfolio ?? null;
  const obsAlphas = obs?.capitalFlow.alphas ?? [];

  const matchObsAlpha = (d: DeploymentView) =>
    obsAlphas.find(
      (a) =>
        a.deploymentId === d.deploymentId
        || bareId(a.alphaId) === bareId(d.alphaLabel)
        || a.label === d.alphaLabel
        || (d.accountId !== null && a.accountId === d.accountId),
    ) ?? null;

  const accountObsMetrics = (accountId: string) => {
    const matched = obsAlphas.filter((a) => a.accountId === accountId);
    let initSum = 0;
    let hasInit = false;
    let maintSum = 0;
    let hasMaint = false;
    let utilFrac: string | null = null;
    for (const m of matched) {
      const mi = m.marginInitial !== null && m.marginInitial !== undefined ? Number(m.marginInitial) : NaN;
      const mm = m.marginMaintenance !== null && m.marginMaintenance !== undefined ? Number(m.marginMaintenance) : NaN;
      if (Number.isFinite(mi)) { initSum += mi; hasInit = true; }
      if (Number.isFinite(mm)) { maintSum += mm; hasMaint = true; }
      if (utilFrac === null && m.marginUtilization !== null && m.marginUtilization !== undefined) utilFrac = m.marginUtilization;
    }
    if (!hasInit && ctx.accounts.length === 1 && obs?.marginInitial != null) {
      const mi = Number(obs.marginInitial);
      if (Number.isFinite(mi)) { initSum = mi; hasInit = true; }
    }
    if (!hasMaint && ctx.accounts.length === 1 && obs?.marginMaintenance != null) {
      const mm = Number(obs.marginMaintenance);
      if (Number.isFinite(mm)) { maintSum = mm; hasMaint = true; }
    }
    if (utilFrac === null && ctx.accounts.length === 1 && obs?.marginUtilization != null) {
      utilFrac = obs.marginUtilization;
    }
    return {
      initial: hasInit ? initSum.toFixed(2) : null,
      maintenance: hasMaint ? maintSum.toFixed(2) : null,
      utilization: utilFrac,
    };
  };

  const exposureColumns: CardsColumn<DeploymentView>[] = [
    { key: "deployment", label: "Deployment", render: (d) => <InternalLink to={ctx.routes.deployment(d.deploymentId, d.stage)} search={ctx.search}>{d.deploymentId}</InternalLink> },
    { key: "alpha", label: "Alpha", render: (d) => d.alphaLabel },
    {
      key: "allocation",
      label: "Allocation",
      numeric: true,
      render: (d) => <Money value={d.allocation ?? matchObsAlpha(d)?.allocation ?? null} currency={d.currency ?? obs?.baseCurrency ?? null} />,
    },
    {
      key: "exposure",
      label: "Gross exposure, now",
      numeric: true,
      render: (d) => <Money value={d.exposure ?? matchObsAlpha(d)?.grossExposure ?? null} currency={d.currency ?? obs?.baseCurrency ?? null} />,
    },
  ];
  const marginColumns: CardsColumn<AccountView>[] = [
    { key: "account", label: "Account", render: (a) => (ctx.mayOpenAccounts ? <InternalLink to={ctx.routes.account(a.accountId)} search={ctx.search}>{a.accountId}</InternalLink> : a.accountId) },
    {
      key: "initial",
      label: "Initial margin",
      numeric: true,
      render: (a) => {
        if (a.margins.length > 0) return <span className="exec-pf-ccylist">{a.margins.map((m) => <Money key={m.currency} value={m.initial} currency={m.currency} />)}</span>;
        const obsMargin = accountObsMetrics(a.accountId);
        return obsMargin.initial !== null && obs ? <Money value={obsMargin.initial} currency={obs.baseCurrency} /> : <Absent reason="no margin published" />;
      },
    },
    {
      key: "maintenance",
      label: "Maintenance margin",
      numeric: true,
      render: (a) => {
        if (a.margins.length > 0) return <span className="exec-pf-ccylist">{a.margins.map((m) => <Money key={m.currency} value={m.maintenance} currency={m.currency} />)}</span>;
        const obsMargin = accountObsMetrics(a.accountId);
        return obsMargin.maintenance !== null && obs ? <Money value={obsMargin.maintenance} currency={obs.baseCurrency} /> : <Absent reason="no margin published" />;
      },
    },
    {
      key: "utilization",
      label: "Utilization",
      numeric: true,
      render: (a) => {
        const obsMargin = accountObsMetrics(a.accountId);
        return obsMargin.utilization !== null ? <ObservedPct fraction={obsMargin.utilization} label="Margin utilization" /> : <Absent reason="not published" />;
      },
    },
  ];
  const reconColumns: CardsColumn<AccountView>[] = [
    { key: "account", label: "Account", render: (a) => (ctx.mayOpenAccounts ? <InternalLink to={ctx.routes.account(a.accountId)} search={ctx.search}>{a.accountId}</InternalLink> : a.accountId) },
    { key: "last", label: "Last synced · UTC", render: (a) => (a.lastSyncedAt === null ? <Absent reason="not published" /> : formatInstant(a.lastSyncedAt)) },
    { key: "status", label: "Status", render: (a) => <Flag kind={a.syncKind} label={a.syncLabel} size="sm" /> },
    { key: "findings", label: "Open findings", numeric: true, render: (a) => (a.openFindings === null ? <Absent reason="findings not carried" /> : String(a.openFindings)) },
  ];
  const currencies = contributionByCurrency(ctx.deployments).map((g) => g.currency);
  const obsCap = obs?.exposureCap ?? obs?.approvedBudget ?? obs?.capitalFlow.budget ?? null;
  const obsCapIsBudget = obs?.exposureCap === undefined || obs?.exposureCap === null;
  return (
    <div className="exec-pf-grid2 exec-pf-grid2--tables">
      <div className="exec-pf-stack">
        <SectionPanel title="Exposure" aside="Current, per deployment">
          <table className="exec-pf-statements" aria-label="Exposure facts">
            <tbody>
              <tr>
                <th scope="row">Drawdown, max in window</th>
                <td>
                  {maxDrawdown !== null ? (
                    <PartitionFigures list={maxDrawdown} metricKey="max_drawdown_pct" signed labels="several" />
                  ) : obs?.maxDrawdownFraction != null ? (
                    <ObservedPct fraction={obs.maxDrawdownFraction} label="Core observed max drawdown" />
                  ) : (
                    <Np fact={PF_FE.drawdown} />
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row">Drawdown now</th>
                <td>
                  {obs?.currentDrawdownFraction != null ? (
                    <ObservedPct fraction={obs.currentDrawdownFraction} label="Core observed current drawdown" />
                  ) : (
                    <Np fact={PF_FE.drawdown} />
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row">Portfolio gross exposure</th>
                <td>
                  {obs?.grossExposure != null ? (
                    <Money value={obs.grossExposure} currency={obs.baseCurrency} />
                  ) : (
                    <Absent reason={currencies.length > 1 ? `not published; ${currencies.join(" and ")} figures are never added` : "not published; it is not worked out here"} />
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row">Exposure cap</th>
                <td>
                  {obsCap !== null && obs ? (
                    <>
                      <Money value={obsCap} currency={obs.baseCurrency} />
                      {obsCapIsBudget ? <span className="exec-pf-dim"> (budget cap)</span> : null}
                    </>
                  ) : (
                    <Absent reason="no cap published" />
                  )}
                </td>
              </tr>
            </tbody>
          </table>
          {ctx.deployments.length === 0 ? (
            <p className="exec-pf-note">The resource published no deployment, so there is no exposure to show.</p>
          ) : (
            <><CardsTable label="Exposure by deployment" columns={exposureColumns} rows={capped(ctx.deployments)} rowKey={(d) => d.deploymentId} /><CapNote total={ctx.deployments.length} what="deployments" /></>
          )}
        </SectionPanel>
        <SectionPanel title="Margin" aside="Venue-reported, per account">
          {ctx.accounts.length === 0 ? <p className="exec-pf-note">No account published.</p> : <><CardsTable label="Margin by account" columns={marginColumns} rows={capped(ctx.accounts)} rowKey={(a) => a.accountId} /><CapNote total={ctx.accounts.length} what="accounts" /></>}
        </SectionPanel>
      </div>
      <div className="exec-pf-stack">
        <SectionPanel title="Reconciliation">
          {ctx.accounts.length === 0 ? <p className="exec-pf-note">No account published.</p> : <><CardsTable label="Reconciliation by account" columns={reconColumns} rows={capped(ctx.accounts)} rowKey={(a) => a.accountId} /><CapNote total={ctx.accounts.length} what="accounts" /></>}
        </SectionPanel>
        <SectionPanel title="Correlation">
          <CorrelationState ctx={ctx} />
        </SectionPanel>
      </div>
    </div>
  );
}
