"""End-to-end QuantBT 1.3.0 full 8-route + multi-mode execution matrix tests.

Exercises the reworked multi-class `unified_strategy.py` template across:
- `signal_notional` (standard + mode5_fullset)
- `pct_equity` (single_pass_replay)
- `intrabar_bracket` (price_distance & percent_distance)
- `dca_ladder`
- `fill_replay`
- `portfolio` (multi-symbol BTC-USDT-SWAP + ETH-USDT-SWAP + SOL-USDT-SWAP with attribution)
- `basket` (multi-symbol weighted basket)
- `arbitrage` (`stat_arb_pair` BTC-USDT-SWAP / ETH-USDT-SWAP)
"""
from __future__ import annotations

import hashlib
import math
import os
import re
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


def _extract_unified_strategy_source() -> bytes:
    ts_path = Path(__file__).parents[2] / "frontend" / "src" / "research" / "alphaImportStarterKit.ts"
    text = ts_path.read_text(encoding="utf-8")
    match = re.search(r"export const UNIFIED_STRATEGY_TEMPLATE_PY = `([\s\S]*?)`;", text)
    assert match is not None
    return match.group(1).encode("utf-8")


def _write_multi_symbol_markets(base: Path) -> tuple[Path, dict[str, Path], int, int, int, int]:
    idx = pd.date_range("2025-09-01", periods=360, freq="1h", tz="UTC")
    t = np.arange(360, dtype=float)
    specs = {
        "BTC-USDT-SWAP": (50_000.0, 2_200.0, 11.0, 14.0),
        "ETH-USDT-SWAP": (2_800.0, 190.0, 9.0, 1.1),
        "SOL-USDT-SWAP": (160.0, 16.0, 7.5, -0.05),
    }
    paths: dict[str, Path] = {}
    for sym, (base_px, amp, period, trend) in specs.items():
        close = base_px + amp * np.sin(t / period) + trend * t
        open_ = np.roll(close, 1)
        open_[0] = close[0]
        high = np.maximum(open_, close) + base_px * 0.004
        low = np.minimum(open_, close) - base_px * 0.004
        vol = 800.0 + 300.0 * np.cos(t / 6.0) ** 2
        df = pd.DataFrame({"open": open_, "high": high, "low": low, "close": close, "volume": vol}, index=idx)
        out = base / f"{sym}.parquet"
        df.to_parquet(out)
        paths[sym] = out
    is_ms = int(idx[100].value // 1_000_000)
    oos_ms = int(idx[240].value // 1_000_000)
    end_ms = int((idx[-1] + pd.Timedelta(hours=1)).value // 1_000_000)
    holdout_end_ms = int((idx[-1] + pd.Timedelta(hours=25)).value // 1_000_000)
    primary = paths.pop("BTC-USDT-SWAP")
    return primary, paths, is_ms, oos_ms, end_ms, holdout_end_ms


@pytest.mark.parametrize(
    "route, route_params, q130_mode, trials, expect_multi",
    [
        ("signal_notional", {}, "standard", 1, False),
        ("pct_equity", {}, "single_pass_replay", 1, False),
        ("intrabar_bracket", {"intrabar": {"level_mode": "percent_distance", "same_bar_policy": "conservative", "tick_size": "0.01"}}, "standard", 1, False),
        ("dca_ladder", {"dca": {"base_order_usd": "1000", "safety_orders": 2, "step_scale": "1.5"}}, "standard", 1, False),
        ("fill_replay", {}, "single_pass_replay", 1, False),
        ("portfolio", {"portfolio": {"mode": "longshort", "sizing": "target_weight"}}, "portfolio_multi_symbol", 1, True),
        ("basket", {"basket": {"gross_notional": "15000"}}, "portfolio_multi_symbol", 1, True),
        ("arbitrage", {"arbitrage": {"arb_type": "stat_arb_pair", "hedge_policy": "notional_neutral", "notional": "12000"}}, "portfolio_multi_symbol", 1, True),
        ("signal_notional", {}, "mode5_fullset", 4, False),
    ],
)
def test_q130_full_8_route_matrix_with_unified_strategy(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    route: str,
    route_params: dict[str, Any],
    q130_mode: str,
    trials: int,
    expect_multi: bool,
) -> None:
    for key in list(os.environ):
        if key.startswith(_BLOCKED_ENV_PREFIXES):
            monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("TMPDIR", str(tmp_path))

    source_bytes = _extract_unified_strategy_source()
    source_path = tmp_path / "unified_strategy.py"
    source_path.write_bytes(source_bytes)
    os.chmod(source_path, 0o600)

    primary_path, extra_paths, is_ms, oos_ms, end_ms, holdout_end_ms = _write_multi_symbol_markets(tmp_path)
    envelope = ResearchRunProducerEnvelope.model_validate({
        "schema_version": "research.run-producer.v1",
        "client_intent_id": f"cli_matrix_{route}",
        "intent_kind": "NEW",
        "preflight_token": f"rpft_matrix_{route}",
        "requested_spec": {
            "schema_version": "research.requested-spec.v2",
            "alpha_binding": {"alpha_id": "unified-strategy", "alpha_version_id": "av_unified_1_0_0"},
            "not_publishable": False,
            "strategy_id": "unified-strategy",
            "execution_route": route,
            "route_params": route_params,
            "data": {"dataset_id": "crypto-okx-1m", "symbol": "BTC-USDT-SWAP", "timeframe": "1h"},
            "protocol": "three_window_decay",
            "windows": {
                "is": {"start": "2025-09-01T00:00:00Z", "end_exclusive": "2025-09-10T00:00:00Z"},
                "oos": {"start": "2025-09-10T00:00:00Z", "end_exclusive": "2025-09-16T00:00:00Z"},
                "holdout": {"start": "2025-09-16T00:00:00Z", "end_exclusive": "2025-09-20T00:00:00Z"},
            },
            "optimization_mode": "mode_1_decay",
            "optimization_schedule": "global",
            "parameter_space_overrides": [],
            "optuna_trials": trials,
            "early_stopping": None,
            "random_seed": 42,
            "optimization_config": {
                "q130_mode": q130_mode,
                "q130_symbols": "BTC-USDT-SWAP,ETH-USDT-SWAP,SOL-USDT-SWAP",
            },
            "client": {"engine_release_id": "er_quantbt_130", "config_digest": "a" * 64},
        },
        "requested_spec_digest": "1" * 64,
        "effective_spec_digest": "2" * 64,
        "dataset_binding_digest": "3" * 64,
        "manifest_digest": "4" * 64,
        "snapshot_id": "dss_" + "5" * 32,
        "snapshot_content_hash": "6" * 64,
        "alpha_id": "unified-strategy",
        "alpha_version_id": "av_unified_1_0_0",
        "execution_adapter_id": IMPORTED_ALPHA_ADAPTER_ID,
        "adapter_contract_digest": IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        "execution_profile_id": IMPORTED_ALPHA_PROFILE_ID,
        "execution_profile_digest": IMPORTED_ALPHA_PROFILE_DIGEST,
        "imported_source_digest": hashlib.sha256(source_bytes).hexdigest(),
        "imported_entrypoint": "generate_signals",
        "imported_parameters": {
            "fast_len": 12,
            "slow_len": 42,
            "atr_len": 14,
            "regime_er_min": 0.2,
            "atr_sl_mult": 1.8,
            "tp_atr_mult": 6.0,
            "trail_atr_mult": 2.5,
            "target_vol_pct": 2.5,
        },
        "work_digest": "7" * 64,
    })
    assert envelope.is_imported_alpha

    receipt: dict[str, Any] = {
        "schema_version": "research.p06.child-receipt.v1",
        "task": "P17_IMPORTED_SIGNAL_NOTIONAL",
        "job_id": f"rjob_matrix_{route}",
        "run_id": f"rrun_matrix_{route}",
        "worker_attempt_id": "rwa_matrix_01",
        "lease_epoch": 1,
        "market_path": str(primary_path),
        "extra_market_paths": {sym: str(p) for sym, p in extra_paths.items()} if expect_multi else {},
        "source_path": str(source_path),
        "source_digest": hashlib.sha256(source_bytes).hexdigest(),
        "entrypoint": "generate_signals",
        "parameters": envelope.imported_parameters,
        "random_seed": 42,
        "artifact_root": str(tmp_path / "artifacts"),
        "is_start_utc_ms": is_ms,
        "oos_start_utc_ms": oos_ms,
        "source_windows": {
            "is": {"start_ms": is_ms, "end_ms": oos_ms, "source_locator": "P08:matrix:is"},
            "oos": {"start_ms": oos_ms, "end_ms": end_ms, "source_locator": "P08:matrix:oos"},
            "holdout": {"start_ms": end_ms, "end_ms": holdout_end_ms, "source_locator": "P08:matrix:holdout"},
        },
        "q130_account": {
            "initial_capital_usd": 20_000.0,
            "margin_mode": "CROSS",
            "leverage": 3.0,
            "nav_pct": 100.0,
            "taker_fee_bps": 5.0,
            "slippage_bps": 2.0,
            "oms_mode": "NETTING",
        },
        "q130_execution": {
            "execution_route": route,
            "route_params": route_params,
            "symbol": "BTC-USDT-SWAP",
            "q130_mode": q130_mode,
            "q130_selector": "full_pareto_chebyshev",
            "q130_symbols": ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP"],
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
    if route == "portfolio":
        assert len(res["q130_execution"]["evaluated_symbols"]) == 3
        attr = res["q130_execution"]["portfolio_attribution"]
        assert len(attr["symbols"]) == 3
        assert len(attr["spearman_matrix"]) == 3
    elif route == "basket":
        assert len(res["q130_execution"]["evaluated_symbols"]) == 3
    elif route == "arbitrage":
        assert len(res["q130_execution"]["evaluated_symbols"]) == 2
    assert res["evidence_source"]["source"]["execution_adapter_id"] == IMPORTED_ALPHA_ADAPTER_ID
