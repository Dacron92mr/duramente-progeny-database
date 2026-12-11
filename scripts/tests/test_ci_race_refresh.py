"""Exercise the Actions shell, status writer and Git publication against a local remote."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parents[1]
BLOCK_ERROR = {'source': 'netkeiba', 'kind': 'access_blocked', 'horse_id': 208,
               'reason': 'db.netkeiba.com: HTTP 429'}


class CloudTriggerTests(unittest.TestCase):
    def test_race_sync_runs_only_on_dispatch_and_news_keeps_a_schedule(self):
        workflows = SCRIPTS.parent / '.github/workflows'
        def triggers(filename):
            workflow = (workflows / filename).read_text()
            block = re.search(r'^on:\n((?:[ \t].*\n)+)', workflow, re.M)
            self.assertIsNotNone(block)
            return set(re.findall(r'^  ([\w-]+):', block[1], re.M))

        self.assertEqual(triggers('weekly-data-sync.yml'), {'workflow_dispatch'})
        self.assertIn('schedule', triggers('horse-news.yml'))


class ScheduledPublicationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.remote = self.root / 'origin.git'
        self.repo = self.root / 'runner'
        self.repo.mkdir()
        self.git('init', '--bare', str(self.remote))
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'Test')
        self.git('config', 'user.email', 'test@example.com')
        self.git('remote', 'add', 'origin', str(self.remote))
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        (self.bin / 'python').symlink_to(sys.executable)
        (self.repo / 'scripts').mkdir()
        for name in ('ci_race_refresh.sh', 'sync_meta.py', 'sync_plan.py'):
            shutil.copy(SCRIPTS / name, self.repo / 'scripts' / name)
        # Only the external fetch is replaced. The caller must publish and classify its real report.
        (self.repo / 'scripts/weekly_sync.py').write_text(
            'import os, sys\nfrom pathlib import Path\n'
            'Path(sys.argv[sys.argv.index("--report")+1]).write_text(os.environ["TEST_REPORT"])\n'
            'raise SystemExit(int(os.environ["TEST_FETCH_EXIT"]))\n')
        self.now = datetime.now(timezone.utc)
        self.success = (self.now - timedelta(hours=10)).isoformat()
        for file, data in {
            'data/sync_meta.json': {'last_success_at': self.success, 'last_success_url': 'run/old',
                                    'checked_horses': 48, 'updated_horses': 8},
            'data/horses.json': [{'id': 208, 'netkeiba_id': '2020101234'}],
            'data/horse_news.json': {'events': []}, 'data/post_racing_careers.json': {'horses': {}},
            '.github/sync/race_refresh.json': {'version': 1, 'horses': {}},
        }.items():
            path = self.repo / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data))
        self.git('add', '.')
        self.git('commit', '-qm', 'Existing catalogue')
        self.git('push', 'origin', 'HEAD:main')
        self.base = self.git('rev-parse', 'HEAD')
        self.run_id = 0

    def git(self, *args):
        result = subprocess.run(['git', *args], cwd=self.repo, check=True, capture_output=True, text=True)
        return result.stdout.strip()

    def published_meta(self):
        return json.loads(self.git('--git-dir', str(self.remote), 'show', 'main:data/sync_meta.json'))

    def attempt(self, *, event='schedule', apply=True, code=75, error=BLOCK_ERROR):
        self.run_id += 1
        # A distinct runner temp per job, just like Actions.
        runner = self.root / str(self.run_id)
        runner.mkdir()
        finished = self.now - timedelta(minutes=10) + timedelta(seconds=self.run_id)
        blocked = error.get('kind') == 'access_blocked'
        report = {
            'finished_at': finished.isoformat(), 'batch_acceptable': False, 'applied': False,
            'access_blocked': blocked, 'access_block_reason': error['reason'] if blocked else '',
            'changed_horses': [], 'errors': [error], 'horse_checks': [dict(error, error=error['reason'])],
            'plan': {'mode': 'incremental', 'as_of': finished.date().isoformat(), 'hot': 1,
                     'cold': 0, 'selected': [{'horse_id': 208}]},
        }
        env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ['PATH'],
                   RUNNER_TEMP=str(runner), GITHUB_OUTPUT=str(runner / 'output'),
                   GITHUB_SERVER_URL='https://github.com', GITHUB_REPOSITORY='test/catalogue',
                   GITHUB_EVENT_NAME=event, GITHUB_RUN_ID=str(self.run_id), SYNC_MODE='incremental',
                   SYNC_LIMIT='48', SYNC_HORSE_ID='', APPLY_UPDATES=str(apply).lower(),
                   TEST_REPORT=json.dumps(report), TEST_FETCH_EXIT=str(code))
        return subprocess.run(['bash', 'scripts/ci_race_refresh.sh'], cwd=self.repo, env=env,
                              capture_output=True, text=True, timeout=30)

    def test_first_two_warn_third_fails_and_only_metadata_is_published(self):
        for count in range(1, 4):
            with self.subTest(count=count):
                result = self.attempt()
                self.assertEqual(result.returncode, 0 if count < 3 else 75, result.stderr)
                self.assertEqual('::warning::' in result.stdout, count < 3)
                meta = self.published_meta()
                self.assertEqual(meta['consecutive_blocked'], count)
                self.assertEqual(meta['last_attempt_status'], 'access_blocked')
                self.assertEqual((meta['last_success_at'], meta['checked_horses'], meta['updated_horses']),
                                 (self.success, 48, 8))
                self.assertEqual(self.git('diff', '--name-only', self.base, 'origin/main'), 'data/sync_meta.json')
                self.assertIn('changed=true', (self.root / str(count) / 'output').read_text())

    def test_stale_success_fails_on_first_block(self):
        meta = self.published_meta()
        meta['last_success_at'] = (self.now - timedelta(hours=49)).isoformat()
        (self.repo / 'data/sync_meta.json').write_text(json.dumps(meta))
        self.git('commit', '-qam', 'Older successful sync')
        self.git('push', 'origin', 'HEAD:main')
        result = self.attempt()
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('::warning::', result.stdout)
        self.assertEqual(self.published_meta()['consecutive_blocked'], 1)

    def test_manual_and_unexpected_failure_codes_are_never_softened(self):
        manual = self.attempt(event='workflow_dispatch', apply=False)
        self.assertEqual(manual.returncode, 75)
        self.assertEqual(self.git('rev-parse', 'origin/main'), self.base)
        for opts in ({'event': 'workflow_dispatch'}, {'code': 1}):
            result = self.attempt(**opts)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn('::warning::', result.stdout)

    def test_identity_error_is_immediately_red(self):
        result = self.attempt(code=1, error={'source': 'netkeiba', 'reason': 'identity mismatch', 'horse_id': 208})
        self.assertEqual(result.returncode, 1)
        self.assertNotIn('::warning::', result.stdout)
        self.assertEqual(self.published_meta()['last_attempt_status'], 'failed')

    def test_rejected_metadata_push_is_a_publication_failure(self):
        hook = self.remote / 'hooks/pre-receive'
        hook.write_text('#!/bin/sh\nexit 1\n')
        hook.chmod(0o755)
        result = self.attempt()
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('::warning::', result.stdout)
        self.assertEqual(self.git('--git-dir', str(self.remote), 'rev-parse', 'main'), self.base)
