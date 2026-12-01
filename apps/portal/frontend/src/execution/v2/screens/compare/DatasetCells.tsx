/**
 * The Compare metric cells that come from the Manager dataset (`getManagerDataset({surface: "PORTFOLIO", id})`), one read per compared
 * portfolio, on ONE basis (the currency of the first comparable pick).
 *
 * - NAV: `capital_statements[].metrics.current_nav`, one cell per economic partition of the basis currency. A capital statement is not
 *   the table's allocation or PnL and is never relabelled as such.
 * - Net PnL: the group total the dataset publishes for the portfolio (`groups[]` by `portfolio_id`, `net_pnl` per partition). The total
 *   is the SERVER's; nothing here adds rows or partitions.
 * - Return and Max drawdown: no portfolio-level key exists in the dataset (`return_30d_pct` is per alpha row; drawdown has none), so
 *   they stay `Not published` with their request ids.
 * - Score: the policy words of `scores.*`, never a number (the score policy is not set).
 *
 * A partition in another currency than the basis is not drawn; its tag is listed so the omission is visible, never converted.
 */
import type { ReactNode } from "react";

import type { ManagerDataset, ManagerScoreSlot } from "../../readers/managerDataset";
import type { ManagerPartitionedMetrics } from "../../readers/managerMetric";
import { NaWhy } from "../../blocks";
import { PartitionFigures, partitionTag } from "../fleet/PartitionFigures";
import { humanize } from "../fleet/fleetModel";
import type { DatasetReadState } from "../manager/useManagerDataset";
import { PF_FE, type Unpublished } from "../portfolios/fe";
import { bandOf, truncateDecimal } from "../portfolios/registerMetrics";

/** The words of a gap, without its request id (QA3 R2-04: a ticket id is never printed where a reader looks; the id stays in `data-gap` and the disclosure). */
const npText = (_gap: Unpublished): string => "Not published";
import { Absent } from "../portfolios/format";
import { ScoreBandChip, ScoreList } from "../portfolios/ScoreCell";
import { SCORE_KEYS } from "../portfolios/registerMetrics";

export interface DatasetCellContext {
  /** The dataset read of each comparable portfolio, by portfolio id. */
  reads: ReadonlyMap<string, DatasetReadState>;
  /** The basis currency; partitions in another currency are not drawn. */
  currency: string | null;
}

const reasonOf = (state: DatasetReadState): string | null =>
  state.phase === "error" ? `The Manager dataset could not be read (${state.reason}).` : null;

/** Partitions on the basis currency, and the tags of those left out. */
export function onBasis(list: readonly ManagerPartitionedMetrics[], currency: string | null): { shown: readonly ManagerPartitionedMetrics[]; omitted: readonly string[] } {
  if (currency === null) return { shown: list, omitted: [] };
  return {
    shown: list.filter((entry) => entry.partition.currency === currency),
    omitted: list.filter((entry) => entry.partition.currency !== currency).map(partitionTag),
  };
}

function Figures({ list, currency, metricKey, gap, signed }: { list: readonly ManagerPartitionedMetrics[]; currency: string | null; metricKey: string; gap: Unpublished; signed?: boolean }): ReactNode {
  if (!list.some((entry) => entry.metrics.has(metricKey))) return <Absent reason={`${npText(gap)}: the dataset publishes no ${metricKey} for this portfolio.`} />;
  const { shown, omitted } = onBasis(list, currency);
  return (
    <>
      <PartitionFigures partitions={shown} metricKey={metricKey} metricKeys={null} gap={gap} signed={signed} />
      {omitted.length > 0 ? <span className="exec-pf-dim" title="Another currency is never converted or added to the basis"> Not shown on this basis: {omitted.join(", ")}</span> : null}
    </>
  );
}

function pending(state: DatasetReadState | undefined, gap: Unpublished): ReactNode | null {
  if (state === undefined) return <Absent reason={`${npText(gap)}: this portfolio is not on the comparison basis.`} />;
  if (state.phase === "idle" || state.phase === "loading") return <span className="exec-pf-dim">Loading</span>;
  // A failed read is the same absence as before the dataset existed: Not available, and the request that publishes it plus the failure.
  if (state.phase === "error") return <Absent reason={`${npText(gap)}: ${reasonOf(state) ?? ""}`} />;
  return null;
}

export function NavCell({ id, ctx }: { id: string; ctx: DatasetCellContext }): ReactNode {
  const state = ctx.reads.get(id);
  const wait = pending(state, PF_FE.nav);
  if (wait !== null || state === undefined || state.phase !== "ready") return wait;
  return <Figures list={state.value.capitalStatements} currency={ctx.currency} metricKey="current_nav" gap={PF_FE.nav} />;
}

/** One metric of the portfolio's own dataset group (asked `group_by=portfolio_id`); a group that does not publish the key keeps the gap. */
function GroupMetricCell({ id, ctx, metricKey, gap, signed = false }: { id: string; ctx: DatasetCellContext; metricKey: string; gap: Unpublished; signed?: boolean }): ReactNode {
  const state = ctx.reads.get(id);
  const wait = pending(state, gap);
  if (wait !== null || state === undefined || state.phase !== "ready") return wait;
  const dataset: ManagerDataset = state.value;
  // The portfolio's own group; no group means no total was published.
  const group = dataset.groups.find((entry) => entry.key.length === 1 && entry.key[0]!.field === "portfolio_id" && entry.key[0]!.value === id);
  if (group === undefined) return <Absent reason={`${npText(gap)}: the dataset published no total for this portfolio.`} />;
  if (!group.economicPartitions.some((entry) => entry.metrics.has(metricKey))) return <Absent reason={`${npText(gap)}: the dataset's group for this portfolio does not carry ${metricKey}.`} />;
  return <Figures list={group.economicPartitions} currency={ctx.currency} metricKey={metricKey} gap={gap} signed={signed} />;
}

export const NetPnlCell = ({ id, ctx }: { id: string; ctx: DatasetCellContext }): ReactNode => <GroupMetricCell id={id} ctx={ctx} metricKey="net_pnl" gap={PF_FE.netPnl} signed />;
export const ReturnCell = ({ id, ctx }: { id: string; ctx: DatasetCellContext }): ReactNode => <GroupMetricCell id={id} ctx={ctx} metricKey="return_30d_pct" gap={PF_FE.ret} signed />;
export const DrawdownCell = ({ id, ctx }: { id: string; ctx: DatasetCellContext }): ReactNode => <GroupMetricCell id={id} ctx={ctx} metricKey="max_drawdown_pct" gap={PF_FE.drawdown} signed />;

const SCORE_SLOTS = [["Raw", "raw"], ["Composition", "composition"], ["Direct NAV", "directNav"]] as const;
const slotWord = (slot: ManagerScoreSlot): string => humanize(slot.status);

/** The score is policy text, not a figure: one phrase when the three slots agree, otherwise each slot by name. */
export function ScoreCell({ id, ctx }: { id: string; ctx: DatasetCellContext }): ReactNode {
  const state = ctx.reads.get(id);
  const wait = pending(state, PF_FE.score);
  if (wait !== null || state === undefined || state.phase !== "ready") return wait;
  // A published `portfolio_score` of the portfolio's own group (the Portfolios register's key) is drawn as the register draws it: value, band, evidence.
  const own = state.value.groups.find((entry) => entry.key.length === 1 && entry.key[0]!.field === "portfolio_id" && entry.key[0]!.value === id);
  if (own !== undefined && own.economicPartitions.some((entry) => entry.metrics.has(SCORE_KEYS.score))) {
    return <ScoreList list={onBasis(own.economicPartitions, ctx.currency).shown} />;
  }
  const scores = state.value.scores;
  const published = SCORE_SLOTS.flatMap(([label, key]) => {
    const slot = scores[key];
    return slot.kind === "value" ? [{ label, slot }] : [];
  });
  if (published.length > 0) {
    return (
      <span className="exec-cmpr-lines">
        {published.map(({ label, slot }) => (
          <span key={label} className="exec-cmpr-line" title={`${label}: ${slot.exact}${slot.provisional ? " (provisional)" : ""}`}>
            {published.length > 1 ? <span className="exec-pf-dim">{label} </span> : null}
            <span className="exec-mgr-num">{truncateDecimal(slot.exact)}</span> <ScoreBandChip band={bandOf(slot.exact)} />
            {slot.provisional ? <span className="exec-pf-prov">Provisional</span> : null}
          </span>
        ))}
      </span>
    );
  }
  const words = SCORE_SLOTS.map(([label, key]) => ({ label, word: slotWord(scores[key]) }));
  const same = words.every((entry) => entry.word === words[0]!.word);
  const text = same ? words[0]!.word : words.map((entry) => `${entry.label}: ${entry.word}`).join(" · ");
  return <NaWhy reason={`${npText(PF_FE.score)} · ${scores.reasonCode}`} text={text} className="exec-pf-dim" />;
}

export function GapCell({ fact, why }: { fact: Unpublished; why: string }): ReactNode {
  return <NaWhy className="" reason={`${npText(fact)}: ${why}`} />;
}
