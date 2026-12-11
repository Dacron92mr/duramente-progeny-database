"""Run the Mac scheduler entry point against a disposable Git remote, without network."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parents[1]
WEEKLY = """
import argparse, json, os, sys, time
from datetime import datetime, timezone
from pathlib import Path
p = argparse.ArgumentParser()
p.add_argument('--mode', choices=['incremental'], required=True)
p.add_argument('--source', choices=['netkeiba'], required=True)
p.add_argument('--apply', action='store_true', required=True)
p.add_argument('--report', type=Path, required=True)
args = p.parse_args()
calls = Path(os.environ['TEST_CALLS'])
with calls.open('a') as f: f.write('fetch\\n')
if os.getenv('TEST_WAIT'):
    deadline = time.monotonic() + 10
    while not Path(os.environ['TEST_WAIT']).exists() and time.monotonic() < deadline:
        time.sleep(.03)
ok = os.getenv('TEST_FAIL') is None
args.report.write_text(json.dumps({
    'finished_at': datetime.now(timezone.utc).isoformat(), 'batch_acceptable': ok,
    'applied': ok, 'changed_horses': [47] if ok else [], 'checked_horses': 1,
    'netkeiba_ok': int(ok), 'horse_checks': [{'horse_id': 47}],
    'errors': [] if ok else [{'source':'netkeiba','reason':'identity mismatch'}],
}))
Path('data/races.json').write_text('verified' if ok else 'uncommittable partial data')
sys.exit(0 if ok else 1)
"""


class LocalRaceSyncTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.repo = self.root / 'main checkout'
        self.repo.mkdir()
        self.remote = self.root / 'remote.git'
        self.git('init', '--bare', str(self.remote))
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'Test')
        self.git('config', 'user.email', 'test@example.org')
        self.git('remote', 'add', 'origin', str(self.remote))
        (self.repo / 'scripts').mkdir()
        for name in ('local_race_sync.sh', 'sync_meta.py'):
            shutil.copy(SCRIPTS / name, self.repo / 'scripts' / name)
        (self.repo / 'scripts/weekly_sync.py').write_text(WEEKLY)
        (self.repo / '.github/sync').mkdir(parents=True)
        (self.repo / '.github/sync/race_refresh.json').write_text('{}')
        (self.repo / 'data').mkdir()
        (self.repo / 'data/races.json').write_text('previous')
        (self.repo / 'data/sync_meta.json').write_text(json.dumps({
            'consecutive_blocked': 8, 'checked_horses': 48, 'updated_horses': 8,
            'last_success_at': '2026-12-08T00:00:00Z',
        }))
        self.git('add', '.')
        self.git('commit', '-qm', 'Fixture')
        self.git('push', 'origin', 'main')
        self.base = self.git('rev-parse', 'HEAD')
        self.calls = self.root / 'calls'
        self.logs = self.root / 'logs'

    def git(self, *args, cwd=None):
        return subprocess.run(['git', *args], cwd=cwd or self.repo, text=True, check=True,
                              capture_output=True).stdout.strip()

    def start(self, **overrides):
        env = dict(os.environ, DURAMENTE_PYTHON=sys.executable, DURAMENTE_LOG_DIR=str(self.logs),
                   TEST_CALLS=str(self.calls), **overrides)
        return subprocess.Popen([str(self.repo / 'scripts/local_race_sync.sh')], cwd=self.root, env=env)

    def published(self, path):
        return self.git('--git-dir', str(self.remote), 'show', 'main:' + path)

    def test_publishes_and_fast_forwards_clean_main(self):
        self.assertEqual(self.start().wait(timeout=20), 0)
        self.assertEqual(self.published('data/races.json'), 'verified')
        meta = json.loads(self.published('data/sync_meta.json'))
        self.assertEqual((meta['last_attempt_status'], meta['consecutive_blocked']), ('success', 0))
        self.assertEqual((meta['checked_horses'], meta['updated_horses']), (1, 1))
        self.assertEqual((meta['last_attempt_event'], meta['run_url']), ('local', ''))
        self.assertEqual(self.git('rev-parse', 'HEAD'), self.git('rev-parse', 'origin/main'))
        self.assertEqual(self.git('status', '--porcelain'), '')
        reports = list(self.logs.glob('duramente-race-sync/*/sync-report-1.json'))
        self.assertEqual(len(reports), 1)

    def test_dirty_off_main_and_unpublished_commits_stop_before_fetching_horses(self):
        note = self.repo / 'user draft'
        note.write_text('user work')
        self.assertNotEqual(self.start().wait(timeout=20), 0)
        self.assertEqual(note.read_text(), 'user work')
        note.unlink()
        self.git('switch', '-qc', 'user-branch')
        self.assertNotEqual(self.start().wait(timeout=20), 0)
        self.git('switch', '-q', 'main')
        self.git('commit', '--allow-empty', '-qm', 'Unpublished work')
        self.assertNotEqual(self.start().wait(timeout=20), 0)
        self.assertFalse(self.calls.exists())
        self.assertEqual(self.git('--git-dir', str(self.remote), 'rev-parse', 'main'), self.base)

    def test_offline_or_rejected_push_preserves_checkout(self):
        self.git('remote', 'set-url', 'origin', str(self.root / 'offline.git'))
        self.assertNotEqual(self.start().wait(timeout=20), 0)
        self.assertFalse(self.calls.exists())
        self.git('remote', 'set-url', 'origin', str(self.remote))
        hook = self.remote / 'hooks/pre-receive'
        hook.write_text('#!/bin/sh\nexit 1\n')
        hook.chmod(0o755)
        self.assertNotEqual(self.start().wait(timeout=20), 0)
        self.assertEqual(self.git('rev-parse', 'HEAD'), self.base)
        self.assertEqual(self.git('status', '--porcelain'), '')
        self.assertEqual(self.published('data/races.json'), 'previous')

    def test_failed_validation_publishes_only_status(self):
        self.assertNotEqual(self.start(TEST_FAIL='1').wait(timeout=20), 0)
        self.assertEqual(self.published('data/races.json'), 'previous')
        meta = json.loads(self.published('data/sync_meta.json'))
        self.assertEqual((meta['last_attempt_status'], meta['consecutive_blocked']), ('failed', 8))
        self.assertEqual(self.git('status', '--porcelain'), '')

    def paused_fetch(self):
        release = self.root / 'resume'
        process = self.start(TEST_WAIT=str(release))
        deadline = time.monotonic() + 10
        while not self.calls.exists() and process.poll() is None and time.monotonic() < deadline:
            time.sleep(.03)
        self.assertTrue(self.calls.exists())
        return process, release

    def test_user_edits_during_sync_and_overlapping_job_are_preserved(self):
        process, release = self.paused_fetch()
        try:
            self.assertNotEqual(self.start().wait(timeout=10), 0)
            (self.repo / 'data/races.json').write_text('my draft')
        finally:
            release.touch()
            status = process.wait(timeout=20)
        self.assertNotEqual(status, 0)
        self.assertEqual(self.published('data/races.json'), 'previous')
        self.assertEqual((self.repo / 'data/races.json').read_text(), 'my draft')
        self.assertEqual(self.calls.read_text().splitlines(), ['fetch'])

    def test_cloud_news_push_restarts_validation_on_new_main(self):
        other = self.root / 'cloud'
        self.git('clone', '-qb', 'main', str(self.remote), str(other))
        process, release = self.paused_fetch()
        try:
            (other / 'data/news.json').write_text('cloud news')
            self.git('add', 'data/news.json', cwd=other)
            self.git('-c', 'user.name=Cloud', '-c', 'user.email=cloud@example.org',
                     'commit', '-qm', 'News update', cwd=other)
            self.git('push', 'origin', 'main', cwd=other)
        finally:
            release.touch()
            status = process.wait(timeout=20)
        self.assertEqual(status, 0)
        self.assertEqual(self.calls.read_text().splitlines(), ['fetch', 'fetch'])
        self.assertEqual(self.published('data/news.json'), 'cloud news')
        self.assertEqual(self.published('data/races.json'), 'verified')
