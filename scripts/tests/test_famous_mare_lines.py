import json
import sys
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from build_famous_mare_lines import (DUAL, INCOMPLETE, checked_member,
                                     international_crosses, notable_grade, validate)


def read(name):
    return json.loads((ROOT / 'data' / name).read_text(encoding='utf-8'))


class FamousMareLinesTest(unittest.TestCase):
    def setUp(self):
        self.data = read('famous_mare_lines.json')
        self.horses = {h['id']: h for h in read('horses.json')}
        self.lines = {f['id']: f for f in self.data['families']}
        self.members = {m['foalId']: m for f in self.lines.values() for m in f['members']}

    def test_catalogue_and_branches(self):
        validate(self.data, self.horses)
        self.assertEqual(len(self.members), 116)
        self.assertEqual(len(self.lines), 61)
        self.assertEqual(sum(f['japan'] for f in self.lines.values()), 28)
        self.assertEqual({k for k, f in self.lines.items() if f['region'] and f['japan']}, DUAL)
        self.assertEqual({i for i, m in self.members.items() if '…' in m['damPath']}, INCOMPLETE)
        self.assertIn('Santa Luciana', self.members[647]['damPath'])
        self.assertIn('ビワハイジ', self.lines['subtle-change']['intro'])
        for i, member in self.members.items():
            self.assertEqual(member['damPath'][0], self.horses[i]['dam'])
            self.assertFalse({'name', 'major_win', 'earnings_netkeiba'} & set(member))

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

    def test_miesque_and_air_groove_sides(self):
        self.assertEqual(international_crosses({'id': 88, 'crosses_as_recorded': 'Miesque(USA) ：M3×S4'}),
                         [{'name': 'Miesque', 'label': 'S4×M3'}])
        counts = Counter(c['label'] for m in self.members.values() for c in m['crosses']
                         if c['name'] == 'Miesque')
        self.assertEqual(counts, {'S4×M4': 7, 'S4×M3': 2})
        self.assertIn({'name': 'エアグルーヴ', 'label': 'S3×M4'}, self.members[702]['crosses'])
        self.assertEqual(self.members[88]['damPath'][-1], 'Miesque')
        self.assertEqual(self.members[2]['damPath'][-1], 'Schwarzgold')

    def test_notables_and_editorial_normalization(self):
        self.assertEqual(notable_grade('德国 G3 冠军，G1 上名'), 'G3')
        self.assertIsNone(notable_grade('爱知杯 G3 亚军'))
        text = json.dumps(self.data['families'], ensure_ascii=False)
        self.assertNotRegex(text, '女皇伊利沙伯二世杯|活快美韻|宝塚|星象古盤')
        self.assertIn('伊丽莎白女王杯', text)
        for f in self.lines.values():
            self.assertGreaterEqual(len([n for n in f['representatives'] if 'foalId' not in n]), 2)
            self.assertTrue(f['sources'])
