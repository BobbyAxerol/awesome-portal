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
    def approval(self):
        return {'package': cell.RECOVERY, 'status': 'APPROVED',
                'request_sha256': cell.REQUEST_SHA256, 'candidate': cell.BASELINE,
                'historical_parent': cell.HISTORY['pre_rename'], 'attempt': 1,
                'max_remediations': 1, 'window_package': cell.WINDOW_PACKAGE,
                'not_after_utc': cell.DEADLINE_UTC,
                'caps': {'native': 0, 'compute': 0, 'usd': 0, 'push': False, 'deploy': False}}

    def test_r3_approval_is_exact_and_bounded(self):
        for attempt in (1, 2):
            value = self.approval()
            value['attempt'] = attempt
            cell.validate_approval(value)
        changes = [('status', 'REQUESTED'), ('candidate', cell.N1),
                   ('request_sha256', '0'*64), ('historical_parent',
                    '726dbf4bf7a09ce1660ae896ceef512f061fcf6a'),
                   ('package', 'ANPI-N2-HISTORY-01/R1'), ('package', 'ANPI-N2-HISTORY-01/R2'), ('attempt', 0), ('attempt', 3),
                   ('attempt', True), ('max_remediations', 2), ('window_package', 'ANPI-ACCEPTANCE-4H-01 v1')]
        for key, value in changes:
            with self.subTest(key=key, value=value), self.assertRaises(RuntimeError):
                cell.validate_approval({**self.approval(), key: value})
        for key in ('native', 'compute', 'usd', 'push', 'deploy'):
            value = self.approval()
            value['caps'][key] = 1
            with self.subTest(cap=key), self.assertRaises(RuntimeError):
                cell.validate_approval(value)

    def test_r1_pins_actual_pre_rename_and_current_accepted_candidate(self):
        self.assertEqual(cell.BASELINE, 'e88f6458f4e5e6053616976cd1581ed78e30d4ab')
        self.assertNotEqual(cell.BASELINE, cell.N1)
        self.assertEqual(cell.HISTORY['pre_rename'], 'e18d21f223ea1a25e485801fad30265306b144d6')
        self.assertEqual(len(cell.N2_SOURCE), 10)
        self.assertNotIn('upgrade/ai_native_loop/integration/night_20261113/N1_SOURCE_CLOSEOUT.md', cell.N2_SOURCE)
        self.assertFalse(any('/migrations/' in name or '/src/' in name for name in cell.N2_SOURCE))

    def test_history_denominator_keeps_three_real_cases_plus_oracle_regression(self):
        self.assertEqual(cell.HISTORY_TEST_COUNT, 4)
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            value.save('tests.json', {'success': True, 'numFailedTests': 0, 'numPendingTests': 0,
                                     'numPassedTests': 3, 'numTodoTests': 0})
            with self.assertRaises(RuntimeError):
                value.tests_pass('tests.json', cell.HISTORY_TEST_COUNT)

    def test_expired_or_invalid_window_refuses_before_a_queued_attempt_or_gate(self):
        for value in ('2000-01-01T00:00:00Z', 'not-a-date', None, '2026-11-16T19:35:13'):
            with self.subTest(deadline=value), self.assertRaises(RuntimeError):
                cell.validate_approval({**self.approval(), 'not_after_utc': value})
        with self.assertRaises(RuntimeError):
            cell.validate_approval({**self.approval(), 'not_after_utc': '9999-01-01T00:00:00Z'})
        cell.validate_approval(self.approval())
        with patch.object(cell, 'datetime') as clock:
            from datetime import datetime, timezone
            clock.fromisoformat.return_value = datetime(2026, 11, 18, 3, tzinfo=timezone.utc)
            clock.now.return_value = datetime(2026, 11, 18, 3, tzinfo=timezone.utc)
            with self.assertRaisesRegex(RuntimeError, 'window expired'):
                cell.validate_approval(self.approval())

    def test_r3_restores_require_original_case_forensic_and_both_semantic_regressions(self):
        self.assertEqual(cell.RESTORE_TEST_COUNT, 4)
        self.assertEqual(cell.APPROVAL_FILE, 'R3_APPROVAL.json')
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            value.save('tests.json', {'success': True, 'numFailedTests': 0, 'numPendingTests': 0,
                                     'numPassedTests': 3, 'numTodoTests': 0})
            with self.assertRaises(RuntimeError):
                value.tests_pass('tests.json', cell.RESTORE_TEST_COUNT)

    def test_full_restore_uses_original_ordinary_application_owner_without_exclusions(self):
        args = cell.restore_database_args()
        self.assertEqual(args, ['pg_restore', '--exit-on-error', '--create', '-U', 'portal', '--dbname=postgres'])
        for forbidden in ('--no-owner', '--no-acl', '--disable-triggers', '--use-list', '--schema-only', '--data-only'):
            self.assertNotIn(forbidden, args)

    def test_r1_stale_head_refuses_before_approval_or_database_admission(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            with patch.object(cell, 'git', side_effect=['chore/ai-native-integration-20261104', cell.N1]), \
                    patch.object(cell.subprocess, 'run') as run:
                with self.assertRaisesRegex(RuntimeError, 'current candidate moved'):
                    value.check_inputs()
                run.assert_not_called()
            self.assertEqual(value.resources, [])

    def test_r1_export_is_bound_to_candidate_and_overlay_hashes(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            target = Path(directory)/'source'/'TEST_ONLY'
            target.parent.mkdir()
            target.write_text('immutable synthetic input')
            blob = cell.hashlib.sha1(b'blob 25\0immutable synthetic input').hexdigest()
            with patch.object(cell, 'git', return_value='100644 blob '+blob+'\tTEST_ONLY') as git:
                value.verify_export('EXACT.json')
                git.assert_called_once_with('ls-tree', '-r', cell.BASELINE)
            value.code_hashes = {'TEST_ONLY': '0'*64}
            with patch.object(cell, 'git', return_value='100644 blob '+blob+'\tTEST_ONLY'):
                with self.assertRaisesRegex(RuntimeError, 'tracked input changed'):
                    value.verify_export('CHANGED.json')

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

    def test_source_bootstrap_does_not_become_application_owner(self):
        self.assertEqual(cell.SOURCE_BOOTSTRAP, 'night_seed')
        self.assertNotIn(cell.SOURCE_BOOTSTRAP, ('portal', 'night_restore'))
        sql = cell.source_owner_sql('portal_anpi_night_n2_test')
        self.assertIn('CREATE ROLE portal WITH SUPERUSER INHERIT CREATEROLE CREATEDB LOGIN', sql)
        self.assertIn('REPLICATION BYPASSRLS', sql)
        self.assertIn('ALTER DATABASE "portal_anpi_night_n2_test" OWNER TO portal;', sql)
        self.assertNotIn('session_replication_role', sql)
        self.assertNotIn('DISABLE', sql)
        for database in ('postgres', 'production', 'portal_anpi_night_x"; DROP ROLE portal;--'):
            with self.subTest(database=database), self.assertRaises(RuntimeError):
                cell.source_owner_sql(database)

    def test_source_initialization_uses_bootstrap_but_keeps_portal_for_migrations(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            value.histories = {}
            source_id, restored_id = '100000000000001', '100000000000002'
            def sql(item, statement, database='postgres'):
                if statement.startswith('CREATE ROLE'):
                    self.assertEqual(item['user'], 'night_seed')
                    return ''
                if 'oid >= 16384' in statement:
                    self.assertEqual(item['user'], 'portal')
                    return 'true'
                return source_id if item['container'] == value.source['container'] else restored_id
            with patch.object(value, 'docker') as docker, patch.object(value, 'wait_for_postgres') as wait, \
                    patch.object(value, 'inspect', return_value={'State': {'Running': True}}), \
                    patch.object(value, 'sql', side_effect=sql):
                value.start()
            creates = [call.args for call in docker.call_args_list if call.args[:2] == ('run', '-d')]
            self.assertEqual(len(creates), 2)
            self.assertIn('POSTGRES_USER=night_seed', creates[0])
            self.assertIn('POSTGRES_USER=night_restore', creates[1])
            self.assertEqual(wait.call_args_list[0].args[0]['user'], 'night_seed')
            self.assertEqual(value.source['user'], 'portal')
            self.assertTrue(value.source['url'].startswith('postgres://portal:'))

    def test_pinned_source_owner_refuses_before_qualification(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.Cell(directory)
            value.histories = {}
            with patch.object(value, 'docker'), patch.object(value, 'wait_for_postgres'), \
                    patch.object(value, 'inspect', return_value={'State': {'Running': True}}), \
                    patch.object(value, 'sql', side_effect=['', 'false']):
                with self.assertRaisesRegex(RuntimeError, 'pinned bootstrap role'):
                    value.start()
            self.assertFalse((Path(directory)/'CELL.json').exists())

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


class R4AdmissionTests(unittest.TestCase):
    def grant(self, root):
        return {'package': cell.R4_RECOVERY, 'status': 'APPROVED', 'owner': str(root),
                'candidate': cell.BASELINE, 'donor': str(cell.R4_DONOR),
                'request_path': cell.R4_REQUEST, 'request_sha256': cell.R4_REQUEST_SHA256,
                'limits': {'diagnostic': 1, 'affected': 1, 'remediation': 0},
                'caps': {'native': 0, 'compute': 0, 'usd': 0, 'push': False, 'deploy': False},
                'not_after_utc': cell.DEADLINE_UTC, 'window_package': cell.WINDOW_PACKAGE}

    def test_exact_r4_grant_and_root_are_required(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            cell.validate_r4_approval(self.grant(directory), Path(directory))
            for key, value in [('package', cell.RECOVERY), ('owner', '/tmp/other'),
                               ('candidate', cell.N1), ('donor', '/tmp/other'),
                               ('request_sha256', '0'*64), ('request_path', '/tmp/other'),
                               ('status', 'REQUESTED'), ('not_after_utc', '9999-01-01T00:00:00Z')]:
                with self.subTest(key=key), self.assertRaises(RuntimeError):
                    cell.validate_r4_approval({**self.grant(directory), key: value}, Path(directory))

    def test_r4_does_not_replenish_any_cap(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            for group in ('limits', 'caps'):
                for name in self.grant(directory)[group]:
                    value = self.grant(directory)
                    value[group][name] += 1
                    with self.subTest(group=group, cap=name), self.assertRaises(RuntimeError):
                        cell.validate_r4_approval(value, Path(directory))

    def test_exact_population_never_accepts_skips_extra_cases_or_changed_names(self):
        good = {'success': True, 'numTotalTests': 1, 'numPassedTests': 1,
                'numFailedTests': 0, 'numPendingTests': 0, 'numTodoTests': 0,
                'testResults': [{'assertionResults': [{'fullName': 'original', 'status': 'passed'}]}]}
        self.assertEqual(cell.exact_tests(good, 1, ['original']), ['original'])
        for key, value in [('success', False), ('numTotalTests', 2), ('numPassedTests', 2),
                           ('numFailedTests', 1), ('numPendingTests', 1), ('numTodoTests', 1)]:
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                cell.exact_tests({**good, key: value}, 1)
        with self.assertRaises(RuntimeError):
            cell.exact_tests(good, 1, ['different'])

    def test_output_inventory_binds_bytes_modes_and_links(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            file = root/'module.js'
            file.write_text('TEST_ONLY')
            before = cell.inventory_digest(cell.tree_inventory(root))
            file.write_text('CHANGED')
            self.assertNotEqual(before, cell.inventory_digest(cell.tree_inventory(root)))
            file.write_text('TEST_ONLY')
            file.chmod(0o700)
            self.assertNotEqual(before, cell.inventory_digest(cell.tree_inventory(root)))
            (root/'escape').symlink_to('/etc/passwd')
            with self.assertRaises(RuntimeError):
                cell.tree_inventory(root)

    def test_only_declared_root_caches_are_excluded(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'.vite').mkdir()
            (root/'.vite/cache').write_text('CACHE')
            (root/'dependency').mkdir()
            (root/'dependency/.vite').mkdir()
            nested = root/'dependency/.vite/module'
            nested.write_text('REAL_INPUT')
            before = cell.tree_inventory(root, True)
            self.assertNotIn('.vite', before)
            self.assertIn('dependency/.vite/module', before)
            nested.write_text('CHANGED_INPUT')
            self.assertNotEqual(before, cell.tree_inventory(root, True))

    def test_compiled_modules_are_required_and_hash_bound(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.R4Cell(directory)
            dist = Path(directory)/'dist'
            dist.mkdir()
            for relative in cell.COMPILED_FIXTURES:
                target = dist/'ai-native'/relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text('TEST_ONLY_NOT_RUNTIME')
            rows = cell.tree_inventory(dist)
            value.save('FRESH_DIST.json', {'files': rows, 'sha256': cell.inventory_digest(rows),
                       'node_image': cell.NODE, 'compiler': 'tsconfig.build.json', 'fresh_empty_before_build': True})
            value.check_compiled()
            (dist/'ai-native'/cell.COMPILED_FIXTURES[0]).write_text('CHANGED')
            with self.assertRaises(RuntimeError):
                value.check_compiled()

    def test_diagnostic_is_no_network_and_only_build_output_is_writable(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.R4Cell(directory)
            with patch.object(cell, 'digest', return_value='LOCK_IDENTICAL'):
                command = value.node_command(['./node_modules/.bin/tsc', '-p', 'tsconfig.build.json'],
                    memory='6g', heap_mb=5120, offline=True, build=True)
                read = value.node_command(['node', '/evidence/fixture-smoke.cjs'], offline=True)
            self.assertEqual(command[command.index('--network')+1], 'none')
            self.assertIn(directory+'/source:/repo:ro', command)
            self.assertIn(directory+'/deps/2/node_modules:/repo/apps/control-api/node_modules:ro', command)
            self.assertIn(directory+'/dist:/repo/apps/control-api/dist', command)
            self.assertIn(directory+'/dist:/repo/apps/control-api/dist:ro', read)
            for command_shape in (command, read):
                self.assertIn(directory+'/source:/evidence/source:ro', command_shape)
                self.assertIn(directory+'/deps:/evidence/deps:ro', command_shape)
                self.assertNotIn(directory+'/source:/evidence/source', command_shape)
                self.assertNotIn(directory+'/deps:/evidence/deps', command_shape)
            self.assertIn(directory+'/dist:/evidence/dist', command)
            self.assertIn(directory+'/dist:/evidence/dist:ro', read)
            self.assertEqual(command[command.index('--memory')+1], '6g')
            self.assertIn('NODE_OPTIONS=--max-old-space-size=5120', command)

    def test_affected_refuses_before_stage_consumption_without_diagnostic_pass(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.R4Cell(directory)
            value.save('STATE.json', {'status': 'STOPPED'})
            with patch.object(value, 'check_inputs'), \
                 patch.object(Path, 'read_text', autospec=True, side_effect=lambda p: '0::/primus-build.slice/x' if str(p) == '/proc/self/cgroup' else '{"status":"STOPPED"}'):
                with self.assertRaisesRegex(RuntimeError, 'Diagnostic must pass'):
                    value.run_stage('affected')
            self.assertFalse((Path(directory)/'AFFECTED_STARTED.json').exists())

    def test_existing_stage_marker_refuses_automatic_retry(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            value = cell.R4Cell(directory)
            value.save('STARTED.json', {'status': 'PREVIOUS_FAILED_ATTEMPT'})
            with patch.object(value, 'check_inputs'), patch.object(Path, 'read_text', return_value='/primus-build.slice/x'):
                with self.assertRaisesRegex(RuntimeError, 'Single R4 stage consumed'):
                    value.run_stage('diagnostic')

    def test_same_replica_test_and_protocol_are_not_runtime_overrides(self):
        self.assertEqual(len(cell.COMPILED_FIXTURES), 5)
        self.assertEqual(cell.R4Cell.request_sha256, 'e0d84b6f360255522d86d73457c336509728e04feb5e33cfc1fb20a34e289468')
        self.assertEqual(cell.R4Cell.approval_file, 'R4_APPROVAL.json')
        self.assertEqual(len(cell.N2_SOURCE), 10)

    def test_timeout_requires_actual_report_identity_and_console_not_json_message(self):
        # This is the actual retained representation, read-only; not DB qualification.
        report = json.loads((cell.R4_DONOR/'affected-db-tests.json').read_text())
        cases = [a for suite in report['testResults'] for a in suite['assertionResults']]
        log = (cell.R4_DONOR/'catalogue-provider-replica.log').read_text()
        failed = next(a for a in cases if a['status'] == 'failed')
        self.assertFalse(any('30000ms' in msg for msg in failed['failureMessages']))
        self.assertTrue(cell.confirmed_replica_timeout(cases, log))
        plain = cell.re.sub(r'\x1b\[[0-9;]*m', '', log)
        for bad in ('', log.replace('30000ms', '40000ms'),
                    log.replace('test/anpi-p6-replica.db.spec.ts', 'wrong.spec.ts'),
                    plain.replace('Error: Test timed out', 'Different error: Test timed out'),
                    log.replace('R04: a revocation', 'OTHER_CASE')):
            with self.subTest(log=bad[:60]):
                self.assertFalse(cell.confirmed_replica_timeout(cases, bad))
        for bad in (cases[:-1], cases+[cases[0]],
                    [{**a, 'status': 'passed'} for a in cases],
                    [{**a, 'fullName': a['fullName'].replace('R04: a revocation', 'OTHER')} for a in cases]):
            self.assertFalse(cell.confirmed_replica_timeout(bad, log))

    def successor(self):
        return {'request_path': cell.R4_SUCCESSOR_REQUEST,
                'request_sha256': cell.R4_SUCCESSOR_REQUEST_SHA256,
                'predecessor': str(cell.R4_PREDECESSOR),
                'predecessor_sha256': dict(cell.R4_PREDECESSOR_HASHES),
                'admission': 1, 'actual_limits': {'build': 1, 'smoke': 1, 'affected': 1, 'retry': 0}}

    def test_successor_binds_exact_retained_stop_without_renewing_actual_caps(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            grant = {**self.grant(directory), 'successor': self.successor()}
            cell.validate_r4_approval(grant, Path(directory))
            for key, value in [('request_path', '/tmp/other'), ('request_sha256', '0'*64),
                               ('predecessor', '/tmp/other'), ('predecessor_sha256', {}),
                               ('admission', 2), ('admission', True),
                               ('actual_limits', {'build': 2, 'smoke': 1, 'affected': 1, 'retry': 0})]:
                with self.subTest(key=key), self.assertRaises(RuntimeError):
                    cell.validate_r4_approval({**grant, 'successor': {**self.successor(), key: value}}, Path(directory))
            with self.assertRaises(RuntimeError):
                cell.validate_r4_successor(self.successor(), cell.R4_PREDECESSOR)

    def test_successor_rejects_changed_old_evidence_and_any_prior_actual_execution(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            root = Path(directory)
            for name in cell.R4_PREDECESSOR_HASHES:
                (root/name).write_bytes((cell.R4_PREDECESSOR/name).read_bytes())
            hashes = {name: cell.digest(root/name) for name in cell.R4_PREDECESSOR_HASHES}
            grant = {**self.successor(), 'predecessor': str(root), 'predecessor_sha256': hashes}
            with patch.object(cell, 'R4_PREDECESSOR', root), patch.object(cell, 'R4_PREDECESSOR_HASHES', hashes):
                cell.validate_r4_successor(grant, Path('/tmp/anpi-night-n2-TEST_ONLY'))
                (root/'build-runtime.log').write_text('TEST_ONLY interrupted actual build')
                with self.assertRaisesRegex(RuntimeError, 'actual build'):
                    cell.validate_r4_successor(grant, Path('/tmp/anpi-night-n2-TEST_ONLY'))
                (root/'STATE.json').write_text('{}')
                with self.assertRaisesRegex(RuntimeError, 'evidence changed'):
                    cell.validate_r4_successor(grant, Path('/tmp/anpi-night-n2-TEST_ONLY'))

    def mount_recovery(self):
        return {'request_path': cell.R4_MOUNT_REQUEST, 'request_sha256': cell.R4_MOUNT_REQUEST_SHA256,
                'predecessor': str(cell.R4_MOUNT_PREDECESSOR),
                'predecessor_sha256': dict(cell.R4_MOUNT_PREDECESSOR_HASHES), 'admission': 1,
                'limits': {'diagnostic': 1, 'affected': 1, 'retry': 0}}

    def test_mount_recovery_binds_actual_oci_failure_and_exact_one_retake(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            grant = {**self.grant(directory), 'successor': self.successor(),
                     'mount_recovery': self.mount_recovery()}
            cell.validate_r4_approval(grant, Path(directory))
            for key, value in [('request_sha256', '0'*64), ('predecessor_sha256', {}),
                               ('predecessor', '/tmp/other'), ('admission', 2), ('admission', True),
                               ('limits', {'diagnostic': 2, 'affected': 1, 'retry': 0})]:
                with self.subTest(key=key), self.assertRaises(RuntimeError):
                    cell.validate_r4_approval({**grant, 'mount_recovery': {**self.mount_recovery(), key: value}},
                                             Path(directory))
            with self.assertRaises(RuntimeError):
                cell.validate_r4_mount_recovery(self.mount_recovery(), cell.R4_MOUNT_PREDECESSOR)

    def mount_tree(self, root):
        (root/'source/apps/control-api').mkdir(parents=True)
        (root/'deps/2/node_modules').mkdir(parents=True)

    def test_all_nested_mountpoints_must_exist_before_docker_without_changing_inputs(self):
        with tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
            root = Path(directory)
            self.mount_tree(root)
            dep = root/'deps/2/node_modules/module.js'
            dep.write_text('TEST_ONLY_DEPENDENCY')
            before = cell.tree_inventory(root/'deps/2/node_modules', True)
            with self.assertRaisesRegex(RuntimeError, 'mountpoint missing'):
                cell.empty_mountpoints(root)
            targets = cell.empty_mountpoints(root, create=True)
            self.assertEqual(len(targets), 5)
            self.assertEqual(cell.empty_mountpoints(root), targets)
            self.assertEqual(before, cell.tree_inventory(root/'deps/2/node_modules', True))
            self.assertEqual(dep.read_text(), 'TEST_ONLY_DEPENDENCY')
            self.assertTrue(all(not any((root/p).iterdir()) for p in targets))

    def test_mountpoint_refuses_file_nonempty_symlink_missing_parent_or_foreign_owner(self):
        for shape in ('file', 'nonempty', 'symlink', 'missing-parent', 'foreign-owner'):
            with self.subTest(shape=shape), tempfile.TemporaryDirectory(prefix='anpi-night-n2-') as directory:
                root = Path(directory)
                self.mount_tree(root)
                target = root/'source/apps/control-api/node_modules'
                if shape == 'file':
                    target.write_text('CONFLICT')
                elif shape == 'nonempty':
                    target.mkdir()
                    (target/'keep').write_text('DO_NOT_REMOVE')
                elif shape == 'symlink':
                    target.symlink_to(root/'deps/2/node_modules', target_is_directory=True)
                elif shape == 'missing-parent':
                    target.parent.rename(target.parent.with_name('missing-TEST_ONLY'))
                with patch.object(cell.os, 'getuid', return_value=-1 if shape == 'foreign-owner' else cell.os.getuid()):
                    with self.assertRaises(RuntimeError):
                        cell.empty_mountpoints(root, create=True)
                self.assertFalse((root/'deps/2/node_modules/.cache').exists())


if __name__ == '__main__':
    unittest.main()
