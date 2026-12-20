import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_updates import build, editorial_race, recent_edition, RECENT_BYTES, compact


class EditorialUpdatesTests(unittest.TestCase):
    def test_historical_race_observations_do_not_announce_transfers(self):
        source = 'https://example.org/result'
        rows = [dict(kind='historical_observation', trainer='A', affiliation='川崎',
                     date='2022-09-13', source_url=source),
                dict(kind='historical_observation', trainer='B', affiliation='美浦',
                     date='2024-11-09', source_url=source),
                dict(kind='observation', trainer='B', affiliation='東',
                     observed_at='2026-07-06', source_url=source)]
        self.write('career_history.json', {'horses': {'1': {'netkeiba_id':'123', 'affiliations': rows}}})
        self.assertEqual(build(self.root, '2026-12-20')['events'], [])

    def test_partial_source_dates_do_not_grow_an_invented_day(self):
        row = dict(id='old',horse_id=1,netkeiba_id='123',date='2023-09',date_precision='month',
                   title='机构收到这匹马',source_url='https://example.org/aftercare')
        self.write('horse_news.json', {'events':[row]})
        record, = build(self.root, '2026-12-06')['events']
        self.assertEqual((record['event_date'],record['event_period'],record['historical']), (None,'2023-09',True))
        self.assertEqual(json.loads((self.data/'updates_recent.json').read_text())['events'], [])

    def test_horse_without_japanese_id_requires_matching_name_dam_and_birth(self):
        identity = dict(name='Daiya', dam='Bulbinella', foal_birth_date='2019-08-12')
        self.write('horses.json', [dict(identity, id=1, netkeiba_id=None)])
        template = dict(horse_id=1, netkeiba_id=None, title='周岁拍卖', date='2021-04-06',
                        source_url='https://example.org/catalog')
        self.write('horse_news.json', {'events': [
            dict(template, id='ok', catalog_identity=identity),
            dict(template, id='same-name', catalog_identity=dict(identity, dam='Another mare')),
            dict(template, id='incomplete'),
        ]})
        rows = build(self.root, '2026-12-06')['events']
        self.assertEqual([row['id'] for row in rows], ['1:news:ok'])

    def test_profile_bucket_keeps_date_and_source_and_clears_withdrawn_news(self):
        posts = [dict(id=str(n), horse_id=n, netkeiba_id=str(n), date='2024-01-05', event_date='2024-01-02',
                      title='公告', published_at='2024-01-05', source_url='https://example.org/a',
                      date_basis='按机构公布的到场日期', supporting_sources=['https://example.org/register'])
                 for n in (1, 2, 33)]
        self.write('horse_news.json', {'events':posts})
        build(self.root, '2026-12-06')
        read_bucket = lambda n: json.loads((self.data/'horse_news'/f'{n}.json').read_text())
        self.assertEqual(set(read_bucket(1)), {'1', '33'})
        self.assertEqual(read_bucket(2)['2'][0]['published_at'], '2024-01-05')
        self.assertEqual(read_bucket(2)['2'][0]['date'], '2024-01-02')
        self.assertEqual(read_bucket(2)['2'][0]['date_basis'], '按机构公布的到场日期')
        self.assertEqual(read_bucket(2)['2'][0]['supporting_sources'], ['https://example.org/register'])
        self.write('horse_news.json', {'events':[]})
        build(self.root, '2026-12-06')
        self.assertEqual(read_bucket(1), {})

    def test_verified_original_post_and_career_citation_share_the_earliest_recording_date(self):
        url='https://x.com/owner/status/123'
        self.write('post_racing_careers.json',{'horses':{'1':{'events':[{'date':'2026-11-29','summary':'去向','source_url':url}]}}})
        build(self.root,'2026-11-30')
        self.write('horse_news.json',{'events':[dict(id='checked',horse_id=1,netkeiba_id='123',date='2026-11-29',
                                                    title='马主公布去向',source_url=url)]})
        row, = build(self.root,'2026-12-06')['events']
        self.assertEqual((row['category'],row['recorded_at'],row['title']),('x','2026-11-30','马主公布去向'))
        self.assertEqual(build(self.root,'2026-12-06')['events'],[row])

    def test_recent_original_post_appears_alongside_race_and_career_news(self):
        base = dict(featured=True, historical=False, title='消息', event_date='2026-12-04', category='career')
        rows = [dict(base, horse_id=n) for n in [1,2,3]]
        rows.append(dict(base, horse_id=4, category='x', event_date='2026-12-03'))
        self.assertEqual([e['horse_id'] for e in recent_edition(rows,'2026-12-06')['events']], [1,2,4])
        self.assertEqual([e['horse_id'] for e in recent_edition(rows,'2026-12-18')['events']], [1,2,3])

    def test_primary_post_corroborates_only_the_named_career_event(self):
        article = 'https://example.org/club'
        career = dict(id='debut', date='2025-08-26', summary='首次担任诱导马', source_url=article)
        unrelated = dict(career,id='transfer',summary='马主变更')
        self.write('post_racing_careers.json', {'horses':{'1':{'events':[career,unrelated]}}})
        build(self.root,'2025-08-27')
        post = dict(id='kawasaki',horse_id=1,netkeiba_id='123',date=career['date'],title=career['summary'],
                    source_url='https://x.com/racecourse/status/123',supporting_sources=[article],
                    corroborates_event_id='1:career:debut',historical=True)
        self.write('horse_news.json',{'events':[post]})
        index = {e['id']:e for e in build(self.root,'2026-12-06')['events']}
        self.assertEqual(set(index),{'1:news:x-123','1:career:transfer'})
        self.assertEqual(index['1:news:x-123']['recorded_at'],'2025-08-27')
        self.assertEqual(index['1:news:x-123']['supporting_sources'], [article])
        self.assertEqual(build(self.root,'2026-12-06')['events'],list(index.values()))

    def test_club_roster_corroborates_news_without_dating_the_transfer(self):
        roster = 'https://example.org/club/horse'
        prior = dict(trainer='Old', observed_at='2026-10-01')
        new = dict(trainer='New', affiliation='大井', kind='observation', observed_at='2026-12-17',
                   source_url=roster, news_id='report')
        history = {'horses': {'1': {'netkeiba_id':'123', 'affiliations':[prior, new]}}}
        self.write('career_history.json', history)
        report = dict(id='report', horse_id=1, netkeiba_id='123', date='2026-12-02',
                      title='中央登记注销', source_url='https://x.com/racing/status/123',
                      supporting_sources=[roster])
        self.write('horse_news.json', {'events':[report]})
        first = build(self.root, '2026-12-17')['events']
        self.assertEqual([(e['type'], e['event_date']) for e in first], [('news', '2026-12-02')])
        self.assertEqual(first, build(self.root, '2026-12-18')['events'])
        self.write('horse_news.json', {'events':[dict(report, supporting_sources=[])]})
        separate = build(self.root, '2026-12-18')['events']
        observation, = [e for e in separate if e['type'] == 'affiliation']
        self.assertIsNone(observation['event_date'])
        self.assertNotIn('_news_id', observation)
        self.write('horse_news.json', {'events':[report]})
        self.assertEqual(build(self.root, '2026-12-18')['events'], first)
        new.update(kind='transfer', date='2026-12-19')
        self.write('career_history.json', history)
        dated = build(self.root, '2026-12-20')['events']
        self.assertEqual({e['event_date'] for e in dated}, {'2026-12-02', '2026-12-19'})

    def test_destination_announcement_points_to_news_with_its_own_publication_date(self):
        report = dict(id='shiga', horse_id=1, netkeiba_id='123', date='2026-05-08',
                      published_at='2026-05-11', title='注销后拟到滋贺做乘用马', source_url='https://example.org/notice')
        plan = dict(id='riding',date='2026-05-11',status='announced',source_url=report['source_url'],
                    news_id='shiga',summary='乘用马安排')
        self.write('post_racing_careers.json',{'horses':{'1':{'events':[plan]}}})
        self.assertEqual(build(self.root,'2026-05-12')['events'][0]['id'],'1:career:riding')
        self.write('horse_news.json',{'events':[report]})
        row, = build(self.root,'2026-12-06')['events']
        self.assertEqual((row['event_date'],row['published_at'],row['recorded_at']),('2026-05-08','2026-05-11','2026-05-12'))
        self.write('horse_news.json',{'events':[dict(report,source_url='https://example.org/other')]})
        self.assertEqual(len(build(self.root,'2026-12-06')['events']),2)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.data = self.root / 'data'
        (self.data / 'horses').mkdir(parents=True)
        self.horse = {'id': 1, 'name': 'テスト', 'netkeiba_id': '123'}
        self.write('horses.json', [self.horse])
        self.race = dict(race_id='r1', race_date='2026/11/29', race_name='京都賞(GII)', race_url='https://example.org/r1',
                         meeting='京都', finish=3, odds=4.0)
        self.write_races(self.race)

    def write(self, path, value):
        (self.data / path).write_text(json.dumps(value), encoding='utf-8')

    def write_races(self, *rows):
        self.write('horses/1.json', {'races': rows})

    def test_race_index_includes_old_rows_without_publishing_them_as_new_updates(self):
        old = dict(self.race, meeting='4京都8', surface='芝', distance_m=1800,
                   race_url='https://db.netkeiba.com/race/r1/')
        other = dict(self.race, race_id='r2', meeting='Ballarat Synthetic',
                     finish=None, finish_note='除', race_url='https://example.org/results')
        self.write_races(old, other)
        feed = build(self.root, '2026-12-06')
        self.assertEqual(feed['events'], [])
        path = self.data / 'race_results.json'
        first = path.read_bytes()
        name, rows = json.loads(first)['1']
        self.assertEqual(name, 'テスト')
        self.assertEqual(rows[0], ['2026-11-29','r1','京都','芝',1800,'京都賞(GII)',3])
        self.assertEqual(rows[1][3], '合成')
        self.assertEqual(rows[1][-2:], ['除', other['race_url']])
        build(self.root, '2026-12-07')
        self.assertEqual(first, path.read_bytes())

    def test_legacy_baseline_corrected_in_place_and_inert_field_change_never_emits(self):
        old = dict(id='1:race:r1:deadbeef', horse_id=1, horse_name='テスト', type='race',
                   event_date='2026-11-29', recorded_at='2026-11-30', title='京都賞(GII) · 3着',
                   source_url=self.race['race_url'], featured=False, historical=False)
        self.write('updates.json', {'events':[old, dict(old,id='1:race:r1:abeffd00',recorded_at='2026-12-01')]})
        second = dict(self.race, race_id='r2', race_url='https://example.org/r2')
        self.write_races(self.race,second)
        self.write('updates_state.json', {'1':{'races':{'r1':'whole-row-hash', 'r2':'different-hash'}}})
        rows = build(self.root,'2026-12-06')['events']
        self.assertEqual(len(rows),1)
        self.assertEqual((rows[0]['id'], rows[0]['recorded_at'], rows[0]['featured']), ('1:race:r1','2026-11-30',True))
        self.write_races(dict(second,odds=11,data={'new_field':'backfill'}),dict(self.race,body_weight='430'))
        self.assertEqual(build(self.root,'2026-12-07')['events'], rows)
        self.write_races(second,dict(self.race,finish=4))
        changed = build(self.root,'2026-12-07')['events']
        self.assertEqual(len(changed),1)
        self.assertEqual((changed[0]['id'], changed[0]['title'], changed[0]['featured']),('1:race:r1','京都賞(GII) · 4着',False))
        paths = [self.data / name for name in ('updates.json','updates_recent.json','updates_state.json')]
        before = [p.read_bytes() for p in paths]
        build(self.root,'2026-12-07')
        self.assertEqual(before, [p.read_bytes() for p in paths])

    def test_new_local_win_enters_complete_feed_and_has_no_sidebar_slot(self):
        build(self.root,'2026-12-01')
        local = dict(self.race,race_id='r3',race_url='https://example.org/r3',race_name='C2四',meeting='大井',finish=1)
        self.write_races(self.race,local)
        result = build(self.root,'2026-12-02')['events']
        self.assertEqual([e['id'] for e in result],['1:race:r3'])
        self.assertFalse(result[0]['featured'])
        self.assertEqual(json.loads((self.data/'updates_recent.json').read_text())['events'],[])

    def test_grades_special_named_races_and_generic_classes(self):
        for name,course,placing,expected in [('府中牝馬Ｓ（ＧⅡ）','東京',3,True),('都大路S(L)','京都',3,True),
                ('青葉特別(2勝クラス)','東京',1,True),('青葉特別','大井',1,False),('都大路S(L)','京都',4,False),
                ('障害3歳以上OP','京都',1,False),('3歳以上1勝クラス','東京',1,False),('C4特別','大井',1,False)]:
            with self.subTest(name=name,course=course,placing=placing):
                self.assertEqual(editorial_race(dict(race_name=name,meeting=course,finish=placing)),expected)

    def test_x_post_dates_and_bounded_utf8_edition(self):
        post = dict(id='foo', horse_id=1, netkeiba_id='123', date='2026-12-30', title='近況'*500,
                    source_url='https://x.com/stable/status/123',source_name='牧场')
        self.write('horse_news.json',{'events':[post]})
        row, = build(self.root,'2027-01-02')['events']
        self.assertEqual((row['category'],row['id'],row['recorded_at'],row['event_date'],row['historical']),
                         ('x','1:news:x-123','2027-01-02','2026-12-30',False))
        self.write('horse_news.json',{'events':[dict(post,id='other',title='编辑修正',source_url='https://twitter.com/stable/status/123')]})
        updated, = build(self.root,'2027-01-03')['events']
        self.assertEqual((updated['id'],updated['recorded_at'],updated['title']),('1:news:x-123','2027-01-02','编辑修正'))
        candidates=[dict(row,horse_id=index,title='馬'*500) for index in range(10)]
        edition=recent_edition(candidates,'2027-01-03')
        self.assertEqual(len(edition['events']),3)
        self.assertLess(len(compact(edition).encode()),RECENT_BYTES)
        self.write('horse_news.json',{'events':[]})
        self.assertEqual(build(self.root,'2027-01-04')['events'],[])
        self.assertEqual(json.loads((self.data/'updates_recent.json').read_text())['events'],[])

    def test_jairs_editorial_and_structured_events_coalesce_across_retries_and_distinguish_same_day(self):
        url = 'https://www.studbook.jp/horse/1'
        source = dict(id='cover-a',horse_id=1,netkeiba_id='123',date='2026-12-01',title='与サイアー配种',
                      event_kind='covering',sire_name='サイアー',source_url='https://www.studbook.jp/search/1',category='career')
        def detail(coverings):
            self.write('horses/1.json', {'stud':[{'role':'broodmare','studbook_url':url,'coverings':coverings}]})
        def cover(sire):
            return dict(cover_year=2026,cover_date='2026.12.1',stallion_name=sire)
        detail([])
        build(self.root,'2026-12-01')
        detail([cover('サイアー（ＵＳＡ）'),cover('別馬')])
        first=build(self.root,'2026-12-02')['events']
        self.assertEqual(len(first),2)
        self.write('horse_news.json', {'events':[source]})
        events=build(self.root,'2026-12-04')['events']
        self.assertEqual(len(events),2)
        self.assertEqual(next(e['recorded_at'] for e in events if e['title']=='与サイアー配种'),'2026-12-02')
        self.assertEqual(sum(e['sire_name']=='別馬' for e in events),1)
        detail([cover('別馬'),cover('サイアー（ＵＳＡ）')])
        self.assertEqual(build(self.root,'2026-12-05')['events'],events)

    def test_two_foals_and_one_fee_announcement_keep_their_own_identities(self):
        base={'role':'broodmare','studbook_url':'https://www.studbook.jp/horse/1'}
        self.write('horses/1.json', {'stud':[base]})
        build(self.root,'2026-12-01')
        def report(key,kind,**extra):
            return dict(id=key,horse_id=1,netkeiba_id='123',date='2026-12-02',title=key,category='career',
                        event_kind=kind,source_url='https://www.studbook.jp/a',**extra)
        foals=[dict(result_year=2026,birth_date='2026.12.2',sire_name='S',sex='牡',foal_number=n) for n in (1,2)]
        self.write('horses/1.json', {'stud':[dict(base,foals=foals),dict(role='stallion',studbook_url='https://farm.test/',
                fees=[dict(year=2027,date='2026-12-02',fee_text='50万円')])]})
        posts=[dict(report('first','foaling',foal_number=1,source_registry='JAIRS'),source_url='https://farm.test/post'),
               report('second','foaling',foal_number=2),
               dict(report('fee','stud_fee',service_year=2027),source_url='https://x.com/farm/status/123')]
        self.write('horse_news.json', {'events':posts})
        rows=build(self.root,'2026-12-03')['events']
        self.assertEqual(len(rows),3)
        self.assertEqual({e['title'] for e in rows},{'first','second','fee'})
        self.assertEqual(build(self.root,'2026-12-05')['events'],rows)
