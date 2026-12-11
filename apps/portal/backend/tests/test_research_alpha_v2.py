"""Unit tests for Phase 2B Alpha Import v2 (safe imports + .zip QuantBT bundle)."""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest

from portal_api.services.research_alpha_analyzer import analyze_alpha_source
from portal_api.services.research_alpha_bundle import normalize_alpha_zip_bundle

REAL_UPLOADED_ZIP = Path(
    "/home/bobby/.gemini/antigravity/brain/9c6c6a77-2df8-4313-a22e-85fb16e231b8/.user_uploaded/media_1796976929828_479a758b.zip"
)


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
    if not REAL_UPLOADED_ZIP.is_file():
        pytest.skip("uploaded host bundle absent in isolated CI")
    result = normalize_alpha_zip_bundle(REAL_UPLOADED_ZIP.read_bytes(), "v2_1_q130_standalone_1h_antichase_okx.zip")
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
