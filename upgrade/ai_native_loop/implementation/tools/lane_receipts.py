#!/usr/bin/env python3
"""S9-Q2 lane receipts (DX-270): parse test-runner output into ai_native.lane_receipt.v1.

Stdlib only, run with ``python3 -I``. It runs nothing itself: it reads a file that a
lane already wrote (vitest ``--reporter=json`` output, a vitest text summary, or the
text of ``python3 -m unittest``) and prints one receipt as JSON. ``--diff`` compares the
failing files of this receipt with a baseline receipt (for example the same lane on
``../pristine7818``) and prints the added and removed failing files.

Receipt shape (``ai_native.lane_receipt.v1``)::

    { schema_version, lane, machine, tree, command, exit_code, files, passed, failed,
      skipped, failing_files[], file_counts { passed, failed, skipped }, source_format }

``files`` counts test files (vitest) or test modules (unittest); ``passed`` /
``failed`` / ``skipped`` count tests. A vitest file that failed to load counts as a
failing file even when it reports no failed test. Paths in ``failing_files`` are made
relative by stripping ``--root`` so receipts of two trees compare.

Examples::

    python3 -I lane_receipts.py --lane R2 --tree sb_s9_q2 --command "npm test" \\
        --exit-code 1 --format vitest-json --root /abs/tree/ --input r2.json --out r2.receipt.json
    python3 -I lane_receipts.py --receipt r2.receipt.json --diff r2_pristine.receipt.json
    python3 -I lane_receipts.py --self-test
"""

from __future__ import annotations

import argparse
import json
import platform
import re
import sys
import tempfile
import unittest
from pathlib import Path

SCHEMA_VERSION = "ai_native.lane_receipt.v1"
FORMATS = ("auto", "vitest-json", "vitest-text", "unittest")

_ANSI = re.compile(r"\x1b\[[0-9;]*m")
_VT_FILES = re.compile(r"^\s*Test Files\s+(?P<body>.+?)\s+\((?P<total>\d+)\)\s*$")
_VT_TESTS = re.compile(r"^\s*Tests\s+(?P<body>.+?)\s+\((?P<total>\d+)\)\s*$")
_VT_PART = re.compile(r"(?P<n>\d+)\s+(?P<label>failed|passed|skipped|todo|expected fail)")
_VT_FAIL = re.compile(r"^\s*FAIL\s+(?P<path>\S+\.(?:test|spec)\.[cm]?[jt]sx?)\b")
_UT_RAN = re.compile(r"^Ran (?P<n>\d+) tests? in ")
_UT_STATUS = re.compile(r"^(?P<word>OK|FAILED)(?:\s+\((?P<body>[^)]*)\))?\s*$")
_UT_CASE = re.compile(r"^(?P<kind>FAIL|ERROR): (?P<test>\S+) \((?P<where>[^)]+)\)")


def default_machine() -> str:
    return f"{platform.system().lower()}-{platform.machine()} python-{platform.python_version()}"


def _strip(path: str, root: str) -> str:
    if root and path.startswith(root):
        return path[len(root):]
    return path


def parse_vitest_json(text: str, root: str = "") -> dict:
    doc = json.loads(text)
    results = doc.get("testResults", [])
    failing: list[str] = []
    file_counts = {"passed": 0, "failed": 0, "skipped": 0}
    for item in results:
        statuses = [a.get("status") for a in item.get("assertionResults", [])]
        if item.get("status") == "failed" or "failed" in statuses:
            file_counts["failed"] += 1
            failing.append(_strip(str(item.get("name", "")), root))
        elif statuses and all(s in ("skipped", "pending", "todo", "disabled") for s in statuses):
            file_counts["skipped"] += 1
        else:
            file_counts["passed"] += 1
    return {
        "files": len(results),
        "passed": int(doc.get("numPassedTests", 0)),
        "failed": int(doc.get("numFailedTests", 0)),
        "skipped": int(doc.get("numPendingTests", 0)) + int(doc.get("numTodoTests", 0)),
        "failing_files": sorted(set(failing)),
        "file_counts": file_counts,
    }


def _parts(body: str) -> dict:
    out = {"failed": 0, "passed": 0, "skipped": 0}
    for match in _VT_PART.finditer(body):
        label = match.group("label")
        n = int(match.group("n"))
        if label in ("skipped", "todo"):
            out["skipped"] += n
        elif label == "expected fail":
            out["passed"] += n
        else:
            out[label] += n
    return out


def parse_vitest_text(text: str, root: str = "") -> dict:
    files_total = tests_total = None
    file_parts = test_parts = {"failed": 0, "passed": 0, "skipped": 0}
    failing: set[str] = set()
    for raw in text.splitlines():
        line = _ANSI.sub("", raw)
        m = _VT_FILES.match(line)
        if m:
            files_total, file_parts = int(m.group("total")), _parts(m.group("body"))
            continue
        m = _VT_TESTS.match(line)
        if m:
            tests_total, test_parts = int(m.group("total")), _parts(m.group("body"))
            continue
        m = _VT_FAIL.match(line)
        if m:
            failing.add(_strip(m.group("path"), root))
    if files_total is None or tests_total is None:
        raise ValueError("no vitest summary lines (Test Files / Tests) found")
    return {
        "files": files_total,
        "passed": test_parts["passed"],
        "failed": test_parts["failed"],
        "skipped": test_parts["skipped"],
        "failing_files": sorted(failing),
        "file_counts": file_parts,
    }


def parse_unittest(text: str, root: str = "") -> dict:
    ran = None
    status = None
    counts = {"failures": 0, "errors": 0, "skipped": 0, "expected failures": 0, "unexpected successes": 0}
    failing: set[str] = set()
    modules: set[str] = set()
    for raw in text.splitlines():
        line = _ANSI.sub("", raw).rstrip()
        m = _UT_RAN.match(line)
        if m:
            ran = int(m.group("n"))
            continue
        m = _UT_STATUS.match(line)
        if m and ran is not None:
            status = m.group("word")
            for part in (m.group("body") or "").split(","):
                if "=" in part:
                    key, value = part.strip().split("=", 1)
                    key = key.replace("_", " ")
                    if key in counts:
                        counts[key] = int(value)
            continue
        m = _UT_CASE.match(line)
        if m:
            where = m.group("where")
            module = where.rsplit(".", 1)[0] if "." in where else where
            failing.add(_strip(module, root))
        m = re.match(r"^(?P<test>test\w*) \((?P<where>[\w.]+)\)", line)
        if m:
            modules.add(m.group("where").rsplit(".", 1)[0])
    if ran is None or status is None:
        raise ValueError("no unittest summary (Ran N tests / OK|FAILED) found")
    failed = counts["failures"] + counts["errors"]
    skipped = counts["skipped"]
    return {
        "files": len(modules | failing),
        "passed": ran - failed - skipped,
        "failed": failed,
        "skipped": skipped,
        "failing_files": sorted(failing),
        "file_counts": {"passed": max(len(modules - failing), 0), "failed": len(failing), "skipped": 0},
    }


def detect(text: str) -> str:
    stripped = text.lstrip()
    if stripped.startswith("{") and '"testResults"' in text:
        return "vitest-json"
    if re.search(r"^Ran \d+ tests? in ", text, re.M):
        return "unittest"
    return "vitest-text"


def build_receipt(text: str, *, fmt: str, lane: str, machine: str, tree: str, command: str, exit_code: int, root: str = "") -> dict:
    kind = detect(text) if fmt == "auto" else fmt
    parser = {"vitest-json": parse_vitest_json, "vitest-text": parse_vitest_text, "unittest": parse_unittest}[kind]
    counts = parser(text, root)
    return {
        "schema_version": SCHEMA_VERSION,
        "lane": lane,
        "machine": machine,
        "tree": tree,
        "command": command,
        "exit_code": exit_code,
        "files": counts["files"],
        "passed": counts["passed"],
        "failed": counts["failed"],
        "skipped": counts["skipped"],
        "failing_files": counts["failing_files"],
        "file_counts": counts["file_counts"],
        "source_format": kind,
    }


def diff_failing(current: dict, baseline: dict) -> dict:
    now, base = set(current.get("failing_files", [])), set(baseline.get("failing_files", []))
    return {"added": sorted(now - base), "removed": sorted(base - now)}


def render_diff(current: dict, baseline: dict) -> str:
    d = diff_failing(current, baseline)
    lines = [f"diff {current.get('lane')} {current.get('tree')} vs {baseline.get('tree')}: "
             f"added {len(d['added'])} removed {len(d['removed'])}"]
    lines += [f"+ {path}" for path in d["added"]]
    lines += [f"- {path}" for path in d["removed"]]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Parse lane output into ai_native.lane_receipt.v1 (runs nothing).")
    ap.add_argument("--input", help="file written by the lane (vitest JSON / text, unittest text)")
    ap.add_argument("--receipt", help="an existing receipt JSON instead of --input")
    ap.add_argument("--format", choices=FORMATS, default="auto")
    ap.add_argument("--lane", default="")
    ap.add_argument("--tree", default="")
    ap.add_argument("--command", default="")
    ap.add_argument("--exit-code", type=int, default=-1)
    ap.add_argument("--machine", default=None)
    ap.add_argument("--root", default="", help="path prefix stripped from failing files")
    ap.add_argument("--out", help="write the receipt here (else stdout)")
    ap.add_argument("--diff", help="baseline receipt: print added / removed failing files")
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args(argv)
    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(SelfTest)
        result = unittest.TextTestRunner(stream=sys.stdout, verbosity=1).run(suite)
        return 0 if result.wasSuccessful() else 1
    if args.receipt:
        receipt = json.loads(Path(args.receipt).read_text(encoding="utf-8"))
    elif args.input:
        receipt = build_receipt(Path(args.input).read_text(encoding="utf-8", errors="replace"), fmt=args.format, lane=args.lane,
                                machine=args.machine or default_machine(), tree=args.tree, command=args.command,
                                exit_code=args.exit_code, root=args.root)
    else:
        ap.error("--input, --receipt or --self-test is required")
    text = json.dumps(receipt, indent=2, sort_keys=False) + "\n"
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    elif not args.diff:
        sys.stdout.write(text)
    if args.diff:
        baseline = json.loads(Path(args.diff).read_text(encoding="utf-8"))
        print(render_diff(receipt, baseline))
    return 0


_VITEST_JSON = {
    "numTotalTests": 6, "numPassedTests": 3, "numFailedTests": 1, "numPendingTests": 2, "numTodoTests": 0,
    "testResults": [
        {"name": "/t/a.spec.ts", "status": "passed", "assertionResults": [{"status": "passed"}, {"status": "passed"}]},
        {"name": "/t/b.spec.ts", "status": "failed", "assertionResults": [{"status": "failed"}, {"status": "passed"}]},
        {"name": "/t/c.spec.ts", "status": "passed", "assertionResults": [{"status": "skipped"}, {"status": "skipped"}]},
        {"name": "/t/d.spec.ts", "status": "failed", "assertionResults": []},
    ],
}
_VITEST_TEXT = """
 FAIL  test/b.spec.ts > suite > case
 FAIL  test/d.spec.ts [ test/d.spec.ts ]
\x1b[2m Test Files \x1b[22m 2 failed | 1 passed | 1 skipped (4)
      Tests  1 failed | 3 passed | 2 expected fail | 2 skipped (8)
"""
_UNITTEST = """test_one (test_a.Case.test_one) ... ok
test_two (test_b.Case.test_two) ... FAIL
test_three (test_b.Case.test_three) ... skipped 'x'
======================================================================
FAIL: test_two (test_b.Case.test_two)
----------------------------------------------------------------------
Ran 3 tests in 0.010s

FAILED (failures=1, skipped=1)
"""


class SelfTest(unittest.TestCase):
    def receipt(self, text: str, fmt: str = "auto", root: str = "") -> dict:
        return build_receipt(text, fmt=fmt, lane="RX", machine="m", tree="t", command="c", exit_code=1, root=root)

    def test_vitest_json(self) -> None:
        r = self.receipt(json.dumps(_VITEST_JSON), root="/t/")
        self.assertEqual(r["source_format"], "vitest-json")
        self.assertEqual((r["files"], r["passed"], r["failed"], r["skipped"]), (4, 3, 1, 2))
        self.assertEqual(r["failing_files"], ["b.spec.ts", "d.spec.ts"])
        self.assertEqual(r["file_counts"], {"passed": 1, "failed": 2, "skipped": 1})
        self.assertEqual(r["schema_version"], SCHEMA_VERSION)

    def test_vitest_text(self) -> None:
        r = self.receipt(_VITEST_TEXT)
        self.assertEqual(r["source_format"], "vitest-text")
        self.assertEqual((r["files"], r["passed"], r["failed"], r["skipped"]), (4, 5, 1, 2))
        self.assertEqual(r["failing_files"], ["test/b.spec.ts", "test/d.spec.ts"])
        self.assertEqual(r["file_counts"], {"failed": 2, "passed": 1, "skipped": 1})

    def test_unittest(self) -> None:
        r = self.receipt(_UNITTEST)
        self.assertEqual(r["source_format"], "unittest")
        self.assertEqual((r["passed"], r["failed"], r["skipped"]), (1, 1, 1))
        self.assertEqual(r["failing_files"], ["test_b.Case"])

    def test_unittest_ok(self) -> None:
        r = self.receipt("test_a (m.C.test_a) ... ok\nRan 1 test in 0.001s\n\nOK\n")
        self.assertEqual((r["passed"], r["failed"], r["skipped"], r["failing_files"]), (1, 0, 0, []))

    def test_missing_summary_is_an_error(self) -> None:
        with self.assertRaises(ValueError):
            self.receipt("nothing here", fmt="vitest-text")
        with self.assertRaises(ValueError):
            self.receipt("nothing here", fmt="unittest")

    def test_diff(self) -> None:
        a = {"lane": "R2", "tree": "sb", "failing_files": ["x", "y"]}
        b = {"lane": "R2", "tree": "pristine", "failing_files": ["y", "z"]}
        self.assertEqual(diff_failing(a, b), {"added": ["x"], "removed": ["z"]})
        self.assertEqual(render_diff(a, b).splitlines(), ["diff R2 sb vs pristine: added 1 removed 1", "+ x", "- z"])

    def test_cli_writes_and_diffs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp, "in.json")
            src.write_text(json.dumps(_VITEST_JSON), encoding="utf-8")
            out = Path(tmp, "r.json")
            self.assertEqual(main(["--input", str(src), "--lane", "R2", "--root", "/t/", "--exit-code", "1", "--out", str(out),
                                   "--machine", "m"]), 0)
            receipt = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(receipt["exit_code"], 1)
            self.assertTrue(out.read_text(encoding="utf-8").endswith("}\n"))


if __name__ == "__main__":
    sys.exit(main())
