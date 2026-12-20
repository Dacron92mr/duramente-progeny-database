import copy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from build_second_careers import build, broodmare_summary, validate_entries


def read(name):
    return json.loads((ROOT / 'data' / (name + '.json')).read_text(encoding='utf-8'))


class SecondCareersTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.horses = {str(h['id']): h for h in read('horses')}
        cls.catalog = read('post_racing_careers')['horses']
        cls.news = read('horse_news')['events']

    def test_index_matches_catalogue_and_stud_files(self):
        index = build()
        self.assertEqual(read('second_careers'), index)
        members = set(self.catalog) | {k for k,h in self.horses.items()
                                      if h['breeding_role'] in ('Stud Record', 'Progeny Record')}
        self.assertEqual(members, set(index))
        self.assertEqual(index['8']['partner'], 'ドレフォン')
        self.assertEqual(index['8']['foals'], 1)
        self.assertEqual(index['20']['foals'], 0)
        self.assertIn('白老牧场', index['20']['report'])
        self.assertNotIn('partner', index['24'])
        self.assertEqual(index['96']['zh'], '自家专属')
        self.assertIn('产驹时 50 万日元', index['88']['fee'])
        self.assertEqual(index['96']['fee_year'], 2027)
        self.assertIn('受胎后 20 万日元', index['96']['fee'])
        self.assertIn('产驹时 30 万日元', index['96']['fee'])
        for key in ('49','272'):
            self.assertEqual(self.horses[key]['status'], '中央抹消')
            self.assertEqual(self.catalog[key]['events'][0]['role'], 'broodmare_sale')
        self.assertEqual(index['1']['fee_year'], 2027)

    def test_mismatched_ambiguous_or_uncited_records_fail(self):
        for kind in ('netkeiba_id', 'dam', 'source_url', 'status', 'duplicate', 'news_id'):
            entry = copy.deepcopy(self.catalog['96'])
            event = entry['events'][0]
            if kind in entry:
                entry[kind] = 'wrong'
            elif kind == 'duplicate':
                entry['events'].append(event.copy())
            elif kind == 'news_id':
                event[kind] = self.catalog['1']['events'][0]['news_id']
            else:
                event[kind] = 'unknown'
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                validate_entries(self.horses, {'96':entry}, self.news)

    def test_service_date_announcement_and_arrival_are_distinct(self):
        ems = self.catalog['96']
        self.assertEqual(ems['category'], 'stallion')
        self.assertEqual(ems['events'][0]['date'], '2026-12-13')
        self.assertEqual(ems['events'][0]['organization'], 'East Stud')
        self.assertEqual(ems['first_season'], 2027)
        self.assertEqual(ems['season_status'], 'planned')
        self.assertEqual(self.catalog['67']['events'][0]['status'], 'announced')
        self.assertEqual(self.catalog['288']['events'][0]['date_kind'], 'publication')
        for key in ('300','399'):
            self.assertNotIn(key, self.catalog)

    def test_only_dated_covers_and_actual_births_count(self):
        summary = broodmare_summary({
            'coverings': [
                {'cover_year':2025, 'cover_date':'2025. 3. 4', 'stallion_name':'テスト（ＪＰＮ）'},
                {'cover_year':2026, 'cover_date':'2026. 海外', 'stallion_name':'韓国へ輸出'},
            ],
            'foals': [
                {'birth_date':'2025. 不受胎'}, {'birth_date':'2024. 流産'}, {'birth_date':'2026. 死産'},
                {'birth_date':'2023. 生後直死','result_year':2023,'sex':'牝','sire_name':'A'},
            ],
        })
        self.assertEqual((summary['covers'], summary['foals'], summary['partner']), (1,1,'テスト'))
        self.assertTrue(summary['neonatal_loss'])

    def test_result_not_duplicated_by_reusing_news(self):
        archive = read('updates')['events']
        results = [e for e in archive if e['horse_id'] == 709 and 'E5_r8_final_result.pdf' in e['source_url']]
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['event_date'], '2026-12-06')
        self.assertIn('49.1', results[0]['title'])
        for key, record in self.catalog.items():
            for event in record['events']:
                if event.get('news_id'):
                    matches = [item for item in archive if str(item['horse_id']) == key and
                               item['source_url'] == event['source_url'] and
                               event['date'] in (item.get('event_date'),item.get('published_at'))]
                    self.assertEqual(len(matches), 1, event['news_id'])
