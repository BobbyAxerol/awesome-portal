"""Tiny stdlib admission regressions; no Docker, database, credentials or build."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('night_cell', Path(__file__).with_name('isolated_cell.py'))
cell = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cell)


class AdmissionTests(unittest.TestCase):
    def test_typecheck_heap_is_bounded_inside_the_same_aggregate(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            with patch.object(cell, 'digest', return_value='TEST_ONLY_LOCK_IDENTICAL'):
                args = value.node_command(['./node_modules/.bin/tsc', '--noEmit'], memory='6g', heap_mb=5120)
            self.assertIn('--cgroup-parent=primus-build.slice', args)
            self.assertEqual(args[args.index('--memory')+1], '6g')
            self.assertEqual(args[args.index('--cpus')+1], '3')
            self.assertIn('NODE_OPTIONS=--max-old-space-size=5120', args)
            for memory, heap in [('9g', 8192), ('6g', 8192), ('8g', 5120)]:
                with self.subTest(memory=memory), self.assertRaises(RuntimeError):
                    value.node_command(['tsc'], memory=memory, heap_mb=heap)

    def test_readiness_requires_final_tcp_listener(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            with patch.object(cell.subprocess, 'run') as run:
                run.return_value.returncode = 0
                value.wait_for_postgres(value.source, value.database)
                args = run.call_args.args[0]
                self.assertEqual(args[args.index('-h')+1], '127.0.0.1')
                self.assertEqual(args[args.index('-p')+1], '5432')
                self.assertIn(value.source['container'], args)
                self.assertEqual(run.call_count, 1)

    def test_unready_tcp_cannot_admit_sql(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            with patch.object(cell.subprocess, 'run') as run, patch.object(cell.time, 'sleep'):
                run.return_value.returncode = 2
                with self.assertRaisesRegex(RuntimeError, 'TCP listener'):
                    value.wait_for_postgres(value.source, value.database)
                self.assertEqual(run.call_count, 60)

    def test_explicit_test_url_only(self):
        host = 'control-api-test-postgres-1234'
        database = 'portal_anpi_night_n2_test'
        cell.validate_url('postgres://TEST_ONLY:TEST_ONLY@'+host+':5432/'+database, host, database)
        for url in ('postgres://x@127.0.0.1:55432/'+database,
                    'postgres://x@localhost:5432/'+database,
                    'postgres://x@'+host+':5432/production',
                    'postgres://x@'+host+':5432/'+database+'?host=localhost'):
            with self.subTest(url=url), self.assertRaises(RuntimeError):
                cell.validate_url(url, host, database)

    def test_pg_is_bounded_and_not_public(self):
        args = cell.pg_command('/tmp/anpi-night-n2-TEST', 'control-api-test-postgres-1234', 'TEST-network', 'portal', 'TEST')
        self.assertIn('--cgroup-parent=primus-build.slice', args)
        self.assertEqual(args[args.index('--memory')+1], '1g')
        self.assertEqual(args[args.index('--cpus')+1], '1')
        self.assertNotIn('-p', args)
        self.assertNotIn('--privileged', args)
        self.assertEqual(args[-1], cell.PG)
        with self.assertRaises(RuntimeError):
            cell.pg_command('/tmp/anpi-night-n2-TEST', 'ai-native-cell-postgres', 'TEST', 'portal', 'TEST')

    def test_target_ownership_is_exact(self):
        owner = '/tmp/anpi-night-n2-TEST'
        observed = {'Name': '/test', 'Config': {'Labels': {cell.LABEL: owner}},
                    'HostConfig': {'CgroupParent': 'primus-build.slice', 'PortBindings': {}}}
        cell.resource_owned(observed, owner, 'test', 'container')
        for key, value in [('owner', '/tmp/another'), ('name', 'another')]:
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                cell.resource_owned(observed, value if key == 'owner' else owner,
                                    value if key == 'name' else 'test', 'container')
        observed['HostConfig']['PortBindings'] = {'5432/tcp': [{'HostPort': '55432'}]}
        with self.assertRaises(RuntimeError):
            cell.resource_owned(observed, owner, 'test', 'container')

    def test_internal_network_required(self):
        value = {'Name': 'TEST', 'Labels': {cell.LABEL: '/tmp/anpi-night-n2-TEST'}, 'Internal': True}
        cell.resource_owned(value, '/tmp/anpi-night-n2-TEST', 'TEST', 'network')
        value['Internal'] = False
        with self.assertRaises(RuntimeError):
            cell.resource_owned(value, '/tmp/anpi-night-n2-TEST', 'TEST', 'network')

    def test_evidence_cannot_be_a_workspace_or_other_cell(self):
        for path in ('/home/bobby', '/tmp', '/tmp/ai-native-cell-TEST', '/tmp/anpi-night-n2-x/subdir'):
            with self.subTest(path=path), self.assertRaises(RuntimeError):
                cell.validate_evidence(path)

    def test_repository_root_is_correct(self):
        self.assertTrue((cell.REPO/'apps/control-api/migrations').is_dir())
        self.assertEqual(cell.REPO.name, 'portal-ai-native-integration')

    def test_no_ambient_credentials_or_db_defaults(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            self.assertEqual(set(value.env), {'PATH', 'LANG', 'PYTHONDONTWRITEBYTECODE'})
            self.assertNotEqual(value.source['container'], value.restored['container'])
            self.assertEqual(value.source['database'], value.restored['database'])
            self.assertEqual(value.resources, [])

    def test_zero_skipped_tests_is_required(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            report = {'success': True, 'numFailedTests': 0, 'numPendingTests': 1,
                      'numPassedTests': 2, 'numTodoTests': 0}
            value.save('tests.json', report)
            with self.assertRaises(RuntimeError):
                value.tests_pass('tests.json', 1)
            report['numPendingTests'] = 0
            value.save('tests.json', report)
            value.tests_pass('tests.json', 2)
            with self.assertRaises(RuntimeError):
                value.tests_pass('tests.json', 3)

    def test_failing_report_cannot_be_relabelled_by_exit_zero(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            value.save('tests.json', {'success': False, 'numFailedTests': 1, 'numPendingTests': 0,
                                     'numPassedTests': 20, 'numTodoTests': 0})
            with self.assertRaises(RuntimeError):
                value.tests_pass('tests.json', 1)

    def test_manifest_write_does_not_authorize_a_shared_target(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            value.save('TEST.json', {'owner': directory, 'status': 'TEST_ONLY'})
            self.assertEqual(json.loads((Path(directory)/'TEST.json').read_text())['owner'], directory)
            with self.assertRaises(RuntimeError):
                cell.resource_owned({'Name': '/test', 'Config': {'Labels': {cell.LABEL: '/tmp/other'}},
                                     'HostConfig': {'CgroupParent': 'primus-build.slice'}},
                                    directory, 'test', 'container')


if __name__ == '__main__':
    unittest.main()
