"""Packaging manifest check of the AI Native worker directory (S11-B3, BR-47 / F6-09).

Reads ``pyproject.toml`` beside the launchers and checks it against the tree:

* every ``[tool.setuptools] packages`` entry is a directory with
  ``__init__.py``; every ``py-modules`` entry is a ``.py`` file;
* every ``package-data`` glob matches at least one file;
* every launcher of ``[tool.ai-native-worker]`` is a shipped module, and
  every shipped document exists;
* nothing importable would be left out: no undeclared top-level ``.py``
  file, no undeclared directory with an ``__init__.py``.

It prints the shipped file list with sha256 digests (``--json`` for the
``ai_native.worker_package.v1`` document) — the list a source-tree image
copies — and exits 1 when a check fails. Byte-code caches are never shipped
and only reported. Standard library only: ``tomllib`` on Python ≥ 3.11, else
a reader of the TOML subset this manifest uses (tables, strings, numbers,
booleans, one-line string arrays), so the check runs on the 3.10 worker cell.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

try:
    import tomllib
except ModuleNotFoundError:  # Python 3.10: the subset reader below
    tomllib = None  # type: ignore[assignment]

WORKER_DIR = Path(__file__).resolve().parent.parent
REPORT_SCHEMA = "ai_native.worker_package.v1"


def _sha256(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def _value(text: str, where: str) -> Any:
    text = text.strip()
    if text.startswith("["):
        if not text.endswith("]"):
            raise ValueError(f"{where}: arrays must close on their line")
        inner = text[1:-1].strip().rstrip(",")
        return [] if not inner else [_value(part, where) for part in _split(inner, where)]
    if text.startswith('"') and text.endswith('"') and len(text) >= 2:
        return json.loads(text)
    if text in ("true", "false"):
        return text == "true"
    try:
        return int(text)
    except ValueError:
        raise ValueError(f"{where}: unsupported value {text[:40]!r}") from None


def _split(inner: str, where: str) -> list[str]:
    parts, current, quoted = [], "", False
    for char in inner:
        if char == '"' and not current.endswith("\\"):
            quoted = not quoted
        if char == "," and not quoted:
            parts.append(current)
            current = ""
            continue
        current += char
    if quoted:
        raise ValueError(f"{where}: unterminated string")
    parts.append(current)
    return [part for part in parts if part.strip()]


def _strip_comment(line: str) -> str:
    quoted = False
    for index, char in enumerate(line):
        if char == '"':
            quoted = not quoted
        elif char == "#" and not quoted:
            return line[:index]
    return line


def loads_subset(text: str) -> dict[str, Any]:
    """The TOML subset of this manifest (``[a.b]`` tables, ``key = value``); anything else is a ValueError, never a guess."""
    root: dict[str, Any] = {}
    table = root
    for number, raw in enumerate(text.splitlines(), start=1):
        line = _strip_comment(raw).strip()
        if not line:
            continue
        where = f"pyproject.toml:{number}"
        if line.startswith("[") and line.endswith("]") and not line.startswith("[["):
            table = root
            for key in line[1:-1].strip().split("."):
                table = table.setdefault(key.strip().strip('"'), {})
            continue
        key, sep, value = line.partition("=")
        if not sep:
            raise ValueError(f"{where}: expected key = value")
        table[key.strip().strip('"')] = _value(value, where)
    return root


def check(worker_dir: Path = WORKER_DIR) -> dict[str, Any]:
    """The check report: ``ok``, ``problems``, ``files`` (relative path → digest) and the byte-code caches seen."""
    problems: list[str] = []
    manifest_path = worker_dir / "pyproject.toml"
    text = manifest_path.read_text(encoding="utf-8")
    manifest = tomllib.loads(text) if tomllib is not None else loads_subset(text)
    setup = manifest.get("tool", {}).get("setuptools", {})
    worker = manifest.get("tool", {}).get("ai-native-worker", {})
    packages = list(setup.get("packages", []))
    modules = list(setup.get("py-modules", []))
    files: set[Path] = set()
    caches: list[str] = []
    for package in packages:
        base = worker_dir / package
        if not (base / "__init__.py").is_file():
            problems.append(f"package {package}: no __init__.py")
            continue
        for path in sorted(base.rglob("*")):
            if "__pycache__" in path.parts or path.suffix == ".pyc":
                caches.append(str(path.relative_to(worker_dir)))
            elif path.suffix == ".py" and path.is_file():
                files.add(path)
    for module in modules:
        path = worker_dir / f"{module}.py"
        if path.is_file():
            files.add(path)
        else:
            problems.append(f"module {module}: no {module}.py")
    for package, globs in setup.get("package-data", {}).items():
        if package not in packages:
            problems.append(f"package-data {package}: not a declared package")
            continue
        for pattern in globs:
            matched = [path for path in (worker_dir / package).glob(pattern) if path.is_file()]
            if not matched:
                problems.append(f"package-data {package}/{pattern}: matches no file")
            files.update(matched)
    for launcher in worker.get("launchers", []):
        if launcher[:-3] not in modules:
            problems.append(f"launcher {launcher}: not a shipped module")
    for document in worker.get("documents", []):
        path = worker_dir / document
        if path.is_file():
            files.add(path)
        else:
            problems.append(f"document {document}: missing")
    for path in sorted(worker_dir.iterdir()):
        if path.is_file() and path.suffix == ".py" and path.stem not in modules:
            problems.append(f"undeclared module {path.name}")
        if path.is_dir() and (path / "__init__.py").is_file() and path.name not in packages:
            problems.append(f"undeclared package {path.name}")
        if path.name == "__pycache__":
            caches.append(path.name)
    return {
        "schema_version": REPORT_SCHEMA,
        "ok": not problems,
        "problems": problems,
        "files": {str(path.relative_to(worker_dir)): _sha256(path) for path in sorted(files)},
        "caches": sorted(set(caches)),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="package_check.py")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--dir", default=str(WORKER_DIR))
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code or 2)
    result = check(Path(args.dir).resolve())
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        for name, digest in result["files"].items():
            print(f"{digest}  {name}")
        for problem in result["problems"]:
            print(f"PROBLEM {problem}", file=sys.stderr)
        print(f"{len(result['files'])} files · {'OK' if result['ok'] else 'FAILED'}", file=sys.stderr)
    return 0 if result["ok"] else 1


__all__ = ["REPORT_SCHEMA", "check", "main"]
