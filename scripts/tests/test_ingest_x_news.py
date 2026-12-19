import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ingest_x_news as x
from x_news_issue import eligible_event, parse_issue

POST = 'https://x.com/shiraoifarm/status/2005111598365761627'
ID = '2005111598365761627'
ICON = dict(id=8, name='アイコンテーラー', netkeiba_id='2018104240')
PHOTO = 'https://x.com/nxm7e/status/2133494713139483065'
CAPTION = 'アイコンT当歳(牝、父エピファネイア)'
BOOK = 'https://www.studbook.jp/users/ja/SearchBameiList?initial_forward=Icon'
HORSES = [
    dict(id=36, name='サーマルソアリング', name_en='Thermal Soaring', dam='トータルヒート',
         birth_year=2020, netkeiba_id='2020102688', hkjc_name_zh='熱力滑翔'),
    dict(id=41, name='リバーライト', name_en='River Light', dam='トータルヒート', birth_year=2022, netkeiba_id='101'),
    dict(id=497, name='Daiya', name_en='Daiya', dam='Bulbinella', birth_year=2019, foal_birth_date='2019-08-12'),
]


def official(text='牧場からサーマルソアリングの様子です。', handle='shiraoifarm', reference=False):
    return lambda url: {'url': f'https://x.com/{handle}/status/{x.post_id(url)}', 'handle': handle,
                        'author_name': '白老ファーム', 'text': text, 'reference': reference}


def unavailable(url):
    raise x.MetadataUnavailable('oembed_http_404')


class XNewsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = Path(self.temp.name) / 'data'
        self.data.mkdir()
        x.save_json(self.data / 'horses.json', HORSES)

    def stored(self, name, key):
        return x.read_json(self.data / name, {key: []})[key]

    def run_post(self, url=POST, **kw):
        kw.setdefault('fetcher', official())
        if kw.get('reviewed') and 'note' not in kw:
            name = ('アイコンテーラー' if '/nxm7e/' in url else 'リバーライト' if kw.get('horse') == '#41'
                    else 'Daiya' if kw.get('horse') == 'Daiya' else '热力滑翔')
            kw['note'] = name + '在牧场的近照。'
        return x.ingest_x_post(url, data_dir=self.data, **kw)

    def icon_catalogue(self):
        x.save_json(self.data / 'horses.json', HORSES + [ICON])
        (self.data / 'horses').mkdir()
        foal = dict(result_year=2026, birth_date='2026. 3.13', sex='♀', sire_name='エピファネイア（ＪＰＮ）')
        book = dict(role='broodmare', source_name='Japan Stud Book', studbook_url=BOOK, foals=[foal])
        x.save_json(self.data / 'horses/8.json', dict(horse=ICON, stud=[book]))

    def test_foal_call_name_is_related_only_and_bound_to_verified_original(self):
        mare = dict(id=675, name='コンセンティメント', netkeiba_id='1234')
        x.save_json(self.data / 'horses.json', [mare])
        text = 'コンセちゃん🐴💕 今日から日中放牧がスタート！ #ジャックドール産駒'
        handle = 'tohoku_bokujo'
        url = 'https://x.com/tohoku_bokujo/status/2123657600302711056'
        result = self.run_post(url, fetcher=official(text, handle), reviewed=True, require_horse_match=True)
        self.assertEqual((result['status'], result['matched_horse_ids'], result['related_horse_ids']),
                         ('pending', [], [675]))
        self.assertIn('publisher_nickname_requires_evidence', result['reasons'])
        for author, caption, ref, link in [
            ('shiraoifarm', text, False, url.replace(handle, 'shiraoifarm')),
            (handle, text, False, url.replace(handle, 'other')),
            (handle, text, True, url), (handle, 'コンセちゃん🐴', False, url),
            (handle, 'ニセコンセちゃん #ジャックドール産駒', False, url),
            (handle, text, False, url.replace('2123657600302711056', '1801933320244355292')),
        ]:
            with self.subTest(author=author, caption=caption, ref=ref, link=link):
                row = self.run_post(link, fetcher=official(caption, author, ref), origin='watch',
                                    require_horse_match=True)
                self.assertEqual(row['status'], 'ignored')
                self.assertFalse(row['related_horse_ids'])
        self.assertFalse(self.stored('horse_news.json', 'events'))

    def test_nickname_only_farm_video_needs_an_independent_link(self):
        mare = dict(id=617, name='ジェルメ', netkeiba_id='2019102501')
        x.save_json(self.data / 'horses.json', [mare])
        url = 'https://x.com/kmym_bokujo/status/1904822917520908440'
        kwargs = dict(fetcher=official('マイちゃん pic.twitter.com/clip', 'kmym_bokujo'),
                      origin='watch', require_horse_match=True)
        lead = self.run_post(url, **kwargs)
        self.assertEqual((lead['status'], lead['matched_horse_ids'], lead['related_horse_ids']),
                         ('pending', [], [617]))
        self.assertEqual(self.run_post(url, horse='617', reviewed=True, note='母女近况', **kwargs)['status'],
                         'pending')
        self.assertFalse(self.stored('horse_news.json', 'events'))

    def test_unlabelled_watch_media_waits_for_thread_evidence_without_guessing(self):
        url = 'https://x.com/ous_vet_horse/status/1833420895492215186'
        args = dict(origin='watch', require_horse_match=True,
                    fetcher=official('pic.twitter.com/PncW2aT0Ef', 'ous_vet_horse'))
        first = self.run_post(url, **args)
        self.assertEqual(first['status'], 'pending')
        self.assertIn('media_requires_thread_review', first['reasons'])
        self.assertFalse(self.run_post(url, **args)['changed'])
        row, = self.stored('horse_news_pending.json', 'items')
        self.assertEqual((row['matched_horse_ids'], row['related_horse_ids']), ([], []))
        self.assertEqual(row['source_url'], url)
        unknown = self.run_post(url.replace('ous_vet_horse', 'other'), origin='watch',
                                require_horse_match=True, fetcher=official('pic.twitter.com/ab', 'other'))
        self.assertEqual(unknown['status'], 'ignored')
        self.assertFalse(self.stored('horse_news.json', 'events'))

    def test_farm_caption_resolves_from_verified_publisher_without_horse_hint(self):
        self.icon_catalogue()
        def author(url):
            return dict(official(CAPTION, 'nxm7e')(url), author_name='Hokkaido Racing Partners LLC')
        pending = self.run_post(PHOTO, origin='watch', require_horse_match=True, fetcher=author)
        self.assertEqual((pending['matched_horse_ids'], pending['reasons']), ([8], ['editor_review_required']))
        self.assertFalse(self.stored('horse_news.json', 'events'))
        event = dict(action='opened', issue=dict(number=17, title='[X 近况] 近照', body='### 原帖链接\n' + PHOTO))
        issue = parse_issue(event)
        issue.setdefault('note', '')
        self.assertIn('missing_summary', self.run_post(**issue, reviewed=True, fetcher=author)['reasons'])
        issue['note'] = '牧场分享了アイコンテーラー初仔的近照。'
        result = self.run_post(**issue, reviewed=True, fetcher=author)
        self.assertEqual(result['status'], 'published')
        row, = self.stored('horse_news.json', 'events')
        self.assertEqual((row['horse_id'], row['netkeiba_id'], row['source_review']), (8, '2018104240', 'known_publisher'))
        self.assertEqual(row['source_name'], 'Hokkaido Racing Partners LLC · @nxm7e')
        self.assertEqual(row['supporting_sources'], [BOOK])
        self.assertEqual((row['date_kind'], row['published_at']), ('publication', '2026-12-17'))
        self.assertNotIn('event_date', row)
        self.assertFalse(self.stored('horse_news_pending.json', 'items'))
        self.assertEqual(self.run_post(PHOTO, reviewed=True, fetcher=author)['status'], 'duplicate')

    def test_alias_is_neither_a_global_name_nor_proof_of_authorship(self):
        self.icon_catalogue()
        for text, handle, reference in [
            (CAPTION, 'shiraoifarm', False), (CAPTION, 'another_farm', False),
            (CAPTION, 'nxm7e', True), ('アイコンTシャツを牧場で販売', 'nxm7e', False),
            ('マイアイコンT当歳', 'nxm7e', False), ('母アイコンT、父エピファネイア', 'nxm7e', False),
            ('アイコンTxコントレイル。', 'nxm7e', False), ('アイコンT', 'nxm7e', False),
        ]:
            with self.subTest(text=text, account=handle):
                result = self.run_post(PHOTO.replace('nxm7e', handle), reviewed=True,
                                       fetcher=official(text, handle, reference))
                self.assertEqual((result['matched_horse_ids'], result['status']), ([], 'pending'))
        for options in [dict(fetcher=unavailable, source_text=CAPTION),
                        dict(fetcher=official('写真', 'nxm7e'), note=CAPTION),
                        dict(fetcher=official(CAPTION, 'shiraoifarm'))]:
            self.assertEqual(self.run_post(PHOTO, reviewed=True, **options)['matched_horse_ids'], [])
        self.assertFalse(self.stored('horse_news.json', 'events'))

    def test_foal_year_and_conflicting_stud_book_details(self):
        self.icon_catalogue()
        url = 'https://x.com/nxm7e/status/2034941631351464385'
        text = 'アイコンＴ2026（牝、父エピファネイア、2026年3月13日生）'
        for wrong in (text.replace('牝', '牡'), text.replace('エピファネイア', 'ドレフォン'), text.replace('13日', '12日')):
            result = self.run_post(url, reviewed=True, fetcher=official(wrong, 'NXM7E'))
            self.assertIn('foal_details_require_review', result['reasons'])
        self.assertFalse(self.stored('horse_news.json', 'events'))
        self.assertEqual(self.run_post(url, reviewed=True, fetcher=official(text, 'NXM7E'))['horse_id'], 8)
        row, = self.stored('horse_news.json', 'events')
        self.assertEqual((row['published_at'], row['supporting_sources']), ('2026-03-20', [BOOK]))
        self.assertNotIn('event_date', row)

    def test_same_thread_media_already_attached_is_not_new_news(self):
        self.icon_catalogue()
        reply = 'https://x.com/nxm7e/status/2034959260120227916'
        prior = dict(horse_id=8, source_url='https://x.com/nxm7e/status/2034941631351464385',
                     supporting_sources=[BOOK, reply], id='march')
        x.save_json(self.data / 'horse_news.json', dict(events=[prior]))
        result = self.run_post(reply, reviewed=True, fetcher=official('pic.twitter.com/example', 'nxm7e'))
        self.assertEqual((result['status'], result['horse_id']), ('duplicate', 8))
        self.assertEqual(self.stored('horse_news.json', 'events'), [prior])
        self.assertFalse(self.stored('horse_news_pending.json', 'items'))

    def test_url_normalization_and_rejections(self):
        self.assertEqual(x.canonical_url('https://mobile.twitter.com/shiraoifarm/status/' + ID + '/photo/1?s=20'), POST)
        self.assertEqual(x.post_id('https://x.com/i/web/status/' + ID), ID)
        for url in ('http://x.com/a/status/1', 'https://a.x.com/b/status/11', 'https://x.com:443/a/status/1',
                    'https://x.com@127.0.0.1/a/status/1', 'https://x.com/a/status/no', 'https://x.com/s/status/0001',
                    'https://x.com/home/status/1', 'https://x.com/s/status/9999999999999999999'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                x.canonical_url(url)

    def test_official_only_redirect(self):
        redirect = x.OfficialRedirect()
        req = Request('https://publish.twitter.com/oembed')
        target = 'https://publish.x.com/oembed?url=abc'
        self.assertEqual(redirect.redirect_request(req, None, 301, '', {}, target).full_url, target)
        for target in ('https://example.org/oembed', 'https://publish.x.com/other', 'http://publish.x.com/oembed'):
            self.assertIsNone(redirect.redirect_request(req, None, 301, '', {}, target))

    def test_oembed_parse_html_and_reject_author_or_post_mismatch(self):
        record = dict(author_url='https://x.com/shiraoifarm', author_name='白老ファーム', url=POST,
                      html='<blockquote><p>放牧<br>サーマルソアリング&amp;仲間 <a href="https://t.co/A">pic.twitter.com/A</a></p>—信用しない日付</blockquote>')
        opener = Mock()
        with patch.object(x, 'build_opener', return_value=opener):
            def respond(value):
                opener.open.return_value = io.BytesIO(json.dumps(value).encode())
                return x.fetch_metadata(POST)
            meta = respond(record)
            self.assertIn('放牧 サーマルソアリング&仲間', meta['text'])
            self.assertNotIn('日付', meta['text'])
            self.assertFalse(meta['reference'])
            self.assertTrue(respond(dict(record, html='<p>引用 <a href="https://t.co/A">https://t.co/A</a></p>'))['reference'])
            for edit in (dict(url=POST[:-1] + '2'), dict(author_url='https://x.com/other'), dict(html='<p></p>')):
                with self.assertRaises(x.MetadataUnavailable):
                    respond(dict(record, **edit))
            opener.open.side_effect = HTTPError(x.OEMBED, 429, 'rate limited', {}, None)
            with self.assertRaisesRegex(x.MetadataUnavailable, 'oembed_http_429'):
                x.fetch_metadata(POST)

    def test_jst_disclosure_can_differ_from_event_date(self):
        self.assertEqual(x.disclosure_time(ID).isoformat(timespec='milliseconds'), '2025-12-28T12:00:32.879+09:00')
        result = self.run_post(event_date='2025-12-27', reviewed=True, rebuild=True)
        self.assertEqual(result['status'], 'published')
        row, = self.stored('horse_news.json', 'events')
        self.assertEqual((row['event_date'], row['published_at']), ('2025-12-27', '2025-12-28'))
        archive, = self.stored('updates.json', 'events')
        self.assertEqual((archive['event_date'], archive['published_at'], archive['historical']),
                         ('2025-12-27', '2025-12-28', True))
        self.assertEqual(x.read_json(self.data / 'horse_news/4.json', {})['36'][0]['source_url'], POST)

    def test_unknown_event_time_and_planned_date(self):
        self.run_post(reviewed=True)
        record, = self.stored('horse_news.json', 'events')
        self.assertNotIn('event_date', record)
        self.assertIn('发布日期', record['date_basis'])
        from build_updates import build
        feed = build(self.data.parent, '2025-12-28')
        report, = feed['events']
        self.assertEqual((report['event_date'], report['date_kind'], report['published_at']), (None, 'publication', '2025-12-28'))
        self.assertTrue(report['historical'])  # This fixture entered the catalogue long after disclosure.
        from build_updates import recent_edition
        recent = recent_edition([dict(report, historical=False)], '2025-12-28')
        self.assertEqual(recent['events'][0]['id'], report['id'])
        self.assertEqual(x.read_json(self.data / 'horse_news/4.json', {})['36'][0]['date_kind'], 'publication')
        result = self.run_post(POST[:-1] + '3', reviewed=True, event_date='2026-01-05')
        self.assertIn('future_event_requires_planned_note', result['reasons'])
        planned = self.run_post(POST[:-1] + '3', reviewed=True, event_date='2026-01-05', note='热力滑翔所在牧场预定在 1 月 5 日开放参观。')
        self.assertEqual(planned['status'], 'published')
        scheduled = self.stored('horse_news.json', 'events')[-1]
        self.assertEqual((scheduled['date_kind'], scheduled['date'], scheduled['scheduled_for']), ('publication', '2025-12-28', '2026-01-05'))
        self.assertNotIn('event_date', scheduled)
        past_plan = next(e for e in build(self.data.parent, '2026-02-01')['events'] if e.get('scheduled_for'))
        self.assertIsNone(past_plan['event_date'])
        self.assertEqual((past_plan['published_at'], past_plan['scheduled_for']), ('2025-12-28', '2026-01-05'))
        with self.assertRaises(ValueError):
            self.run_post(event_date='2025-02-31')

    def test_rss_candidates_and_offline_notes_never_reach_formal_news(self):
        args = dict(origin='rss', fetcher=unavailable, source_text='サーマルソアリングの放牧です。', note='投稿人备注。')
        first, repeat = self.run_post(**args), self.run_post(**args)
        self.assertEqual((first['status'], repeat['changed']), ('pending', False))
        row, = self.stored('horse_news_pending.json', 'items')
        self.assertEqual(row['matched_horse_ids'], [36])
        self.assertNotIn('source_handle', row)
        self.assertNotIn('published_at', row)
        self.assertIn('id_timestamp_jst', row)
        self.assertEqual(row['note'], '投稿人备注。')
        self.assertEqual(self.stored('horse_news.json', 'events'), [])
        self.assertEqual(self.run_post()['status'], 'pending')
        self.assertEqual(self.run_post(reviewed=True)['status'], 'published')
        self.assertEqual(self.stored('horse_news_pending.json', 'items'), [])

    def test_duplicate_preserves_prior_editorial_and_legacy_id(self):
        legacy = dict(id='phase-two-key', horse_id=36, date='2025-12-28', netkeiba_id=HORSES[0]['netkeiba_id'], title='热力滑翔既有编辑稿',
                      source_url=POST.replace('x.com', 'twitter.com') + '?s=20', source_name='牧场')
        self.assertEqual(x.upsert_news(self.data, [legacy, legacy]), 1)
        self.assertEqual(self.run_post(reviewed=True, note='新备注')['status'], 'duplicate')
        self.assertEqual(self.stored('horse_news.json', 'events'), [legacy])
        with self.assertRaises(ValueError):
            x.upsert_news(self.data, [dict(legacy, horse_id=7)])

    def test_multi_horse_same_source_separate_review_and_english_or_chinese(self):
        fetcher = official('サーマルソアリングとリバーライトが馬場に出ました')
        self.assertIn('multiple_horses', self.run_post(fetcher=fetcher, reviewed=True)['reasons'])
        for hint, hid in [('Ｔｈｅｒｍａｌ　ＳＯＡＲＩＮＧ', 36), ('#41', 41)]:
            self.assertEqual(self.run_post(fetcher=fetcher, reviewed=True, horse=hint)['horse_id'], hid)
            if hid == 36:
                self.assertEqual(self.stored('horse_news_pending.json','items')[0]['unreviewed_horse_ids'], [41])
        self.assertFalse(self.stored('horse_news_pending.json', 'items'))
        self.assertEqual(len(self.stored('horse_news.json', 'events')), 2)
        self.assertEqual(x.identify(HORSES, '熱力滑翔', '')[0], {36})
        self.assertEqual(x.identify(HORSES, 'サーマルソアリングキング', '')[0], set())
        homonyms = HORSES + [dict(HORSES[0], id=500)]
        direct, _, hinted = x.identify(homonyms, 'サーマルソアリング', 'サーマルソアリング')
        self.assertEqual(direct, hinted)
        self.assertEqual(hinted, {36, 500})

    def test_dam_birth_year_and_pedigree_only(self):
        m, family, _ = x.identify(HORSES, 'トータルヒートの20は北海道で育成中', '')
        self.assertEqual(m, {36})
        self.assertIn(41, family)
        self.assertEqual(x.identify(HORSES, '母：トータルヒート', '')[:2], (set(), {36, 41}))
        result = self.run_post(fetcher=official('父 サーマルソアリング'), reviewed=True, horse='36')
        self.assertIn('horse_attribution_unconfirmed', result['reasons'])
        self.assertIn(36, result['related_horse_ids'])
        self.assertEqual(x.identify(HORSES, 'サーマルソアリング25', '')[:2], (set(), {36}))

    def test_quoted_and_unverified_account(self):
        fetcher = official('サーマルソアリング', handle='newfarm', reference=True)
        url = POST.replace('shiraoifarm', 'newfarm')
        self.assertIn('publisher_role_unverified', self.run_post(url, fetcher=fetcher, reviewed=True)['reasons'])
        bad = self.run_post(url, fetcher=fetcher, reviewed=True, horse='36', note='归属已核。', source_evidence=url+'?s=20')
        self.assertIn('independent_source_required', bad['reasons'])
        good = self.run_post(url, fetcher=fetcher, reviewed=True, horse='36', note='照料方发表了热力滑翔的放牧记录。',
                             source_evidence='https://farm.example.jp/horse/36')
        self.assertEqual(good['status'], 'published')
        self.assertEqual(self.stored('horse_news.json', 'events')[0]['supporting_sources'], ['https://farm.example.jp/horse/36'])

    def test_only_original_body_can_bind_horse_and_verified_original_is_authority(self):
        result = self.run_post(fetcher=official('牧場です'), note='サーマルソアリング', horse='36', reviewed=True)
        self.assertIn('horse_attribution_unconfirmed', result['reasons'])
        corroborated = self.run_post(POST[:-1] + '9', fetcher=official('牧場です'), note='牧场官网照片里的马是热力滑翔。',
                                     horse='36', source_evidence='https://farm.example.test/report', reviewed=True)
        self.assertEqual(corroborated['status'], 'published')
        bad = self.run_post(POST.replace('shiraoifarm', 'other'), reviewed=True)
        self.assertIn('submitted_author_mismatch', bad['reasons'])
        good = self.run_post('https://x.com/i/web/status/' + ID, reviewed=True)
        self.assertEqual((good['source_handle'], good['source_url']), ('@shiraoifarm', POST))

    def test_custom_data_location_rebuilds_only_that_location(self):
        alternate = self.data.parent / 'sandbox-archive'
        self.data.rename(alternate)
        self.data = alternate
        self.run_post(reviewed=True, rebuild=True)
        self.assertTrue((alternate / 'updates_recent.json').exists())
        self.assertFalse((alternate.parent / 'data').exists())

    def test_only_reviewed_and_fulfilled_kind_can_change_career_evidence(self):
        result = self.run_post(event_kind='retirement', event_date='2025-12-27')
        self.assertEqual(result['status'], 'pending')
        self.assertEqual(self.stored('horse_news_pending.json', 'items')[0]['requested_kind'], 'retirement')
        self.assertFalse(self.stored('horse_news.json', 'events'))
        self.run_post(event_kind='retirement', fetcher=official('サーマルソアリングは競走馬を引退しました。'),
                      reviewed=True, event_date='2025-12-27', rebuild=True)
        self.assertEqual(self.stored('updates.json', 'events')[0]['event_kind'], 'retirement')
        self.run_post(POST[:-1] + '1', event_kind='retirement', reviewed=True, event_date='2026-01-05',
                      note='牧场预定在1月5日让热力滑翔退役。')
        self.assertEqual(self.stored('horse_news.json', 'events')[-1]['event_kind'], 'reported_update')
        self.run_post(POST[:-1] + '2', event_kind='stud_arrival', reviewed=True, note='热力滑翔预定移往种马场。')
        self.assertEqual(self.stored('horse_news.json', 'events')[-1]['event_kind'], 'reported_update')
        with self.assertRaises(ValueError):
            self.run_post(event_kind='arbitrary')
        template = (Path(x.ROOT) / '.github/ISSUE_TEMPLATE/x-news.yml').read_text()
        self.assertEqual({line.rsplit(' / ', 1)[1] for line in template.splitlines() if '        - ' in line}, set(x.EDITORIAL_KINDS))

    def test_sparse_rss_original_and_verified_riding_name_decide_relevance(self):
        alias = dict(horse_id=36, netkeiba_id=HORSES[0]['netkeiba_id'], riding_name='ポケットロケット',
                     verified_at='2025-10-10', id='riding-36', title='馬術名の登録', date='2025-10-10',
                     source_url='https://riding.example.org/entry', source_name='馬術団体')
        x.save_json(self.data / 'horse_news.json', dict(events=[alias, dict(alias, id='wrong-identity', riding_name='ミズイロ', netkeiba_id='wrong'),
                                  dict(alias, id='unverified', riding_name='アオゾラ', verified_at=None)]))
        args = dict(source_text='Photo update', origin='rss', require_horse_match=True)
        matched = self.run_post(fetcher=official('ポケットロケットと障害飛越に参加しました。'), **args)
        self.assertEqual((matched['status'], matched['matched_horse_ids']), ('pending', [36]))
        for text in ('牧場の新しい道具です', 'ミズイロ', 'アオゾラ'):
            result = self.run_post(POST[:-1]+'2', fetcher=official(text), **args)
            self.assertEqual(result['status'], 'ignored')
        self.assertEqual(len(self.stored('horse_news_pending.json', 'items')), 1)
        related = self.run_post(POST[:-1]+'1', fetcher=official('母：サーマルソアリング'), **args)
        self.assertIn(36, related['related_horse_ids'])
        self.assertEqual(related['status'], 'auto_rejected')
        default = self.run_post(POST[:-1]+'4', fetcher=official('名前のない写真です。'))
        self.assertEqual(default['status'], 'pending')

    def test_sparse_offline_retries_protect_issue_notes_and_update_total(self):
        from track_news import MEDIA_QUEUE
        media = self.data.parent / MEDIA_QUEUE
        media.parent.mkdir(parents=True)
        x.save_json(media, {'items':[{'id':'media1'}, {'id':'media2'}]})
        meta_path = self.data/'news_sync_meta.json'
        original = {'last_attempt_at':'2026-01-01T12:00:00+09:00', 'last_success_at':'2025-12-31T12:00:00+09:00',
                    'sources':[{'key':'media','status':'ok'}]}
        x.save_json(meta_path, original)
        def verify(n):
            self.assertEqual(x.read_json(meta_path, {}), dict(original, pending_count=n))
        opts = dict(origin='rss', require_horse_match=True, source_text='Photo update')
        a, b = POST[:-1]+'1', POST[:-1]+'2'
        self.assertEqual(self.run_post(a, fetcher=unavailable, **opts)['status'], 'pending')
        verify(3)
        self.assertEqual(self.run_post(a, fetcher=official('別の馬です。'), **opts)['status'], 'ignored')
        verify(2)
        self.run_post(b, origin='issue-5', horse='36', note='回头核对照片。', fetcher=unavailable)
        verify(3)
        self.assertEqual(self.run_post(b, fetcher=official('名前のない写真です。'), **opts)['status'], 'ignored')
        verify(3)
        self.assertEqual(self.stored('horse_news_pending.json', 'items')[0]['note'], '回头核对照片。')
        self.assertEqual(self.run_post(b, reviewed=True, origin='issue-5')['status'], 'published')
        verify(2)
        x.save_json(meta_path, dict(original,pending_count=99))
        self.assertEqual(self.run_post(b, reviewed=True, origin='issue-5')['status'], 'duplicate')
        verify(2)

    def test_unnumbered_catalogue_identity(self):
        self.run_post(fetcher=official('Daiya is at the farm.'), horse='Daiya', reviewed=True)
        row = self.stored('horse_news.json', 'events')[0]
        self.assertEqual(row['catalog_identity'], {'name': 'Daiya', 'dam': 'Bulbinella', 'foal_birth_date': '2019-08-12'})

    def test_concurrent_independent_writers_and_duplicate_submission(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda i: self.run_post(POST[:-1] + str(i % 5), reviewed=True), range(10)))
        self.assertEqual(sum(r['status'] == 'published' for r in results), 5)
        self.assertEqual(len(self.stored('horse_news.json', 'events')), 5)

    @unittest.skipUnless(shutil.which('git') and shutil.which('jq'), 'requires Git and jq as used by Actions')
    def test_action_replays_after_competing_fast_forward(self):
        # Only local bare Git repositories participate. A second writer wins the first push.
        root = Path(self.temp.name)
        origin, work, rival = (root / name for name in ('origin.git', 'workflow', 'race'))
        real_git = shutil.which('git')
        def git(cwd, *args):
            return subprocess.run([real_git, *args], cwd=cwd, check=True, capture_output=True, text=True).stdout
        git(root, 'init', '--bare', str(origin))
        git(root, 'clone', str(origin), str(work))
        git(work, 'checkout', '-b', 'main')
        for name, email in [('user.name','Editor'),('user.email','test@example.invalid')]:
            git(work, 'config', name, email)
        (work / 'scripts/tests').mkdir(parents=True)
        (work / 'scripts/tests/test_ingest_x_news.py').write_text(
            'import json, pathlib, unittest\n'
            'class Published(unittest.TestCase):\n'
            '    def test_issue_survives_replay(self):\n'
            '        self.assertIn("issue", json.loads(pathlib.Path("data/shared.json").read_text()))\n'
        )
        (work / 'data').mkdir()
        (work / 'data/shared.json').write_text('[]')
        (work / 'scripts/ingest_x_news.py').write_text(
            'import json, pathlib\n'
            'p = pathlib.Path("data/shared.json")\n'
            'p.write_text(json.dumps(sorted(set(json.loads(p.read_text())) | {"issue"})))\n'
            'print(json.dumps({"status":"published"}))\n'
        )
        git(work, 'add', '.')
        git(work, 'commit', '-m', 'baseline')
        git(work, 'push', '-u', 'origin', 'main')
        git(root, 'clone', '-b', 'main', str(origin), str(rival))
        (rival / 'data/shared.json').write_text('["race"]')
        git(rival, 'add', 'data')
        git(rival, '-c', 'user.name=Race', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'race update')
        tools = root / 'tools'
        tools.mkdir()
        wrapper = tools / 'git'
        wrapper.write_text('#!/bin/bash\n'
                           'if [[ "$1" == push && ! -f "$MARKER" ]]; then\n'
                           '  touch "$MARKER"\n'
                           '  "$REAL_GIT" -C "$RIVAL" push origin main || exit 1\n'
                           'fi\nexec "$REAL_GIT" "$@"\n')
        wrapper.chmod(0o755)
        (tools / 'python').symlink_to(sys.executable)
        env = dict(os.environ, PATH=str(tools)+os.pathsep+os.environ['PATH'], REAL_GIT=real_git, RIVAL=str(rival),
                   MARKER=str(root/'raced'), BASE_BRANCH='main', RUNNER_TEMP=str(root),
                   GITHUB_EVENT_PATH=str(root/'issue.json'), GITHUB_STEP_SUMMARY=str(root/'summary'),
                   GITHUB_OUTPUT=str(root/'output'))
        subprocess.run(['bash', str(x.ROOT/'scripts/publish_x_issue.sh')], cwd=work, env=env,
                       check=True, capture_output=True, timeout=25)
        rows = json.loads(git(root, '--git-dir', str(origin), 'show', 'main:data/shared.json'))
        self.assertEqual(rows, ['issue', 'race'])
        self.assertEqual((root/'output').read_text().strip().splitlines(), ['status=published', 'changed=true'])
        self.assertEqual((root/'summary').read_text().count('收录结果'), 2)

    def test_issue_body_is_data_and_comment_is_exact(self):
        body = '### 原帖链接\r\n\r\n' + POST + '\r\n\r\n### 对应马匹\r\n\r\n_No response_\r\n\r\n### 一句话备注\r\n\r\n`echo hello`'
        issue = {'number': 12, 'title': '[X 近况] 照片', 'body': body}
        values = parse_issue(dict(action='opened', issue=issue))
        self.assertEqual(values, {'url': POST, 'horse': '', 'note': '`echo hello`', 'origin': 'issue-12'})
        kind = parse_issue(dict(action='opened', issue=dict(issue, body=body+'\n### 已核实的事项\n\n确认退役 / retirement')))
        self.assertEqual(kind['event_kind'], 'retirement')
        self.assertTrue(eligible_event(dict(action='created', issue=issue, comment={'body': '/收录'})))
        self.assertFalse(eligible_event(dict(action='created', issue=issue, comment={'body': '/收录全部'})))
        self.assertFalse(eligible_event(dict(action='opened', issue=dict(issue, pull_request={}))))
        with self.assertRaises(ValueError):
            parse_issue(dict(action='opened', issue=dict(issue, body=body + '\n### 原帖链接\nhttps://wrong.example')))
        with self.assertRaises(ValueError):
            self.run_post(note='a'*401)


if __name__ == '__main__':
    unittest.main()
