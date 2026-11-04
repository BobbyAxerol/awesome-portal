#!/usr/bin/env python3
"""Redacts session secrets from Playwright trace zips of the real lane (A2 QE-T084; S12-P11).

A Playwright trace records request and response headers and bodies, so the
cell's `__Host-` session and CSRF cookies and the `x-portal-csrf` header end up
in it. Every text member of each zip given is rewritten with:

- `__Host-<name>=<value>` becomes `__Host-<name>=<redacted>` (Cookie and
  Set-Cookie headers, any body);
- a header object named cookie / set-cookie / x-portal-csrf / authorization
  keeps its name, and its value becomes `<redacted>`;
- a JSON field named credential / password (the sign-in body of the test
  identities, also when escaped inside a recorded request) keeps its name, and
  its value becomes `<redacted>`.

Binary members (screenshots, images) are copied unchanged. The zip is
replaced atomically with mode 600. The script prints the number of members
changed per zip, never a value. Exit code 1 if a zip could not be rewritten
(the caller then deletes it rather than keep it unredacted).

Usage: python3 -I redact_trace.py <trace.zip> [...]
"""
import os
import re
import sys
import tempfile
import zipfile

COOKIE = re.compile(r"(__Host-[A-Za-z0-9_-]+=)[^;\s\"'\\,]+")
HEADER = re.compile(r'("name"\s*:\s*"(?i:cookie|set-cookie|x-portal-csrf|authorization)"\s*,\s*"value"\s*:\s*")((?:[^"\\]|\\.)*)(")')
CREDENTIAL = re.compile(r'((?:\\)?"(?i:credential|password)(?:\\)?"\s*:\s*(?:\\)?")((?:[^"\\]|\\[^"])+)')
HEADER_VALUE_FIRST = re.compile(r'("value"\s*:\s*")((?:[^"\\]|\\.)*)("\s*,\s*"name"\s*:\s*"(?i:cookie|set-cookie|x-portal-csrf|authorization)")')


def redact_text(text: str) -> str:
    text = COOKIE.sub(r"\1<redacted>", text)
    text = HEADER.sub(r"\1<redacted>\3", text)
    text = CREDENTIAL.sub(r"\1<redacted>", text)
    return HEADER_VALUE_FIRST.sub(r"\1<redacted>\3", text)


def redact_zip(path: str) -> int:
    changed = 0
    directory = os.path.dirname(os.path.abspath(path))
    fd, temp = tempfile.mkstemp(prefix=".redact-", suffix=".zip", dir=directory)
    os.close(fd)
    try:
        with zipfile.ZipFile(path) as source, zipfile.ZipFile(temp, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                raw = source.read(info.filename)
                try:
                    text = raw.decode("utf-8")
                except UnicodeDecodeError:
                    target.writestr(info, raw)
                    continue
                redacted = redact_text(text)
                if redacted != text:
                    changed += 1
                target.writestr(info, redacted.encode("utf-8"))
        os.chmod(temp, 0o600)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
    return changed


def main() -> int:
    failed = 0
    for path in sys.argv[1:]:
        try:
            print(f"{os.path.basename(os.path.dirname(path))}/{os.path.basename(path)} members_redacted={redact_zip(path)}")
        except (OSError, zipfile.BadZipFile) as error:
            failed += 1
            print(f"{path} redaction_failed={type(error).__name__}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
