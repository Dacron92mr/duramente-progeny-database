"""Offline end-to-end review fixtures. No service key or publisher traffic."""
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'scripts'))
import deepseek_review_news as ds
from ingest_x_news import ingest_x_post
from news_evidence import Originals, article_text
from news_rating import assess
from track_news import merge_media, read, write, MEDIA_QUEUE

HORSES = {h['id']: h for h in read(ROOT/'data/horses.json', [])}
TEXT = 'マスカレードボールは1月15日に美浦の坂路で追い切り。4ハロンを59秒2、最後の1ハロンは14秒3。'
SUMMARY = '蒙面舞会在美浦坂路完成快操，4 弗隆用时 59.2 秒，最后 1 弗隆用时 14.3 秒。'
DRAFT = dict(decision='PUBLISH', reason='原文有训练记录', topic='workout', date_kind='event',
             event_date='2025-01-15', summary=SUMMARY, evidence=[TEXT], duplicate_of='')
CONFIRM = dict(decision='PUBLISH', reason='逐项相符', duplicate_of='')


class Review(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.archive = self.root/'data/horse_news.json'
        write(self.root/'data/horses.json', [HORSES[3], HORSES[11], HORSES[8]])
        write(self.archive, {'events': []})
        (self.root/'data/static-version.js').write_text('window.STATIC_DATA_VERSION = "old";')
        self.item = dict(id='media-abc', title='マスカレードボールの追い切り', horse_ids=[3],
                         source_url='https://www.radionikkei.jp/keiba_article/news/post_1.html',
                         source_name='ラジオNIKKEI', published_at='2025-01-15', topics=['plans'])
        self.original = dict(publisher='ラジオNIKKEI', url=self.item['source_url'], text=TEXT)
        mock_build = patch('deepseek_review_news.build')
        self.build = mock_build.start()
        self.addCleanup(mock_build.stop)

    def review(self, answers, fetch=None):
        self.api = Mock()
        self.api.ask.side_effect = answers
        return ds.run(self.root, self.api, fetch=fetch or (lambda row, horse: self.original))

    def test_request_json_and_provider_errors(self):
        api = ds.DeepSeek('fixture')
        result = {'choices':[{'finish_reason':'stop','message':{'content':json.dumps(CONFIRM)}}]}
        api.open = Mock(return_value=BytesIO(json.dumps(result).encode()))
        self.assertEqual(api.ask(ds.SYSTEM, {'title':'data'}), CONFIRM)
        request, = api.open.call_args.args
        self.assertEqual(request.full_url, 'https://api.deepseek.com/chat/completions')
        data = json.loads(request.data)
        self.assertEqual(data['model'], 'deepseek-chat')
        self.assertEqual(data['response_format'], {'type':'json_object'})
        self.assertEqual(data['temperature'], .2)
        self.assertNotIn('fixture', request.data.decode())
        for name in ('跑车男儿', '蒙面舞会', 'ジーティーエスピ', '自家专属', 'ミッキーラッキー'):
            self.assertIn(name, ds.SYSTEM)
        for failure in [TimeoutError('fixture'), HTTPError(ds.ENDPOINT, 401, 'bad key', {}, BytesIO(b'fixture'))]:
            api = ds.DeepSeek('fixture')
            api.open = Mock(side_effect=failure)
            with self.assertRaises(ds.Unavailable) as raised:
                api.ask(ds.SYSTEM, {})
            self.assertNotIn('fixture', str(raised.exception))
            self.assertEqual(api.open.call_count, 1)
        api.open = Mock(return_value=BytesIO(b'{}'))
        with self.assertRaises(ValueError):
            api.ask(ds.SYSTEM, {})

    def test_gossip_and_racing_entry(self):
        row = dict(self.item, title='森山良子、娘夫婦とセレブ誕生日会3ショットに反響',
                   source_url='https://news.google.com/rss/articles/x', source_name='au')
        self.assertEqual(assess(row, HORSES[339])['status'], 'auto_rejected')
        news = dict(self.item, title='【中山大障害】エコロデュエル、ディナースタなど１１頭が登録')
        self.assertEqual(assess(news, HORSES[11])['status'], 'auto_ready')

    def test_shortlist_per_horse_not_per_headline(self):
        ratings = {'3':dict(status='auto_ready',score=95),'11':dict(status='needs_review',score=65),
                   '8':dict(status='needs_review',score=64)}
        write(self.root/MEDIA_QUEUE, {'items':[dict(self.item, ratings=ratings)]})
        self.assertEqual([h['id'] for _,_,h in ds.eligible(self.root)], [3,11])

    def test_exact_source_and_day_no_aggregator_fallback(self):
        source = '<title>マスカレードボールの追い切り｜競馬</title><p class="articles-time-date">2025/01/15</p>'
        source += f'<article class="article-box">{TEXT}<script>hidden</script></article>'
        self.assertEqual(article_text(source, self.item['source_url'], self.item), TEXT)
        for bad in ['2025/01/16', '']:
            with self.assertRaises(ValueError):
                article_text(source.replace('2025/01/15', bad), self.item['source_url'], self.item)
        fetch = Originals()
        fetch.client = Mock()
        for url in ('https://news.google.com/x', 'http://localhost/test','https://www.jra.go.jp@localhost/'):
            self.assertIsNone(fetch(dict(self.item, source_url=url), HORSES[3]))
        fetch.client.get.assert_not_called()

    def test_jra_notice_date_separate_from_deregistration(self):
        url = 'https://www.jra.go.jp/news/202611/113005.html'
        row = dict(title='ニシノティアモの競走馬登録抹消', published_at='2026-11-30')
        html = ('<title>ニシノティアモの競走馬登録抹消　JRA</title><p class="date">2026年11月30日</p>'
                '<div class="news_body"><p>ニシノティアモは11月29日付けで競走馬登録を抹消。</p>'
                '</div><!-- /[news_body] -->他の競走馬')
        text = article_text(html, url, row)
        self.assertNotIn('他の競走馬', text)
        self.assertEqual(ds.dates(dict(DRAFT, event_date='2026-11-29'), row['published_at'], text),
                         '2026-11-29')
        with self.assertRaises(ValueError):
            article_text(html.replace('30日','29日'), url, row)

    def test_sourced_publication_idempotent(self):
        merge_media(self.root, [self.item])
        self.assertEqual(self.review([DRAFT, CONFIRM]), {'publish':1})
        self.assertEqual(self.api.ask.call_args_list[0].args[1]['display_name'], '蒙面舞会')
        self.assertEqual(self.api.ask.call_args_list[0].args[1]['registered_name'], 'マスカレードボール')
        event, = read(self.archive, {})['events']
        self.assertEqual((event['title'], event['event_date'], event['source_url']),
                         (SUMMARY,'2025-01-15',self.item['source_url']))
        self.assertEqual(self.review([]), {})
        self.build.assert_called_once()

    def test_bad_drafts_and_inconsistent_checker_never_publish(self):
        for bad in [dict(summary=SUMMARY.replace('蒙面舞会','マスカレードボール')),
                    dict(summary=SUMMARY.replace('蒙面舞会','蒙面舞會')),
                    dict(summary='据悉，'+SUMMARY),dict(summary=SUMMARY+'值得一提的是，它已归厩。'),
                    dict(summary=SUMMARY.replace('59.2','51.8')),dict(summary=SUMMARY+'它曾骨折。'),
                    dict(summary=SUMMARY+'途程芝4100米。'),dict(summary=SUMMARY+'它取得第二名。'),dict(summary=SUMMARY+'真棒！'),
                    dict(evidence=['原文中没有']),dict(event_date='2025-02-30'),
                    dict(event_date='2025-01-14'), dict(event_date='2099-01-15'),
                    dict(date_kind='publication_only'),dict(topic='arbitrary')]:
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    ds.validate(dict(DRAFT, **bad),self.item,HORSES[3],self.original,[])
        merge_media(self.root, [self.item])
        self.assertEqual(self.review([DRAFT,dict(CONFIRM,decision='HOLD')]), {'hold':1})
        lead, = read(self.root/MEDIA_QUEUE, {})['items']
        self.assertEqual(lead['auto_review']['3']['reason'],'fact_check')
        self.assertEqual(self.review([]), {})
        self.assertFalse(read(self.archive,{})['events'])
        self.build.assert_not_called()

    def test_timeout_missing_body_and_import_refusal_keep_queue(self):
        merge_media(self.root, [self.item])
        with patch('builtins.print') as log:
            self.assertEqual(self.review([ds.Unavailable('timeout')]), {'unavailable':1})
            self.assertIn('::warning::', log.call_args.args[0])
        self.assertTrue(list(ds.eligible(self.root)))
        self.assertEqual(self.review([DRAFT], lambda r,h:None), {'hold':1})
        self.assertFalse(read(self.archive,{})['events'])
        def refuse(*args, **kwargs):
            write(self.archive, {'events':[{'bad':True}]})
            write(self.root/MEDIA_QUEUE, {'items':[]})
            return 'rejected'
        write(self.root/MEDIA_QUEUE, {'items':[self.item]})
        with patch.object(ds, 'review', side_effect=refuse):
            self.assertEqual(self.review([DRAFT, CONFIRM]), {'hold':1})
        self.assertFalse(read(self.archive,{})['events'])
        self.assertEqual(read(self.root/MEDIA_QUEUE, {})['items'][0]['auto_review']['3']['reason'],'failed_import')
        self.build.assert_not_called()

    def test_second_source_attaches_to_first_after_two_checks(self):
        second = dict(self.item, id='media-second', source_url=self.item['source_url']+'?other=1')
        merge_media(self.root,[self.item,second])
        from track_news import lead_id
        existing = lead_id(self.item['source_url'])+'-3'
        corroboration = dict(decision='HOLD',duplicate_of=existing,reason='同一次训练')
        self.assertEqual(self.review([DRAFT,CONFIRM,corroboration,corroboration],
                          lambda r,h:dict(self.original,url=r['source_url'])),
                         {'publish':1,'corroborate':1})
        event, = read(self.archive, {})['events']
        self.assertEqual(event['supporting_sources'], [second['source_url']])

    def test_x_requires_verified_signature_and_text(self):
        url = 'https://x.com/shiraoifarm/status/2005111598365761627'
        meta = dict(url=url, handle='shiraoifarm', author_name='白老ファーム', reference=False, text=TEXT)
        ingest_x_post(url,data_dir=self.root/'data',fetcher=lambda _:meta)
        row, = read(self.root/ds.X_QUEUE, {})['items']
        with patch('news_evidence.fetch_metadata',return_value=dict(meta,text=TEXT+'changed')):
            self.assertIsNone(Originals()(row, HORSES[3]))
        with patch('news_evidence.fetch_metadata',return_value=meta):
            draft = dict(DRAFT,date_kind='publication_only',event_date='')
            self.assertEqual(self.review([draft,CONFIRM],Originals()), {'publish':1})
        item, = read(self.archive, {})['events']
        self.assertNotIn('event_date',item)
        self.assertEqual(item['source_url'],url)
        self.assertEqual(item['source_handle'],'@shiraoifarm')


if __name__=='__main__':
    unittest.main()
