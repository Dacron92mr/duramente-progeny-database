import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE.parent))
from catalogue import catalogue_aliases, SOURCE_TERMS, SEARCH_ALIASES
from ingest_x_news import ingest_x_post, upsert_news
from news_names import validate_brief, brief_name
from news_rating import assess, score, REVIEW_MIN, READY_MIN, DECISIONS
from publish_ready import preview, publish
from track_news import read, write, merge_media, review, reject, rescore, MEDIA_QUEUE

HORSES = {h['id']: h for h in read(ROOT / 'data/horses.json', [])}
SAMPLES = read(HERE / 'news_calibration.json', [])


class CalibratedScoring(unittest.TestCase):
    def test_reference_distribution_and_boundaries(self):
        # Blind first pass: do not score against the same post later published in the archive.
        archive = read(ROOT / 'data/horse_news.json', {})['events']
        sources = {(e['horse_id'], url) for e in archive
                   for url in [e['source_url'], *e.get('supporting_sources', [])]}
        scores = {'official': [], 'field': [], 'noise': []}
        statuses = dict(official='auto_ready', field='needs_review', noise='auto_rejected')
        for row in SAMPLES:
            with self.subTest(id=row.get('source_url') or row['id']):
                if row['group'] != 'noise':
                    self.assertIn((row['horse_id'], row['source_url']), sources)
                rating = assess(row, HORSES[row['horse_id']], [row['previous']] if 'previous' in row else [])
                self.assertEqual([rating['identity'], rating['objectivity']], row['expected'])
                self.assertEqual(rating['score'], sum(row['expected']))
                for field, component in [('identity_rules', 'identity'), ('information_rules', 'objectivity')]:
                    self.assertEqual(max(0, min(50, sum(rating[field].values()))), rating[component])
                scores[row['group']].append(rating['score'])
                self.assertEqual(statuses[row['group']], rating['status'])
        self.assertEqual([len(s) for s in scores.values()], [10, 6, 10])
        self.assertEqual(REVIEW_MIN, (max(scores['noise']) + min(scores['field']) + 1) // 2)
        self.assertEqual(READY_MIN, (max(scores['field']) + min(scores['official']) + 1) // 2)

    def test_event_repeats_have_a_three_day_window(self):
        r = SAMPLES[-1]
        previous = r['previous']
        horse = HORSES[r['horse_id']]
        self.assertEqual(score(r, horse, [previous])['duplicate_of'], previous['id'])
        for change in [dict(horse_id=1), dict(date='2026-12-12'), dict(date='2026-12-17'), dict(title='已返回马房')]:
            self.assertNotIn('duplicate_of', score(r, horse, [dict(previous, **change)]))
        self.assertNotIn('duplicate_of', score(dict(r, title='エムズが追い切り'), horse, [previous]))

    def test_month_only_archive_does_not_block_scoring_or_mask_a_real_duplicate(self):
        row = SAMPLES[-1]
        previous = row['previous']
        month = dict(previous, date=previous['date'][:7])
        horse = HORSES[row['horse_id']]
        self.assertNotIn('duplicate_of', score(row, horse, [month]))
        self.assertEqual(score(row, horse, [month, previous])['duplicate_of'], previous['id'])

    def test_distance_in_stable_interview_is_not_a_foal(self):
        for distance in ('2000m', '２０００Ｍ', '2000 メートル', '2050米'):
            row = dict(source_name='ラジオNIKKEI', source_url='https://www.radionikkei.jp/', title=f'ドゥレッツァの追い切り 尾関調教師「新潟の{distance}」')
            self.assertEqual(assess(row, HORSES[5])['status'], 'auto_ready')
        for title in ('ドゥレッツァの2025が調教開始', 'ドゥレッツァ2025 初仔', 'ドゥレッツァの半妹が追い切り'):
            self.assertEqual(assess(dict(row, title=title), HORSES[5])['status'], 'auto_rejected')

    def test_x_only_verified_original_supplies_role_and_controlled_caption(self):
        row = SAMPLES[0]
        for other in [dict(source_handle='@outsider'), dict(metadata_status='offline'),
                      dict(reasons=['submitted_author_mismatch'])]:
            r = score(dict(row, **other), HORSES[8])
            self.assertNotIn('publisher', r['information_rules'])
            self.assertNotIn('farm_caption', r['identity_rules'])
        for text in ['アイコンテーラーTシャツ', 'アイコンテーラーの2025 募集馬',
                     '競馬ゲーム アイコンテーラー放牧', 'アイコンテーラーの半弟が調教開始']:
            self.assertEqual(assess(dict(row, source_excerpt=text), HORSES[8])['status'], 'auto_rejected')

    def test_simplified_names_and_objective_facts(self):
        for hid, name in {1:'领衔', 2:'星映天下', 3:'蒙面舞会', 4:'自由岛', 5:'坚韧力',
                          6:'贤德之君', 7:'刚劲力', 34:'心倾慕', 40:'甜蜜时刻', 47:'冠军战衣',
                          151:'豪气挑战', 8:'アイコンテーラー'}.items():
            self.assertEqual(brief_name(HORSES[hid]), name)
            validate_brief(name + '已恢复坂路训练。', HORSES[hid], personal=True)
        for title in ['領銜已开始配种。', 'タイトルホルダー已开始配种。', '领衔（タイトルホルダー）已开始配种。',
                      '领衔下战瞄准有马纪念。', '领衔可能明年复出。', '我希望领衔退役。', '领衔が放牧に出ました。']:
            with self.assertRaises(ValueError):
                validate_brief(title, HORSES[1], personal=True)
        with self.assertRaises(ValueError):
            validate_brief('某某新译名已恢复坂路训练。', HORSES[8])

    def test_aliases_bound_to_sources_only(self):
        aliases = catalogue_aliases(ROOT / 'data', list(HORSES.values()))
        for hid, h in HORSES.items():
            self.assertEqual(h.get('search_aliases') or '', aliases[hid])
            base = {h.get('name_en'), h.get('hkjc_name_zh'), brief_name(h)}
            extra = set(aliases[hid].split()) - set(' '.join(filter(None, base)).split())
            valid = {alias for (id_, _), alias in SOURCE_TERMS.items() if id_ == hid}
            # RRC Fukuoka lists カーテンコール beside the racing name, sire and dam of #139.
            valid.update({139: {'カーテンコール'}, 591: {'ポケットロケット'}, 677: {'ソルテ','ドゥラメンタ'}, 709: {'ディアソニック'}}.get(hid, set()))
            valid.update(SEARCH_ALIASES.get(h['name'], ()))
            self.assertEqual(extra, valid)
        self.assertEqual(len(SEARCH_ALIASES), 65)
        self.assertEqual(sum(map(len, SEARCH_ALIASES.values())), 113)
        self.assertEqual(aliases[299], 'Preemie 早产')
        self.assertEqual(json.loads((ROOT / 'data/horses/299.json').read_text())['horse']['search_aliases'], aliases[299])
        for name, words in SEARCH_ALIASES.items():
            horse, = [h for h in HORSES.values() if h['name'] == name]
            for word in words:
                self.assertEqual(aliases[horse['id']].split().count(word), 1)

        impostor = dict(HORSES[8], netkeiba_id='different')
        with patch.dict(SEARCH_ALIASES, clear=True):
            self.assertNotIn('アイコンT', catalogue_aliases(ROOT / 'data', [impostor])[8])


class ReviewFlow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        write(self.root / 'data/horses.json', [HORSES[1], HORSES[3], HORSES[8]])
        write(self.root / 'data/horse_news.json', {'events': []})
        self.item = dict(id='media-abc', title='マスカレードボールの追い切り', horse_ids=[3],
                         source_url='https://tospo-keiba.jp/fixture', source_name='東スポ競馬',
                         published_at='2025-01-15', topics=['plans'])
        for target in ['publish_ready.build', 'track_news.build']:
            context = patch(target)
            context.start()
            self.addCleanup(context.stop)

    def test_promotion_rejection_and_replay(self):
        r = dict(self.item, source_url='https://local.example/report')
        merge_media(self.root, [r])
        self.assertEqual(preview(self.root), [])
        self.assertEqual(review(self.root, r['id'], 3, '蒙面舞会已完成快操。', publication_only=True), 'published')
        entry = read(self.root / DECISIONS, {})['media-abc:3']
        self.assertGreaterEqual(entry['review_score'], READY_MIN)
        self.assertLess(entry['rating']['score'], READY_MIN)
        r = dict(r, id='media-new', source_url='https://local.example/other', title='マスカレードボールの馬体重')
        merge_media(self.root, [r])
        self.assertEqual(reject(self.root, r['id'], 3, '原文只有往期照片'), 'rejected')
        self.assertEqual(merge_media(self.root, [r]), (0, 0))
        log = read(self.root / DECISIONS, {})['media-new:3']
        self.assertEqual(log['status'], 'rejected')
        self.assertLess(log['review_score'], READY_MIN)

    def test_under_threshold_second_pass_is_terminal(self):
        row = dict(self.item, source_url='https://local.example/report')
        merge_media(self.root, [row])
        self.assertEqual(review(self.root, row['id'], 3, '蒙面舞会的旧报道。', publication_only=True), 'rejected')
        self.assertEqual(merge_media(self.root, [row]), (0, 0))
        self.assertEqual(read(self.root / DECISIONS, {})['media-abc:3']['review_score'], 73)

    def test_new_imports_require_names_and_identity(self):
        row = dict(id='a', horse_id=3, netkeiba_id=HORSES[3]['netkeiba_id'], source_url=self.item['source_url'],
                   date='2025-01-01', source_name='新闻', title='マスカレードボール已恢复训练。')
        for bad in [row, dict(row, title='蒙面舞会已恢复训练。', netkeiba_id='wrong')]:
            with self.assertRaises(ValueError):
                upsert_news(self.root / 'data', [bad])

    def test_no_publication_without_exact_editor_approval(self):
        merge_media(self.root, [self.item])
        draft, = preview(self.root)
        article = dict(draft, approved=True, summary='蒙面舞会在美浦完成快操。',
                       source_name=self.item['source_name'], source_url=self.item['source_url'])
        for change in [dict(approved=False), dict(candidate='missing'), dict(lead_url='https://wrong.example'),
                       dict(published_at='2020-01-01'), dict(summary=''), dict(name='旧名'), dict(fingerprint='changed')]:
            with self.assertRaises(ValueError):
                publish(self.root, [dict(article, **change)])
        publish(self.root, [article])
        self.assertFalse(preview(self.root))
        self.assertEqual(read(self.root / 'data/horse_news.json', {})['events'][0]['title'], article['summary'])

    def test_sourced_x_and_suppressed_repeats(self):
        url = 'https://x.com/shiraoifarm/status/2005111598365761627'
        meta = dict(url=url, handle='shiraoifarm', author_name='白老ファーム',
                    text='本日の便り。 マスカレードボールは本日帰厩しました。')
        def submit():
            return ingest_x_post(url, data_dir=self.root / 'data', fetcher=lambda _: meta)
        self.assertEqual(submit()['status'], 'pending')
        self.assertEqual(read(self.root / 'data/horse_news_pending.json', {})['items'][0]['source_excerpt'],
                         '本日の便り。')
        self.assertEqual(rescore(self.root)['auto_ready'], 1)
        draft, = preview(self.root)
        article = dict(draft, approved=True, summary='蒙面舞会已经归厩。')
        with patch('ingest_x_news.fetch_metadata', return_value=dict(meta, text='別の記事')):
            with self.assertRaises(ValueError):
                publish(self.root, [article])
        with patch('ingest_x_news.fetch_metadata', return_value=meta):
            publish(self.root, [article])
        self.assertEqual(submit()['status'], 'duplicate')
        self.assertEqual(preview(self.root), [])
        meta.update(text='タイトルホルダーの半妹が調教を開始しました。')
        self.assertEqual(submit()['status'], 'auto_rejected')
        self.assertFalse(submit()['changed'])
        self.assertFalse(read(self.root / 'data/horse_news_pending.json', {})['items'])
