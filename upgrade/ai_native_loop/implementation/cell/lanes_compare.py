#!/usr/bin/env python3
"""Failure sets of the fast / db_worker lanes and their comparison with a baseline (A4 §7.1, §9.3; packet A4-E).

`lanes.sh` runs each lane and hands its raw output here:

  collect <out-dir> <tree-dir> <sha> reads <out-dir>/lanes_plan.tsv (name, kind, group, path prefix, rc, seconds per
                                     lane), <out-dir>/<lane>.json (Vitest JSON reporter) and <out-dir>/<lane>.log (tsc),
                                     writes <out-dir>/lanes_result.json: per lane the rc, the counts and the failure SET
  compare <result.json> <baseline>   prints new / gone entries per lane; exit 1 on a new failure or a lane that did not
                                     produce a result (timeout, crash); a failure the baseline lists and the run no longer
                                     shows is reported, never a failure
  baseline <result.json> <out> <sha> writes the baseline file (`lanes_baseline.json`) from a run on <sha>

A failure is a test FILE for Vitest (a file whose result is not `passed`, relative to the tree) and a `file: TSnnnn`
pair for tsc (line numbers move between commits; the file and the code do not). Sets are compared, never counts.
Pure stdlib; no value of the environment is read or printed.
"""
import json
import os
import re
import sys

SCHEMA = "ai-native.lanes-baseline.v1"
TSC = re.compile(r"^(?P<file>[^\s(][^(]*)\(\d+,\d+\): error (?P<code>TS\d+):")


def vitest(path, tree):
    data = json.load(open(path, encoding="utf8"))
    failing = set()
    for result in data.get("testResults", []):
        if result.get("status") != "passed":
            failing.add(os.path.relpath(result.get("name", "?"), tree))
    counts = {key: data.get(key, 0) for key in ("numTotalTestSuites", "numFailedTestSuites", "numPassedTests",
                                                "numFailedTests", "numPendingTests", "numTodoTests")}
    return sorted(failing), counts


def tsc(path, prefix):
    errors, total = set(), 0
    for line in open(path, encoding="utf8", errors="replace"):
        m = TSC.match(line.strip())
        if m:
            total += 1
            errors.add(f"{os.path.normpath(os.path.join(prefix, m.group('file')))}: {m.group('code')}")
    return sorted(errors), {"error_lines": total}


def collect(out, tree, sha):
    lanes = {}
    for line in open(os.path.join(out, "lanes_plan.tsv"), encoding="utf8"):
        name, kind, group, prefix, rc, seconds = line.rstrip("\n").split("\t")
        lane = {"rc": int(rc), "prefix": prefix}
        entry = {"kind": kind, "group": group, "rc": int(rc), "seconds": int(seconds)}
        try:
            if kind == "vitest":
                entry["failures"], entry["counts"] = vitest(os.path.join(out, f"{name}.json"), tree)
            else:
                entry["failures"], entry["counts"] = tsc(os.path.join(out, f"{name}.log"), lane["prefix"])
            # a tsc that exits non-zero with no parsed error, or a Vitest run with failures and rc 0, is not a result
            if kind == "tsc" and lane.get("rc") not in (0, None) and not entry["failures"]:
                entry["error"] = "tsc exited non-zero without an error line"
        except (OSError, ValueError) as error:
            entry["error"] = f"no result: {type(error).__name__}"
            entry["failures"] = None
        lanes[name] = entry
    doc = {"schema_version": "ai-native.lanes-result.v1", "tree": tree, "tree_sha": sha or None, "lanes": lanes}
    with open(os.path.join(out, "lanes_result.json"), "w", encoding="utf8") as handle:
        json.dump(doc, handle, indent=2)
        handle.write("\n")
    return 0


def compare(result_path, baseline_path):
    result = json.load(open(result_path, encoding="utf8"))
    baseline = json.load(open(baseline_path, encoding="utf8"))
    if baseline.get("schema_version") != SCHEMA:
        print(f"lanes: baseline schema {baseline.get('schema_version')!r} is not {SCHEMA}")
        return 1
    bad = 0
    for name, entry in result["lanes"].items():
        base = baseline["lanes"].get(name)
        if base is None:
            print(f"{name}: NO_BASELINE (the baseline file has no such lane)")
            bad = 1
            continue
        if entry.get("failures") is None or entry.get("error"):
            print(f"{name}: LANE_ERROR {entry.get('error')} rc={entry.get('rc')}")
            bad = 1
            continue
        now, then = set(entry["failures"]), set(base["failures"])
        new, gone = sorted(now - then), sorted(then - now)
        verdict = "NEW_FAILURE" if new else "SAME_AS_BASELINE" if not gone else "FEWER_THAN_BASELINE"
        print(f"{name}: {verdict} failures={len(now)} baseline={len(then)} rc={entry.get('rc')} counts="
              + json.dumps(entry.get("counts"), separators=(",", ":")))
        for item in new:
            print(f"  new  {item}")
        for item in gone:
            print(f"  gone {item}")
        bad = bad or bool(new)
    print("lanes=" + ("FAIL" if bad else "PASS") + f" baseline_tree_sha={baseline.get('tree_sha')}")
    return 1 if bad else 0


def write_baseline(result_path, out, sha):
    result = json.load(open(result_path, encoding="utf8"))
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        print("lanes: the baseline sha must be a full 40-hex commit")
        return 2
    lanes = {}
    for name, entry in result["lanes"].items():
        if entry.get("failures") is None or entry.get("error"):
            print(f"lanes: {name} has no result; a baseline is only written from a complete run")
            return 1
        lanes[name] = {"kind": entry["kind"], "group": entry["group"], "failures": entry["failures"],
                       "counts": entry["counts"]}
    doc = {"schema_version": SCHEMA, "tree_sha": sha,
           "note": "failure sets of a full lanes.sh run on tree_sha; compared as sets (cell/lanes_compare.py)",
           "lanes": lanes}
    with open(out, "w", encoding="utf8") as handle:
        json.dump(doc, handle, indent=2)
        handle.write("\n")
    print(f"lanes: baseline written ({len(lanes)} lanes)")
    return 0


def main(argv):
    if len(argv) == 4 and argv[0] == "collect":
        return collect(argv[1], argv[2], argv[3])
    if len(argv) == 3 and argv[0] == "compare":
        return compare(argv[1], argv[2])
    if len(argv) == 4 and argv[0] == "baseline":
        return write_baseline(argv[1], argv[2], argv[3])
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
