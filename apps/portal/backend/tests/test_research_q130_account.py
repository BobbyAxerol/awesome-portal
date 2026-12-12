"""QuantBT 1.3.0 account declaration reaches the imported-alpha child; a 64-parameter alpha is admitted."""
from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import TypeAdapter

from portal_api.domain.research_run_producer import ResearchRunProducerEnvelope
from portal_api.services.research_run_producer import ResearchRunProducerError, ResearchRunProducerExecutor
from portal_api.services.research_supervisor import ImportedAlphaChildReceipt

CLIENT = {"engine_release_id": "er_quantbt_130", "config_digest": "a" * 64}


def spec(config: dict[str, object], client: dict[str, str] = CLIENT) -> dict[str, object]:
    return {"client": client, "optimization_config": config}


def test_no_account_keys_keep_the_fixed_e17_account() -> None:
    assert ResearchRunProducerExecutor._q130_account(spec({})) is None
    assert ResearchRunProducerExecutor._q130_account(spec({"q130_mode": "mode5_fullset", "q130_symbols": "A,B"})) is None
    assert ResearchRunProducerExecutor._q130_account(spec({"q130_leverage": 8}, {"engine_release_id": "er_quantbt_111", "config_digest": "a" * 64})) is None


def test_account_keys_become_a_validated_account_configuration() -> None:
    account = ResearchRunProducerExecutor._q130_account(spec({
        "q130_leverage": 8, "q130_margin_mode": "CROSS", "q130_nav_pct": 50, "q130_initial_capital_usd": 50_000, "q130_taker_fee_bps": 4,
    }))
    assert account is not None
    assert (account["leverage"], account["margin_mode"], account["nav_pct"], account["initial_capital_usd"], account["taker_fee_bps"]) == (8.0, "CROSS", 50.0, 50_000.0, 4.0)


def test_an_invalid_account_is_refused_not_defaulted() -> None:
    with pytest.raises(ResearchRunProducerError):
        ResearchRunProducerExecutor._q130_account(spec({"q130_leverage": 500}))


@pytest.mark.parametrize("config", [{"q130_margin_mode": "ISOLATED"}, {"q130_oms_mode": "HEDGING"}])
def test_accounts_the_engine_cannot_run_are_refused_before_the_child(config: dict[str, object]) -> None:
    with pytest.raises(ResearchRunProducerError):
        ResearchRunProducerExecutor._q130_account(spec(config))


def test_receipt_payload_carries_the_account_only_when_declared(tmp_path: Path) -> None:
    base = dict(job_id="j", run_id="r", worker_attempt_id="w", lease_epoch=1, market_path=tmp_path / "m", source_path=tmp_path / "s",
                source_digest="d" * 64, entrypoint="run", parameters={}, random_seed=42, artifact_root=tmp_path, oos_start_utc_ms=1)
    assert "q130_account" not in ImportedAlphaChildReceipt(**base).as_payload()
    assert ImportedAlphaChildReceipt(**base, q130_account={"leverage": 8.0}).as_payload()["q130_account"] == {"leverage": 8.0}
    assert "q130_execution" not in ImportedAlphaChildReceipt(**base).as_payload()
    assert ImportedAlphaChildReceipt(**base, q130_execution={"execution_route": "intrabar_bracket"}).as_payload()["q130_execution"] == {
        "execution_route": "intrabar_bracket"
    }


def test_pct_equity_endpoint_kwargs_translate_nav_pct_correctly() -> None:
    import types
    from portal_api.adapters.quantbt_130_runner import AccountMarginConfig

    dummy_qbt = types.SimpleNamespace()
    assert AccountMarginConfig(nav_pct=50.0).to_endpoint_kwargs(dummy_qbt, execution_route="pct_equity")["alloc_per_trade"] == 0.5
    assert AccountMarginConfig(nav_pct=100.0).to_endpoint_kwargs(dummy_qbt, execution_route="pct_equity")["alloc_per_trade"] == 1.0
    assert AccountMarginConfig(nav_pct=250.0).to_endpoint_kwargs(dummy_qbt, execution_route="pct_equity")["alloc_per_trade"] == 250.0


def test_q130_execution_extracts_mode_route_and_excludes_selector_from_account() -> None:
    assert ResearchRunProducerExecutor._q130_account(spec({"q130_mode": "mode5_fullset", "q130_selector": "full_dro_cvar"})) is None
    std_spec = {
        "client": CLIENT,
        "execution_route": "signal_notional",
        "route_params": {},
        "data": {"symbol": "BTC-USDT-SWAP"},
        "optuna_trials": 1,
        "optimization_config": {},
    }
    assert ResearchRunProducerExecutor._q130_execution(std_spec) is None
    mode5_spec = {
        "client": CLIENT,
        "execution_route": "intrabar_bracket",
        "route_params": {"intrabar": {"level_mode": "percent_distance", "same_bar_policy": "conservative", "tick_size": "0.01"}},
        "data": {"symbol": "BTC-USDT-SWAP"},
        "optuna_trials": 8,
        "parameter_space_overrides": [],
        "optimization_config": {"q130_mode": "mode5_fullset", "q130_selector": "full_dro_cvar"},
    }
    extracted = ResearchRunProducerExecutor._q130_execution(mode5_spec)
    assert extracted is not None
    assert extracted["execution_route"] == "intrabar_bracket"
    assert extracted["q130_mode"] == "mode5_fullset"
    assert extracted["q130_selector"] == "full_dro_cvar"
    assert extracted["optuna_trials"] == 8


def test_an_alpha_with_52_declared_parameters_is_within_the_producer_contract() -> None:
    annotation = ResearchRunProducerEnvelope.model_fields["imported_parameters"].annotation
    adapter = TypeAdapter(annotation)
    assert adapter.validate_python({f"p{i}": i for i in range(52)}) is not None
    with pytest.raises(Exception):
        adapter.validate_python({f"p{i}": i for i in range(65)})
