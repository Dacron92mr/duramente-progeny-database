"""Exercise the installer using a temporary home and an offline launchctl stand-in."""
import os
import plistlib
import shutil
import subprocess
import tempfile
import unittest
import venv
from pathlib import Path


INSTALLER = Path(__file__).resolve().parents[1] / 'install_local_sync_launchd.sh'
LABEL = 'com.duramente.race-sync'


class LocalLaunchAgentTests(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        root = Path(sandbox.name)
        self.repo = root / 'Data & Pages'
        scripts = self.repo / 'scripts'
        scripts.mkdir(parents=True)
        shutil.copy2(INSTALLER, scripts)
        (scripts / 'local_race_sync.sh').write_text('exit 0\n')
        subprocess.run(['git', 'init', '-q', '-b', 'main'], cwd=self.repo, check=True)
        self.home = root / 'User home'
        self.plist = self.home / 'Library' / 'LaunchAgents' / f'{LABEL}.plist'

        env_dir = root / 'sync python'
        venv.EnvBuilder(with_pip=False).create(env_dir)
        self.python = env_dir / 'bin' / 'python'
        packages = Path(subprocess.check_output(
            [self.python, '-c', 'import sysconfig; print(sysconfig.get_path("purelib"))'], text=True).strip())
        (packages / 'pdfminer').mkdir()
        (packages / 'pdfminer' / 'high_level.py').write_text('def extract_text(): pass\n')
        self.tools = root / 'tools'
        self.tools.mkdir()
        launchctl = self.tools / 'launchctl'
        launchctl.write_text('''#!/bin/sh
set -eu
cd "$TEST_LAUNCH_DOMAIN"
echo "$1" >> calls
case "$1" in
  print) case "$2" in gui/*/*) test -f loaded ;; gui/*) exit 0 ;; *) exit 2 ;; esac ;;
  enable) ;;
  bootstrap)
    test -f "$3"
    if test -f fail-next; then rm fail-next; exit 5; fi
    touch loaded ;;
  bootout) rm loaded ;;
  *) exit 2 ;;
esac
''')
        launchctl.chmod(0o755)
        self.env = {**os.environ, 'HOME': str(self.home), 'DURAMENTE_PYTHON': str(self.python),
                    'PATH': f"{self.tools}:{os.environ['PATH']}", 'TEST_LAUNCH_DOMAIN': str(self.tools)}

    def run_installer(self, *args, check=True):
        return subprocess.run(['bash', 'scripts/install_local_sync_launchd.sh', *args], cwd=self.repo,
                              env=self.env, check=check, capture_output=True, text=True)

    def test_calendar_paths_reinstall_and_uninstall(self):
        self.run_installer()
        job = plistlib.loads(self.plist.read_bytes())
        self.assertEqual(job['Label'], LABEL)
        self.assertEqual(job['StartCalendarInterval'], [
            {'Weekday': 0, 'Hour': 11, 'Minute': 0},
            {'Weekday': 1, 'Hour': 11, 'Minute': 0}, {'Weekday': 4, 'Hour': 11, 'Minute': 0}])
        self.assertNotIn('RunAtLoad', job)
        self.assertEqual(Path(job['WorkingDirectory']), self.repo.resolve())
        self.assertEqual(job['ProgramArguments'], ['/bin/bash', str(self.repo.resolve() / 'scripts/local_race_sync.sh')])
        self.assertEqual(Path(job['EnvironmentVariables']['DURAMENTE_PYTHON']), self.python)
        self.assertEqual(job['StandardOutPath'], job['StandardErrorPath'])
        log = self.home / 'Library' / 'Logs' / 'duramente-race-sync.log'
        self.assertEqual(Path(job['StandardErrorPath']), log)
        self.run_installer()
        calls = (self.tools / 'calls').read_text().splitlines()
        self.assertEqual(calls.count('bootstrap'), 1)
        self.assertNotIn('bootout', calls)
        self.run_installer('--uninstall')
        self.run_installer('--uninstall')
        self.assertFalse(self.plist.exists())
        self.assertFalse((self.tools / 'loaded').exists())
        self.assertTrue(log.exists())

    def test_failed_reconfiguration_restores_previous_agent(self):
        self.run_installer()
        old = plistlib.loads(self.plist.read_bytes())
        old['WorkingDirectory'] = '/previous checkout'
        self.plist.write_bytes(plistlib.dumps(old))
        (self.tools / 'fail-next').touch()
        self.assertNotEqual(self.run_installer(check=False).returncode, 0)
        self.assertEqual(plistlib.loads(self.plist.read_bytes()), old)
        self.assertTrue((self.tools / 'loaded').exists())
