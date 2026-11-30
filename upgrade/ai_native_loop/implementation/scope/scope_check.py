#!/usr/bin/env python3
"""AI Native Loop contributor scope guard (V11 §4.4).

status: PROPOSED · PENDING_BOBBY_BASELINE. Stdlib only; run with ``python3 -I``.

Input
  --manifest PATH        SCOPE_MANIFEST.yaml (strict YAML subset, see parse_yaml)
  --diff PATH|-          output of ``git diff --name-status -M -z <base>...<head>``
                         (NUL separated). Tab-separated lines without -z also work.
  --root DIR             checked-out head tree, used for symlink, migration and
                         secret content checks (default: current directory)
  --allow-hunks PATH     JSON approvals for additive_wiring files
  --patch PATH           optional unified diff of the same range; when given,
                         additive_wiring files are held to their deleted-line cap
  --format table|json

Exit code 0 when every row passes, 1 when any row fails, 2 on usage errors.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from typing import Any, Iterable

CLASSES = ("protected_shared", "bobby_owned_provider", "additive_wiring", "editable", "read_only")
BLOCKING_CLASSES = {"protected_shared", "bobby_owned_provider", "read_only", "unclassified", "invalid"}


# --------------------------------------------------------------------------- YAML subset

class ManifestError(ValueError):
    pass


def _strip_comment(line: str) -> str | None:
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return None
    return line.rstrip("\n").rstrip()


def _split_flow(body: str) -> list[str]:
    items, buf, quote, i = [], [], None, 0
    while i < len(body):
        ch = body[i]
        if quote:
            buf.append(ch)
            if ch == "\\" and quote == '"' and i + 1 < len(body):
                buf.append(body[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
            buf.append(ch)
        elif ch == ",":
            items.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
        i += 1
    if quote:
        raise ManifestError("unterminated quote in flow list: " + body)
    tail = "".join(buf).strip()
    if tail or items:
        items.append(tail)
    return [item for item in items if item != ""]


def _scalar(text: str) -> Any:
    text = text.strip()
    if text == "":
        return None
    if text.startswith('"'):
        if not text.endswith('"') or len(text) < 2:
            raise ManifestError("bad double-quoted scalar: " + text)
        return json.loads(text)
    if text.startswith("'"):
        if not text.endswith("'") or len(text) < 2:
            raise ManifestError("bad single-quoted scalar: " + text)
        return text[1:-1].replace("''", "'")
    if text.startswith("["):
        if not text.endswith("]"):
            raise ManifestError("bad flow list: " + text)
        return [_scalar(item) for item in _split_flow(text[1:-1])]
    if text in ("true", "false"):
        return text == "true"
    if text in ("null", "~"):
        return None
    if re.fullmatch(r"-?[0-9]+", text):
        return int(text)
    return text


def _split_key(content: str) -> tuple[str, str]:
    match = re.match(r"^([A-Za-z0-9_.\-]+):(?:\s+(.*))?$", content)
    if not match:
        raise ManifestError("expected 'key: value', got: " + content)
    return match.group(1), (match.group(2) or "")


def parse_yaml(text: str) -> Any:
    """Parse the strict subset used by SCOPE_MANIFEST.yaml."""
    lines: list[list[Any]] = []
    for raw in text.splitlines():
        if "\t" in raw[: len(raw) - len(raw.lstrip())]:
            raise ManifestError("tabs are not allowed for indentation")
        line = _strip_comment(raw)
        if line is None:
            continue
        indent = len(line) - len(line.lstrip(" "))
        lines.append([indent, line.strip()])

    def parse_block(i: int, indent: int) -> tuple[Any, int]:
        if lines[i][1] == "-" or lines[i][1].startswith("- "):
            return parse_seq(i, indent)
        return parse_map(i, indent)

    def parse_seq(i: int, indent: int) -> tuple[list[Any], int]:
        items: list[Any] = []
        while i < len(lines) and lines[i][0] == indent and (lines[i][1] == "-" or lines[i][1].startswith("- ")):
            rest = lines[i][1][1:].lstrip(" ")
            if rest == "":
                i += 1
                if i < len(lines) and lines[i][0] > indent:
                    value, i = parse_block(i, lines[i][0])
                else:
                    value = None
                items.append(value)
                continue
            if re.match(r"^[A-Za-z0-9_.\-]+:(\s|$)", rest) and not rest.startswith(("\"", "'", "[")):
                lines[i] = [indent + 2, rest]
                value, i = parse_map(i, indent + 2)
            else:
                value = _scalar(rest)
                i += 1
            items.append(value)
        return items, i

    def parse_map(i: int, indent: int) -> tuple[dict[str, Any], int]:
        result: dict[str, Any] = {}
        while i < len(lines) and lines[i][0] == indent:
            content = lines[i][1]
            if content.startswith("- "):
                raise ManifestError("unexpected sequence item: " + content)
            key, rest = _split_key(content)
            if key in result:
                raise ManifestError("duplicate key: " + key)
            i += 1
            if rest == "":
                if i < len(lines) and lines[i][0] > indent:
                    result[key], i = parse_block(i, lines[i][0])
                elif i < len(lines) and lines[i][0] == indent and lines[i][1].startswith("- "):
                    result[key], i = parse_seq(i, indent)
                else:
                    result[key] = None
            else:
                result[key] = _scalar(rest)
        if i < len(lines) and lines[i][0] > indent:
            raise ManifestError("bad indentation near: " + lines[i][1])
        return result, i

    if not lines:
        return {}
    value, end = parse_block(0, lines[0][0])
    if end != len(lines):
        raise ManifestError("trailing content near: " + lines[end][1])
    return value


# --------------------------------------------------------------------------- patterns

def _glob_fragment(pattern: str) -> str:
    out, i = [], 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif pattern.startswith("**", i):
            out.append(".*")
            i += 2
        elif pattern[i] == "*":
            out.append("[^/]*")
            i += 1
        elif pattern[i] == "?":
            out.append("[^/]")
            i += 1
        elif pattern[i] == "{":
            end = pattern.find("}", i)
            if end < 0:
                raise ManifestError("unclosed '{' in pattern " + pattern)
            alts = pattern[i + 1:end].split(",")
            out.append("(?:" + "|".join(_glob_fragment(alt) for alt in alts) + ")")
            i = end + 1
        else:
            out.append(re.escape(pattern[i]))
            i += 1
    return "".join(out)


def compile_pattern(pattern: str) -> re.Pattern[str]:
    if pattern.startswith("re:"):
        return re.compile(pattern[3:])
    return re.compile("^" + _glob_fragment(pattern) + "$")


@dataclass
class Rule:
    klass: str
    pattern: str
    regex: re.Pattern[str]
    entry: dict[str, Any]


@dataclass
class Manifest:
    raw: dict[str, Any]
    rules: list[Rule]
    wiring: dict[str, dict[str, Any]]
    default_max_deleted: int
    migration: dict[str, Any]
    secrets: dict[str, Any]
    secret_path_regexes: list[re.Pattern[str]]
    secret_content: list[tuple[str, re.Pattern[str]]]

    def classify(self, path: str) -> tuple[str, dict[str, Any] | None]:
        for rule in self.rules:
            if rule.regex.search(path):
                return rule.klass, rule.entry
        return "unclassified", None


def load_manifest(path: str) -> Manifest:
    with open(path, "r", encoding="utf-8") as handle:
        raw = parse_yaml(handle.read())
    if not isinstance(raw, dict):
        raise ManifestError("manifest root must be a mapping")
    precedence = raw.get("precedence") or list(CLASSES)
    if sorted(precedence) != sorted(CLASSES):
        raise ManifestError("precedence must list exactly: " + ", ".join(CLASSES))
    wiring_section = raw.get("additive_wiring") or {}
    wiring_files = wiring_section.get("files") or []
    wiring = {}
    for entry in wiring_files:
        wiring[entry["path"]] = entry
    rules: list[Rule] = []
    for klass in precedence:
        if klass == "additive_wiring":
            for entry in wiring_files:
                rules.append(Rule(klass, entry["path"], compile_pattern(entry["path"]), entry))
            continue
        for entry in raw.get(klass) or []:
            pattern = entry["pattern"] if isinstance(entry, dict) else entry
            rules.append(Rule(klass, pattern, compile_pattern(pattern), entry if isinstance(entry, dict) else {"pattern": entry}))
    secrets = raw.get("secrets_rules") or {}
    secret_paths = [compile_pattern(p) for p in secrets.get("deny_path_patterns") or []]
    secret_content = [(item["id"], re.compile(item["regex"])) for item in secrets.get("content_patterns") or []]
    return Manifest(
        raw=raw,
        rules=rules,
        wiring=wiring,
        default_max_deleted=int(wiring_section.get("default_max_deleted_lines") or 0),
        migration=raw.get("migration_rules") or {},
        secrets=secrets,
        secret_path_regexes=secret_paths,
        secret_content=secret_content,
    )


# --------------------------------------------------------------------------- diff input

@dataclass
class Change:
    status: str
    path: str
    old_path: str | None = None


def _unquote_git(path: str) -> str:
    if len(path) >= 2 and path.startswith('"') and path.endswith('"'):
        body = path[1:-1]
        raw = body.encode("latin-1", "backslashreplace").decode("unicode_escape")
        return raw.encode("latin-1", "ignore").decode("utf-8", "replace")
    return path


def parse_name_status(data: bytes) -> list[Change]:
    changes: list[Change] = []
    if b"\0" in data:
        tokens = [tok.decode("utf-8", "surrogateescape") for tok in data.split(b"\0")]
        while tokens and tokens[-1] == "":
            tokens.pop()
        i = 0
        while i < len(tokens):
            status = tokens[i].strip()
            if not status:
                raise ValueError("empty status token at position %d" % i)
            if status[0] in "RC":
                if i + 2 >= len(tokens):
                    raise ValueError("rename/copy without two paths: " + status)
                changes.append(Change(status, tokens[i + 2], tokens[i + 1]))
                i += 3
            else:
                if i + 1 >= len(tokens):
                    raise ValueError("status without path: " + status)
                changes.append(Change(status, tokens[i + 1]))
                i += 2
        return changes
    for line in data.decode("utf-8", "surrogateescape").splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        status = parts[0].strip()
        if status[:1] in ("R", "C"):
            if len(parts) != 3:
                raise ValueError("rename/copy line needs two paths: " + line)
            changes.append(Change(status, _unquote_git(parts[2]), _unquote_git(parts[1])))
        else:
            if len(parts) != 2:
                raise ValueError("line needs status and one path: " + line)
            changes.append(Change(status, _unquote_git(parts[1])))
    return changes


def parse_patch_counts(text: str) -> dict[str, dict[str, int]]:
    counts: dict[str, dict[str, int]] = {}
    current: str | None = None
    in_hunk = False
    for line in text.splitlines():
        if line.startswith("diff --git "):
            current, in_hunk = None, False
            continue
        if not in_hunk and line.startswith("+++ "):
            target = line[4:].split("\t")[0]
            target = _unquote_git(target)
            if target == "/dev/null":
                current = None
            else:
                current = target[2:] if target.startswith("b/") else target
                counts.setdefault(current, {"added": 0, "deleted": 0})
            continue
        if not in_hunk and line.startswith("--- "):
            source = _unquote_git(line[4:].split("\t")[0])
            if source != "/dev/null":
                old = source[2:] if source.startswith("a/") else source
                counts.setdefault(old, {"added": 0, "deleted": 0})
                current = old
            continue
        if line.startswith("@@"):
            in_hunk = True
            continue
        if in_hunk and current is not None:
            if line.startswith("+"):
                counts[current]["added"] += 1
            elif line.startswith("-"):
                counts[current]["deleted"] += 1
    return counts


# --------------------------------------------------------------------------- checks

@dataclass
class Row:
    path: str
    status: str
    klass: str
    verdict: str
    reasons: list[str] = field(default_factory=list)


_SQL_IDENT = r'((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)'
_SQL_LIST = _SQL_IDENT + r'((?:\s*,\s*' + _SQL_IDENT[1:-1] + r')*)'
_SQL_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("ALTER TABLE", re.compile(r"\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?" + _SQL_IDENT, re.I)),
    ("DROP TABLE", re.compile(r"\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?" + _SQL_LIST, re.I)),
    ("TRUNCATE", re.compile(r"\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?" + _SQL_LIST, re.I)),
    ("CREATE TABLE", re.compile(r"\bCREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?" + _SQL_IDENT, re.I)),
    ("CREATE INDEX ON", re.compile(r"\bCREATE\s+(?:UNIQUE\s+)?INDEX\b[^;]*?\bON\s+(?:ONLY\s+)?" + _SQL_IDENT, re.I)),
    ("CREATE TRIGGER ON", re.compile(r"\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\b[^;]*?\bON\s+" + _SQL_IDENT, re.I)),
    ("DROP TRIGGER ON", re.compile(r"\bDROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?[^;]*?\bON\s+" + _SQL_IDENT, re.I)),
    ("INSERT INTO", re.compile(r"\bINSERT\s+INTO\s+" + _SQL_IDENT, re.I)),
    ("UPDATE", re.compile(r"(?<![A-Za-z_])UPDATE\s+(?:ONLY\s+)?" + _SQL_IDENT + r"\s+(?:AS\s+\w+\s+)?SET\b", re.I)),
    ("DELETE FROM", re.compile(r"\bDELETE\s+FROM\s+(?:ONLY\s+)?" + _SQL_IDENT, re.I)),
    ("SCHEMA", re.compile(r"\b(?:ALTER|DROP|CREATE)\s+SCHEMA\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?" + _SQL_IDENT, re.I)),
    ("ALTER/DROP OBJECT", re.compile(r"\b(?:ALTER|DROP)\s+(?:MATERIALIZED\s+)?(?:VIEW|SEQUENCE|FUNCTION|TYPE|INDEX|PROCEDURE)\s+(?:IF\s+EXISTS\s+)?(?:CONCURRENTLY\s+)?" + _SQL_IDENT, re.I)),
    ("GRANT/REVOKE ON", re.compile(r"\b(?:GRANT|REVOKE)\b[^;]*?\bON\s+(?:(?:TABLE|SEQUENCE|FUNCTION|SCHEMA)\s+|ALL\s+(?:TABLES|SEQUENCES|FUNCTIONS)\s+IN\s+SCHEMA\s+)?" + _SQL_IDENT, re.I)),
]


def _strip_sql(text: str) -> str:
    # Only comments are removed. Dollar-quoted function bodies and string
    # literals stay in the scan on purpose: a function body that deletes from a
    # research table must fail, and a false positive fails closed.
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    text = re.sub(r"--[^\n]*", " ", text)
    return text


def _norm_ident(name: str) -> str:
    return re.sub(r"\s+", "", name).replace('"', "").lower()


def migration_violations(sql: str, allowed: re.Pattern[str]) -> list[str]:
    found: list[str] = []
    body = _strip_sql(sql)
    for label, regex in _SQL_RULES:
        for match in regex.finditer(body):
            names = [match.group(1)]
            if len(match.groups()) >= 2 and match.group(2):
                names += [n for n in re.split(r"\s*,\s*", match.group(2)) if n.strip()]
            for name in names:
                ident = _norm_ident(name)
                if ident and not allowed.search(ident):
                    found.append("%s %s" % (label, ident))
    return sorted(set(found))


def _load_approvals(path: str | None) -> dict[str, dict[str, Any]]:
    if not path:
        return {}
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    approvals = {}
    for item in data.get("approvals", []):
        approvals[item["path"]] = item
    return approvals


def _valid_path(path: str) -> str | None:
    if not path or path.startswith("/") or "\\" in path or "\0" in path:
        return "invalid path"
    parts = path.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return "path has empty, '.' or '..' segment"
    if parts[0] == ".git":
        return "path inside .git"
    return None


class Checker:
    def __init__(self, manifest: Manifest, root: str, approvals: dict[str, dict[str, Any]],
                 patch_counts: dict[str, dict[str, int]] | None):
        self.m = manifest
        self.root = os.path.realpath(root)
        self.approvals = approvals
        self.patch_counts = patch_counts
        mig = manifest.migration
        self.mig_applies = compile_pattern(mig["applies_to"]) if mig.get("applies_to") else None
        self.mig_filename = re.compile(mig["filename_regex"]) if mig.get("filename_regex") else None
        self.mig_allowed = re.compile(mig.get("allowed_target_regex") or r"^ai_native")

    # -- per-path ------------------------------------------------------------
    def _secret_path(self, path: str) -> bool:
        return any(regex.search(path) for regex in self.m.secret_path_regexes)

    def check_removal(self, path: str, status: str) -> Row:
        problem = _valid_path(path)
        if problem:
            return Row(path, status, "invalid", "FAIL", [problem])
        klass, entry = self.m.classify(path)
        row = Row(path, status, klass, "PASS")
        if klass == "editable":
            row.reasons.append("removal inside editable")
        elif klass == "additive_wiring":
            row.verdict = "FAIL"
            row.reasons.append("additive_wiring file may not be deleted or renamed away")
        else:
            row.verdict = "FAIL"
            row.reasons.append("removal of a %s path" % klass)
        return row

    def check_write(self, path: str, status: str) -> Row:
        problem = _valid_path(path)
        if problem:
            return Row(path, status, "invalid", "FAIL", [problem])
        klass, entry = self.m.classify(path)
        row = Row(path, status, klass, "PASS")
        if klass in BLOCKING_CLASSES:
            row.verdict = "FAIL"
            row.reasons.append("%s path" % klass if klass != "unclassified" else "unclassified path (default deny)")
        if self._secret_path(path):
            row.verdict = "FAIL"
            row.reasons.append("secret-like file name")
        if klass == "additive_wiring":
            self._check_wiring(path, entry or {}, row)
        self._check_on_disk(path, klass, row)
        return row

    def _check_wiring(self, path: str, entry: dict[str, Any], row: Row) -> None:
        if entry.get("contributor_may_edit") is False:
            row.verdict = "FAIL"
            row.reasons.append("upstream patch by %s only (%s)" % (entry.get("approver", "Q"), entry.get("expected_change", "")))
            return
        approval = self.approvals.get(path)
        ref = (approval or {}).get("approval_ref") or ""
        if not approval or not ref.strip() or ref.upper().startswith(("TO_BE", "TODO", "PENDING")):
            row.verdict = "FAIL"
            row.reasons.append("wiring hunk not approved (need approval_ref from %s)" % entry.get("approver", "Q"))
            return
        if approval.get("approved_by") and approval["approved_by"] != entry.get("approver"):
            row.verdict = "FAIL"
            row.reasons.append("approved_by %s does not match approver %s" % (approval["approved_by"], entry.get("approver")))
            return
        if approval.get("hunk_kind") and approval["hunk_kind"] != entry.get("hunk_kind"):
            row.verdict = "FAIL"
            row.reasons.append("hunk_kind %s not the one listed (%s)" % (approval["hunk_kind"], entry.get("hunk_kind")))
            return
        row.reasons.append("approved wiring %s" % ref)
        if self.patch_counts is None:
            row.reasons.append("hunk size not checked (no --patch)")
            return
        counts = self.patch_counts.get(path)
        if counts is None:
            row.verdict = "FAIL"
            row.reasons.append("file missing from --patch")
            return
        max_del = approval.get("max_deleted_lines", entry.get("max_deleted_lines", self.m.default_max_deleted))
        if counts["deleted"] > int(max_del):
            row.verdict = "FAIL"
            row.reasons.append("deletes %d lines > cap %d (additive only)" % (counts["deleted"], int(max_del)))
        max_add = approval.get("max_added_lines")
        if max_add is not None and counts["added"] > int(max_add):
            row.verdict = "FAIL"
            row.reasons.append("adds %d lines > cap %d" % (counts["added"], int(max_add)))

    def _check_on_disk(self, path: str, klass: str, row: Row) -> None:
        full = os.path.join(self.root, *path.split("/"))
        if not os.path.lexists(full):
            row.verdict = "FAIL"
            row.reasons.append("missing in --root head tree")
            return
        real = os.path.realpath(full)
        if real != self.root and not real.startswith(self.root + os.sep):
            row.verdict = "FAIL"
            row.reasons.append("symlink escapes the repository")
            return
        real_rel = os.path.relpath(real, self.root).replace(os.sep, "/")
        if real_rel != path:
            target_class, _ = self.m.classify(real_rel)
            if target_class != klass or klass != "editable":
                row.verdict = "FAIL"
                row.reasons.append("symlink resolves into %s (%s)" % (target_class, real_rel))
                return
            row.reasons.append("symlink stays inside editable")
        if os.path.isdir(real):
            return
        if self.mig_applies and self.mig_applies.search(path):
            if self.mig_filename and not self.mig_filename.search(path):
                row.verdict = "FAIL"
                row.reasons.append("migration filename outside the ai-native pattern")
            else:
                sql = self._read_text(real)
                if sql is None:
                    row.verdict = "FAIL"
                    row.reasons.append("migration not readable as text")
                else:
                    bad = migration_violations(sql, self.mig_allowed)
                    if bad:
                        row.verdict = "FAIL"
                        row.reasons.append("migration targets outside ai_native: " + "; ".join(bad))
        if self.m.secrets.get("content_scan", True) and klass in ("editable", "additive_wiring"):
            text = self._read_text(real)
            if text is not None:
                hits = sorted({sid for sid, regex in self.m.secret_content if regex.search(text)})
                if hits:
                    row.verdict = "FAIL"
                    row.reasons.append("secret-like content: " + ", ".join(hits))

    def _read_text(self, real: str) -> str | None:
        limit = int(self.m.secrets.get("content_scan_max_bytes") or 2_000_000)
        try:
            with open(real, "rb") as handle:
                data = handle.read(limit + 1)
        except OSError:
            return None
        if b"\0" in data[:8192]:
            return None
        return data[:limit].decode("utf-8", "replace")

    # -- per-change ------------------------------------------------------------
    def check(self, changes: Iterable[Change]) -> list[Row]:
        rows: list[Row] = []
        for change in changes:
            code = change.status[:1]
            if code in ("A", "M", "T"):
                rows.append(self.check_write(change.path, change.status))
            elif code == "D":
                rows.append(self.check_removal(change.path, change.status))
            elif code == "R":
                rows.append(self.check_removal(change.old_path or "", change.status + ":from"))
                rows.append(self.check_write(change.path, change.status + ":to"))
            elif code == "C":
                rows.append(self.check_write(change.path, change.status + ":to"))
            else:
                rows.append(Row(change.path, change.status, "invalid", "FAIL", ["unsupported status " + change.status]))
        return rows


# --------------------------------------------------------------------------- output

def render_table(rows: list[Row]) -> str:
    header = ("path", "class", "verdict", "status", "reason")
    body = [(r.path, r.klass, r.verdict, r.status, "; ".join(r.reasons)) for r in rows]
    widths = [max(len(header[i]), *(len(b[i]) for b in body)) if body else len(header[i]) for i in range(4)]
    out = [" | ".join(header[i].ljust(widths[i]) for i in range(4)) + " | " + header[4]]
    out.append("-|-".join("-" * w for w in widths) + "-|-" + "-" * 6)
    for b in body:
        out.append(" | ".join(b[i].ljust(widths[i]) for i in range(4)) + " | " + b[4])
    failed = sum(1 for r in rows if r.verdict != "PASS")
    out.append("")
    out.append("rows=%d failed=%d result=%s" % (len(rows), failed, "FAIL" if failed else "PASS"))
    return "\n".join(out)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AI Native contributor scope guard (PROPOSED)")
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--diff", default="-")
    parser.add_argument("--root", default=".")
    parser.add_argument("--allow-hunks")
    parser.add_argument("--patch")
    parser.add_argument("--format", choices=("table", "json"), default="table")
    args = parser.parse_args(argv)
    try:
        manifest = load_manifest(args.manifest)
        if args.diff == "-":
            data = sys.stdin.buffer.read()
        else:
            with open(args.diff, "rb") as handle:
                data = handle.read()
        changes = parse_name_status(data)
        approvals = _load_approvals(args.allow_hunks)
        patch_counts = None
        if args.patch:
            with open(args.patch, "r", encoding="utf-8", errors="replace") as handle:
                patch_counts = parse_patch_counts(handle.read())
    except (OSError, ValueError, KeyError) as exc:
        print("scope_check: usage error: %s" % exc, file=sys.stderr)
        return 2
    rows = Checker(manifest, args.root, approvals, patch_counts).check(changes)
    if args.format == "json":
        print(json.dumps([r.__dict__ for r in rows], indent=2, ensure_ascii=False))
    else:
        print(render_table(rows))
    return 1 if any(r.verdict != "PASS" for r in rows) else 0


if __name__ == "__main__":
    sys.exit(main())
