"""Load and validate one preview job (``ai_native.preview_job.v1``, S4_COMMON §Job).

Order: bounded read → JSON → ``job.schema.json`` with the S3 stdlib validator
→ semantic checks the schema cannot express (mode ↔ targets/windows, digests,
row order, window arithmetic, UTF-8 byte bound) → typed ``PreviewJob``.

Schema source, first hit wins: ``$AI_NATIVE_PREVIEW_CONTRACT_DIR`` (ENV) →
``packages/contracts/ai-native/preview/`` found by walking up (REPO, owned by
S4-B2) → ``contract/`` bundled copy (BUNDLED). The result schema is the S3
``ai_native.analysis_result.v1``: ``packages/contracts/ai-native/analysis/`` →
the S3 bundled copy. Both are only read, never written.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ai_native_analysis.digests import sha256_bytes, sha256_digest
from ai_native_analysis.limits import Budget
from ai_native_analysis.validator import Validator

from . import BARS_DIGEST_MISMATCH, BARS_INVALID, JOB_SCHEMA_VERSION, SOURCE_DIGEST_MISMATCH

PACKAGE_DIR = Path(__file__).resolve().parent
BUNDLED_CONTRACT_DIR = PACKAGE_DIR / "contract"
S3_BUNDLED_RESULT = PACKAGE_DIR.parent / "ai_native_analysis" / "contract" / "result.schema.json"
PREVIEW_RELATIVE = Path("packages") / "contracts" / "ai-native" / "preview"
ANALYSIS_RELATIVE = Path("packages") / "contracts" / "ai-native" / "analysis"
MAX_JOB_BYTES = 8 * 1024 * 1024
MAX_SOURCE_BYTES = 262_144

JOB_INVALID = "JOB_INVALID"
JOB_UNREADABLE = "JOB_UNREADABLE"
INPUT_DIGEST_MISMATCH = "INPUT_DIGEST_MISMATCH"

ANALYSIS_ID_RE = re.compile(r"^an_[a-z2-7]{20}$")
ATTEMPT_ID_RE = re.compile(r"^ana_[a-z2-7]{20}$")
_DECIMAL_RE = re.compile(r"^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$")


def _find_up(relative: Path, filename: str, start: Path = PACKAGE_DIR, max_levels: int = 12) -> Path | None:
    node = start
    for _ in range(max_levels):
        if (node / relative / filename).is_file():
            return node / relative
        if node.parent == node:
            return None
        node = node.parent
    return None


REPO_CONTRACT_DIR = _find_up(PREVIEW_RELATIVE, "job.schema.json")
REPO_ANALYSIS_DIR = _find_up(ANALYSIS_RELATIVE, "result.schema.json")


@dataclass
class Contract:
    job_source: str
    job_path: Path
    result_path: Path
    job_validator: Validator
    result_validator: Validator
    job_schema_digest: str


_CACHE: dict[str, Contract] = {}


def resolve_job_schema() -> tuple[Path, str]:
    env = os.environ.get("AI_NATIVE_PREVIEW_CONTRACT_DIR")
    if env:
        return Path(env) / "job.schema.json", "ENV"
    if REPO_CONTRACT_DIR is not None:
        return REPO_CONTRACT_DIR / "job.schema.json", "REPO"
    return BUNDLED_CONTRACT_DIR / "job.schema.json", "BUNDLED"


def resolve_result_schema() -> Path:
    if REPO_ANALYSIS_DIR is not None:
        return REPO_ANALYSIS_DIR / "result.schema.json"
    return S3_BUNDLED_RESULT


def load_contract() -> Contract:
    job_path, source = resolve_job_schema()
    result_path = resolve_result_schema()
    job_bytes, result_bytes = job_path.read_bytes(), result_path.read_bytes()
    key = f"{source}:{job_path}:{sha256_bytes(job_bytes)}:{sha256_bytes(result_bytes)}"
    if key not in _CACHE:
        _CACHE[key] = Contract(source, job_path, result_path, Validator(json.loads(job_bytes)),
                               Validator(json.loads(result_bytes)), sha256_bytes(job_bytes))
    return _CACHE[key]


@dataclass
class Window:
    binding_ref: str
    source_kind: str
    interval_ms: int
    rows: list[dict[str, Any]]
    gaps: list[dict[str, Any]]
    lead_in_count: int
    evaluation_count: int
    digest: str


@dataclass
class Target:
    role: str
    source_digest: str
    source_text: str
    pins: dict[str, Any]
    helpers: list[dict[str, Any]] = field(default_factory=list)  # A3 U-R6: CANDIDATE helper layers (schema-checked)


@dataclass
class PreviewJob:
    raw: dict[str, Any]
    preview_id: str
    analysis_id: str
    attempt_id: str
    fencing_token: int
    mode: str
    targets: dict[str, Target]
    bars: Window
    second_window: Window | None
    perturbation: dict[str, int] | None
    seed: int | None
    budget: Budget
    preferred_loader: str
    allow_definition_file: bool
    job_digest: str


class JobRejected(Exception):
    def __init__(self, code: str, detail: str, errors_list: list[str] | None = None, doc: Any = None,
                 failure_code: str | None = None):
        super().__init__(detail)
        self.code = code
        self.failure_code = failure_code or code
        self.detail = detail[:500]
        self.errors = errors_list or []
        self.doc = doc if isinstance(doc, dict) else {}

    def ids(self) -> tuple[str | None, str | None, int | None]:
        a, b, f = self.doc.get("analysis_id"), self.doc.get("attempt_id"), self.doc.get("fencing_token")
        a = a if isinstance(a, str) and ANALYSIS_ID_RE.match(a) else None
        b = b if isinstance(b, str) and ATTEMPT_ID_RE.match(b) else None
        f = f if isinstance(f, int) and not isinstance(f, bool) and 1 <= f <= 2_147_483_647 else None
        return a, b, f


def read_job_file(path: Path) -> tuple[dict[str, Any], int]:
    try:
        if path.stat().st_size > MAX_JOB_BYTES:
            raise JobRejected(JOB_UNREADABLE, f"job file larger than {MAX_JOB_BYTES} bytes")
        data = path.read_bytes()
    except JobRejected:
        raise
    except OSError as exc:
        raise JobRejected(JOB_UNREADABLE, f"job file unreadable ({type(exc).__name__})") from None
    try:
        doc = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError) as exc:
        raise JobRejected(JOB_UNREADABLE, f"job file is not UTF-8 JSON ({type(exc).__name__})") from None
    if not isinstance(doc, dict):
        raise JobRejected(JOB_UNREADABLE, "job document is not a JSON object")
    return doc, len(data)


def _window(raw: dict[str, Any], name: str, doc: dict[str, Any]) -> Window:
    rows = raw["rows"]
    if raw["lead_in_count"] + raw["evaluation_count"] != len(rows):
        raise JobRejected(JOB_INVALID, f"{name}: lead_in_count + evaluation_count must equal the number of rows.", [], doc)
    if sha256_digest(rows) != raw["digest"]:
        raise JobRejected(INPUT_DIGEST_MISMATCH, f"{name}: the rows digest differs.", [], doc,
                          failure_code=BARS_DIGEST_MISMATCH)
    interval = raw["interval_ms"]
    previous = None
    for row in rows:
        t = row["t_open_utc_ms"]
        if previous is not None and (t <= previous or (t - previous) % interval):
            raise JobRejected(JOB_INVALID, f"{name}: rows must be strictly increasing on the interval grid.", [], doc,
                              failure_code=BARS_INVALID)
        previous = t
        for column in ("open", "high", "low", "close", "volume"):
            if not _DECIMAL_RE.match(row[column]):  # pragma: no cover - schema checks it
                raise JobRejected(JOB_INVALID, f"{name}: {column} is not a decimal string.", [], doc,
                                  failure_code=BARS_INVALID)
    return Window(raw["binding_ref"], raw["source_kind"], interval, rows, raw["gaps"], raw["lead_in_count"],
                  raw["evaluation_count"], raw["digest"])


_MODE_ROLES = {
    "TARGET": ({"CANDIDATE"}, {"CANDIDATE", "BASELINE"}),
    "OVERLAP": ({"CANDIDATE"}, {"CANDIDATE"}),
    "PREFIX_INVARIANCE": ({"CANDIDATE"}, {"CANDIDATE"}),
    "REFACTOR_PARITY": ({"CANDIDATE", "BASELINE"}, {"CANDIDATE", "BASELINE"}),
}


def validate_job(doc: dict[str, Any], contract: Contract | None = None) -> PreviewJob:
    contract = contract or load_contract()
    problems = contract.job_validator.errors(doc)
    if problems:
        raise JobRejected(JOB_INVALID, "The job does not match the preview job.schema.json.", problems, doc)
    if doc.get("schema_version") != JOB_SCHEMA_VERSION:
        raise JobRejected(JOB_INVALID, f"schema_version must be {JOB_SCHEMA_VERSION}.", [], doc)
    mode = doc["mode"]
    roles = [t["role"] for t in doc["targets"]]
    required, allowed = _MODE_ROLES[mode]
    if len(set(roles)) != len(roles) or not required <= set(roles) or not set(roles) <= allowed:
        raise JobRejected(JOB_INVALID, f"{mode} takes targets {sorted(required)} (allowed {sorted(allowed)}).", [], doc)
    targets: dict[str, Target] = {}
    for t in doc["targets"]:
        data = t["source_text"].encode("utf-8", "surrogatepass")
        if len(data) > MAX_SOURCE_BYTES:
            raise JobRejected(JOB_INVALID, f"{t['role']}: source larger than {MAX_SOURCE_BYTES} UTF-8 bytes.", [], doc)
        if sha256_bytes(data) != t["source_digest"]:
            raise JobRejected(INPUT_DIGEST_MISMATCH, f"{t['role']}: source_text does not hash to source_digest.", [], doc,
                              failure_code=SOURCE_DIGEST_MISMATCH)
        helpers = list(t.get("helpers") or [])
        if helpers and t["role"] != "CANDIDATE":
            raise JobRejected(JOB_INVALID, "helper layers belong to the CANDIDATE only.", [], doc)
        if len({h["layer_id"] for h in helpers}) != len(helpers):
            raise JobRejected(JOB_INVALID, "helper layer ids must not repeat.", [], doc)
        targets[t["role"]] = Target(t["role"], t["source_digest"], t["source_text"], dict(t["pins"]), helpers)
    bars = _window(doc["bars"], "bars", doc)
    second_raw = doc.get("second_window")
    second = _window(second_raw, "second_window", doc) if second_raw is not None else None
    perturbation = doc.get("perturbation")
    if mode == "OVERLAP":
        if second is None:
            raise JobRejected(JOB_INVALID, "OVERLAP needs second_window.", [], doc)
        if second.binding_ref != bars.binding_ref or second.interval_ms != bars.interval_ms:
            raise JobRejected(JOB_INVALID, "OVERLAP windows must come from the same binding and interval.", [], doc)
    elif second is not None:
        raise JobRejected(JOB_INVALID, "second_window belongs to OVERLAP only.", [], doc)
    if mode == "PREFIX_INVARIANCE":
        if perturbation is None:
            raise JobRejected(JOB_INVALID, "PREFIX_INVARIANCE needs perturbation.", [], doc)
        if not bars.lead_in_count < perturbation["cutoff_index"] < len(bars.rows):
            raise JobRejected(JOB_INVALID, "perturbation.cutoff_index must fall inside the evaluated rows.", [], doc)
    elif perturbation is not None:
        raise JobRejected(JOB_INVALID, "perturbation belongs to PREFIX_INVARIANCE only.", [], doc)
    loader = doc["loader"]
    return PreviewJob(
        raw=doc, preview_id=doc["preview_id"], analysis_id=doc["analysis_id"], attempt_id=doc["attempt_id"],
        fencing_token=doc["fencing_token"], mode=mode, targets=targets, bars=bars, second_window=second,
        perturbation=dict(perturbation) if perturbation else None, seed=doc.get("seed"),
        budget=Budget.from_job(doc["budget"]), preferred_loader=loader["preferred"],
        allow_definition_file=bool(loader["allow_definition_file"]), job_digest=sha256_digest(doc),
    )


__all__ = ["Contract", "JobRejected", "PreviewJob", "Target", "Window", "load_contract", "read_job_file", "validate_job"]
