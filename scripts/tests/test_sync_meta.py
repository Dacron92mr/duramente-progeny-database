import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sync_meta import scheduled_access_warning, summarize


class SyncMetaTests(unittest.TestCase):
    def test_retry_counts_once_and_later_failure_keeps_accepted_counts(self):
        success = dict(finished_at='2026-11-30T11:01:00+00:00', batch_acceptable=True,
                       checked_horses=2, changed_horses=[7, 7], netkeiba_ok=2,
                       horse_checks=[{'horse_id': 7}, {'horse_id': 7}, {'horse_id': 8}],
                       official_wins_checked=['one'])
        first = summarize(success, {}, 'run/1')
        self.assertEqual((first['updated_horses'], first['checked_horses']), (1, 2))
        self.assertEqual([s['status'] for s in first['sources']], ['ok', 'skipped', 'ok'])
        failure = dict(finished_at='2026-12-01T16:27:00+00:00', batch_acceptable=False,
                       horse_checks=[{'horse_id': 7}], netkeiba_ok=0)
        last = summarize(failure, first, 'run/2')
        self.assertEqual(last['last_attempt_status'], 'failed')
        self.assertEqual(last['last_success_url'], 'run/1')
        self.assertEqual(last['checked_horses'], 2)
        self.assertEqual(last['sources'][0]['status'], 'failed')
        self.assertEqual(summarize(success, last, 'run/1'), last)

    def test_no_changes_and_partial_source_coverage(self):
        report = dict(finished_at='2026-12-01', batch_acceptable=True,
                      checked_horses=3, changed_horses=[], jbis_batch={'attempted': 3, 'succeeded': 2})
        last = summarize(report, {}, 'run/3')
        self.assertEqual((last['updated_horses'], last['sources'][1]['status']), (0, 'partial'))
        skipped = summarize(dict(finished_at='2026-12-02', batch_acceptable=True, skipped='cycle complete'), last, 'run/4')
        self.assertEqual((skipped['last_attempt_status'], skipped['last_success_at']), ('skipped','2026-12-01'))


class AccessPauseTests(unittest.TestCase):
    start = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)

    def setUp(self):
        self.accepted = dict(last_success_at=self.start.isoformat(),
                             last_attempt_at=self.start.isoformat(), last_attempt_status='success',
                             last_success_url='run/previous', checked_horses=48, updated_horses=8)

    def report(self, hours, mode='incremental'):
        return dict(finished_at=(self.start + timedelta(hours=hours)).isoformat(),
                    batch_acceptable=False, applied=False, access_blocked=True,
                    access_block_reason='db.netkeiba.com HTTP 429', netkeiba_ok=0,
                    errors=[dict(source='netkeiba', kind='access_blocked',
                                 horse_id=208, reason='HTTP 429')],
                    horse_checks=[dict(horse_id=208)],
                    plan=dict(mode=mode, hot=1, cold=0, selected=[208]))

    def warning(self, report, meta, run_url, event='schedule', now=None):
        return scheduled_access_warning(report, meta, run_url, event,
                                        now or datetime.fromisoformat(report['finished_at']))

    def test_first_two_scheduled_pauses_warn_third_fails_and_success_resets(self):
        previous = self.accepted
        for attempt, mode in enumerate(('incremental', 'monthly', 'incremental'), 1):
            report = self.report(attempt, mode)
            run_url = f'run/{attempt}'
            updated = summarize(report, previous, run_url, 'schedule')
            self.assertEqual(updated['consecutive_blocked'], attempt)
            self.assertEqual(updated['last_attempt_status'], 'access_blocked')
            self.assertIn('保留上次核对数据', updated['last_attempt_detail'])
            self.assertEqual(updated['sources'][0], dict(name='netkeiba', status='access_blocked',
                                                       detail=report['access_block_reason']))
            for name in ('last_success_at', 'last_success_url', 'updated_horses', 'checked_horses'):
                self.assertEqual(updated[name], self.accepted[name])
            self.assertEqual(self.warning(report, updated, run_url), attempt < 3)
            previous = updated
        skipped = summarize(dict(finished_at=(self.start + timedelta(hours=4)).isoformat(),
                                 batch_acceptable=True, skipped='cycle complete'),
                            previous, 'run/4', 'schedule')
        self.assertEqual(skipped['consecutive_blocked'], 3)
        self.assertEqual(skipped['last_success_at'], self.accepted['last_success_at'])
        success = dict(finished_at=(self.start + timedelta(hours=5)).isoformat(),
                       batch_acceptable=True, checked_horses=5, changed_horses=[])
        reset = summarize(success, skipped, 'run/5', 'schedule')
        self.assertEqual((reset['consecutive_blocked'], reset['last_attempt_status']), (0, 'success'))
        self.assertNotIn('last_attempt_detail', reset)
        self.assertEqual(reset['last_success_at'], success['finished_at'])

    def test_exactly_48_hours_allowed_older_or_unusable_success_escalates(self):
        report = self.report(48)
        meta = summarize(report, self.accepted, 'run/1', 'schedule')
        self.assertTrue(self.warning(report, meta, 'run/1'))
        self.assertFalse(self.warning(report, meta, 'run/1',
                                      now=self.start + timedelta(hours=48, microseconds=1)))
        for stamp in (None, 'unknown', '2026-12-01', (self.start + timedelta(days=3)).isoformat()):
            with self.subTest(stamp=stamp):
                self.assertFalse(self.warning(report, dict(meta, last_success_at=stamp), 'run/1'))

    def test_manual_events_or_non_scheduled_plan_modes_stay_red(self):
        for event, mode in (('workflow_dispatch', 'incremental'), ('manual', 'monthly'),
                            (None, 'incremental'), ('schedule', 'manual')):
            with self.subTest(event=event, mode=mode):
                report = self.report(1, mode)
                meta = summarize(report, self.accepted, 'run/1', event)
                self.assertEqual(meta['consecutive_blocked'], 1)
                self.assertFalse(self.warning(report, meta, 'run/1', event))

    def test_mixed_errors_and_discovery_failures_are_not_access_pauses(self):
        for change in (dict(errors=[dict(source='netkeiba', kind='identity')]),
                       dict(discovery_sources=[dict(name='JRA results', status='partial')]),
                       dict(applied=True), dict(access_blocked=False)):
            with self.subTest(change=change):
                report = self.report(1)
                report.update(change)
                meta = summarize(report, self.accepted, 'run/1', 'schedule')
                self.assertEqual((meta['last_attempt_status'], meta['consecutive_blocked']), ('failed', 0))
                self.assertFalse(self.warning(report, meta, 'run/1'))

    def test_local_attempts_without_run_urls_have_distinct_streak_entries(self):
        first = summarize(self.report(1), self.accepted, '', 'local')
        second = summarize(self.report(2), first, '', 'local')
        self.assertEqual(second['consecutive_blocked'], 2)
        self.assertEqual(summarize(self.report(2), second, '', 'local'), second)

    def test_replayed_or_stale_reports_do_not_increment_or_replace_latest_attempt(self):
        report = self.report(2)
        meta = summarize(report, self.accepted, 'run/2', 'schedule')
        self.assertEqual(summarize(report, meta, 'run/2', 'schedule'), meta)
        retry = self.report(3)
        self.assertEqual(summarize(retry, meta, 'run/2', 'schedule')['consecutive_blocked'], 1)
        older = self.report(1)
        older['finished_at'] = datetime.fromisoformat(older['finished_at']).astimezone(
            timezone(timedelta(hours=9))).isoformat()
        self.assertEqual(summarize(older, meta, 'run/1', 'schedule'), meta)
        self.assertFalse(self.warning(report, meta, 'run/other'))
        self.assertFalse(self.warning(older, meta, 'run/2'))

class FailureSummaryTests(unittest.TestCase):
    def test_failed_discovery_keeps_last_verified_counts_without_reusing_its_scope(self):
        previous = dict(last_success_at='2026-12-11', checked_horses=48, updated_horses=11,
                        race_review={'mode':'incremental', 'selected':48})
        report = dict(finished_at='2026-12-14', batch_acceptable=False, errors=[{
            'source':'race refresh', 'reason':'JRA results https://example.org/private: unreadable PDF'}])
        meta = summarize(report, previous, '', 'local')
        self.assertEqual(meta['last_attempt_status'], 'failed')
        self.assertIn('JRA', meta['last_attempt_detail'])
        self.assertNotIn('private', str(meta))
        self.assertNotIn('race_review', meta)
        self.assertEqual((meta['checked_horses'], meta['updated_horses']), (48, 11))
