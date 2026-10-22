"""Canonical JSON and ``sha256:<hex>`` digests.

Byte-compatible with ``apps/control-api/src/ai-native/context/canonical.ts``
(``canonicalJson`` + ``sha256Digest``): keys sorted by UTF-16 code units,
no whitespace, strings escaped like ``JSON.stringify``, numbers serialised
like ECMAScript ``Number.prototype.toString``. A job digest computed here
therefore equals the digest the control-api computes over the same parsed
document. It never hashes a clock value or a usage figure.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable

_ESCAPES = {
    '"': '\\"',
    "\\": "\\\\",
    "\b": "\\b",
    "\f": "\\f",
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
}


def _js_string(value: str) -> str:
    out = ['"']
    for ch in value:
        code = ord(ch)
        if ch in _ESCAPES:
            out.append(_ESCAPES[ch])
        elif code < 0x20:
            out.append("\\u%04x" % code)
        elif 0xD800 <= code <= 0xDFFF:  # lone surrogate (well-formed stringify)
            out.append("\\u%04x" % code)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def es_number(value: float | int) -> str:
    """ECMAScript Number::toString for a finite double; NaN/Infinity -> null."""
    if isinstance(value, bool):
        raise TypeError("bool is not a number")
    if isinstance(value, int):
        if abs(value) < 10**21:
            return str(value)
        value = float(value)
    if not math.isfinite(value):
        return "null"
    if value == 0:
        return "0"
    sign = "-" if value < 0 else ""
    text = repr(abs(value))  # shortest round-trip digits
    if "e" in text or "E" in text:
        mant, exp_s = text.lower().split("e")
        exp = int(exp_s)
    else:
        mant, exp = text, 0
    if "." in mant:
        int_part, frac = mant.split(".")
    else:
        int_part, frac = mant, ""
    digits = (int_part + frac).lstrip("0")
    # decimal exponent n such that value = 0.d1d2... * 10**n
    lead_zeros = len(int_part + frac) - len((int_part + frac).lstrip("0"))
    n = len(int_part) + exp - lead_zeros
    digits = digits.rstrip("0") or "0"
    k = len(digits)
    if k <= n <= 21:
        return sign + digits + "0" * (n - k)
    if 0 < n <= 21:
        return sign + digits[:n] + "." + digits[n:]
    if -6 < n <= 0:
        return sign + "0." + "0" * (-n) + digits
    e = n - 1
    exp_txt = ("+" if e >= 0 else "-") + str(abs(e))
    if k == 1:
        return sign + digits + "e" + exp_txt
    return sign + digits[0] + "." + digits[1:] + "e" + exp_txt


def _utf16_key(key: str) -> bytes:
    return key.encode("utf-16-be", "surrogatepass")


_SURROGATE = re.compile("[\ud800-\udfff]")


def _fast_path_ok(value: Any) -> bool:
    """True when ``json.dumps`` is byte-identical to the JS canonical form.

    That holds when the document has no float/Decimal (Python and ECMAScript
    format doubles differently), no integer at or above 2**53, no non-ASCII
    object key (UTF-16 vs code-point ordering) and no lone surrogate.
    """
    stack = [value]
    while stack:
        x = stack.pop()
        t = type(x)
        if t is str:
            if not x.isascii() and _SURROGATE.search(x):
                return False
        elif t is dict:
            for k in x:
                if type(k) is not str or not k.isascii():
                    return False
            stack.extend(x.values())
        elif t is list or t is tuple:
            stack.extend(x)
        elif t is int:
            if abs(x) >= 2**53:
                return False
        elif x is None or t is bool:
            continue
        else:
            return False
    return True


def canonical_json(value: Any) -> str:
    if _fast_path_ok(value):
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return _canonical_slow(value)


def _canonical_slow(value: Any) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return _js_string(value)
    if isinstance(value, Decimal):
        if not value.is_finite():
            return "null"
        return es_number(float(value))
    if isinstance(value, (int, float)):
        return es_number(value)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(_canonical_slow(item) for item in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value.keys(), key=_utf16_key)
        return "{" + ",".join(_js_string(k) + ":" + _canonical_slow(value[k]) for k in keys) + "}"
    raise TypeError(f"not JSON serialisable: {type(value).__name__}")


def sha256_text(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_digest(value: Any) -> str:
    """Same contract as canonical.ts ``sha256Digest``: a str is hashed as-is."""
    return sha256_text(value if isinstance(value, str) else canonical_json(value))


def sha256_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def package_digest(root: Path | None = None) -> str:
    """Digest of the worker package sources (the "image" id of DX-91).

    sha256 over the canonical JSON list of ``[relative_path, sha256(bytes)]``
    for every ``*.py`` and ``contract/*.json`` file, sorted by path.
    """
    base = root or Path(__file__).resolve().parent
    entries: list[list[str]] = []
    files: Iterable[Path] = sorted(
        [p for p in base.rglob("*") if p.is_file() and p.suffix in (".py", ".json") and "__pycache__" not in p.parts]
    )
    for path in files:
        entries.append([path.relative_to(base).as_posix(), sha256_bytes(path.read_bytes())])
    return sha256_digest(entries)


def compact_json(value: Any) -> str:
    """Deterministic, human-readable-enough JSON for output files."""
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
