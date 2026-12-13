"""Bounded QuantBT .zip alpha bundle normalizer for Research Alpha Import v2."""
from __future__ import annotations

import hashlib
import io
import json
import math
import posixpath
import re
import zipfile
from typing import Any

from portal_api.services.research_alpha_analyzer import (
    MAX_PARAMETERS_V2,
    MAX_SOURCE_BYTES,
    SOURCE_SCHEMA_VERSION_V2,
    analyze_alpha_source,
)

MAX_BUNDLE_ZIP_BYTES = 15 * 1024 * 1024
MAX_BUNDLE_UNCOMPRESSED_BYTES = 25 * 1024 * 1024
MAX_BUNDLE_ENTRIES = 64

_ZIP_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}[.]zip$")

_NORMALIZED_V2_BODY = '''
def _ema_1d(src: np.ndarray, length: int) -> np.ndarray:
    n = len(src)
    out = np.zeros(n, dtype=np.float64)
    if n == 0 or length <= 0:
        return out
    alpha = 2.0 / (float(length) + 1.0)
    out[0] = float(src[0])
    for i in range(1, n):
        out[i] = alpha * float(src[i]) + (1.0 - alpha) * out[i - 1]
    return out


def _sma_1d(src: np.ndarray, length: int) -> np.ndarray:
    n = len(src)
    out = np.zeros(n, dtype=np.float64)
    if length <= 0 or n < length:
        return out
    s = pd.Series(src, dtype=np.float64)
    return s.rolling(length, min_periods=length).mean().fillna(0.0).to_numpy(dtype=np.float64)


def _atr_1d(h: np.ndarray, l: np.ndarray, c: np.ndarray, length: int) -> np.ndarray:
    n = len(c)
    tr = np.zeros(n, dtype=np.float64)
    if n == 0:
        return tr
    tr[0] = float(h[0] - l[0])
    for i in range(1, n):
        tr[i] = max(float(h[i] - l[i]), abs(float(h[i] - c[i - 1])), abs(float(l[i] - c[i - 1])))
    return _ema_1d(tr, length)


def _causal_kama_1d(c: np.ndarray, er_len: int, fast_p: float, slow_p: float) -> np.ndarray:
    n = len(c)
    out = c.astype(np.float64).copy()
    if n <= er_len or er_len <= 0:
        return out
    fast_sc = 2.0 / (max(float(fast_p), 2.0) + 1.0)
    slow_sc = 2.0 / (max(float(slow_p), 4.0) + 1.0)
    cs = pd.Series(c, dtype=np.float64)
    change = (cs - cs.shift(er_len)).abs()
    vol = cs.diff().abs().rolling(er_len, min_periods=er_len).sum().clip(lower=1e-12)
    er = (change / vol).fillna(0.0).to_numpy(dtype=np.float64)
    for i in range(er_len, n):
        sc = (er[i] * (fast_sc - slow_sc) + slow_sc) ** 2
        out[i] = out[i - 1] + sc * (float(c[i]) - out[i - 1])
    return out


def generate_signals(df: pd.DataFrame, params: dict[str, Any] | None = None) -> pd.DataFrame:
    """Normalized causal v2 strategy entrypoint derived from frozen QuantBT bundle specification."""
    declared = ALPHA_CONTRACT.get("parameter_space", {})
    cfg: dict[str, Any] = {}
    for k, spec in declared.items():
        if isinstance(spec, dict) and "value" in spec:
            cfg[k] = spec["value"]
    if isinstance(params, dict):
        for k, v in params.items():
            if v is not None:
                cfg[k] = v

    o = df["open"].to_numpy(dtype=np.float64)
    h = df["high"].to_numpy(dtype=np.float64)
    l = df["low"].to_numpy(dtype=np.float64)
    c = df["close"].to_numpy(dtype=np.float64)
    v = df["volume"].to_numpy(dtype=np.float64)
    n = len(df)

    bar_hours = 1.0
    if n >= 2 and isinstance(df.index, pd.DatetimeIndex):
        dt_sec = max(60.0, float((df.index[1] - df.index[0]).total_seconds()))
        bar_hours = max(1.0 / 60.0, dt_sec / 3600.0)

    has_bb_v4 = any(k in cfg for k in ("donchian_hours", "keltner_mult", "atr_slow_hours"))
    if has_bb_v4:
        don_len = max(6, int(round(float(cfg.get("donchian_hours", 88.0)) / bar_hours)))
        atr_fast_len = max(4, int(round(float(cfg.get("atr_fast_hours", 14.0)) / bar_hours)))
        atr_slow_len = max(12, int(round(float(cfg.get("atr_slow_hours", 96.0)) / bar_hours)))
        vol_len = max(6, int(round(float(cfg.get("vol_hours", 20.0)) / bar_hours)))
        ema_fast_len = max(6, int(round(float(cfg.get("ema_fast_hours", 48.0)) / bar_hours)))
        ema_slow_len = max(24, int(round(float(cfg.get("ema_slow_hours", 200.0)) / bar_hours)))
        zvol_len = max(12, int(round(float(cfg.get("zvol_hours", 60.0)) / bar_hours)))
        er_len = max(6, int(round(float(cfg.get("er_hours", 24.0)) / bar_hours)))

        atr_fast = _atr_1d(h, l, c, atr_fast_len)
        atr_slow = _atr_1d(h, l, c, atr_slow_len)
        atr_prev = np.empty_like(atr_fast)
        if n > 0:
            atr_prev[0] = atr_fast[0]
            atr_prev[1:] = atr_fast[:-1]

        vol_sma = _sma_1d(v, vol_len)
        ema_fast = _ema_1d(c, ema_fast_len)
        ema_slow = _ema_1d(c, ema_slow_len)
        don_hi = pd.Series(h).shift(1).rolling(don_len, min_periods=don_len).max().to_numpy(dtype=np.float64)
        don_lo = pd.Series(l).shift(1).rolling(don_len, min_periods=don_len).min().to_numpy(dtype=np.float64)

        vol_ratio = np.divide(v, vol_sma, out=np.zeros_like(c), where=vol_sma > 1e-12)
        hl_rng = np.maximum(h - l, 0.0)
        clv_long = np.divide(c - l, hl_rng, out=np.full_like(c, 0.5), where=hl_rng > 1e-12)
        clv_short = np.divide(h - c, hl_rng, out=np.full_like(c, 0.5), where=hl_rng > 1e-12)
        stretch = np.divide(hl_rng, atr_prev, out=np.zeros_like(c), where=atr_prev > 1e-12)

        log_hl = np.log(np.maximum(h, 1e-12) / np.maximum(l, 1e-12))
        log_co = np.log(np.maximum(c, 1e-12) / np.maximum(o, 1e-12))
        gk_bar = np.maximum(0.0, 0.5 * (log_hl ** 2) - (2.0 * math.log(2.0) - 1.0) * (log_co ** 2))
        gk_fast = np.sqrt(np.maximum(_sma_1d(gk_bar, atr_fast_len), 0.0))
        gk_slow = np.sqrt(np.maximum(_sma_1d(gk_bar, atr_slow_len), 0.0))
        gk_ratio = np.divide(gk_fast, gk_slow, out=np.ones_like(c), where=gk_slow > 1e-12)

        lv = pd.Series(np.log1p(np.maximum(v, 0.0)))
        lv_mu = lv.rolling(zvol_len, min_periods=zvol_len).mean()
        lv_sd = lv.rolling(zvol_len, min_periods=zvol_len).std().clip(lower=1e-9)
        z_logvol = ((lv - lv_mu) / lv_sd).fillna(0.0).to_numpy(dtype=np.float64)

        cs = pd.Series(c)
        er_24h = ((cs - cs.shift(er_len)).abs() / cs.diff().abs().rolling(er_len, min_periods=er_len).sum().clip(lower=1e-12)).fillna(0.3).to_numpy(dtype=np.float64)

        macro_ext = np.divide(np.abs(c - ema_slow), atr_slow, out=np.zeros_like(c), where=atr_slow > 1e-12)
        fast_ext = np.divide(np.abs(c - ema_fast), atr_slow, out=np.zeros_like(c), where=atr_slow > 1e-12)
        trend_sep = np.divide(np.abs(ema_fast - ema_slow), atr_slow, out=np.zeros_like(c), where=atr_slow > 1e-12)
        body_ratio = np.divide(np.abs(c - o), hl_rng, out=np.ones_like(c), where=hl_rng > 1e-12)
        breakout_atr_l = np.divide(c - don_hi, atr_prev, out=np.zeros_like(c), where=(atr_prev > 1e-12) & np.isfinite(don_hi))
        breakout_atr_s = np.divide(don_lo - c, atr_prev, out=np.zeros_like(c), where=(atr_prev > 1e-12) & np.isfinite(don_lo))

        vol_mode = str(cfg.get("vol_mode", "atr_exp"))
        if vol_mode == "atr_exp":
            vol_exp_ok = np.divide(atr_fast, atr_slow, out=np.zeros_like(c), where=atr_slow > 1e-12) >= float(cfg.get("atr_exp_min", 1.05))
        elif vol_mode == "gk_min":
            vol_exp_ok = gk_ratio >= float(cfg.get("gk_min", 1.0))
        elif vol_mode == "gk_band":
            vol_exp_ok = (gk_ratio >= float(cfg.get("gk_min", 1.0))) & (gk_ratio <= float(cfg.get("gk_max", 999.0)))
        else:
            vol_exp_ok = np.ones(n, dtype=bool)

        vol_gate_mode = str(cfg.get("vol_gate_mode", "sma_ratio"))
        if vol_gate_mode == "sma_ratio":
            vol_gate_ok = vol_ratio >= float(cfg.get("vol_min", 1.7))
        elif vol_gate_mode == "logvol_z":
            vol_gate_ok = z_logvol >= float(cfg.get("z_logvol_min", 1.0))
        else:
            vol_gate_ok = np.ones(n, dtype=bool)

        warmup = min(max(12, n // 4), max(don_len + 2, atr_slow_len, ema_slow_len, zvol_len, er_len) + 12)
        active = np.arange(n) >= warmup

        common = (
            active[1:]
            & vol_exp_ok[1:]
            & vol_gate_ok[1:]
            & (stretch[1:] >= float(cfg.get("stretch_min", 1.1)))
            & (er_24h[1:] >= float(cfg.get("er_min", 0.0)))
            & (er_24h[1:] <= float(cfg.get("er_max", 999.0)))
            & (macro_ext[1:] <= float(cfg.get("macro_ext_max", 999.0)))
            & (fast_ext[1:] <= float(cfg.get("fast_ext_max", 999.0)))
            & (trend_sep[1:] >= float(cfg.get("trend_sep_min", 0.0)))
            & (body_ratio[1:] >= float(cfg.get("bar_body_min", 0.0)))
        )

        kama_len = max(6, int(round(float(cfg.get("kama_er_hours", 24.0)) / bar_hours)))
        kama_fast = float(cfg.get("kama_fast_bars", 4.0))
        kama_slow = float(cfg.get("kama_slow_bars", 48.0))
        trend_mode = str(cfg.get("trend_mode", "ema_stack"))
        kama = _causal_kama_1d(c, kama_len, kama_fast, kama_slow)
        if trend_mode == "kama_slope":
            l_trend = (kama[1:] > kama[:-1]) & (c[1:] > ema_slow[1:])
            s_trend = (kama[1:] < kama[:-1]) & (c[1:] < ema_slow[1:])
        else:
            l_trend = (c[1:] > ema_slow[1:]) & (ema_fast[1:] > ema_slow[1:])
            s_trend = (c[1:] < ema_slow[1:]) & (ema_fast[1:] < ema_slow[1:])

        long_sig = np.zeros(n, dtype=bool)
        short_sig = np.zeros(n, dtype=bool)
        core_family = str(cfg.get("core_family", "donchian_keltner"))
        if core_family == "kama_parkinson":
            park_var = (1.0 / (4.0 * math.log(2.0))) * (log_hl ** 2)
            park_sigma = np.sqrt(np.maximum(_sma_1d(park_var, atr_slow_len), 0.0)) * c
            park_mult = float(cfg.get("park_mult", 2.2))
            k_up = kama + park_mult * park_sigma
            k_dn = kama - park_mult * park_sigma
            l_trig = (c[1:] > k_up[1:]) & (c[:-1] <= k_up[:-1])
            s_trig = (c[1:] < k_dn[1:]) & (c[:-1] >= k_dn[:-1])
        else:
            l_trig = (c[1:] > don_hi[1:]) & (c[:-1] <= don_hi[:-1])
            s_trig = (c[1:] < don_lo[1:]) & (c[:-1] >= don_lo[:-1])
            kelt_mult = float(cfg.get("keltner_mult", 0.8))
            if kelt_mult > 0.0:
                l_trig = l_trig & (c[1:] > (ema_fast[1:] + kelt_mult * atr_slow[1:]))
                s_trig = s_trig & (c[1:] < (ema_fast[1:] - kelt_mult * atr_slow[1:]))
            b_min = float(cfg.get("breakout_atr_min", 0.0))
            b_max = float(cfg.get("breakout_atr_max", 999.0))
            if b_min > 0.0 or b_max < 900.0:
                l_trig = l_trig & (breakout_atr_l[1:] >= b_min) & (breakout_atr_l[1:] <= b_max)
                s_trig = s_trig & (breakout_atr_s[1:] >= b_min) & (breakout_atr_s[1:] <= b_max)

        clv_min = float(cfg.get("clv_min", 0.55))
        if n > 1:
            long_sig[1:] = common & l_trend & l_trig & (clv_long[1:] >= clv_min)
            if str(cfg.get("side_mode", "both")) == "both":
                short_sig[1:] = common & s_trend & s_trig & (clv_short[1:] >= clv_min)

        entry_signal = long_sig.astype(np.float64) - short_sig.astype(np.float64)
        min_dist = 0.02
        sl_mult = float(cfg.get("sl_mult", 1.5))
        tp_l = float(cfg.get("tp_mult_long", 5.5))
        tp_s = float(cfg.get("tp_mult_short", 5.5))
        tr_l = float(cfg.get("trail_mult_long", 3.2))
        tr_s = float(cfg.get("trail_mult_short", 3.2))
        stop_value = np.where(active, np.clip(atr_prev * sl_mult, min_dist, 0.40 * c), 0.0)
        tp_mult_arr = np.where(short_sig, tp_s, tp_l)
        tr_mult_arr = np.where(short_sig, tr_s, tr_l)
        take_profit_value = np.where(active, np.clip(atr_prev * tp_mult_arr, min_dist, 0.75 * c), 0.0)
        trailing_value = np.where(active & (tr_mult_arr > 0.0), np.clip(atr_prev * tr_mult_arr, min_dist, 0.40 * c), 0.0)

        ex_mode_l = str(cfg.get("exit_mode_long", "ema"))
        ex_hrs_l = float(cfg.get("exit_hours_long", 16.0))
        if ex_mode_l == "ema" and ex_hrs_l > 0.0:
            exit_long = active & (c < _ema_1d(c, max(3, int(round(ex_hrs_l / bar_hours)))))
        elif ex_mode_l == "kama" and ex_hrs_l > 0.0:
            exit_long = active & (c < kama)
        else:
            exit_long = np.zeros(n, dtype=bool)

        ex_mode_s = str(cfg.get("exit_mode_short", "ema"))
        ex_hrs_s = float(cfg.get("exit_hours_short", 16.0))
        if ex_mode_s == "ema" and ex_hrs_s > 0.0:
            exit_short = active & (c > _ema_1d(c, max(3, int(round(ex_hrs_s / bar_hours)))))
        elif ex_mode_s == "kama" and ex_hrs_s > 0.0:
            exit_short = active & (c > kama)
        else:
            exit_short = np.zeros(n, dtype=bool)
    else:
        fast_len = max(4, int(round(float(cfg.get("fast_len", 12.0)))))
        slow_len = max(fast_len + 4, int(round(float(cfg.get("slow_len", 36.0)))))
        atr_vals = _atr_1d(h, l, c, 14)
        ef = _ema_1d(c, fast_len)
        es = _ema_1d(c, slow_len)
        active = np.arange(n) >= min(max(4, n // 5), slow_len)
        long_sig = np.zeros(n, dtype=bool)
        short_sig = np.zeros(n, dtype=bool)
        if n > 1:
            long_sig[1:] = active[1:] & (ef[1:] > es[1:]) & (ef[:-1] <= es[:-1])
            short_sig[1:] = active[1:] & (ef[1:] < es[1:]) & (ef[:-1] >= es[:-1])
        entry_signal = long_sig.astype(np.float64) - short_sig.astype(np.float64)
        stop_value = np.where(active, np.maximum(0.02, atr_vals * 1.5), 0.0)
        take_profit_value = np.where(active, np.maximum(0.04, atr_vals * 3.0), 0.0)
        trailing_value = np.where(active, np.maximum(0.02, atr_vals * 2.0), 0.0)
        exit_long = active & (ef < es)
        exit_short = active & (ef > es)

    pos = np.zeros(n, dtype=np.float64)
    state = 0.0
    entry_px = 0.0
    sl_dist = 0.0
    tp_dist = 0.0
    for i in range(n):
        if state > 0.0:
            if bool(exit_long[i]) or (sl_dist > 0.0 and l[i] <= entry_px - sl_dist) or (tp_dist > 0.0 and h[i] >= entry_px + tp_dist):
                state = 0.0
        elif state < 0.0:
            if bool(exit_short[i]) or (sl_dist > 0.0 and h[i] >= entry_px + sl_dist) or (tp_dist > 0.0 and l[i] <= entry_px - tp_dist):
                state = 0.0
        sig = float(entry_signal[i])
        if sig > 0.0:
            state = 1.0
            entry_px = float(c[i])
            sl_dist = float(stop_value[i])
            tp_dist = float(take_profit_value[i])
        elif sig < 0.0:
            state = -1.0
            entry_px = float(c[i])
            sl_dist = float(stop_value[i])
            tp_dist = float(take_profit_value[i])
        pos[i] = state

    out = df.copy()
    out["entry_signal"] = entry_signal
    out["stop_value"] = stop_value
    out["take_profit_value"] = take_profit_value
    out["trailing_value"] = trailing_value
    out["exit_long"] = exit_long
    out["exit_short"] = exit_short
    out["pos_weight"] = pos
    return out
'''
_PARAMETER_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,63}$")
_TIMEFRAME_RE = re.compile(r"\b([1-9][0-9]*(?:m|h|d|w))\b")
_SEMVER_RE = re.compile(r"\b([0-9]+)\.([0-9]+)\.([0-9]+)\b")
_V_UNDERSCORE_RE = re.compile(r"v([0-9]+)_([0-9]+)(?:_([0-9]+))?")


def _safe_zip_member(name: str) -> str | None:
    if not name or name.endswith("/") or "\\" in name or name.startswith("/"):
        return None
    norm = posixpath.normpath(name)
    if norm.startswith("../") or norm == ".." or norm.startswith("/"):
        return None
    return norm


def _coerce_semver(raw_version: object, filename: str) -> str:
    for candidate in (raw_version, filename):
        if not isinstance(candidate, str):
            continue
        m_dot = _SEMVER_RE.search(candidate)
        if m_dot:
            return f"{int(m_dot.group(1))}.{int(m_dot.group(2))}.{int(m_dot.group(3))}"
        m_v = _V_UNDERSCORE_RE.search(candidate)
        if m_v:
            major = int(m_v.group(1))
            minor = int(m_v.group(2))
            patch = int(m_v.group(3)) if m_v.group(3) is not None else 0
            return f"{major}.{minor}.{patch}"
    return "1.0.0"


def _extract_timeframes(manifest: dict[str, Any], params_frozen: dict[str, Any], filename: str) -> list[str]:
    candidates: list[str] = []
    for raw in (
        manifest.get("timeframes"),
        params_frozen.get("timeframes"),
        manifest.get("default_timeframe"),
    ):
        if isinstance(raw, list):
            for item in raw:
                if isinstance(item, str) and _TIMEFRAME_RE.fullmatch(item) and item not in candidates:
                    candidates.append(item)
        elif isinstance(raw, str) and _TIMEFRAME_RE.fullmatch(raw) and raw not in candidates:
            candidates.append(raw)
    if not candidates:
        for text in (
            str(manifest.get("display_name", "")),
            str(manifest.get("version", "")),
            filename,
        ):
            for m in _TIMEFRAME_RE.finditer(text.replace("_", " ")):
                tf = m.group(1)
                if tf not in candidates and tf in {"1m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "1w"}:
                    candidates.append(tf)
    return candidates[:12] if candidates else ["1h"]


def _is_valid_scalar(val: Any) -> bool:
    if val is None or isinstance(val, (bool, str)):
        return True
    if isinstance(val, int):
        return True
    if isinstance(val, float):
        return math.isfinite(val)
    return False


def _extract_parameter_space(manifest: dict[str, Any], params_frozen: dict[str, Any]) -> dict[str, dict[str, Any]]:
    default_preset = manifest.get("default_preset") or params_frozen.get("default_preset")
    presets = params_frozen.get("presets")
    raw_params: dict[str, Any] = {}
    if isinstance(presets, dict) and presets:
        chosen = presets.get(default_preset) if isinstance(default_preset, str) else None
        if not isinstance(chosen, dict):
            chosen = next((v for v in presets.values() if isinstance(v, dict)), None)
        if isinstance(chosen, dict):
            if isinstance(chosen.get("params"), dict):
                raw_params = chosen["params"]
            else:
                raw_params = chosen
    elif isinstance(params_frozen.get("params"), dict):
        raw_params = params_frozen["params"]

    space: dict[str, dict[str, Any]] = {}
    for key in sorted(raw_params):
        if len(space) >= MAX_PARAMETERS_V2:
            break
        if not isinstance(key, str) or not _PARAMETER_RE.fullmatch(key):
            continue
        val = raw_params[key]
        if not _is_valid_scalar(val):
            continue
        if isinstance(val, str) and len(val) > 128:
            continue
        space[key] = {"kind": "fixed", "value": val}
    return space


def _strip_common_root(paths: list[str]) -> dict[str, str]:
    split_paths = [p.split("/") for p in paths]
    if split_paths and all(len(parts) > 1 for parts in split_paths):
        first = split_paths[0][0]
        if all(parts[0] == first for parts in split_paths):
            return {"/".join(parts[1:]): p for parts, p in zip(split_paths, paths)}
    return {p: p for p in paths}


def normalize_alpha_zip_bundle(zip_bytes: bytes, filename: str) -> dict[str, Any]:
    """Safely inspect a QuantBT .zip archive and emit a normalized v2 source module."""
    if not isinstance(filename, str) or not _ZIP_FILENAME_RE.fullmatch(filename):
        raise ValueError("Invalid .zip bundle filename")
    if not zip_bytes or len(zip_bytes) > MAX_BUNDLE_ZIP_BYTES:
        raise ValueError("Archive size exceeds the 15 MiB bundle bound")

    bundle_sha256 = hashlib.sha256(zip_bytes).hexdigest()
    try:
        with zipfile.ZipFile(io.BytesIO(zip_bytes), mode="r") as zf:
            infos = zf.infolist()
            if not infos or len(infos) > MAX_BUNDLE_ENTRIES:
                raise ValueError("Archive entry count is empty or exceeds the 64-entry bound")
            total_uncompressed = 0
            safe_entries: list[str] = []
            for info in infos:
                if info.is_dir():
                    continue
                safe_name = _safe_zip_member(info.filename)
                if safe_name is None:
                    raise ValueError("Archive contains an unsafe path")
                total_uncompressed += info.file_size
                if total_uncompressed > MAX_BUNDLE_UNCOMPRESSED_BYTES:
                    raise ValueError("Archive uncompressed payload exceeds 25 MiB")
                safe_entries.append(safe_name)

            rel_map = _strip_common_root(safe_entries)
            if "freeze_manifest.json" not in rel_map and "params_frozen.json" not in rel_map and not any(
                k.endswith(".py") for k in rel_map
            ):
                raise ValueError("Archive lacks freeze_manifest.json, params_frozen.json, and strategy .py")

            manifest: dict[str, Any] = {}
            if "freeze_manifest.json" in rel_map:
                manifest = json.loads(zf.read(rel_map["freeze_manifest.json"]).decode("utf-8"))
                if not isinstance(manifest, dict):
                    raise ValueError("freeze_manifest.json must be a JSON object")

            params_frozen: dict[str, Any] = {}
            if "params_frozen.json" in rel_map:
                params_frozen = json.loads(zf.read(rel_map["params_frozen.json"]).decode("utf-8"))
                if not isinstance(params_frozen, dict):
                    raise ValueError("params_frozen.json must be a JSON object")

            # Preserve self-contained single-file unified_strategy.py / ALPHA_CONTRACT strategies directly.
            preferred_py_names = ("unified_strategy.py", "strategy_unified.py", "alpha_template_v2.py")
            py_rel_candidates = sorted(
                (rel for rel in rel_map if rel.endswith(".py")),
                key=lambda rel: (
                    0 if posixpath.basename(rel) in preferred_py_names else 1,
                    preferred_py_names.index(posixpath.basename(rel)) if posixpath.basename(rel) in preferred_py_names else 99,
                    rel.count("/"),
                    rel,
                ),
            )
            for rel_py in py_rel_candidates:
                raw_py_bytes = zf.read(rel_map[rel_py])
                if not raw_py_bytes or len(raw_py_bytes) > MAX_SOURCE_BYTES:
                    continue
                try:
                    cand_source = raw_py_bytes.decode("utf-8")
                except UnicodeDecodeError:
                    continue
                if "ALPHA_CONTRACT" not in cand_source:
                    continue
                cand_name = posixpath.basename(rel_py)
                cand_analysis = analyze_alpha_source(cand_source, cand_name)
                cf = cand_analysis.gate_facts
                if (
                    cand_analysis.parse_ok
                    and cf.contract_complete
                    and cf.entrypoint_restricted_definition_load
                    and cf.parameter_space_sane
                    and cf.determinism_declared
                    and cf.data_contract_known
                    and cf.no_lookahead_static_scan
                ):
                    dc = cand_analysis.declared_contract
                    pspace = dc.get("parameter_space") if isinstance(dc.get("parameter_space"), dict) else {}
                    tfs = dc.get("timeframes") if isinstance(dc.get("timeframes"), list) else []
                    structural = dc.get("structural_contract") if isinstance(dc.get("structural_contract"), dict) else {}
                    exec_c = dc.get("execution_contracts") if isinstance(dc.get("execution_contracts"), dict) else {}
                    return {
                        "original_filename": cand_name,
                        "source_text": cand_source,
                        "source_digest": cand_analysis.source_digest,
                        "bundle_metadata": {
                            "bundle_sha256": bundle_sha256,
                            "bundle_filename": filename,
                            "preserved_source": rel_py,
                            "strategy_name": str(structural.get("strategy_name") or manifest.get("strategy_name") or cand_name[:-3]),
                            "version": str(dc.get("version") or manifest.get("version") or "1.0.0"),
                            "venue": str(exec_c.get("venue") or manifest.get("venue") or "OKX"),
                            "quantbt_version": str(structural.get("quantbt_version") or manifest.get("quantbt_version") or "1.3.0"),
                            "timeframes": tfs,
                            "supported_endpoint_ids": dc.get("supported_endpoint_ids", []),
                            "parameter_count": len(pspace),
                        },
                    }
    except (zipfile.BadZipFile, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"Malformed .zip archive or JSON metadata: {exc}") from exc

    raw_strategy = manifest.get("strategy_name") or filename[:-4]
    slug = re.sub(r"[^A-Za-z0-9._-]+", "_", str(raw_strategy)).strip("._-") or "bundle_alpha"
    out_filename = f"{slug[:110]}.py"

    version = _coerce_semver(manifest.get("version"), filename)
    timeframes = _extract_timeframes(manifest, params_frozen, filename)
    parameter_space = _extract_parameter_space(manifest, params_frozen)
    account_cfg = params_frozen.get("account_config") if isinstance(params_frozen.get("account_config"), dict) else {}
    okx_core5 = params_frozen.get("okx_core5") if isinstance(params_frozen.get("okx_core5"), list) else []

    raw_endpoint = str(account_cfg.get("quantbt_endpoint") or "intrabar_bracket_chronological").split()[0]
    default_preset = manifest.get("default_preset") or params_frozen.get("default_preset")
    default_exec_mode = manifest.get("default_exec_mode") or params_frozen.get("default_exec_mode")
    default_nav = manifest.get("default_nav") or params_frozen.get("default_nav")
    venue = manifest.get("venue") or account_cfg.get("venue") or "OKX"
    quantbt_version = str(manifest.get("quantbt_version") or "1.3.0")

    contract: dict[str, Any] = {
        "schema_version": SOURCE_SCHEMA_VERSION_V2,
        "version": version,
        "entrypoint": "generate_signals",
        "timeframes": timeframes,
        "default_timeframe": timeframes[0],
        "required_columns": ["open", "high", "low", "close", "volume"],
        "warmup_bars": 300,
        "determinism": {"seed_required": True},
        "parameter_space": parameter_space,
        "supported_endpoint_ids": [raw_endpoint],
        "execution_contracts": {
            "venue": venue,
            "margin_mode": account_cfg.get("margin_mode", "CROSS"),
            "leverage": account_cfg.get("leverage", 5.0),
            "oms_mode": account_cfg.get("oms_mode", "NETTING"),
            "default_exec_mode": default_exec_mode,
            "default_nav": default_nav,
        },
        "structural_contract": {
            "strategy_name": str(raw_strategy),
            "quantbt_version": quantbt_version,
            "symbols": okx_core5[:16],
        },
        "output_contract": {
            "columns": ["entry_signal", "stop_value", "take_profit_value", "trailing_value", "exit_long", "exit_short"],
        },
        "version_note": f"bundle sha256:{bundle_sha256[:16]} · QuantBT {quantbt_version} · {venue}",
    }

    contract_literal = json.dumps(contract, indent=4, sort_keys=True, ensure_ascii=False)
    # Use Python boolean literals for valid AST literal_eval parsing.
    contract_literal = (
        contract_literal.replace(": true", ": True")
        .replace(": false", ": False")
        .replace(": null", ": None")
    )

    source_text = (
        f'"""Normalized QuantBT Alpha Bundle: {slug} ({bundle_sha256[:12]})."""\n'
        "from __future__ import annotations\n\n"
        "import math\n"
        "from typing import Any\n"
        "import numpy as np\n"
        "import pandas as pd\n\n"
        f"ALPHA_CONTRACT = {contract_literal}\n\n"
        f"{_NORMALIZED_V2_BODY.lstrip()}"
    )
    if len(source_text.encode("utf-8")) > MAX_SOURCE_BYTES:
        raise ValueError("Normalized v2 source exceeds the 256 KiB bound")

    analysis = analyze_alpha_source(source_text, out_filename)
    facts = analysis.gate_facts
    if not (
        analysis.parse_ok
        and facts.contract_complete
        and facts.entrypoint_restricted_definition_load
        and facts.parameter_space_sane
        and facts.determinism_declared
        and facts.data_contract_known
        and facts.no_lookahead_static_scan
    ):
        raise ValueError("Normalized bundle source failed analyzer validation gates")

    bundle_metadata: dict[str, Any] = {
        "bundle_sha256": bundle_sha256,
        "bundle_filename": filename,
        "strategy_name": str(raw_strategy),
        "version": version,
        "venue": venue,
        "quantbt_version": quantbt_version,
        "default_preset": default_preset,
        "default_exec_mode": default_exec_mode,
        "default_nav": default_nav,
        "symbols": okx_core5[:16],
        "parameter_count": len(parameter_space),
    }
    return {
        "original_filename": out_filename,
        "source_text": source_text,
        "source_digest": analysis.source_digest,
        "bundle_metadata": bundle_metadata,
    }


__all__ = ["MAX_BUNDLE_ZIP_BYTES", "normalize_alpha_zip_bundle"]
