"""Load and validate one analysis job document (S3-B1 ``ai_native.analysis_job.v1``).

Order: read bytes (bounded) → parse JSON → validate against ``job.schema.json``
→ semantic checks the schema cannot express (the zod ``superRefine`` rules of
``AiNativeAnalysisJobSchema`` plus the code digest) → typed ``Job``.

Schema source, first hit wins: ``$AI_NATIVE_ANALYSIS_CONTRACT_DIR`` (ENV) →
``packages/contracts/ai-native/analysis/`` of the repository, found by walking
up from this package to the first ancestor that holds it (REPO, owned by
S3-B1) → ``contract/`` bundled copies (BUNDLED, for an image without
``packages/``). The same
source provides ``result.schema.json``; every result is validated against it
before it is written.

It never trusts a field the schema did not check, never fetches anything a
job points to, and never reads a file other than the job and the schemas.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import JOB_SCHEMA_VERSION, errors
from .digests import canonical_json, sha256_bytes, sha256_digest, sha256_text
from .limits import Budget
from .validator import SchemaUnsupported, Validator

PACKAGE_DIR = Path(__file__).resolve().parent
WORKER_ROOT = PACKAGE_DIR.parent
CONTRACT_RELATIVE = Path("packages") / "contracts" / "ai-native" / "analysis"
BUNDLED_CONTRACT_DIR = PACKAGE_DIR / "contract"


def find_repo_contract_dir(start: Path = PACKAGE_DIR, max_levels: int = 12) -> Path | None:
    """First ancestor of ``start`` that holds both contract schemas, or None."""
    node = start
    for _ in range(max_levels):
        candidate = node / CONTRACT_RELATIVE
        if (candidate / "job.schema.json").is_file() and (candidate / "result.schema.json").is_file():
            return candidate
        if node.parent == node:
            break
        node = node.parent
    return None


REPO_CONTRACT_DIR = find_repo_contract_dir()
MAX_JOB_BYTES = 8 * 1024 * 1024

SUPPORTED_DEFINITIONS = {
    "CANDLE_FEATURES": "candle_features.v1",
    "EPISODES": "episodes.v1",
    "EVENT_STUDY": "event_study.v1",
    "FORMULA": "formula.v1",
}
CANDLE_KINDS = ("CANDLE_FEATURES", "EPISODES", "EVENT_STUDY")
ANALYSIS_ID_RE = re.compile(r"^an_[a-z2-7]{20}$")
ATTEMPT_ID_RE = re.compile(r"^ana_[a-z2-7]{20}$")


@dataclass
class Contract:
    source: str
    directory: Path
    job_validator: Validator
    result_validator: Validator
    job_schema_digest: str
    result_schema_digest: str


_CONTRACT_CACHE: dict[str, Contract] = {}


def resolve_contract_dir() -> tuple[Path, str]:
    env = os.environ.get("AI_NATIVE_ANALYSIS_CONTRACT_DIR")
    if env:
        return Path(env), "ENV"
    if REPO_CONTRACT_DIR is not None:
        return REPO_CONTRACT_DIR, "REPO"
    return BUNDLED_CONTRACT_DIR, "BUNDLED"


def load_contract() -> Contract:
    directory, source = resolve_contract_dir()
    job_bytes = (directory / "job.schema.json").read_bytes()
    result_bytes = (directory / "result.schema.json").read_bytes()
    key = f"{source}:{directory}:{sha256_bytes(job_bytes)}:{sha256_bytes(result_bytes)}"
    if key not in _CONTRACT_CACHE:
        _CONTRACT_CACHE[key] = Contract(source, directory, Validator(json.loads(job_bytes)),
                                        Validator(json.loads(result_bytes)), sha256_bytes(job_bytes),
                                        sha256_bytes(result_bytes))
    return _CONTRACT_CACHE[key]


@dataclass
class Job:
    raw: dict[str, Any]
    analysis_id: str
    attempt_id: str
    fencing_token: int
    kind: str
    definition_version: str
    parameters: dict[str, Any]
    inputs: dict[str, Any]
    bars: dict[str, Any] | None
    budget: Budget
    labels_allowed: bool
    cutoff_utc_ms: int | None
    seed: int | None
    code: dict[str, Any]
    issued_at_utc_ms: int
    job_digest: str


class JobRejected(Exception):
    """The job cannot run. ``ids`` lets the worker still address a result when they are valid."""

    def __init__(self, code: str, detail: str, errors_list: list[str] | None = None, doc: dict[str, Any] | None = None,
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
        size = path.stat().st_size
        if size > MAX_JOB_BYTES:
            raise JobRejected(errors.JOB_UNREADABLE, f"job file larger than {MAX_JOB_BYTES} bytes")
        data = path.read_bytes()
    except JobRejected:
        raise
    except OSError as exc:
        raise JobRejected(errors.JOB_UNREADABLE, f"job file unreadable ({type(exc).__name__})") from None
    try:
        doc = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError) as exc:
        raise JobRejected(errors.JOB_UNREADABLE, f"job file is not UTF-8 JSON ({type(exc).__name__})") from None
    if not isinstance(doc, dict):
        raise JobRejected(errors.JOB_UNREADABLE, "job document is not a JSON object")
    return doc, len(data)


def validate_job(doc: dict[str, Any], contract: Contract | None = None) -> Job:
    contract = contract or load_contract()
    problems = contract.job_validator.errors(doc)
    if problems:
        raise JobRejected(errors.JOB_INVALID, "The job does not match job.schema.json.", problems, doc)
    if doc.get("schema_version") != JOB_SCHEMA_VERSION:
        raise JobRejected(errors.JOB_INVALID, f"schema_version must be {JOB_SCHEMA_VERSION}.", [], doc)
    spec = doc["spec"]
    kind, version = spec["kind"], spec["definition_version"]
    if kind not in SUPPORTED_DEFINITIONS:
        raise JobRejected(errors.KIND_UNSUPPORTED, f"{kind} is not a declared V1 analysis kind.", [], doc)
    if SUPPORTED_DEFINITIONS[kind] != version:
        raise JobRejected(errors.DEFINITION_VERSION_UNSUPPORTED, f"{kind} runs {SUPPORTED_DEFINITIONS[kind]} only.", [], doc)
    bars = doc.get("bars")
    inputs = spec["inputs"]
    if kind in CANDLE_KINDS:
        if bars is None:
            raise JobRejected(errors.JOB_INVALID, "A candle job carries its bars.", [], doc)
        if inputs.get("series") or inputs.get("scalars"):
            raise JobRejected(errors.JOB_INVALID, "Named series and scalars belong to FORMULA.", [], doc)
    if bars is not None and inputs.get("binding_ref") != bars["binding_ref"]:
        raise JobRejected(errors.JOB_INVALID, "The bars are not the bars of the spec's binding.", [], doc)
    if doc["labels_allowed"] and not spec["labels_allowed"]:
        raise JobRejected(errors.JOB_INVALID, "The effective labels_allowed widens the request.", [], doc)
    code = doc["code"]
    rendered_expected = canonical_json({"definition_version": version, "kind": kind, "parameters": spec["parameters"]})
    if (code["definition_version"] != version or sha256_text(code["rendered"]) != code["digest"]
            or code["rendered"] != rendered_expected):
        raise JobRejected(errors.INPUT_DIGEST_MISMATCH, "The code artifact does not render this spec or its digest differs.",
                          [], doc, failure_code=errors.CODE_MISMATCH)
    return Job(
        raw=doc, analysis_id=doc["analysis_id"], attempt_id=doc["attempt_id"], fencing_token=doc["fencing_token"],
        kind=kind, definition_version=version, parameters=spec["parameters"], inputs=inputs, bars=bars,
        budget=Budget.from_job(doc["budget"]), labels_allowed=bool(doc["labels_allowed"]),
        cutoff_utc_ms=doc.get("cutoff_utc_ms"), seed=doc.get("seed"), code=code,
        issued_at_utc_ms=doc["issued_at_utc_ms"], job_digest=sha256_digest(doc),
    )


__all__ = ["Contract", "Job", "JobRejected", "SchemaUnsupported", "load_contract", "read_job_file", "validate_job"]
