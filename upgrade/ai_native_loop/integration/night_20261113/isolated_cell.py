#!/usr/bin/env python3
"""ANPI-NIGHT-01: disposable, internal-only qualification; never a deployment.

All heavy commands must be admitted by Bobby's primus-build launcher. Tests
use only newly labelled PostgreSQL clusters, synthetic data and pinned source.
No ambient provider credentials, production configuration or default DB URL.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlparse
import uuid

REPO = Path(__file__).resolve().parents[4]
N1 = '5e9183f8dba18c30ad2f720ad16184f4638fad4c'
NODE = 'node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32'
PG = 'postgres@sha256:44c4ee9810eff91f7eab4d822642e01115b1a9eccce4bcbdde7604752d68eac6'
HISTORY = {
    'research': '4b8622e50dc84e26886ecfdeb050968a1c245d3e',
    'contributor': '404d5f0c76e520650be3e11c61f3342eac63b71a',
    'pre_rename': '726dbf4bf7a09ce1660ae896ceef512f061fcf6a',
}
LABEL = 'io.primus.anpi-night.owner'
TEST_PASSWORD = 'TEST_ONLY_DISPOSABLE_NO_VENDOR_CREDENTIAL'
N2_SOURCE = [
    'apps/control-api/test/anpi-night-restore-authority.pg.spec.ts',
    'apps/control-api/test/anpi-night-migration-history.pg.spec.ts',
    'upgrade/ai_native_loop/integration/night_20261113/isolated_cell.py',
    'upgrade/ai_native_loop/integration/night_20261113/test_isolated_cell.py',
    'upgrade/ai_native_loop/integration/night_20261113/N2_DB_COMPATIBILITY.md',
    'upgrade/ai_native_loop/integration/night_20261113/N1_SOURCE_CLOSEOUT.md',
    'upgrade/UNIFIED_IMPLEMENTATION_PLAN.md',
    'upgrade/ai_native_loop/integration/BOBBY_A5_R2_RESEARCH_CONVERGENCE_2026-11-12.md',
]


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def now():
    return datetime.now(timezone.utc).isoformat()


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=REPO, text=True).strip()


def validate_evidence(path):
    resolved = Path(path).resolve()
    require(resolved.parent == Path('/tmp') and re.fullmatch(r'anpi-night-n2-[A-Za-z0-9_]+', resolved.name),
            'Evidence must be an exact new /tmp/anpi-night-n2-* directory')
    require(resolved.is_dir() and resolved.stat().st_uid == os.getuid(), 'Evidence ownership missing')
    return resolved


def validate_url(url, hostname, database):
    parsed = urlparse(url)
    require(parsed.scheme in ('postgres', 'postgresql') and
            re.fullmatch(r'control-api-test-postgres-[0-9]+', parsed.hostname or '') and
            parsed.hostname == hostname and parsed.port == 5432 and
            parsed.path == '/'+database and re.fullmatch(r'portal_anpi_night_[a-z0-9_]+', database) and
            not parsed.query and not parsed.fragment, 'Not an explicit disposable database URL')


def resource_owned(value, owner, name, kind):
    require(value.get('Name', '').lstrip('/') == name, 'Resource name differs')
    labels = value.get('Labels') if kind == 'network' else value.get('Config', {}).get('Labels')
    require((labels or {}).get(LABEL) == str(owner), 'Resource not owned by this exact phase')
    if kind == 'network':
        require(value.get('Internal') is True, 'Network permits external egress')
    else:
        host = value.get('HostConfig', {})
        require(not host.get('PortBindings') and host.get('CgroupParent') == 'primus-build.slice',
                'Public ports or missing aggregate resource isolation')


def pg_command(owner, name, network, user, database):
    require(re.fullmatch(r'control-api-test-postgres-[0-9]+', name), 'Unexpected PostgreSQL name')
    return ['run', '-d', '--name', name, '--label', LABEL+'='+str(owner),
            '--cgroup-parent=primus-build.slice', '--network', network,
            '--cpus', '1', '--memory', '1g', '--pids-limit', '256',
            '--tmpfs', '/var/lib/postgresql/data:rw,noexec,mode=0700,size=512m',
            '-e', 'POSTGRES_USER='+user, '-e', 'POSTGRES_PASSWORD='+TEST_PASSWORD,
            '-e', 'POSTGRES_DB='+database, PG]


class Cell:
    def __init__(self, evidence):
        self.root = validate_evidence(evidence)
        self.token = uuid.uuid4().hex[:12]
        self.network = 'anpi-night-n2-'+self.token
        self.database = 'portal_anpi_night_n2_'+self.token
        stamp = str(time.time_ns())
        self.source = {'container': 'control-api-test-postgres-'+stamp+'1', 'user': 'portal'}
        self.restored = {'container': 'control-api-test-postgres-'+stamp+'2', 'user': 'night_restore'}
        for item in (self.source, self.restored):
            item.update(database=self.database,
                        url=f"postgres://{item['user']}:{TEST_PASSWORD}@{item['container']}:5432/{self.database}")
            validate_url(item['url'], item['container'], self.database)
        self.resources = []
        self.gates = []
        self.code_hashes = {}
        # Deliberate environment allowlist; no .env, credential, billing or API input.
        self.env = {'PATH': os.defpath, 'LANG': 'C.UTF-8', 'PYTHONDONTWRITEBYTECODE': '1'}

    def save(self, name, value):
        target = self.root/name
        temporary = target.with_name(target.name+'.next')
        temporary.write_text(json.dumps(value, indent=2)+'\n')
        temporary.replace(target)

    def state(self, value, **extra):
        self.save('STATE.json', {'phase': 'ANPI-NIGHT-01/N2', 'status': value,
                  'at_utc': now(), 'gates': self.gates, 'native': 0, 'compute': 0, 'new_usd': 0, **extra})
        print(json.dumps({'status': value, **extra}), flush=True)

    def docker(self, *args, **kwargs):
        return subprocess.run(['/usr/bin/sudo', '-n', '/usr/bin/docker', *args],
                              env=self.env, check=True, **kwargs)

    def inspect(self, kind, name):
        result = self.docker(kind, 'inspect', name, capture_output=True, text=True)
        value = json.loads(result.stdout)[0]
        resource_owned(value, self.root, name, kind)
        return value

    def add(self, kind, name):
        self.resources.append({'kind': kind, 'name': name})
        self.save('OWNED_RESOURCES.json', self.resources)

    def check_inputs(self):
        require(git('branch', '--show-current') == 'chore/ai-native-integration-20261104', 'Wrong branch')
        require(git('rev-parse', 'HEAD') == N1, 'N1 baseline moved')
        pins = json.loads(Path('/tmp/anpi-night-n1-kme8WR6t/SOURCE_PINS.json').read_text())
        for ref, pin in pins['protected_refs'].items():
            current = git('rev-parse', ref)
            if ref == 'refs/heads/docs/research-loop-plan':
                subprocess.run(['git', 'merge-base', '--is-ancestor', pin, current], cwd=REPO, check=True)
                self.save('RESEARCH_REF_OBSERVATION.json', {'pinned': pin, 'observed': current,
                          'writes': 0, 'new_tip_not_imported': current != pin})
            else:
                require(current == pin, 'Protected ref changed: '+ref)
        require(digest(pins['normal_hook']) == pins['normal_hook_sha256'], 'Normal hook changed')
        require(git('config', '--get', 'core.hooksPath') == str(Path(pins['normal_hook']).parent),
                'Installed hooks path changed')
        require(not git('diff', '--name-only', '--diff-filter=U'), 'Unmerged path')
        changed = set(git('diff', '--name-only', N1).splitlines())
        changed.update(git('ls-files', '--others', '--exclude-standard').splitlines())
        require(changed.issubset(N2_SOURCE), 'Unexpected source/index mutation: '+repr(changed-set(N2_SOURCE)))
        for path, expected in self.code_hashes.items():
            require(digest(REPO/path) == expected, 'Qualified input changed: '+path)

    def gate(self, name, command, **kwargs):
        self.check_inputs()
        require(not (self.root/(name+'.result.json')).exists(), 'Existing receipt; no automatic retry')
        self.state('RUNNING', current_gate=name)
        start = time.monotonic()
        with (self.root/(name+'.log')).open('xb') as output:
            result = subprocess.run(command, env=self.env, cwd=REPO, stdout=output,
                                    stderr=subprocess.STDOUT, **kwargs)
        receipt = {'gate': name, 'command': command, 'exit': result.returncode,
                   'seconds': round(time.monotonic()-start, 2),
                   'log_sha256': digest(self.root/(name+'.log'))}
        self.gates.append(receipt)
        self.save(name+'.result.json', receipt)
        require(result.returncode == 0, name+' failed; stop, no automatic retry')

    def tests_pass(self, filename, minimum):
        report = json.loads((self.root/filename).read_text())
        require(report['success'] and report['numFailedTests'] == 0 and
                report['numPendingTests'] == 0 and report.get('numTodoTests', 0) == 0 and
                report['numPassedTests'] >= minimum, 'Required test denominator skipped/failed: '+filename)

    def verify_export(self, label):
        mismatches = []
        entries = git('ls-tree', '-r', N1).splitlines()
        for entry in entries:
            info, path = entry.split('\t', 1)
            exported = self.root/'source'/path
            if path in self.code_hashes:
                if digest(exported) != self.code_hashes[path]:
                    mismatches.append(path)
                continue
            raw = os.readlink(exported).encode() if exported.is_symlink() else exported.read_bytes()
            actual = hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
            if actual != info.split()[-1]:
                mismatches.append(path)
        for path, expected in self.code_hashes.items():
            if digest(self.root/'source'/path) != expected:
                mismatches.append(path)
        self.save(label, {'baseline': N1, 'tracked_files': len(entries), 'mismatches': sorted(set(mismatches))})
        require(not mismatches, 'Exported tracked input changed')

    def export(self):
        source = self.root/'source'
        source.mkdir()
        archive = subprocess.Popen(['git', 'archive', N1], cwd=REPO, stdout=subprocess.PIPE)
        try:
            subprocess.run(['tar', '-x', '-C', str(source)], stdin=archive.stdout, check=True)
        finally:
            archive.stdout.close()
        require(archive.wait() == 0, 'Source archive failed')
        for path in N2_SOURCE:
            target = source/path
            target.parent.mkdir(parents=True, exist_ok=True)
            if (REPO/path).is_file():
                target.write_bytes((REPO/path).read_bytes())
                self.code_hashes[path] = digest(REPO/path)
        self.save('SOURCE_INPUTS.json', {'baseline': N1, 'overlays': self.code_hashes,
                  'export_basis': 'GIT_ARCHIVE_N1_PLUS_EXACT_APPROVED_N2_INPUTS'})
        dependency_source = Path('/tmp/anpi-night-n1-kme8WR6t/deps/2')
        for name in ('package.json', 'package-lock.json'):
            require(digest(source/'apps/control-api'/name) == digest(dependency_source/name),
                    'Locked dependency input differs before reuse')
        (self.root/'deps').mkdir()
        subprocess.run(['cp', '-a', '--reflink=auto', str(dependency_source), str(self.root/'deps/2')], check=True)
        self.save('DEPENDENCIES.json', {'basis': 'LOCK_IDENTICAL_INSTALL_REUSE_NOT_TEST_REUSE',
                  'copied_from': str(dependency_source),
                  'package_lock_sha256': digest(dependency_source/'package-lock.json')})
        histories = {}
        for key, commit in HISTORY.items():
            subprocess.run(['git', 'merge-base', '--is-ancestor', commit, N1], cwd=REPO, check=True)
            directory = self.root/'histories'/key
            directory.mkdir(parents=True)
            paths = git('ls-tree', '-r', '--name-only', commit, 'apps/control-api/migrations').splitlines()
            files = {}
            for path in paths:
                if not re.fullmatch(r'apps/control-api/migrations/[^/]+\.sql', path):
                    continue
                name = Path(path).name
                target = directory/name
                target.write_bytes(subprocess.check_output(['git', 'show', commit+':'+path], cwd=REPO))
                files[name] = digest(target)
            require(files, 'No immutable historical SQL for '+key)
            histories[key] = {'commit': commit, 'directory': '/evidence/histories/'+key, 'files': files}
        self.histories = histories

    def node_command(self, args, extra_env=None, memory='4g', heap_mb=3072):
        require((memory, heap_mb) in (('4g', 3072), ('6g', 5120)), 'Unapproved child resource shape')
        project = 'apps/control-api'
        deps = self.root/'deps/2'
        for name in ('package.json', 'package-lock.json'):
            require(digest(self.root/'source'/project/name) == digest(deps/name), 'Locked dependency input differs')
        name = 'anpi-night-n2-node-'+uuid.uuid4().hex[:12]
        self.add('container', name)
        command = ['/usr/bin/sudo', '-n', '/usr/bin/docker', 'run', '--rm', '--name', name,
                   '--label', LABEL+'='+str(self.root), '--cgroup-parent=primus-build.slice',
                   '--network', self.network, '--read-only', '--cpus', '3', '--memory', memory,
                   '--pids-limit', '768', '-u', '1000:1000',
                   '--tmpfs', '/tmp:rw,exec,mode=1777,size=512m',
                   '-v', str(self.root/'source')+':/repo', '-v', str(self.root)+':/evidence',
                   '-v', str(deps/'node_modules')+':/repo/apps/control-api/node_modules',
                   '-e', 'HOME=/tmp', '-e', 'NODE_OPTIONS=--max-old-space-size='+str(heap_mb),
                   '-w', '/repo/apps/control-api']
        for key, value in (extra_env or {}).items():
            command += ['-e', key+'='+value]
        return command+[NODE, *args]

    def sql(self, item, sql, database='postgres'):
        self.inspect('container', item['container'])
        return self.docker('exec', '-i', item['container'], 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
                           '-U', item['user'], '-d', database, '-At', input=sql, text=True, capture_output=True).stdout.strip()

    def wait_for_postgres(self, item, database):
        # The image initializes through a temporary Unix-socket-only server.
        # A socket pg_isready can succeed before initdb shuts that server down.
        # Only the final TCP listener qualifies the cluster for SQL admission.
        for _ in range(60):
            result = subprocess.run(['/usr/bin/sudo', '-n', '/usr/bin/docker', 'exec', item['container'],
                                     'pg_isready', '-h', '127.0.0.1', '-p', '5432',
                                     '-U', item['user'], '-d', database],
                                    env=self.env, capture_output=True)
            if result.returncode == 0:
                return
            time.sleep(.5)
        raise RuntimeError('New PostgreSQL TCP listener did not become ready')

    def start(self):
        self.add('network', self.network)
        self.docker('network', 'create', '--internal', '--label', LABEL+'='+str(self.root),
                    self.network, capture_output=True)
        self.inspect('network', self.network)
        for item in (self.source, self.restored):
            self.add('container', item['container'])
            database = self.database if item is self.source else 'postgres'
            self.docker(*pg_command(self.root, item['container'], self.network, item['user'], database),
                        capture_output=True)
            self.wait_for_postgres(item, database)
            observed = self.inspect('container', item['container'])
            require(observed['State']['Running'] and not observed['State'].get('OOMKilled'), 'Cluster unhealthy')
            item['system_identifier'] = self.sql(item, 'SELECT system_identifier::text FROM pg_control_system();')
        require(self.source['system_identifier'] != self.restored['system_identifier'], 'Not independent physical clusters')
        self.save('CELL.json', {'schema_version': 'anpi.night.cell.v1', 'owner': str(self.root),
                  'phase': 'N2', 'baseline': N1, 'network': self.network, 'source': self.source,
                  'restored': self.restored, 'restore_bootstrap_role': 'night_restore',
                  'histories': self.histories, 'disposable': True, 'public_ports': False, 'vendor_egress': False})

    def snapshot(self, name):
        data = {'at_utc': now()}
        for key, command in {
            'root': ['df', '-B1', '/'],
            'docker': ['/usr/bin/sudo', '-n', '/usr/bin/docker', 'system', 'df', '--format', '{{json .}}'],
            'runners': ['systemctl', 'show', 'portal-gh-ci-publish-runner.service',
                        'portal-gh-deploy-runner.service', 'portal-ci-rootless-docker.service',
                        '-p', 'LoadState', '-p', 'ActiveState'],
            'envelope': ['systemctl', 'show', 'primus-build.slice', '-p', 'MemoryMax', '-p', 'MemoryHigh', '-p', 'CPUQuotaPerSecUSec'],
        }.items():
            result = subprocess.run(command, env=self.env, capture_output=True, text=True)
            require(result.returncode == 0, 'Capacity snapshot failed: '+key)
            data[key] = result.stdout
        free = data['root'].splitlines()[-1].split()
        require(int(free[3])/int(free[1]) >= .20, 'Root filesystem below20% free')
        require(data['runners'].count('ActiveState=active') == 3, 'Runner disposition required')
        require(all(x in data['envelope'] for x in ['MemoryHigh=6442450944', 'MemoryMax=8589934592', 'CPUQuotaPerSecUSec=3s']),
                'Build envelope differs')
        self.save(name, data)

    def teardown(self):
        observations = []
        for item in reversed(self.resources):
            kind, name = item['kind'], item['name']
            result = subprocess.run(['/usr/bin/sudo', '-n', '/usr/bin/docker', kind, 'inspect', name],
                                    env=self.env, capture_output=True, text=True)
            if result.returncode == 0:
                resource_owned(json.loads(result.stdout)[0], self.root, name, kind)
                self.docker(*(['rm', '-f', name] if kind == 'container' else ['network', 'rm', name]), capture_output=True)
            elif not any(x in result.stderr.casefold() for x in ('no such', 'not found')):
                raise RuntimeError('Unknown inspect failure: '+name)
            after = subprocess.run(['/usr/bin/sudo', '-n', '/usr/bin/docker', kind, 'inspect', name],
                                   env=self.env, capture_output=True, text=True)
            require(after.returncode != 0 and any(x in after.stderr.casefold() for x in ('no such', 'not found')),
                    'Owned resource remains: '+name)
            observations.append({**item, 'absent': True})
        self.snapshot('C4_AFTER.json')
        self.save('TEARDOWN.json', {'status': 'NO_ACTION_NEEDED', 'at_utc': now(), 'resources': observations,
                  'evidence_retained': True, 'other_resource_mutations': 0})

    def full_restore(self):
        for item in (self.source, self.restored):
            self.inspect('container', item['container'])
        for filename, args in [
            ('roles.sql', ['pg_dumpall', '-U', 'portal', '--roles-only', '--no-role-passwords']),
            ('source.dump', ['pg_dump', '-U', 'portal', '-d', self.database, '--format=custom', '--create']),
        ]:
            with (self.root/filename).open('xb') as output:
                self.docker('exec', self.source['container'], *args, stdout=output, stderr=subprocess.PIPE)
        for filename, args in [
            ('roles.sql', ['psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'night_restore', '-d', 'postgres']),
            ('source.dump', ['pg_restore', '--exit-on-error', '--create', '-U', 'night_restore', '--dbname=postgres']),
        ]:
            self.inspect('container', self.restored['container'])
            with (self.root/filename).open('rb') as data:
                self.docker('exec', '-i', self.restored['container'], *args, stdin=data, capture_output=True)
        self.save('FULL_RESTORE.json', {'roles_sha256': digest(self.root/'roles.sql'),
                  'dump_sha256': digest(self.root/'source.dump'), 'toc_exclusions': [],
                  'source_system_identifier': self.source['system_identifier'],
                  'restored_system_identifier': self.restored['system_identifier'], 'data': 'SYNTHETIC_TEST_ONLY'})

    def run(self):
        require('/primus-build.slice/' in Path('/proc/self/cgroup').read_text(), 'Required resource launcher missing')
        require(not (self.root/'STARTED.json').exists(), 'Single attempt already started')
        self.check_inputs()
        self.save('STARTED.json', {'at_utc': now(), 'pid': os.getpid(), 'baseline': N1})
        self.state('INITIALIZING')
        try:
            self.snapshot('C4_BEFORE.json')
            self.export()
            self.verify_export('EXPORT_BEFORE.json')
            self.start()
            marker = {'TEST_DATABASE_URL': self.source['url'], 'ANPI_NIGHT_TEST_CELL': 'TEST_ONLY_DISPOSABLE_TWO_CLUSTERS',
                      'ANPI_NIGHT_ISOLATED_MANIFEST': '/evidence/CELL.json'}
            vitest = ['./node_modules/.bin/vitest', 'run', '--maxWorkers=1', '--reporter=default', '--reporter=json']
            self.gate('strict-backend-types', self.node_command(['./node_modules/.bin/tsc', '--noEmit'],
                      memory='6g', heap_mb=5120))
            self.gate('history', self.node_command(vitest+['test/anpi-night-migration-history.pg.spec.ts',
                      '--outputFile=/evidence/history-tests.json'], marker))
            self.tests_pass('history-tests.json', 3)
            restore = vitest+['test/anpi-night-restore-authority.pg.spec.ts']
            self.gate('restore-seed', self.node_command(restore+['--outputFile=/evidence/restore-seed-tests.json'],
                      {**marker, 'ANPI_NIGHT_RESTORE_STAGE': 'SEED'}))
            self.tests_pass('restore-seed-tests.json', 1)
            self.full_restore()
            self.gate('restore-compare', self.node_command(restore+['--outputFile=/evidence/restore-compare-tests.json'],
                      {**marker, 'ANPI_NIGHT_RESTORE_STAGE': 'COMPARE'}))
            self.tests_pass('restore-compare-tests.json', 1)
            catalogue = self.database+'_catalogue'
            self.sql(self.source, 'CREATE DATABASE "'+catalogue+'";')
            url = self.source['url'].rsplit('/', 1)[0]+'/'+catalogue
            self.gate('catalogue-provider-replica', self.node_command(vitest+[
                      'test/research-run-library-alpha-catalogue.pg.spec.ts', 'test/ai-native-provider.db.spec.ts',
                      'test/anpi-p6-replica.db.spec.ts', 'test/ai-native-a4d-worker-fence.db.spec.ts',
                      '--outputFile=/evidence/affected-db-tests.json'],
                      {'TEST_DATABASE_URL': url}))
            self.tests_pass('affected-db-tests.json', 10)
            self.check_inputs()
            self.verify_export('EXPORT_AFTER.json')
            self.state('TESTS_PASS_COMMIT_PENDING', baseline=N1)
        except BaseException as exc:
            detail = getattr(exc, 'stderr', None)
            if isinstance(detail, bytes):
                detail = detail.decode('utf8', errors='replace')
            self.state('STOPPED', error_type=type(exc).__name__, error=str(exc),
                       test_cell_stderr=detail, automatic_retry=False)
            raise
        finally:
            try:
                self.teardown()
            except BaseException as exc:
                self.state('HARD_STOP_C4', error_type=type(exc).__name__, error=str(exc))
                raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=['N2'])
    parser.add_argument('--evidence', required=True)
    options = parser.parse_args()
    Cell(options.evidence).run()
