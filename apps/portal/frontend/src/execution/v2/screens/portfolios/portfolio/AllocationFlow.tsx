/**
 * The capital flow of one environment on the Allocations tab (concept C2): the Sankey of funds in, NAV, the approved budget (a dashed
 * "Limit, not cash" link), alphas and deployments, then the table that carries what a band cannot (net external flows, recalling,
 * headroom, and per deployment its budget, exposure, margin and Net PnL). The diagram is a picture; `CapitalFlow` prints the same
 * facts as its own table, and this file adds the deployment table. Nothing is summed or derived: see `flowModel.ts`.
 */
import { useMemo } from "react";

import { PanelState } from "../../../../components/states";
import { CapitalFlow, type ChartState } from "../../../charts";
import { CardsTable, type CardsColumn } from "../../../cardsTable";
import type { CapitalLedger } from "../../../../analytics";
import type { ManagerDataset } from "../../../readers/managerDataset";
import { Money, envWord } from "../format";
import type { TabCtx } from "./ctx";
import type { FlowTime } from "../../../charts";
import { allocationTimesByAccount, deploymentsOf, flowBlocks, flowRows, type FlowBlockModel, type FlowRow } from "./flowModel";
import type { ObservedCapitalFlowAlpha, ObservedPortfolioItem } from "../../../readers/observedAnalytics";
import type { Environment } from "./model";

import "../../../css/portfolios.css";

function mergeObservedFlow(
  models: readonly FlowBlockModel[],
  observed: ObservedPortfolioItem | null | undefined,
  deployments: readonly ReturnType<typeof deploymentsOf>[number][],
): readonly FlowBlockModel[] {
  if (!observed) return models;
  const cf = observed.capitalFlow;
  const alphaById = new Map<string, ObservedCapitalFlowAlpha>(cf.alphas.map((a) => [a.alphaId, a]));
  const depAllocById = new Map(deployments.map((d) => [d.deploymentId, d.allocation]));
  return models.map((model) => {
    const simulated = model.partition.economicDomain !== "ACTUAL";
    const fill = (id: string, obsVal: string | null) => (id === "initial" ? obsVal ?? cf.initialFunds : id === "added" ? obsVal ?? cf.addedFunds : id === "returned" ? obsVal ?? cf.returnedCapital : id === "nav" ? obsVal ?? cf.nav : id === "budget" ? obsVal ?? cf.budget : null);
    const nodes = model.block.nodes.map((node) => {
      if (node.value !== null) return node;
      let nextVal = fill(node.id, null);
      if (nextVal === null && node.id.startsWith("alpha:")) {
        const aId = node.id.slice("alpha:".length);
        const obsA = alphaById.get(aId);
        nextVal = obsA?.allocation ?? obsA?.nav ?? null;
      } else if (nextVal === null && node.id.startsWith("dep:")) {
        const dId = node.id.slice("dep:".length);
        const obsA = cf.alphas.find((a) => a.deploymentId === dId);
        nextVal = depAllocById.get(dId) ?? obsA?.allocation ?? obsA?.balance ?? null;
      }
      return nextVal === null ? node : { ...node, value: nextVal };
    });
    const nodeVal = new Map(nodes.map((n) => [n.id, n.value]));
    const edges = model.block.edges.map((edge) => {
      if (edge.value !== null) return edge;
      const candidate = edge.kind === "limit" ? (nodeVal.get("budget") ?? null) : (nodeVal.get(edge.to) ?? null);
      return candidate === null ? edge : { ...edge, value: candidate };
    });
    const tone = simulated ? ("sim" as const) : undefined;
    return {
      ...model,
      block: {
        ...model.block,
        nodes: nodes.map((n) => (tone && !n.tone ? { ...n, tone } : n)),
        edges,
      },
    };
  });
}

const valueOf = (read: { phase: string } & Record<string, unknown>): ManagerDataset | null =>
  read.phase === "ready" ? (read.value as ManagerDataset) : read.phase === "loading" || read.phase === "error" ? ((read.last as ManagerDataset | null) ?? null) : null;

/** A flow's time in mono; an absence is the dim "Not published" / "No receipt" words, never a date. */
const TimeCell = ({ time }: { time: FlowTime }) => (time.short === null ? <span className="exec-pf-na">{time.text}</span> : <span className="exec-pf-flow-time">{time.text}</span>);

const COLUMNS: readonly CardsColumn<FlowRow>[] = [
  { key: "deployment", label: "Deployment", render: (r) => r.deploymentId },
  { key: "alpha", label: "Alpha", render: (r) => r.alpha },
  { key: "account", label: "Account", render: (r) => r.account ?? <span className="exec-pf-na">Not available</span> },
  { key: "time", label: "Allocated at", render: (r) => <TimeCell time={r.time} /> },
  { key: "budget", label: "Budget", numeric: true, render: (r) => <Money value={r.budget} currency={r.currency} absent={<span className="exec-pf-na">Not published</span>} /> },
  { key: "exposure", label: "Exposure", numeric: true, render: (r) => <Money value={r.exposure} currency={r.currency} absent={<span className="exec-pf-na">Not published</span>} /> },
  { key: "margin", label: "Margin", numeric: true, render: (r) => <Money value={r.margin} currency={r.currency} absent={<span className="exec-pf-na" title="No initial margin is published for this deployment's account">Not published</span>} /> },
  { key: "pnl", label: "Net PnL", numeric: true, render: (r) => <Money value={r.pnl} currency={r.currency} signed absent={<span className="exec-pf-na">Not available</span>} /> },
];

interface FactRow { label: string; value: string | null; currency: string; time: FlowTime }
const FACT_COLUMNS: readonly CardsColumn<FactRow>[] = [
  { key: "fact", label: "Fact", render: (r) => <span className="exec-pf-dim">{r.label} · {r.currency}</span> },
  { key: "amount", label: "Amount", numeric: true, render: (r) => <Money value={r.value} currency={r.currency} absent={<span className="exec-pf-na">Not published</span>} /> },
  { key: "time", label: "Time", render: (r) => <TimeCell time={r.time} /> },
];

/** What the diagram measures, and what a budget is: the one line under it. */
const BASIS = "Amounts in each block's own currency and never summed. An approved budget is a limit on what may be allocated, not cash: it is not added to funds, NAV or allocations. Times are UTC, the effective time each source publishes, none inferred.";

export function AllocationFlow({ ctx, environment }: { ctx: TabCtx; environment: Environment }) {
  const slot = ctx.reads.flows[environment];
  const statements = valueOf(slot.statements as never);
  const alphas = valueOf(slot.alphas as never);
  const ledgerRead = ctx.reads.ledgers[environment] as { phase: string; value?: { ledger: CapitalLedger }; last?: { ledger: CapitalLedger } | null };
  const ledger = ledgerRead.phase === "ready" ? ledgerRead.value?.ledger ?? null : ledgerRead.phase === "loading" || ledgerRead.phase === "error" ? ledgerRead.last?.ledger ?? null : null;
  const allocationAt = useMemo(() => allocationTimesByAccount(ledger, deploymentsOf(ctx.deployments, environment)), [ledger, ctx.deployments, environment]);
  const rawModels = useMemo(() => flowBlocks(environment, statements, alphas, ctx.deployments, allocationAt), [environment, statements, alphas, ctx.deployments, allocationAt]);
  const deps = useMemo(() => deploymentsOf(ctx.deployments, environment), [ctx.deployments, environment]);
  const models = useMemo(() => {
    if (rawModels.length > 0) return mergeObservedFlow(rawModels, ctx.observedPortfolio, deps);
    const obs = ctx.observedPortfolio;
    if (!obs) return rawModels;
    const cf = obs.capitalFlow;
    const simulated = environment !== "live";
    const tone = simulated ? ("sim" as const) : undefined;
    const nodes: import("../../../charts").FlowNode[] = [
      { id: "initial", label: simulated ? "Virtual funds" : "Initial funds", column: 0, value: cf.initialFunds, absent: "Not published", tone: tone ?? ("series-2" as const) },
      ...(cf.addedFunds !== null && Number(cf.addedFunds) > 0 ? [{ id: "added", label: simulated ? "Virtual funds added" : "Added funds", column: 0, value: cf.addedFunds, absent: "Not published", tone: tone ?? ("series-2" as const) }] : []),
      { id: "nav", label: "NAV", column: 1, value: cf.nav, absent: "Not published", ...(tone ? { tone } : {}) },
      { id: "returned", label: "Returned", column: 1, value: cf.returnedCapital, absent: "Not published", tone: tone ?? ("series-3" as const) },
      { id: "budget", label: "Approved budget", column: 2, value: cf.budget, absent: "Not published", ...(tone ? { tone } : {}) },
    ];
    const edges: import("../../../charts").FlowEdge[] = [
      { id: "e-initial", from: "initial", to: "nav", value: cf.initialFunds },
      ...(cf.addedFunds !== null && Number(cf.addedFunds) > 0 ? [{ id: "e-added", from: "added", to: "nav", value: cf.addedFunds }] : []),
      { id: "e-returned", from: "nav", to: "returned", value: cf.returnedCapital },
      { id: "e-limit", from: "nav", to: "budget", kind: "limit" as const, value: cf.budget, label: "Limit, not cash" },
    ];
    for (const a of cf.alphas) {
      const aNodeId = `alpha:${a.alphaId}`;
      const aVal = a.allocation ?? a.nav ?? a.balance;
      nodes.push({ id: aNodeId, label: a.label, column: 3, value: aVal, absent: "Not published", ...(tone ? { tone } : {}) });
      edges.push({ id: `e-${aNodeId}`, from: "budget", to: aNodeId, value: aVal });
      if (a.deploymentId) {
        const dNodeId = `dep:${a.deploymentId}`;
        const dLabel = [a.venue, a.label].filter(Boolean).join(" · ");
        nodes.push({ id: dNodeId, label: dLabel, column: 4, value: a.balance ?? aVal, absent: "Not published", ...(tone ? { tone } : {}) });
        edges.push({ id: `e-${dNodeId}`, from: aNodeId, to: dNodeId, value: a.balance ?? aVal });
      }
    }
    return [{
      partition: { economicDomain: simulated ? ("PAPER" as const) : ("ACTUAL" as const), currency: cf.currency, basis: "CORE_OBSERVED", nativeProfileRef: environment },
      block: { id: `${environment}:${cf.currency}`, label: `${simulated ? "Simulated" : "Real-funded"} · ${cf.currency}`, basis: simulated ? ("simulated" as const) : ("real" as const), nodes, edges },
      facts: [],
    }];
  }, [rawModels, ctx.observedPortfolio, deps, environment]);
  const rows = useMemo(() => flowRows(environment, ctx.deployments, ctx.accounts, allocationAt), [environment, ctx.deployments, ctx.accounts, allocationAt]);
  const label = `Capital flow · ${envWord(environment)}`;

  if (slot.statements.phase === "idle" && !ctx.observedPortfolio) return null;
  if (statements === null && !ctx.observedPortfolio) {
    if (slot.statements.phase === "error") return <PanelState status={slot.statements.status} reason={slot.statements.reason} />;
    return <PanelState status="loading" />;
  }
  if (models.length === 0) return <p className="exec-pf-note">{label}: the dataset published no capital statement in {envWord(environment)}, so no flow is drawn.</p>;

  const incomplete = statements !== null && (statements.quality.completeness !== "COMPLETE" || statements.quality.freshness !== "FRESH");
  const state: ChartState = incomplete && rawModels.length === 0
    ? { kind: statements.quality.freshness === "STALE" ? "stale" : "partial", reason: [`completeness ${statements.quality.completeness.toLowerCase()}`, `freshness ${statements.quality.freshness.toLowerCase()}`, ...statements.quality.reasons].join(", ") }
    : { kind: "ready" };
  return (
    <section className="exec-pf-flow" aria-label={label} data-environment={environment}>
      <CapitalFlow label={label} blocks={models.map((m) => m.block)} basis={BASIS} state={state} />
      {models.some((m) => m.facts.length > 0) ? (
        <CardsTable
          label={`Facts without a band, ${envWord(environment)}`}
          columns={FACT_COLUMNS}
          rows={models.flatMap((m) => m.facts.map((fact): FactRow => ({ label: fact.label, value: fact.value, currency: m.partition.currency, time: fact.time })))}
          rowKey={(r) => `${r.label}:${r.currency}`}
        />
      ) : null}
      {rows.length > 0 ? <CardsTable label={`Deployments in the ${envWord(environment)} flow`} columns={COLUMNS} rows={rows} rowKey={(r) => r.deploymentId} /> : null}
    </section>
  );
}
