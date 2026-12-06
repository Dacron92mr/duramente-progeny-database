import csv
import io
import json
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from race_signals import jra_meetings, jra_starters, nar_starters
from sync_plan import cold_evidence, pending_results, record_check, select
from sync_meta import summarize

DAY = date(2026, 12, 6)
ROOT = Path(__file__).resolve().parents[2]


class RefreshPlanTests(unittest.TestCase):
    def test_overlapping_local_applies_cannot_erase_ledger_progress(self):
        from weekly_sync import catalogue_writer
        with tempfile.TemporaryDirectory() as tmp:
            checkout=Path(tmp)
            with catalogue_writer(checkout):
                with self.assertRaisesRegex(RuntimeError,'another race sync'):
                    with catalogue_writer(checkout): pass
            with catalogue_writer(checkout): pass

    def test_real_catalogue_requires_positive_evidence(self):
        horses = json.loads((ROOT/'data/horses.json').read_text())
        cold = cold_evidence(ROOT, horses)
        self.assertEqual({i:cold[i]['kind'] for i in (20,36,177,340)},
                         {20:'confirmed_broodmare_transition',36:'confirmed_broodmare_transition',
                          177:'documented_covering',340:'registered_broodmare'})
        self.assertIn(1, cold)      # confirmed stallion
        self.assertIn(67, cold)     # confirmed retirement, future teaser work remains a plan
        self.assertNotIn(145, cold) # JRA deregistration alone
        self.assertNotIn(288, cold) # announced riding plan, with no confirmed new occupation
        self.assertTrue(all(e['source_url'].startswith('https://') for e in cold.values()))
        _, plan = select(horses, cold, {}, [], DAY, 'monthly', 0)
        self.assertEqual(plan['hot']+plan['cold']+len(plan['unlinked_ids']),len(horses))
        self.assertIn(2371, plan['unlinked_ids'])

    def test_reviewed_arrival_is_evidence_only_after_it_happens(self):
        horse = {'id':10, 'netkeiba_id':'12345', 'name':'馬'}
        event = {'horse_id':10, 'netkeiba_id':'12345','date':'2026-09-01','source_url':'https://example.org/horse'}
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);data=root/'data';(data/'horses').mkdir(parents=True)
            (data/'post_racing_careers.json').write_text(json.dumps({'horses':{}}))
            (data/'horses/10.json').write_text(json.dumps({'horse':horse,'races':[]}))
            for kind in ('riding_club_arrival','broodmare_arrival_report'):
                for scheduled in (True,False):
                    row={**event,'event_kind':kind}
                    if scheduled: row['scheduled_for']='2026-10-01'
                    (data/'horse_news.json').write_text(json.dumps({'events':[row]}))
                    self.assertEqual(10 in cold_evidence(root,[horse]),not scheduled)

    def test_resume_only_completed_cold_horses_and_reopen_newer_start(self):
        horses = [{'id':i,'netkeiba_id':str(i)} for i in range(1,6)]
        cold = {i:{'date':'2026-01-01'} for i in range(1,6)}
        state = {};chosen,_ = select(horses,cold,state,[],DAY,'monthly',2)
        self.assertEqual([h['id'] for h in chosen],[1,2])
        record_check(state,1,DAY,'2025-01-01','monthly')
        record_check(state,2,DAY,None,'monthly')
        self.assertNotIn('cold_checked',state['2'])
        chosen,_ = select(horses,cold,state,[],DAY,'monthly',5)
        self.assertEqual([h['id'] for h in chosen],[3,4,5,2])
        chosen,_ = select(horses,cold,state,[{'horse_id':1,'date':'2026-12-05'}],DAY,'incremental',1)
        self.assertEqual([h['id'] for h in chosen],[1])
        self.assertIn(horses[0],select(horses,cold,state,[],date(2027,1,1),'monthly',10)[0])
        final_start={'horse_id':1,'date':'2025-12-31'}
        self.assertEqual(select(horses,cold,state,[final_start],DAY,'incremental',1)[0],[horses[0]])

    def test_monthly_schema_failure_cannot_block_the_other_valid_profiles_forever(self):
        horses=[{'id':i,'netkeiba_id':str(i)} for i in range(1,4)]
        cold={i:{'date':'2025-01-01'} for i in range(1,4)};state={}
        for i in range(1,4): record_check(state,i,DAY,None,'monthly',failed=i==1)
        tomorrow=DAY+timedelta(days=1)
        self.assertEqual([h['id'] for h in select(horses,cold,state,[],tomorrow,'monthly',24)[0]],[2,3])
        for i in (2,3): record_check(state,i,tomorrow,'2024-12-01','monthly')
        self.assertEqual([h['id'] for h in select(horses,cold,state,[],tomorrow,'monthly',24)[0]],[1])

    def test_busy_days_reserve_capacity_for_rotation(self):
        horses=[{'id':i,'netkeiba_id':str(i)} for i in range(1,21)];state={}
        covered=set()
        for n in range(12):
            day = DAY + timedelta(days=n)
            signals = [{'horse_id':i,'date':day.isoformat()} for i in range(1,11)]
            selected,plan = select(horses,{},state,signals,day,'incremental',4)
            self.assertEqual(len(selected),4)
            self.assertIn('rotation',[r['reason'] for r in plan['selected']])
            for h in selected: record_check(state,h['id'],day,day.isoformat(),'incremental')
            covered.update(h['id'] for h in selected)
        self.assertEqual(covered,set(range(1,21)))

    def test_hold_multiple_official_starts_and_revisit_result_correction(self):
        state={};a={'source':'NAR','date':'2026-12-01','horse_id':1,'course':'高知','race_no':'3','finish':'2'}
        b={**a,'date':'2026-12-05'}; corrected={**b,'finish':'3'}
        self.assertEqual(pending_results(state,[a,b]),[a,b]);record_check(state,1,DAY,None,'incremental')
        self.assertEqual(pending_results(state,[]),[a,b]);record_check(state,1,DAY,'2026-12-05','incremental')
        self.assertEqual(pending_results(state,[a,b]),[])
        self.assertEqual(pending_results(state,[corrected]),[corrected]);record_check(state,1,DAY,'2026-12-05','incremental')
        self.assertEqual(pending_results(state,[corrected]),[])

    def test_official_meeting_and_starter_boundaries(self):
        html='<h3>12月5日（土曜）</h3><a href="2026/2026-5nakayama1.pdf">成績</a><a href="2026/20261205-hyo-nakayama.pdf">票数</a><h3>11月30日（月曜）</h3><a href="2026/2026-5tokyo9.pdf">成績</a>'
        urls=jra_meetings(html,2026,date(2026,12,3),DAY);self.assertEqual(len(urls),1)
        self.assertTrue(urls[0][1].endswith('2026-5nakayama1.pdf'))
        self.assertEqual(jra_starters('(cid:9872) トラストヨシノブ 牡4 18 ブレイヴロッカー (cid:8)6'),{('トラストヨシノブ','牡',4),('ブレイヴロッカー','セン',6)})
        with self.assertRaises(ValueError): jra_starters('Non-readable document')

    def test_nar_requires_both_parents_birthdate_and_completed_result(self):
        sample={'馬名':'ヒビキ','父馬名':'ドゥラメンテ','母馬名':'タマ','生年月日':'20200101','競走年月日':'20261205','競馬場':'高知','レース番号':'1','着順':'8'}
        csv_data=io.StringIO();w=csv.DictWriter(csv_data,fieldnames=sample);w.writeheader();w.writerows([sample,{**sample,'父馬名':'other'},{**sample,'生年月日':'20190101'},{**sample,'母馬名':'other'},{**sample,'着順':''}]);buf=io.BytesIO()
        with ZipFile(buf,'w') as z: z.writestr('202612_horselist.csv',csv_data.getvalue().encode('utf-8-sig'))
        result=nar_starters(buf.getvalue(),'202612',date(2026,12,5),DAY,{'ヒビキ':{'id':44,'dam':'タマ','foal_birth_date':'2020-01-01'}},'https://example.org')
        self.assertEqual(len(result),1);self.assertEqual((result[0]['finish'],result[0]['date']),('8','2026-12-05'))

    def test_partial_current_feed_keeps_verified_counts_and_discloses_missing(self):
        meta=summarize({'finished_at':'2026-12-06','batch_acceptable':True,'checked_horses':3,'netkeiba_ok':1,'changed_horses':[44],
            'horse_checks':[{'horse_id':i} for i in (23,25,44)],'deferred_official_results':[23,25],
            'discovery_sources':[{'name':'JRA results','status':'failed'}], 'plan':{'mode':'incremental','hot':3,'cold':1,'selected':[23,25,44]}},{},'')
        self.assertEqual((meta['last_attempt_status'],meta['updated_horses'],meta['race_review']['deferred']),('partial',1,2))
        self.assertEqual(meta['sources'][-1]['status'],'failed')
