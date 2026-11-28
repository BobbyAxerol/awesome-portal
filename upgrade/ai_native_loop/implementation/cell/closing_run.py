#!/usr/bin/env python3
"""Plan, failure classification, summary and run identity of an AI Native closing (A4 §9.2–§9.3; packet A4-E).

`closing_run.sh` is the runner; this file holds the parts that are data, not shell:

  plan <checkout> <order.json> <lane> <provider_mode> [<spec-filter-regex>]
        prints the closing as tab-separated steps, one per line (the runner executes them in order; --dry-run prints
        them). The spec SET is apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts of <checkout>; order.json only
        places specs (see its `note`). Exit 1 when order.json names a spec that matches no file or several, or a
        spec file is neither placed, new nor excluded twice over.
  classify <out> <tag> <name>
        prints the outside causes found in the failed attempt's log and every trace member under its result dir
        (RESEARCH_ADMISSION_SATURATED, ERR_NETWORK_CHANGED); empty when none (then no retry)
  summary <out>
        summary.tsv (spec, phase, first attempt rc / seconds, retry rc / seconds, classification) → summary.txt
  identity <out> <json-args-file>
        writes <out>/run_identity.json from the facts the runner gathered (no secret value is read: the cell env is
        digested with every secret-named value blanked first)

Step kinds printed by `plan` (fields after the kind):
  lanes <fast|db_worker> · reset <adapter-mode> · sandbox_probe · spec <phase> <name> <K=V;K=V> ·
  slot_begin <id> <kind> <key> <value> <quote> · slot_end <id> <kind> <key> <restore> · skip <id> <reason> ·
  worker_evidence · ai_native_flag <true|false> · adapter <off|test> · br110 · ops_check [--db-pause|--db-stop] ·
  leak_scan · runbook_check
Pure stdlib.
"""
import datetime
import glob
import hashlib
import json
import os
import re
import sys
import zipfile

SPEC_DIR = "apps/portal/frontend/e2e/ai-native/real"
CAUSES = re.compile(r"RESEARCH_ADMISSION_SATURATED|ERR_NETWORK_CHANGED")
SECRET_NAME = re.compile(r"SECRET|PASSWORD|TOKEN|KEY|SALT", re.I)
LANES = ("fast", "db_worker", "real_e2e", "visual_shared", "ops_fault", "all")
ADAPTER = {"TEST_ADAPTER": "test", "OFF": "off"}


def spec_files(checkout):
    return sorted(os.path.basename(p)[: -len(".real-spec.ts")]
                  for p in glob.glob(os.path.join(checkout, SPEC_DIR, "*.real-spec.ts")))


def pattern(name):
    """The Playwright file filter of one spec (a regex over the path); unique by the plan's check."""
    return re.escape(name) + r"\.real-spec\.ts"


def env_text(env):
    return ";".join(f"{k}={v}" for k, v in sorted((env or {}).items()))


def plan(checkout, order_path, lane, mode, spec_filter=None):
    order = json.load(open(order_path, encoding="utf8"))
    files = spec_files(checkout)
    problems = []
    for name in files:
        hits = [f for f in files if re.search(pattern(name), f + ".real-spec.ts")]
        if hits != [name]:
            problems.append(f"filter of {name} matches {hits}")
    named = list(order["head"]) + list(order["flag_on"]["specs"]) + list(order["main"]) + list(order["restart_tail"])
    named += [s["spec"] for s in order["slots"]] + list(order["flag_off"]["specs"]) + [order["walk"]["spec"]]
    # A4 closing 5: specs that run only in the adapter-off slot, after the walk (qe-p13-provider-off, A3 §13).
    named += list(order["walk"].get("adapter_off_specs", []))
    named += list(order["last"]) + list(order["excluded"])
    for name in sorted(set(named)):
        if name not in files:
            problems.append(f"closing_order.json names {name}, which is no spec file of the checkout")
    placed = set(named) - set(order["excluded"])
    for name in order["excluded"]:
        if name in placed:
            problems.append(f"{name} is both excluded and placed")
    new = sorted(set(files) - set(named))
    keep = (lambda n: re.search(spec_filter, n) is not None) if spec_filter else (lambda n: True)
    steps = []
    adapter = ADAPTER[mode]

    def spec(phase, name, env=None):
        if keep(name):
            steps.append(("spec", phase, name, env_text(env)))

    def real_e2e():
        steps.append(("reset", adapter))
        steps.append(("sandbox_probe",))
        for name in order["head"]:
            spec("head", name)
        for name in order["flag_on"]["specs"]:
            spec("flag_on", name, order["flag_on"]["spec_env"])
        for name in order["main"]:
            spec("main", name)
        for name in new:
            spec("new", name)
        for name in order["restart_tail"]:
            spec("restart_tail", name)
        for slot in order["slots"]:
            if not keep(slot["spec"]):
                continue
            need = slot.get("needs_provider_mode")
            if need and need != mode:
                steps.append(("skip", slot["id"], f"needs provider mode {need}, this closing runs {mode}"))
                continue
            steps.append(("slot_begin", slot["id"], slot["kind"], slot.get("key", "-"), slot["value"],
                          "quote" if slot.get("quote") else "plain"))
            spec(f"slot:{slot['id']}", slot["spec"], slot.get("spec_env"))
            steps.append(("slot_end", slot["id"], slot["kind"], slot.get("key", "-"), slot.get("restore", "-")))
        steps.append(("worker_evidence",))
        off = [n for n in order["flag_off"]["specs"] if keep(n)]
        if off:
            steps.append(("ai_native_flag", "false"))
            for name in off:
                spec("flag_off", name, order["flag_off"]["spec_env"])
            steps.append(("ai_native_flag", "true"))

    def visual():
        name = order["walk"]["spec"]
        if not keep(name):
            return
        spec("walk", name)
        if adapter == "off":
            steps.append(("skip", "walk-adapter-off", "the default slot of this closing is already adapter off"))
            return
        steps.append(("adapter", "off"))
        spec("walk:adapter-off", name)
        for extra in order["walk"].get("adapter_off_specs", []):
            spec("walk:adapter-off", extra)
        steps.append(("adapter", adapter))

    def last():
        for name in order["last"]:
            spec("last", name)

    def ops():
        steps.extend([("br110",), ("ops_check", "-"), ("ops_check", "--db-pause"), ("ops_check", "--db-stop"),
                      ("leak_scan",), ("runbook_check",)])

    if lane in ("fast", "all"):
        steps.append(("lanes", "fast"))
    if lane in ("db_worker", "all"):
        steps.append(("lanes", "db_worker"))
    if lane in ("real_e2e", "all"):
        real_e2e()
    if lane in ("visual_shared", "all"):
        visual()
    if lane in ("real_e2e", "all"):
        last()
    if lane in ("ops_fault", "all"):
        ops()
    return steps, problems, {"spec_files": len(files), "new": new, "excluded": order["excluded"]}


def classify(out, tag, name):
    blob = ""
    log = os.path.join(out, f"{tag}-{name}.log")
    if os.path.exists(log):
        blob += open(log, errors="ignore").read()
    # the network cause may sit only in the trace of the failed test (S12-P21), so every trace member is read too
    for path in glob.glob(os.path.join(out, f"res-{tag}-{name}", "*", "trace.zip")):
        try:
            with zipfile.ZipFile(path) as archive:
                for member in archive.namelist():
                    if member.endswith((".trace", ".network")):
                        blob += archive.read(member).decode("utf8", "ignore")
        except zipfile.BadZipFile:
            pass
    return " ".join(sorted(set(CAUSES.findall(blob))))


def summary(out):
    rows = [line.rstrip("\n").split("\t") for line in open(os.path.join(out, "summary.tsv"), encoding="utf8")]
    head = ("spec", "phase", "first_rc", "first_s", "retry_rc", "retry_s", "classification")
    counts = {}
    for row in rows:
        counts[row[6]] = counts.get(row[6], 0) + 1
    width = [max(len(head[i]), *(len(r[i]) for r in rows)) if rows else len(head[i]) for i in range(len(head))]
    lines = ["  ".join(h.ljust(w) for h, w in zip(head, width))]
    lines += ["  ".join(c.ljust(w) for c, w in zip(row, width)) for row in rows]
    first_pass = sum(1 for r in rows if r[2] == "0")
    lines.append("")
    lines.append(f"specs={len(rows)} first_attempt_pass={first_pass} retries={sum(1 for r in rows if r[4] != '-')} "
                 + " ".join(f"{k}={v}" for k, v in sorted(counts.items())))
    with open(os.path.join(out, "summary.txt"), "w", encoding="utf8") as handle:
        handle.write("\n".join(lines) + "\n")
    print(lines[-1])
    return 0


def digest16(data):
    return "sha256-16:" + hashlib.sha256(data).hexdigest()[:16]


def sanitized_env_digest(path):
    if not os.path.exists(path):
        return None
    kept = []
    for line in open(path, encoding="utf8"):
        line = line.rstrip("\n")
        key = line.split("=", 1)[0]
        kept.append(f"{key}=<secret>" if "=" in line and SECRET_NAME.search(key) else line)
    return digest16("\n".join(sorted(kept)).encode())


def identity(out, args_path):
    a = json.load(open(args_path, encoding="utf8"))
    cell = json.load(open(a["cell_identity"], encoding="utf8")) if a.get("cell_identity") and os.path.exists(a["cell_identity"]) else {}
    boot = json.load(open(a["bootstrap_record"], encoding="utf8")) if a.get("bootstrap_record") and os.path.exists(a["bootstrap_record"]) else None
    features = cell.get("features")
    snap = cell.get("data_snapshot") or {}
    doc = {
        "schema_version": "ai-native.run-identity.v1",
        "checkout_sha": a["candidate_sha"],
        "integration_target_sha": a.get("integration_target_sha"),
        "suite": a.get("suite"),
        "lane": a["lane"], "provider_mode": a["provider_mode"], "cell_id": a["cell_id"],
        "compose_project": a["cell_id"], "spec_filter": a.get("spec_filter") or None,
        "host": a.get("host"), "started_at_utc": a.get("started"),
        "ended_at_utc": a.get("ended") or None,
        "status": a.get("status"),
        "cell_identity": {
            "git_commit": cell.get("git_commit"), "matches_candidate": cell.get("git_commit") == a["candidate_sha"] if cell else None,
            "recorded_at_utc": cell.get("recorded_at_utc"),
        },
        "images": cell.get("images"),
        "migration_head": cell.get("last_migration"),
        "dataset_snapshot_ref": (f"hmd:{snap.get('label')}#manifest-sha256:{snap.get('release_manifest_sha256')}"
                                 if snap.get("label") else None),
        "engine_release": cell.get("engine_release"),
        "flags_digest": digest16(json.dumps(features, sort_keys=True, separators=(",", ":")).encode()) if features else None,
        "sanitized_config_digest": sanitized_env_digest(a.get("cell_env", "")),
        "toolchain": a.get("toolchain"),
        "bootstrap": boot,
        "receipts_dir": a.get("receipts_dir"), "out_dir": out,
        "plan_digest": digest16(open(os.path.join(out, "plan.tsv"), "rb").read()) if os.path.exists(os.path.join(out, "plan.tsv")) else None,
        "written_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    target = os.path.join(out, "run_identity.json")
    with open(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf8") as handle:
        json.dump(doc, handle, indent=2)
        handle.write("\n")
    return 0


def main(argv):
    if len(argv) in (5, 6) and argv[0] == "plan":
        checkout, order, lane, mode = argv[1:5]
        if lane not in LANES or mode not in ADAPTER:
            print(f"closing_run: lane {lane!r} / provider mode {mode!r} not supported", file=sys.stderr)
            return 2
        steps, problems, info = plan(checkout, order, lane, mode, argv[5] if len(argv) == 6 and argv[5] else None)
        for problem in problems:
            print(f"closing_run: plan: {problem}", file=sys.stderr)
        for step in steps:
            print("\t".join(step))
        print(f"# spec_files={info['spec_files']} new={len(info['new'])} {' '.join(info['new'])} excluded="
              + ",".join(sorted(info["excluded"])), file=sys.stderr)
        return 1 if problems else 0
    if len(argv) == 4 and argv[0] == "classify":
        print(classify(*argv[1:]))
        return 0
    if len(argv) == 2 and argv[0] == "summary":
        return summary(argv[1])
    if len(argv) == 3 and argv[0] == "identity":
        return identity(argv[1], argv[2])
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
