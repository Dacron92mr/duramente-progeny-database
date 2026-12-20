import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from build_career_history import build
from build_updates import build as updates
from weekly_sync import merge
class CareerTests(unittest.TestCase):
 def test_manual_anchors_must_match_horse_and_start(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);data=root/'data';(data/'horses').mkdir(parents=True)
   (data/'horses.json').write_text(json.dumps([{'id':1,'netkeiba_id':'123'}]))
   (data/'horses/1.json').write_text(json.dumps({'races':[{'race_id':'abc','race_date':'2024/11/09'}]}))
   path=data/'career_history_verified.json'
   def attempt(nid,day):
    anchor={'kind':'historical_observation','race_id':'abc','date':day,'trainer':'T'}
    path.write_text(json.dumps({'horses':{'1':{'netkeiba_id':nid,'affiliations':[anchor]}}}))
    return build(root)['horses']['1']['affiliations']
   with self.assertRaisesRegex(ValueError,'identity'):attempt('456','2024-11-09')
   with self.assertRaisesRegex(ValueError,'race'):attempt('123','2024-11-10')
   self.assertEqual(attempt('123','2024-11-09'),attempt('123','2024-11-09'))
   self.assertEqual(len(attempt('123','2024-11-09')),1)
 def test_history_observation_preserved_and_deduplicated(self):
  horse={'id':1,'name':'A','netkeiba_id':'123','trainer':'Old'};detail={'horse':horse,'sources':[]}
  new,record=merge(horse,detail,{'trainer':'New','owner':'Owner','affiliation':'栗東'})
  self.assertEqual(new['trainer'],'New');self.assertEqual(detail['sources'],[])
  _,again=merge(new,record,{'trainer':'New','owner':'Owner','affiliation':'栗東'})
  self.assertEqual(len(again['sources']),1)
 def test_update_feed_idempotent_and_historical_dates_separate(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);data=root/'data';(data/'horses').mkdir(parents=True)
   def write(name,value):(data/name).write_text(json.dumps(value))
   write('horses.json',[{'id':1,'name':'A','netkeiba_id':'123'}]);write('horses/1.json',{'races':[],'stud':[],'sources':[]})
   write('post_racing_careers.json',{'horses':{'1':{'events':[{'date':'2024-01-01','summary':'乘马','source_url':'https://example.org/evidence'}]}}})
   first=updates(root,'2026-10-20');second=updates(root,'2026-10-21');self.assertEqual(first['events'],second['events']);self.assertTrue(first['events'][0]['historical']);self.assertEqual(first['events'][0]['recorded_at'],'2026-10-20')
   build(root);self.assertEqual(json.loads((data/'career_history.json').read_text())['horses']['1']['affiliations'],[])
if __name__=='__main__':unittest.main()

class NewsTests(unittest.TestCase):
 def test_announced_events_and_identity_checked_news_survive_rebuild(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);data=root/'data';(data/'horses').mkdir(parents=True)
   def write(name,value):(data/name).write_text(json.dumps(value))
   write('horses.json',[{'id':1,'name':'A','netkeiba_id':'123'}])
   write('post_racing_careers.json',{'horses':{'1':{'events':[{'date':'2026-10-24','status':'announced','summary':'预定诱导马出道','source_url':'https://example.org/plan'}]}}})
   write('horse_news.json',{'events':[{'id':'verified','horse_id':1,'netkeiba_id':'123','date':'2026-10-22','title':'预报名','source_url':'https://example.org/news'},{'id':'wrong-horse','horse_id':1,'netkeiba_id':'999','date':'2026-10-22','title':'不应收录','source_url':'https://example.org/wrong'}]})
   first=updates(root,'2026-10-23');second=updates(root,'2026-10-25')
   self.assertEqual(first['events'],second['events']);self.assertEqual(len(second['events']),2)
   self.assertEqual(next(e for e in second['events'] if e['type']=='career')['status'],'announced')
