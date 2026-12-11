"""Unit tests for QuantBT 1.3.0 multi-mode runner and institutional analytics."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from portal_api.adapters.quantbt_130_runner import (
    AccountMarginConfig,
    MODE5_SELECTORS_V130,
    OKX_CORE_5_SYMBOLS,
    SUPPORTED_BACKTEST_MODES_V130,
    compute_institutional_analytics,
    inspect_quantbt_130_capabilities,
    run_mode5_fullset_calibration,
    run_portfolio_multi_symbol,
    run_single_pass_replay,
)


@dataclass
class _StubResult:
    equity_curve: list[float]
    trades: list[dict[str, Any]]
    metadata: dict[str, Any]


class _StubEndpoint:
    def __init__(self, equity_curve: list[float], trades: list[dict[str, Any]]) -> None:
        self._equity_curve = equity_curve
        self._trades = trades
        self.calls: list[dict[str, Any]] = []

    def backtest(self, **kwargs: Any) -> _StubResult:
        self.calls.append(kwargs)
        return _StubResult(
            equity_curve=self._equity_curve,
            trades=self._trades,
            metadata={"best_params": {"bb_mult": 2.2, "er_thresh": 0.45}},
        )

    def full_report(self, trading_days: int = 365, scope: str = "auto") -> dict[str, Any]:
        return {"trading_days": trading_days, "scope": scope, "status": "ok"}


class _StubQuantBT:
    __version__ = "1.3.0"

    class mode5:
        @staticmethod
        def mode5_capabilities() -> dict[str, Any]:
            return {
                "schema": "quantbt.mode5.capabilities.v1",
                "mode": "mode_5_full_robust",
                "selectors": list(MODE5_SELECTORS_V130),
                "deployment_authorized": False,
            }

    class QuantBTEndpoint:
        @staticmethod
        def train_test_split(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_500.0, 21_200.0], [])

        @staticmethod
        def walk_forward(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_400.0, 21_000.0], [])

        @staticmethod
        def signal_notional(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_600.0, 20_300.0, 21_800.0], [
                {"trade_id": "t1", "symbol": "BTCUSDT", "side": "LONG", "net_pnl": 600.0, "return_pct": 3.0, "mae_pct": -0.8, "mfe_pct": 3.6, "order_type": "LIMIT_MAKER", "is_maker": True, "fee_usd": 2.5},
                {"trade_id": "t2", "symbol": "ETHUSDT", "side": "SHORT", "net_pnl": -300.0, "return_pct": -1.5, "mae_pct": -1.7, "mfe_pct": 0.6, "order_type": "MARKET", "is_maker": False, "fee_usd": 4.0},
                {"trade_id": "t3", "symbol": "SOLUSDT", "side": "LONG", "net_pnl": 1500.0, "return_pct": 7.4, "mae_pct": -0.5, "mfe_pct": 8.0, "order_type": "LIMIT_MAKER", "is_maker": True, "fee_usd": 3.0},
            ])

        @staticmethod
        def pct_equity(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_250.0, 20_900.0], [])

        @staticmethod
        def fill_replay(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_750.0, 21_450.0], [
                {"trade_id": "fr1", "symbol": "BTCUSDT", "side": "LONG", "net_pnl": 750.0, "return_pct": 3.75, "order_type": "LIMIT_MAKER", "arm": "LIMIT_K5", "leg": "LEG_A", "is_maker": True, "fee_usd": 1.8},
                {"trade_id": "fr2", "symbol": "BTCUSDT", "side": "SHORT", "net_pnl": 700.0, "return_pct": 3.4, "order_type": "TWAP", "arm": "TWAP_ADAPTIVE", "leg": "LEG_B", "is_maker": False, "fee_usd": 3.2},
            ])

        @staticmethod
        def intrabar_bracket_chronological(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_100.0], [])

        @staticmethod
        def portfolio(**kwargs: Any) -> _StubEndpoint:
            return _StubEndpoint([20_000.0, 20_300.0, 20_150.0, 21_100.0], [
                {"trade_id": "p1", "symbol": "BTCUSDT", "side": "LONG", "net_pnl": 500.0, "return_pct": 2.5},
                {"trade_id": "p2", "symbol": "ETHUSDT", "side": "SHORT", "net_pnl": 600.0, "return_pct": 3.0},
            ])

        @staticmethod
        def full_report(**kwargs: Any) -> dict[str, Any]:
            return {}

        @staticmethod
        def research_report(**kwargs: Any) -> dict[str, Any]:
            return {}


def test_account_margin_config_validation_and_mapping() -> None:
    cfg = AccountMarginConfig.from_mapping({
        "q130_initial_capital_usd": "50000",
        "q130_margin_mode": "ISOLATED",
        "q130_leverage": "10",
        "q130_nav_pct": "250",
        "q130_exec_mode": "limit_timeout_k5",
        "q130_oms_mode": "HEDGING",
    })
    assert cfg.initial_capital_usd == 50_000.0
    assert cfg.margin_mode == "ISOLATED"
    assert cfg.leverage == 10.0
    assert cfg.nav_pct == 250.0
    assert cfg.exec_mode == "limit_timeout_k5"
    assert cfg.oms_mode == "HEDGING"
    assert cfg.to_account_kwargs()["initial_capital"] == 50_000.0

    with pytest.raises(ValueError, match="leverage"):
        AccountMarginConfig(leverage=200.0)


def test_compute_institutional_analytics_all_nine_sections() -> None:
    start = datetime(2025, 1, 1, 0, 0, tzinfo=timezone.utc)
    equity = [20_000.0]
    for i in range(1, 200):
        step = 0.004 if i % 5 != 0 else -0.009
        equity.append(round(equity[-1] * (1.0 + step), 4))
    timestamps = [start + timedelta(hours=i) for i in range(len(equity))]
    trades = [
        {"trade_id": "t1", "symbol": "BTCUSDT", "side": "LONG", "net_pnl": 900.0, "return_pct": 4.5, "mae_pct": -0.9, "mfe_pct": 5.1, "order_type": "LIMIT_MAKER", "is_maker": True, "fee_usd": 2.0},
        {"trade_id": "t2", "symbol": "ETHUSDT", "side": "SHORT", "net_pnl": -400.0, "return_pct": -2.0, "mae_pct": -2.3, "mfe_pct": 0.4, "order_type": "MARKET", "is_maker": False, "fee_usd": 4.5},
        {"trade_id": "t3", "symbol": "SOLUSDT", "side": "LONG", "net_pnl": 1400.0, "return_pct": 6.8, "mae_pct": -0.6, "mfe_pct": 7.5, "order_type": "LIMIT_MAKER", "is_maker": True, "fee_usd": 3.0},
    ]
    symbol_rets = {
        "BTCUSDT": [0.002 if i % 3 else -0.001 for i in range(len(equity) - 1)],
        "ETHUSDT": [0.0015 if i % 4 else -0.002 for i in range(len(equity) - 1)],
        "SOLUSDT": [0.003 if i % 2 else -0.0015 for i in range(len(equity) - 1)],
    }

    report = compute_institutional_analytics(
        equity,
        trades,
        timestamps=timestamps,
        bar_hours=1.0,
        margin_config=AccountMarginConfig(leverage=5.0, nav_pct=250.0),
        symbol_returns=symbol_rets,
    )

    expected_keys = {
        "schema_version",
        "account_config",
        "summary_kpis",
        "monthly_returns",
        "rolling_series",
        "mae_mfe",
        "drawdown_anatomy",
        "regime_analytics",
        "leverage_margin_frontier",
        "portfolio_attribution",
        "replay_microstructure",
    }
    assert expected_keys.issubset(report.keys())
    assert report["summary_kpis"]["bars"] == len(equity) - 1
    assert report["summary_kpis"]["trade_count"] == 3
    assert report["summary_kpis"]["win_rate_pct"] == pytest.approx(66.67, abs=0.05)
    assert len(report["monthly_returns"]["cells"]) >= 1
    assert len(report["rolling_series"]["timestamps"]) == len(report["rolling_series"]["equity"])
    assert report["mae_mfe"]["summary"]["count"] == 3
    assert report["mae_mfe"]["summary"]["edge_ratio"] > 0
    assert len(report["drawdown_anatomy"]["episodes"]) >= 1
    assert len(report["regime_analytics"]["regimes"]) >= 1
    assert len(report["leverage_margin_frontier"]["levels"]) == 7
    assert report["portfolio_attribution"]["effective_n"] > 1.0
    assert len(report["portfolio_attribution"]["spearman_matrix"]) == 9
    assert report["replay_microstructure"]["maker_fill_ratio_pct"] == pytest.approx(66.67, abs=0.05)


def test_quantbt_130_entrypoints_with_stub() -> None:
    caps = inspect_quantbt_130_capabilities(_StubQuantBT)
    assert caps["engine_version"] == "1.3.0"
    assert caps["supported_modes"] == list(SUPPORTED_BACKTEST_MODES_V130)
    assert all(caps["endpoint_routes"].values())
    assert caps["mode5_capabilities"]["mode"] == "mode_5_full_robust"

    mode5_res = run_mode5_fullset_calibration(
        strategy_fn=lambda *_: None,
        data=[],
        param_ranges={"bb_mult": (1.5, 3.0, 0.1)},
        selector="full_pareto_chebyshev",
        quantbt_module=_StubQuantBT,
    )
    assert mode5_res["mode"] == "mode5_fullset"
    assert mode5_res["deployment_authorized"] is False
    assert mode5_res["optimization_config"]["mode5_calibration"] is True

    replay_res = run_single_pass_replay(
        data=[],
        params={"bb_mult": 2.2},
        target_mode="fill_replay",
        quantbt_module=_StubQuantBT,
    )
    assert replay_res["mode"] == "single_pass_replay"
    assert replay_res["analytics"]["replay_microstructure"]["arms_breakdown"]["LIMIT_K5"] == 1

    port_res = run_portfolio_multi_symbol(
        data_by_symbol={sym: {"close": [100.0, 101.0, 102.0, 101.5]} for sym in OKX_CORE_5_SYMBOLS},
        quantbt_module=_StubQuantBT,
    )
    assert port_res["mode"] == "portfolio_multi_symbol"
    assert len(port_res["symbols"]) == 5
    assert port_res["analytics"]["portfolio_attribution"]["effective_n"] >= 1.0
