"""Unit tests for er_quantbt_130 compatibility and unlocked crypto 1m datasets."""
from __future__ import annotations

import pytest

from portal_api.domain.research_execution_recipes import (
    COMPATIBLE_CRYPTO_DATASETS,
    execution_recipe,
    is_compatible_crypto_dataset,
    is_compatible_engine_release,
)
from portal_api.domain.research_execution_recipes_generated import EXECUTION_RECIPE_TABLE
from portal_api.domain.research_native_profile import validate_native_spec


def test_engine_release_compatibility():
    assert is_compatible_engine_release("er_quantbt_130", "er_quantbt_111") is True
    assert is_compatible_engine_release("er_quantbt_111", "er_quantbt_111") is True
    assert is_compatible_engine_release("er_quantbt_108", "er_quantbt_111") is False
    assert is_compatible_engine_release("er_quantbt_111", "er_quantbt_130") is False


@pytest.mark.parametrize("dataset_id", sorted(COMPATIBLE_CRYPTO_DATASETS))
def test_crypto_dataset_compatibility(dataset_id: str):
    assert is_compatible_crypto_dataset(dataset_id, "crypto-binance-1m") is True
    assert is_compatible_crypto_dataset("crypto-binance-1m", dataset_id) is True
    assert is_compatible_crypto_dataset(dataset_id, "vn-stock-daily") is False


def test_native_spec_accepts_er130_and_multi_venue_datasets():
    native_rows = [
        r for r in EXECUTION_RECIPE_TABLE["recipes"]
        if r["descriptor"].get("schema_version") == "research.native-route-profile.v1"
    ]
    assert native_rows, "expected at least one native-route-profile recipe"
    row = execution_recipe(native_rows[0]["profile_id"])
    desc = row["descriptor"]
    optimized = desc["native_input"]["optimizer"] == "PINNED_QUANTBT_NATIVE_IS_SHARPE_V1"

    base_spec = {
        "schema_version": desc["requested_spec_version"],
        "execution_route": desc["execution_route"],
        "protocol": desc["protocol"],
        "optimization_mode": "mode_4_is_only_robust" if optimized else "mode_1_decay",
        "optimization_schedule": "global",
        "optuna_trials": row["public_profile"]["trial_count"]["min"],
        "walk_forward": None,
        "random_seed": 42 if optimized else None,
        "early_stopping": None,
        "route_params": {},
        "optimization_config": {},
        "parameter_space_overrides": [],
        "client": {"engine_release_id": "er_quantbt_130", "config_digest": "a" * 64},
        "data": {"dataset_id": "crypto-okx-1m", "timeframe": "1h", "symbol": "BTCUSDT"},
        "alpha_binding": {
            "alpha_id": desc["alpha_binding_requirements"]["alpha_id"],
            "alpha_version_id": desc["alpha_binding_requirements"]["alpha_version_id"],
        },
        "windows": {
            "is": {"start": "2026-06-01T00:00:00Z", "end_exclusive": "2026-06-15T00:00:00Z"},
            "oos": {"start": "2026-06-15T00:00:00Z", "end_exclusive": "2026-06-22T00:00:00Z"},
            "holdout": {"start": "2026-06-22T00:00:00Z", "end_exclusive": "2026-06-29T00:00:00Z"},
        },
    }

    for dataset_id in ("crypto-okx-1m", "crypto-binance-spot-1m", "crypto-binance-quarterly-1m", "crypto-binance-1m"):
        spec = {**base_spec, "data": {**base_spec["data"], "dataset_id": dataset_id}}
        validate_native_spec(spec, row)

    with pytest.raises(ValueError):
        validate_native_spec({**base_spec, "client": {"engine_release_id": "er_quantbt_108", "config_digest": "a" * 64}}, row)

    with pytest.raises(ValueError):
        validate_native_spec({**base_spec, "data": {**base_spec["data"], "dataset_id": "vn-stock-daily"}}, row)
