import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_major_win_grades import win_evidence
from weekly_sync import merge


def won(name, day='2024/05/01', race_id='01', meeting='東京', **fields):
    return dict(race_id=race_id, race_date=day, race_name=name, meeting=meeting, finish=1, **fields)


class MajorWinTests(unittest.TestCase):
    def test_year_season_horse_and_finish_must_match(self):
        horse = {'id': 1, 'netkeiba_id':'123', 'major_win':"24'天皇賞(春)()", 'achievement_class':'G3'}
        race = won('天皇賞(春)(GI)')
        self.assertEqual(win_evidence(horse, [race]), {'grade':'G1', 'race_ids':['01']})
        for change in ({'race_name':'天皇賞(秋)(GI)'}, {'finish':2}, {'race_date':'2023/05/01'},
                       {'data':{'horse_id':2}}, {'data':{'netkeiba_id':'999'}}):
            self.assertIsNone(win_evidence(horse, [{**race, **change}]))

    def test_local_win_does_not_inherit_horse_class(self):
        for actual, level in [('小町賞(重賞)','地方重赏'), ('小町賞(JpnII)','JpnII'), ('小町賞(C3)','地方条件'),
                              ('小町賞(3歳)','3岁组'), ('小町賞(OP)(3上)','OP'), ('小町賞',None)]:
            evidence = win_evidence({'id':8,'major_win':'小町賞','achievement_class':'G1'},
                                    [won(actual, meeting='大井')])
            self.assertEqual(evidence and evidence['grade'], level)

    def test_undated_ambiguous_grade_is_omitted(self):
        race = won('長月特別(1勝クラス)')
        other = won('長月特別(2勝クラス)', '2025/09/01', '02')
        horse = {'id': 1, 'major_win':'長月特別()'}
        self.assertIsNone(win_evidence(horse, [race,other]))
        matched = win_evidence(horse, [race,{**other,'race_name':race['race_name']}])
        self.assertEqual(matched, {'grade':'1胜级', 'race_ids':['01','02']})

    def test_catalogue_evidence_reproduces_from_matching_horse_dossiers(self):
        data = Path(__file__).resolve().parents[2] / 'data'
        horses = json.loads((data / 'horses.json').read_text())
        evidence = json.loads((data / 'major_win_evidence.json').read_text())
        for horse in horses:
            with self.subTest(horse=horse['id']):
                detail = json.loads((data / 'horses' / f"{horse['id']}.json").read_text())
                self.assertEqual(detail['horse']['id'], horse['id'])
                self.assertEqual(detail['horse'].get('netkeiba_id'), horse.get('netkeiba_id'))
                record = win_evidence(horse, detail['races'])
                self.assertEqual(evidence.get(str(horse['id'])), record)
                self.assertEqual(horse.get('major_win_grade'), record and record['grade'])
                self.assertNotIn('major_win_evidence', horse)

    def test_sync_replaces_or_removes_prior_evidence_on_a_summary_change(self):
        horse = {'id':1, 'major_win':"24'4歳以上1勝クラス"}
        detail = {'horse':horse, 'races':[won('4歳以上1勝クラス')]}
        updated,detail = merge(horse, detail, {})
        self.assertEqual(updated['major_win_grade'], '1胜级')
        updated,_ = merge(updated, detail, {'major_win':"25'別の勝鞍()"})
        self.assertNotIn('major_win_grade', updated)
