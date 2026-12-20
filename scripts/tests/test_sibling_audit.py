import json,sys,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts'))
from audit_siblings import evidence,parse_offspring
from sibling_internationals import evidence_order, runner_id, merge_result
class SiblingAuditTests(unittest.TestCase):
 def race(self,**extra):
  return {'finish':3,'race_name':'中京記念(GIII)','meeting':'3中京8','surface':'芝','race_date':'2023/07/23','race_url':'https://db.netkeiba.com/race/202307030811/',**extra}
 def test_placed_blacktype_is_included_but_fourth_is_not(self):
  self.assertEqual(len(evidence([self.race()])[0]),1)
  self.assertEqual(evidence([self.race(finish=4)]),([],[]))
 def test_regional_grade_needs_separate_designation_review(self):
  confirmed,pending=evidence([self.race(race_name='JBCレディスクラシック(JpnI)',meeting='大井',surface='ダ')])
  self.assertEqual(confirmed,[]);self.assertEqual(len(pending),1)
 def test_op_is_a_review_candidate_not_automatic_blacktype(self):
  confirmed,pending=evidence([self.race(race_name='テスト(OP)')])
  self.assertEqual(confirmed,[]);self.assertEqual(len(pending),1)
 def test_sectional_anomaly_does_not_hide_independently_valid_placing(self):
  from test_weekly_sync import page,HORSE,VALUES
  from sync_sources import parse_races
  values=VALUES.copy();values[-2]='114'
  with self.assertRaises(ValueError):parse_races(page(values=values),HORSE)
  self.assertEqual(parse_races(page(values=values),HORSE,check_sectionals=False)[0]['finish'],1)
 def test_wrong_maternal_link_rejected(self):
  html='<table summary="競走馬検索結果"><tr><th>Header</th></tr><tr>'+''.join('<td>x</td>' for _ in range(8))+'</tr></table>'
  with self.assertRaisesRegex(ValueError,'maternal identity'):parse_offspring(html,'123')
 def test_built_catalogue_does_not_duplicate_placed_race(self):
  from build_black_type_siblings import build
  import tempfile,shutil
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);shutil.copytree(ROOT/'data',root/'data')
   from build_verified_siblings import refresh_international
   original=(root/'data/verified_siblings.json').read_bytes()
   refresh_international(root/'data')
   self.assertEqual(original,(root/'data/verified_siblings.json').read_bytes())
   catalog=build(root)
   self.assertEqual(catalog,json.loads((ROOT/'data/black_type_siblings.json').read_text()))
   for entries in catalog['dams'].values():
    ranks=[evidence_order(entry['evidence'][0])[:3] for entry in entries]
    self.assertEqual(ranks,sorted(ranks))
    for entry in entries:
     self.assertEqual(entry['evidence'],sorted(entry['evidence'],key=evidence_order))
     keys=[(e['date'],e['finish']) for e in entry['evidence']]
     self.assertEqual(len(keys),len(set(keys)),entry['name'])
 def test_published_coverage_includes_every_horse(self):
  horses=json.loads((ROOT/'data/horses.json').read_text());catalog=json.loads((ROOT/'data/verified_siblings.json').read_text())
  self.assertEqual(set(catalog['coverage']),{str(h['id']) for h in horses})
  decisions=json.loads((ROOT/'data/sibling_race_designations.json').read_text())['international']
  sources={(r['dam_id'],runner_id(r)):r for r in decisions}
  dams={h['dam_netkeiba_id']:h['dam'] for h in horses}
  for dam,entries in catalog['dams'].items():
   self.assertEqual(len(entries),len({runner_id(e) for e in entries}))
   for entry in entries:
    if 'mare_id='+dam not in entry['identity_source']:
     record=sources[dam,runner_id(entry)]
     self.assertEqual(record['dam'],dams[dam])
     self.assertEqual(record['identity_source'],entry['identity_source'])
     self.assertTrue(entry['identity_source'].startswith('https://'))
     self.assertTrue(all(r.get('international') for r in entry['evidence']))
    if not entry.get('netkeiba_id'):
     self.assertTrue(entry['catalogue_id'].startswith(f"{dam}-{entry['birth_year']}-"))
    for race in entry['evidence']:
     if race.get('international'):
      self.assertIn(race['grade'],('G1','G2','G3','L'))
      self.assertTrue(race['country'])
      if race['grade']=='L':self.assertTrue(race['designation_source'].startswith('https://'))
    self.assertTrue(entry['evidence'])
    for race in entry['evidence']:
     self.assertIn(race['finish'],[1,2,3]);self.assertTrue(race['source_url'].startswith('https://'))
 def test_verified_international_wins_and_placings(self):
  horses={h['id']:h for h in json.loads((ROOT/'data/horses.json').read_text())}
  for filename in ['verified_siblings','black_type_siblings']:
   dams=json.loads((ROOT/'data'/f'{filename}.json').read_text())['dams']
   for horse,name,date,race in [
    (88,'リアルスティール','2016/03/26','ドバイターフ'),
    (88,'ラヴズオンリーユー','2021/04/25','クイーンエリザベス'),
    (88,'ラヴズオンリーユー','2021/11/06','フィリー&メアターフ'),
    (88,'ラヴズオンリーユー','2021/12/12','香港カップ'),
    (77,'シャフリヤール','2022/03/26','ドバイシーマクラシック'),
    (45,'リスグラシュー','2019/10/26','コックスプレート'),
    (15,'マルシュロレーヌ','2021/11/06','ディスタフ'),
    (712,'ジェンティルドンナ','2014/03/29','ドバイシーマクラシック'),
    (63,'キャスリンソフィア','2016/05/06','Kentucky Oaks')]:
    with self.subTest(file=filename,horse=name,date=date):
     runner=next(r for r in dams[horses[horse]['dam_netkeiba_id']] if r['name']==name)
     win=next(r for r in runner['evidence'] if r['date']==date)
     self.assertIn(race,win['race'])
     self.assertEqual((win['grade'],win['finish'],win['international']),('G1',1,True))
   for horse,results in {3:[('G1',2)],4:[('G1',2),('G1',3)],5:[('G1',3)],6:[('G1',2)],9:[('G2',2)],162:[('G2',1)]}.items():
    runner=next(r for r in dams[horses[horse]['dam_netkeiba_id']] if r.get('localId')==horse)
    actual=[(r['grade'],r['finish']) for r in runner['evidence'] if r.get('international')]
    for pair in results:self.assertIn(pair,actual)
 def test_overseas_eligibility_requires_flat_graded_top_three_and_a_source(self):
  for horse,day,grade in [(162,'2025/08/16','G2'),(4,'2024/12/08','G1'),(5,'2025/04/05','G1')]:
   races=json.loads((ROOT/f'data/horses/{horse}.json').read_text())['races']
   race=next(r for r in races if r['race_date']==day)
   self.assertEqual(evidence([race])[0][0]['grade'],grade)
   for change in [{'meeting':'ソウル'}, {'meeting':'不明'}, {'surface':'障'}, {'race_url':''},
                  {'finish':4}, {'race_name':'Trial(OP)'},{'race_name':'Trial(L)'}]:
    self.assertFalse(evidence([{**race,**change}])[0],change)
 def test_venues_outside_the_local_progeny_map(self):
  for meeting in ['デルマー','チャーチルダウンズ','レパーズタウン','バーデンバーデン','Woodbine','ムーニーバレー']:
   confirmed,pending=evidence([self.race(meeting=meeting,race_name='Test（ＧⅡ）')])
   self.assertEqual([r['grade'] for r in confirmed],['G2'])
   self.assertFalse(pending)
 def test_inconsistent_duplicate_is_rejected(self):
  result={'date':'2025/01/01','grade':'G2','finish':1}
  with self.assertRaisesRegex(ValueError,'Conflicting result'):
   merge_result({'name':'test','evidence':[result]},dict(result,finish=2))
if __name__=='__main__':unittest.main()
