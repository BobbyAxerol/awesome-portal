"""Additional fixed-UTC candle loaders; never alias spot data to futures."""
from datetime import datetime, timezone
import json
import os
import sqlite3
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from portal_api.adapters.market_data import (
    CRYPTO_OKX_DATASET_ID,
    OKX_OHLCV_RELEASE_DATASET_ID,
    HistoricalMarketDataProvider,
    MarketDataQuery,
    OkxOhlcv1mLoader,
    UnavailableHistoricalMarketDataProvider,
    market_content_hash,
    normalize_market_frame,
)
from portal_api.adapters.quantbt import QuantBTGateway
from portal_api.domain.errors import DatasetNotFoundError
from strategy.main import generate_delta_rsi_signals
from golden_fixture import GOLDEN_PARAMS

def test_disabled_provider_never_publishes_additional_sources():
    rows=UnavailableHistoricalMarketDataProvider("READER_DISABLED").list_datasets()
    assert len(rows)==1 and rows[0].availability=="unavailable"

def test_loader_selection_mount_absence_and_catalog_scope(tmp_path):
    class Spot:
        NEW_PATH_PARTS=("crypto","binance_spot","1m")
    class Quarterly:
        NEW_PATH_PARTS=("crypto","binance_futures","1m")
        def _discover_symbols(self): return ["BTCUSDT_260626"]
    for parts in (Spot.NEW_PATH_PARTS,Quarterly.NEW_PATH_PARTS):
        for symbol in ("BTCUSDT","BTCUSDT_260626"):
            tmp_path.joinpath(*parts,f"symbol={symbol}","year=2026","month=06").mkdir(parents=True)
    p=HistoricalMarketDataProvider(runtime=SimpleNamespace(storage_root=tmp_path,loader_class=Quarterly,
        additional_loaders=(("crypto-binance-spot-1m",Spot),("crypto-binance-quarterly-1m",Quarterly))))
    assert p._loader_class("crypto-binance-spot-1m") is Spot
    assert p._loader_class("crypto-binance-quarterly-1m") is Quarterly
    assert all(row["contract_kind"] is None for row in p.research_symbol_catalog("crypto-binance-spot-1m"))
    assert [row["symbol"] for row in p.research_symbol_catalog("crypto-binance-quarterly-1m")]==["BTCUSDT_260626"]
    assert all(row.usage_scopes==("backtest","research") for row in p.list_datasets())
    with pytest.raises(DatasetNotFoundError):p._loader_class("browser-path")
    Quarterly.NEW_PATH_PARTS=("not","mounted")
    assert p.list_datasets()[2].availability=="unavailable"

@pytest.mark.skipif(os.getenv("PORTAL_RUN_HMD_REAL_SMOKE")!="1",reason="Opt-in read-only HMD qualification")
@pytest.mark.parametrize("dataset,symbol",[("crypto-binance-spot-1m","BTCUSDT"),("crypto-binance-quarterly-1m","BTCUSDT_260925")])
@pytest.mark.parametrize("timeframe,rows",[("1min",1440),("5min",288),("15min",96),("30min",48),("1h",24),("4h",6),("1D",1)])
def test_installed_additional_reader_exact_utc_bounds_and_hash_oracle(dataset,symbol,timeframe,rows):
    p=HistoricalMarketDataProvider()
    result=p.load(MarketDataQuery(dataset_id=dataset,symbol=symbol,timeframe=timeframe,
        start="2026-08-01T00:00:00Z",end_exclusive="2026-08-02T00:00:00Z"))
    direct=p._loader_class(dataset)().load_resampled(symbol,timeframe=timeframe,
        start_date="2026-08-01T00:00:00Z",end_date="2026-08-01T23:59:59.999999Z",check_val=True,engine="duckdb")
    frame=normalize_market_frame(direct.sort_values("time",kind="stable").rename(columns={"time":"datetime"}).set_index("datetime"))
    assert len(result.frame)==rows
    assert result.content_hash==market_content_hash(frame)
    assert result.descriptor.dataset_id==dataset
    assert str(result.frame.index.tz)=="UTC"
    assert result.load_metadata["provider"]==p._loader_class(dataset).__name__


def test_okx_additional_source_catalog_mount_and_unavailable(tmp_path):
    class Primary:
        NEW_PATH_PARTS = ("crypto", "binance_futures", "1m")
    mount_dir = tmp_path.joinpath(*OkxOhlcv1mLoader.NEW_PATH_PARTS)
    mount_dir.mkdir(parents=True)
    provider = HistoricalMarketDataProvider(
        runtime=SimpleNamespace(storage_root=tmp_path, loader_class=Primary, additional_loaders=((CRYPTO_OKX_DATASET_ID, OkxOhlcv1mLoader),)),
    )
    descs = {d.dataset_id: d for d in provider.list_datasets()}
    okx_desc = descs[CRYPTO_OKX_DATASET_ID]
    assert okx_desc.venue == "OKX"
    assert okx_desc.availability == "available"
    assert okx_desc.unavailable_reason is None
    assert okx_desc.supported_timeframes == ("1min", "5min", "15min", "30min", "1h", "4h", "1D")
    assert okx_desc.usage_scopes == ("backtest", "research")
    assert okx_desc.source_timezone == "UTC"

    mount_dir.rmdir()
    descs_after = {d.dataset_id: d for d in provider.list_datasets()}
    assert descs_after[CRYPTO_OKX_DATASET_ID].availability == "unavailable"
    assert descs_after[CRYPTO_OKX_DATASET_ID].unavailable_reason == "HMD_DATASET_COMPONENT_NOT_MOUNTED"


def test_okx_manifest_pinned_load_and_resample_parity(tmp_path):
    part_rel = "crypto/okx/ohlcv/dataset=okx_ohlcv_1m_v1/snapshot=test/part-0.parquet"
    part_path = tmp_path / part_rel
    part_path.parent.mkdir(parents=True)

    start_ms = int(datetime(2025, 1, 1, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
    rows = []
    for i in range(120):
        base = 50_000.0 + i
        rows.append({
            "time": start_ms + i * 60_000,
            "symbol": "BTC-USDT-SWAP",
            "open": f"{base:.2f}",
            "high": f"{base + 10.0:.2f}",
            "low": f"{base - 5.0:.2f}",
            "close": f"{base + 2.0:.2f}",
            "volume": f"{1.5 + i * 0.01:.4f}",
        })
    pd.DataFrame(rows).to_parquet(part_path, index=False)

    idx_rel = "crypto/okx/ohlcv/dataset=okx_ohlcv_1m_v1/snapshot=test/index.sqlite"
    idx_path = tmp_path / idx_rel
    conn = sqlite3.connect(idx_path)
    try:
        conn.executescript(
            "CREATE TABLE series(id INTEGER PRIMARY KEY, market TEXT, instrument TEXT, kind TEXT, interval TEXT, first_ms INTEGER, last_ms INTEGER);"
            "CREATE TABLE parts(series_id INTEGER, path TEXT, first_ms INTEGER, last_ms INTEGER);"
        )
        conn.execute("INSERT INTO series VALUES (1, 'SWAP', 'BTC-USDT-SWAP', 'bars', '1m', ?, ?)", (start_ms, start_ms + 119 * 60_000))
        conn.execute("INSERT INTO parts VALUES (1, ?, ?, ?)", (part_rel, start_ms, start_ms + 119 * 60_000))
        conn.commit()
    finally:
        conn.close()

    rel_rel = "crypto/okx/ohlcv/dataset=okx_ohlcv_1m_v1/snapshot=test/release.json"
    (tmp_path / rel_rel).write_text(json.dumps({"status": "ACCEPTED_PUBLIC_VENUE_SNAPSHOT", "index": {"path": idx_rel}}), encoding="utf-8")
    meta_dir = tmp_path / "_primus_metadata"
    meta_dir.mkdir(parents=True)
    (meta_dir / "release_manifest.json").write_text(json.dumps({
        "datasets": [{"dataset_id": OKX_OHLCV_RELEASE_DATASET_ID, "release_index_reference": {"path": rel_rel}}]
    }), encoding="utf-8")

    class Primary:
        NEW_PATH_PARTS = ("crypto", "binance_futures", "1m")
    runtime = SimpleNamespace(
        storage_root=tmp_path,
        loader_class=Primary,
        additional_loaders=((CRYPTO_OKX_DATASET_ID, OkxOhlcv1mLoader),),
        provenance=lambda: {"reader_version": "test", "loader_contract": "hmd-loader-v1"},
    )
    duck = HistoricalMarketDataProvider(runtime=runtime, engine="duckdb")
    pds = HistoricalMarketDataProvider(runtime=runtime, engine="pandas")

    catalog = duck.research_symbol_catalog(CRYPTO_OKX_DATASET_ID)
    assert catalog == ({"symbol": "BTC-USDT-SWAP", "contract_kind": "PERPETUAL",
                        "coverage": {"first_month": "2025-01", "last_month": "2025-01", "months": 1, "granularity": "MONTH_PARTITION"}},)

    q = MarketDataQuery(dataset_id=CRYPTO_OKX_DATASET_ID, symbol="btc-usdt-swap", timeframe="1h",
                        start="2025-01-01T00:00:00Z", end_exclusive="2025-01-01T02:00:00Z")
    res_duck = duck.load(q)
    res_pd = pds.load(q)
    assert res_duck.descriptor.venue == "OKX"
    assert res_duck.descriptor.symbol == "BTC-USDT-SWAP"
    assert res_duck.load_metadata["dataset_release_id"] == OKX_OHLCV_RELEASE_DATASET_ID
    assert str(res_duck.frame.index.dtype) == "datetime64[ns, UTC]"
    assert res_duck.frame.index.unit == "ns"
    assert len(res_duck.frame) == 2
    assert res_duck.content_hash == res_pd.content_hash
    assert float(res_duck.frame.iloc[0]["open"]) == pytest.approx(50_000.0)
    assert float(res_duck.frame.iloc[0]["close"]) == pytest.approx(50_061.0)
    assert float(res_duck.frame.iloc[1]["open"]) == pytest.approx(50_060.0)


def test_normalize_market_frame_standardizes_us_index_to_ns_preventing_sharpe_inflation():
    idx_us = pd.date_range("2025-01-01", periods=480, freq="1h", tz="UTC").as_unit("us")
    t = np.arange(480, dtype=np.float64)
    close = 50_000.0 + 180.0 * np.sin(t / 7.0) + 1.5 * t
    raw_us = pd.DataFrame({
        "open": close - 20.0,
        "high": close + 60.0,
        "low": close - 60.0,
        "close": close,
        "volume": 100.0 + 30.0 * np.cos(t / 5.0) ** 2,
    }, index=idx_us)

    normalized = normalize_market_frame(raw_us)
    assert normalized.index.unit == "ns"
    assert str(normalized.index.dtype) == "datetime64[ns, UTC]"

    raw_ns = raw_us.copy()
    raw_ns.index = idx_us.as_unit("ns")
    sig_norm = generate_delta_rsi_signals(normalized, GOLDEN_PARAMS)["pos_weight"]
    sig_ns = generate_delta_rsi_signals(raw_ns, GOLDEN_PARAMS)["pos_weight"]

    account = {"initial_capital": 20_000, "leverage": 3, "alloc_per_trade": 2_000, "fee_rate": 0.0005, "use_funding": False}
    ep_norm = QuantBTGateway().signal_notional_endpoint(**account)
    ep_ns = QuantBTGateway().signal_notional_endpoint(**account)
    ep_norm.backtest(data=normalized, signal=sig_norm)
    ep_ns.backtest(data=raw_ns, signal=sig_ns)
    rep_norm = ep_norm.full_report()
    rep_ns = ep_ns.full_report()
    assert rep_norm["sharpe"] == pytest.approx(rep_ns["sharpe"], rel=1e-12, abs=1e-12)
    assert rep_norm["final_equity"] == pytest.approx(rep_ns["final_equity"], rel=1e-12, abs=1e-12)
    assert abs(rep_norm["sharpe"]) < 50.0


@pytest.mark.skipif(os.getenv("PORTAL_RUN_HMD_REAL_SMOKE") != "1", reason="Opt-in read-only HMD qualification")
def test_installed_okx_reader_real_window_and_ns_index():
    p = HistoricalMarketDataProvider(engine="duckdb")
    result = p.load(MarketDataQuery(
        dataset_id=CRYPTO_OKX_DATASET_ID, symbol="BTC-USDT-SWAP", timeframe="1h",
        start="2026-08-01T00:00:00Z", end_exclusive="2026-08-02T00:00:00Z",
    ))
    assert len(result.frame) == 24
    assert result.descriptor.venue == "OKX"
    assert result.frame.index.unit == "ns"
    assert result.missing_bar_count == 0
    assert result.load_metadata["provider"] == "OkxOhlcv1mLoader"
