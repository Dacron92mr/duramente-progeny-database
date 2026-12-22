import io
import sys
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock, patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from race_signals import JRA, NAR, discover, discovery_window, jra_starters


DAY = date(2026, 12, 5)
PDF = JRA + '2026/2026-5nakayama1.pdf'
CALENDAR = '<h3>12月5日（土曜）</h3><a href="2026/2026-5nakayama1.pdf">成績</a>'
HEADER = '馬名,父馬名,母馬名,生年月日,競走年月日,競馬場,レース番号,着順'


def archive(header):
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as output:
        output.writestr('202612_horselist.csv', header)
    return buf.getvalue()


class OfficialDiscoveryTests(unittest.TestCase):
    def test_window_includes_previous_run_date_after_weekend_and_sleep(self):
        monday = date(2026, 12, 14)
        self.assertEqual(discovery_window(monday, {'last_complete_race_discovery':'2026-12-10'}), 5)
        self.assertEqual(discovery_window(monday, {'last_complete_race_discovery':'2026-12-03'}), 12)
        self.assertEqual(discovery_window(monday, {}), 5)

    def setUp(self):
        self.client = Mock()
        self.client.get.return_value = CALENDAR

    def test_sunday_before_meeting_pdf_uses_only_completed_older_horse_races(self):
        program = ('<h1>2026年12月19日（土曜）　競馬番組</h1><div class="main">5回中山5日</div>'
                   '<tr><th scope="row" class="num">1<span>レース</span></th><p class="race_class">2歳新馬</p></tr>'
                   '<tr><th scope="row" class="num">2<span>レース</span></th><p class="race_class">3歳以上</p></tr>')
        page = ('2026年12月19日 中山2R<table summary="全着順"><tr><th>着順</th><th>枠</th>'
                '<th>馬番</th><th>馬名</th><th>性齢</th></tr><tr><td>7</td><td>1</td><td>1</td>'
                '<td><a href="https://db.netkeiba.com/horse/2021105801">ミアネーロ</a></td>'
                '<td>牝5</td></tr></table>')
        horse = dict(id=34, name='ミアネーロ', birth_year=2021, netkeiba_id='2021105801')
        def check(card):
            self.client.get_bytes.side_effect = [archive(HEADER), program.encode(), card.encode()]
            return discover(self.client, [horse], date(2026, 12, 20))
        signals, sources = check(page)
        self.assertEqual(sources[-1]['matches'], 1)
        self.assertEqual((signals[0]['race_id'], signals[0]['horse_id'], signals[0]['finish']),
                         ('202606050502', 34, '7'))
        self.assertFalse(check(page.replace('>7<', '>取消<'))[0])
        for wrong in ['ミアネーロ', '牝5', '中山2R', '全着順']:
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                check(page.replace(wrong, '別'))

    def test_available_pdf_skips_extra_weekend_lookups(self):
        self.client.get_bytes.side_effect = [archive(HEADER), b'PDF']
        with patch('race_signals.jra_pdf_starters', return_value=[]):
            _, sources = discover(self.client, [], date(2026, 12, 6))
        self.assertEqual([s['name'] for s in sources], ['NAR results', 'JRA results'])
        self.assertEqual(self.client.get_bytes.call_count, 2)

    def test_changed_nar_columns_fail_with_download_url(self):
        self.client.get_bytes.return_value = archive(HEADER.replace('着順', '別項目'))
        with self.assertRaises(ValueError) as caught:
            discover(self.client, [], DAY, window=1)
        self.assertIn('NAR results ' + NAR, str(caught.exception))
        self.assertIn('NAR result columns changed', str(caught.exception))

    def test_changed_jra_calendar_fails_with_index_url(self):
        self.client.get_bytes.return_value = archive(HEADER)
        self.client.get.return_value = '<h3>未対応の形式</h3>'
        with self.assertRaises(ValueError) as caught:
            discover(self.client, [], DAY, window=1)
        self.assertIn('JRA results ' + JRA + '2026.html', str(caught.exception))
        self.assertIn('no dated result sections', str(caught.exception))

    def test_changed_jra_starter_rows_and_missing_pdf_dependency_fail_with_pdf_url(self):
        self.client.get_bytes.side_effect = lambda url: b'%PDF-fixture' if url == PDF else archive(HEADER)
        with patch('race_signals.jra_pdf_starters', side_effect=lambda _: jra_starters('unrecognized rows')):
            with self.assertRaises(ValueError) as caught:
                discover(self.client, [], DAY, window=1)
        self.assertIn('JRA results ' + PDF, str(caught.exception))
        self.assertIn('starter rows', str(caught.exception))
        with patch.dict(sys.modules, {'pdfminer.high_level': None}):
            with self.assertRaises(ValueError) as caught:
                discover(self.client, [], DAY, window=1)
        self.assertIn('JRA results ' + PDF, str(caught.exception))
        self.assertIn('pdfminer', str(caught.exception))

    def test_network_failure_or_pending_notice_keeps_rotation_available(self):
        for response in (TimeoutError('timeout'), RuntimeError('HTTP 404'), b'', '<html><p>公開準備中です</p></html>'.encode()):
            with self.subTest(response=response):
                def download(url):
                    if url == PDF:
                        raise OSError('response interrupted')
                    if isinstance(response, Exception):
                        raise response
                    return response
                self.client.get_bytes.side_effect = download
                signals, sources = discover(self.client, [], DAY, window=1)
                self.assertEqual(signals, [])
                self.assertEqual([row['status'] for row in sources], ['failed', 'partial'])
                self.assertIn('response interrupted', sources[1]['documents'][0]['detail'])

    def test_bad_character_map_uses_sire_index_only_for_the_matching_meeting(self):
        from race_signals import SIRE_RESULTS
        from sync_meta import summarize
        damaged = '第５回 中山競馬 第１日\n' + '\ufffd(cid:23)' * 120
        index = self.sire_table([('2026/12/05', '5中山1'), ('2026/12/05', '5阪神1'),
                                 ('2026/11/29', '5東京9')])
        self.client.get.side_effect = [CALENDAR, index]
        self.client.get_bytes.side_effect = [archive(HEADER), b'%PDF-fixture']
        horses = [dict(id=7, name='テストホース', netkeiba_id='2020101234')]
        with patch.dict(sys.modules, {'pdfminer.high_level': Mock(extract_text=Mock(return_value=damaged))}):
            signals, sources = discover(self.client, horses, DAY, window=1)
        self.assertEqual([s['status'] for s in sources], ['ok', 'fallback', 'ok'])
        self.assertEqual(signals, [dict(horse_id=7, source='netkeiba sire', url=SIRE_RESULTS+'2026',
                                      date='2026-12-05', course='中山', race_id='202606050101', finish='4')])
        report = dict(finished_at=DAY.isoformat(), batch_acceptable=True, changed_horses=[7],
                      checked_horses=1, discovery_sources=sources, discovery_start=DAY.isoformat(),
                      plan=dict(mode='incremental', as_of=DAY.isoformat(), selected=[7], hot=1, cold=0))
        meta = summarize(report, {}, '')
        self.assertEqual(meta['last_complete_race_discovery'], DAY.isoformat())
        self.assertIn('乱码', meta['last_attempt_detail'])
        self.assertEqual(next(r for r in meta['sources'] if r['name']=='JRA results')['status'], 'fallback')
        sources[1]['status'] = sources[2]['status'] = 'partial'
        partial = summarize(report, {}, '')
        self.assertNotIn('last_complete_race_discovery', partial)
        self.assertEqual(partial['last_attempt_status'], 'partial')

    def test_midweek_catchup_checks_each_unreadable_meeting_when_sire_index_lags(self):
        from race_signals import UnreadableMeeting
        self.client.get.side_effect = [CALENDAR, self.sire_table([('2026/11/29', '5東京9')])]
        self.client.get_bytes.side_effect = [archive(HEADER), b'unreadable']
        fallback = dict(name='netkeiba race', date=DAY.isoformat(), status='ok', matches=1)
        with patch('race_signals.jra_pdf_starters', side_effect=UnreadableMeeting()), \
             patch('race_signals.weekend_starters', return_value=([{'horse_id': 7}], fallback)) as pages:
            signals, sources = discover(self.client, [], date(2026, 12, 9))
        self.assertEqual(signals, [{'horse_id': 7}])
        pages.assert_called_once_with(self.client, DAY, [], required={'5中山1'})
        self.assertEqual([r['status'] for r in sources], ['ok', 'fallback', 'fallback', 'ok'])

    def test_incomplete_daily_pages_do_not_advance_discovery(self):
        from race_signals import UnreadableMeeting
        self.client.get.side_effect = [CALENDAR, OSError('offline')]
        self.client.get_bytes.side_effect = [archive(HEADER), b'unreadable', OSError('offline')]
        with patch('race_signals.jra_pdf_starters', side_effect=UnreadableMeeting()):
            _, sources = discover(self.client, [], date(2026, 12, 9))
        self.assertEqual([r['status'] for r in sources], ['ok', 'partial', 'failed', 'failed'])

    @staticmethod
    def sire_table(dates):
        return ('<h1>ドゥラメンテ</h1><h2>抽出[中央&nbsp;種牡馬 2026年度 出走レース]</h2>'
                '<table summary="レース検索結果"><tr><th>馬名</th><th>開催</th><th>日付</th>'
                '<th>レース名</th><th>着順</th></tr>' + ''.join(
                f'<tr><td><a href="/horse/2020101234/">テストホース</a></td><td>{course}</td><td>{day}</td>'
                '<td><a href="/race/202606050101/">特別</a></td><td>4</td></tr>'
                for day, course in dates) + '</table>')

    def test_sire_index_rejects_wrong_scope_and_keeps_partial_pages_open(self):
        from race_signals import sire_starters
        def parse(page):
            return sire_starters(page, 2026, {('2026-12-05', '5中山1'):'中山'},
                                 [dict(id=7, name='テストホース', netkeiba_id='2020101234')], 'url')
        page = self.sire_table([('2026/12/05', '5中山1')])
        for before, after in [('2020101234','2020101235'), ('テストホース','テスト'),
                              ('ドゥラメンテ','別の父'), ('出走レース','ダート出走レース'),
                              ('2026年度','2025年度'), ('着順','別項目')]:
            with self.subTest(before=before), self.assertRaises(ValueError):
                parse(page.replace(before, after))
        self.assertFalse(parse(self.sire_table([('2026/12/05','5中山1')]*20))[1])
        self.assertFalse(parse(self.sire_table([('2026/11/29','5東京9')]))[1])

    def test_sire_index_spans_pages_and_requires_a_complete_window(self):
        from html import escape
        from race_signals import SIRE_RESULTS, sire_starters
        url = SIRE_RESULTS + '2026'
        second = url + '&page=2'
        first = self.sire_table([('2026/12/06','5阪神2')]*20) + f'<a href="{escape(second)}">次</a>'
        get = Mock(return_value=self.sire_table([('2026/12/05','5中山1'), ('2026/11/29','5東京9')]))
        def parse():
            return sire_starters(first, 2026, {('2026-12-05','5中山1'):'中山'},
                                 [dict(id=7, name='テストホース', netkeiba_id='2020101234')], url, get)
        rows, complete = parse()
        get.assert_called_once_with(second)
        self.assertTrue(complete)
        self.assertEqual([r['url'] for r in rows], [second])
        get.return_value = None
        self.assertEqual(parse(), ([], False))
        get.return_value = self.sire_table([('2026/12/12','5中山3')])
        with self.assertRaisesRegex(ValueError, 'page order'):
            parse()
