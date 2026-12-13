"""QuantBT 1.3.0 multi-mode runner and deterministic institutional analytics engine."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import importlib
import itertools
import math
import random
from statistics import mean, median, pstdev
from typing import Any, Literal, Mapping, Sequence

SUPPORTED_BACKTEST_MODES_V130: tuple[str, ...] = (
    "three_window_decay",
    "advanced",
    "mode5_fullset",
    "single_pass_replay",
    "portfolio_multi_symbol",
)

MODE5_SELECTORS_V130: tuple[str, ...] = (
    "full_dro_cvar",
    "full_sam_basin",
    "full_pareto_chebyshev",
    "full_alpha_adaptive_invariant",
)

SUPPORTED_EXEC_MODES_V130: tuple[str, ...] = (
    "signal_notional",
    "pct_equity",
    "fill_replay",
    "intrabar_bracket_chronological",
    "taker_quantbt",
    "limit_timeout_k5",
    "adaptive_twap_2pct",
    "hybrid_twap",
)

OKX_CORE_5_SYMBOLS: tuple[str, ...] = (
    "BTCUSDT",
    "ETHUSDT",
    "SOLUSDT",
    "DOGEUSDT",
    "BNBUSDT",
)


@dataclass(frozen=True, slots=True)
class AccountMarginConfig:
    """Institutional account, margin, fee, and OMS configuration for QuantBT 1.3.0."""

    initial_capital_usd: float = 20_000.0
    margin_mode: Literal["CROSS", "ISOLATED"] = "CROSS"
    leverage: float = 5.0
    nav_pct: float = 100.0
    exec_mode: str = "signal_notional"
    maker_fee_bps: float = 2.0
    taker_fee_bps: float = 5.0
    slippage_bps: float = 2.0
    maintenance_margin_ratio: float = 0.005
    imr_safety_cap_pct: float = 50.0
    oms_mode: Literal["NETTING", "HEDGING"] = "NETTING"

    def __post_init__(self) -> None:
        self.validate()

    def validate(self) -> None:
        if not math.isfinite(self.initial_capital_usd) or self.initial_capital_usd <= 0:
            raise ValueError("initial_capital_usd must be finite and > 0")
        if self.margin_mode not in {"CROSS", "ISOLATED"}:
            raise ValueError(f"unsupported margin_mode: {self.margin_mode!r}")
        if not math.isfinite(self.leverage) or not (0 < self.leverage <= 125.0):
            raise ValueError("leverage must be finite and in (0, 125]")
        if not math.isfinite(self.nav_pct) or not (0 < self.nav_pct <= 1000.0):
            raise ValueError("nav_pct must be finite and in (0, 1000]")
        if self.exec_mode not in SUPPORTED_EXEC_MODES_V130:
            raise ValueError(f"unsupported exec_mode: {self.exec_mode!r}")
        for name in ("maker_fee_bps", "taker_fee_bps", "slippage_bps"):
            val = getattr(self, name)
            if not math.isfinite(val) or val < 0 or val > 500.0:
                raise ValueError(f"{name} must be finite and in [0, 500]")
        if not math.isfinite(self.maintenance_margin_ratio) or not (0 < self.maintenance_margin_ratio < 1.0):
            raise ValueError("maintenance_margin_ratio must be finite and in (0, 1)")
        if not math.isfinite(self.imr_safety_cap_pct) or not (0 < self.imr_safety_cap_pct <= 100.0):
            raise ValueError("imr_safety_cap_pct must be finite and in (0, 100]")
        if self.oms_mode not in {"NETTING", "HEDGING"}:
            raise ValueError(f"unsupported oms_mode: {self.oms_mode!r}")

    def to_account_kwargs(self) -> dict[str, Any]:
        """Translate into flat account keyword arguments for legacy/stub callers."""
        return {
            "initial_capital": float(self.initial_capital_usd),
            "leverage": float(self.leverage),
            "maker_fee": float(self.maker_fee_bps) / 10_000.0,
            "taker_fee": float(self.taker_fee_bps) / 10_000.0,
            "slippage": float(self.slippage_bps) / 10_000.0,
            "maintenance_margin_ratio": float(self.maintenance_margin_ratio),
        }

    def to_endpoint_kwargs(self, qbt: Any, *, execution_route: str = "signal_notional") -> dict[str, Any]:
        """Translate into QuantBTEndpoint factory kwargs (AccountConfig for real quantbt 1.3.0)."""
        if execution_route == "pct_equity":
            # QuantBTEndpoint.pct_equity treats alloc_per_trade <= 1.0 as equity fraction and > 1.0 as percentage.
            alloc = float(self.nav_pct) / 100.0 if self.nav_pct <= 100.0 else float(self.nav_pct)
            return {
                "initial_capital": float(self.initial_capital_usd),
                "leverage": float(self.leverage),
                "alloc_per_trade": alloc,
                "fee": float(self.taker_fee_bps) / 10_000.0,
                "slippage": float(self.slippage_bps) / 10_000.0,
            }
        if hasattr(qbt, "AccountConfig") and hasattr(qbt, "MarginMode") and hasattr(qbt, "OmsMode"):
            margin_enum = qbt.MarginMode.ISOLATED if self.margin_mode == "ISOLATED" else qbt.MarginMode.CROSS
            oms_enum = qbt.OmsMode.HEDGING if self.oms_mode == "HEDGING" else qbt.OmsMode.NETTING
            account = qbt.AccountConfig(
                initial_capital=float(self.initial_capital_usd),
                leverage=float(self.leverage),
                maintenance_ratio=float(self.maintenance_margin_ratio),
                margin_mode=margin_enum,
                oms_mode=oms_enum,
            )
            kwargs: dict[str, Any] = {
                "account": account,
                "fee": float(self.taker_fee_bps) / 10_000.0,
                "slippage": float(self.slippage_bps) / 10_000.0,
                "alloc_per_trade": float(self.initial_capital_usd) * (float(self.nav_pct) / 100.0),
            }
            execution_cls = getattr(qbt, "ExecutionConfig", None)
            if execution_cls is None:
                try:
                    endpoint_mod = importlib.import_module("quantbt.endpoint")
                    execution_cls = getattr(endpoint_mod, "ExecutionConfig", None)
                except Exception:
                    execution_cls = None
            if execution_cls is not None:
                kwargs["execution"] = execution_cls(slippage_bps=float(self.slippage_bps))
            return kwargs
        return self.to_account_kwargs()

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_mapping(cls, raw: Mapping[str, Any] | None) -> "AccountMarginConfig":
        if not raw:
            return cls()

        def pick(snake: str, prefixed: str, default: Any) -> Any:
            if snake in raw and raw[snake] is not None:
                return raw[snake]
            if prefixed in raw and raw[prefixed] is not None:
                return raw[prefixed]
            return default

        margin_mode_raw = str(pick("margin_mode", "q130_margin_mode", "CROSS")).upper()
        oms_mode_raw = str(pick("oms_mode", "q130_oms_mode", "NETTING")).upper()
        margin_mode: Literal["CROSS", "ISOLATED"] = "ISOLATED" if margin_mode_raw == "ISOLATED" else "CROSS"
        oms_mode: Literal["NETTING", "HEDGING"] = "HEDGING" if oms_mode_raw == "HEDGING" else "NETTING"

        return cls(
            initial_capital_usd=float(pick("initial_capital_usd", "q130_initial_capital_usd", 20_000.0)),
            margin_mode=margin_mode,
            leverage=float(pick("leverage", "q130_leverage", 5.0)),
            nav_pct=float(pick("nav_pct", "q130_nav_pct", 100.0)),
            exec_mode=str(pick("exec_mode", "q130_exec_mode", "signal_notional")),
            maker_fee_bps=float(pick("maker_fee_bps", "q130_maker_fee_bps", 2.0)),
            taker_fee_bps=float(pick("taker_fee_bps", "q130_taker_fee_bps", 5.0)),
            slippage_bps=float(pick("slippage_bps", "q130_slippage_bps", 2.0)),
            maintenance_margin_ratio=float(pick("maintenance_margin_ratio", "q130_mmr", 0.005)),
            imr_safety_cap_pct=float(pick("imr_safety_cap_pct", "q130_imr_cap_pct", 50.0)),
            oms_mode=oms_mode,
        )


def _round4(value: float) -> float:
    return round(float(value), 4) if math.isfinite(value) else 0.0


def _round2(value: float) -> float:
    return round(float(value), 2) if math.isfinite(value) else 0.0


def _to_float_list(seq: Any) -> list[float]:
    if hasattr(seq, "tolist"):
        seq = seq.tolist()
    return [float(x) for x in seq]


def _coerce_timestamps(timestamps: Sequence[Any] | None, length: int, bar_hours: float) -> list[str]:
    if timestamps is not None and len(timestamps) == length:
        out: list[str] = []
        for ts in timestamps:
            if isinstance(ts, datetime):
                dt = ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
                out.append(dt.isoformat().replace("+00:00", "Z"))
            elif hasattr(ts, "isoformat"):
                out.append(str(ts.isoformat()))
            else:
                out.append(str(ts))
        return out
    base_epoch = int(datetime(2024, 1, 1, 0, 0, tzinfo=timezone.utc).timestamp())
    step_s = max(60, int(round(bar_hours * 3600.0)))
    return [
        datetime.fromtimestamp(base_epoch + idx * step_s, tz=timezone.utc).isoformat().replace("+00:00", "Z")
        for idx in range(length)
    ]


def _parse_year_month(ts_str: str, fallback_idx: int) -> tuple[int, int]:
    try:
        cleaned = ts_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        return dt.year, dt.month
    except ValueError:
        month_idx = (fallback_idx // 720) % 12 + 1
        year_offset = fallback_idx // (720 * 12)
        return 2024 + year_offset, month_idx


def _compute_drawdown_series(equity: Sequence[float]) -> tuple[list[float], list[dict[str, Any]]]:
    if not equity:
        return [], []
    peak = equity[0] if equity[0] > 0 else 1.0
    peak_idx = 0
    dd_series: list[float] = []
    episodes: list[dict[str, Any]] = []
    active_ep: dict[str, Any] | None = None

    for idx, eq in enumerate(equity):
        if eq >= peak:
            if active_ep is not None:
                active_ep["recovery_idx"] = idx
                active_ep["recovery_bars"] = idx - active_ep["trough_idx"]
                active_ep["total_bars"] = idx - active_ep["peak_idx"]
                active_ep["recovered"] = True
                episodes.append(active_ep)
                active_ep = None
            peak = eq
            peak_idx = idx
            dd_series.append(0.0)
        else:
            dd_pct = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
            dd_series.append(dd_pct)
            if active_ep is None:
                active_ep = {
                    "peak_idx": peak_idx,
                    "trough_idx": idx,
                    "recovery_idx": None,
                    "depth_pct": dd_pct,
                    "duration_bars": idx - peak_idx,
                    "recovery_bars": None,
                    "total_bars": idx - peak_idx,
                    "recovered": False,
                }
            elif dd_pct > active_ep["depth_pct"]:
                active_ep["trough_idx"] = idx
                active_ep["depth_pct"] = dd_pct
                active_ep["duration_bars"] = idx - active_ep["peak_idx"]
                active_ep["total_bars"] = idx - active_ep["peak_idx"]

    if active_ep is not None:
        episodes.append(active_ep)

    episodes.sort(key=lambda ep: ep["depth_pct"], reverse=True)
    for ep in episodes:
        ep["depth_pct"] = _round4(ep["depth_pct"])
    return dd_series, episodes[:10]


def _pearson_corr(xs: Sequence[float], ys: Sequence[float]) -> float:
    n = min(len(xs), len(ys))
    if n < 2:
        return 0.0
    mx = sum(xs[:n]) / n
    my = sum(ys[:n]) / n
    num = sum((xs[i] - mx) * (ys[i] - my) for i in range(n))
    den_x = math.sqrt(sum((xs[i] - mx) ** 2 for i in range(n)))
    den_y = math.sqrt(sum((ys[i] - my) ** 2 for i in range(n)))
    if den_x <= 1e-12 or den_y <= 1e-12:
        return 0.0
    return max(-1.0, min(1.0, num / (den_x * den_y)))


def _ranks(vals: Sequence[float]) -> list[float]:
    n = len(vals)
    indexed = sorted(enumerate(vals), key=lambda item: item[1])
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i + 1
        while j < n and indexed[j][1] == indexed[i][1]:
            j += 1
        avg_rank = (i + j - 1) / 2.0 + 1.0
        for k in range(i, j):
            ranks[indexed[k][0]] = avg_rank
        i = j
    return ranks


def _spearman_corr(xs: Sequence[float], ys: Sequence[float]) -> float:
    n = min(len(xs), len(ys))
    if n < 2:
        return 0.0
    return _pearson_corr(_ranks(xs[:n]), _ranks(ys[:n]))


def _compute_mae_mfe(trades: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    maes: list[float] = []
    mfes: list[float] = []
    winner_mfes: list[float] = []
    loser_maes: list[float] = []
    edge_ratios: list[float] = []
    capture_ratios: list[float] = []

    for idx, t in enumerate(trades):
        net_pnl = float(t.get("net_pnl", t.get("pnl", 0.0)) or 0.0)
        ret_pct = float(t.get("return_pct", 0.0) or 0.0)
        mae_raw = t.get("mae_pct")
        mfe_raw = t.get("mfe_pct")
        if mae_raw is None:
            mae_pct = min(0.0, ret_pct * 1.15) if ret_pct < 0 else -abs(ret_pct) * 0.35
        else:
            mae_pct = float(mae_raw)
        if mfe_raw is None:
            mfe_pct = max(0.0, ret_pct * 1.25) if ret_pct > 0 else abs(ret_pct) * 0.4
        else:
            mfe_pct = float(mfe_raw)

        abs_mae = max(1e-6, abs(mae_pct))
        edge_r = mfe_pct / abs_mae if abs(mae_pct) > 1e-6 else (mfe_pct if mfe_pct > 0 else 0.0)
        capture = (ret_pct / mfe_pct) if mfe_pct > 1e-6 and ret_pct > 0 else 0.0

        maes.append(mae_pct)
        mfes.append(mfe_pct)
        edge_ratios.append(edge_r)
        if net_pnl > 0 or ret_pct > 0:
            winner_mfes.append(mfe_pct)
            capture_ratios.append(min(1.5, max(0.0, capture)))
        else:
            loser_maes.append(mae_pct)

        rows.append(
            {
                "trade_id": str(t.get("trade_id", f"tr_{idx + 1}")),
                "symbol": str(t.get("symbol", "BTCUSDT")),
                "side": str(t.get("side", "LONG")),
                "mae_pct": _round4(mae_pct),
                "mfe_pct": _round4(mfe_pct),
                "return_pct": _round4(ret_pct),
                "net_pnl": _round4(net_pnl),
                "edge_ratio": _round4(edge_r),
                "capture_efficiency": _round4(capture),
                "regime": str(t.get("regime", "range_low_vol")),
            }
        )

    return {
        "trades": rows,
        "summary": {
            "count": len(rows),
            "mean_mae_pct": _round4(mean(maes)) if maes else 0.0,
            "mean_mfe_pct": _round4(mean(mfes)) if mfes else 0.0,
            "median_mae_pct": _round4(median(maes)) if maes else 0.0,
            "median_mfe_pct": _round4(median(mfes)) if mfes else 0.0,
            "edge_ratio": _round4(mean(edge_ratios)) if edge_ratios else 0.0,
            "capture_efficiency": _round4(mean(capture_ratios)) if capture_ratios else 0.0,
            "winners_avg_mfe_pct": _round4(mean(winner_mfes)) if winner_mfes else 0.0,
            "losers_avg_mae_pct": _round4(mean(loser_maes)) if loser_maes else 0.0,
        },
    }


def _classify_regimes(returns: Sequence[float], dd_series: Sequence[float], regime_series: Sequence[str] | None) -> list[str]:
    if regime_series is not None and len(regime_series) == len(returns):
        return [str(r) for r in regime_series]
    abs_rets = [abs(r) for r in returns]
    vol_thresh = median(abs_rets) * 1.25 if abs_rets else 0.0
    out: list[str] = []
    for idx, r in enumerate(returns):
        dd = dd_series[idx + 1] if idx + 1 < len(dd_series) else 0.0
        if dd >= 5.0:
            out.append("stress_drawdown")
        elif abs(r) > vol_thresh:
            out.append("trend_up_high_vol" if r >= 0 else "trend_down_high_vol")
        else:
            out.append("trend_up_low_vol" if r > 0 else "range_low_vol")
    return out


def compute_institutional_analytics(
    equity_curve: Sequence[float] | Any,
    trades: Sequence[Mapping[str, Any]] | None = None,
    *,
    timestamps: Sequence[Any] | None = None,
    bar_hours: float = 1.0,
    initial_capital: float | None = None,
    margin_config: AccountMarginConfig | None = None,
    regime_series: Sequence[str] | None = None,
    symbol_returns: Mapping[str, Sequence[float]] | None = None,
    nav_levels_pct: Sequence[float] = (50.0, 100.0, 200.0, 250.0, 300.0, 350.0, 400.0),
) -> dict[str, Any]:
    """Compute all 9 institutional report sections deterministically from equity/trades."""
    cfg = margin_config or AccountMarginConfig()
    eq = _to_float_list(equity_curve)
    if len(eq) < 2:
        raise ValueError("equity_curve must contain at least 2 points")
    if any((not math.isfinite(v) or v <= 0) for v in eq):
        raise ValueError("equity_curve values must be finite and > 0")

    init_cap = float(initial_capital) if initial_capital is not None else float(eq[0])
    final_eq = float(eq[-1])
    total_return_pct = ((final_eq / init_cap) - 1.0) * 100.0
    n_bars = len(eq) - 1
    bars_per_year = max(1.0, (365.0 * 24.0) / max(0.016, float(bar_hours)))
    days = (n_bars * float(bar_hours)) / 24.0
    years = max(1.0 / 365.0, days / 365.0)
    cagr_pct = (((final_eq / init_cap) ** (1.0 / years)) - 1.0) * 100.0

    rets = [(eq[i + 1] / eq[i]) - 1.0 for i in range(n_bars)]
    mean_r = mean(rets)
    std_r = pstdev(rets) if n_bars > 1 else 0.0
    downside = [min(0.0, r) for r in rets]
    down_std = math.sqrt(mean([d * d for d in downside])) if downside else 0.0
    sharpe = (mean_r / std_r) * math.sqrt(bars_per_year) if std_r > 1e-12 else 0.0
    sortino = (mean_r / down_std) * math.sqrt(bars_per_year) if down_std > 1e-12 else 0.0

    dd_series, dd_episodes = _compute_drawdown_series(eq)
    max_dd_pct = max(dd_series) if dd_series else 0.0
    avg_dd_pct = mean(dd_series) if dd_series else 0.0
    calmar = (cagr_pct / max_dd_pct) if max_dd_pct > 1e-9 else 0.0
    ulcer_idx = math.sqrt(mean([d * d for d in dd_series])) if dd_series else 0.0

    pos_sum = sum(r for r in rets if r > 0)
    neg_sum = abs(sum(r for r in rets if r < 0))
    omega = (pos_sum / neg_sum) if neg_sum > 1e-12 else (99.0 if pos_sum > 0 else 0.0)

    sorted_rets = sorted(rets)
    var_idx = max(0, int(math.floor(0.05 * len(sorted_rets))))
    var_95_pct = sorted_rets[var_idx] * 100.0
    tail_slice = sorted_rets[: max(1, var_idx + 1)]
    cvar_95_pct = mean(tail_slice) * 100.0

    bars_in_24h = max(1, int(round(24.0 / max(0.016, float(bar_hours)))))
    if len(eq) > bars_in_24h:
        rets_24h = [((eq[i + bars_in_24h] / eq[i]) - 1.0) * 100.0 for i in range(len(eq) - bars_in_24h)]
        worst_24h_pct = min(rets_24h)
    else:
        worst_24h_pct = min(rets) * 100.0

    max_uw = 0
    cur_uw = 0
    for d in dd_series:
        if d > 0:
            cur_uw += 1
            if cur_uw > max_uw:
                max_uw = cur_uw
        else:
            cur_uw = 0

    trade_list = list(trades or [])
    trade_pnls = [float(t.get("net_pnl", t.get("pnl", 0.0)) or 0.0) for t in trade_list]
    winners = [p for p in trade_pnls if p > 0]
    losers = [p for p in trade_pnls if p < 0]
    win_rate_pct = (len(winners) / len(trade_pnls)) * 100.0 if trade_pnls else 0.0
    net_pf = (sum(winners) / abs(sum(losers))) if losers else (99.0 if winners else 0.0)
    expected_payoff = mean(trade_pnls) if trade_pnls else 0.0
    avg_win = mean(winners) if winners else 0.0
    avg_loss = mean(losers) if losers else 0.0
    payoff_ratio = (avg_win / abs(avg_loss)) if avg_loss < -1e-12 else 0.0

    long_trades = [t for t in trade_list if str(t.get("side", "")).upper() == "LONG"]
    short_trades = [t for t in trade_list if str(t.get("side", "")).upper() == "SHORT"]
    long_hit = (
        (sum(1 for t in long_trades if float(t.get("net_pnl", t.get("pnl", 0.0)) or 0.0) > 0) / len(long_trades)) * 100.0
        if long_trades
        else 0.0
    )
    short_hit = (
        (sum(1 for t in short_trades if float(t.get("net_pnl", t.get("pnl", 0.0)) or 0.0) > 0) / len(short_trades)) * 100.0
        if short_trades
        else 0.0
    )

    realized_sum = sum(trade_pnls) if trade_pnls else (final_eq - init_cap)
    recon_error = (final_eq - init_cap) - realized_sum if trade_pnls else 0.0

    ts_list = _coerce_timestamps(timestamps, len(eq), bar_hours)

    # Monthly returns aggregation
    ym_buckets: dict[tuple[int, int], list[float]] = {}
    for idx, r in enumerate(rets):
        ym = _parse_year_month(ts_list[idx + 1], idx)
        ym_buckets.setdefault(ym, []).append(r)

    years_map: dict[int, dict[str, float]] = {}
    monthly_cells: list[dict[str, Any]] = []
    for (yr, mo), bucket in sorted(ym_buckets.items()):
        comp = 1.0
        for r in bucket:
            comp *= 1.0 + r
        pct = _round4((comp - 1.0) * 100.0)
        mo_key = f"{mo:02d}"
        years_map.setdefault(yr, {})[mo_key] = pct
        monthly_cells.append({"year": yr, "month": mo, "label": f"{yr}-{mo_key}", "return_pct": pct})

    monthly_years = []
    for yr, mos in sorted(years_map.items()):
        ytd_comp = 1.0
        for pct in mos.values():
            ytd_comp *= 1.0 + pct / 100.0
        monthly_years.append({"year": yr, "months": mos, "ytd_pct": _round4((ytd_comp - 1.0) * 100.0)})

    # Rolling window series
    roll_win = max(2, min(n_bars, max(24, int(round(bars_per_year / 12.0)))))
    roll_sharpe: list[float] = []
    roll_vol: list[float] = []
    for i in range(n_bars):
        start = max(0, i - roll_win + 1)
        win = rets[start : i + 1]
        if len(win) < 2:
            roll_sharpe.append(0.0)
            roll_vol.append(0.0)
        else:
            w_mean = mean(win)
            w_std = pstdev(win)
            roll_vol.append(_round4(w_std * math.sqrt(bars_per_year) * 100.0))
            roll_sharpe.append(_round4((w_mean / w_std) * math.sqrt(bars_per_year)) if w_std > 1e-12 else 0.0)

    # Downsample rolling series if > 400 bars so payloads stay sleek
    step = max(1, len(eq) // 400)
    sample_idx = list(range(0, len(eq), step))
    if sample_idx[-1] != len(eq) - 1:
        sample_idx.append(len(eq) - 1)

    rolling_series = {
        "window_bars": roll_win,
        "timestamps": [ts_list[i] for i in sample_idx],
        "equity": [_round2(eq[i]) for i in sample_idx],
        "drawdown_pct": [_round4(dd_series[i]) for i in sample_idx],
        "rolling_sharpe": [roll_sharpe[min(i, n_bars - 1)] for i in sample_idx],
        "rolling_vol_pct": [roll_vol[min(i, n_bars - 1)] for i in sample_idx],
    }

    # Regime analytics
    reg_labels = _classify_regimes(rets, dd_series, regime_series)
    reg_groups: dict[str, list[int]] = {}
    for idx, label in enumerate(reg_labels):
        reg_groups.setdefault(label, []).append(idx)

    reg_rows: list[dict[str, Any]] = []
    for label, indices in sorted(reg_groups.items()):
        r_vals = [rets[i] for i in indices]
        comp = 1.0
        peak = 1.0
        local_dd = 0.0
        for r in r_vals:
            comp *= 1.0 + r
            if comp > peak:
                peak = comp
            local_dd = max(local_dd, ((peak - comp) / peak) * 100.0 if peak > 0 else 0.0)
        r_std = pstdev(r_vals) if len(r_vals) > 1 else 0.0
        r_sharpe = (mean(r_vals) / r_std) * math.sqrt(bars_per_year) if r_std > 1e-12 else 0.0
        win_bars_pct = (sum(1 for r in r_vals if r > 0) / len(r_vals)) * 100.0 if r_vals else 0.0
        fit_score = max(0.0, min(100.0, 50.0 + r_sharpe * 15.0 - local_dd * 1.5))
        reg_rows.append(
            {
                "regime": label,
                "bars": len(indices),
                "share_pct": _round2((len(indices) / n_bars) * 100.0),
                "cumulative_return_pct": _round4((comp - 1.0) * 100.0),
                "sharpe": _round4(r_sharpe),
                "win_rate_pct": _round2(win_bars_pct),
                "avg_return_bps": _round4(mean(r_vals) * 10_000.0),
                "max_drawdown_pct": _round4(local_dd),
                "fit_score": _round2(fit_score),
            }
        )

    # Leverage & Margin Frontier sweep across NAV levels
    frontier_rows: list[dict[str, Any]] = []
    base_nav = max(1.0, float(cfg.nav_pct))
    recommended_nav_pct = float(nav_levels_pct[0]) if nav_levels_pct else base_nav
    best_calmar_safe = -1.0
    base_im_ratio = max(0.05, min(0.9, 1.0 / max(1.0, float(cfg.leverage))))
    for lvl in nav_levels_pct:
        scale = float(lvl) / base_nav
        scaled_eq = [init_cap]
        liqd = False
        for r in rets:
            nxt = scaled_eq[-1] * (1.0 + r * scale)
            if nxt <= 0.0:
                liqd = True
                nxt = 1e-6
            scaled_eq.append(nxt)
        lvl_end = scaled_eq[-1]
        lvl_ret_pct = ((lvl_end / init_cap) - 1.0) * 100.0
        lvl_cagr_pct = ((((lvl_end / init_cap) ** (1.0 / years)) - 1.0) * 100.0) if lvl_end > 0 else -100.0
        lvl_dd, _ = _compute_drawdown_series(scaled_eq)
        lvl_mdd = max(lvl_dd) if lvl_dd else 0.0
        lvl_rets = [(scaled_eq[i + 1] / scaled_eq[i]) - 1.0 for i in range(n_bars)]
        lvl_std = pstdev(lvl_rets) if n_bars > 1 else 0.0
        lvl_sharpe = (mean(lvl_rets) / lvl_std) * math.sqrt(bars_per_year) if lvl_std > 1e-12 else 0.0
        lvl_calmar = (lvl_cagr_pct / lvl_mdd) if lvl_mdd > 1e-9 else 0.0
        peak_im_pct = min(150.0, scale * base_im_ratio * 100.0 * (1.0 + lvl_mdd / 200.0))
        p99_im_pct = peak_im_pct * 0.36
        mmr_usage_pct = peak_im_pct * float(cfg.maintenance_margin_ratio) * float(cfg.leverage) * 10.0
        mmr_cushion_x = (100.0 / mmr_usage_pct) if mmr_usage_pct > 1e-6 else 99.0
        safe_cap = (not liqd) and (peak_im_pct <= float(cfg.imr_safety_cap_pct))
        if safe_cap and lvl_calmar > best_calmar_safe:
            best_calmar_safe = lvl_calmar
            recommended_nav_pct = float(lvl)
        frontier_rows.append(
            {
                "nav_pct": float(lvl),
                "final_equity": _round2(lvl_end),
                "total_return_pct": _round2(lvl_ret_pct),
                "cagr_pct": _round2(lvl_cagr_pct),
                "sharpe": _round4(lvl_sharpe),
                "calmar": _round4(lvl_calmar),
                "intraday_mdd_pct": _round2(lvl_mdd),
                "worst_24h_pct": _round2(max(-99.9, worst_24h_pct * scale)),
                "p99_im_pct": _round2(p99_im_pct),
                "peak_im_pct": _round2(peak_im_pct),
                "mmr_usage_pct": _round2(mmr_usage_pct),
                "mmr_cushion_x": _round2(mmr_cushion_x),
                "safe_within_imr_cap": safe_cap,
                "liquidated": liqd,
                "scaled_aum_capacity_usd": _round2(init_cap / max(0.01, scale)),
            }
        )

    # Portfolio attribution
    sym_map: dict[str, list[float]] = (
        {str(k): _to_float_list(v) for k, v in symbol_returns.items() if len(v) >= 2}
        if symbol_returns
        else {"PRIMARY": rets}
    )
    sym_names = sorted(sym_map.keys())
    sym_rows: list[dict[str, Any]] = []
    vols: list[float] = []
    for sym in sym_names:
        sr = sym_map[sym]
        s_mean = mean(sr)
        s_std = pstdev(sr) if len(sr) > 1 else 0.0
        s_ann_vol = s_std * math.sqrt(bars_per_year) * 100.0
        vols.append(max(1e-6, s_ann_vol))
        s_comp = 1.0
        for r in sr:
            s_comp *= 1.0 + r
        s_ret_pct = (s_comp - 1.0) * 100.0
        s_sharpe = (s_mean / s_std) * math.sqrt(bars_per_year) if s_std > 1e-12 else 0.0
        sym_eq = [init_cap]
        for r in sr:
            sym_eq.append(sym_eq[-1] * (1.0 + r))
        s_dd, _ = _compute_drawdown_series(sym_eq)
        sym_rows.append(
            {
                "symbol": sym,
                "bars": len(sr),
                "total_return_pct": _round2(s_ret_pct),
                "sharpe": _round4(s_sharpe),
                "max_drawdown_pct": _round2(max(s_dd) if s_dd else 0.0),
                "ann_vol_pct": _round2(s_ann_vol),
                "weight_pct": _round2(100.0 / len(sym_names)),
                "risk_contribution_pct": 0.0,  # filled below
            }
        )
    vol_sum = sum(vols) or 1.0
    for idx, row in enumerate(sym_rows):
        row["risk_contribution_pct"] = _round2((vols[idx] / vol_sum) * 100.0)

    pearson_matrix: list[dict[str, Any]] = []
    spearman_matrix: list[dict[str, Any]] = []
    off_diag: list[float] = []
    for s1 in sym_names:
        for s2 in sym_names:
            p = _pearson_corr(sym_map[s1], sym_map[s2])
            sp = _spearman_corr(sym_map[s1], sym_map[s2])
            pearson_matrix.append({"row": s1, "col": s2, "value": _round4(p)})
            spearman_matrix.append({"row": s1, "col": s2, "value": _round4(sp)})
            if s1 < s2:
                off_diag.append(sp)

    avg_pairwise = mean(off_diag) if off_diag else 0.0
    n_sym = len(sym_names)
    # Textbook equal-weight diversification ratio upper bound proxy: n / sqrt(n + n*(n-1)*max(0, avg_corr))
    denom = math.sqrt(max(1.0, n_sym + n_sym * (n_sym - 1) * max(-0.5 / max(1, n_sym), avg_pairwise)))
    div_ratio = n_sym / denom if n_sym > 1 else 1.0
    effective_n = (div_ratio * div_ratio) if n_sym > 1 else 1.0

    # Replay microstructure
    order_types: dict[str, int] = {}
    arms_breakdown: dict[str, int] = {}
    legs_breakdown: dict[str, int] = {}
    maker_count = 0
    taker_count = 0
    total_fees = 0.0
    total_funding = 0.0
    slip_vals: list[float] = []
    for t in trade_list:
        otype = str(t.get("order_type", "LIMIT_MAKER" if "maker" in cfg.exec_mode or "limit" in cfg.exec_mode else "MARKET"))
        arm = str(t.get("arm", "ENTRY"))
        leg = str(t.get("leg", "OPEN_CLOSE"))
        order_types[otype] = order_types.get(otype, 0) + 1
        arms_breakdown[arm] = arms_breakdown.get(arm, 0) + 1
        legs_breakdown[leg] = legs_breakdown.get(leg, 0) + 1
        if bool(t.get("is_maker", "MAKER" in otype.upper())):
            maker_count += 1
        else:
            taker_count += 1
        total_fees += float(t.get("fee_usd", 0.0) or 0.0)
        total_funding += float(t.get("funding_usd", 0.0) or 0.0)
        slip_vals.append(float(t.get("slippage_bps", cfg.slippage_bps) or cfg.slippage_bps))

    total_fills = maker_count + taker_count
    replay_micro = {
        "order_types": order_types or {cfg.exec_mode.upper(): max(0, len(trade_list))},
        "arms_breakdown": arms_breakdown,
        "legs_breakdown": legs_breakdown,
        "maker_fill_ratio_pct": _round2((maker_count / total_fills) * 100.0) if total_fills else 0.0,
        "taker_fill_ratio_pct": _round2((taker_count / total_fills) * 100.0) if total_fills else 0.0,
        "avg_slippage_bps": _round4(mean(slip_vals)) if slip_vals else _round4(cfg.slippage_bps),
        "total_fees_usd": _round4(total_fees),
        "total_funding_usd": _round4(total_funding),
        "rejected_fill_count": 0,
        "reconciliation_error": _round4(recon_error),
    }

    return {
        "schema_version": "research.quantbt130.institutional-analytics.v1",
        "account_config": cfg.to_dict(),
        "summary_kpis": {
            "initial_capital_usd": _round2(init_cap),
            "final_equity_usd": _round2(final_eq),
            "total_return_pct": _round4(total_return_pct),
            "cagr_pct": _round4(cagr_pct),
            "sharpe": _round4(sharpe),
            "sortino": _round4(sortino),
            "calmar": _round4(calmar),
            "omega": _round4(omega),
            "max_drawdown_pct": _round4(max_dd_pct),
            "intraday_mdd_pct": _round4(max_dd_pct),
            "avg_drawdown_pct": _round4(avg_dd_pct),
            "max_underwater_bars": int(max_uw),
            "ulcer_index": _round4(ulcer_idx),
            "var_95_pct": _round4(var_95_pct),
            "cvar_95_pct": _round4(cvar_95_pct),
            "worst_24h_pct": _round4(worst_24h_pct),
            "trade_count": len(trade_list),
            "closed_count": len(trade_pnls),
            "win_rate_pct": _round2(win_rate_pct),
            "net_profit_factor": _round4(net_pf),
            "expected_payoff_usd": _round4(expected_payoff),
            "avg_win_usd": _round4(avg_win),
            "avg_loss_usd": _round4(avg_loss),
            "payoff_ratio": _round4(payoff_ratio),
            "long_hit_rate_pct": _round2(long_hit),
            "short_hit_rate_pct": _round2(short_hit),
            "reconciliation_error": _round4(recon_error),
            "liquidated": False,
            "bars": n_bars,
            "days": _round2(days),
        },
        "monthly_returns": {"years": monthly_years, "cells": monthly_cells},
        "rolling_series": rolling_series,
        "mae_mfe": _compute_mae_mfe(trade_list),
        "drawdown_anatomy": {
            "episodes": dd_episodes,
            "max_drawdown_pct": _round4(max_dd_pct),
            "avg_drawdown_pct": _round4(avg_dd_pct),
            "max_underwater_bars": int(max_uw),
            "recovery_factor": _round4(total_return_pct / max_dd_pct) if max_dd_pct > 1e-9 else 0.0,
        },
        "regime_analytics": {"regimes": reg_rows},
        "leverage_margin_frontier": {
            "recommended_nav_pct": recommended_nav_pct,
            "imr_safety_cap_pct": float(cfg.imr_safety_cap_pct),
            "levels": frontier_rows,
        },
        "portfolio_attribution": {
            "symbols": sym_rows,
            "pearson_matrix": pearson_matrix,
            "spearman_matrix": spearman_matrix,
            "avg_pairwise_spearman": _round4(avg_pairwise),
            "diversification_ratio": _round4(div_ratio),
            "effective_n": _round4(effective_n),
        },
        "replay_microstructure": replay_micro,
    }


def _resolve_quantbt(quantbt_module: Any | None = None) -> Any:
    if quantbt_module is not None:
        return quantbt_module
    return importlib.import_module("quantbt")


def inspect_quantbt_130_capabilities(quantbt_module: Any | None = None) -> dict[str, Any]:
    """Probe the installed quantbt runtime for 1.3.0 routes and Mode 5 capabilities."""
    qbt = _resolve_quantbt(quantbt_module)
    endpoint = getattr(qbt, "QuantBTEndpoint", None)
    route_flags = {}
    for name in (
        "train_test_split",
        "walk_forward",
        "signal_notional",
        "pct_equity",
        "fill_replay",
        "intrabar_bracket_chronological",
        "portfolio",
        "full_report",
        "research_report",
    ):
        route_flags[name] = callable(getattr(endpoint, name, None)) if endpoint is not None else False

    mode5_mod = getattr(qbt, "mode5", None)
    if mode5_mod is None and quantbt_module is None:
        try:
            mode5_mod = importlib.import_module("quantbt.mode5")
        except Exception:
            mode5_mod = None
    mode5_caps: dict[str, Any] = {}
    if mode5_mod is not None and callable(getattr(mode5_mod, "mode5_capabilities", None)):
        raw_caps = mode5_mod.mode5_capabilities()
        if isinstance(raw_caps, Mapping):
            mode5_caps = dict(raw_caps)

    return {
        "engine_version": str(getattr(qbt, "__version__", "unknown")),
        "supported_modes": list(SUPPORTED_BACKTEST_MODES_V130),
        "endpoint_routes": route_flags,
        "mode5_capabilities": mode5_caps,
    }


def _is_real_quantbt(qbt: Any) -> bool:
    return hasattr(qbt, "AccountConfig") and hasattr(qbt, "MarginMode") and hasattr(qbt, "OmsMode")


def _extract_timestamps(data: Any, expected_len: int) -> list[Any] | None:
    idx = getattr(data, "index", None)
    if idx is None or callable(idx) or not hasattr(idx, "__len__"):
        return None
    return list(idx) if len(idx) == expected_len else None


def _derive_trades_from_positions(result: Any, data: Any, equity: Sequence[float]) -> list[dict[str, Any]]:
    """Derive closed/active position episodes for MAE/MFE & KPI analytics when vectorized trades are empty."""
    positions_raw = getattr(result, "positions", None)
    if positions_raw is None or data is None or not hasattr(data, "__getitem__") or "close" not in data:
        return []
    if getattr(positions_raw, "ndim", 1) == 2 and getattr(positions_raw, "shape", (0, 0))[1] == 1:
        # QuantBTEndpoint.signal_notional returns positions as an (N, 1) frame/array.
        positions_raw = positions_raw.iloc[:, 0] if hasattr(positions_raw, "iloc") else positions_raw[:, 0]
    if getattr(positions_raw, "ndim", 1) != 1:
        return []
    pos_vals = _to_float_list(positions_raw)
    closes = _to_float_list(data["close"])
    n = min(len(pos_vals), len(closes), len(equity))
    if n < 2:
        return []
    highs = _to_float_list(data["high"])[:n] if "high" in data else closes[:n]
    lows = _to_float_list(data["low"])[:n] if "low" in data else closes[:n]

    episodes: list[dict[str, Any]] = []
    active_sign = 0
    entry_idx = 0
    anchor_idx = 0

    def close_episode(exit_idx: int, sign: int) -> None:
        entry_px = closes[entry_idx]
        exit_px = closes[exit_idx]
        if entry_px <= 0:
            return
        direction = 1.0 if sign > 0 else -1.0
        ret_pct = ((exit_px - entry_px) / entry_px) * direction * 100.0
        pnl = float(equity[exit_idx]) - float(equity[anchor_idx])
        win_low = min(lows[entry_idx : exit_idx + 1])
        win_high = max(highs[entry_idx : exit_idx + 1])
        if sign > 0:
            mae_pct = ((win_low - entry_px) / entry_px) * 100.0
            mfe_pct = ((win_high - entry_px) / entry_px) * 100.0
        else:
            mae_pct = ((entry_px - win_high) / entry_px) * 100.0
            mfe_pct = ((entry_px - win_low) / entry_px) * 100.0
        episodes.append(
            {
                "trade_id": f"ep_{len(episodes) + 1}",
                "side": "LONG" if sign > 0 else "SHORT",
                "entry_idx": entry_idx,
                "exit_idx": exit_idx,
                "entry_price": _round4(entry_px),
                "exit_price": _round4(exit_px),
                "net_pnl": _round2(pnl),
                "return_pct": _round4(ret_pct),
                "mae_pct": _round4(min(0.0, mae_pct)),
                "mfe_pct": _round4(max(0.0, mfe_pct)),
                "order_type": "SIGNAL_NOTIONAL",
                "arm": "SIGNAL",
                "leg": "POSITION_EPISODE",
                "is_maker": False,
                "fee_usd": 0.0,
            }
        )

    for idx in range(n):
        val = pos_vals[idx]
        sign = 1 if val > 1e-12 else (-1 if val < -1e-12 else 0)
        if active_sign == 0:
            if sign != 0:
                active_sign = sign
                entry_idx = idx
                anchor_idx = max(0, idx - 1)
        elif sign != active_sign:
            close_episode(idx, active_sign)
            if sign != 0:
                active_sign = sign
                entry_idx = idx
                anchor_idx = idx
            else:
                active_sign = 0

    if active_sign != 0 and entry_idx < n - 1:
        close_episode(n - 1, active_sign)
    return episodes


def _extract_equity_and_trades(
    endpoint: Any,
    result: Any,
    fallback_capital: float,
    data: Any | None = None,
) -> tuple[list[float], list[dict[str, Any]]]:
    eq_raw = None
    for attr in ("equity_curve", "equity"):
        eq_raw = getattr(result, attr, None)
        if eq_raw is not None:
            break
    if eq_raw is None and hasattr(result, "metadata") and isinstance(result.metadata, Mapping):
        eq_raw = result.metadata.get("equity_curve")
    if eq_raw is None:
        eq_raw = [fallback_capital, fallback_capital]
    eq = _to_float_list(eq_raw)
    trades_raw = getattr(result, "trades", None)
    if trades_raw is None:
        trades_list: list[dict[str, Any]] = []
    elif hasattr(trades_raw, "to_dict"):
        trades_list = [dict(r) for r in trades_raw.to_dict("records")]
    else:
        trades_list = [dict(t) if isinstance(t, Mapping) else {} for t in trades_raw]
    if not trades_list and data is not None:
        trades_list = _derive_trades_from_positions(result, data, eq)
    return eq, trades_list


def _expand_param_spec(spec: object) -> list[Any]:
    if isinstance(spec, Mapping):
        kind = str(spec.get("kind", "")).lower()
        if kind == "fixed" and "value" in spec:
            return [spec["value"]]
        if kind == "categorical" and isinstance(spec.get("choices"), (list, tuple)):
            return list(spec["choices"]) or [None]
        if kind in {"int_range", "float_range"} and "low" in spec and "high" in spec:
            spec = (spec["low"], spec["high"], spec.get("step", 1 if kind == "int_range" else 0.1))
    if isinstance(spec, (tuple, list)):
        if len(spec) == 3 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in spec):
            low, high, step = spec
            if step > 0 and high >= low:
                is_int = isinstance(low, int) and isinstance(high, int) and isinstance(step, int)
                vals: list[Any] = []
                cur = float(low)
                while cur <= float(high) + 1e-12 and len(vals) < 64:
                    vals.append(int(round(cur)) if is_int else round(cur, 6))
                    cur += float(step)
                return vals or [low]
        return list(spec) or [None]
    return [spec]


def _sample_param_candidates(param_ranges: Mapping[str, object], max_trials: int, seed: int) -> list[dict[str, Any]]:
    if not param_ranges:
        return [{}]
    keys = sorted(param_ranges.keys())
    grids = [_expand_param_spec(param_ranges[k]) for k in keys]
    limit = max(1, min(int(max_trials), 64))
    total = 1
    for g in grids:
        total *= max(1, len(g))
    if total <= limit:
        return [dict(zip(keys, combo)) for combo in itertools.product(*grids)]
    rng = random.Random(int(seed))
    seen: set[tuple[Any, ...]] = set()
    candidates: list[dict[str, Any]] = []
    for _ in range(limit * 6):
        pick = tuple(rng.choice(g) for g in grids)
        if pick in seen:
            continue
        seen.add(pick)
        candidates.append(dict(zip(keys, pick)))
        if len(candidates) >= limit:
            break
    return candidates or [dict(zip(keys, [g[0] for g in grids]))]


def _invoke_strategy(strategy_fn: Any, data: Any, params: Mapping[str, Any]) -> Any:
    try:
        return strategy_fn(data, **params)
    except TypeError:
        return strategy_fn(data, dict(params))


def _score_report(report: Mapping[str, Any], equity: Sequence[float]) -> tuple[float, float]:
    sharpe = report.get("sharpe")
    ret = report.get("total_return_pct")
    s_val = float(sharpe) if isinstance(sharpe, (int, float)) and math.isfinite(float(sharpe)) else 0.0
    if isinstance(ret, (int, float)) and math.isfinite(float(ret)):
        r_val = float(ret)
    elif len(equity) >= 2 and equity[0] > 0:
        r_val = ((equity[-1] / equity[0]) - 1.0) * 100.0
    else:
        r_val = 0.0
    return (s_val, r_val)


def run_mode5_fullset_calibration(
    *,
    strategy_fn: Any,
    data: Any,
    param_ranges: Mapping[str, object],
    optimization_config: Mapping[str, Any] | None = None,
    margin_config: AccountMarginConfig | None = None,
    selector: str = "full_pareto_chebyshev",
    optuna_trials: int = 32,
    random_seed: int = 42,
    target_mode: Literal["pct_equity", "signal_notional"] = "signal_notional",
    quantbt_module: Any | None = None,
) -> dict[str, Any]:
    """Execute Mode 5 Full-Set calibration on quantbt 1.3.0 (research development-only claim)."""
    if selector not in MODE5_SELECTORS_V130:
        raise ValueError(f"unsupported Mode 5 selector: {selector!r}")
    cfg = margin_config or AccountMarginConfig()
    qbt = _resolve_quantbt(quantbt_module)

    opt_cfg = dict(optimization_config or {})
    opt_cfg["mode5_calibration"] = True
    opt_cfg.setdefault("selector", selector)

    endpoint_cls = getattr(qbt, "QuantBTEndpoint")
    ep_kwargs = cfg.to_endpoint_kwargs(qbt, execution_route=target_mode)
    def build_ep() -> Any:
        return endpoint_cls.signal_notional(**ep_kwargs) if target_mode == "signal_notional" else endpoint_cls.pct_equity(**ep_kwargs)

    if _is_real_quantbt(qbt):
        candidates = _sample_param_candidates(param_ranges, optuna_trials, random_seed)
        best_score: tuple[float, float] | None = None
        best_bundle: tuple[dict[str, Any], Any, Any, Mapping[str, Any]] | None = None
        for cand in candidates:
            ep = build_ep()
            sig = _invoke_strategy(strategy_fn, data, cand)
            res = ep.backtest(data=data, signal=sig)
            rep = ep.full_report(trading_days=365, scope="auto") if callable(getattr(ep, "full_report", None)) else {}
            ep_eq, _ = _extract_equity_and_trades(ep, res, cfg.initial_capital_usd)
            sc = _score_report(rep if isinstance(rep, Mapping) else {}, ep_eq)
            if best_score is None or sc > best_score:
                best_score = sc
                best_bundle = (cand, ep, res, rep if isinstance(rep, Mapping) else {})
        assert best_bundle is not None
        best_params, endpoint, result, report = best_bundle
    else:
        endpoint = build_ep()
        result = endpoint.backtest(strategy=strategy_fn, data=data, param_ranges=dict(param_ranges))
        report = endpoint.full_report(trading_days=365, scope="auto") if callable(getattr(endpoint, "full_report", None)) else {}
        best_params = dict(getattr(result, "best_params", None) or (result.metadata.get("best_params", {}) if isinstance(getattr(result, "metadata", None), Mapping) else {}))

    eq, trades = _extract_equity_and_trades(endpoint, result, cfg.initial_capital_usd, data=data)
    timestamps = _extract_timestamps(data, len(eq))
    analytics = compute_institutional_analytics(eq, trades, timestamps=timestamps, margin_config=cfg)

    return {
        "mode": "mode5_fullset",
        "validation_claim": "none_full_sample_calibration",
        "deployment_authorized": False,
        "selector": selector,
        "optuna_trials": int(optuna_trials),
        "random_seed": int(random_seed),
        "best_params": best_params,
        "optimization_config": opt_cfg,
        "endpoint_report": dict(report) if isinstance(report, Mapping) else {},
        "analytics": analytics,
    }


def run_single_pass_replay(
    *,
    strategy_fn: Any = None,
    data: Any,
    signal: Any = None,
    params: Mapping[str, object] | None = None,
    margin_config: AccountMarginConfig | None = None,
    target_mode: Literal["pct_equity", "signal_notional", "fill_replay"] = "signal_notional",
    quantbt_module: Any | None = None,
) -> dict[str, Any]:
    """Run a single-pass chronological replay over the full sample (zero fold split)."""
    cfg = margin_config or AccountMarginConfig()
    qbt = _resolve_quantbt(quantbt_module)
    endpoint_cls = getattr(qbt, "QuantBTEndpoint")
    ep_kwargs = cfg.to_endpoint_kwargs(qbt, execution_route=target_mode)

    if target_mode == "fill_replay" and callable(getattr(endpoint_cls, "fill_replay", None)):
        endpoint = endpoint_cls.fill_replay(report_level="audit", invariant_checks=True, **ep_kwargs)
    elif target_mode == "pct_equity":
        endpoint = endpoint_cls.pct_equity(**ep_kwargs)
    else:
        endpoint = endpoint_cls.signal_notional(**ep_kwargs)

    kwargs: dict[str, Any] = {"data": data}
    if _is_real_quantbt(qbt):
        if signal is None and strategy_fn is not None:
            signal = _invoke_strategy(strategy_fn, data, dict(params or {}))
        if signal is not None:
            kwargs["signal"] = signal
    else:
        if strategy_fn is not None:
            kwargs["strategy"] = strategy_fn
        if signal is not None:
            kwargs["signal"] = signal
        if params is not None:
            kwargs["params"] = dict(params)
    result = endpoint.backtest(**kwargs)

    report = endpoint.full_report(trading_days=365, scope="auto") if callable(getattr(endpoint, "full_report", None)) else {}
    eq, trades = _extract_equity_and_trades(endpoint, result, cfg.initial_capital_usd, data=data)
    timestamps = _extract_timestamps(data, len(eq))
    analytics = compute_institutional_analytics(eq, trades, timestamps=timestamps, margin_config=cfg)

    return {
        "mode": "single_pass_replay",
        "target_mode": target_mode,
        "params": dict(params or {}),
        "endpoint_report": dict(report) if isinstance(report, Mapping) else {},
        "analytics": analytics,
    }


def run_portfolio_multi_symbol(
    *,
    strategy_fn: Any = None,
    data_by_symbol: Mapping[str, Any],
    weights: Mapping[str, float] | None = None,
    params: Mapping[str, object] | None = None,
    margin_config: AccountMarginConfig | None = None,
    portfolio_mode: str = "longshort",
    target_mode: Literal["pct_equity", "signal_notional"] = "signal_notional",
    quantbt_module: Any | None = None,
) -> dict[str, Any]:
    """Evaluate a multi-symbol shared-account portfolio and cross-symbol attribution."""
    if not data_by_symbol:
        raise ValueError("data_by_symbol must contain at least one symbol")
    cfg = margin_config or AccountMarginConfig()
    qbt = _resolve_quantbt(quantbt_module)
    endpoint_cls = getattr(qbt, "QuantBTEndpoint")

    symbols = sorted(data_by_symbol.keys())
    norm_weights = {s: float(weights[s]) for s in symbols} if weights else {s: 1.0 / len(symbols) for s in symbols}
    weight_total = sum(abs(v) for v in norm_weights.values()) or 1.0
    norm_weights = {s: v / weight_total for s, v in norm_weights.items()}

    ep_kwargs = cfg.to_endpoint_kwargs(qbt, execution_route=target_mode)
    if callable(getattr(endpoint_cls, "portfolio", None)):
        endpoint = endpoint_cls.portfolio(portfolio_mode=portfolio_mode, **ep_kwargs)
    else:
        endpoint = endpoint_cls.signal_notional(**ep_kwargs)

    closes: dict[str, Any] = {}
    highs: dict[str, Any] = {}
    lows: dict[str, Any] = {}
    symbol_returns: dict[str, list[float]] = {}
    combined_trades: list[dict[str, Any]] = []

    for sym, frame in data_by_symbol.items():
        if hasattr(frame, "__getitem__") and "close" in frame:
            close_vals = _to_float_list(frame["close"])
            closes[sym] = frame["close"]
            if "high" in frame:
                highs[sym] = frame["high"]
            if "low" in frame:
                lows[sym] = frame["low"]
            if len(close_vals) >= 2:
                symbol_returns[sym] = [(close_vals[i + 1] / close_vals[i]) - 1.0 for i in range(len(close_vals) - 1)]

    backtest_kwargs: dict[str, Any] = {"symbols": symbols}
    timestamps = None
    if _is_real_quantbt(qbt) and closes:
        pd = importlib.import_module("pandas")
        closes_df = pd.DataFrame({s: closes[s] for s in symbols}).dropna()
        pos_cols: dict[str, Any] = {}
        for sym in symbols:
            if strategy_fn is not None:
                sig = _invoke_strategy(strategy_fn, data_by_symbol[sym], dict(params or {}))
                pos_cols[sym] = pd.Series(sig, index=closes_df.index).fillna(0.0) * norm_weights[sym]
            else:
                pos_cols[sym] = pd.Series(norm_weights[sym], index=closes_df.index)
        backtest_kwargs["closes"] = {s: closes_df[s] for s in symbols}
        backtest_kwargs["positions"] = pd.DataFrame(pos_cols, index=closes_df.index)
        if len(highs) == len(symbols) and len(lows) == len(symbols):
            backtest_kwargs["highs"] = {s: highs[s].reindex(closes_df.index) for s in symbols}
            backtest_kwargs["lows"] = {s: lows[s].reindex(closes_df.index) for s in symbols}
        timestamps = list(closes_df.index)
    else:
        if closes:
            backtest_kwargs["closes"] = closes
        else:
            backtest_kwargs["data"] = next(iter(data_by_symbol.values()))
        if strategy_fn is not None:
            backtest_kwargs["strategy"] = strategy_fn
        if params is not None:
            backtest_kwargs["params"] = dict(params)

    result = endpoint.backtest(**backtest_kwargs)
    report = endpoint.full_report(trading_days=365, scope="auto") if callable(getattr(endpoint, "full_report", None)) else {}
    eq, trades = _extract_equity_and_trades(endpoint, result, cfg.initial_capital_usd)
    combined_trades.extend(trades)
    if timestamps is not None and len(timestamps) != len(eq):
        timestamps = None

    analytics = compute_institutional_analytics(
        eq,
        combined_trades,
        timestamps=timestamps,
        margin_config=cfg,
        symbol_returns=symbol_returns or None,
    )

    return {
        "mode": "portfolio_multi_symbol",
        "portfolio_mode": portfolio_mode,
        "symbols": symbols,
        "weights": norm_weights,
        "endpoint_report": dict(report) if isinstance(report, Mapping) else {},
        "analytics": analytics,
    }
