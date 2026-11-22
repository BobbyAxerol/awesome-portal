"""Unit tests for scope_check.py (status: PROPOSED · PENDING_BOBBY_BASELINE).

Run: python3 -I -m unittest discover -s <this dir> -p test_scope_check.py -v
Every test builds a throwaway head tree in a temp dir; nothing touches the repo.
"""
from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import scope_check as sc  # noqa: E402

MANIFEST = os.path.join(HERE, "SCOPE_MANIFEST.yaml")

EDIT_TS = "apps/control-api/src/ai-native/sessions.service.ts"
RESEARCH_TS = "apps/control-api/src/research/compare.service.ts"  # A3: run-admission.service.ts now has an A3 wiring entry (DX-443)
QUANTBT_MODULE = "apps/portal/frontend/src/features/quantbt/QuantBTModule.tsx"
JOURNEY = "apps/control-api/src/research/journey.descriptor.v5.ts"
MIGRATION_OK = "apps/control-api/migrations/1723680000900_ai-native-sessions.sql"


class Tree:
    def __init__(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = os.path.realpath(self._tmp.name)
        self.outside = tempfile.TemporaryDirectory()

    def write(self, rel: str, text: str = "x\n") -> str:
        full = os.path.join(self.root, *rel.split("/"))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as handle:
            handle.write(text)
        return full

    def link(self, rel: str, target: str) -> None:
        full = os.path.join(self.root, *rel.split("/"))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        os.symlink(target, full)

    def file(self, name: str, content: bytes | str) -> str:
        path = os.path.join(self.outside.name, name)
        mode = "wb" if isinstance(content, bytes) else "w"
        with open(path, mode) as handle:
            handle.write(content)
        return path

    def close(self) -> None:
        self._tmp.cleanup()
        self.outside.cleanup()


def z(*tokens: str) -> bytes:
    return b"".join(t.encode("utf-8") + b"\0" for t in tokens)


class ScopeCheckTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tree = Tree()
        self.manifest = sc.load_manifest(MANIFEST)

    def tearDown(self) -> None:
        self.tree.close()

    def run_rows(self, diff: bytes, approvals=None, patch=None):
        changes = sc.parse_name_status(diff)
        counts = sc.parse_patch_counts(patch) if patch is not None else None
        return sc.Checker(self.manifest, self.tree.root, approvals or {}, counts).check(changes)

    def run_cli(self, diff: bytes, *extra: str) -> tuple[int, str]:
        diff_file = self.tree.file("diff.bin", diff)
        out = io.StringIO()
        with redirect_stdout(out):
            code = sc.main(["--manifest", MANIFEST, "--diff", diff_file, "--root", self.tree.root, *extra])
        return code, out.getvalue()

    # -- manifest -----------------------------------------------------------
    def test_manifest_sections_and_status(self):
        raw = self.manifest.raw
        self.assertEqual(raw["status"], "PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)")
        for key in ("editable", "additive_wiring", "read_only", "bobby_owned_provider",
                    "protected_shared", "migration_rules", "secrets_rules"):
            self.assertIn(key, raw)

    def test_yaml_subset_parser(self):
        doc = sc.parse_yaml('a: 1\nb:\n  - x\n  - "y, z"\nc: [p, "q, r", 3]\nd:\n  - k: v\n    n: true\n')
        self.assertEqual(doc, {"a": 1, "b": ["x", "y, z"], "c": ["p", "q, r", 3], "d": [{"k": "v", "n": True}]})

    def test_glob_semantics(self):
        rx = sc.compile_pattern("apps/{a,b}/**/x-*.ts")
        self.assertTrue(rx.search("apps/a/x-1.ts"))
        self.assertTrue(rx.search("apps/b/deep/er/x-2.ts"))
        self.assertFalse(rx.search("apps/c/x-1.ts"))
        self.assertFalse(sc.compile_pattern("a/*.ts").search("a/b/c.ts"))

    def test_precedence_provider_over_editable(self):
        self.assertEqual(self.manifest.classify("apps/control-api/src/ai-native/bridge/provider/openai.ts")[0],
                         "bobby_owned_provider")
        self.assertEqual(self.manifest.classify("upgrade/ai_native_loop/implementation/scope/scope_check.py")[0],
                         "protected_shared")

    def test_precedence_additive_wiring_over_protected_glob(self):
        # DX-56: an approved exact path wins over the broad protected globs that contain it.
        self.assertEqual(self.manifest.classify("packages/contracts/tooling/snapshot.py")[0], "additive_wiring")
        self.assertEqual(self.manifest.classify("packages/contracts/tooling/generate-portal-profile.mjs")[0],
                         "protected_shared")
        self.assertEqual(self.manifest.classify(
            "upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json")[0],
            "additive_wiring")
        # The sibling ledger stays blocked (read_only under upgrade/**): the exception is one exact path.
        self.assertEqual(self.manifest.classify(
            "upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/persistence-ownership.v1.json")[0],
            "read_only")

    # -- basic classes --------------------------------------------------------
    def test_editable_add_passes(self):
        self.tree.write(EDIT_TS)
        rows = self.run_rows(z("A", EDIT_TS))
        self.assertEqual([(r.klass, r.verdict) for r in rows], [("editable", "PASS")])

    def test_unclassified_fails(self):
        self.tree.write("tools/random/new.py")
        rows = self.run_rows(z("A", "tools/random/new.py"))
        self.assertEqual(rows[0].klass, "unclassified")
        self.assertEqual(rows[0].verdict, "FAIL")

    def test_protected_shared_and_read_only_fail(self):
        self.tree.write("compose.yaml")
        self.tree.write(RESEARCH_TS)
        rows = self.run_rows(z("M", "compose.yaml", "M", RESEARCH_TS))
        self.assertEqual([(r.klass, r.verdict) for r in rows],
                         [("protected_shared", "FAIL"), ("read_only", "FAIL")])

    def test_invalid_path_fails(self):
        rows = self.run_rows(b"M\t../etc/passwd\n")
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertEqual(rows[0].klass, "invalid")

    # -- delete ---------------------------------------------------------------
    def test_delete_editable_passes_delete_read_only_fails(self):
        rows = self.run_rows(z("D", EDIT_TS, "D", RESEARCH_TS))
        self.assertEqual([r.verdict for r in rows], ["PASS", "FAIL"])

    def test_delete_wiring_file_fails(self):
        rows = self.run_rows(z("D", "apps/control-api/src/config.ts"))
        self.assertEqual(rows[0].verdict, "FAIL")

    # -- rename ---------------------------------------------------------------
    def test_rename_out_of_read_only_fails(self):
        target = "apps/control-api/src/ai-native/run-admission.service.ts"
        self.tree.write(target)
        rows = self.run_rows(z("R100", RESEARCH_TS, target))
        self.assertEqual([(r.status, r.klass, r.verdict) for r in rows],
                         [("R100:from", "read_only", "FAIL"), ("R100:to", "editable", "PASS")])

    def test_rename_within_editable_passes(self):
        target = "apps/control-api/src/ai-native/sessions/service.ts"
        self.tree.write(target)
        rows = self.run_rows(z("R087", EDIT_TS, target))
        self.assertTrue(all(r.verdict == "PASS" for r in rows))

    def test_rename_into_protected_fails(self):
        self.tree.write("deploy/new.sh")
        rows = self.run_rows(z("R100", EDIT_TS, "deploy/new.sh"))
        self.assertEqual(rows[1].verdict, "FAIL")

    # -- spaces / formats -----------------------------------------------------
    def test_spaces_in_names_nul_format(self):
        name = "apps/portal/frontend/src/features/ai-native/Loop Map Panel.tsx"
        self.tree.write(name)
        rows = self.run_rows(z("A", name))
        self.assertEqual(rows[0].path, name)
        self.assertEqual(rows[0].verdict, "PASS")

    def test_spaces_in_names_tab_format_and_rename(self):
        old = "apps/portal/frontend/src/features/ai-native/old name.tsx"
        new = "apps/portal/frontend/src/features/ai-native/new name.tsx"
        self.tree.write(new)
        rows = self.run_rows(("R095\t%s\t%s\n" % (old, new)).encode())
        self.assertEqual([r.path for r in rows], [old, new])
        self.assertTrue(all(r.verdict == "PASS" for r in rows))

    def test_spaces_in_protected_name(self):
        name = "upgrade/research_loop/release-v1.1/docs/my notes.md"
        self.tree.write(name)
        rows = self.run_rows(z("A", name))
        self.assertEqual(rows[0].verdict, "FAIL")

    # -- symlinks -------------------------------------------------------------
    def test_symlink_escaping_repo_fails(self):
        outside = self.tree.file("secret.txt", "outside\n")
        link = "apps/control-api/src/ai-native/link.ts"
        self.tree.link(link, outside)
        rows = self.run_rows(z("A", link))
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertIn("symlink escapes the repository", rows[0].reasons)

    def test_symlink_into_read_only_fails(self):
        self.tree.write(RESEARCH_TS)
        link = "apps/control-api/src/ai-native/admission.ts"
        self.tree.link(link, os.path.join(self.tree.root, *RESEARCH_TS.split("/")))
        rows = self.run_rows(z("A", link))
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertTrue(any("symlink resolves into read_only" in r for r in rows[0].reasons))

    def test_symlinked_parent_directory_fails(self):
        self.tree.write("apps/control-api/src/research/a.ts")
        self.tree.link("apps/control-api/src/ai-native/sneaky", os.path.join(self.tree.root, "apps/control-api/src/research"))
        rows = self.run_rows(z("M", "apps/control-api/src/ai-native/sneaky/a.ts"))
        self.assertEqual(rows[0].verdict, "FAIL")

    # -- migrations -----------------------------------------------------------
    def test_migration_ok(self):
        self.tree.write(MIGRATION_OK, (
            "-- ALTER TABLE research.runs is only mentioned in a comment\n"
            "CREATE SCHEMA IF NOT EXISTS ai_native;\n"
            "CREATE TABLE ai_native.sessions (id text primary key);\n"
            "ALTER TABLE ai_native.sessions ADD COLUMN revision int;\n"
            "CREATE INDEX ai_native_sessions_idx ON ai_native.sessions (id);\n"
        ))
        rows = self.run_rows(z("A", MIGRATION_OK))
        self.assertEqual(rows[0].verdict, "PASS", rows[0].reasons)

    def test_migration_alter_research_fails(self):
        self.tree.write(MIGRATION_OK, "ALTER TABLE research.runs ADD COLUMN ai_note text;\n")
        rows = self.run_rows(z("A", MIGRATION_OK))
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertTrue(any("ALTER TABLE research.runs" in r for r in rows[0].reasons))

    def test_migration_drop_and_dml_fail(self):
        self.tree.write(MIGRATION_OK, (
            'DROP TABLE IF EXISTS ai_native.tmp, "execution_incidents";\n'
            "INSERT INTO research.journey_descriptor_registry VALUES (1);\n"
            "CREATE FUNCTION ai_native.f() RETURNS void AS $$ BEGIN DELETE FROM auth_sessions; END $$ LANGUAGE plpgsql;\n"
        ))
        rows = self.run_rows(z("A", MIGRATION_OK))
        joined = " ".join(rows[0].reasons)
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertIn("DROP TABLE execution_incidents", joined)
        self.assertIn("INSERT INTO research.journey_descriptor_registry", joined)
        self.assertIn("DELETE FROM auth_sessions", joined)
        self.assertNotIn("ai_native.tmp", joined)

    def test_migration_outside_ai_native_name_is_read_only(self):
        path = "apps/control-api/migrations/1723680000901_research-ai-native-x.sql"
        self.tree.write(path, "CREATE TABLE ai_native.x (id int);\n")
        rows = self.run_rows(z("A", path))
        self.assertEqual((rows[0].klass, rows[0].verdict), ("read_only", "FAIL"))

    # -- additive wiring ------------------------------------------------------
    def test_wiring_without_approval_fails(self):
        self.tree.write(QUANTBT_MODULE)
        rows = self.run_rows(z("M", QUANTBT_MODULE))
        self.assertEqual((rows[0].klass, rows[0].verdict), ("additive_wiring", "FAIL"))

    def test_wiring_with_approval_and_additive_patch_passes(self):
        self.tree.write(QUANTBT_MODULE)
        approvals = {QUANTBT_MODULE: {"path": QUANTBT_MODULE, "hunk_kind": "ROUTE_MOUNT",
                                      "approved_by": "Q", "approval_ref": "bobby-review-0001"}}
        patch = ("diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n@@ -440,3 +440,5 @@\n"
                 " ctx\n+import x\n+<Route path=\"ai-native/*\" />\n ctx\n") % ((QUANTBT_MODULE,) * 4)
        rows = self.run_rows(z("M", QUANTBT_MODULE), approvals, patch)
        self.assertEqual(rows[0].verdict, "PASS", rows[0].reasons)

    def test_wiring_patch_with_deletion_fails(self):
        self.tree.write(QUANTBT_MODULE)
        approvals = {QUANTBT_MODULE: {"path": QUANTBT_MODULE, "approval_ref": "bobby-review-0001"}}
        # Three deleted lines exceed the manifest cap of 2 for this file (route mount + RESEARCH_SCREEN regex).
        patch = ("diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n@@ -443,3 +443,1 @@\n"
                 "-<Route path=\":tab\" />\n-<Route path=\"journey\" />\n-<Route path=\"atlas\" />\n"
                 "+<Route path=\"ai-native/*\" />\n") % ((QUANTBT_MODULE,) * 4)
        rows = self.run_rows(z("M", QUANTBT_MODULE), approvals, patch)
        self.assertEqual(rows[0].verdict, "FAIL")

    def test_wiring_placeholder_approval_fails(self):
        self.tree.write("apps/control-api/src/config.ts")
        approvals = {"apps/control-api/src/config.ts": {"path": "apps/control-api/src/config.ts",
                                                        "approval_ref": "TO_BE_PROVIDED_BY_BOBBY"}}
        rows = self.run_rows(z("M", "apps/control-api/src/config.ts"), approvals)
        self.assertEqual(rows[0].verdict, "FAIL")

    def test_journey_descriptor_is_upstream_only(self):
        self.tree.write(JOURNEY)
        approvals = {JOURNEY: {"path": JOURNEY, "approval_ref": "bobby-review-0002"}}
        rows = self.run_rows(z("M", JOURNEY), approvals)
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertTrue(any("upstream patch" in r for r in rows[0].reasons))

    # -- secrets / policy ------------------------------------------------------
    def test_secret_content_fails(self):
        fake = "sk-" + "A" * 32
        self.tree.write("apps/control-api/src/ai-native/fixtures/x.json", '{"note": "%s"}\n' % fake)
        rows = self.run_rows(z("A", "apps/control-api/src/ai-native/fixtures/x.json"))
        self.assertEqual(rows[0].verdict, "FAIL")
        self.assertTrue(any("OPENAI_STYLE_KEY" in r for r in rows[0].reasons))

    def test_env_file_fails(self):
        self.tree.write("apps/control-api/src/ai-native/.env")
        rows = self.run_rows(z("A", "apps/control-api/src/ai-native/.env"))
        self.assertEqual(rows[0].verdict, "FAIL")

    def test_policy_files_self_protected(self):
        path = "upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml"
        self.tree.write(path)
        rows = self.run_rows(z("M", path))
        self.assertEqual((rows[0].klass, rows[0].verdict), ("protected_shared", "FAIL"))

    def test_missing_file_in_head_fails(self):
        rows = self.run_rows(z("A", EDIT_TS))
        self.assertEqual(rows[0].verdict, "FAIL")

    # -- CLI --------------------------------------------------------------------
    def test_cli_exit_codes_and_table(self):
        self.tree.write(EDIT_TS)
        code, out = self.run_cli(z("A", EDIT_TS))
        self.assertEqual(code, 0)
        self.assertIn("path", out.splitlines()[0])
        self.assertIn("result=PASS", out)
        self.tree.write(RESEARCH_TS)
        code, out = self.run_cli(z("A", EDIT_TS, "M", RESEARCH_TS))
        self.assertEqual(code, 1)
        self.assertIn("result=FAIL", out)

    def test_cli_allow_hunks_json(self):
        self.tree.write("apps/control-api/src/app.module.ts")
        allow = self.tree.file("allow.json", json.dumps({
            "schema_version": "ai_native.scope_wiring_approvals.v1",
            "approvals": [{"path": "apps/control-api/src/app.module.ts", "hunk_kind": "MODULE_REGISTRATION",
                           "approved_by": "Q", "approval_ref": "bobby-review-0003"}]}))
        code, out = self.run_cli(z("M", "apps/control-api/src/app.module.ts"), "--allow-hunks", allow)
        self.assertEqual(code, 0, out)

    def test_cli_bad_diff_is_usage_error(self):
        code, _ = self.run_cli(z("R100", "only-one-path"))
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
