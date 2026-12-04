/**
 * The Alphas tab's list: the Alpha Fleet table filtered to this portfolio (WP-3, UI adjustment plan 10 Nov 2026).
 *
 * Same Manager dataset rows and same `FleetDatasetTable` as `/deployments/alphas`; the portfolio is the server's scope
 * (`surface: PORTFOLIO`), never a client filter. One environment per read (`ALL` is the Fleet's fan-out only), so the portfolio's own
 * environments are offered as a switch; it is the page's selected environment by default and the address remembers a choice (`aenv`).
 * The alpha name opens Alpha 360 with this portfolio as the Back source and the page's context (workspace, environment, window).
 */
import { Link, useSearchParams } from "react-router-dom";

import { PanelState } from "../../../../components/states";
import type { PanelStatus } from "../../../../contracts";
import { CardsTable, type CardsColumn } from "../../../cardsTable";
import { Flag } from "../../../Flag";
import { ENVIRONMENT_LABEL } from "../../fleet/fleetDatasetModel";
import { alphaHref } from "../../fleet/fleetModel";
import { ScopedFleetTable } from "../../manager/ScopedFleetTable";
import { withOrigin } from "../../../backTo";
import { withContext } from "../../../urlState";
import type { TabCtx } from "./ctx";
import { groupAlphas, type AlphaGroup, type Environment } from "./model";

/** The screen-local address key of the list's environment (a link reproduces the view; the default leaves the address clean). */
export const ALPHAS_ENV_PARAM = "aenv";

export function PortfolioAlphasFleet({ ctx }: { ctx: TabCtx }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get(ALPHAS_ENV_PARAM);
  const environments = ctx.environments;
  const fallback: Environment | null = environments.includes(ctx.reads.selected) ? ctx.reads.selected : environments[0] ?? null;
  const environment: Environment | null = environments.find((env) => env === asked) ?? fallback;
  const choose = (next: Environment) => {
    const copy = new URLSearchParams(params);
    if (next === fallback) copy.delete(ALPHAS_ENV_PARAM);
    else copy.set(ALPHAS_ENV_PARAM, next);
    setParams(copy, { replace: true });
  };
  const observedFallback = (err: { status: Exclude<PanelStatus, "ok">; reason: string }) => {
    const scoped = environment === null ? ctx.deployments : ctx.deployments.filter((d) => d.environment === null || d.environment === environment);
    const groups = groupAlphas(scoped);
    if (groups.length === 0) return <PanelState status={err.status} reason={err.reason} />;
    const columns: CardsColumn<AlphaGroup>[] = [
      {
        key: "alpha",
        label: "Alpha",
        render: (g) => {
          const href = g.strategyId === null ? null : withContext(withOrigin(alphaHref(g.strategyId), { kind: "portfolio", id: ctx.portfolioId }), ctx.search);
          return (
            <span>
              {href ? <Link className="exec-pf-link" to={href}>{g.label}</Link> : g.label}
              {g.version ? <span className="exec-pf-dim"> v{g.version}</span> : null}
            </span>
          );
        },
      },
      {
        key: "deployments",
        label: "Deployments",
        numeric: true,
        render: (g) => String(g.deployments.length),
      },
      {
        key: "stages",
        label: "Stages",
        render: (g) => [...new Set(g.deployments.map((d) => d.stageLabel))].join(", ") || <span className="exec-pf-na">Not published</span>,
      },
      {
        key: "venues",
        label: "Venues",
        render: (g) => [...new Set(g.deployments.map((d) => d.venue).filter(Boolean))].join(", ") || <span className="exec-pf-na">Not published</span>,
      },
      {
        key: "health",
        label: "Health",
        render: (g) => {
          const worst = g.deployments.find((d) => d.healthKind !== "ok") ?? g.deployments[0];
          return worst ? <Flag kind={worst.healthKind} label={worst.healthLabel} size="sm" /> : <span className="exec-pf-na">Not published</span>;
        },
      },
    ];
    return (
      <>
        <p className="exec-fleet-note" role="status">Manager fleet dataset unavailable — showing observed deployments from the portfolio resource.</p>
        <CardsTable columns={columns} rows={groups} rowKey={(g) => g.key} label="Observed alphas in this portfolio" />
      </>
    );
  };
  return (
    <>
      {environments.length > 1 && environment !== null ? (
        <div className="exec-pf-seg" role="group" aria-label="Environment of the alpha list">
          {environments.map((env) => (
            <button key={env} type="button" className="exec-pf-segbtn" aria-pressed={env === environment} onClick={() => choose(env)}>{ENVIRONMENT_LABEL[env]}</button>
          ))}
        </div>
      ) : null}
      <ScopedFleetTable
        api={ctx.api}
        scope={{ surface: "PORTFOLIO", id: ctx.portfolioId }}
        environment={environment}
        workspaceId={ctx.resource.workspaceId}
        hrefFor={(row) => withContext(withOrigin(alphaHref(row.alphaId), { kind: "portfolio", id: ctx.portfolioId }), ctx.search)}
        emptyText={`The Manager dataset holds no alpha for this portfolio in ${environment === null ? "any environment" : ENVIRONMENT_LABEL[environment]}.`}
        noEnvironmentText="The resource names no environment this portfolio has a book in, so the alpha list asks nothing. It does not guess one."
        fallback={observedFallback}
      />
    </>
  );
}
