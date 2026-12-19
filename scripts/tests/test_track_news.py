import json
from datetime import datetime, timedelta
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from news_feeds import JST, JRA, RADIO, PUBLISHERS, feed_settings, rss_entries, x_permalink
from track_news import MEDIA_QUEUE, apply, collect, corroborate, read, review, write

NOW = datetime(2026, 12, 6, 12, tzinfo=JST)
POST = 'https://x.com/shiraoifarm/status/2005111598365761627'
JRA_HTML = '<a href="/news/202612/120405.html"><div class="txt">シュガークンの種付料</div></a>'.encode(
    'cp932'
)


def rss(title, url='https://publisher.test/update', day='Fri, 04 Dec 2026 16:00:00 GMT'):
    return f'<rss><channel><item><title>{title}</title><link>{url}</link><pubDate>{day}</pubDate></item></channel></rss>'.encode()


class NewsTrackingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        write(
            self.root / 'data/horses.json',
            [
                dict(id=1, name='シュガークン', netkeiba_id='1'),
                dict(id=2, name='サーマルソアリング', netkeiba_id='2'),
                dict(id=3, name='ミッキーラッキー', netkeiba_id='3'),
            ],
        )
        write(
            self.root / 'data/horse_news.json',
            {
                'events': [
                    dict(
                        id='old', horse_id=3, riding_name='リブラ', source_url='https://university.test/team'
                    )
                ]
            },
        )
        self.requests = []

    def fetch(self, url):
        self.requests.append(url)
        if url == JRA:
            return JRA_HTML
        if url == RADIO:
            return rss('リブラが馬術部の練習に復帰')
        if urlsplit(url).hostname == 'news.google.com':
            return rss('シュガークンとサーマルソアリングの繁殖', 'https://news.google.com/articles/item')
        if url in PUBLISHERS.values():
            return b'<rss><channel/></rss>'
        raise OSError('simulated missing feed')

    def test_retired_stallion_mare_and_riding_alias_are_searched_without_x(self):
        scan = collect(self.root, download=self.fetch, now=NOW)
        self.assertEqual((scan['keyword_horses'], scan['scanned_horses']), (3, 3))
        query = parse_qs(urlsplit(next(url for url in self.requests if 'google.com' in url)).query)['q'][0]
        for name in ('シュガークン', 'サーマルソアリング', 'ミッキーラッキー', 'リブラ'):
            self.assertIn(name, query)
        self.assertEqual(scan['x'], [])
        self.assertEqual(scan['sources'][-1]['status'], 'not_configured')
        rows = {r['source_url']: r for r in scan['media']}
        self.assertEqual(rows['https://publisher.test/update']['horse_ids'], [3])
        self.assertEqual(rows['https://publisher.test/update']['published_at'], '2026-12-05')
        self.assertEqual(rows['https://news.google.com/articles/item']['horse_ids'], [1, 2])
        self.assertEqual(apply(self.root, scan)['media_added'], 3)
        self.assertEqual(apply(self.root, scan)['media_added'], 0)
        self.assertEqual(len(read(self.root / 'data/horse_news.json', {})['events']), 1)

    def test_watch_rotation_stays_within_the_lookback_and_scopes_manual_searches(self):
        from x_watch import WATCHES, CALL_NAMES, watch_batch
        catalogue = read(Path(__file__).resolve().parents[2] / 'data/horses.json', [])
        names = {r['id']: [r['name']] for r in catalogue}
        visited = set()
        for step in range(14):
            batch = watch_batch(names, NOW + timedelta(hours=step * 12))
            self.assertLessEqual(len(batch), 5)
            self.assertEqual(batch['nxm7e'], [8])
            visited.update(batch)
        self.assertEqual(visited, WATCHES.keys())
        self.assertEqual(set(watch_batch({292: names[292]}, NOW, targeted=True)),
                         {'fujisawa_eg', 'fujiko_r_fujiko'})
        self.assertFalse(watch_batch({292: ['別の馬']}, NOW))
        for handle, members in WATCHES.items():
            for hid, name in members.items():
                self.assertEqual(names[hid], [name])
            for hid, *_ in CALL_NAMES.get(handle, ()):
                self.assertIn(hid, members)

    def test_watch_uses_one_policy_and_stops_other_profile_calls_on_rate_limit(self):
        write(self.root / 'data/horses.json', [dict(id=292, name='スズカサンサン'),
                                              dict(id=442, name='イシズエ'), dict(id=305, name='ソクラテス')])
        calls = []
        def limited(url):
            if 'sotwe.com' not in url:
                return self.fetch(url)
            calls.append(url)
            if url.endswith('robots.txt'):
                return b'User-agent: *\nAllow: /'
            if len(calls) == 2:
                return b'<title>unknown</title>'
            raise HTTPError(url, 429, 'limited', {}, None)
        scan = collect(self.root, download=limited, now=NOW)
        self.assertEqual(len(calls), 3)
        self.assertTrue(calls[0].endswith('robots.txt'))
        self.assertFalse(calls[2].endswith('robots.txt'))
        self.assertEqual(scan['sources'][-1]['status'], 'failed')
        self.assertEqual(scan['keyword_horses'], 3)

    def test_watched_account_uses_original_without_rss_and_skips_known_and_unrelated_posts(self):
        import ingest_x_news as x
        write(self.root / 'data/horses.json', [dict(id=8, name='アイコンテーラー', netkeiba_id='2018104240')])
        stamp = datetime(2026, 12, 17, 20, tzinfo=JST)
        url = 'https://x.com/nxm7e/status/2133494713139483065'
        page = ('<title>Hokkaido Racing Partners LLC @nxm7e - Twitter Profile</title>'
                + url + '/photo/1 ' + url.replace('/', r'\u002F') + r'\u002Fphoto\u002F2 '
                + 'https://x.com/other/status/2133494713139483064/photo/1 '
                + 'https://x.com/nxm7e/status/2034941631351464385/video/1 '
                + '<span>@nxm7e</span><time datetime="2026-12-08T09:53:49.000Z"></time>'
                + '<span>@another</span><time datetime="2026-12-06T13:26:44.000Z"></time>'
                + '{id:"2129568221808545866",retweetCount:1}'
                + '{id:"2130239417801707556",retweetCount:0}').encode()
        def download(link):
            if link == 'https://www.sotwe.com/robots.txt':
                return b'User-agent: *\nDisallow: /search/'
            if link == 'https://www.sotwe.com/nxm7e':
                return page
            return self.fetch(link)
        scan = collect(self.root, download=download, now=stamp)
        self.assertEqual([item['url'] for item in scan['x']], [url])
        self.assertEqual([s['status'] for s in scan['sources'][-2:]], ['not_configured', 'ok'])
        self.assertIn('@nxm7e', scan['sources'][-1]['detail'])
        self.assertTrue(all('アイコンT' not in str(parse_qs(urlsplit(u).query)) for u in self.requests))
        post = dict(text='アイコンＴ当歳(牝、父エピファネイア)', handle='nxm7e', url=url,
                    author_name='Hokkaido Racing Partners LLC')
        with patch.object(x, 'fetch_metadata', return_value=post) as verify:
            self.assertEqual(apply(self.root, scan)['x'], {'pending': 1})
            self.assertEqual(apply(self.root, scan)['x'], {})
            verify.assert_called_once_with(url)
        pending, = read(self.root / 'data/horse_news_pending.json', {})['items']
        self.assertEqual((pending['matched_horse_ids'], pending['origins']), ([8], ['watch']))
        self.assertEqual(read(self.root / 'data/horse_news.json', {})['events'][0]['id'], 'old')
        x.ingest_x_post(url, data_dir=self.root/'data', reviewed=True, note='アイコンテーラー初仔的近照。', fetcher=lambda u: post)
        later = collect(self.root, download=download, now=stamp, days=15)
        self.assertEqual([p['url'] for p in later['x']], ['https://x.com/nxm7e/status/2130239417801707556'])
        with patch.object(x, 'fetch_metadata', return_value=dict(post, text='牧場で撮った風景')):
            self.assertEqual(apply(self.root, later)['x'], {'ignored': 1})
        self.assertFalse(read(self.root / 'data/horse_news_pending.json', {})['items'])

    def test_watched_account_backoff_preserves_unchecked_links_and_rss_health(self):
        import ingest_x_news as x
        scan = collect(self.root, download=self.fetch, now=NOW)
        scan['sources'][-1].update(status='ok', detail='one RSS feed')
        scan['sources'].append(dict(key='x_watch', status='ok', detail='@nxm7e'))
        scan['x'] = [dict(url='https://x.com/nxm7e/status/' + pid, source_text='', horse_ids=[], watch=True)
                     for pid in ['2034941631351464385', '2044959569236119595']]
        with patch.object(x, 'fetch_metadata', side_effect=x.MetadataUnavailable('oembed_http_429')) as verify:
            self.assertEqual(apply(self.root, scan)['status'], 'partial')
            self.assertEqual(verify.call_count, 1)
        sources = read(self.root/'data/news_sync_meta.json', {})['sources']
        self.assertEqual([s['status'] for s in sources[-2:]], ['ok', 'partial'])
        self.assertIn('2 条待查原文', sources[-1]['detail'])
        self.assertFalse((self.root/'data/horse_news_pending.json').exists())

    def test_profile_restrictions_and_invalid_index_do_not_stop_news(self):
        write(self.root / 'data/horses.json', [dict(id=8, name='アイコンテーラー')])
        for denied in [True, False]:
            calls = []
            def gated(link):
                if 'sotwe.com' not in link:
                    return self.fetch(link)
                calls.append(link)
                if link.endswith('robots.txt'):
                    return b'User-agent: *\nDisallow: /' if denied else b'User-agent: *\nAllow: /'
                return b'<title>Challenge</title>'
            scan = collect(self.root, download=gated, now=NOW)
            self.assertEqual(len(calls), 1 if denied else 2)
            self.assertFalse(scan['x'])
            self.assertEqual(scan['sources'][-1]['status'], 'failed')
            self.assertEqual(apply(self.root, scan)['status'], 'partial')

    def test_farm_republication_supplements_one_horse_without_duplicate_event(self):
        scan = collect(self.root, download=self.fetch, now=NOW)
        apply(self.root, scan)
        row = next(r for r in scan['media'] if r['horse_ids'] == [3])
        with self.assertRaises(ValueError):
            corroborate(self.root, row['id'], 1, 'old')
        with patch('track_news.build'):
            self.assertEqual(corroborate(self.root, row['id'], 3, 'old'), 'corroborated')
            self.assertEqual(corroborate(self.root, row['id'], 3, 'old'), 'duplicate')
        self.assertEqual(apply(self.root, scan)['media_added'], 0)
        (event,) = read(self.root / 'data/horse_news.json', {})['events']
        self.assertEqual(event['supporting_sources'], [row['source_url']])

    def test_links_without_bridge_captions_reach_oembed_and_resume_across_scans(self):
        import rss_backlog

        def captions(url):
            return (
                rss('Photo update', POST, '28 Dec 2025 03:00:32 +0000')
                if url.endswith('/bridge')
                else self.fetch(url)
            )

        scan = collect(self.root, 'https://farm.test/bridge', download=captions, now=NOW)
        (post,) = scan['x']
        self.assertEqual(post['horse_ids'], [])
        other = dict(post, url=POST.replace('2005111598365761627', '2005111598365761628'))
        unavailable = {'status': 'pending', 'metadata_status': 'oembed_unavailable'}
        verified = {'status': 'ignored', 'metadata_status': 'oembed_verified'}
        with patch.object(rss_backlog, 'LOOKUP_LIMIT', 1), patch(
            'ingest_x_news.ingest_x_post', side_effect=[unavailable, verified, verified]
        ) as lookup:
            scan['x'].append(other)
            first = apply(self.root, scan)
            self.assertEqual(first['status'], 'partial')
            self.assertTrue(lookup.call_args.kwargs['require_horse_match'])
            next_scan = dict(scan, x=[], finished_at=NOW.replace(hour=13).isoformat())
            apply(self.root, next_scan)
            self.assertEqual(len(read(self.root / '.github/sync/x_rss_queue.json', {})['pending']), 1)
            apply(self.root, dict(next_scan, finished_at=NOW.replace(day=7).isoformat()))
            self.assertEqual(len(read(self.root / '.github/sync/x_rss_queue.json', {})['pending']), 0)
            apply(self.root, dict(scan, finished_at=NOW.replace(day=8).isoformat()))
            self.assertEqual(lookup.call_count, 3)

    def test_issue_counter_can_precede_first_scan(self):
        write(self.root / 'data/news_sync_meta.json', dict(pending_count=0))
        scan = collect(self.root, download=self.fetch, now=NOW)
        self.assertEqual(apply(self.root, scan)['status'], 'success')

    def test_unknown_days_older_and_future_media_are_not_invented(self):
        scan = collect(
            self.root,
            download=lambda u: (
                JRA_HTML if u == JRA else rss('シュガークンの種付料', day='01 Jan 2030 01:00:00 +0900')
            ),
            now=NOW,
        )
        self.assertEqual(len(scan['media']), 1)
        self.assertEqual(scan['media'][0]['published_at'], '2026-12-04')

    def test_optional_bridge_keeps_sparse_old_farm_posts_and_failure_is_local(self):
        def download(url):
            if url == 'https://farm.test/feed':
                return rss('サーマルソアリングの牧場だより', POST, '28 Dec 2025 03:00:32 +0000')
            return self.fetch(url)

        scan = collect(
            self.root, 'https://farm.test/feed,https://offline.test/feed', download=download, now=NOW
        )
        self.assertEqual(scan['sources'][-1]['status'], 'partial')
        self.assertEqual(scan['x'][0]['published_at'], '2025-12-28')
        self.assertEqual(scan['x'][0]['horse_ids'], [2])
        with patch('ingest_x_news.ingest_x_post', side_effect=ValueError('invalid')):
            self.assertEqual(apply(self.root, scan)['status'], 'partial')
        self.assertEqual(read(self.root / 'data/news_sync_meta.json', {})['sources'][0]['status'], 'ok')

    def test_atom_guid_nitter_permalink_and_malformed_xml(self):
        body = f'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>牧場</title><link href="https://bridge.test/article"/><id>{POST}</id><updated>2025-12-28T03:00:32Z</updated></entry></feed>'.encode()
        (row,) = rss_entries(body)
        self.assertEqual(x_permalink(row, 'https://bridge.test/feed'), POST)
        alternate = {'url': POST.replace('x.com', 'bridge.test')}
        self.assertEqual(x_permalink(alternate, 'https://bridge.test/feed'), POST)
        self.assertIsNone(x_permalink(alternate, 'https://elsewhere.test/feed'))
        with self.assertRaises(ValueError):
            rss_entries(b'<!DOCTYPE feed><feed/>')
        self.assertEqual(
            feed_settings('["https://bridge.test/feed","https://bridge.test/feed"]'),
            ['https://bridge.test/feed'],
        )

    @patch('track_news.time.sleep')
    def test_keyword_retries_keep_the_original_window_and_unique_counts(self, sleep):
        hits = []
        def flaky(url):
            if urlsplit(url).hostname == 'news.google.com':
                hits.append(url)
                if len(hits) == 1:
                    raise TimeoutError()
                if len(hits) == 2:
                    raise HTTPError(url, 503, 'unavailable', {}, None)
            return self.fetch(url)
        scan = collect(self.root, download=flaky, now=NOW)
        self.assertEqual(len(set(hits)), 1)
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [2, 8])
        self.assertEqual(scan['keyword_horses'], 3)
        keywords = scan['sources'][1]
        self.assertEqual((keywords['attempts'], keywords['ok'], keywords['retries']), (1, 1, 2))
        self.assertEqual(apply(self.root, scan)['status'], 'success')

    def test_keyword_restrictions_do_not_retry_or_expose_the_request_url(self):
        for code in (401, 403, 429):
            hits = []
            def denied(url):
                if urlsplit(url).hostname == 'news.google.com':
                    hits.append(url)
                    raise HTTPError(url, code, 'denied', {}, None)
                return self.fetch(url)
            scan = collect(self.root, download=denied, now=NOW)
            self.assertEqual(len(hits), 1)
            self.assertEqual(scan['keyword_horses'], 0)
            self.assertIn(f'HTTP {code}', scan['sources'][1]['detail'])
            self.assertNotIn(hits[0], str(scan['sources']))
            self.assertEqual(apply(self.root, scan)['status'], 'partial')

    @patch('track_news.time.sleep')
    def test_last_success_persists_when_every_source_later_fails(self, sleep):
        scan = collect(self.root, download=self.fetch, now=NOW)
        apply(self.root, scan)

        def offline(url):
            raise OSError()

        later = NOW.replace(day=7)
        failed = collect(self.root, '[bad', download=offline, now=later)
        self.assertEqual(sleep.call_count, 2)
        self.assertEqual(apply(self.root, failed)['status'], 'failed')
        apply(self.root, scan)
        meta = read(self.root / 'data/news_sync_meta.json', {})
        self.assertEqual(
            (meta['last_attempt_at'], meta['last_success_at']), (later.isoformat(), NOW.isoformat())
        )
        self.assertEqual(meta['keyword_horses'], 0)

    def test_review_requires_original_identity_and_distinguishes_event_from_publication(self):
        scan = collect(self.root, download=self.fetch, now=NOW)
        apply(self.root, scan)
        row = next(r for r in scan['media'] if 'google.com' in r['source_url'])
        args = (self.root, row['id'], 1, '牧场确认シュガークン已到场。')
        with self.assertRaises(ValueError):
            review(*args, event_date='2026-12-01')
        with self.assertRaises(ValueError):
            review(
                *args, event_date='2026-12-01', source_url='http://publisher.test/unsafe', source_name='牧场'
            )
        with self.assertRaises(ValueError):
            review(*args, event_date='2026-12-08', source_url='https://stud.test/notice', source_name='牧场')
        with patch('track_news.build'):
            self.assertEqual(
                review(
                    *args, event_date='2026-12-01', source_url='https://stud.test/notice', source_name='牧场'
                ),
                'published',
            )
            self.assertEqual(review(*args, event_date='2026-12-01'), 'duplicate')
        item = read(self.root / 'data/horse_news.json', {})['events'][-1]
        self.assertEqual(
            (item['date'], item['published_at'], item['date_kind']), ('2026-12-01', '2026-12-05', 'event')
        )
        self.assertEqual(
            next(r for r in read(self.root / MEDIA_QUEUE, {})['items'] if r['id'] == row['id'])['horse_ids'],
            [2],
        )
        with patch('track_news.build'):
            self.assertEqual(
                review(
                    self.root,
                    row['id'],
                    2,
                    '繁殖牧场发来サーマルソアリング的近照。',
                    publication_only=True,
                    source_url='https://stud.test/notice',
                    source_name='牧场',
                ),
                'published',
            )
        item = read(self.root / 'data/horse_news.json', {})['events'][-1]
        self.assertEqual(item['date_kind'], 'publication')
        self.assertNotIn('event_date', item)


if __name__ == '__main__':
    unittest.main()
