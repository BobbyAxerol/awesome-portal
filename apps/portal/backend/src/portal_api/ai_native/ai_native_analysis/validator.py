"""A small JSON Schema (draft 2020-12 / draft-07 subset) validator, stdlib only.

Supported keywords: ``type`` (incl. lists, integer vs number, bool excluded
from numbers), ``enum``, ``const``, ``required``, ``properties``,
``additionalProperties`` (bool or schema), ``patternProperties``,
``propertyNames``, ``minProperties``/``maxProperties``, ``items`` (schema),
``prefixItems``, ``minItems``/``maxItems``, ``uniqueItems``, ``minLength``/
``maxLength`` (code points), ``pattern`` (``re.search``), ``minimum``/
``maximum``/``exclusiveMinimum``/``exclusiveMaximum``/``multipleOf``,
``allOf``/``anyOf``/``oneOf``/``not``, ``if``/``then``/``else``, local
``$ref`` (``#/$defs/…``, ``#/definitions/…``, ``#``). Annotation keywords are
ignored. Any OTHER keyword makes the schema load fail (``SchemaUnsupported``)
so a contract change can never be silently ignored (fail closed).
"""

from __future__ import annotations

import re
from typing import Any

ANNOTATIONS = {
    "$schema", "$id", "$comment", "title", "description", "default", "examples", "format", "readOnly",
    "writeOnly", "deprecated", "contentMediaType", "contentEncoding", "$defs", "definitions", "$anchor",
    "x-status", "x-owner", "x-version",
}
SUPPORTED = {
    "type", "enum", "const", "required", "properties", "additionalProperties", "patternProperties",
    "propertyNames", "minProperties", "maxProperties", "items", "prefixItems", "minItems", "maxItems",
    "uniqueItems", "minLength", "maxLength", "pattern", "minimum", "maximum", "exclusiveMinimum",
    "exclusiveMaximum", "multipleOf", "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "$ref",
}


class SchemaUnsupported(Exception):
    pass


class Validator:
    def __init__(self, schema: dict[str, Any], max_errors: int = 20):
        self.root = schema
        self.max_errors = max_errors
        self._pattern_cache: dict[str, re.Pattern[str]] = {}
        unknown = sorted(self._unknown_keywords(schema, "#"))
        if unknown:
            raise SchemaUnsupported("unsupported JSON Schema keywords: " + ", ".join(unknown[:10]))

    # ------------------------------------------------------------ schema scan
    def _unknown_keywords(self, node: Any, where: str) -> set[str]:
        found: set[str] = set()
        if isinstance(node, bool):
            return found
        if not isinstance(node, dict):
            return found
        for key, value in node.items():
            if key.startswith("x-"):
                continue
            if key not in SUPPORTED and key not in ANNOTATIONS:
                found.add(f"{where}/{key}")
            if key in ("properties", "patternProperties", "$defs", "definitions"):
                if isinstance(value, dict):
                    for k, sub in value.items():
                        found |= self._unknown_keywords(sub, f"{where}/{key}/{k}")
            elif key in ("items", "additionalProperties", "propertyNames", "not", "if", "then", "else"):
                found |= self._unknown_keywords(value, f"{where}/{key}")
            elif key in ("allOf", "anyOf", "oneOf", "prefixItems"):
                for i, sub in enumerate(value or []):
                    found |= self._unknown_keywords(sub, f"{where}/{key}/{i}")
        return found

    def _resolve(self, ref: str) -> Any:
        if ref == "#":
            return self.root
        if not ref.startswith("#/"):
            raise SchemaUnsupported(f"non-local $ref {ref!r}")
        node: Any = self.root
        for part in ref[2:].split("/"):
            part = part.replace("~1", "/").replace("~0", "~")
            node = node[part]
        return node

    def _re(self, pattern: str) -> re.Pattern[str]:
        if pattern not in self._pattern_cache:
            self._pattern_cache[pattern] = re.compile(pattern)
        return self._pattern_cache[pattern]

    # --------------------------------------------------------------- checking
    def errors(self, instance: Any) -> list[str]:
        out: list[str] = []
        self._check(instance, self.root, "$", out)
        return out[: self.max_errors]

    def is_valid(self, instance: Any) -> bool:
        return not self.errors(instance)

    @staticmethod
    def _type_ok(value: Any, t: str) -> bool:
        if t == "null":
            return value is None
        if t == "boolean":
            return isinstance(value, bool)
        if t == "integer":
            return (isinstance(value, int) and not isinstance(value, bool)) or (
                isinstance(value, float) and value.is_integer())
        if t == "number":
            return isinstance(value, (int, float)) and not isinstance(value, bool)
        if t == "string":
            return isinstance(value, str)
        if t == "array":
            return isinstance(value, list)
        if t == "object":
            return isinstance(value, dict)
        return False

    def _check(self, v: Any, s: Any, path: str, out: list[str]) -> None:
        if len(out) >= self.max_errors:
            return
        if s is True:
            return
        if s is False:
            out.append(f"{path}: not allowed")
            return
        if "$ref" in s:
            self._check(v, self._resolve(s["$ref"]), path, out)
        if "type" in s:
            types = s["type"] if isinstance(s["type"], list) else [s["type"]]
            if not any(self._type_ok(v, t) for t in types):
                out.append(f"{path}: expected {'|'.join(types)}")
                return
        if "enum" in s and not any(_equal(v, e) for e in s["enum"]):
            out.append(f"{path}: not in enum")
        if "const" in s and not _equal(v, s["const"]):
            out.append(f"{path}: const mismatch")
        if isinstance(v, str):
            n = len(v)
            if "minLength" in s and n < s["minLength"]:
                out.append(f"{path}: shorter than {s['minLength']}")
            if "maxLength" in s and n > s["maxLength"]:
                out.append(f"{path}: longer than {s['maxLength']}")
            if "pattern" in s and not self._re(s["pattern"]).search(v):
                out.append(f"{path}: does not match pattern")
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            if "minimum" in s and v < s["minimum"]:
                out.append(f"{path}: below minimum {s['minimum']}")
            if "maximum" in s and v > s["maximum"]:
                out.append(f"{path}: above maximum {s['maximum']}")
            if "exclusiveMinimum" in s and v <= s["exclusiveMinimum"]:
                out.append(f"{path}: not above {s['exclusiveMinimum']}")
            if "exclusiveMaximum" in s and v >= s["exclusiveMaximum"]:
                out.append(f"{path}: not below {s['exclusiveMaximum']}")
            if "multipleOf" in s:
                q = v / s["multipleOf"]
                if q != int(q):
                    out.append(f"{path}: not a multiple of {s['multipleOf']}")
        if isinstance(v, list):
            if "minItems" in s and len(v) < s["minItems"]:
                out.append(f"{path}: fewer than {s['minItems']} items")
            if "maxItems" in s and len(v) > s["maxItems"]:
                out.append(f"{path}: more than {s['maxItems']} items")
            if s.get("uniqueItems"):
                seen: list[Any] = []
                for item in v:
                    if any(_equal(item, x) for x in seen):
                        out.append(f"{path}: items not unique")
                        break
                    seen.append(item)
            prefix = s.get("prefixItems") or []
            for i, sub in enumerate(prefix[: len(v)]):
                self._check(v[i], sub, f"{path}[{i}]", out)
            if "items" in s:
                for i in range(len(prefix), len(v)):
                    self._check(v[i], s["items"], f"{path}[{i}]", out)
                    if len(out) >= self.max_errors:
                        return
        if isinstance(v, dict):
            for key in s.get("required", []):
                if key not in v:
                    out.append(f"{path}: missing required {key!r}")
            if "minProperties" in s and len(v) < s["minProperties"]:
                out.append(f"{path}: fewer than {s['minProperties']} properties")
            if "maxProperties" in s and len(v) > s["maxProperties"]:
                out.append(f"{path}: more than {s['maxProperties']} properties")
            props = s.get("properties", {})
            pprops = s.get("patternProperties", {})
            for key, value in v.items():
                matched = False
                if key in props:
                    matched = True
                    self._check(value, props[key], f"{path}.{key}", out)
                for pat, sub in pprops.items():
                    if self._re(pat).search(key):
                        matched = True
                        self._check(value, sub, f"{path}.{key}", out)
                if not matched and "additionalProperties" in s:
                    ap = s["additionalProperties"]
                    if ap is False:
                        out.append(f"{path}: unexpected property {key!r}")
                    elif isinstance(ap, dict):
                        self._check(value, ap, f"{path}.{key}", out)
                if "propertyNames" in s:
                    self._check(key, s["propertyNames"], f"{path}<key {key!r}>", out)
        for sub in s.get("allOf", []):
            self._check(v, sub, path, out)
        if "anyOf" in s:
            branch_errors = [self._sub_errors(v, sub, path) for sub in s["anyOf"]]
            if all(branch_errors):
                out.append(f"{path}: matches none of anyOf")
                out.extend(min(branch_errors, key=len)[:5])
        if "oneOf" in s:
            branch_errors = [self._sub_errors(v, sub, path) for sub in s["oneOf"]]
            hits = sum(1 for e in branch_errors if not e)
            if hits != 1:
                out.append(f"{path}: matches {hits} of oneOf (exactly 1 required)")
                if hits == 0:
                    out.extend(min(branch_errors, key=len)[:5])
        if "not" in s and not self._sub_errors(v, s["not"], path):
            out.append(f"{path}: matches a 'not' schema")
        if "if" in s:
            if not self._sub_errors(v, s["if"], path):
                if "then" in s:
                    self._check(v, s["then"], path, out)
            elif "else" in s:
                self._check(v, s["else"], path, out)

    def _sub_errors(self, v: Any, s: Any, path: str) -> list[str]:
        out: list[str] = []
        self._check(v, s, path, out)
        return out


def _equal(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_equal(a[k], b[k]) for k in a)
    return type(a) is type(b) and a == b
