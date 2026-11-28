#!/usr/bin/env python3
"""
Deterministic 5-part Surface Fingerprint & auto-inheritance verifier for the
QuantBT Backtest / Research Loop (QB-1).

Purpose:
  Prove once on a real-data E2E run (v1.5.0 or v1.6) across the 6 real flows
  (QB-F1..QB-F6), record the resulting REAL_E2E_VERIFIED receipt with its
  5-part Surface Fingerprint, and automatically classify unchanged flows as
  REUSED_VERIFIED on future releases — while failing closed whenever:
    - a flow's dependent surface hash changes (REVERIFY_REQUIRED), or
    - the receipt is fixture-only / synthetic (never accepted as real E2E), or
    - strategy/PROTECTED_SHA256 is broken.

Pure Python 3 stdlib; read-only against git refs; zero runtime side effects.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

SCHEMA_VERSION = "portal.quantbt-surface-fingerprint.v1"
RECEIPT_SCHEMA_VERSION = "portal.quantbt-e2e-acceptance-receipt.v1"

# Five orthogonal surfaces covering the full QuantBT Backtest / Research Loop.
SURFACE_SPECS: dict[str, tuple[str, ...]] = {
    "engine_pin": (
        "apps/portal/backend/pyproject.toml",
    ),
    "strategy_kernel": (
        "apps/portal/strategy/",
    ),
    "research_contracts": (
        "packages/contracts/openapi/research-",
        "packages/contracts/generated/research-",
        "packages/contracts/tooling/generate-research-",
    ),
    "research_backend": (
        "apps/portal/backend/src/",
        "apps/control-api/src/research/",
    ),
    "research_frontend": (
        "apps/portal/frontend/src/research/",
        "apps/portal/frontend/src/features/quantbt/",
    ),
}

# Six real end-to-end QuantBT flows and the exact surfaces each flow depends on.
FLOW_SPECS: dict[str, dict[str, Any]] = {
    "QB-F1": {
        "title": "Alpha Import & Strategy Validation",
        "depends_on": ["strategy_kernel", "research_contracts", "research_backend", "research_frontend"],
    },
    "QB-F2": {
        "title": "Preflight & Run Create (Full-sample / WFO / Split)",
        "depends_on": ["engine_pin", "strategy_kernel", "research_contracts", "research_backend", "research_frontend"],
    },
    "QB-F3": {
        "title": "Live Run Execution, Progress Console & Artifact Persistence",
        "depends_on": ["engine_pin", "strategy_kernel", "research_backend", "research_frontend"],
    },
    "QB-F4": {
        "title": "Evidence Hub, Metrics/Series, Report & Cross-Fold Replay Continuity",
        "depends_on": ["engine_pin", "research_contracts", "research_backend", "research_frontend"],
    },
    "QB-F5": {
        "title": "Compare Runs & Search / Trial Scope",
        "depends_on": ["research_contracts", "research_backend", "research_frontend"],
    },
    "QB-F6": {
        "title": "Freeze, Release Candidate & R1 Governance Handoff",
        "depends_on": ["strategy_kernel", "research_contracts", "research_backend", "research_frontend"],
    },
}

ALLOWED_REAL_LANES = frozenset({"REAL_E2E_STABLE", "REAL_E2E_DEV", "REAL_E2E_CELL"})


def _git(repo: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc.stdout


def _matches_surface(path: str, prefixes: tuple[str, ...]) -> bool:
    for prefix in prefixes:
        if prefix.endswith("/") or prefix.endswith("-"):
            if path.startswith(prefix):
                return True
        elif path == prefix:
            return True
    return False


def _git_z(repo: Path, *args: str) -> bytes:
    proc = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {proc.stderr.decode('utf-8', 'replace').strip()}")
    return proc.stdout


def dirty_surface_files(repo: Path) -> dict[str, list[str]]:
    """Return uncommitted or untracked non-test files grouped by QuantBT surface."""
    raw = _git_z(repo, "status", "--porcelain=v1", "-z")
    tokens = [tok.decode("utf-8", "replace") for tok in raw.split(b"\0") if tok]
    paths: list[str] = []
    idx = 0
    while idx < len(tokens):
        entry = tokens[idx]
        idx += 1
        if len(entry) < 4:
            continue
        status = entry[:2]
        path = entry[3:]
        paths.append(path)
        if ("R" in status or "C" in status) and idx < len(tokens):
            paths.append(tokens[idx])
            idx += 1
    out: dict[str, list[str]] = {}
    for surface, prefixes in SURFACE_SPECS.items():
        matched = sorted({
            p for p in paths if not _is_test_file(p) and _matches_surface(p, prefixes)
        })
        if matched:
            out[surface] = matched
    return out


def _is_test_file(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    return (
        ".test." in name
        or ".spec." in name
        or "/__tests__/" in path
        or path.startswith("apps/portal/backend/tests/")
    )


def compute_fingerprint(repo: Path, ref: str) -> dict[str, Any]:
    commit_sha = _git(repo, "rev-parse", f"{ref}^{{commit}}").strip()
    # Read full tree once: "<mode> <type> <blob_sha>\t<path>"
    tree_lines = _git(repo, "ls-tree", "-r", commit_sha).splitlines()

    entries_by_surface: dict[str, list[tuple[str, str]]] = {name: [] for name in SURFACE_SPECS}
    for line in tree_lines:
        if "\t" not in line:
            continue
        meta, path = line.split("\t", 1)
        if _is_test_file(path):
            continue
        parts = meta.split()
        if len(parts) < 3 or parts[1] != "blob":
            continue
        blob_sha = parts[2]
        for surface, prefixes in SURFACE_SPECS.items():
            if _matches_surface(path, prefixes):
                entries_by_surface[surface].append((path, blob_sha))

    surfaces: dict[str, dict[str, Any]] = {}
    overall_hasher = hashlib.sha256()
    for surface in sorted(SURFACE_SPECS.keys()):
        items = sorted(entries_by_surface[surface], key=lambda pair: pair[0])
        h = hashlib.sha256()
        for path, blob_sha in items:
            h.update(f"{path}\0{blob_sha}\n".encode("utf-8"))
        digest = h.hexdigest()
        surfaces[surface] = {
            "sha256": digest,
            "file_count": len(items),
        }
        overall_hasher.update(f"{surface}:{digest}\n".encode("utf-8"))

    # Extract quantbt-engine pin line explicitly for human readability
    engine_pin_line = None
    try:
        pyproject = _git(repo, "show", f"{commit_sha}:apps/portal/backend/pyproject.toml")
        for line in pyproject.splitlines():
            if "quantbt-engine" in line:
                engine_pin_line = line.strip().strip('",')
                break
    except RuntimeError:
        engine_pin_line = None

    return {
        "schema_version": SCHEMA_VERSION,
        "ref": ref,
        "commit_sha": commit_sha,
        "engine_pin_line": engine_pin_line,
        "overall_sha256": overall_hasher.hexdigest(),
        "surfaces": surfaces,
    }


def diff_surface_files(repo: Path, base_sha: str, target_sha: str, surface: str) -> list[str]:
    changed = _git(repo, "diff", "--name-only", f"{base_sha}..{target_sha}").splitlines()
    prefixes = SURFACE_SPECS[surface]
    return sorted(
        p for p in changed if not _is_test_file(p) and _matches_surface(p, prefixes)
    )


def compare_fingerprints(
    repo: Path,
    baseline: dict[str, Any],
    target: dict[str, Any],
    *,
    baseline_verified_flows: dict[str, str] | None = None,
    baseline_lane: str | None = None,
    worktree_files: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    changed_surfaces: dict[str, list[str]] = {}
    surface_status: dict[str, str] = {}
    for surface in sorted(SURFACE_SPECS.keys()):
        b_hash = baseline["surfaces"][surface]["sha256"]
        t_hash = target["surfaces"][surface]["sha256"]
        wt_paths = (worktree_files or {}).get(surface, [])
        if b_hash == t_hash and not wt_paths:
            surface_status[surface] = "UNCHANGED"
        else:
            surface_status[surface] = "CHANGED"
            committed = (
                diff_surface_files(repo, baseline["commit_sha"], target["commit_sha"], surface)
                if b_hash != t_hash
                else []
            )
            changed_surfaces[surface] = sorted(set(committed) | set(wt_paths))

    lane_eligible = baseline_lane is None or baseline_lane in ALLOWED_REAL_LANES

    flows_out: dict[str, dict[str, Any]] = {}
    reused_count = 0
    reverify_count = 0
    for flow_id, spec in FLOW_SPECS.items():
        deps: list[str] = spec["depends_on"]
        dirty = [s for s in deps if surface_status[s] != "UNCHANGED"]
        prior_verdict = (baseline_verified_flows or {}).get(flow_id)
        if not lane_eligible:
            verdict = "REVERIFY_REQUIRED"
            reason = f"Baseline lane '{baseline_lane}' is not a real E2E lane (fixture PASS never substitutes for real acceptance)."
        elif baseline_verified_flows is not None and prior_verdict != "PASS":
            verdict = "REVERIFY_REQUIRED"
            reason = f"Baseline flow verdict is '{prior_verdict or 'NOT_RUN'}', not PASS."
        elif dirty:
            verdict = "REVERIFY_REQUIRED"
            reason = f"Dependent surface(s) changed: {', '.join(dirty)}."
        else:
            verdict = "REUSED_VERIFIED"
            reason = "All dependent surfaces are bit-for-bit identical to baseline."

        if verdict == "REUSED_VERIFIED":
            reused_count += 1
        else:
            reverify_count += 1

        flows_out[flow_id] = {
            "title": spec["title"],
            "depends_on": deps,
            "changed_surfaces": dirty,
            "verdict": verdict,
            "reason": reason,
        }

    return {
        "schema_version": SCHEMA_VERSION,
        "baseline_ref": baseline["ref"],
        "baseline_commit": baseline["commit_sha"],
        "target_ref": target["ref"],
        "target_commit": target["commit_sha"],
        "worktree_included": worktree_files is not None,
        "overall_identical": baseline["overall_sha256"] == target["overall_sha256"]
        and not any((worktree_files or {}).values()),
        "surface_status": surface_status,
        "changed_files_by_surface": changed_surfaces,
        "summary": {
            "total_flows": len(FLOW_SPECS),
            "reused_verified": reused_count,
            "reverify_required": reverify_count,
        },
        "flows": flows_out,
    }


def verify_receipt(
    repo: Path,
    receipt_path: Path,
    target_ref: str,
    *,
    include_worktree: bool = False,
) -> tuple[int, dict[str, Any]]:
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    if receipt.get("schema_version") != RECEIPT_SCHEMA_VERSION:
        raise ValueError(f"Unsupported receipt schema_version: {receipt.get('schema_version')!r}")
    lane = receipt.get("lane")
    baseline = receipt.get("fingerprint")
    if not isinstance(baseline, dict) or "surfaces" not in baseline or "commit_sha" not in baseline:
        raise ValueError("Receipt is missing a valid 5-part fingerprint block.")
    flow_verdicts = receipt.get("flow_verdicts")
    if not isinstance(flow_verdicts, dict):
        raise ValueError("Receipt is missing flow_verdicts.")

    target = compute_fingerprint(repo, target_ref)
    worktree_files = dirty_surface_files(repo) if include_worktree else None
    comparison = compare_fingerprints(
        repo,
        baseline,
        target,
        baseline_verified_flows={k: str(v) for k, v in flow_verdicts.items()},
        baseline_lane=str(lane) if lane is not None else "UNKNOWN",
        worktree_files=worktree_files,
    )
    comparison["receipt_lane"] = lane
    exit_code = 0 if comparison["summary"]["reverify_required"] == 0 else 1
    return exit_code, comparison


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="QuantBT 5-part Surface Fingerprint & auto-inheritance verifier")
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parent.parent, help="Git repository root")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_comp = sub.add_parser("compute", help="Compute 5-part Surface Fingerprint for a git ref")
    p_comp.add_argument("--ref", default="HEAD", help="Git ref or commit SHA")

    p_cmp = sub.add_parser("compare", help="Compare two git refs and classify QB-F1..QB-F6 inheritance eligibility")
    p_cmp.add_argument("--baseline-ref", required=True, help="Baseline git ref (e.g. v1.5.0)")
    p_cmp.add_argument("--target-ref", default="HEAD", help="Target git ref")
    p_cmp.add_argument("--include-worktree", action="store_true", help="Treat uncommitted/untracked non-test QuantBT files as CHANGED")

    p_ver = sub.add_parser("verify-receipt", help="Fail-closed verification of a real E2E receipt against a target git ref")
    p_ver.add_argument("--receipt", type=Path, required=True, help="Path to acceptance receipt JSON")
    p_ver.add_argument("--target-ref", default="HEAD", help="Target git ref")
    p_ver.add_argument("--include-worktree", action="store_true", help="Treat uncommitted/untracked non-test QuantBT files as CHANGED")

    args = parser.parse_args(argv)
    if args.cmd == "compute":
        print(json.dumps(compute_fingerprint(args.repo, args.ref), indent=2, sort_keys=True))
        return 0
    if args.cmd == "compare":
        base = compute_fingerprint(args.repo, args.baseline_ref)
        tgt = compute_fingerprint(args.repo, args.target_ref)
        worktree_files = dirty_surface_files(args.repo) if args.include_worktree else None
        print(json.dumps(compare_fingerprints(args.repo, base, tgt, worktree_files=worktree_files), indent=2, sort_keys=True))
        return 0
    if args.cmd == "verify-receipt":
        code, result = verify_receipt(
            args.repo,
            args.receipt,
            args.target_ref,
            include_worktree=args.include_worktree,
        )
        print(json.dumps(result, indent=2, sort_keys=True))
        return code
    return 2


if __name__ == "__main__":
    sys.exit(main())
