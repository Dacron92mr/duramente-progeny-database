import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sync_meta import summarize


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
