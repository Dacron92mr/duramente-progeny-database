import json
import sys
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from build_famous_mare_lines import (checked_member, international_crosses,
                                     notable_grade, validate)


def read(name):
    return json.loads((ROOT / 'data' / name).read_text(encoding='utf-8'))


class FamousMareLinesTest(unittest.TestCase):
    def setUp(self):
        self.data = read('famous_mare_lines.json')
        self.horses = {h['id']: h for h in read('horses.json')}
        self.lines = {f['id']: f for f in self.data['families']}
        self.members = {m['foalId']: m for f in self.lines.values() for m in f['members']}

    def test_historical_selection_and_complete_chains(self):
        validate(self.data, self.horses)
        self.assertNotIn('features', self.data)
        counts = {
            'miesque': 9, 'schwarzgold': 5, 'peroxide': 4, 'wind-in-her-hair': 6,
            'florries-cup': 11, 'ballet-queen': 8, 'katies': 7, 'stella-madrid': 5,
            'crafty-wife': 4, 'soninke': 3, 'beautiful-dreamer': 3, 'rosa-nay': 2,
            'scarlet-ink': 2, 'antique-value': 2, 'royal-sash': 2, 'dancing-key': 1,
        }
        self.assertEqual(len(self.lines), 16)
        self.assertEqual({k: len(f['members']) for k, f in self.lines.items()}, counts)
        self.assertEqual(sum(f['japan'] for f in self.lines.values()), 14)
        self.assertEqual(len(self.members), 74)
        self.assertFalse({1, 4, 7, 58} & self.members.keys())
        for i, member in self.members.items():
            self.assertEqual(member['damPath'][0], self.horses[i]['dam'])
            self.assertTrue(member['completeToAnchor'])
            self.assertNotIn('…', member['damPath'])
            self.assertFalse({'name', 'major_win', 'earnings_netkeiba'} & set(member))

    def test_selected_branches_are_disjoint_with_shared_roots(self):
        def branches(key):
            return {b['id']: sorted(b['foalIds']) for b in self.lines[key]['branches']}
        self.assertEqual(branches('miesque'), {
            'atab': [6, 421, 440], 'loves-only-me': [88, 184, 187],
            'catherineofaragon': [361], 'why': [442], 'quan-am': [627],
        })
        self.assertEqual(branches('schwarzgold'), {
            'southern-stars': [2], 'scoubidou': [26], 'salomina': [223],
            'serienholde': [323], 'subtle-change': [647],
        })
        self.assertEqual(branches('florries-cup'), {'shiraoki': [624, 667]})
        self.assertIn('Santa Luciana', self.members[647]['damPath'])
        for i in (624, 667):
            self.assertIn('シラオキ', self.members[i]['damPath'])
            self.assertEqual(self.members[i]['damPath'][-1], 'フロリースカツプ')
        for key, root in [('miesque', 'Miesque'), ('schwarzgold', 'Schwarzgold')]:
            for m in self.lines[key]['members']:
                self.assertEqual(m['damPath'][-1], root)

    def test_invalid_record_is_rejected(self):
        for field in ('name', 'dam', 'netkeiba_id'):
            h = dict(self.horses[2])
            h[field] = 'incorrect'
            with self.assertRaisesRegex(ValueError, 'identity'):
                checked_member(self.horses, 2, h['name'], h['dam'], h['netkeiba_id'],
                               ['a', 'b'], True, [], [])
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            self.lines['peroxide']['members'].append(self.members[73])
            validate(self.data, self.horses)
        self.lines['peroxide']['members'].clear()
        with self.assertRaises(ValueError):
            validate(self.data, self.horses)

    def test_renamed_root_and_mixed_branch_are_rejected(self):
        line = self.lines['schwarzgold']
        line['nameZh'] = '星映天下母系'
        with self.assertRaisesRegex(ValueError, 'heading'):
            validate(self.data, self.horses)
        line['nameZh'] = '德国 Schwarzgold（S 系）'
        line['branches'][0]['foalIds'] = [26]
        with self.assertRaisesRegex(ValueError, 'branch'):
            validate(self.data, self.horses)

    def test_miesque_and_air_groove_sides(self):
        self.assertEqual(international_crosses({'id': 88, 'crosses_as_recorded': 'Miesque(USA) ：M3×S4'}),
                         [{'name': 'Miesque', 'label': 'S4×M3'}])
        forms = {m['foalId']: c['label'] for m in self.lines['miesque']['members']
                 for c in m['crosses'] if c['name'] == 'Miesque'}
        self.assertEqual(Counter(forms.values()), {'S4×M4': 7, 'S4×M3': 2})
        self.assertEqual({i for i, form in forms.items() if form == 'S4×M3'}, {88, 361})
        self.assertIn({'name': 'エアグルーヴ', 'label': 'S3×M4'}, self.members[702]['crosses'])

    def test_wind_in_her_hair_keeps_both_chinese_readings_and_original_names(self):
        family = self.lines['wind-in-her-hair']
        self.assertEqual(family['nameZh'], '秀发生风系')
        self.assertIn('風中秀髮', family['aliases'])
        self.assertIn('风中秀发', family['aliases'])
        self.assertIn('Wind in Her Hair (IRE)', family['original'])
        self.assertIn('ウインドインハーヘア', family['original'])
        self.assertTrue(any('horsechinaone.com' in s for s in family['sources']))
        self.assertTrue(any('hkjc.com' in s for s in family['sources']))
        for m in family['members']:
            self.assertEqual(m['damPath'][-1], 'ウインドインハーヘア')

    def test_notables_and_editorial_normalization(self):
        self.assertEqual(notable_grade('德国 G3 冠军，G1 上名'), 'G3')
        self.assertIsNone(notable_grade('爱知杯 G3 亚军'))
        text = json.dumps(self.data['families'], ensure_ascii=False)
        self.assertNotRegex(text, '女皇伊利沙伯二世杯|活快美韻|宝塚|星象古盤')
        self.assertIn('伊丽莎白女王杯', text)
        for f in self.lines.values():
            self.assertNotRegex(f['nameZh'], '母系|小岩井')
            reps = [n for n in f['representatives'] if 'foalId' not in n]
            self.assertGreaterEqual(len(reps), 2)
            for n in reps:
                self.assertTrue(n['relation'] and n['performance'])
                self.assertRegex(n['grade'], r'^(G[123]|JpnI{1,3})$')
            self.assertTrue(f['sources'])
