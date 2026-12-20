"""Unit tests for Phase 2B Alpha Import v2 (safe imports + .zip QuantBT bundle)."""
from __future__ import annotations

import io
import json
import os
import zipfile
from pathlib import Path

import pytest

from portal_api.services.research_alpha_analyzer import analyze_alpha_source
from portal_api.services.research_alpha_bundle import normalize_alpha_zip_bundle

REAL_UPLOADED_ZIP_ENV = "PORTAL_TEST_UPLOADED_Q130_ZIP"


def _v2_source(*, extra_import: str = "", body: str = "return df", param_count: int = 25) -> str:
    params = ",\n".join(
        f'        "p_{i}": {{"kind": "fixed", "value": {i}}}'
        for i in range(param_count)
    )
    return f'''from __future__ import annotations
import math
import numpy as np
import pandas as pd
import quantbt
from typing import Any
{extra_import}

ALPHA_CONTRACT = {{
    "schema_version": "research.alpha-source.v2",
    "version": "2.1.0",
    "entrypoint": "generate_signals",
    "timeframes": ["1h"],
    "default_timeframe": "1h",
    "required_columns": ["open", "high", "low", "close", "volume"],
    "warmup_bars": 300,
    "determinism": {{"seed_required": True}},
    "supported_endpoint_ids": ["intrabar_bracket_chronological"],
    "parameter_space": {{
{params}
    }},
}}


def generate_signals(df: pd.DataFrame, params: dict[str, Any] | None = None) -> pd.DataFrame:
    {body}
'''


def test_v2_accepts_safe_scientific_imports_annotations_and_25_params() -> None:
    analysis = analyze_alpha_source(_v2_source(param_count=25), "alpha_v2.py")
    assert analysis.parse_ok is True
    assert analysis.gate_facts.contract_complete is True
    assert analysis.gate_facts.entrypoint_restricted_definition_load is True
    assert analysis.gate_facts.parameter_space_sane is True
    assert analysis.gate_facts.determinism_declared is True
    assert analysis.gate_facts.data_contract_known is True
    assert analysis.gate_facts.no_lookahead_static_scan is True
    assert len(analysis.mirror) == 16
    rows = {r["field"]: r for r in analysis.mirror}
    assert rows["default_timeframe"]["state"] == "parsed"
    assert rows["default_timeframe"]["check"] == "PASS"
    assert rows["supported_endpoint_ids"]["state"] == "parsed"


@pytest.mark.parametrize("bad_import", ["import os", "import subprocess", "from pathlib import Path"])
def test_v2_rejects_disallowed_imports(bad_import: str) -> None:
    analysis = analyze_alpha_source(_v2_source(extra_import=bad_import), "bad_v2.py")
    assert analysis.gate_facts.entrypoint_restricted_definition_load is False
    assert "imports" in analysis.gate_facts.entrypoint_message.lower()


def test_v2_still_rejects_lookahead_shift_negative() -> None:
    analysis = analyze_alpha_source(_v2_source(body="return df.shift(-1)"), "lookahead_v2.py")
    assert analysis.gate_facts.no_lookahead_static_scan is False


def test_zip_bundle_normalizer_synthetic_and_zip_slip() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "pkg/freeze_manifest.json",
            json.dumps({
                "strategy_name": "bb_scalping",
                "version": "v2_1_q130_1h",
                "quantbt_version": "1.3.0",
                "venue": "OKX",
                "default_preset": "mode5_sobol_032",
                "default_exec_mode": "limit_timeout_k5",
                "default_nav": "250",
            }),
        )
        zf.writestr(
            "pkg/params_frozen.json",
            json.dumps({
                "account_config": {"venue": "OKX", "leverage": 5.0, "margin_mode": "CROSS"},
                "okx_core5": ["BTC-USDT-SWAP", "ETH-USDT-SWAP"],
                "presets": {
                    "mode5_sobol_032": {
                        "params": {f"param_{i}": float(i) for i in range(20)},
                    }
                },
            }),
        )
        zf.writestr("pkg/strategy_unified.py", "def run(): pass\n")

    result = normalize_alpha_zip_bundle(buf.getvalue(), "bb_scalping_v2_1.zip")
    assert result["original_filename"] == "bb_scalping.py"
    assert result["bundle_metadata"]["quantbt_version"] == "1.3.0"
    assert result["bundle_metadata"]["parameter_count"] == 20
    analysis = analyze_alpha_source(result["source_text"], result["original_filename"])
    assert analysis.gate_facts.contract_complete is True
    assert analysis.gate_facts.entrypoint_restricted_definition_load is True
    assert analysis.gate_facts.parameter_space_sane is True
    assert analysis.gate_facts.no_lookahead_static_scan is True

    bad_buf = io.BytesIO()
    with zipfile.ZipFile(bad_buf, "w") as zf:
        zf.writestr("../escape.py", "print(1)")
    with pytest.raises(ValueError, match="unsafe path"):
        normalize_alpha_zip_bundle(bad_buf.getvalue(), "escape.zip")


def test_zip_bundle_normalizer_accepts_real_uploaded_q130_zip_when_present() -> None:
    raw_path = os.getenv(REAL_UPLOADED_ZIP_ENV)
    if not raw_path:
        pytest.skip("uploaded host bundle absent in isolated CI")
    bundle_path = Path(raw_path)
    try:
        if not bundle_path.is_file():
            pytest.skip("uploaded host bundle absent in isolated CI")
        bundle_bytes = bundle_path.read_bytes()
    except OSError:
        pytest.skip("uploaded host bundle unreadable in isolated CI")
    result = normalize_alpha_zip_bundle(bundle_bytes, "v2_1_q130_standalone_1h_antichase_okx.zip")
    assert result["bundle_metadata"]["strategy_name"] == "bb_scalping"
    assert result["bundle_metadata"]["quantbt_version"] == "1.3.0"
    assert result["bundle_metadata"]["parameter_count"] > 12
    analysis = analyze_alpha_source(result["source_text"], result["original_filename"])
    assert analysis.parse_ok is True
    assert analysis.gate_facts.contract_complete is True
    assert analysis.gate_facts.entrypoint_restricted_definition_load is True
    assert analysis.gate_facts.parameter_space_sane is True
    assert analysis.gate_facts.determinism_declared is True
    assert analysis.gate_facts.data_contract_known is True
    assert analysis.gate_facts.no_lookahead_static_scan is True


def test_e17_child_executes_normalized_v2_bundle_and_blocks_v2_ambient_authority(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import hashlib
    import os

    for key in list(os.environ):
        if key.startswith(("PORTAL_", "DATABASE_", "NATS_", "REDIS_", "AWS_", "EXECUTION_")):
            monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("TMPDIR", str(tmp_path))

    from portal_api.domain.research_imported_alpha_profile import (
        IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        IMPORTED_ALPHA_ADAPTER_ID,
        IMPORTED_ALPHA_PROFILE_DIGEST,
        IMPORTED_ALPHA_PROFILE_ID,
    )
    from portal_api.workers.research_child import execute_receipt

    market_path = Path(__file__).parents[1] / "tests" / "fixtures" / "golden_market.parquet"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "freeze_manifest.json",
            json.dumps({
                "strategy_name": "bb_scalping",
                "version": "2.1.0",
                "quantbt_version": "1.3.0",
                "venue": "OKX",
                "default_preset": "mode5_sobol_032",
            }),
        )
        zf.writestr(
            "params_frozen.json",
            json.dumps({
                "presets": {
                    "mode5_sobol_032": {
                        "params": {
                            "donchian_hours": 16.0,
                            "keltner_mult": 0.2,
                            "atr_fast_hours": 6.0,
                            "atr_slow_hours": 24.0,
                            "vol_hours": 10.0,
                            "ema_fast_hours": 12.0,
                            "ema_slow_hours": 36.0,
                            "zvol_hours": 20.0,
                            "er_hours": 12.0,
                            "atr_exp_min": 0.8,
                            "vol_min": 0.5,
                            "stretch_min": 0.2,
                            "clv_min": 0.3,
                        }
                    }
                }
            }),
        )
    bundle = normalize_alpha_zip_bundle(buf.getvalue(), "bb_scalping_2_1_0.zip")
    source_bytes = bundle["source_text"].encode("utf-8")
    source_path = tmp_path / "bb_scalping.py"
    source_path.write_bytes(source_bytes)
    os.chmod(source_path, 0o600)

    receipt = {
        "schema_version": "research.p06.child-receipt.v1",
        "task": "P17_IMPORTED_SIGNAL_NOTIONAL",
        "job_id": "rjob_v2_bundle",
        "run_id": "rrun_v2_bundle",
        "worker_attempt_id": "rwa_v2_bundle",
        "lease_epoch": 1,
        "market_path": str(market_path),
        "source_path": str(source_path),
        "source_digest": hashlib.sha256(source_bytes).hexdigest(),
        "entrypoint": "generate_signals",
        "parameters": {"donchian_hours": 16.0},
        "random_seed": 42,
        "artifact_root": str(tmp_path / "artifacts"),
        "oos_start_utc_ms": 0,
        "execution_adapter_id": IMPORTED_ALPHA_ADAPTER_ID,
        "adapter_contract_digest": IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        "execution_profile_id": IMPORTED_ALPHA_PROFILE_ID,
        "execution_profile_digest": IMPORTED_ALPHA_PROFILE_DIGEST,
        "q130_account": {
            "initial_capital_usd": 20000.0,
            "leverage": 5.0,
            "margin_mode": "CROSS",
            "oms_mode": "NETTING",
        },
    }
    res = execute_receipt(receipt)
    assert res["task"] == "P17_IMPORTED_SIGNAL_NOTIONAL"
    assert res["bars"] == 500
    assert isinstance(res["final_equity"], float) and res["final_equity"] > 0

    bad_v2 = _v2_source(extra_import="import os", body="return df").encode("utf-8")
    bad_path = tmp_path / "bad_v2.py"
    bad_path.write_bytes(bad_v2)
    os.chmod(bad_path, 0o600)
    bad_receipt = {**receipt, "source_path": str(bad_path), "source_digest": hashlib.sha256(bad_v2).hexdigest()}
    with pytest.raises(ValueError, match="Import"):
        execute_receipt(bad_receipt)


def _extract_unified_strategy_template() -> str:
    import re
    ts_path = Path(__file__).parents[2] / "frontend" / "src" / "research" / "alphaImportStarterKit.ts"
    ts_text = ts_path.read_text(encoding="utf-8")
    match = re.search(r"export const UNIFIED_STRATEGY_TEMPLATE_PY = `([\s\S]*?)`;", ts_text)
    assert match is not None
    return match.group(1)


def test_unified_strategy_multiclass_template_passes_gates_and_executes(tmp_path: Path) -> None:
    import numpy as np
    import pandas as pd
    from portal_api.workers.research_child import _evaluate_imported_v2_signals, _load_imported_entrypoint

    source_text = _extract_unified_strategy_template()
    analysis = analyze_alpha_source(source_text, "unified_strategy.py")
    assert analysis.parse_ok is True
    assert analysis.gate_facts.contract_complete is True
    assert analysis.gate_facts.entrypoint_restricted_definition_load is True
    assert analysis.gate_facts.parameter_space_sane is True
    assert analysis.gate_facts.determinism_declared is True
    assert analysis.gate_facts.data_contract_known is True
    assert analysis.gate_facts.no_lookahead_static_scan is True

    rows = {r["field"]: r for r in analysis.mirror}
    structural = rows["structural_contract"]["value"]
    assert structural["ast_classes"] == [
        "StrategyParameters",
        "IndicatorEngine",
        "RegimeClassifier",
        "SignalModel",
        "RiskEnvelope",
        "PortfolioAllocator",
        "UnifiedStrategy",
    ]

    entrypoint, contract = _load_imported_entrypoint(source_text, expected_entrypoint="generate_signals")
    market = pd.read_parquet(Path(__file__).parents[1] / "tests" / "fixtures" / "golden_market.parquet")
    vec, intent = _evaluate_imported_v2_signals(
        entrypoint=entrypoint,
        contract=contract,
        market=market,
        parameters={
            "fast_len": 12,
            "slow_len": 42,
            "atr_len": 14,
            "regime_er_min": 0.2,
            "atr_sl_mult": 1.8,
            "tp_atr_mult": 6.0,
            "trail_atr_mult": 2.5,
            "target_vol_pct": 2.5,
        },
        seed=42,
    )
    assert len(vec) == len(market)
    assert bool(np.all(np.isfinite(vec.to_numpy(dtype=np.float64))))
    assert intent is not None and "entry_signal" in intent.columns


def test_zip_bundle_normalizer_preserves_self_contained_unified_strategy_py() -> None:
    source_text = _extract_unified_strategy_template()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("bundle/unified_strategy.py", source_text)
        zf.writestr("bundle/freeze_manifest.json", json.dumps({"strategy_name": "unified_strategy_template", "version": "1.0.0"}))
    normalized = normalize_alpha_zip_bundle(buf.getvalue(), "unified_strategy_bundle.zip")
    assert normalized["original_filename"] == "unified_strategy.py"
    assert normalized["source_text"] == source_text
    assert normalized["bundle_metadata"]["preserved_source"] == "unified_strategy.py"
