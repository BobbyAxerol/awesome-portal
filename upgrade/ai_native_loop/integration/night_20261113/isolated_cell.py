#!/usr/bin/env python3
"""ANPI-NIGHT-01: disposable, internal-only qualification; never a deployment.

All heavy commands must be admitted by Bobby's primus-build launcher. Tests
use only newly labelled PostgreSQL clusters, synthetic data and pinned source.
No ambient provider credentials, production configuration or default DB URL.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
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
BASELINE = 'e88f6458f4e5e6053616976cd1581ed78e30d4ab'
RECOVERY = 'ANPI-N2-HISTORY-01/R3'
REQUEST_SHA256 = 'b66fb5111f6d3abfc23160d5eb051d60a502269f238058e595d5693245fe22cb'
REQUEST_PATH = '/tmp/anpi-h1-r2-forensic-review-Oh67dFGH/NEXT_SCOPE_DECISION.md'
APPROVAL_FILE = 'R3_APPROVAL.json'
WINDOW_PACKAGE = 'ANPI-ACCEPTANCE-12H-01 v1'
# Bobby explicitly clarified 10:00 18 November in Vietnam (UTC+7).
DEADLINE_UTC = '2026-11-18T03:00:00Z'
# Three real history cases plus one pure oracle regression (12 corruptions).
HISTORY_TEST_COUNT = 4
RESTORE_TEST_COUNT = 4  # Original DB + forensic + pure proof guards + real-PG proof negatives.
NODE = 'node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32'
PG = 'postgres@sha256:44c4ee9810eff91f7eab4d822642e01115b1a9eccce4bcbdde7604752d68eac6'
HISTORY = {
    'research': '4b8622e50dc84e26886ecfdeb050968a1c245d3e',
    'contributor': '404d5f0c76e520650be3e11c61f3342eac63b71a',
    'pre_rename': 'e18d21f223ea1a25e485801fad30265306b144d6',
}
LABEL = 'io.primus.anpi-night.owner'
R4_RECOVERY = 'ANPI-N2-HISTORY-01/R4'
R4_REQUEST = '/tmp/anpi-h1-r3-final-review-qX2bKqhG/R4_COMPILED_FIXTURE_CONTINUATION_REQUEST.md'
R4_REQUEST_SHA256 = 'e0d84b6f360255522d86d73457c336509728e04feb5e33cfc1fb20a34e289468'
R4_DONOR = Path('/tmp/anpi-night-n2-R3final_azLnZa8N')
R4_DONOR_CHECK_SHA256 = 'f75e5bf455d0c492c57b9739a239664e16ed903f7714a6011415507886b16461'
R4_SUCCESSOR_REQUEST = '/tmp/anpi-h1-r4-preflight-review-1VqWVb1l/FINDINGS_AND_NEXT_SCOPE.md'
R4_SUCCESSOR_REQUEST_SHA256 = '163ee580fd39c60ddf3d8dbbe44629a33c9dafd3c703435eb87997361ebbb8bd'
R4_PREDECESSOR = Path('/tmp/anpi-night-n2-R4_pDsCQX8w')
R4_PREDECESSOR_HASHES = {
    'STARTED.json': 'ad2ceddaff427b6bd8ab4d10e4a52f659b5193e364f52d82c7a347eef72827a8',
    'STATE.json': '9cdb96a9aa6c399568712d2ccef17476b9b3f21d0da21ffadabbd3ae30177eaa',
    'TEARDOWN.json': '62a89c8aa98b5b7de7f8ee9df4ee3026773266d51360c9fbf813ba359d6e14f6',
    'C4_AFTER.json': 'dc9c1ada5c76e883987d2cb4b7cbc61bc9dce792ffd812195273e5fb73e6fa85',
}
R4_MOUNT_REQUEST = '/tmp/anpi-night-n2-R4successor_DwlR0c6D/MOUNTPOINT_RECOVERY_REQUEST.md'
R4_MOUNT_REQUEST_SHA256 = '2f09a8a9e5e71f2b5a5d21dcac1b575a197bb64592d1041fe8072fe0aaa18b33'
R4_MOUNT_PREDECESSOR = Path('/tmp/anpi-night-n2-R4successor_DwlR0c6D')
R4_MOUNT_PREDECESSOR_HASHES = {
    'STARTED.json': '73e93b119e7b63c8274a9bbb3c5a5f2f03182e6a4b3d037ad08a2e997931894f',
    'BUILD_STARTED.json': '74777d7def2a78cabeebcf8ffea56bdf6f14235f8ece13e5c4f3d1f44999be7c',
    'STATE.json': 'ae9f6c16f6a89876fd2929dd4a18d7cd81d2932092dbdf436760766479e43337',
    'build-runtime.log': 'dc47d00bda13a02bf4f758073d8b9c1e0069f02125d3f39cfdbd2ebd969040dd',
    'build-runtime.result.json': '6fc5d45e4d6348c5d2643f5e670d21def9b9ed2802beff46bc350d1dbe0d3146',
    'TEARDOWN.json': '1aecea2abe9b92aebc17ced6d2ba74d9b2077647bdffadd1d42bcfcef001251c',
    'C4_AFTER.json': '0eaac1d2b80b634cddf0ed8274009daf79e2a75c81a6fe4e452569a239e44db2',
}
DEPENDENCY_CACHES = {'.cache', '.vite', '.vite-temp'}
COMPILED_FIXTURES = ('provider/provider.repository.js', 'session.repository.js',
                     'provider/actor-context.js', 'provider/capability.service.js',
                     'provider/conformance/test-adapter.js')
TEST_PASSWORD = 'TEST_ONLY_DISPOSABLE_NO_VENDOR_CREDENTIAL'
SOURCE_BOOTSTRAP = 'night_seed'
N2_SOURCE = [
    'apps/control-api/test/anpi-night-restore-authority.pg.spec.ts',
    'apps/control-api/test/anpi-night-migration-history.pg.spec.ts',
    'upgrade/ai_native_loop/integration/night_20261113/isolated_cell.py',
    'upgrade/ai_native_loop/integration/night_20261113/test_isolated_cell.py',
    'upgrade/ai_native_loop/integration/night_20261113/N2_DB_COMPATIBILITY.md',
    'upgrade/ai_native_loop/integration/night_20261113/EVIDENCE_INDEX.json',
    'upgrade/ai_native_loop/integration/night_20261113/DEBT_REGISTER.json',
    'upgrade/ai_native_loop/integration/night_20261113/ROLLBACK.md',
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


def validate_approval(value):
    require(value.get('package') == RECOVERY and value.get('status') == 'APPROVED',
            'Explicit R3 approval missing')
    require(value.get('request_sha256') == REQUEST_SHA256 and value.get('candidate') == BASELINE,
            'Approval is not bound to the exact request/candidate')
    require(value.get('historical_parent') == HISTORY['pre_rename'], 'Wrong historical checkpoint')
    require(type(value.get('attempt')) is int and 1 <= value['attempt'] <= 2
            and value.get('max_remediations') == 1, 'R3 allowance exhausted or undefined')
    require(value.get('caps') == {'native': 0, 'compute': 0, 'usd': 0, 'push': False, 'deploy': False},
            'R3 zero-egress/compute/publication bounds differ')
    require(value.get('window_package') == WINDOW_PACKAGE and value.get('not_after_utc') == DEADLINE_UTC,
            'Explicit owner window/deadline binding differs')
    deadline = datetime.fromisoformat(DEADLINE_UTC.replace('Z', '+00:00'))
    require(datetime.now(timezone.utc) < deadline, 'Approval window expired; no new gate may start')


def validate_evidence(path):
    resolved = Path(path).resolve()
    require(resolved.parent == Path('/tmp') and re.fullmatch(r'anpi-night-n2-[A-Za-z0-9_]+', resolved.name),
            'Evidence must be an exact new /tmp/anpi-night-n2-* directory')
    require(resolved.is_dir() and resolved.stat().st_uid == os.getuid(), 'Evidence ownership missing')
    return resolved


def validate_r4_approval(value, root):
    require(value.get('package') == R4_RECOVERY and value.get('status') == 'APPROVED', 'Exact R4 grant required')
    require(value.get('request_path') == R4_REQUEST and value.get('request_sha256') == R4_REQUEST_SHA256
            and digest(R4_REQUEST) == R4_REQUEST_SHA256, 'R4 request binding differs')
    require(value.get('candidate') == BASELINE and value.get('donor') == str(R4_DONOR)
            and value.get('owner') == str(root), 'R4 candidate/donor/single owner differs')
    require(value.get('limits') == {'diagnostic': 1, 'affected': 1, 'remediation': 0}, 'R4 caps differ')
    require(value.get('caps') == {'native': 0, 'compute': 0, 'usd': 0, 'push': False, 'deploy': False},
            'R4 zero-egress/compute bounds differ')
    require(value.get('not_after_utc') == DEADLINE_UTC and value.get('window_package') == WINDOW_PACKAGE,
            'R4 window differs')
    require(datetime.now(timezone.utc) < datetime.fromisoformat(DEADLINE_UTC.replace('Z', '+00:00')),
            'R4 window expired')
    if 'successor' in value:
        validate_r4_successor(value['successor'], root)
    if 'mount_recovery' in value:
        require('successor' in value, 'Original successor authority missing')
        validate_r4_mount_recovery(value['mount_recovery'], root)


def validate_r4_successor(value, root):
    """One explicitly approved pre-build successor; never erase the old admission."""
    require(value.get('request_path') == R4_SUCCESSOR_REQUEST
            and value.get('request_sha256') == R4_SUCCESSOR_REQUEST_SHA256
            and digest(R4_SUCCESSOR_REQUEST) == R4_SUCCESSOR_REQUEST_SHA256, 'Successor request differs')
    require(value.get('predecessor') == str(R4_PREDECESSOR) and Path(root) != R4_PREDECESSOR
            and value.get('predecessor_sha256') == R4_PREDECESSOR_HASHES, 'Successor predecessor differs')
    require(value.get('admission') == 1 and type(value['admission']) is int
            and value.get('actual_limits') == {'build': 1, 'smoke': 1, 'affected': 1, 'retry': 0},
            'Successor allowance differs')
    for name, expected in R4_PREDECESSOR_HASHES.items():
        path = R4_PREDECESSOR/name
        require(path.is_file() and not path.is_symlink() and digest(path) == expected,
                'Predecessor evidence changed: '+name)
    state = json.loads((R4_PREDECESSOR/'STATE.json').read_text())
    teardown = json.loads((R4_PREDECESSOR/'TEARDOWN.json').read_text())
    require(state['status'] == 'STOPPED' and state['gates'] == []
            and state['error'] == 'Donor failure differs' and state['automatic_retry'] is False
            and teardown['status'] == 'NO_ACTION_NEEDED' and teardown['resources'] == []
            and teardown['other_resource_mutations'] == 0, 'Predecessor was not a no-build stop')
    require(not any((R4_PREDECESSOR/name).exists() for name in (
        'build-runtime.result.json', 'build-runtime.log', 'fixture-smoke.result.json',
        'fixture-smoke.log', 'AFFECTED_STARTED.json', 'CELL_R4.json', 'dist')),
        'Previous actual build/smoke/DB execution found')


def confirmed_replica_timeout(cases, log):
    """Vitest JSON identifies the failed case; its hash-bound console has timeout text."""
    failed = [a for a in cases if a['status'] != 'passed']
    plain = re.sub(r'\x1b\[[0-9;]*m', '', log)
    failure = re.search(r'^\s*FAIL\s+test/anpi-p6-replica\.db\.spec\.ts\s+> ([^\n]+)\n'
                        r'Error: Test timed out in 30000ms\.', plain, re.MULTILINE)
    return (len(cases) == 10 and len({a['fullName'] for a in cases}) == 10
            and len(failed) == 1 and failed[0]['status'] == 'failed'
            and 'R04: a revocation' in failed[0]['fullName'] and failure is not None
            and failure.group(1).replace(' > ', ' ') == failed[0]['fullName'])


def validate_r4_mount_recovery(value, root):
    require(value.get('request_path') == R4_MOUNT_REQUEST
            and value.get('request_sha256') == R4_MOUNT_REQUEST_SHA256
            and digest(R4_MOUNT_REQUEST) == R4_MOUNT_REQUEST_SHA256, 'Mount recovery request differs')
    require(value.get('predecessor') == str(R4_MOUNT_PREDECESSOR) and Path(root) != R4_MOUNT_PREDECESSOR
            and value.get('predecessor_sha256') == R4_MOUNT_PREDECESSOR_HASHES,
            'Mount recovery predecessor differs')
    require(type(value.get('admission')) is int and value['admission'] == 1
            and value.get('limits') == {'diagnostic': 1, 'affected': 1, 'retry': 0},
            'Mount recovery cap differs')
    for name, expected in R4_MOUNT_PREDECESSOR_HASHES.items():
        path = R4_MOUNT_PREDECESSOR/name
        require(path.is_file() and not path.is_symlink() and digest(path) == expected,
                'Mount predecessor evidence changed: '+name)
    state = json.loads((R4_MOUNT_PREDECESSOR/'STATE.json').read_text())
    require(state['status'] == 'STOPPED' and state['automatic_retry'] is False
            and len(state['gates']) == 1 and state['gates'][0]['gate'] == 'build-runtime'
            and state['gates'][0]['exit'] == 125, 'Mount predecessor result differs')
    teardown = json.loads((R4_MOUNT_PREDECESSOR/'TEARDOWN.json').read_text())
    require(teardown['status'] == 'NO_ACTION_NEEDED' and teardown['other_resource_mutations'] == 0
            and teardown['resources'] and all(r['absent'] is True for r in teardown['resources']),
            'Mount predecessor cleanup incomplete')
    require(not any((R4_MOUNT_PREDECESSOR/name).exists() for name in (
        'SMOKE_STARTED.json', 'AFFECTED_STARTED.json', 'CELL_R4.json'))
        and tree_inventory(R4_MOUNT_PREDECESSOR/'dist') == {}, 'Prior smoke/DB/output found')


def empty_mountpoints(root, create=False):
    """Prepare only empty, owned TEST destinations before their parent binds become RO."""
    root = validate_evidence(root)
    targets = [root/'source/apps/control-api/node_modules', root/'source/apps/control-api/dist']
    targets += [root/'deps/2/node_modules'/name for name in sorted(DEPENDENCY_CACHES)]
    for path in targets:
        for ancestor in (path, *path.parents):
            if ancestor == root:
                break
            require(not ancestor.is_symlink(), 'Symlink mountpoint/ancestor refused')
            if ancestor.exists():
                require(ancestor.is_dir() and ancestor.stat().st_uid == os.getuid(),
                        'Mountpoint/ancestor is not an owned directory')
        require(path.parent.is_dir() and not path.parent.is_symlink(), 'Mountpoint parent missing')
        if path.exists():
            require(not any(path.iterdir()), 'Nonempty mountpoint refused')
        else:
            require(create, 'Nested read-only mountpoint missing')
    if create:
        for path in targets:
            if not path.exists():
                path.mkdir(mode=0o755)
    return [p.relative_to(root).as_posix() for p in targets]


def tree_inventory(root, dependency=False):
    """Hash bytes, modes and links; only the three declared ROOT caches excluded."""
    root = Path(root)
    require(root.is_dir() and not root.is_symlink(), 'Input tree missing/symlink')
    rows = {}
    for directory, dirs, files in os.walk(root, followlinks=False):
        if dependency and Path(directory) == root:
            dirs[:] = [p for p in dirs if p not in DEPENDENCY_CACHES]
            files = [p for p in files if p not in DEPENDENCY_CACHES]
        dirs.sort()
        for name in sorted(dirs + files):
            path = Path(directory)/name
            require(path.lstat().st_uid == os.getuid(), 'Input tree owner differs')
            if path.is_symlink():
                require(path.exists() and path.resolve().is_relative_to(root.resolve()), 'Escaping/broken link')
                value = {'link': os.readlink(path)}
            elif path.is_file():
                value = {'sha256': digest(path), 'mode': path.stat().st_mode & 0o777}
            else:
                require(path.is_dir(), 'Special input refused')
                value = {'directory': True}
            rows[path.relative_to(root).as_posix()] = value
    return rows


def inventory_digest(rows):
    return hashlib.sha256(json.dumps(rows, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def exact_tests(report, count, names=None):
    require(report.get('success') is True and report.get('numTotalTests') == count
            and report.get('numPassedTests') == count
            and all(report.get(k, 0) == 0 for k in ('numFailedTests', 'numPendingTests', 'numTodoTests')),
            'Exact test population failed/skipped')
    cases = [a for suite in report['testResults'] for a in suite['assertionResults']]
    actual = sorted(a['fullName'] for a in cases)
    require(len(cases) == len(set(actual)) == count and all(a['status'] == 'passed' for a in cases),
            'Test identities/statuses differ')
    require(names is None or actual == sorted(names), 'Original test identities changed')
    return actual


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


def source_owner_sql(database):
    require(re.fullmatch(r'portal_anpi_night_[a-z0-9_]+', database), 'Not an owned TEST database')
    # The application owner must be an ordinary created role in both clusters.
    # PostgreSQL omits pg_shdepend edges to the pinned initdb administrator;
    # using it as the source application owner makes a full raw comparison
    # asymmetric after that same owner is recreated by pg_dumpall.
    # This only initializes the synthetic fixture. No guard or comparison is
    # omitted and no application migration is changed.
    return ('CREATE ROLE portal WITH SUPERUSER INHERIT CREATEROLE CREATEDB LOGIN '
            "REPLICATION BYPASSRLS PASSWORD '"+TEST_PASSWORD+"';\n"
            'ALTER DATABASE "'+database+'" OWNER TO portal;')


def restore_database_args():
    # Full archive: no owner/ACL/trigger or TOC omission. Only the TEST executor
    # changes after globals have created portal with its original attributes.
    return ['pg_restore', '--exit-on-error', '--create', '-U', 'portal', '--dbname=postgres']


class Cell:
    approval_file = APPROVAL_FILE
    request_path = REQUEST_PATH
    request_sha256 = REQUEST_SHA256
    approval_validator = staticmethod(validate_approval)
    export_basis = 'GIT_ARCHIVE_C_N5_PLUS_EXACT_APPROVED_N2_R3_INPUTS'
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
        require(git('rev-parse', 'HEAD') == BASELINE, 'Approved current candidate moved')
        subprocess.run(['git', 'merge-base', '--is-ancestor', N1, BASELINE], cwd=REPO, check=True)
        approval = self.root/self.approval_file
        require(approval.is_file() and not approval.is_symlink(), 'R3 approval must be an exact file')
        grant = json.loads(approval.read_text())
        self.approval_validator(grant)
        require(grant.get('request_path') == self.request_path and digest(self.request_path) == self.request_sha256,
                'Original R3 request changed')
        window_path = Path(grant['window_approval'])
        require(window_path.is_file() and not window_path.is_symlink()
                and digest(window_path) == grant['window_approval_sha256'], 'Window approval changed')
        window = json.loads(window_path.read_text())
        require(window.get('package') == WINDOW_PACKAGE and window.get('status') == 'APPROVED'
                and window.get('deadline_utc') == DEADLINE_UTC and window.get('baseline') == BASELINE
                and window.get('caps') == grant['caps'], 'Window scope/candidate differs')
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
        changed = set(git('diff', '--name-only', BASELINE).splitlines())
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
        entries = git('ls-tree', '-r', BASELINE).splitlines()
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
        self.save(label, {'baseline': BASELINE, 'tracked_files': len(entries), 'mismatches': sorted(set(mismatches))})
        require(not mismatches, 'Exported tracked input changed')

    def export(self):
        source = self.root/'source'
        source.mkdir()
        archive = subprocess.Popen(['git', 'archive', BASELINE], cwd=REPO, stdout=subprocess.PIPE)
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
        self.save('SOURCE_INPUTS.json', {'baseline': BASELINE, 'prerequisite': N1, 'overlays': self.code_hashes,
                  'approval_sha256': digest(self.root/self.approval_file),
                  'export_basis': self.export_basis})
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
            subprocess.run(['git', 'merge-base', '--is-ancestor', commit, BASELINE], cwd=REPO, check=True)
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
            bootstrap = {**item, 'user': SOURCE_BOOTSTRAP} if item is self.source else item
            self.docker(*pg_command(self.root, item['container'], self.network, bootstrap['user'], database),
                        capture_output=True)
            self.wait_for_postgres(bootstrap, database)
            observed = self.inspect('container', item['container'])
            require(observed['State']['Running'] and not observed['State'].get('OOMKilled'), 'Cluster unhealthy')
            if item is self.source:
                self.sql(bootstrap, source_owner_sql(database))
                require(self.sql(item, "SELECT (oid >= 16384 AND rolsuper AND rolcanlogin)::text "
                                 "FROM pg_roles WHERE rolname='portal';") == 'true',
                        'Application owner must not be the pinned bootstrap role')
            item['system_identifier'] = self.sql(item, 'SELECT system_identifier::text FROM pg_control_system();')
        require(self.source['system_identifier'] != self.restored['system_identifier'], 'Not independent physical clusters')
        self.save('CELL.json', {'schema_version': 'anpi.night.cell.v1', 'owner': str(self.root),
                  'phase': 'N2', 'baseline': BASELINE, 'network': self.network, 'source': self.source,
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
            # Globals have already restored portal. Use the original application
            # owner for CREATE EXTENSION members, not the pinned target admin.
            ('source.dump', restore_database_args()),
        ]:
            self.inspect('container', self.restored['container'])
            with (self.root/filename).open('rb') as data:
                self.docker('exec', '-i', self.restored['container'], *args, stdin=data, capture_output=True)
        self.save('FULL_RESTORE.json', {'roles_sha256': digest(self.root/'roles.sql'),
                  'dump_sha256': digest(self.root/'source.dump'), 'toc_exclusions': [],
                  'source_system_identifier': self.source['system_identifier'],
                  'restored_system_identifier': self.restored['system_identifier'], 'data': 'SYNTHETIC_TEST_ONLY'})
        # Retain the owner/dependency topology without normalizing or deleting
        # any category in the existing full structural comparison.
        identities = {}
        for key, item in [('source', self.source), ('restored', self.restored)]:
            identities[key] = json.loads(self.sql(item, """SELECT json_build_object(
                'owner',pg_get_userbyid(c.relowner),'owner_is_initdb',(r.oid=10),
                'explicit_owner_dependencies',(SELECT count(*) FROM pg_shdepend d
                  WHERE d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
                    AND d.classid='pg_class'::regclass AND d.objid=c.oid
                    AND d.refclassid='pg_authid'::regclass AND d.refobjid=r.oid AND d.deptype='o'))
                FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
                WHERE c.oid='public.portal_users'::regclass;""", self.database))
        self.save('RESTORE_OWNER_IDENTITY.json', identities)
        require(identities['source'] == identities['restored'] == {
            'owner': 'portal', 'owner_is_initdb': False, 'explicit_owner_dependencies': 1},
            'Application ownership/dependency topology differs; do not weaken COMPARE')

    def run(self):
        require('/primus-build.slice/' in Path('/proc/self/cgroup').read_text(), 'Required resource launcher missing')
        require(not (self.root/'STARTED.json').exists(), 'Single attempt already started')
        self.check_inputs()
        self.save('STARTED.json', {'at_utc': now(), 'pid': os.getpid(), 'baseline': BASELINE,
                  'approval_sha256': digest(self.root/APPROVAL_FILE), 'package': RECOVERY})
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
            self.tests_pass('history-tests.json', HISTORY_TEST_COUNT)
            restore = vitest+['test/anpi-night-restore-authority.pg.spec.ts']
            self.gate('restore-seed', self.node_command(restore+['--outputFile=/evidence/restore-seed-tests.json'],
                      {**marker, 'ANPI_NIGHT_RESTORE_STAGE': 'SEED'}))
            self.tests_pass('restore-seed-tests.json', RESTORE_TEST_COUNT)
            self.full_restore()
            self.gate('restore-compare', self.node_command(restore+['--outputFile=/evidence/restore-compare-tests.json'],
                      {**marker, 'ANPI_NIGHT_RESTORE_STAGE': 'COMPARE'}))
            self.tests_pass('restore-compare-tests.json', RESTORE_TEST_COUNT)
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
            self.state('TESTS_PASS_COMMIT_PENDING', baseline=BASELINE)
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


class R4Cell(Cell):
    """Two single-use stages; no history/restore rerun or implicit DB admission."""
    approval_file = 'R4_APPROVAL.json'
    request_path = R4_REQUEST
    request_sha256 = R4_REQUEST_SHA256
    export_basis = 'GIT_ARCHIVE_C_N5_PLUS_EXACT_APPROVED_N2_R4_INPUTS'

    def approval_validator(self, grant):
        validate_r4_approval(grant, self.root)

    def read(self, name):
        path = self.root/name
        require(path.is_file() and not path.is_symlink(), 'Missing regular R4 artifact: '+name)
        return json.loads(path.read_text())

    def verify_donor(self):
        donor = R4_DONOR
        require(digest(donor/'delivery_check.py') == R4_DONOR_CHECK_SHA256, 'Frozen proof reader changed')
        spec = importlib.util.spec_from_file_location('r3_proof_reader', donor/'delivery_check.py')
        check = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(check)
        read = lambda name: check.read(donor, name)
        inputs, state = read('SOURCE_INPUTS.json'), read('STATE.json')
        require(inputs['baseline'] == BASELINE and inputs['prerequisite'] == N1
                and inputs['approval_sha256'] == digest(donor/'R3_APPROVAL.json'), 'Donor grant/source differs')
        require(state['status'] == 'STOPPED' and state['automatic_retry'] is False, 'Retain donor failure')
        require(tuple(g['gate'] for g in state['gates']) == check.GATES
                and [g['exit'] for g in state['gates']] == [0, 0, 0, 0, 1], 'Donor gate inventory differs')
        for gate in state['gates']:
            require(gate == read(gate['gate']+'.result.json')
                    and gate['log_sha256'] == digest(donor/(gate['gate']+'.log')), 'Donor log/receipt changed')
        for filename in ('history-tests.json', 'restore-seed-tests.json', 'restore-compare-tests.json'):
            exact_tests(read(filename), 4)
        affected = read('affected-db-tests.json')
        require(affected['numTotalTests'] == 10 and affected['numPassedTests'] == 9
                and affected['numFailedTests'] == 1 and affected['numPendingTests'] == 0
                and affected.get('numTodoTests', 0) == 0, 'Original affected failure missing')
        cases = [a for suite in affected['testResults'] for a in suite['assertionResults']]
        require(confirmed_replica_timeout(cases, (donor/'catalogue-provider-replica.log').read_text()),
                'Donor failure differs')
        manifest = read('CELL.json')
        seed, compare, history = (read(n) for n in ('n2-restore-SEED-result.json',
            'n2-restore-COMPARE-result.json', 'n2-history-result.json'))
        for receipt in (seed, compare, history):
            require(receipt['status'] == 'PASS' and receipt['baseline'] == BASELINE
                    and receipt['owner'] == str(donor) and receipt['manifest_sha256'] == digest(donor/'CELL.json')
                    and receipt['synthetic'] == 'TEST_ONLY' and receipt['vendor_egress'] is False
                    and receipt['native_requests'] == receipt['compute_runs'] == 0, 'Donor domain binding differs')
        require(history['historical_gate'] == 'PASS' and set(history['outcomes']) == set(HISTORY),
                'Donor historical paths incomplete')
        for lineage, pin in HISTORY.items():
            row = history['outcomes'][lineage]
            require(row['commit'] == pin and row['status'] == row['historical_gate'] == 'PASS'
                    and row['retry_idempotent'] is True and row['owned_database_absent'] is True,
                    'Donor historical execution/idempotence differs')
        pre = history['outcomes']['pre_rename']
        require(pre['controlled_sentinel_recovery'] is True and
                pre['reconstruction'] == 'ORIGINAL_GIT_SQL_TEST_HISTORY_NOT_PRODUCTION_BACKUP',
                'Donor reconstruction boundary differs')
        require(seed['stage'] == 'SEED' and compare['stage'] == 'COMPARE'
                and seed['snapshot_sha256'] == compare['snapshot_sha256']
                and compare['migrations_or_seed_in_compare'] == 0, 'Donor restore/source changed')
        check.validate_structures(donor, digest(donor/'CELL.json'), seed, compare)
        restored = read('FULL_RESTORE.json')
        require(restored['toc_exclusions'] == [] and restored['roles_sha256'] == digest(donor/'roles.sql')
                and restored['dump_sha256'] == digest(donor/'source.dump')
                and restored['source_system_identifier'] == manifest['source']['system_identifier']
                and restored['restored_system_identifier'] == manifest['restored']['system_identifier']
                and restored['source_system_identifier'] != restored['restored_system_identifier'], 'Full restore differs')
        require(read('RESTORE_OWNER_IDENTITY.json') == {key: {'owner': 'portal', 'owner_is_initdb': False,
                'explicit_owner_dependencies': 1} for key in ('source', 'restored')}, 'Donor owner topology differs')
        resources, teardown = read('OWNED_RESOURCES.json'), read('TEARDOWN.json')
        require(teardown['status'] == 'NO_ACTION_NEEDED' and teardown['other_resource_mutations'] == 0
                and teardown['resources'] == [{**r, 'absent': True} for r in reversed(resources)], 'Donor C4 incomplete')
        capacity = read('C4_AFTER.json')
        require(capacity['runners'].count('ActiveState=active') == 3
                and 'MemoryMax=8589934592' in capacity['envelope'], 'Donor capacity incomplete')
        changes = []
        allowed = set(N2_SOURCE[2:])
        for entry in git('ls-tree', '-r', BASELINE).splitlines():
            metadata, path = entry.split('\t', 1)
            old, new = donor/'source'/path, self.root/'source'/path
            raw = os.readlink(old).encode() if old.is_symlink() else old.read_bytes()
            if path in inputs['overlays']:
                require(digest(old) == inputs['overlays'][path], 'Donor overlay changed: '+path)
            else:
                require(hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
                        == metadata.split()[-1], 'Donor exported source changed: '+path)
            if old.is_symlink() or new.is_symlink():
                same = old.is_symlink() and new.is_symlink() and os.readlink(old) == os.readlink(new)
            else:
                same = digest(old) == digest(new)
            if not same:
                require(path in allowed, 'Non-runner/tracking input invalidates reuse: '+path)
                changes.append(path)
        donor_deps = tree_inventory(donor/'deps/2/node_modules', True)
        require(donor_deps == tree_inventory(self.root/'deps/2/node_modules', True)
                == tree_inventory(Path('/tmp/anpi-night-n1-kme8WR6t/deps/2/node_modules'), True),
                'Complete dependency bytes/modes/links differ')
        self.deps_sha = inventory_digest(donor_deps)
        filenames = ('SOURCE_INPUTS.json', 'R3_APPROVAL.json', 'STATE.json', 'CELL.json',
            'history-tests.json', 'restore-seed-tests.json', 'restore-compare-tests.json', 'affected-db-tests.json',
            'n2-history-result.json', 'n2-restore-SEED-result.json', 'n2-restore-COMPARE-result.json',
            'n2-restore-COMPARE-structures.json', 'n2-restore-COMPARE-equivalence.json',
            'FULL_RESTORE.json', 'RESTORE_OWNER_IDENTITY.json', 'TEARDOWN.json', 'C4_AFTER.json')
        return {'status': 'DONOR_POSITIVE_GATES_VERIFIED_ORIGINAL_FAILURE_RETAINED', 'owner': str(donor),
                'baseline': BASELINE, 'sha256': {p: digest(donor/p) for p in filenames},
                'source_deltas': changes, 'tracked_file_count': len(git('ls-tree', '-r', BASELINE).splitlines()),
                'dependency_tree_sha256': self.deps_sha, 'affected_case_names': sorted(a['fullName'] for a in cases),
                'reused': ['strict-backend-types', 'history4', 'restore-seed4', 'restore-compare4'],
                'not_reused': 'affected9PASS1FAIL', 'raw_snapshot_equality': compare['raw_snapshot_equality'],
                'acceptance_rule': compare['acceptance_rule']}

    def node_command(self, args, extra_env=None, memory='4g', heap_mb=3072, offline=False, build=False):
        command = super().node_command(args, extra_env, memory, heap_mb)
        command[command.index('--network')+1] = 'none' if offline else self.network
        for mount in (str(self.root/'source')+':/repo',
                      str(self.root/'deps/2/node_modules')+':/repo/apps/control-api/node_modules'):
            command[command.index(mount)] = mount+':ro'
        insertion = command.index('-e')
        extra = ['-v', str(self.root/'dist')+':/repo/apps/control-api/dist'+('' if build else ':ro')]
        # /evidence is writable for results, not an alternate write path to inputs.
        extra += ['-v', str(self.root/'source')+':/evidence/source:ro',
                  '-v', str(self.root/'deps')+':/evidence/deps:ro',
                  '-v', str(self.root/'dist')+':/evidence/dist'+('' if build else ':ro')]
        for name in sorted(DEPENDENCY_CACHES):
            extra += ['--tmpfs', '/repo/apps/control-api/node_modules/'+name+':rw,exec,uid=1000,gid=1000,size=64m']
        command[insertion:insertion] = extra
        return command

    def check_frozen(self):
        inputs = self.read('SOURCE_INPUTS.json')
        self.code_hashes = inputs['overlays']
        require(inputs['approval_sha256'] == digest(self.root/self.approval_file), 'R4 grant changed')
        self.check_inputs()
        self.verify_export('EXPORT_R4_CURRENT.json')
        donor = self.verify_donor()
        require(donor == self.read('DONOR_REVIEW.json'), 'Donor/input/dependency review changed')
        return donor

    def check_compiled(self):
        output = self.read('FRESH_DIST.json')
        actual = tree_inventory(self.root/'dist')
        require(actual and output['files'] == actual and output['sha256'] == inventory_digest(actual),
                'Fresh compiled output changed')
        require(output['node_image'] == NODE and output['compiler'] == 'tsconfig.build.json'
                and output['fresh_empty_before_build'] is True, 'Compiled output binding differs')
        for path in COMPILED_FIXTURES:
            require((self.root/'dist/ai-native'/path).is_file(), 'Required fixture module missing: '+path)

    def check_diagnostic(self):
        for name in ('build-runtime', 'fixture-smoke'):
            row = self.read(name+'.result.json')
            command = row['command']
            require(row['gate'] == name and row['exit'] == 0
                    and row['log_sha256'] == digest(self.root/(name+'.log')),
                    'Diagnostic result/log failed or changed')
            require(command[command.index('--network')+1] == 'none' and NODE in command,
                    'Diagnostic image/egress differs')
            expected = (['./node_modules/.bin/tsc', '-p', 'tsconfig.build.json'] if name == 'build-runtime'
                        else ['node', '/evidence/fixture-smoke.cjs'])
            require(command[-len(expected):] == expected, 'Diagnostic entrypoint differs')
        smoke = json.loads((self.root/'fixture-smoke.log').read_text())
        require(smoke['status'] == 'READY_CLOSED_EXIT0' and smoke['exit'] == 0
                and smoke['actions'] == ['init', 'close'] and smoke['stderr'] == ''
                and type(smoke['pid']) is int and smoke['pid'] > 0
                and smoke['resolved'] == list(COMPILED_FIXTURES), 'Fixture protocol incomplete')

    def diagnostic(self):
        self.export()
        self.verify_export('EXPORT_BEFORE.json')
        self.save('DONOR_REVIEW.json', self.verify_donor())
        dist = self.root/'dist'
        require(not dist.exists() and not (self.root/'source/apps/control-api/dist').exists(), 'Stale dist refused')
        dist.mkdir()
        targets = empty_mountpoints(self.root, create=True)
        self.save('MOUNTPOINTS.json', {'targets': targets, 'empty': True,
            'source_and_dependency_bytes_changed': False, 'approval_sha256': digest(self.root/self.approval_file)})
        empty_mountpoints(self.root)
        self.save('BUILD_STARTED.json', {'at_utc': now(), 'baseline': BASELINE,
            'approval_sha256': digest(self.root/self.approval_file)})
        self.gate('build-runtime', self.node_command(['./node_modules/.bin/tsc', '-p', 'tsconfig.build.json'],
                  memory='6g', heap_mb=5120, offline=True, build=True))
        outputs = tree_inventory(dist)
        self.save('FRESH_DIST.json', {'files': outputs, 'sha256': inventory_digest(outputs),
                  'fresh_empty_before_build': True, 'compiler': 'tsconfig.build.json', 'node_image': NODE})
        self.check_compiled()
        smoke = self.root/'fixture-smoke.cjs'
        require(smoke.is_file() and digest(smoke) == self.read('R4_APPROVAL.json')['smoke_sha256'],
                'Reviewed fixture smoke missing/changed')
        empty_mountpoints(self.root)
        self.save('SMOKE_STARTED.json', {'at_utc': now(), 'baseline': BASELINE,
            'approval_sha256': digest(self.root/self.approval_file)})
        self.gate('fixture-smoke', self.node_command(['node', '/evidence/fixture-smoke.cjs'], offline=True))
        self.check_diagnostic()
        self.check_frozen()
        self.check_compiled()

    def start_affected(self):
        self.add('network', self.network)
        self.docker('network', 'create', '--internal', '--label', LABEL+'='+str(self.root),
                    self.network, capture_output=True)
        self.inspect('network', self.network)
        self.database += '_catalogue'
        self.source.update(database=self.database,
            url=f"postgres://portal:{TEST_PASSWORD}@{self.source['container']}:5432/{self.database}")
        validate_url(self.source['url'], self.source['container'], self.database)
        item = self.source
        self.add('container', item['container'])
        self.docker(*pg_command(self.root, item['container'], self.network, SOURCE_BOOTSTRAP, self.database),
                    capture_output=True)
        bootstrap = {**item, 'user': SOURCE_BOOTSTRAP}
        self.wait_for_postgres(bootstrap, self.database)
        self.sql(bootstrap, source_owner_sql(self.database))
        require(self.sql(item, "SELECT (oid >= 16384 AND rolsuper AND rolcanlogin)::text "
                         "FROM pg_roles WHERE rolname='portal';") == 'true', 'Application owner bootstrap drift')
        item['system_identifier'] = self.sql(item, 'SELECT system_identifier::text FROM pg_control_system();')
        self.save('CELL_R4.json', {'schema_version': 'anpi.night.r4.affected-cell.v1',
            'owner': str(self.root), 'baseline': BASELINE, 'source': self.source,
            'network': self.network, 'disposable': True, 'public_ports': False, 'vendor_egress': False})

    def affected(self):
        donor = self.check_frozen()
        self.check_compiled()
        self.check_diagnostic()
        review = self.read('DIAGNOSTIC_REVIEW.json')
        require(review['status'] == 'PRIMARY_DIAGNOSTIC_REVIEW_PASS' and review['baseline'] == BASELINE
                and review['sha256'] == {p: digest(self.root/p) for p in ('SOURCE_INPUTS.json',
                    'DONOR_REVIEW.json', 'FRESH_DIST.json', 'build-runtime.result.json',
                    'fixture-smoke.result.json', 'DIAGNOSTIC_TEARDOWN.json', 'DIAGNOSTIC_C4.json')},
                'Primary diagnostic review missing/stale')
        require(self.read('DIAGNOSTIC_TEARDOWN.json')['status'] == 'NO_ACTION_NEEDED', 'Diagnostic C4 incomplete')
        empty_mountpoints(self.root)
        self.start_affected()
        vitest = ['./node_modules/.bin/vitest', 'run', '--maxWorkers=1', '--reporter=default', '--reporter=json']
        self.gate('catalogue-provider-replica', self.node_command(vitest+[
            'test/research-run-library-alpha-catalogue.pg.spec.ts', 'test/ai-native-provider.db.spec.ts',
            'test/anpi-p6-replica.db.spec.ts', 'test/ai-native-a4d-worker-fence.db.spec.ts',
            '--outputFile=/evidence/affected-db-tests.json'], {'TEST_DATABASE_URL': self.source['url']}))
        exact_tests(self.read('affected-db-tests.json'), 10, donor['affected_case_names'])
        self.check_frozen()
        self.check_compiled()
        self.verify_export('EXPORT_AFTER.json')

    def run_stage(self, stage):
        require('/primus-build.slice/' in Path('/proc/self/cgroup').read_text(), 'Required launcher missing')
        require(stage in ('diagnostic', 'affected'), 'Unknown R4 stage')
        self.check_inputs()
        marker = 'STARTED.json' if stage == 'diagnostic' else 'AFFECTED_STARTED.json'
        require(not (self.root/marker).exists(), 'Single R4 stage consumed; no retry')
        if stage == 'affected':
            require(self.read('STATE.json')['status'] == 'DIAGNOSTIC_PASS', 'Diagnostic must pass first')
        self.save(marker, {'at_utc': now(), 'pid': os.getpid(), 'baseline': BASELINE,
            'approval_sha256': digest(self.root/self.approval_file), 'stage': stage, 'package': R4_RECOVERY})
        passed = False
        try:
            self.snapshot('C4_BEFORE.json')
            self.diagnostic() if stage == 'diagnostic' else self.affected()
            passed = True
        except BaseException as exc:
            self.state('STOPPED', stage=stage, error_type=type(exc).__name__, error=str(exc), automatic_retry=False)
            raise
        finally:
            self.teardown()
            if stage == 'diagnostic':
                self.save('DIAGNOSTIC_TEARDOWN.json', self.read('TEARDOWN.json'))
                self.save('DIAGNOSTIC_C4.json', self.read('C4_AFTER.json'))
                self.save('DIAGNOSTIC_OWNED_RESOURCES.json', self.resources)
        if passed:
            self.state('DIAGNOSTIC_PASS' if stage == 'diagnostic' else 'R4_AFFECTED_PASS_COMPOSITE_PENDING',
                       baseline=BASELINE, stage=stage)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=['N2'])
    parser.add_argument('--evidence', required=True)
    parser.add_argument('--r4-stage', choices=('diagnostic', 'affected'))
    options = parser.parse_args()
    if options.r4_stage:
        R4Cell(options.evidence).run_stage(options.r4_stage)
    else:
        Cell(options.evidence).run()
