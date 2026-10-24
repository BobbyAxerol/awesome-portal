"""CLI: run one analysis job and write one result document (S3-B1 contract).

    python3 -I <worker_dir>/worker.py --job JOB.json --out RESULT.json \
        [--artifact-dir DIR] [--running-out RUNNING.json] [--no-rlimit]
    python3 -m ai_native_analysis.run_job …   (only with the worker dir on sys.path)

Exit codes: 0 a schema-valid result was written, whatever the analysis status
(SUCCEEDED, PARTIAL, FAILED, TIMED_OUT, CANCELLED); 2 command-line error;
3 the result could not be written; 4 the job is unusable AND carries no valid
analysis_id / attempt_id / fencing_token, so no addressable result exists
(stderr says why).

Termination: SIGTERM/SIGINT recorders are installed before anything else
(before argument parsing and job loading). They only set a flag; compute loops
stop at their next deadline check and keep their partial artifacts, and a
termination observed anywhere else (load, validation, bar parsing, artifact
writing) turns a SUCCEEDED/PARTIAL outcome into CANCELLED. A job cancelled
before compute started is CANCELLED with no artifacts. ``--running-out``
writes the RUNNING start report once the job is validated, right before
compute starts.

The worker never retries, never posts anything (the control-api reads the
file), and never writes job data to the real stdout/stderr: both are captured
into tails capped at the job's ``stdout_bytes`` / ``stderr_bytes``.
"""

from __future__ import annotations

import argparse
import os
import platform
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import NUMPY, PACKAGE_VERSION, RESULT_SCHEMA_VERSION, errors, limits
from .artifacts import ArtifactWriter
from .bars import BarSeries, load_series
from .digests import compact_json, package_digest, sha256_digest, sha256_text
from .episodes import EPISODES_VERSION, OVERLAP_POLICIES, episode_set, event_rows, label_events, parse_episode_parameters, scan_bounds, scan_events
from .event_study import EVENT_STUDY_VERSION, mean_path_rows, parse_event_study_parameters, run_paths, study_event_rows
from .features import ScanProgress, definitions_manifest, parse_candle_parameters, run_candle_features, summary_rows
from .formula import FORMULA_VERSION, FUNCTIONS, Evaluator, parse_formula_parameters, value_text
from .job import Contract, Job, JobRejected, load_contract, read_job_file, validate_job

WORKER_PACKAGE = "ai_native_analysis"
#: After a budget stop the worker may overrun wall_ms by at most this much to
#: persist partial artifacts; the outer runner must allow wall_ms + 10 s.
ASSEMBLY_ALARM_S = 5.0
NO_CODE_DIGEST = sha256_text("")


@dataclass
class Options:
    artifact_dir: Path | None = None
    apply_rlimits: bool = True
    install_alarm: bool = True
    use_numpy: bool = True
    running_out: Path | None = None


def all_definitions() -> dict[str, Any]:
    return {
        "candle_features": definitions_manifest(),
        "episodes": {"definition_version": EPISODES_VERSION, "overlap_policies": list(OVERLAP_POLICIES),
                     "price_definition": "CLOSE_TO_CLOSE: close[i+h] / close[i] - 1",
                     "censoring": "forward bar index i+h not a scanned bar (scan end or gap)",
                     "labels": "labels_allowed and forward bar closes by cutoff_utc_ms (t_open + interval_ms <= cutoff)"},
        "event_study": {"definition_version": EVENT_STUDY_VERSION,
                        "path": "rel_close[k] = close[i+k] / close[i] - 1, k in [-pre_bars, horizon_bars]; k > 0 label-gated",
                        "mfe_mae": "max(high) / close[i] - 1, min(low) / close[i] - 1 over i+1..i+h; intrabar order not assumed"},
        "formula": {"definition_version": FORMULA_VERSION, "functions": list(FUNCTIONS),
                    "operators": ["+", "-", "*", "/", "**", "unary -", "unary +"]},
    }


DEFINITIONS_DIGEST = sha256_digest(all_definitions())
_WORKER_DIGEST: str | None = None


def worker_digest() -> str:
    global _WORKER_DIGEST
    if _WORKER_DIGEST is None:
        _WORKER_DIGEST = package_digest()
    return _WORKER_DIGEST


# ------------------------------------------------------------- kind runners


def _compute(job: Job, series: BarSeries | None, deadline: limits.Deadline, progress: ScanProgress,
             ctx: dict[str, Any], options: Options) -> None:
    if job.kind == "CANDLE_FEATURES":
        ctx["parsed"] = parse_candle_parameters(job.parameters)
        run_candle_features(series, ctx["parsed"], deadline, progress)  # type: ignore[arg-type]
    elif job.kind == "EPISODES":
        ctx["parsed"] = parse_episode_parameters(job.parameters)
        scan_events(series, ctx["parsed"], deadline, progress)  # type: ignore[arg-type]
    elif job.kind == "EVENT_STUDY":
        ep, pre = parse_event_study_parameters(job.parameters)
        ctx["parsed"], ctx["pre"] = ep, pre
        scan_events(series, ep, deadline, progress)  # type: ignore[arg-type]
        label_events(series, ep, progress, labels_allowed=job.labels_allowed, cutoff_utc_ms=job.cutoff_utc_ms)  # type: ignore[arg-type]
        ctx["labelled"] = True
        run_paths(series, ep, pre, deadline, progress,  # type: ignore[arg-type]
                  labels_allowed=job.labels_allowed, cutoff_utc_ms=job.cutoff_utc_ms)
        ctx["paths_done"] = True
    elif job.kind == "FORMULA":
        bar_series = None
        if series is not None:
            bar_series = {f: [getattr(b, a) for b in series.bars]
                          for f, a in (("open", "o"), ("high", "h"), ("low", "l"), ("close", "c"), ("volume", "v"))}
        parsed = parse_formula_parameters(job.parameters, series=job.inputs.get("series") or {},
                                          scalars=job.inputs.get("scalars") or {}, bar_series=bar_series)
        ctx["parsed"] = parsed
        ev = Evaluator(parsed["env"], labels_allowed=job.labels_allowed, deadline=deadline, use_numpy=options.use_numpy)
        ctx["evaluator"] = ev
        ctx["value"] = ev.evaluate(parsed["tree"])
        progress.scanned = len(series.bars) if series is not None else 0
    else:  # pragma: no cover - validated in job.py
        raise errors.AnalysisError(errors.KIND_UNSUPPORTED, job.kind)


METHOD_LINES = [
    "Exploratory analysis in the scratchpad lane: not evidence, not a backtest, not alpha performance.",
    "Features use bars at or before t and are known at the bar close; gaps are never filled.",
    "Event overlap makes observations dependent: the raw event count is not an effective independent sample size.",
    "No interval, p-value or bootstrap is computed by this definition.",
]
STUDY_LINE = ("OHLC bars do not reveal whether the high or the low came first; mfe and mae are independent "
              "extremes and no fill path is assumed.")


def _assemble(job: Job, series: BarSeries | None, progress: ScanProgress, ctx: dict[str, Any], writer: ArtifactWriter,
              coverage: str, stopped: bool, result: dict[str, Any]) -> None:
    parsed = ctx["parsed"]
    if job.kind == "CANDLE_FEATURES":
        names = list(parsed["features"])
        writer.add("features", "SERIES", "Candle features" + (" (partial)" if coverage == "PARTIAL" else ""),
                   progress.rows, columns=["t_utc_ms", "index", *names], coverage=coverage)
        writer.add("feature_summary", "TABLE", "Feature summary", summary_rows(progress.extra.get("stats", {})),
                   columns=["feature", "defined", "undefined", "min", "max", "mean"], coverage=coverage)
        if parsed["events"]:
            writer.add("event_counts", "TABLE", "Event counts", progress.extra.get("event_counts") or [],
                       columns=["name", "feature", "op", "value", "defined", "matched"], coverage=coverage)
        return
    if job.kind in ("EPISODES", "EVENT_STUDY"):
        ep = parsed
        if not ctx.get("labelled"):
            label_events(series, ep, progress, labels_allowed=job.labels_allowed, cutoff_utc_ms=job.cutoff_utc_ms)  # type: ignore[arg-type]
        counts = progress.extra["contract_counts"]
        result["episode_set"] = episode_set(series, ep, progress, counts, analysis_id=job.analysis_id,  # type: ignore[arg-type]
                                            as_of_utc_ms=job.issued_at_utc_ms, labels_allowed=job.labels_allowed,
                                            stopped=stopped)
        counts_row = dict(counts, overlapping=progress.extra.get("counts", {}).get("overlapping", 0),
                          overlap_policy=ep.overlap_policy, horizon_bars=ep.horizon_bars)
        if job.kind == "EPISODES":
            writer.add("events", "TABLE", "Matched events" + (" (partial)" if coverage == "PARTIAL" else ""),
                       event_rows(progress), coverage=coverage,
                       columns=["t_utc_ms", "index", "feature_value", "forward_return", "label_available", "censored"])
            writer.add("episode_counts", "TABLE", "Episode counts", [counts_row], coverage=coverage,
                       columns=["candidate", "matched", "eligible", "labeled", "censored", "overlap_dropped",
                                "overlapping", "overlap_policy", "horizon_bars"])
            writer.add("method_note", "TEXT", "Method and limits", [{"line": t} for t in METHOD_LINES], columns=["line"])
            return
        pre = ctx["pre"]
        writer.add("events", "TABLE", "Matched events" + (" (partial)" if coverage == "PARTIAL" else ""),
                   study_event_rows(progress), coverage=coverage,
                   columns=["t_utc_ms", "index", "feature_value", "forward_return", "label_available", "censored",
                            "anchor_close", "mfe", "mae", "intrabar_order"])
        writer.add("episode_counts", "TABLE", "Episode counts", [counts_row], coverage=coverage,
                   columns=["candidate", "matched", "eligible", "labeled", "censored", "overlap_dropped",
                            "overlapping", "overlap_policy", "horizon_bars"])
        if ctx.get("paths_done"):
            writer.add("mean_path", "SERIES", "Mean close path around events",
                       mean_path_rows(progress, pre, ep.horizon_bars, job.labels_allowed), coverage=coverage,
                       columns=["k", "side", "n", "mean_rel_close", "label_gated", "labels_allowed"])
            writer.add("paths", "TABLE", "Close path per event", progress.extra.get("paths") or [], coverage=coverage,
                       columns=["event_index", "k", "rel_close", "null_reason"])
        else:
            writer.declare_not_persisted("mean_path", "SERIES", "Mean close path around events", errors.NP_TIMED_OUT)
            writer.declare_not_persisted("paths", "TABLE", "Close path per event", errors.NP_TIMED_OUT)
        writer.add("mean_path_plot", "PLOT_SPEC", "Mean close path plot", [{
            "spec_version": "ai_native.plot.v1", "mark": "line", "data_ref": "mean_path", "x_field": "k",
            "x_title": "bars from event", "y_field": "mean_rel_close", "y_title": "mean close / event close - 1",
            "rule_x": 0, "null_policy": "gap", "title": "Mean close path around matched events"}])
        writer.add("method_note", "TEXT", "Method and limits", [{"line": t} for t in METHOD_LINES + [STUDY_LINE]],
                   columns=["line"])
        return
    # FORMULA
    value = ctx.get("value")
    name = parsed["output_name"]
    if isinstance(value, list):
        bars = series.bars if series is not None and len(series.bars) == len(value) else None
        rows = [{"index": i, "t_utc_ms": bars[i].t if bars else None, "value": value_text(x)} for i, x in enumerate(value)]
        writer.add(name, "SERIES", f"Formula result {name}", rows, columns=["index", "t_utc_ms", "value"], coverage=coverage)
    else:
        writer.add(name, "TABLE", f"Formula result {name}", [{"name": name, "value": value_text(value)}],
                   columns=["name", "value"], coverage=coverage)


# ------------------------------------------------------------------- result


def _numpy_version() -> str | None:
    version = getattr(NUMPY, "__version__", None)
    return str(version)[:64] if version else None


def _reproducibility(doc: dict[str, Any] | None, job: Job | None) -> dict[str, Any]:
    spec = (doc or {}).get("spec") if isinstance(doc, dict) else None
    version = job.definition_version if job else (spec.get("definition_version") if isinstance(spec, dict) else None)
    code = (doc or {}).get("code") if isinstance(doc, dict) else None
    code_digest = job.code["digest"] if job else (code.get("digest") if isinstance(code, dict) else None)
    if not (isinstance(code_digest, str) and len(code_digest) == 71 and code_digest.startswith("sha256:")):
        code_digest = NO_CODE_DIGEST
    seed = job.seed if job else None
    return {
        "worker_package": WORKER_PACKAGE,
        "worker_version": PACKAGE_VERSION,
        "worker_digest": worker_digest(),
        "job_digest": job.job_digest if job else sha256_digest(doc if isinstance(doc, dict) else {}),
        "code_digest": code_digest,
        "definitions_version": (version if isinstance(version, str) and version else "none")[:64],
        "seed": seed,
        "python_version": platform.python_version(),
        "numpy": _numpy_version(),
    }


def _base_enforcement() -> dict[str, dict[str, str]]:
    skipped = {"state": limits.SKIPPED, "detail": "not applied"}
    return {
        "rlimit_as": dict(skipped), "rlimit_cpu": dict(skipped), "rlimit_fsize": dict(skipped),
        "rlimit_nofile": dict(skipped), "rlimit_core": dict(skipped), "wall_alarm": dict(skipped),
        "network": dict(skipped), "subprocess": dict(skipped),
        "container": {"state": limits.NOT_ENFORCED, "detail": "deployment property, not provable in-process"},
    }


_BEST_EFFORT = ("network", "subprocess")


def enforcement_map(enf: dict[str, dict[str, str]]) -> dict[str, str]:
    """The optional result ``enforcement`` record (S3-B1 enum ENFORCED / BEST_EFFORT / NOT_ENFORCED /
    NOT_APPLICABLE). In-process network/subprocess stubs are BEST_EFFORT; ``--no-rlimit`` is NOT_APPLICABLE."""
    out: dict[str, str] = {}
    for name, value in sorted(enf.items()):
        state = value.get("state")
        if state == limits.SKIPPED:
            out[name] = "NOT_APPLICABLE"
        elif state == limits.ENFORCED:
            out[name] = "BEST_EFFORT" if name in _BEST_EFFORT else "ENFORCED"
        else:
            out[name] = "NOT_ENFORCED"
    return out


def running_report(job_or_doc: Job | dict[str, Any]) -> dict[str, Any]:
    if isinstance(job_or_doc, Job):
        ids = (job_or_doc.analysis_id, job_or_doc.attempt_id, job_or_doc.fencing_token)
    else:
        ids = JobRejected("", "", doc=job_or_doc).ids()
    return {"schema_version": RESULT_SCHEMA_VERSION, "analysis_id": ids[0], "attempt_id": ids[1],
            "fencing_token": ids[2], "status": "RUNNING", "terminal_reason": None, "artifacts": [],
            "stdout_tail": "", "stderr_tail": "", "usage": None, "reproducibility": None, "coverage": None,
            "episode_set": None, "failure": None}


class NoAddressableResult(Exception):
    pass


def run(doc: dict[str, Any] | None, *, read_bytes: int | None = None, options: Options | None = None,
        started_wall: float | None = None, started_cpu: float | None = None,
        load_error: JobRejected | None = None, enforcement: dict[str, dict[str, str]] | None = None) -> dict[str, Any]:
    """Execute one job document in-process and return the result document.

    Raises :class:`NoAddressableResult` when the job is unusable and carries no
    valid ids (no result could be addressed to an attempt).
    """
    options = options or Options(apply_rlimits=False, install_alarm=False)
    started_wall = time.monotonic() if started_wall is None else started_wall
    started_cpu = time.process_time() if started_cpu is None else started_cpu
    io_counter = limits.IoCounter(read_bytes=read_bytes or 0)
    enf = _base_enforcement()
    enf.update(enforcement or {})
    budget = limits.Budget()
    deadline = limits.Deadline(budget.wall_ms, budget.cpu_ms, started_wall, started_cpu)
    contract: Contract | None = None
    job: Job | None = None
    rejected: JobRejected | None = None
    try:
        contract = load_contract()
        if load_error is not None:
            raise load_error
        job = validate_job(doc or {}, contract)
    except JobRejected as rej:
        rejected = rej
    except errors.BudgetExceeded as exc:  # a stop during validation: never reported as a defect
        rejected = JobRejected(exc.code, exc.detail, doc=doc)
        limits.CANCEL.requested = limits.CANCEL.requested or exc.code == errors.CANCELLED
    except Exception as exc:  # noqa: BLE001 - unreadable/unsupported contract is a worker defect
        rejected = JobRejected(errors.WORKER_INTERNAL_ERROR, f"contract load failed ({type(exc).__name__})", doc=doc)

    result: dict[str, Any] = {
        "schema_version": RESULT_SCHEMA_VERSION, "analysis_id": None, "attempt_id": None, "fencing_token": None,
        "status": "FAILED", "terminal_reason": None, "artifacts": [], "stdout_tail": "", "stderr_tail": "",
        "usage": None, "reproducibility": None, "coverage": None, "episode_set": None, "failure": None,
    }
    writer = ArtifactWriter(budget, options.artifact_dir, io_counter)
    err_tail = ""
    out_tail = ""
    if rejected is None and limits.CANCEL.requested:
        assert job is not None
        rejected = JobRejected(errors.CANCELLED, "cancelled before compute started", doc=job.raw)
    if rejected is not None:
        a, b, f = rejected.ids()
        if a is None or b is None or f is None:
            raise NoAddressableResult(f"{rejected.code}: {rejected.detail}")
        if limits.CANCEL.requested or rejected.code == errors.CANCELLED:
            result.update(analysis_id=a, attempt_id=b, fencing_token=f, status="CANCELLED",
                          terminal_reason=errors.CANCELLED,
                          failure={"code": errors.CANCELLED, "detail": "termination received before compute started"})
        else:
            result.update(analysis_id=a, attempt_id=b, fencing_token=f, status="FAILED", terminal_reason=rejected.code,
                          failure={"code": rejected.failure_code, "detail": rejected.detail})
            err_tail = "".join(f"{e}\n" for e in rejected.errors[:20])[-budget.stderr_bytes:] if budget.stderr_bytes else ""
    else:
        assert job is not None
        result.update(analysis_id=job.analysis_id, attempt_id=job.attempt_id, fencing_token=job.fencing_token)
        budget = job.budget
        writer.budget = budget
        if options.apply_rlimits:
            enf.update(limits.apply_rlimits(budget, True))
        deadline = limits.Deadline(budget.wall_ms, budget.cpu_ms, started_wall, started_cpu)
        if options.running_out is not None:
            try:
                write_json(options.running_out, running_report(job))
            except OSError:
                pass  # the start report is advisory; the terminal result is authoritative
        if options.install_alarm:
            enf["wall_alarm"] = limits.install_wall_alarm(deadline.remaining_wall_s() + limits.ALARM_GRACE_MS / 1000.0)
        progress = ScanProgress()
        ctx: dict[str, Any] = {}
        series: BarSeries | None = None
        status, reason, failure = "SUCCEEDED", None, None
        keep_data, stopped = True, False
        with limits.sandboxed_process() as sb, limits.captured_streams(budget.stdout_bytes, budget.stderr_bytes) as (out, err):
            enf.update(sb)
            try:
                try:
                    if job.bars is not None:
                        series = load_series(job.bars)
                    _compute(job, series, deadline, progress, ctx, options)
                except errors.AnalysisError as exc:
                    status, keep_data = "FAILED", False
                    reason, failure = exc.terminal, {"code": exc.code, "detail": exc.detail}
                except errors.BudgetExceeded as exc:
                    status, stopped = exc.status, True
                    reason = exc.code
                    failure = {"code": exc.code, "detail": f"{exc.detail}; rows after the last computed one were not computed"}
                    keep_data = "parsed" in ctx
                except MemoryError:
                    status, keep_data = "FAILED", False
                    progress = ScanProgress()
                    reason = errors.MEMORY_LIMIT
                    failure = {"code": errors.MEMORY_LIMIT, "detail": "the attempt reached its memory limit"}
                except RecursionError:
                    status, keep_data = "FAILED", False
                    code = errors.FORMULA_TOO_LARGE if job.kind == "FORMULA" else errors.WORKER_INTERNAL_ERROR
                    exc2 = errors.AnalysisError(code, "recursion limit reached")
                    reason, failure = exc2.terminal, {"code": exc2.code, "detail": exc2.detail}
                except Exception as exc:  # noqa: BLE001 - typed, never a traceback
                    status, keep_data = "FAILED", False
                    reason = errors.WORKER_INTERNAL_ERROR
                    failure = {"code": errors.WORKER_INTERNAL_ERROR, "detail": f"unexpected {type(exc).__name__}"}
                finally:
                    limits.clear_wall_alarm()
                coverage = "PARTIAL" if stopped else "COMPLETE"
                if keep_data:
                    if options.install_alarm:
                        grace = limits.ALARM_GRACE_MS / 1000.0
                        limits.install_wall_alarm(max(deadline.remaining_wall_s() + grace, ASSEMBLY_ALARM_S))
                    try:
                        if job.kind == "FORMULA" and stopped:
                            writer.declare_not_persisted(ctx["parsed"]["output_name"], "SERIES",
                                                         f"Formula result {ctx['parsed']['output_name']}", errors.NP_TIMED_OUT)
                        else:
                            _assemble(job, series, progress, ctx, writer, coverage, stopped, result)
                    except errors.BudgetExceeded:
                        writer.manifests = []
                        result["episode_set"] = None
                        if status == "SUCCEEDED":
                            status, reason = "TIMED_OUT", errors.WALL_TIME_LIMIT
                            failure = {"code": errors.WALL_TIME_LIMIT, "detail": "artifact assembly exceeded the wall limit"}
                    finally:
                        limits.clear_wall_alarm()
                # scan coverage
                if series is not None and job.kind != "FORMULA":
                    start, end, cursor, scan_cov = scan_bounds(series, progress,
                                                               stopped or bool(progress.extra.get("stopped_by_cap")))
                    result["coverage"] = {"state": scan_cov, "bars_scanned": progress.scanned, "next_cursor": cursor}
                elif series is not None:
                    result["coverage"] = {"state": "COMPLETE" if not stopped and series.coverage == "COMPLETE" and series.next_cursor is None else "PARTIAL",
                                          "bars_scanned": len(series.bars), "next_cursor": series.next_cursor}
                ev = ctx.get("evaluator")
                ctx["numpy_used"] = bool(ev and ev.numpy_used)
            except errors.BudgetExceeded as exc:  # a late alarm outside the inner handlers
                limits.clear_wall_alarm()
                status, reason = exc.status, exc.code
                failure = {"code": exc.code, "detail": exc.detail}
                writer.manifests = []
                result["episode_set"] = None
            print(limits.enforcement_line(enf), file=err)
            print(f"analysis {job.analysis_id} attempt {job.attempt_id} kind {job.kind} compute finished", file=err)
        if status == "SUCCEEDED" and writer.truncated_any:
            status, reason = "PARTIAL", errors.OUTPUT_CAP_REACHED
        if limits.CANCEL.requested and status in ("SUCCEEDED", "PARTIAL"):
            # a termination seen outside the compute loops (bar parsing, assembly, artifact writing)
            status, reason = "CANCELLED", errors.CANCELLED
            failure = {"code": errors.CANCELLED, "detail": "termination received after compute; artifacts as written"}
        if writer.truncated_any and result["coverage"] is not None:
            result["coverage"]["state"] = "PARTIAL"
        result.update(status=status, terminal_reason=reason, failure=failure if status != "PARTIAL" else None)
        out_tail, err_tail = out.tail(), err.tail()
    result["artifacts"] = writer.manifests
    result["stdout_tail"] = out_tail
    result["stderr_tail"] = err_tail
    result["usage"] = limits.usage_block(deadline, io_counter)
    if job is not None:
        result["enforcement"] = enforcement_map(enf)
    result["reproducibility"] = _reproducibility(doc, job)
    if contract is not None:
        problems = contract.result_validator.errors(result)
        if problems:
            return _internal_failure(result, problems)
    return result


def _internal_failure(result: dict[str, Any], problems: list[str]) -> dict[str, Any]:
    safe = dict(result)
    safe.update(status="FAILED", terminal_reason=errors.WORKER_INTERNAL_ERROR, artifacts=[], episode_set=None,
                coverage=None, failure={"code": errors.WORKER_INTERNAL_ERROR, "detail": "the result failed result.schema.json"})
    safe["stderr_tail"] = ("".join(p[:300] + "\n" for p in problems[:20]))[-8192:]
    return safe


def write_json(path: Path, doc: dict[str, Any]) -> int:
    data = (compact_json(doc) + "\n").encode("utf-8")
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(tmp, flags, 0o640)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    os.replace(tmp, path)
    return len(data)


def main(argv: list[str] | None = None) -> int:
    previous_handlers = limits.install_termination_handlers()  # before any work, before the job is read
    try:
        return _main(argv)
    finally:
        limits.restore_handlers(previous_handlers)


def _main(argv: list[str] | None) -> int:
    started_wall = time.monotonic()
    started_cpu = time.process_time()
    parser = argparse.ArgumentParser(prog="ai_native_analysis.run_job", description="Run one AI Native analysis job.")
    parser.add_argument("--job", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--artifact-dir", type=Path, default=None)
    parser.add_argument("--running-out", type=Path, default=None,
                        help="write the RUNNING start report here once the job is validated, before compute")
    parser.add_argument("--no-rlimit", action="store_true", help="skip setrlimit (tests); deadlines still apply")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return 2 if exc.code else 0
    enforcement: dict[str, dict[str, str]] = {}
    if not args.no_rlimit:
        enforcement.update(limits.apply_rlimits(limits.Budget(), True))  # profile ceilings before reading input
    artifact_dir = None
    if args.artifact_dir is not None:
        try:
            args.artifact_dir.mkdir(parents=True, exist_ok=True)
            artifact_dir = args.artifact_dir
        except OSError:
            print("artifact dir not writable", file=sys.stderr)
            return 2
    doc: dict[str, Any] | None = None
    load_error: JobRejected | None = None
    read_bytes = 0
    try:
        doc, read_bytes = read_job_file(args.job)
    except JobRejected as rej:
        load_error = rej
    options = Options(artifact_dir=artifact_dir, apply_rlimits=not args.no_rlimit, install_alarm=True,
                      running_out=args.running_out)
    try:
        result = run(doc, read_bytes=read_bytes, options=options, started_wall=started_wall, started_cpu=started_cpu,
                     load_error=load_error, enforcement=enforcement)
    except NoAddressableResult as exc:
        limits.clear_wall_alarm()
        print(f"no addressable result: {exc}", file=sys.stderr)
        return 4
    limits.clear_wall_alarm()
    try:
        write_json(args.out, result)
    except OSError:
        print("result could not be written", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
