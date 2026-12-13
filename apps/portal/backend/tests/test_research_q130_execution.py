"""Confined child execution and envelope validation tests for QuantBT 1.3.0 modes and 6 routes."""
from __future__ import annotations

import hashlib
import json
import math
import os
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest

from portal_api.domain.research_imported_alpha_profile import (
    IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
    IMPORTED_ALPHA_ADAPTER_ID,
    IMPORTED_ALPHA_PROFILE_DIGEST,
    IMPORTED_ALPHA_PROFILE_ID,
)
from portal_api.domain.research_run_producer import ResearchRunProducerEnvelope
from portal_api.workers.research_child import _BLOCKED_ENV_PREFIXES, execute_receipt

V2_CAUSAL_SOURCE = b'''"""V2 test causal EMA breakout strategy emitting entry/bracket intent."""
import numpy as np
import pandas as pd

ALPHA_CONTRACT = {
    "schema_version": "research.alpha-source.v2",
    "version": "1.0.0",
    "entrypoint": "generate_signals",
    "timeframes": ["1h"],
    "required_columns": ["open", "high", "low", "close", "volume"],
    "warmup_bars": 20,
    "determinism": {"seed_required": True},
    "parameter_space": {
        "fast": {"kind": "int_range", "low": 4, "high": 16, "step": 4},
        "slow": {"kind": "int_range", "low": 20, "high": 32, "step": 4},
        "sl_mult": {"kind": "float_range", "low": 1.0, "high": 2.0, "step": 0.5},
        "tp_mult": {"kind": "fixed", "value": 3.0},
    },
}


def generate_signals(df: pd.DataFrame, params: dict | None = None) -> pd.DataFrame:
    cfg = dict(params or {})
    fast = int(cfg.get("fast", 8))
    slow = int(cfg.get("slow", 24))
    sl_mult = float(cfg.get("sl_mult", 1.5))
    tp_mult = float(cfg.get("tp_mult", 3.0))

    close = df["close"].astype(float)
    high = df["high"].astype(float)
    low = df["low"].astype(float)
    ef = close.ewm(span=fast, adjust=False).mean()
    es = close.ewm(span=slow, adjust=False).mean()
    tr = pd.concat([(high - low).abs(), (high - close.shift(1)).abs(), (low - close.shift(1)).abs()], axis=1).max(axis=1)
    atr = tr.ewm(span=14, adjust=False).mean().shift(1).fillna(tr)

    active = np.arange(len(df)) >= 20
    long_entry = active & (ef > es) & (ef.shift(1) <= es.shift(1))
    short_entry = active & (ef < es) & (ef.shift(1) >= es.shift(1))
    entry = np.where(long_entry, 1.0, np.where(short_entry, -1.0, 0.0))
    pos = np.where(active & (ef > es), 1.0, np.where(active & (ef < es), -1.0, 0.0))
    return pd.DataFrame(
        {
            "entry_signal": entry,
            "stop_value": np.where(active, np.maximum(0.02, atr.to_numpy(dtype=float) * sl_mult), 0.0),
            "take_profit_value": np.where(active, np.maximum(0.04, atr.to_numpy(dtype=float) * tp_mult), 0.0),
            "trailing_value": np.zeros(len(df), dtype=float),
            "exit_long": active & (ef < es),
            "exit_short": active & (ef > es),
            "pos_weight": pos,
        },
        index=df.index,
    )
'''


def _canonical_digest(payload: dict[str, Any]) -> str:
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ).hexdigest()


def _base_envelope_payload(spec_overrides: dict[str, Any]) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "schema_version": "research.requested-spec.v2",
        "alpha_binding": {"alpha_id": "v2-alpha", "alpha_version_id": "av_v2_alpha_1_0_0"},
        "not_publishable": False,
        "strategy_id": "v2-alpha",
        "execution_route": "signal_notional",
        "route_params": {},
        "data": {"dataset_id": "crypto-okx-1m", "symbol": "BTC-USDT-SWAP", "timeframe": "1h"},
        "protocol": "three_window_decay",
        "windows": {
            "is": {"start": "2025-10-01T00:00:00Z", "end_exclusive": "2025-10-10T00:00:00Z"},
            "oos": {"start": "2025-10-10T00:00:00Z", "end_exclusive": "2025-10-20T00:00:00Z"},
            "holdout": {"start": "2025-10-20T00:00:00Z", "end_exclusive": "2025-10-30T00:00:00Z"},
        },
        "optimization_mode": "mode_1_decay",
        "optimization_schedule": "global",
        "parameter_space_overrides": [],
        "optuna_trials": 1,
        "early_stopping": None,
        "random_seed": 42,
        "optimization_config": {},
        "client": {"engine_release_id": "er_quantbt_130", "config_digest": "a" * 64},
    }
    spec.update(spec_overrides)
    return {
        "schema_version": "research.run-producer.v1",
        "client_intent_id": "cli_q130_test_01",
        "intent_kind": "NEW",
        "preflight_token": "rpft_q130_test_01",
        "requested_spec": spec,
        "requested_spec_digest": _canonical_digest(spec),
        "effective_spec_digest": "b" * 64,
        "dataset_binding_digest": "c" * 64,
        "manifest_digest": "d" * 64,
        "snapshot_id": "dss_" + "1" * 32,
        "snapshot_content_hash": "e" * 64,
        "alpha_id": "v2-alpha",
        "alpha_version_id": "av_v2_alpha_1_0_0",
        "execution_adapter_id": IMPORTED_ALPHA_ADAPTER_ID,
        "adapter_contract_digest": IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        "execution_profile_id": IMPORTED_ALPHA_PROFILE_ID,
        "execution_profile_digest": IMPORTED_ALPHA_PROFILE_DIGEST,
        "imported_source_digest": "f" * 64,
        "imported_entrypoint": "generate_signals",
        "imported_parameters": {"fast": 8, "slow": 24, "sl_mult": 1.5, "tp_mult": 3.0},
        "work_digest": "0" * 64,
    }


@pytest.mark.parametrize(
    "spec_patch",
    [
        {"execution_route": "signal_notional"},
        {"execution_route": "pct_equity", "optimization_config": {"q130_mode": "single_pass_replay", "q130_nav_pct": 100}},
        {
            "execution_route": "intrabar_bracket",
            "route_params": {"intrabar": {"level_mode": "percent_distance", "same_bar_policy": "conservative", "tick_size": "0.01"}},
        },
        {
            "execution_route": "dca_ladder",
            "route_params": {"dca": {"base_order_usd": "1000", "safety_orders": 2, "step_scale": "1.5"}},
        },
        {"execution_route": "fill_replay"},
        {
            "execution_route": "portfolio",
            "route_params": {"portfolio": {"mode": "longshort", "sizing": "target_weight"}},
            "optimization_config": {"q130_mode": "portfolio_multi_symbol", "q130_symbols": "BTC-USDT-SWAP,ETH-USDT-SWAP"},
        },
        {
            "execution_route": "signal_notional",
            "optuna_trials": 8,
            "optimization_config": {"q130_mode": "mode5_fullset", "q130_selector": "full_pareto_chebyshev"},
        },
    ],
)
def test_envelope_admits_q130_routes_and_modes(spec_patch: dict[str, Any]) -> None:
    env = ResearchRunProducerEnvelope.model_validate(_base_envelope_payload(spec_patch))
    assert env.is_imported_alpha


@pytest.mark.parametrize(
    "bad_patch",
    [
        {"execution_route": "options"},
        {"optuna_trials": 4, "optimization_config": {"q130_mode": "standard"}},
        {"optuna_trials": 65, "optimization_config": {"q130_mode": "mode5_fullset"}},
        {"optimization_config": {"q130_mode": "unknown_mode"}},
        {
            "client": {"engine_release_id": "er_quantbt_111", "config_digest": "a" * 64},
            "execution_route": "intrabar_bracket",
        },
    ],
)
def test_envelope_refuses_invalid_q130_combinations(bad_patch: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        ResearchRunProducerEnvelope.model_validate(_base_envelope_payload(bad_patch))


def _write_synthetic_market(path: Path) -> tuple[int, int, int, int]:
    idx = pd.date_range("2025-10-01", periods=360, freq="1h", tz="UTC")
    t = np.arange(360, dtype=float)
    close = 50_000.0 + 1_200.0 * np.sin(t / 11.0) + 12.0 * t
    open_ = np.roll(close, 1)
    open_[0] = close[0]
    high = np.maximum(open_, close) + 120.0
    low = np.minimum(open_, close) - 120.0
    vol = 500.0 + 200.0 * np.cos(t / 7.0) ** 2
    df = pd.DataFrame({"open": open_, "high": high, "low": low, "close": close, "volume": vol}, index=idx)
    df.to_parquet(path)
    is_ms = int(idx[20].value // 1_000_000)
    oos_ms = int(idx[180].value // 1_000_000)
    end_ms = int((idx[-1] + pd.Timedelta(hours=1)).value // 1_000_000)
    holdout_end_ms = int((idx[-1] + pd.Timedelta(hours=25)).value // 1_000_000)
    return is_ms, oos_ms, end_ms, holdout_end_ms


@pytest.mark.parametrize(
    "route, route_params, q130_mode, trials, selector",
    [
        ("signal_notional", {}, "standard", 1, "full_pareto_chebyshev"),
        ("pct_equity", {}, "single_pass_replay", 1, "full_pareto_chebyshev"),
        ("intrabar_bracket", {"intrabar": {"level_mode": "percent_distance", "same_bar_policy": "conservative", "tick_size": "0.01"}}, "standard", 1, "full_pareto_chebyshev"),
        ("dca_ladder", {"dca": {"base_order_usd": "1000", "safety_orders": 2, "step_scale": "1.5"}}, "standard", 1, "full_pareto_chebyshev"),
        ("fill_replay", {}, "single_pass_replay", 1, "full_pareto_chebyshev"),
        ("portfolio", {"portfolio": {"mode": "longshort", "sizing": "target_weight"}}, "portfolio_multi_symbol", 1, "full_pareto_chebyshev"),
        ("signal_notional", {}, "mode5_fullset", 4, "full_pareto_chebyshev"),
        ("intrabar_bracket", {"intrabar": {"level_mode": "price_distance", "same_bar_policy": "tp_first", "tick_size": "0.1"}}, "mode5_fullset", 3, "full_dro_cvar"),
    ],
)
def test_q130_child_executes_all_6_routes_and_modes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    route: str,
    route_params: dict[str, Any],
    q130_mode: str,
    trials: int,
    selector: str,
) -> None:
    for key in list(os.environ):
        if key.startswith(_BLOCKED_ENV_PREFIXES):
            monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("TMPDIR", str(tmp_path))

    market_path = tmp_path / "market.parquet"
    source_path = tmp_path / "alpha.py"
    source_path.write_bytes(V2_CAUSAL_SOURCE)
    os.chmod(source_path, 0o600)
    is_ms, oos_ms, end_ms, holdout_end_ms = _write_synthetic_market(market_path)

    receipt = {
        "schema_version": "research.p06.child-receipt.v1",
        "task": "P17_IMPORTED_SIGNAL_NOTIONAL",
        "job_id": "rjob_q130_exec",
        "run_id": "rrun_q130_exec",
        "worker_attempt_id": "rwa_q130_exec",
        "lease_epoch": 1,
        "market_path": str(market_path),
        "source_path": str(source_path),
        "source_digest": hashlib.sha256(V2_CAUSAL_SOURCE).hexdigest(),
        "entrypoint": "generate_signals",
        "parameters": {"fast": 8, "slow": 24, "sl_mult": 1.5, "tp_mult": 3.0},
        "random_seed": 42,
        "artifact_root": str(tmp_path / "artifacts"),
        "is_start_utc_ms": is_ms,
        "oos_start_utc_ms": oos_ms,
        "source_windows": {
            "is": {"start_ms": is_ms, "end_ms": oos_ms, "source_locator": "P08:test:is"},
            "oos": {"start_ms": oos_ms, "end_ms": end_ms, "source_locator": "P08:test:oos"},
            "holdout": {"start_ms": end_ms, "end_ms": holdout_end_ms, "source_locator": "P08:test:holdout"},
        },
        "q130_account": {
            "initial_capital_usd": 20_000.0,
            "margin_mode": "CROSS",
            "leverage": 5.0,
            "nav_pct": 100.0,
            "exec_mode": "signal_notional",
            "maker_fee_bps": 2.0,
            "taker_fee_bps": 5.0,
            "slippage_bps": 2.0,
            "maintenance_margin_ratio": 0.005,
            "imr_safety_cap_pct": 50.0,
            "oms_mode": "NETTING",
        },
        "q130_execution": {
            "execution_route": route,
            "route_params": route_params,
            "symbol": "BTC-USDT-SWAP",
            "q130_mode": q130_mode,
            "q130_selector": selector,
            "q130_symbols": ["BTC-USDT-SWAP", "ETH-USDT-SWAP"],
            "optuna_trials": trials,
            "parameter_space_overrides": [],
        },
        "execution_adapter_id": IMPORTED_ALPHA_ADAPTER_ID,
        "adapter_contract_digest": IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        "execution_profile_id": IMPORTED_ALPHA_PROFILE_ID,
        "execution_profile_digest": IMPORTED_ALPHA_PROFILE_DIGEST,
    }

    res = execute_receipt(receipt, receipt_dir=tmp_path)
    assert res["bars"] == 360
    assert math.isfinite(res["final_equity"]) and res["final_equity"] > 0
    assert res["num_trades"] > 0
    assert res["q130_execution"]["route"] == route
    assert res["q130_execution"]["mode"] == q130_mode
    if q130_mode == "mode5_fullset":
        assert res["q130_execution"]["candidates_evaluated"] == trials
        assert res["q130_execution"]["selector"] == selector
    assert res["evidence_source"]["source"]["execution_adapter_id"] == IMPORTED_ALPHA_ADAPTER_ID
    assert res["fixed_replay_source"]["state"] == "AVAILABLE"
    total_bytes = len(json.dumps(res, separators=(",", ":"), ensure_ascii=True).encode("utf-8"))
    assert total_bytes <= 32 * 1024 + 65_536
    core = {
        k: ({ek: ev for ek, ev in v.items() if ek != "enriched_analysis"} if k == "evidence_source" else v)
        for k, v in res.items()
    }
    assert len(json.dumps(core, separators=(",", ":"), ensure_ascii=True).encode("utf-8")) <= 32 * 1024
