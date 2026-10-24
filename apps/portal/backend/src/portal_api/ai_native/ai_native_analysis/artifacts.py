"""Artifact manifests in the S3-B1 ``AiNativeAnalysisArtifactOutSchema`` shape.

Kinds TABLE / SERIES / PLOT_SPEC / TEXT / CODE; rows are flat records whose
cells are strings (decimals stay strings), safe integers, booleans or null.
Placement (guide §19.2 "truncated vs paginated", spec 02 §9):

* ``INLINE``  every row fits the per-artifact caps (``inline_rows_max`` rows,
  ``inline_bytes_max`` bytes) and the job's ``output_bytes`` budget:
  ``digest`` = sha256 of the canonical JSON of ``inline_rows``,
  ``size_bytes`` its UTF-8 length.
* ``STAGED``  otherwise, when ``--artifact-dir`` is given: ``<key>.jsonl``
  (one canonical-JSON row per line) holds every row that fits the remaining
  output budget; ``digest`` = sha256 of the file bytes; ``inline_rows`` = the
  first rows within the inline caps (a preview, counted in the budget).
  Every row retrievable → ``truncated: false`` ("paginated").
* rows that fit neither → DROPPED: ``truncated: true`` and
  ``coverage: PARTIAL``. Without an artifact dir the inline prefix stays
  INLINE + truncated; with nothing at all persisted the artifact is
  ``NOT_PERSISTED`` with ``OUTPUT_CAP_REACHED``.

``coverage: PARTIAL`` also marks content computed over a prefix of the scan
(budget stop). ``rows_count`` = rows persisted (inline for INLINE, file for
STAGED). ``rows_dropped`` (S10-C1, BR-42 / F6-03) = rows the caps cut: every
STAGED manifest carries it (0 when paginated), a truncated INLINE prefix
carries it, a complete INLINE or a NOT_PERSISTED manifest never does. It never writes outside the artifact dir, never follows a symlink
for its own files, and never writes HTML or script (PLOT_SPEC is one flat
declarative row).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import errors
from .digests import canonical_json, sha256_bytes, sha256_text
from .limits import Budget, IoCounter

KINDS = ("TABLE", "SERIES", "PLOT_SPEC", "TEXT", "CODE")
SCHEMA_VERSIONS = {
    "TABLE": "ai_native.artifact.table.v1",
    "SERIES": "ai_native.artifact.series.v1",
    "PLOT_SPEC": "ai_native.artifact.plot_spec.v1",
    "TEXT": "ai_native.artifact.text.v1",
    "CODE": "ai_native.artifact.code.v1",
}
KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
COLUMN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
MAX_ARTIFACTS = 16
CELL_MAX = 4096
SAFE_INT = 2**53 - 1


def _check_cell(value: Any) -> Any:
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        if abs(value) > SAFE_INT:
            raise ValueError("integer cell outside the safe range")
        return value
    if isinstance(value, str):
        if len(value) > CELL_MAX:
            raise ValueError("string cell longer than 4096")
        return value
    raise ValueError(f"cell of type {type(value).__name__} is not allowed")


@dataclass
class ArtifactWriter:
    budget: Budget
    artifact_dir: Path | None
    io: IoCounter
    manifests: list[dict[str, Any]] = field(default_factory=list)
    used_bytes: int = 0
    truncated_any: bool = False

    def _base(self, key: str, kind: str, title: str, columns: list[str] | None, coverage: str) -> dict[str, Any]:
        if kind not in KINDS or not KEY_RE.match(key) or not 1 <= len(title) <= 200:
            raise ValueError(f"artifact {key!r}")
        if any(m["artifact_key"] == key for m in self.manifests):
            raise ValueError(f"duplicate artifact key {key!r}")
        if len(self.manifests) >= MAX_ARTIFACTS:
            raise ValueError("more than 16 artifacts")
        if columns is not None and (len(columns) > 64 or any(not COLUMN_RE.match(c) for c in columns)):
            raise ValueError(f"columns of {key!r}")
        return {"artifact_key": key, "kind": kind, "schema_version": SCHEMA_VERSIONS[kind], "title": title,
                "storage": "INLINE", "columns": columns, "rows_count": None, "inline_rows": None, "staged_ref": None,
                "digest": None, "size_bytes": None, "coverage": coverage, "truncated": False,
                "not_persisted_reason": None}

    def declare_not_persisted(self, key: str, kind: str, title: str, reason: str,
                              columns: list[str] | None = None) -> dict[str, Any]:
        manifest = self._base(key, kind, title, columns, "PARTIAL")
        manifest["storage"] = "NOT_PERSISTED"
        manifest["not_persisted_reason"] = reason
        self.manifests.append(manifest)
        return manifest

    def add(self, key: str, kind: str, title: str, rows: list[dict[str, Any]], *, columns: list[str] | None = None,
            coverage: str = "COMPLETE") -> dict[str, Any]:
        manifest = self._base(key, kind, title, columns, coverage)
        if columns is not None:
            rows = [{c: _check_cell(r.get(c)) for c in columns} for r in rows]
        else:
            rows = [{k: _check_cell(v) for k, v in r.items()} for r in rows]
            for r in rows:
                if len(r) > 64 or any(not COLUMN_RE.match(k) for k in r):
                    raise ValueError(f"row keys of {key!r}")
        # ---- the inline prefix (per-artifact caps and the job output budget)
        lines = [canonical_json(r) for r in rows]
        inline_n = 0
        inline_bytes = 2  # "[]"
        for line in lines:
            add = len(line.encode("utf-8")) + (1 if inline_n else 0)
            if (inline_n >= self.budget.inline_rows_max or inline_bytes + add > self.budget.inline_bytes_max
                    or self.used_bytes + inline_bytes + add > self.budget.output_bytes):
                break
            inline_n += 1
            inline_bytes += add
        if inline_n == len(rows):
            text = "[" + ",".join(lines) + "]"
            manifest.update(storage="INLINE", inline_rows=rows, rows_count=len(rows), digest=sha256_text(text),
                            size_bytes=len(text.encode("utf-8")))
            self.used_bytes += manifest["size_bytes"]
            self.manifests.append(manifest)
            return manifest
        # ---- rows past the inline caps
        if self.artifact_dir is not None:
            budget_left = self.budget.output_bytes - self.used_bytes - (inline_bytes if inline_n else 0)
            data = bytearray()
            kept = 0
            for line in lines:
                chunk = (line + "\n").encode("utf-8")
                if len(data) + len(chunk) > budget_left:
                    break
                data.extend(chunk)
                kept += 1
            if kept > 0:
                name = key + ".jsonl"
                try:
                    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
                    fd = os.open(self.artifact_dir / name, flags, 0o640)
                    with os.fdopen(fd, "wb") as fh:
                        fh.write(bytes(data))
                except OSError:
                    return self._drop_all(manifest, errors.NP_WRITE_FAILED)
                self.io.write_bytes += len(data)
                preview = rows[:inline_n] if inline_n else None
                if preview is not None:
                    self.used_bytes += inline_bytes
                self.used_bytes += len(data)
                truncated = kept < len(rows)
                manifest.update(storage="STAGED", staged_ref=name, rows_count=kept, inline_rows=preview,
                                digest=sha256_bytes(bytes(data)), size_bytes=len(data), truncated=truncated,
                                rows_dropped=len(rows) - kept)
                if truncated:
                    manifest["coverage"] = "PARTIAL"
                    self.truncated_any = True
                self.manifests.append(manifest)
                return manifest
        if inline_n > 0:
            prefix = rows[:inline_n]
            text = "[" + ",".join(lines[:inline_n]) + "]"
            manifest.update(storage="INLINE", inline_rows=prefix, rows_count=inline_n, digest=sha256_text(text),
                            size_bytes=len(text.encode("utf-8")), truncated=True, coverage="PARTIAL",
                            rows_dropped=len(rows) - inline_n)
            self.used_bytes += manifest["size_bytes"]
            self.truncated_any = True
            self.manifests.append(manifest)
            return manifest
        return self._drop_all(manifest, errors.NP_OUTPUT_CAP)

    def _drop_all(self, manifest: dict[str, Any], reason: str) -> dict[str, Any]:
        manifest.pop("rows_dropped", None)
        manifest.update(storage="NOT_PERSISTED", inline_rows=None, staged_ref=None, digest=None, size_bytes=None,
                        rows_count=None, truncated=True, coverage="PARTIAL", not_persisted_reason=reason)
        self.truncated_any = True
        self.manifests.append(manifest)
        return manifest
