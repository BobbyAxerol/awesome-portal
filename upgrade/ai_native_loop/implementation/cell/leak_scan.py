#!/usr/bin/env python3
"""Secret scan of the AI Native dev cell (A2 QE-T084; S12-P11).

Looks for the cell's own secret values and for secret-shaped strings in what
the cell writes: the container logs of the `ai-native-cell` project, the
receipts of one commit (receipt, shareable copy, attempt.json), every
attempt's Playwright trace (each zip member) and the walk-through folder.

Secret values come from the owner-only cell home: values of cell.env keys
whose name says SECRET / PASSWORD / TOKEN / KEY / SALT, the passwords in
identities.json, the one-time credentials file and the control-api secret
files. Values shorter than 12 characters (24 in the one-time file, whose user
names are not secrets) are skipped.

Nothing secret is printed: the summary names each source and the number of
hits per kind (`value:<env key name>` or `pattern:<name>`), never a value. It
is written to `receipts/leak-scan/<commit12>.txt` (mode 600) and printed.

Usage: python3 -I leak_scan.py <commit12>
       python3 -I leak_scan.py --dir <path>   (A4-E: one directory tree, e.g. an exported review pack; every file and
                                              zip member, the same values and patterns; prints counts only, writes
                                              nothing, exit 1 on any hit)
"""
import io
import json
import os
import re
import subprocess
import sys
import zipfile

HOME = os.path.expanduser(os.environ.get("AI_NATIVE_CELL_HOME", "~/.config/ai-native-cell"))
PROJECT = "ai-native-cell"
NAME_HINT = re.compile(r"SECRET|PASSWORD|TOKEN|KEY|SALT", re.I)
PATTERNS = {
    "bearer": re.compile(rb"[Bb]earer\s+[A-Za-z0-9._~+/-]{20,}"),
    "cookie_host_session": re.compile(rb"__Host-[A-Za-z0-9_-]+=[A-Za-z0-9._~%+/-]{20,}"),
    "private_key": re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "password_assignment": re.compile(rb"(?i)password[\"']?\s*[:=]\s*[\"'][^\"'\s]{8,}"),
}


def secret_values() -> dict[str, bytes]:
    values: dict[str, bytes] = {}
    env = os.path.join(HOME, "cell.env")
    if os.path.exists(env):
        for line in open(env, encoding="utf8"):
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            value = value.strip().strip("'\"")
            if NAME_HINT.search(key) and len(value) >= 12:
                values[f"env:{key}"] = value.encode()
    ident = os.path.join(HOME, "identities.json")
    if os.path.exists(ident):
        data = json.load(open(ident, encoding="utf8"))
        items = data.items() if isinstance(data, dict) else enumerate(data)
        for name, entry in items:
            if isinstance(entry, str) and len(entry) >= 12:
                values[f"identity:{name}"] = entry.encode()
            elif isinstance(entry, dict):
                for field, value in entry.items():
                    if NAME_HINT.search(field) and isinstance(value, str) and len(value) >= 12:
                        values[f"identity:{name}.{field}"] = value.encode()
    once = os.path.join(HOME, "one-time-credentials.txt")
    if os.path.exists(once):
        # the file pairs a user name with its credential; user names (cell-*) are not secrets
        for n, token in enumerate(re.findall(r"\S{24,}", open(once, encoding="utf8").read())):
            values[f"one-time:{n}"] = token.encode()
    secrets_dir = os.path.join(HOME, "control-api-secrets")
    if os.path.isdir(secrets_dir):
        for name in sorted(os.listdir(secrets_dir)):
            raw = open(os.path.join(secrets_dir, name), "rb").read().strip()
            if len(raw) >= 12:
                values[f"control-api-secret:{name}"] = raw
    return values


def scan(blob: bytes, values: dict[str, bytes]) -> dict[str, int]:
    hits: dict[str, int] = {}
    for name, value in values.items():
        count = blob.count(value)
        if count:
            hits[f"value:{name}"] = count
    for name, pattern in PATTERNS.items():
        count = len(pattern.findall(blob))
        if count:
            hits[f"pattern:{name}"] = count
    return hits


def sources(commit12: str):
    names = subprocess.run(["docker", "ps", "-a", "--filter", f"label=com.docker.compose.project={PROJECT}", "--format", "{{.Names}}"],
                           capture_output=True, text=True, check=True).stdout.split()
    for name in sorted(names):
        logs = subprocess.run(["docker", "logs", name], capture_output=True)
        yield f"log:{name}", logs.stdout + logs.stderr
    base = os.path.join(HOME, "receipts", commit12)
    for root, _dirs, files in os.walk(base):
        for file in sorted(files):
            path = os.path.join(root, file)
            rel = os.path.relpath(path, base)
            raw = open(path, "rb").read()
            if file.endswith(".zip"):
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    yield f"trace:{rel}", b"\n".join(archive.read(member) for member in archive.namelist())
            else:
                kind = "shareable" if file.endswith(".shareable.json") else "receipt" if file.endswith(".json") else "file"
                yield f"{kind}:{rel}", raw
    walk = os.path.join(HOME, "walk")
    for root, _dirs, files in os.walk(walk):
        for file in sorted(files):
            path = os.path.join(root, file)
            yield f"walk:{os.path.relpath(path, walk)}", open(path, "rb").read()


def dir_sources(root: str):
    for base, _dirs, files in os.walk(root):
        for file in sorted(files):
            path = os.path.join(base, file)
            rel = os.path.relpath(path, root)
            raw = open(path, "rb").read()
            if file.endswith(".zip"):
                try:
                    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                        yield f"zip:{rel}", b"\n".join(archive.read(member) for member in archive.namelist())
                        continue
                except zipfile.BadZipFile:
                    pass
            yield f"file:{rel}", raw


def main_dir(root: str) -> int:
    values = secret_values()
    scanned, hits_total = 0, {}
    for name, blob in dir_sources(root):
        scanned += 1
        hits = scan(blob, values)
        if hits:
            hits_total[name] = hits
    print(f"dir_scan secret_values_checked={len(values)} sources_scanned={scanned} sources_with_hits={len(hits_total)}")
    for name, hits in sorted(hits_total.items()):
        print(f"hit {name} " + " ".join(f"{k}={v}" for k, v in sorted(hits.items())))
    return 1 if hits_total else 0


def main() -> int:
    if len(sys.argv) == 3 and sys.argv[1] == "--dir":
        return main_dir(sys.argv[2])
    commit12 = sys.argv[1]
    values = secret_values()
    totals: dict[str, dict[str, int]] = {}
    per_kind: dict[str, int] = {}
    scanned = 0
    for name, blob in sources(commit12):
        scanned += 1
        kind = name.split(":", 1)[0]
        per_kind[kind] = per_kind.get(kind, 0) + 1
        hits = scan(blob, values)
        if hits:
            totals[name] = hits
    lines = [f"commit12={commit12}", f"secret_values_checked={len(values)}", f"sources_scanned={scanned}",
             "sources_by_kind=" + " ".join(f"{k}={v}" for k, v in sorted(per_kind.items()))]
    by_kind: dict[str, int] = {}
    for name, hits in totals.items():
        by_kind[name.split(":", 1)[0]] = by_kind.get(name.split(":", 1)[0], 0) + 1
    lines.append("sources_with_hits_by_kind=" + (" ".join(f"{k}={v}" for k, v in sorted(by_kind.items())) or "none"))
    for name, hits in sorted(totals.items()):
        lines.append(f"hit {name} " + " ".join(f"{k}={v}" for k, v in sorted(hits.items())))
    out_dir = os.path.join(HOME, "receipts", "leak-scan")
    os.makedirs(out_dir, mode=0o700, exist_ok=True)
    out = os.path.join(out_dir, f"{commit12}.txt")
    with open(os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf8") as handle:
        handle.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
