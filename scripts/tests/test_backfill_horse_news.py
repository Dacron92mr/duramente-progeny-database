from datetime import date
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backfill_horse_news as history

HORSE = dict(
    id=1,
    name='テストホース',
    breeding_role='Stud Record',
    netkeiba_id='2019105556',
    dam_netkeiba_id='other',
    achievement_class=None,
)
NEWS = 'https://news.netkeiba.com/?pid=news_view&no=1234'
ARCHIVE = '<meta property="og:url" content="https://db.netkeiba.com/horse/2019105556/" /> _data.keyword = "テストホース";'
DAY = date(2026, 12, 7)


def page(links=(), end=False):
    elements = [
        f'<a href="https://news.sp.netkeiba.com/?pid=news_view&amp;no={i}" title="{name}"></a>'
        for i, name in links
    ]
    if end:
        elements.append('<span id="last_page"></span>')
    return 'news(' + json.dumps(elements) + ');'


class HistoryTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.data = self.root / 'data'
        self.data.mkdir()
        for name, value in [
            ('horses', [HORSE]),
            ('black_type_siblings', {}),
            ('notable_siblings', {}),
            ('horse_news', {'events': []}),
        ]:
            history.save_json(self.data / f'{name}.json', value)

    def test_queue_requires_shared_dam_and_distinct_identity(self):
        horses = [HORSE] + [
            dict(HORSE, id=i, name=f'馬{i}', netkeiba_id=str(i), breeding_role=None, dam_netkeiba_id=str(i))
            for i in range(2, 10)
        ]
        horses[5]['achievement_class'] = 'G2'
        horses[6]['breeding_role'] = 'Progeny Record'
        sibling = dict(netkeiba_id='888', name='大姉', evidence=[dict(grade='JpnI', finish=1)])
        black = {
            'dams': {
                '2': [sibling],
                '3': [dict(sibling, evidence=[dict(grade='G1', finish=2)])],
                '4': [dict(sibling, netkeiba_id='4')],
                '5': [dict(sibling, localId=5)],
            }
        }
        notable = {'dams': {
            '8': [dict(sibling, relation='maternal_aunt', role='姨母')],
            '9': [sibling],
        }}
        result = history.make_queue(horses, black, notable)
        self.assertEqual(
            [(h['horse_id'], h['tier']) for h in result], [(1, 1), (2, 1), (9, 1), (6, 2), (7, 3)]
        )
        self.assertIn('champion_sibling:大姉', result[1]['reasons'])

    def test_performance_visit_includes_local_and_exchange_wins_across_tiers(self):
        horses = [dict(HORSE, id=i, name=f'馬{i}', breeding_role=None) for i in range(9)]
        horses[0]['breeding_role'] = 'Stud Record'
        grades = {0: ['JpnIII'], 1: ['地方重赏'], 2: ['J.G2'], 3: ['L'],
                  4: ['OP'], 5: ['3胜级'], 6: ['2胜级'], 7: ['地方条件']}
        horses[8]['achievement_class'] = 'Listed'
        result = history.make_queue(horses, {}, {}, grades)
        self.assertEqual([(r['horse_id'], r['tier'], r['reasons'][-1]) for r in result], [
            (0, 1, 'graded_winner'), (1, 2, 'graded_winner'), (2, 2, 'graded_winner'),
            (3, 2, 'listed_winner'), (4, 2, 'open_winner'), (5, 2, 'three_win_class_winner'),
            (8, 2, 'listed_winner'),
        ])

    def test_identity_and_page_shape_checked(self):
        horse = history.queue(self.root)[0]
        history.verify_archive(ARCHIVE, horse)
        for field in ('テストホース', '2019105556'):
            with self.assertRaisesRegex(ValueError, 'identity'):
                history.verify_archive(ARCHIVE.replace(field, '別馬'), horse)
        for markup in (
            '<b>login</b>',
            'news([""]); console.log("other")',
            'news({})',
            'news(["<li>moved</li>"])',
        ):
            with self.assertRaises(ValueError):
                history.scan_page(Mock(get=Mock(return_value=markup)), horse, 1)
        articles, end = history.scan_page(
            Mock(
                get=Mock(
                    return_value=page(
                        [
                            (1234, 'テストホースが牧場で種牡馬入り'),
                            (456, '別馬が骨折'),
                            (789, 'テストホース 京都で勝利'),
                        ],
                        True,
                    )
                )
            ),
            horse,
            1,
        )
        row = {'identity': history.identity(horse)}
        history.classify_titles(row, articles)
        self.assertEqual(
            (len(articles), end, len(row['candidates']), row['candidates'][0]['url']), (3, True, 2, NEWS)
        )

    def test_group_show_and_gate_exam_headlines_remain_identity_review_only(self):
        markup = page(
            [
                (111, '美浦のゲート試験合格馬'),
                (222, 'LEXスタッドが展示会を開催'),
                (1234, 'テストホースは復帰へ'),
                (444, '別馬が重賞勝利'),
            ],
            True,
        )
        client = Mock(get=Mock(side_effect=[ARCHIVE, markup]))
        history.scan(self.root, 1, 1, 1, client, stallions_only=True)
        (row,) = history.review_status(self.root)
        self.assertEqual(row['leads'], 3)
        self.assertEqual(row['pending'], [NEWS])
        self.assertEqual(len(row['awaiting_identity']), 2)
        history.record_decision(self.root, 1, NEWS, '报道没有实际日期。', 'date_unconfirmed')
        (reviewed,) = history.review_status(self.root)
        self.assertEqual((reviewed['pending'], reviewed['awaiting_event_date']), ([], [NEWS]))
        self.assertEqual(history.read(self.data / 'horse_news.json')['events'], [])
        self.assertIn('1', history.read(self.root / history.LEDGER)['horses']['1']['group_headlines_checked'])

    def test_checkpoint_retry_and_editorial_decision_survive_revisit(self):
        first = Mock(
            get=Mock(
                side_effect=[
                    ARCHIVE,
                    page([(1234, 'テストホースが復帰')]),
                    history.SourceUnavailable('robots disallow this endpoint'),
                ]
            )
        )
        history.scan(self.root, 1, 1, 2, first)
        state = history.read(self.root / history.LEDGER)['horses']['1']
        self.assertEqual((state['next_page'], state['status']), (2, 'source_unavailable'))
        retry = Mock(get=Mock(side_effect=[ARCHIVE, page(end=True)]))
        history.scan(self.root, 1, 1, 2, retry)
        self.assertIn('page=2', retry.get.call_args.args[0])
        history.record_decision(self.root, 1, NEWS, '文章讲的是它的半弟。')
        revisit = Mock(get=Mock(side_effect=[ARCHIVE, page([(1234, 'テストホースが復帰')], True)]))
        history.scan(self.root, 1, 1, 1, revisit, restart=True)
        (row,) = history.review_status(self.root)
        self.assertEqual((row['leads'], row['pending'], row['archive']), (1, [], 'archive_end'))

    def test_review_checks_actual_date_and_identity_then_populates_both_feeds(self):
        rec = dict(
            horse_id=1,
            netkeiba_id=HORSE['netkeiba_id'],
            source_url=NEWS,
            source_name='牧場',
            event_date='2025-01-02',
            published_at='2025-01-05',
            event_kind='reported_update',
            title='テストホース练马师带它在草场散步。',
            identity_evidence='名称、母马和本地编号吻合。',
            date_evidence='原文明记1月2日。',
            supporting_sources=['https://stud.example/notice'],
        )
        for edit in [
            dict(netkeiba_id='0000000000'),
            dict(event_date='2025-01-06'),
            dict(published_at='2027-01-01'),
            dict(date_evidence=''),
            dict(event_kind='race_win'),
            dict(supporting_sources=['javascript:void(0)']),
            dict(supporting_sources='https://invalid.example/'),
            dict(source_url='https://news.google.com/rss/item'),
        ]:
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                history.ingest(self.root, [rec, dict(rec, **edit)], DAY)
            self.assertEqual(history.read(self.data / 'horse_news.json')['events'], [])
        self.assertEqual(history.ingest(self.root, [rec], DAY), 1)
        alias = dict(
            rec, source_url='https://news.sp.netkeiba.com/?no=1234&pid=news_view&rf=horse', title='同篇改写'
        )
        self.assertEqual(history.ingest(self.root, [alias], DAY), 0)
        (item,) = history.read(self.data / 'updates.json')['events']
        self.assertEqual(
            (item['event_date'], item['published_at'], item['historical']), ('2025-01-02', '2025-01-05', True)
        )
        (profile,) = history.read(self.data / 'horse_news/1.json')['1']
        self.assertEqual(
            (profile['date'], profile['supporting_sources']), (rec['event_date'], rec['supporting_sources'])
        )
        self.assertEqual(history.read(self.data / 'updates_recent.json')['events'], [])
        self.assertEqual(item['category'], 'news')
        sale = dict(
            rec,
            source_url='https://stud.example/auction',
            event_kind='progeny_sale',
            title='テストホース首批孩子来到拍卖场。',
        )
        self.assertEqual(history.ingest(self.root, [sale], DAY), 1)
        archived = {
            e['event_kind']: e['category'] for e in history.read(self.data / 'updates.json')['events']
        }
        self.assertEqual(archived, {'reported_update': 'news', 'progeny_sale': 'career'})

    def test_interview_uses_publication_date_without_inventing_a_milestone(self):
        # Reviewed interviews can also cover horses outside the automatic search queue.
        history.save_json(self.data / 'horses.json', [dict(HORSE, breeding_role=None)])
        self.assertEqual(history.queue(self.root), [])
        report = dict(horse_id=1, netkeiba_id=HORSE['netkeiba_id'], published_at='2021-05-26',
                      supporting_sources=['https://example.org/interview'],
                      date_kind='publication', event_kind='reported_update', source_url=NEWS,
                      source_name='通信社', title='テストホース德比赛前采访。', date_evidence='报道日期。',
                      identity_evidence='采访中具名且赛历一致。')
        for edit in [dict(netkeiba_id='123'), dict(event_date='2021-05-25'), dict(published_at=None), dict(date_kind='other'),
                     dict(event_kind='retirement'), dict(published_at='2031-05-26')]:
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                history.ingest(self.root, [dict(report, **edit)], DAY)
        self.assertEqual(history.ingest(self.root, [report, report], DAY), 1)
        self.assertEqual(history.ingest(self.root, [report], DAY), 0)
        (item,) = history.read(self.data / 'updates.json')['events']
        self.assertIsNone(item['event_date'])
        self.assertEqual(item['supporting_sources'], report['supporting_sources'])
        self.assertEqual((item['date_kind'], item['published_at'], item['historical']),
                         ('publication', '2021-05-26', True))
        self.assertEqual(history.read(self.data / 'updates_recent.json')['events'], [])
        (profile,) = history.read(self.data / 'horse_news/1.json')['1']
        self.assertEqual((profile['date_kind'], profile['date']), ('publication', '2021-05-26'))

    def test_dated_official_record_can_omit_unknown_publication_date(self):
        report = dict(horse_id=1, netkeiba_id=HORSE['netkeiba_id'], event_date='2025-09-28',
                      event_kind='equestrian_result', source_url='https://example.org/result.pdf',
                      source_name='赛事主办方', title='テストホース首次参加盛装舞步。', date_evidence='赛会日期见成绩表。',
                      identity_evidence='竞赛原名与父母皆相符。')
        self.assertEqual(history.ingest(self.root, [report], DAY), 1)
        (entry,) = history.read(self.data / 'horse_news.json')['events']
        self.assertNotIn('published_at', entry)
        self.assertEqual(entry['date'], '2025-09-28')
        with self.assertRaises(ValueError):
            history.ingest(self.root, [dict(report, event_date='2027-09-28')], DAY)

    def test_public_archive_client_respects_robots_before_and_between_requests(self):
        from unittest.mock import patch

        clock = [0]
        calls = []

        def open_request(request, timeout):
            url = request.full_url
            calls.append((url, clock[0]))
            content = (
                b'User-agent: *\nRequest-rate: 1/6\nDisallow: /private'
                if url.endswith('/robots.txt')
                else b'ok'
            )
            response = Mock(url=url)
            response.read.return_value = content
            response.headers.get_content_charset.return_value = 'utf-8'
            return response

        client = history.Client(min_interval=2, opener=open_request)
        with patch('weekly_sync.time.monotonic', side_effect=lambda: clock[0]), patch(
            'weekly_sync.time.sleep', side_effect=lambda seconds: clock.__setitem__(0, clock[0] + seconds)
        ):
            self.assertEqual(client.get('https://example.test/a'), 'ok')
            self.assertEqual(client.get('https://example.test/b'), 'ok')
            with self.assertRaisesRegex(history.SourceUnavailable, 'robots disallow'):
                client.get('https://example.test/private')
        self.assertEqual([t for _, t in calls], [0, 6, 12])
        self.assertIsNone(
            history.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://other.test/path')
        )

    def test_head_page_preserves_deep_cursor_on_success_and_error(self):
        client = Mock(get=Mock(side_effect=[ARCHIVE, *[page([(n, '記事')]) for n in range(1, 7)]]))
        history.scan(self.root, 1, 1, 6, client)

        def state():
            return history.read(self.root / history.LEDGER)['horses']['1']

        self.assertEqual(state()['next_page'], 7)
        history.scan(
            self.root, 1, 1, 1, Mock(get=Mock(side_effect=[ARCHIVE, page([(8, '近況')])])), restart=True
        )
        self.assertEqual((state()['next_page'], state()['status']), (7, 'more_pages'))
        history.scan(
            self.root, 1, 1, 1, Mock(get=Mock(side_effect=history.SourceUnavailable('offline'))), restart=True
        )
        self.assertEqual(
            (state()['next_page'], state()['status'], state()['revisit_error']), (7, 'more_pages', 'offline')
        )
        resume = Mock(get=Mock(side_effect=[ARCHIVE, page(end=True)]))
        history.scan(self.root, 1, 1, 1, resume)
        self.assertIn('page=7', resume.get.call_args.args[0])
        self.assertNotIn('revisit_error', state())
        self.assertEqual(state()['status'], 'archive_end')

    def test_cached_unmatched_titles_can_be_reclassified_without_network(self):
        from unittest.mock import patch

        client = Mock(get=Mock(side_effect=[ARCHIVE, page([(32, 'テストホースの幼駒')], True)]))
        history.scan(self.root, 1, 1, 1, client)
        ledger = self.root / history.LEDGER
        horse = history.read(ledger)['horses']['1']
        self.assertEqual(horse['article_pages']['1'], ['32'])
        self.assertEqual(horse['candidates'], [])
        with patch.dict(history.TOPICS, {'foaling': '幼駒'}):
            history.recheck(self.root)
        (rec,) = history.read(ledger)['horses']['1']['candidates']
        self.assertEqual((rec['topics'], rec['identity_match']), (['foaling'], 'named'))
        # Legacy checkpoints can add title metadata without rewinding the archive or changing its last page.
        db = history.read(ledger)
        db['horses']['1'].pop('article_pages')
        history.save_json(ledger, db)
        history.scan(
            self.root,
            1,
            1,
            1,
            Mock(get=Mock(side_effect=[ARCHIVE, page([(32, 'テストホースの幼駒')], True)])),
            capture=True,
        )
        horse = history.read(ledger)['horses']['1']
        self.assertEqual(
            (horse['next_page'], horse['status'], horse['article_pages']), (2, 'archive_end', {'1': ['32']})
        )
