"""Recorded central stables, visitors and source protection."""
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'scripts'))
from backfill_central_trainers import parse_trainer, spells, observations, CENTRAL, track


def data(file):
    return json.loads((ROOT/'data'/(file+'.json')).read_text())


def page(horse, race, trainer='[東]池上昌和', tid='01150'):
    marker, name = trainer.split(']')
    return f"""2024年10月19日 4回東京5日
      <table summary="レース結果"><tr><th>着順</th><th>馬番</th><th>馬名</th><th>調教師</th></tr>
      <tr><td>{race['finish']}</td><td>{int(race['horse_number'])}</td>
      <td><a href="/horse/{horse['netkeiba_id']}/">{horse['name']}</a></td>
      <td>{marker}]<a href="/trainer/result/recent/{tid}/">{name}</a></td></tr></table>"""


class CentralTrainers(unittest.TestCase):
    def setUp(self):
        detail = data('horses/168')
        self.race = next(r for r in detail['races'] if r['race_id']=='202405040508')
        self.horse = detail['horse']

    def test_regions_id_bound_full_name_and_guest(self):
        h,r = self.horse,self.race
        result = parse_trainer(page(h,r),h,r)
        self.assertEqual((result['date'],result['trainer'],result['affiliation']),
                         ('2024-10-19','池上昌和','美浦'))
        west = parse_trainer(page(h,r,'[西]中内田充','01137'),h,r)
        self.assertEqual((west['trainer'], west['affiliation']),('中内田充正','栗東'))
        self.assertTrue(west['trainer_url'].endswith('/01137/'))
        self.assertIsNone(parse_trainer(page(h,r,'[地]後藤佑耶','a034e'),h,r))
        with self.assertRaises(ValueError):
            parse_trainer(page(h,r,'[東]別名','01137'),h,r)

    def test_rejects_foreign_result_identity_mismatch_and_source_drift(self):
        h,r = self.horse,self.race
        html = page(h,r)
        for invalid in [html.replace('10月19日','10月18日'),html.replace('4回東京','4回京都'),
                        html.replace(h['netkeiba_id'],'0000000000'),html.replace(h['name'],'別馬'),
                        html.replace('調教師','順位'),html.replace('[東]','')]:
            with self.assertRaises(ValueError):
                parse_trainer(invalid,h,r)
        for altered in [dict(r,race_url='https://invalid.example/'),dict(r,horse_number=99),
                        dict(r,finish=42),dict(r,race_no=9)]:
            with self.assertRaises(ValueError):
                parse_trainer(html,h,altered)

    def test_mid_spell_trainer_change_and_incomplete_cache(self):
        rows = [dict(race_url=str(i),trainer_id=t) for i,t in enumerate(['A','B','C'])]
        self.assertEqual(observations(rows,lambda x:x,set()),rows)
        self.assertEqual(observations(rows,lambda x:x,{'2'}),[])
        self.assertEqual(observations(rows,lambda x:None,set()),[])
        self.assertFalse(list(spells([dict(meeting='東京', finish_note='除',race_date='2020/11/01')])))

    def test_all_current_local_runners_have_sourced_jra_history(self):
        verified = data('career_history_verified')['horses']
        archive = data('career_history')['horses']
        seen = set()
        # This is the verified cohort, independent of future live transfers.
        for h in data('horses'):
            hid = str(h['id'])
            if not any(r.get('trainer_id') and r['affiliation'] in ('美浦','栗東')
                       for r in verified.get(hid,{}).get('affiliations',[])):
                continue
            detail = data('horses/'+hid)
            races = {r['race_id']:r for r in detail['races']}
            seen.add(hid)
            self.assertEqual(verified[hid]['netkeiba_id'],h['netkeiba_id'])
            results = [r for r in verified[hid]['affiliations'] if r.get('trainer_id')]
            self.assertTrue(any(r['affiliation'] in ('美浦','栗東') and track(races[r['race_id']]) in CENTRAL
                                for r in results),hid)
            self.assertEqual(len(results),len({r['race_id'] for r in results}),hid)
            for row in results:
                self.assertIn(row,archive[hid]['affiliations'])
                self.assertEqual(row['kind'],'historical_observation')
                race = races[row['race_id']]
                self.assertEqual(row['date'], race['race_date'].replace('/','-'))
                self.assertEqual(row['source_url'],race['race_url'])
                self.assertTrue(row['trainer'])
                if row.get('affiliation_url'):
                    self.assertIn(row['date'].replace('-', '%2F'), row['affiliation_url'])
                    self.assertTrue(row['affiliation_url'].endswith('k_raceNo='+str(race['race_no'])))
        self.assertTrue({'15','16','168','484','646'} <= seen)
        self.assertGreaterEqual(len(seen),260)
        self.assertNotIn('202507030207', {r.get('race_id') for r in verified['16']['affiliations']})


if __name__=='__main__':
    unittest.main()
