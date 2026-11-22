"""Loader port (DX-120, Q-01): strategies, verbatim upstream refusals, ast-read bounds, drift."""

from __future__ import annotations

import ast
import hashlib
import platform
import re
import tempfile
import unittest
from pathlib import Path

import ai_native_preview_support as s
from ai_native_preview import (PREVIEW_ENTRYPOINT_UNREADABLE, PREVIEW_LOADER_UNAVAILABLE, PREVIEW_RUNTIME_UNSUPPORTED,
                               PREVIEW_SOURCE_REJECTED, PreviewError)
from ai_native_preview import loader_port as lp


def _load(text: str, preferred: str = "DEFINITION_FILE", allow: bool = True) -> lp.LoadOutcome:
    return lp.load(text, preferred=preferred, allow_definition_file=allow)


def _refusal(test: unittest.TestCase, text: str, **kw) -> PreviewError:
    with test.assertRaises(PreviewError) as ctx:
        _load(text, **kw)
    return ctx.exception


class Strategies(unittest.TestCase):
    def test_template_is_the_pinned_bytes(self):
        self.assertEqual(hashlib.sha256(s.TEMPLATE.encode()).hexdigest(), s.TEMPLATE_SHA256)

    @s.needs_definition_file
    def test_template_loads_through_definition_file_with_receipt(self):
        outcome = _load(s.TEMPLATE)
        r = outcome.receipt
        self.assertEqual(r["strategy"], lp.DEFINITION_FILE)
        self.assertEqual(r["classification"], "MULTI_DEFINITION")
        self.assertEqual(r["entrypoint"], "generate_signals")
        self.assertEqual(r["python"], platform.python_version())
        files = {f["path"]: f["sha256"] for f in r["files"]}
        self.assertEqual(files, {
            "portal_api/services/research_alpha_definition.py": "sha256:" + hashlib.sha256(s.DEFINITION_FILE.read_bytes()).hexdigest(),
            "portal_api/workers/research_child.py": "sha256:" + hashlib.sha256(s.RESEARCH_CHILD.read_bytes()).hexdigest(),
        })
        literal = ast.literal_eval(re.search(r"ALPHA_CONTRACT = (\{.*?\n\})", s.TEMPLATE, re.S).group(1))
        self.assertEqual(outcome.contract, literal)  # verbatim contract returned by the upstream loader
        self.assertEqual(r["bounds"]["warmup"], [0, 4096])

    @s.needs_definition_file
    def test_research_child_preferred_without_runtime_falls_back_and_says_why(self):
        if s.backend_runtime_available():
            self.skipTest("portal backend runtime present: the fallback is not exercised")
        outcome = _load(s.TEMPLATE, preferred="RESEARCH_CHILD")
        self.assertEqual(outcome.receipt["strategy"], lp.DEFINITION_FILE)
        self.assertTrue(any(n.startswith("portal backend runtime") for n in outcome.receipt["notes"]))
        self.assertFalse(any("/" in n for n in outcome.receipt["notes"]))  # never a path

    def test_research_child_runs_when_the_backend_runtime_is_importable(self):
        if not s.backend_runtime_available():
            self.skipTest("portal backend runtime absent")
        outcome = _load(s.TEMPLATE, preferred="RESEARCH_CHILD")
        self.assertEqual(outcome.receipt["strategy"], lp.RESEARCH_CHILD)
        single = _load(s.SINGLE_FUNCTION, preferred="RESEARCH_CHILD")
        self.assertEqual(single.receipt["classification"], "SINGLE_FUNCTION")

    def test_single_function_without_backend_runtime_is_loader_unavailable(self):
        exc = _refusal(self, s.SINGLE_FUNCTION, preferred="DEFINITION_FILE")  # Q-01 default: never imports research_child
        self.assertEqual((exc.terminal, exc.strategy), (PREVIEW_LOADER_UNAVAILABLE, None))
        self.assertIn("BR-50", exc.detail)
        if s.research_child_importable():
            self.skipTest("research_child importable: RESEARCH_CHILD loads single-function sources here")
        exc = _refusal(self, s.SINGLE_FUNCTION, preferred="RESEARCH_CHILD")
        self.assertEqual((exc.terminal, exc.strategy), (PREVIEW_LOADER_UNAVAILABLE, None))

    def test_single_function_through_research_child_when_importable(self):
        if not s.research_child_importable():
            self.skipTest("portal backend runtime absent")
        text = s.contract_header() + ('def generate_signals(context):\n    close = context["history"]["close"]\n'
                                      + s.ret("close[-1] - close[0]"))
        job = s.make_job("TARGET", [s.target("CANDIDATE", text, {})], s.window(s.fixture_rows(40), 0, 40, 0),
                         preferred="RESEARCH_CHILD")
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "SUCCEEDED", r["failure"])
        self.assertEqual(s.text_json(r, "loader")["strategy"], lp.RESEARCH_CHILD)
        rows = s.fixture_rows(40)
        for p in s.artifact(r, "target_candidate")["inline_rows"][8:]:
            i = p["index"]
            self.assertEqual(p["value"], repr(float(rows[i]["close"]) - float(rows[i - 8]["close"])))
        forbidden = s.contract_header() + "import math\n\ndef generate_signals(context):\n" + s.ret("0.0")
        exc = _refusal(self, forbidden, preferred="RESEARCH_CHILD")
        self.assertEqual((exc.terminal, exc.strategy, exc.origin), (PREVIEW_SOURCE_REJECTED, lp.RESEARCH_CHILD, "UPSTREAM"))
        self.assertEqual(exc.detail, "E17 imported Alpha uses forbidden syntax: Import")

    def test_definition_file_not_allowed_is_loader_unavailable(self):
        exc = _refusal(self, s.TEMPLATE, allow=False)
        self.assertEqual(exc.terminal, PREVIEW_LOADER_UNAVAILABLE)


@s.needs_definition_file
class UpstreamRefusals(unittest.TestCase):
    def _upstream_message(self, text: str) -> str:
        with self.assertRaises(ValueError) as ctx:
            s.upstream_definition_loader()(text, expected_entrypoint=s.entry_of(text))
        return str(ctx.exception)

    def test_forbidden_import_math_is_rejected_with_the_upstream_message_verbatim(self):
        text = s.dr3_import_math()
        exc = _refusal(self, text)
        self.assertEqual(exc.terminal, PREVIEW_SOURCE_REJECTED)
        self.assertEqual(exc.origin, "UPSTREAM")
        self.assertEqual(exc.strategy, lp.DEFINITION_FILE)
        self.assertEqual(exc.detail, self._upstream_message(text))
        self.assertEqual(exc.detail, "Imported Alpha definition rejected: forbidden syntax Import")

    def test_other_grammar_refusals_pass_verbatim(self):
        for body in ('    x = open\n' + s.ret("0.0"), '    y = context.get("bar_index")\n' + s.ret("0.0")):
            text = s.multi_def(body)
            exc = _refusal(self, text)
            self.assertEqual((exc.terminal, exc.detail), (PREVIEW_SOURCE_REJECTED, self._upstream_message(text)))

    def test_syntax_error_carries_the_research_child_message(self):
        exc = _refusal(self, s.contract_header() + "def generate_signals(context:\n")
        self.assertEqual(exc.terminal, PREVIEW_SOURCE_REJECTED)
        self.assertEqual(exc.detail, "E17 imported Alpha source is not valid Python")
        self.assertIn(exc.detail.encode(), s.RESEARCH_CHILD.read_bytes())

    def test_profile_bounds_read_from_research_child(self):
        msg = "E17 imported Alpha data contract exceeds the execution profile"
        for kw in ({"warmup": 4097}, {"required": '["close", "open_interest"]'}, {"required": "[]"}):
            exc = _refusal(self, s.multi_def(s.ret("0.0"), **kw))
            self.assertEqual((exc.terminal, exc.detail, exc.origin), (PREVIEW_SOURCE_REJECTED, msg, "UPSTREAM"))
        self.assertEqual(_load(s.multi_def(s.ret("0.0"), warmup=4096)).contract["warmup_bars"], 4096)

    def test_other_runtime_contract_is_unsupported_naming_the_pack(self):
        exc = _refusal(self, s.multi_def(s.ret("0.0"), schema="research.alpha-source.v2"))
        self.assertEqual(exc.terminal, PREVIEW_RUNTIME_UNSUPPORTED)
        self.assertIn("HF-V11-13", exc.detail)

    def test_unreadable_contract_is_typed(self):
        exc = _refusal(self, "X = 1\n\ndef generate_signals(context):\n" + s.ret("0.0"))
        self.assertEqual((exc.terminal, exc.code), (PREVIEW_SOURCE_REJECTED, PREVIEW_ENTRYPOINT_UNREADABLE))


class OldPython(unittest.TestCase):
    def test_definition_file_unavailable_on_this_python_is_typed(self):
        if s.DEFINITION_FILE_LOADS:
            self.skipTest("research_alpha_definition.py loads on this Python")
        exc = _refusal(self, s.TEMPLATE)
        self.assertEqual(exc.terminal, PREVIEW_LOADER_UNAVAILABLE)
        self.assertIn("does not load on Python", exc.detail)


class UpstreamFacts(unittest.TestCase):
    def test_facts_are_read_from_research_child(self):
        f = lp.read_upstream_facts()
        self.assertEqual((f.min_warmup, f.max_warmup, f.max_pins), (0, 4096, 12))
        self.assertEqual(f.allowed_columns, frozenset({"open", "high", "low", "close", "volume"}))
        self.assertEqual(f.context_schema_version, "research.imported-alpha-context.v1")
        self.assertEqual(f.output_schema_version, "research.imported-signal-notional-output.v1")
        self.assertEqual(f.output_keys, frozenset({"schema_version", "signal_notional"}))
        self.assertEqual((f.max_abs_signal, f.warmup_fill_value), (1e12, 0.0))
        self.assertEqual(f.file_sha256, hashlib.sha256(s.RESEARCH_CHILD.read_bytes()).hexdigest())
        source = s.RESEARCH_CHILD.read_text(encoding="utf-8")
        for message in (f.output_contract_message, f.signal_message, f.profile_message, f.syntax_message):
            self.assertIn(message, source)

    def test_a_drifted_research_child_fails_loudly(self):
        source = s.RESEARCH_CHILD.read_text(encoding="utf-8")
        drifts = {
            "bound renamed": source.replace("_IMPORTED_MAX_WARMUP_BARS = 4_096", "_IMPORTED_MAX_WARMUP = 4_096"),
            "loop rewritten": source.replace("output = entrypoint(context)", "output = run_entry(context)"),
            "pins bound gone": source.replace("len(parameters) > 12", "len(parameters) > limit"),
        }
        for name, text in drifts.items():
            self.assertNotEqual(text, source, name)
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "research_child.py"
                path.write_text(text, encoding="utf-8")
                with self.assertRaises(lp.UpstreamDrift, msg=name):
                    lp.read_upstream_facts(path)


class NoOwnExec(unittest.TestCase):
    def test_preview_package_never_execs_or_compiles_source(self):
        package = s.WORKER_ROOT / "ai_native_preview"
        for path in sorted(package.glob("*.py")):
            tree = ast.parse(path.read_text(encoding="utf-8"))
            calls = {n.func.id for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
            self.assertFalse(calls & {"exec", "eval", "compile", "__import__"}, path.name)

    def test_upstream_files_are_untouched_by_the_package(self):
        reference = s.REPO_ROOT.parent / "pushed"
        for rel in ("apps/portal/backend/src/portal_api/workers/research_child.py",
                    "apps/portal/backend/src/portal_api/services/research_alpha_definition.py"):
            if not (reference / rel).is_file():
                self.skipTest("clean reference tree ../pushed not present")
            self.assertEqual((reference / rel).read_bytes(), (s.REPO_ROOT / rel).read_bytes(), rel)


if __name__ == "__main__":
    unittest.main()
