/** What every tab of Portfolio 360 receives: the answers already read, and the links to build. */
import type { ExecutionApi } from "../../../../api/ports";
import type { ProfileEnvelope } from "../../../../api/profileRead";
import type { ObservedPortfolioDeep, ObservedPortfolioItem } from "../../../readers/observedAnalytics";
import type { PortfolioRoutes } from "../routes";
import type { AccountView, DeploymentView, Environment, Identity } from "./model";
import type { PortfolioReads } from "./use360";

export interface TabCtx {
  /** The port, for the one tab list that reads the Manager dataset itself (Alphas). */
  api: ExecutionApi;
  portfolioId: string;
  identity: Identity;
  resource: ProfileEnvelope;
  deployments: readonly DeploymentView[];
  accounts: readonly AccountView[];
  /** Environments the portfolio has a book in, live first. */
  environments: readonly Environment[];
  routes: PortfolioRoutes;
  /** The page's query string; every internal link carries its context params. */
  search: URLSearchParams;
  reads: PortfolioReads;
  window: string;
  /** Whether the session may see accounts (`nav:EXECUTION_ACCOUNTS_BINDINGS` (menu token)); links to them are off without it. */
  mayOpenAccounts: boolean;
  /** Optional Core Observed portfolio analytics fallback (Edge/TS first, Core observed second). */
  observedPortfolio?: ObservedPortfolioItem | null;
  /** Optional Core Observed deep portfolio analytics fallback (correlation / decomposition). */
  observedPortfolioDeep?: ObservedPortfolioDeep | null;
}
