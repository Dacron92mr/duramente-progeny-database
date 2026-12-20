import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createDetailContent} from '../src/detail-content.mjs';
import {classifiedRace} from '../src/race-surfaces.mjs';
import {createProfileModel} from '../src/profile-model.mjs';
import {scopeRows,surfaceSample} from '../src/racecourse-analysis.mjs';
import {renderPostRacing,renderBlackType,renderMaternalPedigree,latestProfileEvent,profileStatus} from '../src/horse-profile.mjs';
const read=p=>JSON.parse(fs.readFileSync(new URL('../data/'+p,import.meta.url)));
test('four synthetic starts and one win are corrected without changing source records',()=>{
 const detail=read('horses/2371.json'),before=JSON.stringify(detail),vm=createProfileModel(detail);
 const rows=vm.racing.records.filter(r=>r.surface==='合成');
 assert.equal(rows.length,4);assert.equal(rows.filter(r=>r.finish===1).length,1);
 assert(rows.every(r=>r.source_surface==='芝'));
 assert.equal(JSON.stringify(detail),before);
 const display=createDetailContent().raceRows(rows,detail.horse);assert.match(display,/合成跑道 1600m/);assert.doesNotMatch(display,/芝地/);
 const awd=read('analytics/awd.json').summary;assert.equal(awd.overall_wins,awd.turf_wins+awd.dirt_wins+awd.synthetic_wins);const wins=read('horses.json').flatMap(h=>read(`horses/${h.id}.json`).races||[]).filter(r=>r.finish===1&&['芝','ダ','合成'].includes(classifiedRace(r).surface)&&Number(r.distance_m)>0);assert.equal(awd.overall_wins,wins.length);
 for(const [meeting,surface] of Object.entries(read('surface_classifications.json').courses))assert.equal(classifiedRace({meeting,surface:'芝'}).surface,surface);
 const turf={meeting:'東京',surface:'芝'};assert.equal(classifiedRace(turf),turf);
});
test('AWD discrepancy ranks include every qualifying horse and preserve both directions',()=>{
  const eligible=read('horses.json').filter(horse=>{
    if(horse.dosage_index==null || horse.center_of_distribution==null) return false;
    const wins=read(`horses/${horse.id}.json`).races.filter(r=>r.finish===1 && r.distance_m>0
      && ['芝','ダ','合成'].includes(classifiedRace(r).surface));
    return wins.length>=2;
  });
  const ranked=read('analytics/awd.json').discrepancies;
  assert.equal(ranked.length,eligible.length);
  assert.deepEqual(new Set(ranked.map(row=>row.horse_id)),new Set(eligible.map(horse=>horse.id)));
  for(const sign of [1,-1]) {
    const gaps=ranked.filter(row=>row.stamina_gap*sign>0).map(row=>Math.abs(row.stamina_gap));
    assert(gaps.length>7);
    assert(gaps.every((gap,i)=>i===0 || gap<=gaps[i-1]));
  }
});
test('jurisdiction counts reconcile and each surface has its own minimum sample',()=>{
 const data=read('analytics/racecourses.json');
 const groups=['JRA','NAR','Overseas'].map(s=>scopeRows(data.table,s));
 assert.equal(groups.flat().length,data.table.length);
 assert.equal(scopeRows(data.table,'All').reduce((n,r)=>n+r.starts,0),groups.flat().reduce((n,r)=>n+r.starts,0));
 const row={surface:{芝:{starts:1,wins:1},ダ:{starts:30,wins:3}}};
 assert.equal(surfaceSample(row,'芝',30),null);assert.equal(surfaceSample(row,'芝',1).rate,100);
 assert.equal(surfaceSample(row,'ダ',30).rate,10);assert.equal(surfaceSample(row,'合成',1),null);
 assert.equal(data.overseas_history.filter(r=>Number.isInteger(r.finish)&&r.finish>0).length,groups[2].reduce((n,r)=>n+r.starts,0));assert(data.overseas_history.every(r=>r.country&&r.race_url&&r.horse_id));
 for(const name of ['Pakenham Synthetic','Ballarat Synthetic'])assert.deepEqual(Object.keys(data.table.find(r=>r.label===name).surface),['合成']);
});
test('dated careers match horse identity, distinguish plans and need no breeding record',()=>{
 const careers=read('post_racing_careers.json').horses;
 for(const id of [9,14,17,57,67,96,288,591,677,689,709]) assert.ok(careers[id]);
 for(const [id,row] of Object.entries(careers)){
  const horse=read('horses/'+id+'.json').horse;
  assert.equal(row.netkeiba_id,horse.netkeiba_id);assert.equal(row.name,horse.name);
  assert(row.events.every(e=>/^https:\/\//.test(e.source_url)&&/^\d{4}-\d{2}-\d{2}$/.test(e.date)));
  assert.match(renderPostRacing(row.events),/退役后去向/);
 }
 assert.match(renderPostRacing(careers[17].events),/已公布计划/);
 assert.match(renderPostRacing(careers[17].events),/已确认/);
 const shiga=careers[288].events[0];
 assert.equal(shiga.role,'planned_riding');assert.equal(shiga.status,'announced');
 assert.equal(shiga.date,'2026-05-11');assert.equal(shiga.location,'滋賀県');assert.equal(shiga.organization,null);
 assert.match(renderPostRacing([shiga]),/已公布计划/);
 assert.equal(renderPostRacing([]),'');
});
test('black type includes a verified placed sibling and retains event-level evidence',()=>{
 const catalog=read('black_type_siblings.json');
 const sister=catalog.dams['000a012f78'].find(s=>s.name==='ルージュスティリア');
 assert.equal(sister.evidence[0].finish,3);assert.equal(sister.evidence[0].grade,'G3');
 assert.match(renderBlackType([sister]),/第3名/);
 for(const siblings of Object.values(catalog.dams))for(const sibling of siblings)for(const e of sibling.evidence){
  if (!['G1','G2','G3','L'].includes(e.grade)) {
   assert(['G1','G2','G3','L','LR'].includes(e.catalogue_designation));
   assert.match(e.designation_source,/^https:\/\//);
  }assert(e.finish>=1&&e.finish<=3);assert(e.source_url);
 }
});

test('sibling cards rank wins before placings, preserve source links and hide internal audit notes',()=>{
 const catalog=read('black_type_siblings.json');
 const sister=catalog.dams['000a011a19'].find(s=>s.name==='リスグラシュー');
 const originalOrder=sister.evidence.map(e=>e.source_url);
 const html=renderBlackType([sister],{note:'内部备注'});
 assert.deepEqual(sister.evidence.map(e=>e.source_url),originalOrder);
 const orderedRaces=['有馬記念', 'コックスプレート', '宝塚記念', 'エリザベス女王杯', '東京新聞杯', 'ヴィクトリアマイル', '金鯱賞'];
 const positions=orderedRaces.map(race=>html.indexOf(race));
 assert(positions.every((index,i)=>index>=0 && (!i || index>positions[i-1])));
 assert.equal(html.match(/class="finish first sibling-place"/g).length,6);
 assert(html.includes(catalog.definition_source));
 assert.doesNotMatch(html,/内部备注|同母名单|已核对赛绩|收录说明与来源/);
 assert.equal(renderBlackType([],{siblings_listed:3}),'');
 for (const url of originalOrder) assert(html.includes(url));
});

test('profile omits the redundant legacy sibling block',()=>{
 const html=renderMaternalPedigree({pedigree:{dam:{}},sourceHorse:{},blackType:[],notableSiblings:[]},{horseDamCell:()=>'',damAgeText:()=>''});
 assert.doesNotMatch(html,/同母黑体马|原有同母重赏资料|暂无同母重赏冠军资料/);
});
test('new HKJC name matches list and detail and is searchable',()=>{
 const horse=read('horses.json').find(h=>h.id===45),detail=read('horses/45.json').horse;
 assert.equal(horse.hkjc_name_zh,'星象古盤');assert.equal(detail.hkjc_name_zh,horse.hkjc_name_zh);assert.match(horse.search_aliases,/星象古盘/);
});

test('Dark Eclipse retirement and planned teaser role remain separate facts',()=>{
 const career=read('post_racing_careers.json').horses['67'];
 assert.equal(career.netkeiba_id,read('horses/67.json').horse.netkeiba_id);
 assert.equal(career.events[0].status,'announced');assert.equal(career.events[0].role,'planned_teaser');
 assert.match(renderPostRacing(career.events),/试情马/);
 assert.equal(read('career_history_verified.json').horses['67'].registration[0].status,'confirmed');
});

test('profile lead uses the event date and keeps deregistration separate from confirmed retirement',()=>{
 const vm={sourceHorse:{status:'抹消'},breeding:{records:[]},racing:{records:[{race_date:'2026/03/01',race_name:'Recent start',finish:2}]},
   news:[{date:'2026-02-28',verified_at:'2026-12-01',title:'Earlier report'}],
   postRacing:[]};
 assert.equal(profileStatus(vm),'竞赛登记注销');
 assert.equal(latestProfileEvent(vm).kind,'最近出赛');
 vm.news.push({date:'2026-04-01',title:'Return to training'});
 assert.equal(latestProfileEvent(vm).title,'Return to training');
 vm.postRacing.push({date:'2026-05-01',status:'confirmed',source_url:'https://example.org/career',summary:'已退役'});
 assert.equal(profileStatus(vm),'已退役');
 assert.equal(latestProfileEvent(vm).kind,'退役后去向');
 vm.postRacing=[];vm.sourceHorse.status='牝5歳';
 assert.equal(profileStatus(vm),'');
 vm.sourceHorse.status='現役';assert.equal(profileStatus(vm),'现役');
});

test('a stud fee has a season and a separate announcement date',()=>{
 const fee={year:2027,fee_text:'80万円'};
 const vm={news:[{date:'2026-12-01',title:'较早的消息'}],racing:{records:[]},breeding:{records:[{fees:[fee]}]}};
 assert.equal(latestProfileEvent(vm).date,'2026-12-01');
 fee.date='2026-12-03';
 assert.equal(latestProfileEvent(vm).date,'2026-12-03');
 assert.match(latestProfileEvent(vm).title,/2027 年配种费/);
});

test('the mare’s own registration records take precedence over earlier coverings',()=>{
 const record={role:'broodmare',coverings:[{}],cessation:{date:'2026-06-10',source_url:'https://example.org/register',reason:'死亡'}};
 const vm={sourceHorse:{},breeding:{records:[record]}};
 assert.equal(profileStatus(vm),'已故');
 record.cessation.reason='輸出';
 assert.equal(profileStatus(vm),'日本繁殖登记已结束');
});

test('aftercare dates and later starts determine the retirement label',()=>{
 const event = {event_kind:'therapy_horse_update', date:'2024-06-15', source_url:'https://example.org/farm'};
 const vm = {sourceHorse:{status:'現役'}, racing:{records:[]}, breeding:{records:[]}, news:[event]};
 assert.equal(profileStatus(vm),'已退役');
 vm.racing.records.push({race_date:'2025/02/01'});
 assert.equal(profileStatus(vm),'现役');
 vm.racing.records = [];
 event.event_kind='regional_deregistration';
 assert.equal(profileStatus(vm),'现役');
 event.event_kind='riding_club_arrival';
 event.date='2025-12';
 assert.equal(profileStatus(vm),'乘用马记录');
 vm.breeding.records=[{role:'broodmare',coverings:[{}]}];
 assert.equal(profileStatus(vm),'繁殖母马');
 vm.breeding.records=[{role:'broodmare',news:[{event_kind:'broodmare_expectation',url:'https://example.org/farm'}]}];
 assert.equal(profileStatus(vm),'繁殖母马');
 vm.breeding.records=[];
 vm.news=[];
 vm.sourceHorse.status='中央抹消';
 assert.equal(profileStatus(vm),'中央竞马登记已注销');
});

test('international G1 wins remain in view and catalogue names link to their own source', () => {
 const dams=read('black_type_siblings.json').dams;
 const love=dams['000a01179f'].find(row=>row.name==='ラヴズオンリーユー');
 const first=renderBlackType([love]).split('<details')[0];
 for (const name of ['クイーンエリザベスⅡ世カップ','香港カップ','ブリーダーズカップフィリー','優駿牝馬']) assert(first.includes(name),name);
 const cathryn=dams['000a0137fc'].find(row=>row.name_en==='Cathryn Sophia');
 const html=renderBlackType([cathryn]);
 assert.match(html,/キャスリンソフィア[\s\S]*Cathryn Sophia[\s\S]*Kentucky Oaks/);
 assert(html.includes(cathryn.identity_source));
 assert(html.includes(cathryn.evidence[0].source_url));
});
