#!/usr/bin/env python3
"""Dependency pins of a clean checkout for the AI Native closing (A4 §9.3; packet A4-E).

Reads the pins the checkout itself declares and compares them with what this host would run:

  node        `engines.node` of apps/portal/frontend/package.json (and the roadmap frontend's .nvmrc) vs `node --version`
  python      the `FROM python:<x>@sha256:<d>` pin of deploy/images/portal-api.Dockerfile (product Python runs there)
              vs the host `python3` (host tools are stdlib-only and run with -I)
  playwright  the @playwright/test version in apps/portal/frontend/package-lock.json, the visual image tag of
              scripts/portal-web-visual.sh and its digest in cell/pins.json vs `docker image inspect`
  locks       sha256 and lockfileVersion of every tracked package-lock.json of the four lane packages; with
              --link-from, the linked node_modules/.package-lock.json (what npm actually installed) entry by entry
              against the checkout's lock: a different version or integrity is a FAIL, a non-optional package the
              lock names but the install lacks is DRIFT, an optional platform binary that is absent is fine

Each check is PASS, DRIFT (recorded, accepted only with --allow-drift) or FAIL (never accepted). One exception, named
and recorded: with --accept-link-mismatch a linked install whose entries differ from the lock (version, integrity, or
an installed package the lock does not name) reads LINK_MISMATCH_ACCEPTED instead of FAIL. It is meant for a host whose
shared node_modules predate the commit: the cell images install from the lockfiles in their own build, so the host
install only runs Playwright and the lanes; a lane result on such an install is a result on THAT install, not on the
lock (the record lists every differing entry).
Prints one `name=STATUS detail` line per check, writes the JSON record with --record FILE (mode 600).
Exit codes: 0 every check PASS (or DRIFT with --allow-drift) · 1 a FAIL, or a DRIFT without --allow-drift · 2 usage.

Usage: python3 -I pins_check.py <checkout> [--link-from <checkout>] [--allow-drift] [--accept-link-mismatch]
                                [--record FILE]
"""
import hashlib
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
# the roadmap frontend is a lane package too: apps/portal/frontend/tsconfig.json maps `@/*` into its src, whose imports
# resolve from its own node_modules (fe_tsc fails on 34 file:code pairs without it)
LANE_PACKAGES = ("packages/contracts", "apps/control-api", "apps/portal/frontend", "features/roadmap-task-board/frontend")


def run(*cmd):
    try:
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout.strip() if done.returncode == 0 else None


def version_tuple(text):
    return tuple(int(x) for x in re.findall(r"\d+", text)[:3])


def satisfies(version, spec):
    """Only the comparator forms the repo uses: `>=a.b[.c]`, `<a[.b]`, `^a.b.c`, separated by spaces."""
    v = version_tuple(version)
    for part in spec.split():
        m = re.fullmatch(r"(>=|<=|>|<|\^)?(\d+(?:\.\d+){0,2})", part)
        if not m:
            return None
        op, ref = m.group(1) or "=", version_tuple(m.group(2))
        pad = v[:len(ref)]
        ok = {">=": v >= ref, "<=": pad <= ref, ">": v > ref, "<": pad < ref, "=": pad == ref,
              "^": v >= ref and v[:1] == ref[:1]}[op]
        if not ok:
            return False
    return True


def check_node(root):
    pkg = json.load(open(os.path.join(root, "apps/portal/frontend/package.json"), encoding="utf8"))
    spec = pkg.get("engines", {}).get("node")
    nvmrc = os.path.join(root, "features/roadmap-task-board/frontend/.nvmrc")
    major = open(nvmrc, encoding="utf8").read().strip() if os.path.exists(nvmrc) else None
    host = run("node", "--version")
    detail = {"engines": spec, "nvmrc": major, "host": host}
    if not spec or host is None:
        return "FAIL", detail
    ok = satisfies(host, spec) and (major is None or version_tuple(host)[:1] == version_tuple(major)[:1])
    return ("PASS" if ok else "DRIFT"), detail


def check_python(root):
    text = open(os.path.join(root, "deploy/images/portal-api.Dockerfile"), encoding="utf8").read()
    m = re.search(r"^FROM python:((\d+\.\d+\.\d+)[^@\s]*)@(sha256:[0-9a-f]{64})", text, re.M)
    host = run("python3", "--version")
    detail = {"image_pin": f"python:{m.group(1)}@{m.group(3)}" if m else None, "host": host,
              "note": "product Python runs in the pinned image; host python3 runs the stdlib-only tools with -I"}
    if not m or host is None:
        return "FAIL", detail
    return ("PASS" if version_tuple(host)[:2] == version_tuple(m.group(2))[:2] else "DRIFT"), detail


def check_playwright(root):
    lock = json.load(open(os.path.join(root, "apps/portal/frontend/package-lock.json"), encoding="utf8"))
    locked = lock["packages"].get("node_modules/@playwright/test", {}).get("version")
    script = open(os.path.join(root, "scripts/portal-web-visual.sh"), encoding="utf8").read()
    tag = re.search(r'IMAGE="(mcr\.microsoft\.com/playwright:[^"]+)"', script)
    pins = json.load(open(os.path.join(HERE, "pins.json"), encoding="utf8"))["playwright"]
    observed = run("docker", "image", "inspect", "--format", "{{json .RepoDigests}}", tag.group(1)) if tag else None
    digests = json.loads(observed) if observed else []
    detail = {"locked_version": locked, "pinned_version": pins["version"], "image": tag.group(1) if tag else None,
              "pinned_digest": pins["image_digest"], "observed_digests": digests}
    if locked != pins["version"] or not tag or tag.group(1) != pins["image"]:
        return "FAIL", detail
    if not digests:
        detail["note"] = "image not in the local store (or no docker): digest not checked"
        return "DRIFT", detail
    return ("PASS" if any(d.endswith(pins["image_digest"]) for d in digests) else "FAIL"), detail


def lock_entries(path):
    data = json.load(open(path, encoding="utf8"))
    return {k: v for k, v in data.get("packages", {}).items() if k}


def check_locks(root, link_from, accept_mismatch=False):
    detail, found = {}, set()
    for package in LANE_PACKAGES:
        lock_path = os.path.join(root, package, "package-lock.json")
        raw = open(lock_path, "rb").read()
        entry = {"sha256": hashlib.sha256(raw).hexdigest(), "lockfileVersion": json.loads(raw).get("lockfileVersion")}
        if link_from:
            hidden = os.path.join(link_from, package, "node_modules", ".package-lock.json")
            if not os.path.exists(hidden):
                entry["linked"] = "no node_modules/.package-lock.json to compare"
                found.add("FAIL")
            else:
                want, have = lock_entries(lock_path), lock_entries(hidden)
                mismatch = sorted(k for k in want if k in have and (want[k].get("version"), want[k].get("integrity"))
                                  != (have[k].get("version"), have[k].get("integrity")))
                missing = sorted(k for k in want if k not in have and not want[k].get("optional"))
                extra = sorted(k for k in have if k not in want)
                entry["linked"] = {"entries_locked": len(want), "entries_installed": len(have),
                                   "version_or_integrity_mismatch": mismatch, "missing_non_optional": missing,
                                   "installed_not_locked": extra,
                                   "optional_absent": sum(1 for k in want if k not in have and want[k].get("optional"))}
                if mismatch or extra:
                    found.add("LINK_MISMATCH_ACCEPTED" if accept_mismatch else "FAIL")
                if missing:
                    found.add("DRIFT")
        detail[package] = entry
    # the worst finding names the check; a DRIFT under an accepted mismatch still needs --allow-drift (main reads it)
    for status in ("FAIL", "LINK_MISMATCH_ACCEPTED", "DRIFT"):
        if status in found:
            detail["also_drift"] = status != "DRIFT" and "DRIFT" in found
            return status, detail
    return "PASS", detail


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0 if argv else 2
    root, link_from, allow, accept, record = argv[0], None, False, False, None
    rest = argv[1:]
    while rest:
        flag = rest.pop(0)
        if flag == "--link-from" and rest:
            link_from = rest.pop(0)
        elif flag == "--allow-drift":
            allow = True
        elif flag == "--accept-link-mismatch":
            accept = True
        elif flag == "--record" and rest:
            record = rest.pop(0)
        else:
            print(f"pins_check: unknown argument {flag}", file=sys.stderr)
            return 2
    results = {}
    for name, fn in (("node", check_node), ("python", check_python), ("playwright", check_playwright)):
        try:
            results[name] = fn(root)
        except (OSError, ValueError, KeyError) as error:
            results[name] = ("FAIL", {"error": type(error).__name__})
    results["locks"] = check_locks(root, link_from, accept)
    for name, (status, detail) in results.items():
        print(f"pin_{name}={status} " + json.dumps(detail, separators=(",", ":"), sort_keys=True))
    statuses = [status for status, _ in results.values()]
    if results["locks"][1].get("also_drift"):
        statuses.append("DRIFT")
    ok = "FAIL" not in statuses and (allow or "DRIFT" not in statuses)
    verdict = ("PASS" if all(s == "PASS" for s in statuses) else "FAIL" if not ok
               else "PASS_WITH_ACCEPTED_LINK_MISMATCH" if "LINK_MISMATCH_ACCEPTED" in statuses else "PASS_WITH_DRIFT")
    print(f"pins={verdict}")
    if record:
        doc = {"verdict": verdict, "allow_drift": allow, "accept_link_mismatch": accept,
               "checks": {name: {"status": status, **detail} for name, (status, detail) in results.items()}}
        with open(os.open(record, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf8") as handle:
            json.dump(doc, handle, indent=2, sort_keys=True)
            handle.write("\n")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
