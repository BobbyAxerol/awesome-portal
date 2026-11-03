"""S12-A3 W2B · F10b (A3 §7.4): the p17 child publishes the engine's own order refusals.

A run whose every order the engine refused (``REJECT_INSUFFICIENT_MARGIN``)
completes its computation with flat equity, which reads like "no signal". The
engine already returns the facts in ``result.diagnostics`` (``rejected_orders``,
``reject_code`` and ``turnover`` per bar); the child now copies them, counted,
into the P13 evidence source as ``execution_refusals``. Nothing is inferred
from equity, and the engine call, its sizing and its accounting are unchanged.

These run the real child function with the pinned QuantBT on the golden tape
(``execute_receipt`` itself needs ``/proc``, so they call the p17 function).
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from portal_api.domain.research_imported_alpha_profile import (
    IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
    IMPORTED_ALPHA_ADAPTER_ID,
    IMPORTED_ALPHA_PROFILE_DIGEST,
    IMPORTED_ALPHA_PROFILE_ID,
)
from portal_api.workers.research_child import _run_p17_imported_signal_notional

BACKEND_ROOT = Path(__file__).parents[1]
MARKET_PATH = BACKEND_ROOT / "tests" / "fixtures" / "golden_market.parquet"

SOURCE = '''ALPHA_CONTRACT = {
    "schema_version": "research.alpha-source.v1",
    "version": "0.3.0",
    "entrypoint": "generate_signals",
    "timeframes": ["1h"],
    "required_columns": ["open", "high", "low", "close", "volume"],
    "warmup_bars": 2,
    "determinism": {"seed_required": True},
    "parameter_space": {"scale": {"kind": "fixed", "value": SCALE}},
}
def generate_signals(context):
    history = context["history"]["close"]
    direction = 1 if history[-1] >= history[-2] else -1
    return {
        "schema_version": "research.imported-signal-notional-output.v1",
        "signal_notional": direction * context["parameters"]["scale"],
    }
'''


def _run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, scale: int) -> dict:
    source_bytes = SOURCE.replace("SCALE", str(scale)).encode("utf-8")
    source = tmp_path / f"alpha_{scale}.py"
    source.write_bytes(source_bytes)
    os.chmod(source, 0o600)
    monkeypatch.setenv("TMPDIR", str(tmp_path))
    return _run_p17_imported_signal_notional({
        "schema_version": "research.p06.child-receipt.v1",
        "task": "P17_IMPORTED_SIGNAL_NOTIONAL",
        "job_id": "rjob_f10b", "run_id": "rrun_f10b", "worker_attempt_id": "rwa_f10b", "lease_epoch": 1,
        "market_path": str(MARKET_PATH), "source_path": str(source),
        "source_digest": hashlib.sha256(source_bytes).hexdigest(), "entrypoint": "generate_signals",
        "parameters": {"scale": scale}, "random_seed": 7, "artifact_root": str(tmp_path / "artifacts"),
        "oos_start_utc_ms": 0,
        "execution_adapter_id": IMPORTED_ALPHA_ADAPTER_ID, "adapter_contract_digest": IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        "execution_profile_id": IMPORTED_ALPHA_PROFILE_ID, "execution_profile_digest": IMPORTED_ALPHA_PROFILE_DIGEST,
    })


def _engine_facts(scale: int) -> dict:
    """The same engine call the child makes, read here independently of the child's helper."""
    from portal_api.adapters.quantbt import QuantBTGateway

    market = pd.read_parquet(MARKET_PATH)
    close = market["close"].to_numpy()
    signal = np.zeros(len(market))
    for index in range(2, len(market)):
        signal[index] = scale if close[index] >= close[index - 1] else -scale
    endpoint = QuantBTGateway().signal_notional_endpoint(
        initial_capital=20_000, leverage=3, alloc_per_trade=2_000, fee_rate=0.0005, use_funding=False,
    )
    result = endpoint.backtest(data=market, signal=pd.Series(signal, index=market.index, dtype="float64"))
    diagnostics = result.diagnostics
    return {
        "rejected": int(diagnostics["rejected_orders"].sum()),
        "rejected_bars": int((diagnostics["rejected_orders"] > 0).sum()),
        "filled_bars": int((diagnostics["turnover"] > 0).sum()),
        "codes": sorted({int(code) for code in diagnostics["reject_code"] if int(code) != 0}),
        "final_equity": float(result.full_report()["final_equity"]),
    }


def test_a_run_whose_every_order_is_refused_publishes_the_refusal_facts(tmp_path, monkeypatch) -> None:
    output = _run(tmp_path, monkeypatch, scale=1000)  # the old template default: 1 000 × 2 000 USD per order
    engine = _engine_facts(1000)
    refusals = output["evidence_source"]["execution_refusals"]
    assert refusals == {
        "schema_version": "research.p13.execution-refusals.v1",
        "state": "PUBLISHED",
        "reason_code": None,
        "scope": "FULL_CHILD_TAPE",
        "source_locator": "quantbt.result.diagnostics",
        "rejected_orders": str(engine["rejected"]),
        "rejected_bars": str(engine["rejected_bars"]),
        "filled_bars": "0",
        "reject_codes": [{"code": 1, "name": "REJECT_INSUFFICIENT_MARGIN"}],
    }
    assert engine["rejected"] > 0 and engine["filled_bars"] == 0
    # The computation itself is unchanged: same engine numbers, flat equity, nothing inferred from it.
    assert output["final_equity"] == engine["final_equity"] == 20_000.0
    assert output["evidence_source"]["direct"]["final_equity"] == output["evidence_source"]["direct"]["initial_equity"]


def test_a_sized_run_publishes_no_refusal_and_its_fills(tmp_path, monkeypatch) -> None:
    output = _run(tmp_path, monkeypatch, scale=1)
    engine = _engine_facts(1)
    refusals = output["evidence_source"]["execution_refusals"]
    assert refusals["state"] == "PUBLISHED"
    assert refusals["rejected_orders"] == "0"
    assert refusals["reject_codes"] == []
    assert refusals["filled_bars"] == str(engine["filled_bars"]) != "0"
    assert output["final_equity"] == engine["final_equity"]


def test_the_refusal_block_stays_inside_the_bounded_evidence_receipt(tmp_path, monkeypatch) -> None:
    source = _run(tmp_path, monkeypatch, scale=1000)["evidence_source"]
    core = {key: value for key, value in source.items() if key != "enriched_analysis"}
    assert len(json.dumps(core, separators=(",", ":")).encode()) <= 24 * 1024
    assert len(json.dumps(source["execution_refusals"], separators=(",", ":")).encode()) <= 512
