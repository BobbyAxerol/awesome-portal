#!/usr/bin/env python3
"""Two-layer evidence export of an AI Native closing (A4 §10; packet A4-E). Called by export_review_pack.sh.

  python3 -I review_pack.py <receipt-dir> <pack-dir> [--run-dir DIR] [--retention TEXT] [--no-traces]

Layer 1, the REVIEW PACK written to <pack-dir> (shareable; never the raw files):
  receipts/<test_id>.shareable.json   the pseudonymized copies cell.ts writes beside each receipt (raw receipts stay raw)
  run_ids.json                        test_id → canonical_run_refs, status, mapped requirement ids (refs, no values)
  failed_attempts.json                every attempts/<dir>/attempt.json: test prefix, status, error text (text-redacted)
  attempts/<dir>/trace.zip            the trace passed through redact_trace.py again (a trace that cannot be redacted
                                      is left out and named in pack_manifest.json); --no-traces keeps the index only
  attempts/<dir>/*.png, *.md          screenshots as recorded; error-context.md text-redacted
  run/…                               with --run-dir: summary.txt / .tsv, steps.tsv, plan.tsv, run_identity.json,
                                      lanes compare.txt, every *.log text-redacted (Playwright raw output stays raw)
  digests.json                        sha256 of every pack file AS WRITTEN (the redacted bytes; never a raw digest)
  pack_manifest.json                  source, counts, refused and left-out files with the reason, the scan result
Layer 2, the RAW EVIDENCE stays where it is; <pack-dir>/raw_evidence_access.json records its path, owner, mode,
retention, the raw sha256 of every raw file, and the raw ↔ pack mapping by relative path (`transform` says what was
done: copied, redact_trace, text_redacted, shareable_copy, indexed, refused:<reason>, left_out:<reason>).

Never copied (refused, named in the manifest): auth storage state (a JSON with `cookies` and `origins`), `.env*`,
private keys / certificates (`*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`), DB dumps (`*.dump`, `*.sql`, `*.sql.gz`,
`*.backup`, `*.sqlite*`), the cell home's secret files (cell.env, identities*.json, one-time-credentials.txt,
control-api-secrets/), and the raw receipt JSON itself. After the copy the pack is scanned for secret-shaped strings
(SHAPES below); the caller also runs `leak_scan.py --dir` with the cell's own secret values. Exit 1 on a scan hit
(the pack is then emptied but for the scan report), 2 on usage.
"""
import datetime
import hashlib
import importlib.util
import io
import json
import os
import pwd
import re
import shutil
import stat
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REFUSED_NAMES = re.compile(r"(^\.env)|(\.pem$)|(\.key$)|(^id_(rsa|ed25519|ecdsa))|(\.dump$)|(\.sql$)|(\.sql\.gz$)|"
                           r"(\.backup$)|(\.sqlite\d?$)|(^cell\.env)|(^identities.*\.json$)|(^one-time-credentials)|"
                           r"(^storage-?state.*\.json$)|(\.auth\.json$)", re.I)
REFUSED_DIRS = ("control-api-secrets", ".ssh", ".gnupg")
SHAPES = {
    "bearer": re.compile(rb"[Bb]earer\s+[A-Za-z0-9._~+/-]{20,}"),
    "cookie_host_session": re.compile(rb"__Host-[A-Za-z0-9_-]+=(?!<redacted>)[A-Za-z0-9._~%+/-]{20,}"),
    "private_key": re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "password_assignment": re.compile(rb"(?i)password[\"']?\s*[:=]\s*[\"'](?!<redacted>)[^\"'\s]{8,}"),
    "aws_access_key": re.compile(rb"\bAKIA[0-9A-Z]{16}\b"),
    "github_token": re.compile(rb"\bgh[pousr]_[A-Za-z0-9]{36,}\b"),
    "provider_api_key": re.compile(rb"\bsk-(?:ant-)?[A-Za-z0-9_-]{24,}\b"),
    "jwt": re.compile(rb"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"),
    "credential_field": re.compile(rb"(?i)\"(?:credential|api[_-]?key|client[_-]?secret)\"\s*:\s*\"(?!<redacted>)[^\"]{12,}\""),
}


def load_redactor():
    spec = importlib.util.spec_from_file_location("redact_trace", os.path.join(HERE, "redact_trace.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def is_auth_state(path):
    if not path.endswith(".json"):
        return False
    try:
        data = json.load(open(path, encoding="utf8"))
    except (OSError, ValueError, UnicodeDecodeError):
        return False
    return isinstance(data, dict) and "cookies" in data and "origins" in data


def write_text(path, text):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf8") as handle:
        handle.write(text)


def write_json(path, doc):
    write_text(path, json.dumps(doc, indent=2, sort_keys=True, ensure_ascii=False) + "\n")


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), mode=0o700, exist_ok=True)
    shutil.copyfile(src, dst)
    os.chmod(dst, 0o600)


def scan_pack(pack):
    hits = {}
    for base, _dirs, files in os.walk(pack):
        for file in files:
            path = os.path.join(base, file)
            rel = os.path.relpath(path, pack)
            raw = open(path, "rb").read()
            blobs = [raw]
            if file.endswith(".zip"):
                try:
                    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                        blobs = [archive.read(m) for m in archive.namelist()]
                except zipfile.BadZipFile:
                    pass
            for name, pattern in SHAPES.items():
                n = sum(len(pattern.findall(b)) for b in blobs)
                if n:
                    hits.setdefault(rel, {})[name] = n
    return hits


def main(argv):
    if len(argv) < 2 or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0 if argv and argv[0] in ("-h", "--help") else 2
    src, pack = os.path.abspath(argv[0]), os.path.abspath(argv[1])
    run_dir, retention, traces = None, "kept on the host until Bobby's acceptance of the handoff (A4 §10); never in Git", True
    rest = argv[2:]
    while rest:
        flag = rest.pop(0)
        if flag == "--run-dir" and rest:
            run_dir = os.path.abspath(rest.pop(0))
        elif flag == "--retention" and rest:
            retention = rest.pop(0)
        elif flag == "--no-traces":
            traces = False
        else:
            print(f"review_pack: unknown argument {flag}", file=sys.stderr)
            return 2
    redactor = load_redactor()
    mapping, refused, left_out, raw_digests = [], [], [], {}
    counts = {"shareable_copies": 0, "traces": 0, "screenshots": 0, "text_redacted": 0, "attempts": 0}
    run_ids, attempts = {}, []

    def note(raw_rel, pack_rel, transform):
        mapping.append({"raw": raw_rel, "redacted": pack_rel, "transform": transform})

    for base, dirs, files in os.walk(src):
        for d in dirs:
            if d in REFUSED_DIRS:
                refused.append({"path": os.path.relpath(os.path.join(base, d), src) + "/", "reason": "secret directory"})
        dirs[:] = sorted(d for d in dirs if d not in REFUSED_DIRS)
        for file in sorted(files):
            path = os.path.join(base, file)
            rel = os.path.relpath(path, src)
            if os.path.islink(path):
                left_out.append({"path": rel, "reason": "symbolic link"})
                note(rel, None, "left_out:symlink")
                continue
            raw_digests[rel] = sha256(path)
            if REFUSED_NAMES.search(file) or is_auth_state(path):
                reason = "auth storage state" if is_auth_state(path) else "secret-bearing file type"
                refused.append({"path": rel, "reason": reason})
                note(rel, None, f"refused:{reason}")
                continue
            top = rel.split(os.sep)[0]
            if top == "attempts" and len(rel.split(os.sep)) == 3:
                dst_rel = rel
                dst = os.path.join(pack, dst_rel)
                if file == "attempt.json":
                    data = json.load(open(path, encoding="utf8"))
                    counts["attempts"] += 1
                    attempts.append({"attempt": rel.split(os.sep)[1], "test_prefix": data.get("test_prefix"),
                                     "status": data.get("status"),
                                     "error": redactor.redact_text(str(data.get("error"))) if data.get("error") else None})
                    note(rel, "failed_attempts.json", "indexed")
                elif file.endswith(".zip"):
                    if not traces:
                        note(rel, None, "left_out:--no-traces")
                        continue
                    copy(path, dst)
                    try:
                        redactor.redact_zip(dst)
                    except (OSError, zipfile.BadZipFile) as error:
                        os.unlink(dst)
                        left_out.append({"path": rel, "reason": f"trace could not be redacted ({type(error).__name__})"})
                        note(rel, None, "left_out:redaction_failed")
                        continue
                    counts["traces"] += 1
                    note(rel, dst_rel, "redact_trace")
                elif file.endswith(".png"):
                    copy(path, dst)
                    counts["screenshots"] += 1
                    note(rel, dst_rel, "copied")
                elif file.endswith((".md", ".txt", ".log")):
                    write_text(dst, redactor.redact_text(open(path, encoding="utf8", errors="replace").read()))
                    counts["text_redacted"] += 1
                    note(rel, dst_rel, "text_redacted")
                else:
                    left_out.append({"path": rel, "reason": "unknown attempt file type"})
                    note(rel, None, "left_out:unknown_type")
            elif os.sep not in rel and file.endswith(".shareable.json"):
                dst_rel = os.path.join("receipts", file)
                write_text(os.path.join(pack, dst_rel), redactor.redact_text(open(path, encoding="utf8").read()))
                counts["shareable_copies"] += 1
                note(rel, dst_rel, "shareable_copy")
            elif os.sep not in rel and file.endswith(".json"):
                # the raw receipt: its refs go to run_ids.json, its bytes stay raw (the shareable copy is the pack's)
                data = json.load(open(path, encoding="utf8"))
                if "test_id" in data:
                    run_ids[data["test_id"]] = {"status": data.get("status"),
                                                "canonical_run_refs": data.get("canonical_run_refs") or [],
                                                "mapped_requirement_ids": data.get("mapped_requirement_ids") or [],
                                                "tested_head_sha": data.get("tested_head_sha")}
                    note(rel, "run_ids.json", "indexed")
                else:
                    left_out.append({"path": rel, "reason": "top-level JSON that is no receipt"})
                    note(rel, None, "left_out:not_a_receipt")
            else:
                left_out.append({"path": rel, "reason": "outside the pack layout (raw layer only)"})
                note(rel, None, "left_out:layout")

    if run_dir:
        for file in sorted(os.listdir(run_dir)):
            path = os.path.join(run_dir, file)
            if not os.path.isfile(path) or os.path.islink(path):
                continue
            rel = os.path.join("run", file)
            raw_rel = os.path.join("<run-dir>", file)
            raw_digests[raw_rel] = sha256(path)
            if REFUSED_NAMES.search(file) or is_auth_state(path):
                refused.append({"path": raw_rel, "reason": "secret-bearing file type"})
                note(raw_rel, None, "refused:secret-bearing file type")
            elif file in ("summary.txt", "summary.tsv", "steps.tsv", "plan.tsv", "run_identity.json") or file.endswith(".log") or file.endswith(".txt"):
                write_text(os.path.join(pack, rel), redactor.redact_text(open(path, encoding="utf8", errors="replace").read()))
                counts["text_redacted"] += 1
                note(raw_rel, rel, "text_redacted")
            else:
                note(raw_rel, None, "left_out:layout")
        for lanes in sorted(d for d in os.listdir(run_dir) if d.startswith("lanes-") and os.path.isdir(os.path.join(run_dir, d))):
            compare = os.path.join(run_dir, lanes, "compare.txt")
            if os.path.exists(compare):
                write_text(os.path.join(pack, "run", lanes, "compare.txt"), open(compare, encoding="utf8").read())
                note(os.path.join("<run-dir>", lanes, "compare.txt"), os.path.join("run", lanes, "compare.txt"), "copied")

    write_json(os.path.join(pack, "run_ids.json"), run_ids)
    write_json(os.path.join(pack, "failed_attempts.json"), sorted(attempts, key=lambda a: a["attempt"]))
    hits = scan_pack(pack)
    st = os.stat(src)
    access = {
        "schema_version": "ai-native.raw-evidence-access.v1",
        "raw_root": src, "host": os.uname().nodename,
        "owner": pwd.getpwuid(st.st_uid).pw_name, "mode": oct(stat.S_IMODE(st.st_mode)),
        "retention": retention,
        "access": "owner-only on the host (directories 700, files 600); Bobby reads through the group / ACL / storage "
                  "prefix the host owner grants, never by chmod 777 or a copy into Git (A4 §10)",
        "raw_sha256": dict(sorted(raw_digests.items())),
        "mapping": sorted(mapping, key=lambda m: m["raw"]),
        "note": "raw digests describe the raw files only; the pack's own digests are in digests.json",
    }
    manifest = {
        "schema_version": "ai-native.review-pack.v1",
        "source": src, "run_dir": run_dir,
        "created_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "counts": counts, "receipts_indexed": len(run_ids), "refused": refused, "left_out": left_out,
        "shape_scan": {"patterns": sorted(SHAPES), "files_with_hits": len(hits),
                       "hits": {rel: h for rel, h in sorted(hits.items())}},
        "traces": "redacted copies" if traces else "index only (--no-traces)",
    }
    if hits:
        for entry in os.listdir(pack):
            target = os.path.join(pack, entry)
            shutil.rmtree(target) if os.path.isdir(target) else os.unlink(target)
        manifest["status"] = "REJECTED: secret-shaped strings in the pack; every pack file was removed"
        write_json(os.path.join(pack, "pack_manifest.json"), {k: manifest[k] for k in ("schema_version", "source", "shape_scan", "status")})
        print(f"review_pack: REJECTED, {len(hits)} file(s) with secret-shaped strings (names and counts in pack_manifest.json)")
        return 1
    manifest["status"] = "SHAPE_SCAN_CLEAN"
    write_json(os.path.join(pack, "raw_evidence_access.json"), access)
    write_json(os.path.join(pack, "pack_manifest.json"), manifest)
    digests = {}
    for base, _dirs, files in os.walk(pack):
        for file in files:
            rel = os.path.relpath(os.path.join(base, file), pack)
            if rel != "digests.json":
                digests[rel] = sha256(os.path.join(base, file))
    write_json(os.path.join(pack, "digests.json"), dict(sorted(digests.items())))
    print(f"review_pack: {len(digests)} files · shareable {counts['shareable_copies']} · traces {counts['traces']} · "
          f"screenshots {counts['screenshots']} · attempts {counts['attempts']} · refused {len(refused)} · "
          f"left out {len(left_out)} · shape scan clean")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
