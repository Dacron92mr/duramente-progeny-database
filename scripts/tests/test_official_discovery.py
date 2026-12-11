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
