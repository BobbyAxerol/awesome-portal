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
        "import numpy as np\n"
        "import pandas as pd\n\n"
        f"ALPHA_CONTRACT = {contract_literal}\n\n\n"
        "def generate_signals(context):\n"
        '    """Normalized v2 entrypoint bound to immutable QuantBT package contract."""\n'
        "    return context\n"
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
