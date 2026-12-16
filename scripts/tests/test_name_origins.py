import json
from pathlib import Path
import ssl
import sys
from urllib.error import URLError
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from name_origins import ROOT, StopRedirect, apply, checked, fetch, parse_origin, profile_url, save
from sync_sources import SourceAccessChallenge
from weekly_sync import Client, SourceUnavailable, merge
from unittest.mock import Mock, patch


def horse(number):
    return dict(id=number, name=f'テスト{number}', netkeiba_id=f'2020{number:06}', birth_year=2020)


def profile(row, meaning='地球上の星', label='馬名の意味'):
    return f"""
    <link rel="canonical" href="https://db.netkeiba.com/horse/{row['netkeiba_id']}/" />
    <title>{row['name']} | 競走馬データ</title>
    <table><tr><th class="Sire">父</th><td><a>ドゥラメンテ</a></td></tr>
    <tr><th>生年月日</th><td>2020年02月02日</td></tr>
    <tr><th>{label}</th><td>{meaning}</td></tr></table>
    """.encode()


class NameOrigins(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.progress = self.root/'progress.json'
        self.horses = [horse(1), horse(2)]
        self.h = self.horses[0]
        self.data = self.root/'data'
        (self.data/'horses').mkdir(parents=True)
        save(self.data/'horses.json', self.horses)
        (self.data/'static-version.js').write_text('window.STATIC_DATA_VERSION = "start";\n')
        self.pair = {}
        self.cache = {}
        for h in self.horses:
            key = str(h['id'])
            save(self.data/f'horses/{key}.json', dict(horse=h, sources=[], races=[]))
            self.cache[key] = checked(h, '地球上の星')
            self.pair[key] = dict(name=h['name'], netkeiba_id=h['netkeiba_id'],
                                  name_origin_ja='地球上の星', name_origin_zh='大地上的星辰。')

    def test_published_origins_are_bilingual_and_sourced_only_in_detail(self):
        for h in json.loads((ROOT/'data/horses.json').read_text()):
            with self.subTest(horse=h['id']):
                detail = json.loads((ROOT/'data/horses'/f"{h['id']}.json").read_text())
                ja = detail['horse'].get('name_origin_ja')
                zh = detail['horse'].get('name_origin_zh')
                evidence = [s for s in detail.get('sources', []) if s.get('field') == 'name_origin_ja']
                self.assertNotIn('name_origin_ja', h)
                self.assertNotIn('name_origin_zh', h)
                self.assertEqual(bool(ja), bool(zh))
                self.assertEqual(len(evidence), 1 if ja else 0)
                if ja:
                    self.assertNotIn('�', ja + zh)
                    self.assertEqual(evidence[0]['source_horse_id'], h['netkeiba_id'])
                    self.assertIn(h['netkeiba_id'], evidence[0]['url'])
                    self.assertIn(evidence[0]['source'], ('JRA', 'netkeiba'))

    def test_strict_identity_and_encoding(self):
        h = self.h
        self.assertEqual(parse_origin(profile(h) + b'<script>\xa5</script>', h), '地球上の星')
        self.assertEqual(parse_origin(profile(h, '冠名＋<b>星</b>', '馬名の由来'), h), '冠名＋星')
        self.assertEqual(parse_origin(profile(h, ' - '), h), '')
        for bad in (profile(h, '�'), profile(h, label='馬主'),
                    profile(h).replace(b'2020000001', b'2020000099'),
                    profile(h).replace(b'2020\xe5\xb9\xb4', b'2022\xe5\xb9\xb4'),
                    profile(h).replace('ドゥラメンテ'.encode(), b'other'),
                    profile(self.horses[1])):
            with self.subTest(page=bad), self.assertRaises(ValueError):
                parse_origin(bad, h)

    def test_resume_respects_identity_no_id_and_empty(self):
        c = Mock(spec=Client)
        c.get.side_effect = [profile(self.h), profile(self.horses[1], '-')]
        targets = self.horses + [dict(horse(3), netkeiba_id=None)]
        fetch(targets, self.progress, 1, c)
        self.assertEqual(c.get.call_count, 1)
        self.assertEqual(fetch(targets, self.progress, 2, c), {'found':1, 'empty':1, 'no_id':1})
        fetch(targets, self.progress, 2, c)
        self.assertEqual(c.get.call_count, 2)
        with self.assertRaises(ValueError):
            fetch([dict(self.h, name='Changed')], self.progress, 2, c)

    def test_block_or_challenge_preserves_only_finished_items(self):
        for failure in (SourceUnavailable('HTTP 429'), b'<h1>Access denied</h1>'):
            with self.subTest(failure=failure):
                save(self.progress, {})
                c = Mock(spec=Client)
                c.get.side_effect = [profile(self.h), failure, profile(horse(3))]
                with self.assertRaises((SourceUnavailable, SourceAccessChallenge)):
                    fetch(self.horses + [horse(3)], self.progress, 3, c)
                self.assertEqual(c.get.call_count, 2)
                self.assertEqual(list(json.loads(self.progress.read_text())), ['1'])

    def test_redirect_stops_before_sending_to_another_host(self):
        with self.assertRaises(SourceUnavailable):
            StopRedirect().redirect_request(None, None, 302, '', {}, 'https://example.com/login')

    @patch('name_origins.time.sleep')
    def test_reconnect_only_once_on_unexpected_tls_eof(self, delay):
        c = Mock(spec=Client)
        dropped = URLError(ssl.SSLEOFError())
        c.get.side_effect = [dropped, profile(self.h), dropped, dropped]
        with self.assertRaises(URLError):
            fetch(self.horses, self.progress, 2, c)
        self.assertEqual(c.get.call_count, 4)
        self.assertEqual(delay.call_count, 2)
        delay.assert_called_with(45)
        self.assertEqual(list(json.loads(self.progress.read_text())), ['1'])

    def test_jra_only_for_a_verified_empty_field_and_correct_id(self):
        row = self.pair['1']
        row.update(jra_url='https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud002020000001%2FAB',
                   checked_at=self.cache['1']['checked_at'])
        with self.assertRaises(ValueError):
            apply(self.root, self.cache, self.pair)
        self.cache['1'] = checked(self.h, '')
        for url in (row['jra_url'].replace('000001','000002'),
                    row['jra_url'].replace('jra.go.jp','jra.go.jp.invalid')):
            with self.assertRaises(ValueError):
                apply(self.root, self.cache, {'1': dict(row, jra_url=url)})
        self.assertEqual(apply(self.root, self.cache, self.pair), 2)
        source = json.loads((self.data/'horses/1.json').read_text())['sources'][0]
        self.assertEqual(source['url'], row['jra_url'])
        self.assertEqual(source['source'], 'JRA')

    def test_whole_batch_validated_before_publish(self):
        path = self.data/'horses/1.json'
        before = path.read_bytes()
        for bad in (dict(name_origin_ja='changed'), dict(name_origin_zh=''), dict(netkeiba_id='0')):
            review = {**self.pair, '2': {**self.pair['2'], **bad}}
            with self.assertRaises(ValueError):
                apply(self.root, self.cache, review)
            self.assertEqual(path.read_bytes(), before)
        self.cache['2']['status'] = 'empty'
        with self.assertRaises(ValueError):
            apply(self.root, self.cache, self.pair)
        self.assertEqual(path.read_bytes(), before)

    def test_apply_once_preserves_sources_and_survives_future_sync(self):
        compact = (self.data/'horses.json').read_bytes()
        self.assertEqual(apply(self.root, self.cache, self.pair), 2)
        self.assertEqual(apply(self.root, self.cache, self.pair), 0)
        self.assertEqual((self.data/'horses.json').read_bytes(), compact)
        record = json.loads((self.data/'horses/1.json').read_text())
        self.assertEqual(len(record['sources']), 1)
        self.assertEqual(record['sources'][0]['url'], profile_url(self.h))
        self.assertEqual(record['sources'][0]['fetched_at'], self.cache['1']['checked_at'])
        _, synced = merge(self.h, record, {'owner':'Owner'})
        self.assertEqual(synced['horse']['name_origin_zh'], '大地上的星辰。')
        self.assertEqual(synced['horse']['name_origin_ja'], '地球上の星')
        self.pair['1']['name_origin_zh'] = '不同译法'
        with self.assertRaises(ValueError):
            apply(self.root, self.cache, self.pair)
