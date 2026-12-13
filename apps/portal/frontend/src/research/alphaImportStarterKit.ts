/**
 * Self-contained Alpha Import Starter Kit & QuantBT 1.3.0 Gate Contract downloads.
 * Pure browser-side generation (STORE method 0 ZIP) with zero network dependencies.
 */

export const UNIFIED_STRATEGY_TEMPLATE_PY = `"""QuantBT 1.3.0 Multi-Class Unified Strategy Template (research.alpha-source.v2).

Causal, single-file object-oriented architecture compatible with:
  1. Portal 7-Gate Static + Confined Import Sandbox (unified_strategy.py)
  2. Walk-Forward Optimization (WFO IMPORTED_SEARCH) via numeric parameter_space
  3. Full QuantBT 1.3.0 Capabilities: signal_notional, pct_equity, intrabar_bracket,
     dca_ladder, fill_replay, portfolio (multi-symbol), basket, arbitrage & Mode 5.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd

ALPHA_CONTRACT = {
    "schema_version": "research.alpha-source.v2",
    "version": "1.0.0",
    "entrypoint": "generate_signals",
    "timeframes": ["1h", "4h", "8h"],
    "default_timeframe": "4h",
    "required_columns": ["open", "high", "low", "close", "volume"],
    "warmup_bars": 96,
    "determinism": {"seed_required": True},
    "supported_endpoint_ids": [
        "signal_notional",
        "pct_equity",
        "intrabar_bracket",
        "dca_ladder",
        "fill_replay",
        "portfolio",
        "basket",
        "arbitrage",
    ],
    "structural_contract": {
        "architecture": "unified_strategy_multiclass_v2",
        "quantbt_version": "1.3.0",
        "strategy_name": "unified_strategy_template",
        "multi_symbol_ready": True,
        "classes": [
            "StrategyParameters",
            "IndicatorEngine",
            "RegimeClassifier",
            "SignalModel",
            "RiskEnvelope",
            "PortfolioAllocator",
            "UnifiedStrategy",
        ],
    },
    "execution_contracts": {
        "venue": "OKX",
        "margin_mode": "CROSS",
        "oms_mode": "NETTING",
        "default_leverage": 3.0,
        "intrabar_level_mode": "price_distance",
        "portfolio_mode": "longshort",
        "portfolio_sizing": "signal_notional",
    },
    "output_contract": {
        "columns": [
            "entry_signal",
            "entry_size",
            "stop_value",
            "take_profit_value",
            "trailing_value",
            "exit_long",
            "exit_short",
            "pos_weight",
            "regime_code",
        ],
    },
    "version_note": "QuantBT 1.3.0 structured multi-class unified_strategy.py template (WFO + Portfolio/Multi-Symbol + Mode 5 ready).",
    "parameter_space": {
        "fast_len": {"kind": "int_range", "low": 8, "high": 24, "step": 2},
        "slow_len": {"kind": "int_range", "low": 26, "high": 72, "step": 4},
        "atr_len": {"kind": "fixed", "value": 14},
        "regime_er_min": {"kind": "float_range", "low": 0.15, "high": 0.45, "step": 0.05},
        "atr_sl_mult": {"kind": "float_range", "low": 1.2, "high": 3.0, "step": 0.2},
        "tp_atr_mult": {"kind": "float_range", "low": 3.0, "high": 10.0, "step": 1.0},
        "trail_atr_mult": {"kind": "float_range", "low": 1.5, "high": 4.5, "step": 0.5},
        "target_vol_pct": {"kind": "fixed", "value": 2.5},
    },
}


@dataclass(frozen=True)
class StrategyParameters:
    """Typed, numeric-only parameter container with safe defaults."""

    fast_len: int
    slow_len: int
    atr_len: int
    regime_er_min: float
    atr_sl_mult: float
    tp_atr_mult: float
    trail_atr_mult: float
    target_vol_pct: float
    warmup_bars: int

    @staticmethod
    def from_mapping(params: dict[str, Any] | None) -> "StrategyParameters":
        cfg = dict(params or {})
        fast_len = max(2, int(cfg.get("fast_len", 12)))
        slow_len = max(fast_len + 4, int(cfg.get("slow_len", 42)))
        atr_len = max(4, int(cfg.get("atr_len", 14)))
        return StrategyParameters(
            fast_len=fast_len,
            slow_len=slow_len,
            atr_len=atr_len,
            regime_er_min=float(cfg.get("regime_er_min", 0.25)),
            atr_sl_mult=float(cfg.get("atr_sl_mult", 1.8)),
            tp_atr_mult=float(cfg.get("tp_atr_mult", 6.0)),
            trail_atr_mult=float(cfg.get("trail_atr_mult", 2.5)),
            target_vol_pct=float(cfg.get("target_vol_pct", 2.5)),
            warmup_bars=max(96, slow_len + atr_len + 4),
        )


class IndicatorEngine:
    """Strictly causal vectorized OHLCV feature extractors (no negative shifts)."""

    @staticmethod
    def ema(series: np.ndarray, length: int) -> np.ndarray:
        n = len(series)
        out = np.empty(n, dtype=np.float64)
        if n == 0:
            return out
        out[0] = float(series[0])
        alpha = 2.0 / (float(max(1, length)) + 1.0)
        one_minus = 1.0 - alpha
        for i in range(1, n):
            out[i] = alpha * float(series[i]) + one_minus * out[i - 1]
        return out

    @staticmethod
    def atr(high: np.ndarray, low: np.ndarray, close: np.ndarray, length: int) -> np.ndarray:
        n = len(close)
        tr = np.zeros(n, dtype=np.float64)
        if n == 0:
            return tr
        tr[0] = max(float(high[0] - low[0]), 0.0)
        for i in range(1, n):
            hl = float(high[i] - low[i])
            hc = abs(float(high[i] - close[i - 1]))
            lc = abs(float(low[i] - close[i - 1]))
            tr[i] = max(hl, hc, lc)
        return IndicatorEngine.ema(tr, length)

    @staticmethod
    def efficiency_ratio(close: np.ndarray, window: int) -> np.ndarray:
        n = len(close)
        if n == 0:
            return np.zeros(0, dtype=np.float64)
        cs = pd.Series(close, dtype=np.float64)
        net = (cs - cs.shift(window)).abs()
        path = cs.diff().abs().rolling(window, min_periods=window).sum().clip(lower=1e-12)
        return (net / path).fillna(0.0).to_numpy(dtype=np.float64)


class RegimeClassifier:
    """Causal trend + efficiency regime state aligned with QuantBT Regime Intelligence."""

    @staticmethod
    def classify(ema_fast: np.ndarray, ema_slow: np.ndarray, er: np.ndarray, er_min: float) -> np.ndarray:
        n = len(ema_fast)
        regime = np.zeros(n, dtype=np.int64)
        if n == 0:
            return regime
        trending = er >= er_min
        regime = np.where(trending & (ema_fast > ema_slow), 1, np.where(trending & (ema_fast < ema_slow), -1, 0))
        return regime.astype(np.int64)


class SignalModel:
    """Generates causal directional entry impulses and structural exit conditions."""

    @staticmethod
    def generate(
        ema_fast: np.ndarray,
        ema_slow: np.ndarray,
        regime_code: np.ndarray,
        warmup_bars: int,
    ) -> dict[str, np.ndarray]:
        n = len(ema_fast)
        diff = ema_fast - ema_slow
        prev_diff = np.empty(n, dtype=np.float64)
        if n > 0:
            prev_diff[0] = 0.0
        if n > 1:
            prev_diff[1:] = diff[:-1]

        idx = np.arange(n)
        eligible = idx >= warmup_bars
        long_entry = eligible & (prev_diff <= 0.0) & (diff > 0.0) & (regime_code >= 0)
        short_entry = eligible & (prev_diff >= 0.0) & (diff < 0.0) & (regime_code <= 0)
        entry_signal = long_entry.astype(np.float64) - short_entry.astype(np.float64)

        exit_long = eligible & (diff < 0.0) & (entry_signal <= 0.0)
        exit_short = eligible & (diff > 0.0) & (entry_signal >= 0.0)
        return {
            "entry_signal": entry_signal,
            "exit_long": exit_long.astype(bool),
            "exit_short": exit_short.astype(bool),
        }


class RiskEnvelope:
    """Computes volatility-targeted sizing and causal intrabar SL/TP/trailing distances."""

    @staticmethod
    def compute(
        close: np.ndarray,
        atr: np.ndarray,
        entry_signal: np.ndarray,
        cfg: StrategyParameters,
    ) -> dict[str, np.ndarray]:
        n = len(close)
        safe_close = np.where(close > 1e-12, close, 1.0)
        atr_pct = (atr * 100.0) / safe_close
        raw_size = np.divide(cfg.target_vol_pct, atr_pct, out=np.ones(n, dtype=np.float64), where=atr_pct > 1e-9)
        active = entry_signal != 0.0
        entry_size = np.where(active, np.clip(raw_size, 0.35, 1.45), 0.0)
        stop_value = np.where(active, np.clip(atr * cfg.atr_sl_mult, 1e-6, 0.35 * safe_close), 0.0)
        take_profit_value = np.where(active, np.clip(atr * cfg.tp_atr_mult, 1e-6, 0.80 * safe_close), 0.0)
        trailing_value = np.where(active, np.clip(atr * cfg.trail_atr_mult, 1e-6, 0.45 * safe_close), 0.0)
        return {
            "entry_size": entry_size,
            "stop_value": stop_value,
            "take_profit_value": take_profit_value,
            "trailing_value": trailing_value,
        }


class PortfolioAllocator:
    """Builds causal continuous pos_weight series for vector/WFO and Portfolio Multi-Symbol routes."""

    @staticmethod
    def build_pos_weight(
        high: np.ndarray,
        low: np.ndarray,
        close: np.ndarray,
        signals: dict[str, np.ndarray],
        risk: dict[str, np.ndarray],
        warmup_bars: int,
    ) -> np.ndarray:
        n = len(close)
        pos = np.zeros(n, dtype=np.float64)
        entry_signal = signals["entry_signal"]
        exit_long = signals["exit_long"]
        exit_short = signals["exit_short"]
        stop_vals = risk["stop_value"]
        tp_vals = risk["take_profit_value"]
        sizes = risk["entry_size"]

        state = 0.0
        anchor_px = 0.0
        sl_dist = 0.0
        tp_dist = 0.0
        for i in range(n):
            if i < warmup_bars:
                pos[i] = 0.0
                continue
            if state > 0.0:
                if bool(exit_long[i]) or (sl_dist > 0.0 and low[i] <= anchor_px - sl_dist) or (tp_dist > 0.0 and high[i] >= anchor_px + tp_dist):
                    state = 0.0
            elif state < 0.0:
                if bool(exit_short[i]) or (sl_dist > 0.0 and high[i] >= anchor_px + sl_dist) or (tp_dist > 0.0 and low[i] <= anchor_px - tp_dist):
                    state = 0.0

            sig = float(entry_signal[i])
            if sig != 0.0:
                weight = max(0.25, min(1.5, float(sizes[i]) if sizes[i] > 0.0 else 1.0))
                state = weight if sig > 0.0 else -weight
                anchor_px = float(close[i])
                sl_dist = float(stop_vals[i])
                tp_dist = float(tp_vals[i])
            pos[i] = state
        return np.clip(pos, -1.5, 1.5)


class UnifiedStrategy:
    """Top-level strategy orchestrator composing indicators, regime, signals, risk & allocation."""

    def __init__(self, cfg: StrategyParameters) -> None:
        self.cfg = cfg

    def evaluate(self, df: pd.DataFrame) -> pd.DataFrame:
        high = df["high"].to_numpy(dtype=np.float64)
        low = df["low"].to_numpy(dtype=np.float64)
        close = df["close"].to_numpy(dtype=np.float64)

        ema_fast = IndicatorEngine.ema(close, self.cfg.fast_len)
        ema_slow = IndicatorEngine.ema(close, self.cfg.slow_len)
        atr = IndicatorEngine.atr(high, low, close, self.cfg.atr_len)
        er = IndicatorEngine.efficiency_ratio(close, self.cfg.atr_len)
        regime_code = RegimeClassifier.classify(ema_fast, ema_slow, er, self.cfg.regime_er_min)
        signals = SignalModel.generate(ema_fast, ema_slow, regime_code, self.cfg.warmup_bars)
        risk = RiskEnvelope.compute(close, atr, signals["entry_signal"], self.cfg)
        pos_weight = PortfolioAllocator.build_pos_weight(high, low, close, signals, risk, self.cfg.warmup_bars)

        out = pd.DataFrame(index=df.index)
        out["entry_signal"] = signals["entry_signal"]
        out["entry_size"] = risk["entry_size"]
        out["stop_value"] = risk["stop_value"]
        out["take_profit_value"] = risk["take_profit_value"]
        out["trailing_value"] = risk["trailing_value"]
        out["exit_long"] = signals["exit_long"]
        out["exit_short"] = signals["exit_short"]
        out["pos_weight"] = pos_weight
        out["regime_code"] = regime_code.astype(np.float64)
        return out

    @staticmethod
    def run(df: pd.DataFrame, params: dict[str, Any] | None = None) -> pd.DataFrame:
        strategy = UnifiedStrategy(StrategyParameters.from_mapping(params))
        return strategy.evaluate(df)


def generate_signals(df: pd.DataFrame, params: dict[str, object]) -> pd.DataFrame:
    """Portal entrypoint: delegates to UnifiedStrategy for single & multi-symbol QuantBT routes."""
    return UnifiedStrategy.run(df, params)
`;

export const ALPHA_TEMPLATE_V2_PY = UNIFIED_STRATEGY_TEMPLATE_PY;

export const README_AGENT_REPLICATION_MD = `# Portal Alpha Import Starter Kit (QuantBT 1.3.0 · Unified Strategy v2)

Use this kit so researchers and AI coding agents can structure any strategy into ONE clean, modular **\`unified_strategy.py\`** file (\`research.alpha-source.v2\`) that passes all **7 fail-closed Portal Import Gates**, activates via Bobby/Stan technical approval, and runs across every QuantBT 1.3.0 profile.

---

## 1. Unified Multi-Class Architecture (\`unified_strategy.py\`)

Recommended class layout inside a single self-contained \`.py\` file:
- \`StrategyParameters\` (\`@dataclass(frozen=True)\` + \`@staticmethod def from_mapping(params)\`) — typed numeric parameter resolution
- \`IndicatorEngine\` — causal OHLCV indicators (zero negative shifts or lookahead)
- \`RegimeClassifier\` — causal trend / volatility regime state
- \`SignalModel\` — directional entry impulses (\`entry_signal\`) & structural exits (\`exit_long\`, \`exit_short\`)
- \`RiskEnvelope\` — ATR / vol-targeted \`entry_size\`, \`stop_value\`, \`take_profit_value\`, \`trailing_value\`
- \`PortfolioAllocator\` — stateful causal \`pos_weight\` for vector/WFO and multi-symbol portfolio weights
- \`UnifiedStrategy\` — top-level orchestrator invoked by \`def generate_signals(df, params)\`

---

## 2. How \`ALPHA_CONTRACT\` Unlocks QuantBT 1.3.0 Capabilities & Routes

Declare a top-level literal \`ALPHA_CONTRACT = {...}\` dict with ALL required fields plus QuantBT 1.3.0 route declarations:

| Field / Column | What It Declares | Unlocks / Controls |
|---|---|---|
| \`schema_version\` | \`"research.alpha-source.v2"\` | Enables 64 params, safe scientific imports, multi-class sandbox & Q130 routes |
| \`version\` | \`"1.0.0"\` (semver) | Immutable AlphaVersion identity |
| \`entrypoint\` | \`"generate_signals"\` | Must match top-level \`def generate_signals(df, params)\` |
| \`timeframes\` / \`default_timeframe\` | e.g. \`["1h", "4h", "8h"]\` | Permitted bar intervals in New Run |
| \`required_columns\` | Subset of \`["open","high","low","close","volume"]\` | Dataset bar binding at preflight |
| \`warmup_bars\` | \`1 <= warmup_bars <= 4096\` | Predecessor bars loaded before fold 1; \`>= 1\` required for WFO |
| \`determinism\` | \`{"seed_required": True}\` | Enforces deterministic seed propagation |
| \`parameter_space\` | Strictly numeric \`int_range\`, \`float_range\`, \`categorical\`, \`fixed\` | Keep \`<= 32\` total and \`<= 8\` tunable params for WFO + Mode 5 parity; encode booleans as \`0\`/\`1\` |
| \`supported_endpoint_ids\` | \`["signal_notional","pct_equity","intrabar_bracket","dca_ladder","fill_replay","portfolio","basket","arbitrage"]\` | Documents supported QuantBT 1.3.0 endpoints & surfaces readiness in UI |
| \`structural_contract\` | \`{"architecture": "unified_strategy_multiclass_v2", "multi_symbol_ready": True, "classes": [...]}\` | Recognizes class architecture & multi-symbol readiness in Parse Mirror |
| \`execution_contracts\` | \`{"venue": "OKX", "margin_mode": "CROSS", "oms_mode": "NETTING", "portfolio_mode": "longshort", "portfolio_sizing": "signal_notional"}\` | Aligns linear account & intrabar/portfolio defaults |
| Output \`entry_signal\`, \`stop_value\`, \`take_profit_value\`, \`trailing_value\`, \`exit_long\`, \`exit_short\` | Bracket & signal DataFrame columns | Enables \`intrabar_bracket\`, \`dca_ladder\`, \`fill_replay\` |
| Output \`pos_weight\` | Bounded causal weight in \`[-1.5, +1.5]\` | Enables \`signal_notional\`, \`pct_equity\`, \`portfolio\`, \`basket\`, \`arbitrage\`, WFO |

---

## 3. Confined Sandbox & 7-Gate Rules (Fail-Closed)

1. \`contract_complete\` — Exact literal \`ALPHA_CONTRACT\` with valid schema/semver/entrypoint/warmup.
2. \`entrypoint_restricted_definition_load\` — Allowed top-level imports ONLY:
   \`__future__\`, \`collections\`, \`dataclasses\`, \`datetime\`, \`enum\`, \`functools\`, \`itertools\`, \`math\`, \`numba\`, \`numpy\`, \`pandas\`, \`quantbt\`, \`statistics\`, \`typing\`.
   Module body may contain ONLY literal constants, \`ALPHA_CONTRACT\`, pure \`class\` definitions, pure helper \`def\`s, and the entrypoint \`def\`.
   Forbidden builtins/names: \`open\`, \`eval\`, \`exec\`, \`compile\`, \`globals\`, \`locals\`, \`getattr\`, \`setattr\`, \`delattr\`, \`vars\`, \`dir\`, \`input\`, \`breakpoint\`, \`__import__\`, \`global\`, \`nonlocal\`, \`async\`, \`yield\`, \`del\`, and any \`__dunder\` attribute access (do NOT use \`self.__dict__\`, \`__class__\`, or \`super().__init__()\`).
3. \`duplicate_digest_absent\` — Exact UTF-8 SHA-256 not yet registered.
4. \`parameter_space_sane\` — Keep \`fixed\`/\`categorical\` strictly numeric (\`0\`/\`1\` instead of booleans/strings) so both WFO and Q130 routes validate cleanly.
5. \`determinism_declared\` — Literal \`{"seed_required": True|False}\`.
6. \`data_contract_known\` — Valid OHLCV columns and timeframe syntax.
7. \`no_lookahead_static_scan\` — Zero identifiers matching \`lookahead\`, \`future\`, \`lead\` and zero \`.shift(-n)\`.

---

## 4. Approval Gate & Archive Lifecycle

After registering a \`DRAFT\` AlphaVersion in Portal:
1. Click **Request Bobby/Stan Approval** in Alpha Import (or submit in **Approval Inbox**).
2. Your Alpha Admission Letter is delivered to **Bobby & Stan** with full class/route metadata and 7-gate receipt.
3. Once **Accepted**, the version becomes \`ACTIVE\` and can run all declared QuantBT 1.3.0 profiles (including **Portfolio Multi-Symbol**, **Basket**, **Arbitrage**, and **Mode 5**).
4. Bobby & Stan may also **Archive** or **Retire** any declared alpha version at any time, immediately blocking new runs.

---

## 5. Prompt for AI Coding Agents

\`\`\`text
Convert our strategy into ONE self-contained UTF-8 file named unified_strategy.py using schema_version="research.alpha-source.v2":
1. Organize logic cleanly using typed classes: StrategyParameters, IndicatorEngine, RegimeClassifier, SignalModel, RiskEnvelope, PortfolioAllocator, and UnifiedStrategy, invoked by top-level def generate_signals(df, params).
2. Avoid all forbidden AST patterns: no file/network/env I/O, no getattr/eval/open, no __dunder attribute access (no super().__init__ or self.__dict__), no lookahead/future/lead names, no .shift(-n), and no module-level non-literal globals.
3. Declare ALPHA_CONTRACT with numeric-only parameter_space (<= 8 tunable params, <= 32 total), supported_endpoint_ids including ["signal_notional", "pct_equity", "intrabar_bracket", "dca_ladder", "fill_replay", "portfolio", "basket", "arbitrage"], structural_contract listing your classes, and warmup_bars >= 1.
4. Return a finite NaN-free DataFrame indexed by df.index containing entry_signal, entry_size, stop_value, take_profit_value, trailing_value, exit_long, exit_short, pos_weight, and regime_code.
5. Verify both single-file upload and .zip upload (containing unified_strategy.py) pass all 7 gates cleanly, then submit an Approval Letter for Bobby/Stan review.
\`\`\`
`;

export const MANIFEST_EXAMPLE_JSON = `{
  "quantbt_version": "1.3.0",
  "venue": "OKX",
  "default_mode": "4h",
  "default_universe": "core5",
  "default_pos_mode": "net_mode",
  "strategy_name": "unified_strategy_template",
  "version": "1.0.0",
  "entrypoint": "generate_signals",
  "execution_contract": {
    "endpoint": "QuantBTEndpoint.portfolio",
    "portfolio_mode": "longshort",
    "intrabar_level_mode": "price_distance",
    "bar_timestamp_semantics": "open",
    "leverage": 3.0
  }
}
`;

export const FROZEN_PARAMS_EXAMPLE_JSON = `{
  "schema_version": "research.frozen-params.v1",
  "default_timeframe": "4h",
  "parameters": {
    "fast_len": 12,
    "slow_len": 42,
    "atr_len": 14,
    "regime_er_min": 0.25,
    "atr_sl_mult": 1.8,
    "tp_atr_mult": 6.0,
    "trail_atr_mult": 2.5,
    "target_vol_pct": 2.5
  }
}
`;

export interface StarterKitEntry {
  name: string;
  content: string;
}

export const STARTER_KIT_ENTRIES: readonly StarterKitEntry[] = [
  { name: "README_AGENT_REPLICATION.md", content: README_AGENT_REPLICATION_MD },
  { name: "unified_strategy.py", content: UNIFIED_STRATEGY_TEMPLATE_PY },
  { name: "freeze_manifest.example.json", content: MANIFEST_EXAMPLE_JSON },
  { name: "params_frozen.example.json", content: FROZEN_PARAMS_EXAMPLE_JSON },
];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a standards-compliant STORE (method 0) ZIP archive with UTF-8 entries.
 */
export function buildZipArchive(entries: readonly StarterKitEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32Bytes(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE method 0
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    parts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const ch of centralParts) centralSize += ch.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const archive = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of parts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  for (const ch of centralParts) {
    archive.set(ch, cursor);
    cursor += ch.length;
  }
  archive.set(eocd, cursor);
  return archive;
}

export function buildStarterKitZip(): Uint8Array {
  return buildZipArchive(STARTER_KIT_ENTRIES);
}

function triggerBlobDownload(filename: string, bytes: BlobPart, mimeType: string): void {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadStarterKitZip(): void {
  const zipBytes = buildStarterKitZip();
  const bufferCopy = new Uint8Array(zipBytes.length);
  bufferCopy.set(zipBytes);
  triggerBlobDownload("portal_alpha_import_starter_kit_q130.zip", bufferCopy.buffer, "application/zip");
}

export function downloadStarterKitUnifiedStrategyPy(): void {
  triggerBlobDownload("unified_strategy.py", UNIFIED_STRATEGY_TEMPLATE_PY, "text/x-python;charset=utf-8");
}

export function downloadStarterKitTemplatePy(): void {
  downloadStarterKitUnifiedStrategyPy();
}

export function downloadStarterKitGuideMd(): void {
  triggerBlobDownload("README_AGENT_REPLICATION.md", README_AGENT_REPLICATION_MD, "text/markdown;charset=utf-8");
}
