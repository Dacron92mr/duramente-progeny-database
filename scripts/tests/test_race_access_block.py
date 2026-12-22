"""Exercise the real race batch and HTTP client with offline upstream responses."""
import io
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from contextlib import ExitStack, redirect_stdout
from email.message import Message
from http.client import IncompleteRead
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from weekly_sync import catalogue_snapshot, refresh
from sync_sources import SourceAccessChallenge, parse_dynamic_races


class Response(io.BytesIO):
    def __init__(self, url, body):
        super().__init__(body if isinstance(body, bytes) else body.encode())
        self.url = url
        self.headers = Message()
        self.headers['Content-Type'] = 'text/html; charset=UTF-8'


ALLOW = 'User-agent: *\nDisallow:\n'
PROFILE = ('<title>馬1 | 競走馬</title><table summary="プロフィール">'
           '<tr><th>通算成績</th><td>0戦0勝</td></tr>'
           '<tr><th>獲得賞金</th><td>10万円</td></tr></table>')


class AccessBlockedBatchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.data = self.root / 'data'
        (self.data / 'horses').mkdir(parents=True)
        horses = [{'id': i, 'name': f'馬{i}', 'netkeiba_id': str(i)} for i in (1, 2)]
        for horse in horses:
            (self.data / 'horses' / f"{horse['id']}.json").write_text(json.dumps({'horse':horse, 'races':[]}))
        (self.data / 'horses.json').write_text(json.dumps(horses))
        (self.data / 'horse_news.json').write_text('{"events":[]}')
        (self.data / 'post_racing_careers.json').write_text('{"horses":{}}')
        self.ledger = self.root / '.github/sync/race_refresh.json'
        self.ledger.parent.mkdir(parents=True)
        self.ledger.write_text('{"version":1,"horses":{}}\n')
        self.args = Namespace(root=self.root, report=self.root / 'report.json', mode='incremental',
                              apply=True, source='netkeiba', horse_id=None, limit=2, jbis_limit=0)
        self.catalogue = catalogue_snapshot(self.root)

    def batch(self, pages, *, discovery_status='ok'):
        responses = iter(pages)
        def fetch(request, **kwargs):
            entry = next(responses)
            if isinstance(entry, Exception):
                raise entry
            if isinstance(entry, int):
                raise HTTPError(request.full_url, entry, '', {}, None)
            return Response(request.full_url, entry)
        discovery = ([], [{'name':'JRA results', 'status':discovery_status}])
        with (patch('weekly_sync.discover', return_value=discovery),
              patch('weekly_sync.urlopen', side_effect=fetch) as requests,
              patch('weekly_sync.time.sleep'),
              redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as stopped):
            refresh(self.args)
        self.assertEqual(requests.call_count, len(pages))
        self.assertEqual(self.catalogue, catalogue_snapshot(self.root))
        report = json.loads(self.args.report.read_text())
        if report['access_blocked']:
            self.assertEqual(stopped.exception.code, 75)
        else:
            self.assertNotIn(stopped.exception.code, (0, 75))
        self.assertFalse(report['applied'])
        self.assertFalse(report['batch_acceptable'])
        return report

    def test_first_horse_remains_due_even_on_repeated_robots_http_blocks(self):
        original = self.ledger.read_bytes()
        for code in (401, 403, 429):
            with self.subTest(code=code):
                report = self.batch([code])
                self.assertTrue(report['access_blocked'])
                self.assertIn(f'HTTP {code}', report['access_block_reason'])
                self.assertIn('robots.txt', report['access_block_reason'])
                self.assertEqual(report['errors'], [{'source':'netkeiba', 'horse_id':1,
                                  'reason':report['access_block_reason'], 'kind':'access_blocked'}])
                self.assertEqual(self.ledger.read_bytes(), original)

    def test_block_discards_validated_partial_changes(self):
        original = self.ledger.read_bytes()
        report = self.batch([ALLOW, PROFILE, 429])
        self.assertTrue(report['access_blocked'])
        self.assertEqual(report['netkeiba_ok'], 1)
        self.assertEqual(report['changed_horses'], [])
        self.assertEqual(report['prize_coverage_before'], report['prize_coverage_after'])
        self.assertEqual(self.ledger.read_bytes(), original)

    def test_challenge_is_recognized_without_horse_title_or_json(self):
        challenge = '<html><title>アクセス制限</title></html>'
        for pages in ([challenge], [ALLOW, challenge]):
            with self.subTest(pages=pages):
                report = self.batch(pages)
                self.assertTrue(report['access_blocked'])
                self.assertEqual(report['errors'][0]['kind'], 'access_blocked')
                self.assertIn('アクセス制限', report['access_block_reason'])
        with self.assertRaises(SourceAccessChallenge):
            parse_dynamic_races(challenge, {'name':'馬1'})

    def test_robots_policy_or_unavailability_is_fatal_without_horse_cooldown(self):
        for response in (503, TimeoutError('timed out'), IncompleteRead(b'partial'), b'\xff',
                         'User-agent: *\nDisallow: /', '<html>Maintenance</html>'):
            with self.subTest(response=response):
                report = self.batch([response])
                self.assertFalse(report['access_blocked'])
                self.assertEqual(report['errors'][0]['kind'], 'source_stopped')
                self.assertEqual(json.loads(self.ledger.read_text())['horses'], {})

    def test_wrong_identity_then_block_is_fatal_and_marks_only_the_wrong_record(self):
        report = self.batch([ALLOW, PROFILE.replace('馬1', '別の馬'), 429])
        self.assertFalse(report['access_blocked'])
        self.assertIn('identity', report['errors'][0]['reason'])
        rows = json.loads(self.ledger.read_text())['horses']
        self.assertIn('failed_at', rows['1'])
        self.assertNotIn('2', rows)

    def test_help_links_do_not_hide_identity_errors(self):
        page = (PROFILE.replace('馬1', '別の馬') +
                '<a href="/help/captcha">アクセス制限</a><script src="/ad/captcha.js"></script>')
        self.args.limit = 1
        report = self.batch([ALLOW, page])
        self.assertFalse(report['access_blocked'])
        self.assertIn('identity', report['errors'][0]['reason'])

    def test_explicit_challenge_forms_and_widgets_are_identified(self):
        for page, label in (('<form action="/captcha/verify">', 'CAPTCHA'),
                            ('<div id="cf-chl-widget"></div>', 'Cloudflare'),
                            ('<title>Too Many Requests</title>', 'Too Many Requests')):
            with self.subTest(page=page):
                report = self.batch([ALLOW, page])
                self.assertTrue(report['access_blocked'])
                self.assertIn(label, report['access_block_reason'])

    def test_retry_cannot_hide_validation_error_on_same_horse(self):
        with patch('weekly_sync.parse_profile', side_effect=ValueError('count mismatch')):
            report = self.batch([ALLOW, PROFILE, 429])
        self.assertFalse(report['access_blocked'])
        self.assertIn('count mismatch', report['horse_checks'][0]['error'])
        self.assertEqual(report['horse_checks'][1]['kind'], 'access_blocked')

    def test_partial_jra_discovery_then_netkeiba_block_is_fatal(self):
        report = self.batch([ALLOW, 403], discovery_status='partial')
        self.assertFalse(report['access_blocked'])
        self.assertEqual(report['discovery_sources'][0]['status'], 'partial')


    def test_isolated_ssl_eof_keeps_pending_signal_and_checks_remaining_profiles(self):
        from ssl import SSLEOFError
        signal = dict(horse_id=1, date='2026-12-20', source='NAR', course='水沢', finish='8')
        with (patch('weekly_sync.discover', return_value=([signal], [])),
              patch('weekly_sync.Client') as client, patch('weekly_sync.time.sleep'),
              patch('weekly_sync.parse_profile', return_value={'career_summary':'0戦0勝'}),
              patch('weekly_sync.parse_jra_winners', return_value=[]),
              patch('weekly_sync.verify_known_winners', return_value=[]),
              patch('weekly_sync.merge', side_effect=lambda h, detail, *args: (h, detail)),
              redirect_stdout(io.StringIO())):
            client.return_value.blocked = set()
            client.return_value.get.side_effect = [SSLEOFError('EOF')]*3 + [PROFILE, 'JRA']
            refresh(self.args)
        result = json.loads(self.args.report.read_text())
        self.assertTrue(result['batch_acceptable'])
        self.assertEqual(result['deferred_transport'], [1])
        self.assertEqual(result['netkeiba_ok'], 1)
        ledger = json.loads(self.ledger.read_text())['horses']
        self.assertEqual(ledger['1']['pending'], [signal])
        self.assertNotIn('checked', ledger['1'])
        self.assertIn('checked', ledger['2'])
        self.assertEqual(self.catalogue, catalogue_snapshot(self.root))

    def test_official_finish_disagreement_is_not_a_late_update(self):
        self.args.limit = 1
        signal = dict(horse_id=1, date='2026-12-20', source='NAR', course='水沢', finish='8')
        race = dict(race_date='2026/12/20', meeting='水沢', finish=7, race_id='202636122012')
        with (patch('weekly_sync.discover', return_value=([signal], [])),
              patch('weekly_sync.Client') as client, patch('weekly_sync.parse_profile', return_value={}),
              patch('weekly_sync.parse_races', return_value=[race]),
              patch('weekly_sync.parse_dynamic_races', return_value=[race]),
              patch('weekly_sync.reconcile_race_sources', return_value=[race]),
              redirect_stdout(io.StringIO()), self.assertRaises(SystemExit)):
            client.return_value.blocked = set()
            refresh(self.args)
        result = json.loads(self.args.report.read_text())
        self.assertFalse(result['batch_acceptable'])
        self.assertIn('conflicts', result['errors'][0]['reason'])

    def test_jra_rejection_stays_fatal_after_valid_netkeiba_profile(self):
        self.args.limit = 1
        report = self.batch([ALLOW, PROFILE, 403])
        self.assertFalse(report['access_blocked'])
        self.assertEqual(report['errors'][0]['source'], 'JRA freshness check')

    def test_validation_and_publication_errors_always_remain_fatal(self):
        self.args.limit = 1
        initial_ledger = self.ledger.read_bytes()
        for failure, source in (('validate', 'dataset validation'), ('publish_stage', 'publication')):
            with self.subTest(source=source), ExitStack() as mocks:
                self.ledger.write_bytes(initial_ledger)
                for name in ('parse_jra_winners', 'verify_known_winners', 'build_win_catalogue',
                             'rebuild', 'validate', 'publish_stage'):
                    mock = mocks.enter_context(patch('weekly_sync.' + name, return_value=0))
                    if name == failure:
                        mock.side_effect = ValueError('invalid catalogue')
                report = self.batch([ALLOW, PROFILE, ALLOW, '<html>JRA</html>'])
                self.assertFalse(report['access_blocked'])
                self.assertEqual(report['errors'][0], {'source':source, 'reason':'invalid catalogue'})
