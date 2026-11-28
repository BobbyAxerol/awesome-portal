import type { ProjectionEnvironment } from "./profile-projection.repository";
import { SCREEN_BFF_BY_ID } from "../screen-bff/catalogue";
import {
  EDS11R_MANAGER_NON_BROWSER_RELATION_DISPOSITIONS,
  managerRelationOperationByRelation,
} from "./eds11r-manager-relation.registry";

export interface ProfileProjectionBinding {
  key: string;
  screenId: string;
  sourceId: string;
  relation: string;
  fields: readonly string[];
  /**
   * DB-wide internal state: collected into the durable projection but never
   * bound to a user screen, never named in a revalidation instruction and
   * never listed as a retained-review panel.
   */
  internal?: true;
  /**
   * P4-D window ladder class. Time-series relations keep a merged 30-day
   * window inside the committed snapshot (dedup by `idField`, bounded rows);
   * everything else stays the source's fresh page.
   */
  ladder?: { class: "TIME_SERIES"; idField: string; timestampField: string };
}

/**
 * Server-only admission class for a relation which may enter the durable
 * projection.  The browser never receives this relation selector.  A
 * relation is admissible only when R1 gave it a fixed named screen operation,
 * or when R1 explicitly classified it as a Portal projection input.
 */
export type ProfileProjectionBindingAdmission =
  | "SCREEN_BOUND_NAMED_OPERATION"
  | "PORTAL_PROJECTION_ONLY";

/**
 * The declared hot window screens embed: 30 days of raw points, bounded to
 * the snapshot document's own 2,000-row relation invariant (a larger cap
 * would make the ladder commit an invalid document once it filled). Full
 * depth lives in `execution_timeseries_history` behind the history read —
 * the window bounds what screens embed, never what analysis can read back.
 */
export const WARM_WINDOW_DAYS = 30;
export const WARM_WINDOW_MAX_ROWS = 2_000;
/**
 * command_journal is the one relation whose per-relation row bound exceeds the
 * 2,000-row snapshot invariant. Edge facts (2026-11-25): primary key command_id
 * is a random UUIDv4, so the facade's ascending-PK pages are NOT time ordered
 * (2,762 of 5,497 adjacent pairs go backwards in accepted_at); the table holds
 * 5,497 rows (accepted_at 2026-11-07..2026-11-25) and grows by a few hundred a
 * day; the facade offers limit + cursor only (no sort, filter or reverse).
 * The only complete read is therefore a full walk, sorted by Core afterwards.
 */
export const COMMAND_JOURNAL_RELATION_KEY = "manager.command-journal:command_journal";
export const COMMAND_JOURNAL_MAX_ROWS = 8_000;
export function relationMaxRows(relationKey: string): number {
  return relationKey === COMMAND_JOURNAL_RELATION_KEY ? COMMAND_JOURNAL_MAX_ROWS : 2_000;
}

/**
 * Browser-safe name for the one local revision operation.  The durable mirror
 * can keep raw Manager relation keys privately, but an SSE frame must never
 * reveal those source selectors to a browser.
 */
export const PROFILE_OBSERVATION_OPERATION_ID = "EXECUTION_PROFILE_OBSERVATION_REVISION";

/**
 * Browser-safe instruction carried by a Portal-local observation revision.
 *
 * It deliberately names only frozen same-origin BFF operations.  The durable
 * projection is allowed to retain Manager relation checkpoints internally,
 * but a browser must never learn a relation selector, raw source cursor,
 * resource selector, upstream address, or credential through this lane.
 */
export interface ProfileObservationRevalidation {
  schema_version: "portal.execution.observation-revalidation.v1";
  mode: "REFETCH_CURRENT_ROUTE_NAMED_BFF";
  profile_scope: "CURRENT_STREAM_PROFILE_ONLY";
  affected_screen_ids: readonly string[];
  affected_operation_ids: readonly string[];
  revision_tick: {
    projection_epoch: string;
    projection_sequence: number;
    payload_digest: string;
  };
  redaction: {
    raw_source_relation: "WITHHELD";
    source_cursor: "WITHHELD";
    resource_selector: "WITHHELD";
  };
}

/**
 * One local relation can contribute to more than the original list screen.
 * These links are deliberately explicit and profile-local: a revision tells
 * the client to refetch the current named BFF if relevant, never to inspect a
 * relation or synthesize a cross-profile resource request.
 */
const OBSERVATION_SCREEN_SUPPLEMENTS: Readonly<Record<
  ProjectionEnvironment,
  Readonly<Record<string, readonly string[]>>
>> = {
  paper: {
    "manager.strategies:strategies": [
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
    ],
    "manager.deployments:strategy_deployments": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_VNM_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:accounts": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:account_balances": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.portfolios:portfolios": ["EXECUTION_PORTFOLIO_360_SCREEN"],
    "manager.portfolios:portfolio_allocations": [
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
    ],
    "manager.positions:positions_v2": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_VNM_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.reconciliation:reconciliation_findings": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_VNM_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.venue-accounts:venue_accounts": ["EXECUTION_ACCOUNT_BROKER_360_SCREEN"],
    "manager.accounts:broker_account_sync_effective": ["EXECUTION_ACCOUNT_BROKER_360_SCREEN"],
    "manager.sessions:execution_sessions": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_VNM_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.performance:performance_snapshots": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.performance:account_equity_snapshots": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PAPER_WORKBENCH_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.performance:portfolio_equity_snapshots": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
    ],
    "manager.orders:orders": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_FULL_BLOTTER_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.fills:fills": [
      "PAPER_TRADING_SCREEN",
      "EXECUTION_FULL_BLOTTER_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.conditional-orders:conditional_order_groups": ["EXECUTION_PAPER_WORKBENCH_SCREEN"],
    "manager.conditional-orders:conditional_order_group_legs": ["EXECUTION_PAPER_WORKBENCH_SCREEN"],
  },
  sandbox: {
    "manager.strategies:strategies": [
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
    ],
    "manager.deployments:strategy_deployments": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:accounts": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:account_balances": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.portfolios:portfolios": ["EXECUTION_PORTFOLIO_360_SCREEN"],
    "manager.portfolios:portfolio_allocations": [
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
    ],
    "manager.positions:positions_v2": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.reconciliation:reconciliation_findings": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.venue-accounts:venue_accounts": ["EXECUTION_ACCOUNT_BROKER_360_SCREEN"],
    "manager.accounts:broker_account_sync_effective": ["EXECUTION_ACCOUNT_BROKER_360_SCREEN"],
    "manager.sessions:execution_sessions": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:margin_balances": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:account_sync_effective": [
      "SANDBOX_TRADING_SCREEN",
      "EXECUTION_SANDBOX_CERTIFICATION_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
  },
  live: {
    "manager.strategies:strategies": [
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
    ],
    "manager.deployments:strategy_deployments": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:accounts": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:account_balances": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.portfolios:portfolios": ["EXECUTION_PORTFOLIO_360_SCREEN"],
    "manager.portfolios:portfolio_allocations": [
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
    ],
    "manager.positions:positions_v2": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_PORTFOLIO_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.reconciliation:reconciliation_findings": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.venue-accounts:venue_accounts": ["EXECUTION_ACCOUNT_BROKER_360_SCREEN"],
    "manager.accounts:broker_account_sync_effective": ["EXECUTION_ACCOUNT_BROKER_360_SCREEN"],
    "manager.sessions:execution_sessions": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:margin_balances": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.accounts:account_sync_effective": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.orders:orders": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
    "manager.fills:fills": [
      "LIVE_OPERATIONS_SCREEN",
      "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
      "EXECUTION_ALPHA_360_SCREEN",
      "EXECUTION_ACCOUNT_BROKER_360_SCREEN",
    ],
  },
};

const TIME_SERIES_LADDER: Readonly<Record<string, ProfileProjectionBinding["ladder"]>> = {
  performance_snapshots: { class: "TIME_SERIES", idField: "id", timestampField: "ts" },
  account_equity_snapshots: { class: "TIME_SERIES", idField: "id", timestampField: "ts" },
  portfolio_equity_snapshots: { class: "TIME_SERIES", idField: "id", timestampField: "ts" },
  // BR-EX-81: orders and fills are admitted into the same Portal-owned
  // append-only retained-current-window store as equity.  This does *not*
  // claim a Trading-System lifecycle/event-replay contract: every consumer
  // receives the retained coverage and current-source completeness explicitly.
  // The worker's persisted, relation-bound cursor is server-only; browsers
  // use only a named subject BFF and Portal-signed continuations.
  orders: { class: "TIME_SERIES", idField: "order_id", timestampField: "updated_at" },
  fills: { class: "TIME_SERIES", idField: "fill_id", timestampField: "trade_time" },
  // EDS-07 retains the source's decision records exactly as records.  They
  // are not promoted to an event/replay authority: the current Manager-v2
  // contract does not publish ordering, correction, or full-history claims.
  risk_grants: { class: "TIME_SERIES", idField: "risk_grant_id", timestampField: "created_at" },
  sizing_decisions: { class: "TIME_SERIES", idField: "decision_id", timestampField: "created_at" },
};

const STRATEGY = [
  "strategy_id", "alpha_id", "name", "label", "version", "strategy_version",
  "trader_id", "state", "stage", "active", "description", "created_at", "updated_at",
] as const;
const DEPLOYMENT = [
  "deployment_id", "strategy_id", "account_id", "mode", "venue", "currency",
  "active", "portfolio_id", "state", "account_policy_id", "risk_profile_id", "created_at", "updated_at",
] as const;
const ACCOUNT = [
  "account_id", "trader_id", "strategy_id", "mode", "venue", "account_type",
  "base_currency", "external_account_ref", "active", "state", "created_at", "updated_at",
] as const;
const BALANCE = ["account_id", "currency", "total", "locked", "free", "updated_at"] as const;
const MARGIN = ["account_id", "instrument_id", "currency", "initial", "maintenance", "updated_at"] as const;
const ACCOUNT_SYNC = [
  "sync_id", "account_id", "mode", "venue", "source", "status", "buying_power",
  "currency", "synced_at", "created_at",
] as const;
// Finite status observations only. Keep snapshot sync_id privately for its
// declared PK; no buying power, checksum, archive/custody or raw source state.
// Neither relation is a lifecycle/history ladder or a current-health claim.
const ACCOUNT_SYNC_CURRENT_STATE = ["account_id", "currency", "mode", "status", "updated_at"] as const;
const ACCOUNT_SYNC_SNAPSHOTS = ["sync_id", "account_id", "currency", "mode", "status", "created_at"] as const;
const BROKER_SYNC = [
  "sync_id", "external_account_ref", "mode", "venue", "source", "status",
  "buying_power", "currency", "synced_at", "created_at",
] as const;
/**
 * Edge-returnable venue_accounts columns (jsonb raw_metadata is denied and
 * never requested). The relation has NO mode/binding_id/state/status column:
 * mode and venue per row come from public.accounts via account_id, and the
 * Bindings identity is venue_account_id. Shared by the projection worker,
 * the profile reader and the Bindings list so no copy can drift.
 */
export const VENUE_ACCOUNT_FIELDS = [
  "venue_account_id", "account_id", "venue", "external_account_ref", "market_type",
  "order_category", "active", "created_at", "updated_at",
] as const;
const VENUE_ACCOUNT = VENUE_ACCOUNT_FIELDS;
const ACCOUNT_POLICY = [
  "account_policy_id", "account_id", "mode", "venue", "account_type", "margin_mode", "settlement_policy",
  "allow_borrowing", "default_leverage", "maker_fee_bps", "taker_fee_bps", "maintenance_margin_rate",
  "enforce_pretrade_balance", "require_broker_sync", "max_sync_age_seconds", "position_accounting_mode",
  "loan_package_id", "created_at", "updated_at",
] as const;
const RISK_PROFILE = [
  "strategy_id", "mode", "venue", "instrument_id", "max_notional_order", "max_notional_position", "max_leverage",
  "max_order_per_second", "max_order_per_minute", "max_daily_loss", "max_drawdown", "trading_state", "is_active", "updated_at",
] as const;
const PORTFOLIO = [
  "portfolio_id", "name", "owner", "base_currency", "state", "created_at", "updated_at",
] as const;
const ALLOCATION = [
  "allocation_id", "portfolio_id", "strategy_id", "deployment_id", "account_id",
  "mode", "venue", "currency", "allocated_capital", "max_capital", "state",
  "created_at", "updated_at",
] as const;
const POSITION = [
  "position_id", "strategy_id", "account_id", "mode", "venue", "instrument_id",
  "side", "signed_qty", "quantity", "avg_px_open", "avg_px_close", "realized_pnl",
  "unrealized_pnl", "mark_price", "mark_price_at", "notional", "peak_qty",
  "opened_at", "closed_at", "updated_at",
] as const;
const FINDING = [
  "finding_id", "account_id", "strategy_id", "execution_session_id", "mode", "venue",
  "finding_type", "severity", "status", "created_at", "resolved_at",
] as const;
const SESSION = [
  "execution_session_id", "strategy_id", "account_id", "mode", "venue", "cycle_key", "state",
  "submitted_count", "risk_approved_count", "risk_rejected_count", "sent_count", "filled_count",
  "partial_fill_count", "broker_rejected_count", "accounting_recovered_count",
  "reconciliation_deferred_count", "reconciliation_actionable_count",
  "started_at", "updated_at", "completed_at",
] as const;
const ORDER = [
  "order_id", "client_order_id", "venue_order_id", "trader_id", "strategy_id", "account_id",
  "execution_session_id", "mode", "venue", "instrument_id", "symbol", "side", "position_side",
  "order_type", "time_in_force", "quantity", "price", "trigger_price", "status", "reduce_only",
  "post_only", "submitted_at", "updated_at", "error_code", "error_message", "risk_grant_id", "intent",
] as const;
const FILL = [
  "fill_id", "event_id", "trade_time", "trade_id", "client_order_id", "venue_order_id",
  "strategy_id", "account_id", "execution_session_id", "mode", "venue", "instrument_id",
  "side", "price", "quantity", "commission", "commission_currency", "liquidity_side", "realized_pnl",
] as const;
const PERFORMANCE = [
  "id", "ts", "deployment_id", "strategy_id", "account_id", "mode", "venue",
  "instrument_id", "symbol", "currency", "position_side", "position_qty", "signed_qty",
  "avg_px_open", "mark_price", "notional", "exposure_long", "exposure_short",
  "cash_total", "cash_free", "cash_locked", "realized_pnl", "unrealized_pnl",
  "fee_total", "funding_pnl", "gross_pnl", "net_pnl", "equity", "total_fills",
  "source", "created_at", "snapshot_reason",
] as const;
const ACCOUNT_EQUITY = [
  "id", "ts", "deployment_id", "strategy_id", "account_id", "mode", "venue", "currency",
  "cash_total", "cash_free", "cash_locked", "margin_initial", "margin_maintenance",
  "realized_pnl", "unrealized_pnl", "fee_total", "funding_pnl", "gross_pnl", "net_pnl",
  "equity", "drawdown", "total_notional", "total_fills", "source", "created_at",
  "snapshot_reason", "state_digest",
] as const;
const PORTFOLIO_EQUITY = [
  "id", "ts", "portfolio_id", "currency", "allocated_capital", "account_count",
  "cash_total", "cash_free", "cash_locked", "margin_initial", "margin_maintenance",
  "realized_pnl", "unrealized_pnl", "fee_total", "funding_pnl", "gross_pnl", "net_pnl",
  "equity", "drawdown", "total_notional", "total_fills", "source", "created_at",
  "snapshot_reason", "state_digest",
] as const;
const GROUP = [
  "group_id", "strategy_id", "account_id", "execution_session_id", "mode", "venue",
  "instrument_id", "symbol", "position_side", "contingency_type", "activation_policy",
  "state", "winner_leg_id", "target_quantity", "filled_quantity", "open_quantity",
  "excess_quantity", "version", "last_error", "created_at", "updated_at",
] as const;
export const CONDITIONAL_LEG_FIELDS = [
  "group_id", "leg_id", "parent_leg_id", "role", "sequence", "client_order_id", "venue_order_id",
  "side", "position_side", "order_type", "quantity", "filled_quantity", "price", "trigger_price",
  "trigger_reference", "time_in_force", "good_till_date", "reduce_only", "post_only", "state",
  "average_fill_price", "version", "created_at", "updated_at",
  // T3: the 8 additional Edge-returnable leg columns (payload and
  // spawned_order_ids are jsonb and stay denied).
  "condition_type", "trigger_direction", "trigger_authority", "price_protection_policy",
  "market_evidence_ref", "valid_until_ms", "custom_condition_id", "native_algo_id",
] as const;
// Exact existing generated operations, not a dynamic relation/field selector.
// Parent-only private lineage plus the finite leg reader's current subset.
// Current observations only: neither binding is a lifecycle/history ladder.
const BRACKET_PARENT = [
  "bracket_group_id", "account_id", "strategy_id", "execution_session_id", "mode", "created_at", "updated_at",
] as const;
// T3: all 20 Edge-returnable columns (raw jsonb is denied).
const BRACKET_LEG = [
  "leg_id", "bracket_group_id", "leg_type", "leg_index", "client_order_id", "side", "order_type",
  "quantity", "quantity_fraction", "price", "trigger_price", "time_in_force", "reduce_only",
  "intent", "status", "submitted_at", "filled_at", "cancelled_at", "created_at", "updated_at",
] as const;
// Source-observed technical scalars only (details is jsonb and denied). The
// relation is DB-wide internal state: it has no screen binding and is never
// rendered on a user screen by default (see INTERNAL_PROJECTION below).
export const SERVICE_HEARTBEAT_FIELDS = ["service_name", "instance_id", "status", "last_seen_at"] as const;
const SERVICE_HEARTBEAT = SERVICE_HEARTBEAT_FIELDS;
const JOURNAL = [
  "command_id", "command_kind", "contract_revision", "mode", "venue", "alpha_id", "account_id",
  "client_order_id", "aggregate_key", "state", "outcome_class", "accepted_at", "dispatched_at",
  "acknowledged_at", "terminal_at", "updated_at", "engine_version",
] as const;
const RISK_GRANT = [
  "risk_grant_id", "strategy_id", "account_id", "mode", "venue", "created_at",
] as const;
const SIZING_DECISION = [
  "decision_id", "strategy_id", "account_id", "mode", "venue", "created_at",
] as const;

/** Placeholder screen id of an internal-only binding; not a Portal screen. */
export const INTERNAL_PROJECTION_SCREEN = "INTERNAL_NO_SCREEN";

const FLEET: readonly ProfileProjectionBinding[] = [
  bind("strategies", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.strategies", "strategies", STRATEGY),
  bind("deployments", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.deployments", "strategy_deployments", DEPLOYMENT),
  bind("accounts", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.accounts", "accounts", ACCOUNT),
  bind("account_balances", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.accounts", "account_balances", BALANCE),
  bind("portfolios", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.portfolios", "portfolios", PORTFOLIO),
  bind("portfolio_allocations", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.portfolios", "portfolio_allocations", ALLOCATION),
  bind("positions", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.positions", "positions_v2", POSITION),
  bind("reconciliation", "EXECUTION_ALPHA_FLEET_LIST_SCREEN", "manager.reconciliation", "reconciliation_findings", FINDING),
  bind("venue_accounts", "EXECUTION_ACCOUNTS_BINDINGS_LIST_SCREEN", "manager.venue-accounts", "venue_accounts", VENUE_ACCOUNT),
  bind("broker_sync", "EXECUTION_ACCOUNTS_BINDINGS_LIST_SCREEN", "manager.accounts", "broker_account_sync_effective", BROKER_SYNC),
  bind("account_sync_current_state", "EXECUTION_ACCOUNT_BROKER_360_SCREEN", "manager.current.account-sync-current-state", "account_sync_current_state", ACCOUNT_SYNC_CURRENT_STATE),
  bind("account_sync_snapshots", "EXECUTION_ACCOUNT_BROKER_360_SCREEN", "manager.current.account-sync-snapshots", "account_sync_snapshots", ACCOUNT_SYNC_SNAPSHOTS),
  // Every column the generated registry marks returnable for public.account_policies (metadata jsonb is denied and never
  // requested). Current account purpose and field grants are enforced at reads.
  bind("account_policies", "EXECUTION_ACCOUNT_BROKER_360_SCREEN", "manager.current.account-policies", "account_policies",
    ACCOUNT_POLICY),
  // public.risk_profiles: exactly the registry's returnable columns (no max_price_deviation, no allowed_order_types).
  bind("risk_profiles", "EXECUTION_ALPHA_360_SCREEN", "manager.current.risk-profiles", "risk_profiles", RISK_PROFILE),
  bind("brackets", "EXECUTION_FULL_BLOTTER_SCREEN", "manager.current.order-brackets", "order_brackets", BRACKET_PARENT),
  bind("bracket_legs", "EXECUTION_FULL_BLOTTER_SCREEN", "manager.current.order-bracket-legs", "order_bracket_legs", BRACKET_LEG),
  { ...bind("service_heartbeats", INTERNAL_PROJECTION_SCREEN, "manager.current.service-heartbeats", "service_heartbeats", SERVICE_HEARTBEAT),
    internal: true },
];

const PAPER: readonly ProfileProjectionBinding[] = [
  bind("sessions", "PAPER_TRADING_SCREEN", "manager.sessions", "execution_sessions", SESSION),
  bind("performance", "PAPER_TRADING_SCREEN", "manager.performance", "performance_snapshots", PERFORMANCE),
  bind("account_equity", "PAPER_TRADING_SCREEN", "manager.performance", "account_equity_snapshots", ACCOUNT_EQUITY),
  bind("portfolio_equity", "PAPER_TRADING_SCREEN", "manager.performance", "portfolio_equity_snapshots", PORTFOLIO_EQUITY),
  bind("orders", "EXECUTION_PAPER_WORKBENCH_SCREEN", "manager.orders", "orders", ORDER),
  bind("fills", "EXECUTION_PAPER_WORKBENCH_SCREEN", "manager.fills", "fills", FILL),
  bind("conditional_groups", "EXECUTION_FULL_BLOTTER_SCREEN", "manager.conditional-orders", "conditional_order_groups", GROUP),
  bind("conditional_legs", "EXECUTION_FULL_BLOTTER_SCREEN", "manager.conditional-orders", "conditional_order_group_legs", CONDITIONAL_LEG_FIELDS),
  bind("command_journal", "EXECUTION_FULL_BLOTTER_SCREEN", "manager.command-journal", "command_journal", JOURNAL),
  bind("sizing_decisions", "EXECUTION_GATE_R1_REVIEW_SCREEN", "manager.risk", "sizing_decisions", SIZING_DECISION),
  bind("risk_grants", "EXECUTION_GATE_R2_REVIEW_SCREEN", "manager.risk", "risk_grants", RISK_GRANT),
];

const SANDBOX: readonly ProfileProjectionBinding[] = [
  bind("sessions", "EXECUTION_SANDBOX_CERTIFICATION_SCREEN", "manager.sessions", "execution_sessions", SESSION),
  bind("margin_balances", "EXECUTION_SANDBOX_CERTIFICATION_SCREEN", "manager.accounts", "margin_balances", MARGIN),
  bind("account_sync", "EXECUTION_SANDBOX_CERTIFICATION_SCREEN", "manager.accounts", "account_sync_effective", ACCOUNT_SYNC),
  bind("sizing_decisions", "EXECUTION_GATE_R1_REVIEW_SCREEN", "manager.risk", "sizing_decisions", SIZING_DECISION),
  bind("risk_grants", "EXECUTION_GATE_R2_REVIEW_SCREEN", "manager.risk", "risk_grants", RISK_GRANT),
];

const LIVE: readonly ProfileProjectionBinding[] = [
  bind("sessions", "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN", "manager.sessions", "execution_sessions", SESSION),
  bind("margin_balances", "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN", "manager.accounts", "margin_balances", MARGIN),
  bind("account_sync", "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN", "manager.accounts", "account_sync_effective", ACCOUNT_SYNC),
  bind("orders", "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN", "manager.orders", "orders", ORDER),
  bind("fills", "EXECUTION_LIVE_FULL_OPERATIONS_SCREEN", "manager.fills", "fills", FILL),
  bind("sizing_decisions", "EXECUTION_GATE_R1_REVIEW_SCREEN", "manager.risk", "sizing_decisions", SIZING_DECISION),
  bind("risk_grants", "EXECUTION_GATE_LIVE_REVIEW_SCREEN", "manager.risk", "risk_grants", RISK_GRANT),
];

export function profileProjectionCatalog(environment: ProjectionEnvironment): readonly ProfileProjectionBinding[] {
  return assertProfileProjectionCatalogAdmissible([
    ...FLEET,
    ...(environment === "paper" ? PAPER : environment === "sandbox" ? SANDBOX : LIVE),
  ]);
}

/**
 * Prevent a future catalog edit from silently admitting audit or internal
 * Manager relations into the durable current-data projection.  This is a
 * module-level safety boundary, not a browser policy: all inputs remain
 * static server-owned bindings.
 */
export function profileProjectionBindingAdmission(
  binding: Pick<ProfileProjectionBinding, "relation">,
): ProfileProjectionBindingAdmission {
  if (managerRelationOperationByRelation(binding.relation)) return "SCREEN_BOUND_NAMED_OPERATION";
  const disposition = EDS11R_MANAGER_NON_BROWSER_RELATION_DISPOSITIONS
    .find((candidate) => candidate.relation_id === `public.${binding.relation}`);
  if (disposition?.browser_disposition === "PORTAL_PROJECTION_ONLY") return "PORTAL_PROJECTION_ONLY";
  throw new Error(`EDS11R projection relation is not admissible: ${binding.relation}`);
}

function assertProfileProjectionCatalogAdmissible(
  bindings: readonly ProfileProjectionBinding[],
): readonly ProfileProjectionBinding[] {
  for (const binding of bindings) profileProjectionBindingAdmission(binding);
  return bindings;
}

/**
 * Converts private Manager relation keys into the frozen, public screen IDs
 * affected by a Portal-local observation revision.  Unknown keys deliberately
 * produce no selector: a client can refresh its current screen from the
 * revision tick but cannot use this lane as a generic relation browser.
 */
export function profileObservationAffectedScreens(
  environment: ProjectionEnvironment,
  relationKeys: readonly string[],
): string[] {
  const changed = new Set(relationKeys);
  const direct = profileProjectionCatalog(environment)
    .filter((binding) => !binding.internal && changed.has(`${binding.sourceId}:${binding.relation}`))
    .map((binding) => binding.screenId);
  const supplements = relationKeys.flatMap((key) => OBSERVATION_SCREEN_SUPPLEMENTS[environment][key] ?? []);
  return knownReadScreens([...direct, ...supplements]);
}

/**
 * Converts the safe screen set into safe operation names for a client-side
 * revalidation decision.  This never supplies a URL or a source parameter:
 * the frontend retains its current route/resource and uses its existing
 * same-origin BFF consumer.
 */
export function profileObservationRevalidation(
  affectedScreenIds: readonly string[],
  revision: {
    projectionEpoch: string;
    projectionSequence: number;
    payloadDigest: string;
  },
): ProfileObservationRevalidation {
  const screens = knownReadScreens(affectedScreenIds);
  return {
    schema_version: "portal.execution.observation-revalidation.v1",
    mode: "REFETCH_CURRENT_ROUTE_NAMED_BFF",
    profile_scope: "CURRENT_STREAM_PROFILE_ONLY",
    affected_screen_ids: screens,
    affected_operation_ids: screens.flatMap((screenId) => {
      const definition = SCREEN_BFF_BY_ID.get(screenId);
      return definition?.dataApi.status === "AVAILABLE" && definition.dataApi.method === "GET"
        ? [definition.dataApi.operationId] : [];
    }).sort(),
    revision_tick: {
      projection_epoch: revision.projectionEpoch,
      projection_sequence: revision.projectionSequence,
      payload_digest: revision.payloadDigest,
    },
    redaction: {
      raw_source_relation: "WITHHELD",
      source_cursor: "WITHHELD",
      resource_selector: "WITHHELD",
    },
  };
}

function knownReadScreens(screenIds: readonly string[]): string[] {
  return [...new Set(screenIds.filter((screenId) => {
    const definition = SCREEN_BFF_BY_ID.get(screenId);
    return definition?.dataApi.status === "AVAILABLE" && definition.dataApi.method === "GET";
  }))].sort();
}

function bind(
  key: string,
  screenId: string,
  sourceId: string,
  relation: string,
  fields: readonly string[],
): ProfileProjectionBinding {
  const ladder = TIME_SERIES_LADDER[relation];
  return { key, screenId, sourceId, relation, fields, ...(ladder ? { ladder } : {}) };
}
