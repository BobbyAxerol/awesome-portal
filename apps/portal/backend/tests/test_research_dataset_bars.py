"""A3 U-R5 · bounded dataset bars over the approved HMD reader (synthetic provider; the real reader is a cell receipt)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import threading
import time
from types import SimpleNamespace

import httpx
import pandas as pd
import pytest
from fastapi import FastAPI

from portal_api.adapters.market_data import DatasetDescriptor, fixed_interval_milliseconds
from portal_api.domain.errors import DatasetNotFoundError
from portal_api.services.research_dataset_bars import (
    MAXIMUM_BARS_PER_SECTION, DatasetBarsError, read_dataset_bars,
)

HOUR = 3_600_000
BASE = 1782864000000  # 2026-07-01T00:00:00Z, a UTC hour boundary
DIGEST = "a" * 64


class Provider:
    """Hourly bars from BASE; `missing` slots are absent (a real gap), values are exact binary floats."""

    def __init__(self, *, missing=(5,), as_of=BASE + 100 * HOUR, failure=None, timezone="UTC", dataset="crypto-binance-1m"):
        self.missing, self.as_of, self.failure = set(missing), as_of, failure
        self.dataset, self.timezone = dataset, timezone
        self.calls = []
        self._runtime = SimpleNamespace(manifest_digest=DIGEST, dataset_release_id="binance_perpetual_spot_quarterly",
            reader_version="0.1.0rc3")

    def list_datasets(self):
        return (DatasetDescriptor(dataset_id=self.dataset, symbol=None, venue="BINANCE", timeframe=None,
            supported_timeframes=("1h",), source_class="historical_market_data", source_timezone=self.timezone),)

    def load(self, query):
        self.calls.append(query)
        if self.failure:
            raise self.failure
        start, end = pd.Timestamp(query.start), pd.Timestamp(query.end_exclusive)
        step = pd.Timedelta(fixed_interval_milliseconds(query.timeframe), "ms")
        stamps = [t for t in pd.date_range(start, end - step, freq=step)
            if (t.value // 1_000_000 - BASE) // HOUR not in self.missing]
        if not stamps:
            raise DatasetNotFoundError("no closed historical bars in the bounded source range")
        rows = [{"open": 100.5 + i, "high": 101.25 + i, "low": 99.75 + i, "close": 100.0 + i, "volume": 0.125 * (i + 1)}
            for i, _ in enumerate(stamps)]
        frame = pd.DataFrame(rows, index=pd.DatetimeIndex(stamps))
        return SimpleNamespace(frame=frame, load_metadata={"observed_as_of_utc_ms": self.as_of,
            "clock_basis": "UTC_FIXED_INTERVAL_OPEN_TIME_V1", "closed_bar_policy": "INTERVAL_END_AT_OR_BEFORE_AS_OF_V1"})


def read(provider=None, **overrides):
    values = dict(dataset_id="crypto-binance-1m", symbol="BTCUSDT", timeframe="1h", start_utc_ms=BASE + 3 * HOUR,
        end_exclusive_utc_ms=BASE + 9 * HOUR, warmup_bars=2, max_bars=2048, expected_source_digest=None)
    values.update(overrides)
    return read_dataset_bars(provider or Provider(), **values)


def test_viewport_warmup_gaps_and_receipt_are_separate_and_exact():
    provider = Provider()
    result = read(provider)
    assert result["schema_version"] == "research.dataset-bars.v1"
    assert result["interval_ms"] == HOUR
    assert result["clock"] == {"basis": "UTC_FIXED_INTERVAL_OPEN_TIME_V1", "interval_convention": "OPEN_TIME_HALF_OPEN_V1",
        "closed_bar_policy": "INTERVAL_END_AT_OR_BEFORE_AS_OF_V1", "as_of_utc_ms": BASE + 100 * HOUR}
    assert result["source"] == {"source_digest": f"sha256:{DIGEST}", "dataset_release_id": "binance_perpetual_spot_quarterly",
        "reader_version": "0.1.0rc3"}
    assert result["units"]["state"] == "NOT_PUBLISHED" and result["units"]["value_encoding"] == "FLOAT64_SHORTEST_DECIMAL_V1"
    # One source query: warmup start .. viewport end, nothing wider.
    assert len(provider.calls) == 1
    assert provider.calls[0].start == pd.Timestamp(BASE + HOUR, unit="ms", tz="UTC")
    assert provider.calls[0].end_exclusive == pd.Timestamp(BASE + 9 * HOUR, unit="ms", tz="UTC")
    warmup, viewport = result["warmup"], result["viewport"]
    assert (warmup["start_utc_ms"], warmup["end_exclusive_utc_ms"], warmup["requested_bars"]) == (BASE + HOUR, BASE + 3 * HOUR, 2)
    assert [bar["t_open_utc_ms"] for bar in warmup["bars"]] == [BASE + HOUR, BASE + 2 * HOUR]
    assert [bar["t_open_utc_ms"] for bar in viewport["bars"]] == [BASE + h * HOUR for h in (3, 4, 6, 7, 8)]
    # The missing slot 5 is reported, never filled.
    assert viewport["gaps"] == [{"start_inclusive_utc_ms": BASE + 5 * HOUR, "end_exclusive_utc_ms": BASE + 6 * HOUR, "missing_bars": 1}]
    assert warmup["gaps"] == []
    assert viewport["bars"][0] == {"t_open_utc_ms": BASE + 3 * HOUR, "open": "102.5", "high": "103.25", "low": "101.75",
        "close": "102", "volume": "0.375"}
    assert (viewport["truncated"], viewport["next_start_utc_ms"], viewport["unclosed_from_utc_ms"]) == (False, None, None)
    canonical = json.dumps([warmup["bars"], viewport["bars"]], sort_keys=True, separators=(",", ":"))
    assert result["content_digest"] == "sha256:" + hashlib.sha256(canonical.encode()).hexdigest()
    assert read(Provider())["content_digest"] == result["content_digest"]


def test_max_bars_cuts_the_viewport_and_names_where_it_continues():
    result = read(max_bars=2)
    viewport = result["viewport"]
    assert [bar["t_open_utc_ms"] for bar in viewport["bars"]] == [BASE + 3 * HOUR, BASE + 4 * HOUR]
    assert (viewport["end_exclusive_utc_ms"], viewport["truncated"], viewport["next_start_utc_ms"]) == (BASE + 5 * HOUR, True, BASE + 5 * HOUR)


def test_bars_whose_interval_has_not_closed_are_not_served():
    provider = Provider(as_of=BASE + 7 * HOUR + 30 * 60_000)
    viewport = read(provider)["viewport"]
    assert [bar["t_open_utc_ms"] for bar in viewport["bars"]] == [BASE + h * HOUR for h in (3, 4, 6)]
    assert viewport["unclosed_from_utc_ms"] == BASE + 7 * HOUR
    # Not a gap: the slots after the as-of are unknown, not missing.
    assert viewport["gaps"] == [{"start_inclusive_utc_ms": BASE + 5 * HOUR, "end_exclusive_utc_ms": BASE + 6 * HOUR, "missing_bars": 1}]


def test_empty_window_is_a_typed_empty_read_with_the_whole_range_as_gap():
    provider = Provider(missing=range(0, 100))
    result = read(provider, warmup_bars=0)
    assert result["viewport"]["bars"] == [] and result["reason_code"] == "DATASET_BARS_NONE_IN_WINDOW"
    assert result["viewport"]["gaps"] == [{"start_inclusive_utc_ms": BASE + 3 * HOUR, "end_exclusive_utc_ms": BASE + 9 * HOUR, "missing_bars": 6}]


@pytest.mark.parametrize("overrides, code", [
    ({"start_utc_ms": BASE + 3 * HOUR + 1}, "DATASET_BARS_RANGE_INVALID"),
    ({"end_exclusive_utc_ms": BASE + 3 * HOUR}, "DATASET_BARS_RANGE_INVALID"),
    ({"max_bars": MAXIMUM_BARS_PER_SECTION + 1}, "DATASET_BARS_REQUEST_TOO_LARGE"),
    ({"warmup_bars": MAXIMUM_BARS_PER_SECTION + 1}, "DATASET_BARS_REQUEST_TOO_LARGE"),
    ({"timeframe": "1mo"}, "DATASET_BARS_RANGE_INVALID"),
])
def test_invalid_and_too_large_requests_are_refused_before_any_read(overrides, code):
    provider = Provider()
    with pytest.raises(DatasetBarsError) as raised:
        read(provider, **overrides)
    assert raised.value.code == code and raised.value.status == 400
    assert provider.calls == []


def test_a_long_span_is_clamped_to_the_source_ceiling_not_loaded_whole():
    provider = Provider(as_of=BASE + 400 * 24 * HOUR)
    result = read(provider, timeframe="1d", start_utc_ms=BASE, end_exclusive_utc_ms=BASE + 2000 * 24 * HOUR, warmup_bars=0, max_bars=2048)
    end = provider.calls[0].end_exclusive.value // 1_000_000
    assert end - BASE == 366 * 24 * HOUR and len(result["viewport"]["bars"]) == 366
    assert result["viewport"]["truncated"] is True and result["viewport"]["next_start_utc_ms"] == end


def test_a_changed_source_revision_is_refused():
    provider = Provider()
    with pytest.raises(DatasetBarsError) as raised:
        read(provider, expected_source_digest="sha256:" + "b" * 64)
    assert (raised.value.code, raised.value.status) == ("DATASET_BARS_SOURCE_REVISION_CHANGED", 409)
    assert provider.calls == []
    assert read(provider, expected_source_digest=f"sha256:{DIGEST}")["viewport"]["bars"]


def test_unpublished_source_revision_is_unavailable_not_guessed():
    provider = Provider()
    provider._runtime = None
    with pytest.raises(DatasetBarsError) as raised:
        read(provider)
    assert (raised.value.code, raised.value.status) == ("DATASET_BARS_SOURCE_REVISION_UNPUBLISHED", 503)


def test_a_non_utc_source_is_not_read_as_utc_naive():
    provider = Provider(dataset="vn-stock-daily", timezone="Asia/Ho_Chi_Minh")
    with pytest.raises(DatasetBarsError) as raised:
        read(provider, dataset_id="vn-stock-daily")
    assert (raised.value.code, raised.value.status) == ("DATASET_BARS_CLOCK_NOT_SUPPORTED", 409)
    assert provider.calls == []


def test_unknown_dataset_and_reader_failure_are_distinct():
    with pytest.raises(DatasetBarsError) as unknown:
        read(dataset_id="crypto-unknown")
    assert (unknown.value.code, unknown.value.status) == ("DATASET_BARS_DATASET_NOT_FOUND", 404)
    with pytest.raises(DatasetBarsError) as failed:
        read(Provider(failure=OSError("disk")))
    assert (failed.value.code, failed.value.status) == ("DATASET_BARS_SOURCE_UNAVAILABLE", 503)


def _principal(secret: str) -> dict[str, str]:
    payload = {"principalId": "a3-test", "username": "a3-test", "role": "USER", "authnMethods": ["portal_session"],
        "exp": int(time.time()) + 60, "policyVersion": "auth-policy-v1"}
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    signature = base64.urlsafe_b64encode(hmac.new(secret.encode(), encoded.encode(), hashlib.sha256).digest()).decode().rstrip("=")
    return {"x-portal-principal": f"{encoded}.{signature}"}


@pytest.mark.anyio
async def test_internal_route_requires_the_signed_principal_and_maps_refusals(monkeypatch):
    from portal_api.api.routes_research_internal import router
    secret = "a3-test-private-principal-secret"
    monkeypatch.setenv("INTERNAL_PRINCIPAL_SECRET", secret)
    provider = Provider()
    app = FastAPI()
    app.state.market_data_provider = provider
    app.include_router(router)
    params = {"dataset_id": "crypto-binance-1m", "symbol": "BTCUSDT", "timeframe": "1h", "start_utc_ms": BASE + 3 * HOUR,
        "end_exclusive_utc_ms": BASE + 9 * HOUR, "warmup_bars": 2, "max_bars": 2048}
    headers = _principal(secret)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get("/internal/research/dataset-bars", params=params)).status_code == 401
        assert (await client.get("/internal/research/dataset-bars", params=params, headers={"x-portal-principal": "x.y"})).status_code == 401
        assert provider.calls == []
        ok = await client.get("/internal/research/dataset-bars", params=params, headers=headers)
        invalid = await client.get("/internal/research/dataset-bars", params={**params, "start_utc_ms": BASE + 1}, headers=headers)
        changed = await client.get("/internal/research/dataset-bars", params={**params, "expected_source_digest": "sha256:" + "c" * 64}, headers=headers)
        oversized = await client.get("/internal/research/dataset-bars", params={**params, "max_bars": 5000}, headers=headers)
    assert ok.status_code == 200, ok.text
    assert ok.headers["cache-control"] == "no-store"
    assert ok.json()["viewport"]["gaps"][0]["missing_bars"] == 1
    assert (invalid.status_code, invalid.json()["detail"]["reason_code"]) == (400, "DATASET_BARS_RANGE_INVALID")
    assert (changed.status_code, changed.json()["detail"]["reason_code"]) == (409, "DATASET_BARS_SOURCE_REVISION_CHANGED")
    assert oversized.status_code in (400, 422)


@pytest.mark.anyio
async def test_reads_beyond_the_concurrency_bound_are_shed_not_queued(monkeypatch):
    from portal_api.api.routes_research_internal import router
    from portal_api.services import research_dataset_bars as module
    secret = "a3-test-private-principal-secret"
    monkeypatch.setenv("INTERNAL_PRINCIPAL_SECRET", secret)
    monkeypatch.setattr(module, "_READS", threading.BoundedSemaphore(1))
    module._READS.acquire()
    app = FastAPI()
    app.state.market_data_provider = Provider()
    app.include_router(router)
    params = {"dataset_id": "crypto-binance-1m", "symbol": "BTCUSDT", "timeframe": "1h", "start_utc_ms": BASE + 3 * HOUR,
        "end_exclusive_utc_ms": BASE + 9 * HOUR}
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            busy = await client.get("/internal/research/dataset-bars", params=params, headers=_principal(secret))
    finally:
        module._READS.release()
    assert (busy.status_code, busy.json()["detail"]["reason_code"]) == (503, "DATASET_BARS_BUSY")
    assert app.state.market_data_provider.calls == []


@pytest.fixture
def anyio_backend():
    return "asyncio"
