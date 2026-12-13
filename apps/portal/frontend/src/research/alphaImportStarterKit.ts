/**
 * Self-contained Alpha Import Starter Kit & QuantBT 1.3.0 Gate Contract downloads.
 * Pure browser-side generation (STORE method 0 ZIP) with zero network dependencies.
 */

export const ALPHA_TEMPLATE_V2_PY = `"""QuantBT 1.3.0 Alpha Template (research.alpha-source.v2).

Causal, self-contained single-file alpha contract compatible with Portal 7-gate
import, WFO IMPORTED_SEARCH profiles, and QuantBT 1.3.0 execution routes.
"""

from __future__ import annotations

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
        "fill_replay",
    ],
    "version_note": "QuantBT 1.3.0 causal EMA/ATR breakout template with numeric-only parameter pins.",
    "parameter_space": {
        "fast_len": {"kind": "int_range", "low": 8, "high": 24, "step": 2},
        "slow_len": {"kind": "int_range", "low": 26, "high": 72, "step": 4},
        "atr_len": {"kind": "fixed", "value": 14},
        "atr_sl_mult": {"kind": "float_range", "low": 1.2, "high": 3.0, "step": 0.2},
        "tp_atr_mult": {"kind": "float_range", "low": 3.0, "high": 10.0, "step": 1.0},
        "target_vol_pct": {"kind": "fixed", "value": 2.5},
    },
}


def _causal_ema(series: np.ndarray, length: int) -> np.ndarray:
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


def _causal_atr(high: np.ndarray, low: np.ndarray, close: np.ndarray, length: int) -> np.ndarray:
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
    return _causal_ema(tr, length)


def generate_signals(df: pd.DataFrame, params: dict[str, object]) -> pd.DataFrame:
    """Emit causal entry, sizing, bracket distances, and directional exits."""
    high = df["high"].to_numpy(dtype=np.float64)
    low = df["low"].to_numpy(dtype=np.float64)
    close = df["close"].to_numpy(dtype=np.float64)
    n = len(close)

    fast_len = int(params["fast_len"])
    slow_len = int(params["slow_len"])
    atr_len = int(params["atr_len"])
    atr_sl_mult = float(params["atr_sl_mult"])
    tp_atr_mult = float(params["tp_atr_mult"])
    target_vol_pct = float(params["target_vol_pct"])
    warmup = max(96, slow_len + atr_len + 4)

    ema_fast = _causal_ema(close, fast_len)
    ema_slow = _causal_ema(close, slow_len)
    atr = _causal_atr(high, low, close, atr_len)

    prev_diff = np.empty(n, dtype=np.float64)
    diff = ema_fast - ema_slow
    if n > 0:
        prev_diff[0] = 0.0
    if n > 1:
        prev_diff[1:] = diff[:-1]

    idx = np.arange(n)
    eligible = idx >= warmup
    long_entry = eligible & (prev_diff <= 0.0) & (diff > 0.0)
    short_entry = eligible & (prev_diff >= 0.0) & (diff < 0.0)

    entry_signal = long_entry.astype(np.float64) - short_entry.astype(np.float64)
    active = entry_signal != 0.0

    safe_close = np.where(close > 1e-12, close, 1.0)
    atr_pct = (atr * 100.0) / safe_close
    raw_size = np.divide(target_vol_pct, atr_pct, out=np.ones(n, dtype=np.float64), where=atr_pct > 1e-9)
    entry_size = np.where(active, np.clip(raw_size, 0.35, 1.45), 0.0)
    stop_value = np.where(active, np.clip(atr * atr_sl_mult, 1e-6, 0.35 * safe_close), 0.0)
    take_profit_value = np.where(active, np.clip(atr * tp_atr_mult, 1e-6, 0.80 * safe_close), 0.0)
    exit_long = eligible & (diff < 0.0) & (entry_signal <= 0.0)
    exit_short = eligible & (diff > 0.0) & (entry_signal >= 0.0)

    out = pd.DataFrame(index=df.index)
    out["entry_signal"] = entry_signal
    out["entry_size"] = entry_size
    out["stop_value"] = stop_value
    out["take_profit_value"] = take_profit_value
    out["trailing_value"] = np.zeros(n, dtype=np.float64)
    out["exit_long"] = exit_long.astype(bool)
    out["exit_short"] = exit_short.astype(bool)
    return out
`;

export const README_AGENT_REPLICATION_MD = `# Portal Alpha Import Starter Kit (QuantBT 1.3.0 · v2 Contract)

Use this kit so researchers and coding agents can convert a multi-file strategy repository into one self-contained Python file that passes all **7 fail-closed Portal Import Gates** and runs on both WFO and QuantBT 1.3.0 routes.

---

## 1. The 7 Portal Import Gates (Fail-Closed)

1. \`contract_complete\` — Top-level \`ALPHA_CONTRACT\` literal dict must declare all 8 required fields:
   - \`schema_version\`: \`"research.alpha-source.v2"\` (or \`"research.alpha-source.v1"\`)
   - \`version\`: semver string (e.g. \`"1.0.0"\`)
   - \`entrypoint\`: function name string (e.g. \`"generate_signals"\`)
   - \`timeframes\`: non-empty unique list matching \`^[1-9][0-9]*(?:m|h|d|w)$\` (e.g. \`["1h", "4h", "8h"]\`)
   - \`required_columns\`: subset of \`["open", "high", "low", "close", "volume"]\`
   - \`warmup_bars\`: non-negative integer (\`<= 4096\` for imported execution profiles)
   - \`determinism\`: literal \`{"seed_required": True}\` or \`{"seed_required": False}\`
   - \`parameter_space\`: dict of up to 64 entries in v2 (12 in v1)
2. \`entrypoint_restricted_definition_load\` — Module top-level allows ONLY:
   - Optional leading docstring
   - Literal \`ALPHA_CONTRACT = {...}\` (assigned once)
   - Literal constant assignments (\`ast.literal_eval\`-able)
   - Allowed v2 imports (\`__future__\`, \`collections\`, \`dataclasses\`, \`datetime\`, \`enum\`, \`functools\`, \`itertools\`, \`math\`, \`numba\`, \`numpy\`, \`pandas\`, \`quantbt\`, \`statistics\`, \`typing\`)
   - Pure helper \`def\` / \`class\` definitions and ONE entrypoint \`def generate_signals(df, params)\`
   - Disallowed builtins in restricted load/sandbox: \`open\`, \`eval\`, \`exec\`, \`compile\`, \`globals\`, \`locals\`, \`getattr\`, \`setattr\`, \`delattr\`, \`vars\`, \`dir\`, \`input\`, \`breakpoint\`, \`__import__\`
3. \`duplicate_digest_absent\` — SHA-256 of the exact UTF-8 source bytes is not already registered.
4. \`parameter_space_sane\` — Each entry uses \`int_range\`, \`float_range\`, \`categorical\` (\`<= 64\` items), or \`fixed\`.
   - **Important for Dual Compatibility (WFO + Q130)**: keep all \`categorical\` and \`fixed\` values strictly numeric (\`int\` / \`float\`, encoding booleans as \`0\`/\`1\`). String or boolean \`fixed\` values can be rejected by WFO \`IMPORTED_NON_NUMERIC_SEARCH_NOT_QUALIFIED\`.
5. \`determinism_declared\` — \`determinism\` has exact key set \`{"seed_required"}\` with a boolean value.
6. \`data_contract_known\` — \`required_columns\` and \`timeframes\` match P04 candle columns and interval regex.
7. \`no_lookahead_static_scan\` — AST must NOT contain:
   - Any variable or attribute named \`lookahead\`, \`future\`, or \`lead\` (case-insensitive)
   - Any negative-shift call such as \`.shift(-n)\`

---

## 2. QuantBT 1.3.0 Output Columns (\`generate_signals(df, params)\`)

Return a \`pd.DataFrame\` indexed by \`df.index\` containing:
- \`entry_signal\`: \`float64\` in \`{-1.0, 0.0, +1.0}\`
- \`entry_size\`: \`float64\` position multiplier / weight on entry bars (\`0.0\` when flat)
- \`stop_value\`: \`float64\` protective stop distance in price units (\`0.0\` if unused)
- \`take_profit_value\`: \`float64\` take-profit distance in price units (\`0.0\` if unused)
- \`trailing_value\`: \`float64\` trailing distance (\`0.0\` if unused)
- \`exit_long\`, \`exit_short\`: \`bool\` causal exit triggers

Portal's \`research_child\` sandbox automatically runs this DataFrame on bracket/Q130 routes AND derives causal stateful \`pos_weight\` for vector/WFO routes without extra code.

---

## 3. Replication Prompt for AI Coding Agents

Give this prompt to your coding agent alongside your strategy codebase:

\`\`\`text
Port our strategy into ONE self-contained UTF-8 Python file using schema_version="research.alpha-source.v2":
1. Inline all signal/indicator math using numpy/pandas only (zero local package imports, zero filesystem/network I/O).
2. Declare top-level ALPHA_CONTRACT literal dict with schema_version, version, entrypoint="generate_signals", timeframes, default_timeframe, required_columns, warmup_bars <= 4096, determinism={"seed_required": True}, and numeric-only parameter_space (encode booleans as 0/1).
3. Ensure zero forbidden AST names (open, getattr, lookahead, future, lead) and zero negative .shift(-n) calls.
4. Implement def generate_signals(df, params) returning a DataFrame with entry_signal, entry_size, stop_value, take_profit_value, trailing_value, exit_long, exit_short (all finite, NaN-free, and causal).
5. Verify against analyze_alpha_source() and _load_imported_v2_entrypoint() before uploading via Import Alpha (or POST /api/v1/research/alphas/import/*).
\`\`\`
`;

export const MANIFEST_EXAMPLE_JSON = `{
  "quantbt_version": "1.3.0",
  "venue": "OKX",
  "default_mode": "4h",
  "default_universe": "core5",
  "default_pos_mode": "net_mode",
  "strategy_name": "example_v2_alpha",
  "version": "1.0.0",
  "entrypoint": "generate_signals",
  "execution_contract": {
    "endpoint": "QuantBTEndpoint.intrabar_bracket_chronological",
    "level_mode": "IntrabarLevelMode.PRICE_DISTANCE",
    "intrabar_sizing_mode": "IntrabarSizingMode.PCT_EQUITY",
    "bar_timestamp_semantics": "open",
    "leverage": 5.0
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
    "atr_sl_mult": 1.8,
    "tp_atr_mult": 6.0,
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
  { name: "alpha_template_v2.py", content: ALPHA_TEMPLATE_V2_PY },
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

export function downloadStarterKitTemplatePy(): void {
  triggerBlobDownload("alpha_template_v2.py", ALPHA_TEMPLATE_V2_PY, "text/x-python;charset=utf-8");
}

export function downloadStarterKitGuideMd(): void {
  triggerBlobDownload("README_AGENT_REPLICATION.md", README_AGENT_REPLICATION_MD, "text/markdown;charset=utf-8");
}
