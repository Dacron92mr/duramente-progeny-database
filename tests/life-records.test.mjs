import colors from '../chart-colors.js';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {renderMaternalPedigree,renderFemaleFamily} from '../src/horse-profile.mjs';
import {createDetailContent} from '../src/detail-content.mjs';
import {breedingOutcome,renderBreedingYears,historyNames,affiliationChanges,renderAffiliations,renderRegistration} from '../src/life-records.mjs';
import {filterAndSortHorses} from '../src/filtering.mjs';
import {raceJurisdiction,renderRaceHistory,raceSelection,isGradedRace} from '../src/race-history.mjs';
import {filterUpdates,updateRows} from '../src/updates.mjs';
test('breeding results never infer infertility or birth from missing forecasts',()=>{
 const c={cover_year:2025,stallion_name:'A'};
 assert.equal(breedingOutcome(c,[]).label,'尚无结果报告');
 assert.equal(breedingOutcome({...c,result:'报名时已确认受胎'},[]).label,'报名时已确认受胎');
 for(const [text,label] of [['不受胎','未受孕'],['流産','流产'],['死産','死产'],['生後直死','出生后死亡'],['報告なし','尚无报告']])assert.equal(breedingOutcome(c,[{result_year:2026,sire_name:'A',birth_date:text}]).label,label);
 assert.equal(breedingOutcome(c,[{result_year:2026,sire_name:'A',birth_date:'2026. 3.14'}]).label,'已确认生产');
 assert.equal(breedingOutcome({...c,due_date:'2026.3.14'},[]).label,'有预产记录 · 结果待报告');
 const profile={role:'broodmare',coverings:[c],foals:[{result_year:2026,sire_name:'B',birth_date:'死産'}]};const html=renderBreedingYears(profile);assert.match(html,/2025 配种年度/);assert.match(html,/2026 生产记录/);assert.doesNotMatch(html,/已确认生产/);
});
test('mare seasons show dated births and forecasts inline, with unpaired production kept in its own year',()=>{
 const mare = JSON.parse(fs.readFileSync(new URL('../data/horses/2.json',import.meta.url))).stud[0];
 const records = renderBreedingYears(mare);
 assert.doesNotMatch(records, /<details/);
 const years=records.split('<article class="breeding-year">').slice(1);
 assert.match(years[0],/2026 配种年度[\s\S]*キタサンブラック[\s\S]*预产日期[\s\S]*2027 年 3 月 23 日/);
 assert.doesNotMatch(years[0],/已确认生产/);
 assert.match(years[1],/2025 配种年度[\s\S]*エピファネイア[\s\S]*2026 生产结果[\s\S]*已确认生产[\s\S]*2026 年 3 月 14 日/);
 const withEarlierFoal=renderBreedingYears({...mare,foals:[...mare.foals,{result_year:2024,sire_name:'Unpaired',birth_date:'2024-03-10'}]});
 assert(withEarlierFoal.indexOf('2024 生产记录')>withEarlierFoal.indexOf('2025 配种年度'));
});
test('verified historical trainer and owner filters include a horse once',()=>{
 const horse={id:9,name:'Dura',trainer:'B',owner:'Y',affiliation_history:[{trainer:'A',owner:'X'},{trainer:'A',owner:'X'}]};
 assert.deepEqual(historyNames(horse,'trainer'),['B','A']);
 for(const query of ['trainer=A','trainer=B','owner=X','owner=Y','q=A'])assert.equal(filterAndSortHorses([horse],new URLSearchParams(query)).length,1);
 assert.equal(filterAndSortHorses([horse],new URLSearchParams('trainer=C')).length,0);
});
test('mixed race history stays chronological and classification is per race',()=>{
 const races=[{race_date:'2023/12/29',meeting:'大井',race_name:'東京大賞典',finish:3},{race_date:'2024/03/30',meeting:'メイダン',race_name:'Dubai',finish:5},{race_date:'2024/12/01',meeting:'4中京2',race_name:'Champions',finish:3,body_weight:'420(+2)',carried_weight:53}];
 assert.deepEqual(races.map(raceJurisdiction),['NAR','海外','JRA']);const before=JSON.stringify(races);
 const html=renderRaceHistory(races,{raceDistanceText:()=>'',overseasPrize:()=>''});assert(html.indexOf('2024/12/01')<html.indexOf('2024/03/30'));assert.equal(JSON.stringify(races),before);assert.match(html,/负磅/);assert.match(html,/马体重/);assert.match(html,/class="race-open" aria-expanded="false"/);assert.equal((html.match(/<tr data-race-row=/g)||[]).length,3);
});
test('recent ten, full career and year/graded/win intersections use the same immutable records',()=>{
 const rows=JSON.parse(fs.readFileSync(new URL('../data/horses/1.json',import.meta.url))).races;
 const expected=rows.filter(r=>r.race_date.startsWith('2022') && r.finish===1 && isGradedRace(r));
 assert.equal(raceSelection(rows).rows.length,10);
 assert.equal(raceSelection(rows,{all:true}).rows.length,rows.length);
 assert.deepEqual(raceSelection(rows,{year:'2022',graded:true,wins:true}).rows,expected);
 for(const level of ['GI','G2','JpnIII','JGII','J.G1','重賞']) assert(isGradedRace({race_name:'競走（'+level+'）'}));
 for(const level of ['L','OP','1勝クラス','C2']) assert(!isGradedRace({race_name:'競走（'+level+'）'}));
 assert.equal(raceSelection([{race_date:'2026/2/3'},{race_date:'2026-12-01'}]).rows[0].race_date,'2026-12-01');
});
test('updates filter by event date and explicitly include historical additions',()=>{
 const events=[{id:'a',horse_id:9,horse_name:'Dura',recorded_at:'2026-10-20',event_date:'2025-12-11',historical:true,type:'registration',title:'注销',source_url:'https://jra.jp/'}];
 assert.equal(filterUpdates(events,{date:'2025-12-11',horse:9,type:'registration',history:true}).length,1);assert.equal(filterUpdates(events,{date:'2025-12-11'}).length,0);assert.equal(filterUpdates(events,{date:'2026-10-20',history:true}).length,0);assert.match(updateRows(events),/新增历史资料/);assert.match(updateRows(events),/2025/);
});
test('Dura Erede history separates deregistration, later racing and trainer attribution',()=>{
 const history=JSON.parse(fs.readFileSync(new URL('../data/career_history.json',import.meta.url))).horses['9'];assert(history.affiliations.some(e=>e.trainer==='池添学'));assert(history.affiliations.some(e=>e.trainer==='藤田輝信'));assert.equal(history.registration.length,3);assert.equal(history.race_attributions.find(e=>e.date==='2023-12-29').trainer,'池添学');
});

test('stallion yearly cards preserve genuine zero counts',()=>{const html=renderBreedingYears({role:'stallion',fees:[{year:2026,fee_text:'100万円',bred_count:0}],stallion_stats:[{year:2026,births:0,registered_total:0}]});assert.match(html,/<dt>出生<\/dt><dd>0<\/dd>/);});

test('new career notices preserve confirmed versus announced status',()=>{
 const data=JSON.parse(fs.readFileSync(new URL('../data/post_racing_careers.json',import.meta.url))).horses;
 assert.equal(data['9'].events[0].status,'confirmed');
 assert.equal(data['57'].events[0].status,'announced');
 assert.equal(data['57'].events[0].date,'2026-10-24');
 assert.match(updateRows([{...data['57'].events[0],horse_id:57,title:'预定诱导马出道',recorded_at:'2026-10-23'}]),/已公布计划/);
});

test('unchanged affiliation observations collapse without dates or duplicated history',()=>{
 const observations=[{trainer:'辻野 泰之',affiliation:'(栗 東)',observed_at:'2026-07-06',source_url:'https://www.jbis.or.jp/'},{trainer:'辻野泰之',affiliation:'西',owner:'ノルマンディー',observed_at:'2026-07-06',source_url:'https://db.netkeiba.com/'}];
 const before=JSON.stringify(observations),groups=affiliationChanges(observations);
 assert.equal(groups.length,1);assert.equal(groups[0].sources.length,2);assert.equal(groups[0].owner,'ノルマンディー');
 assert.equal(renderAffiliations(observations),'');assert.equal(JSON.stringify(observations),before);
});
test('genuine owner changes and returns to an earlier trainer remain distinct',()=>{
 const events=[{trainer:'A',owner:'X',observed_at:'2024-01-01'},{trainer:'A',owner:'Y',observed_at:'2025-01-01'},{trainer:'B',owner:'Y',date:'2025-06-01'},{trainer:'A',owner:'Y',date:'2026-01-01'}];
 assert.equal(affiliationChanges(events).length,4);
 const html=renderAffiliations(events);assert.match(html,/所属与转厩履历/);assert.match(html,/2024\.01/);assert.doesNotMatch(html,/2024-01-01/);
});
test('internal horse links and external evidence use different arrows',()=>{
 const rows=updateRows([{horse_id:45,horse_name:'星象古盤',title:'资料补充',recorded_at:'2026-10-26',source_url:'https://www.hkjc.com/'}]);
 assert.match(rows,/星象古盤 <svg[^>]*><use href="\.\/icons\.svg#arrow-right"/);assert.match(rows,/来源 <svg[^>]*><use href="\.\/icons\.svg#external"/);
});

test('one retirement announcement is displayed once while registration changes remain',()=>{
 const careers=JSON.parse(fs.readFileSync(new URL('../data/post_racing_careers.json',import.meta.url))).horses['67'].events;
 const registration=JSON.parse(fs.readFileSync(new URL('../data/career_history.json',import.meta.url))).horses['67'].registration;
 const vm={registration,postRacing:careers,racing:{records:[]}};
 assert.equal(renderRegistration(vm),'');
 assert.match(renderRegistration({...vm,postRacing:[]}),/牧场公布退役/);
 assert.match(renderRegistration({...vm,registration:[{...registration[0],title:'中央登记注销'}]}),/中央登记注销/);
 assert.match(renderRegistration({...vm,postRacing:[{...careers[0],source_url:'https://example.org/another'}]}),/牧场公布退役/);
 assert.equal(registration.length,1);
});

test('generic local affiliation does not create a duplicate trainer tenure',()=>{
 const events=[{trainer:'大塚信次',affiliation:'(西脇)',observed_at:'2026-07-06'}, {trainer:'大塚信次',owner:'大黒富美子',affiliation:'地',observed_at:'2026-07-06'}, {trainer:'菅原勲',owner:'大黒富美子',affiliation:'岩手',observed_at:'2026-10-28'}];
 const before=JSON.stringify(events),rows=affiliationChanges(events);
 assert.equal(rows.length,2);assert.equal(rows[1].affiliation,'西脇');
 assert.equal(rows[1].sources.length,2);assert.equal(JSON.stringify(events),before);
 assert.equal((renderAffiliations(events).match(/西脇<\/span>大塚信次/g)||[]).length,1);
 assert.doesNotMatch(renderAffiliations(events),/马主：大黒富美子/);
 assert.equal(affiliationChanges([{trainer:'A',affiliation:'地'},{trainer:'A',affiliation:'栗東'}]).length,2);
 assert.equal(affiliationChanges([{trainer:'A',affiliation:'岩手'},{trainer:'A',affiliation:'西脇'}]).length,2);
});

test('annual stallion records include breeding outcomes and racing progeny when reported',()=>{
 const card=renderBreedingYears({role:'stallion',fees:[{year:2025,runners_count:8,winners_count:3,representative:'Example'}],stallion_stats:[{year:2025,bred_total:10,bred_thoroughbred:10,no_foal:1,changed_mating:0}]});
 for(const [label,value] of [['出赛马',8],['胜马',3],['代表产驹','Example'],['无产驹等',1],['改配',0]])assert(card.includes('<dt>'+label+'</dt><dd>'+value+'</dd>'));
 assert.doesNotMatch(card,/其中纯血马|<table|<dd>—/);
});
test('the maternal line and crosses are directly readable without dosage data or a glossary',()=>{
 const pedigree = {dam:{}, broodmareSire:{name:'Motivator',line:'Northern Dancer'}, crosses:'Mr. Prospector(USA) ：S4×M5 <b> ：M5xM5'};
 const helpers = {damAgeText:()=>''};
 const text = renderMaternalPedigree({pedigree},helpers);
 for(const [line, color] of Object.entries(colors.bms)){
  const row=renderMaternalPedigree({pedigree:{dam:{},broodmareSire:{line}}},helpers);
  assert.ok(row.includes('--lineage-color:'+color),line);
 }
 assert.match(text,/母父.*Motivator.*母父系.*data-profile-filter="bms_line" data-value="Northern Dancer"/);
 assert.match(text,/近交.*Mr\. Prospector.*S4×M5.*&lt;b&gt;.*M5×M5/);
 assert.doesNotMatch(text,/<details|术语/);
 assert.equal(renderMaternalPedigree({pedigree:{dam:{}}},helpers),'');
 assert.equal(renderFemaleFamily(pedigree),'');
 const metrics = renderFemaleFamily({dp:'3-2-1-0-0',di:0,cd:0,points:6},{dosage_source_url:'https://www.pedigreequery.com/a'});
 assert.match(metrics,/共 6 点.*DP.*DI.*CD.*pedigreequery/);
 assert.doesNotMatch(metrics,/<details|术语/);
});

test('breeding records retain direct book credits and omit the collection log',()=>{
 const {studSection} = createDetailContent();
 const profile = {source_name:'Japan Stud Book',studbook_url:'https://www.studbook.jp/users/horse?id=1'};
 const text = studSection([profile]);
 assert.match(text,/data-link-purpose="source" href="https:\/\/www\.studbook\.jp.*Japan Stud Book/);
 assert.doesNotMatch(text,/source-section|采集时间/);
 assert.doesNotMatch(studSection([{...profile,studbook_url:'javascript:void(0)'}]),/javascript:/);
});

test('affiliations and actual starts stay distinct, with no trips or exclusions treated as transfers', () => {
 const data=path=>JSON.parse(fs.readFileSync(new URL('../data/'+path+'.json',import.meta.url)));
 const career=data('career_history').horses;
 function html(id) {
  const {affiliations,race_attributions}=career[id];
  const {horse,races}=data('horses/'+id);
  return renderAffiliations(affiliations,race_attributions,races,horse.affiliation);
 }
 for (const id of [1,8,18,145]) assert.equal(html(id),'',String(id));
 assert.match(html(354),/2024\.10[\s\S]*栗東<\/span>中竹和也[\s\S]*大井/);
 assert.doesNotMatch(html(354),/2024\.06/);
 assert.match(html(379),/西脇<\/span>大塚信次[\s\S]*菅原勲[\s\S]*及川良春/);
 assert.match(html(9),/2025\.12[\s\S]*池添学[\s\S]*2026\.04[\s\S]*藤田輝信/);
 assert.match(html(86),/美浦<\/span>古賀慎明[\s\S]*高知<\/span>中西達也[\s\S]*岩手<\/span>菅原学/);
 assert.doesNotMatch(html(86),/同日资料并列/);
});

test('central returnees are visible from actual local classes even without a trainer backfill',()=>{
 const detail=id=>JSON.parse(fs.readFileSync(new URL('../data/horses/'+id+'.json',import.meta.url)));
 for(const id of [299,105,164,173,217,219,246,264,279,293,303,307,326,342,351,390,398,437,494]){
  const {horse,races}=detail(id);
  const text=renderAffiliations([],[],races,horse.affiliation);
  assert.match(text,/所属与转厩履历/,String(id));
  assert.match(text,/class="region local"/,String(id));
 }
 // Graded visitors and invitational races carrying e.g. B2B3, C1 or 3歳 in the short title.
 for(const id of [8,18,30,36,112,140,142,144,151,167,186,207,210,256,266,285,314,414,420,519,545,550]){
  const {horse,races}=detail(id);
  assert.equal(renderAffiliations([],[],races,horse.affiliation),'',String(id));
 }
});

test('one real ordinary NAR start is enough, but scratchings and exchanges are not',()=>{
 const start={race_url:'https://example.org/1',meeting:'川崎',race_date:'2022-09-13',finish:1};
 const render=(race_name,patch={})=>renderAffiliations([],[],[{...start,race_name,...patch}],'美浦');
 for(const name of ['C1二組','Ｃ３五 六','B1','B2特別','3歳条件','一般','鈴蘭賞(C2)']) {
  assert.match(render(name),/class="region local"[^>]+>川崎/,name);
 }
 for(const name of ['川崎記念(JpnI)','中央交流特別(B2)','ＪＲＡ交流(C1)','Ｊ交 若葉賞(3歳)','マルチフェア特別(B2B3)']){
  assert.equal(render(name),'',name);
 }
 for(const finish_note of ['取','除'])assert.equal(render('C2',{finish:null,finish_note}),'');
 assert.equal(render('C2',{race_url:''}),'');
});

test('Preemie keeps its two documented stables and dates, independent of catalogue refreshes',()=>{
 const read=name=>JSON.parse(fs.readFileSync(new URL('../data/'+name+'.json',import.meta.url)));
 const {horse,races}=read('horses/299');
 const history=read('career_history').horses[299];
 assert.equal(history.netkeiba_id,'2019107061');
 assert.equal(horse.search_aliases,'Preemie 早产');
 const text=renderAffiliations(history.affiliations,history.race_attributions,races,horse.affiliation);
 assert.doesNotMatch(text,/出赛足迹|时间与来源|首末|有练马师署名的赛果|<details/);
 assert.equal((text.match(/<ol/g)||[]).length,1);
 const stables=text;
 assert.match(stables,/2022\.09 – 2024\.08[\s\S]*region local"[^>]+>川崎<\/span>佐々木仁[\s\S]*2024\.11 – 2025\.01[\s\S]*region miho"[^>]+>美浦<\/span>田中博康/);
 assert.equal((stables.match(/<li>/g)||[]).length,2);
 assert.match(stables,/https:\/\/[^"]*jra\.jp\/JRADB[^"]*2019107061[^"]*".*2024\.09\.28 转入中央/);
 assert.doesNotMatch(text,/db\.netkeiba\.com|HorseMarkInfo/);
});

test('one timeline combines confirmed periods with the final stable, without counting graded visits',()=>{
 const read=name=>JSON.parse(fs.readFileSync(new URL('../data/'+name+'.json',import.meta.url)));
 const history=read('career_history').horses;
 const show=id=>{
  const {horse,races}=read('horses/'+id);
  return renderAffiliations(history[id].affiliations,history[id].race_attributions,races,horse.affiliation);
 };
 const text=show(15);
 assert.equal((text.match(/<li>/g)||[]).length,2);
 assert.match(text,/栗東<\/span>斉藤崇史[\s\S]*region local"[^>]+>川崎<\/span>内田勝義/);
 assert.doesNotMatch(text,/盛岡|佐賀|名古屋|时间与来源|首末|<details|出赛足迹|—/);
 assert.match(show(410),/門別[\s\S]*船橋/);
 assert.deepEqual([...show(105).matchAll(/class="region (\w+)"/g)].map(m=>m[1]),['ritto','local','ritto']);
});

test('central trainers precede local stables without stale snapshots creating return trips',()=>{
 const read=name=>JSON.parse(fs.readFileSync(new URL('../data/'+name+'.json',import.meta.url)));
 const history=read('career_history').horses;
 const show=id=>{
  const {horse,races}=read('horses/'+id);
  return renderAffiliations(history[id].affiliations,[],races,horse.affiliation);
 };
 for(const [id,trainer] of [[168,'池上昌和'],[484,'小西一男']]){
  const html=show(id);
  assert.equal((html.match(/<li>/g)||[]).length,2);
  assert.match(html,new RegExp('region miho"[^>]*>美浦</span>'+trainer+'[\\s\\S]*船橋</span>山下貴之'));
 }
 assert.match(show(150),/region ritto"[^>]*>栗東<\/span>藤原英昭[\s\S]*region miho"[^>]*>美浦<\/span>粕谷昌央/);
 assert.match(show(646),/美浦<\/span>根本康広[\s\S]*笠松<\/span>後藤佑耶[\s\S]*岩手<\/span>橘友和/);
 assert.equal((show(646).match(/橘友和/g)||[]).length,1);
 assert.doesNotMatch(show(16),/2025\.07.*田中剛/);
 assert.equal((show(16).match(/荒山勝徳/g)||[]).length,1);
 assert.match(show(168),/2025\.05 – 2026\.11[\s\S]*船橋/);
 assert.match(show(484),/2026\.09 – 2026\.11[\s\S]*船橋/);
 let covered=0;
 for(const [id,entry] of Object.entries(history)){
  const previous=entry.affiliations.filter(e=>e.trainer_id && e.race_id && e.kind==='historical_observation' && ['美浦','栗東'].includes(e.affiliation));
  if(!previous.length)continue;
  covered++;
  const html=show(id);
  assert.match(html,/class="region (miho|ritto)"/,id);
  assert.match(html,/class="region local"/,id);
  assert.doesNotMatch(html,/>中央<\/span>/,id);
  for(const record of previous)assert.ok(html.includes(record.trainer),id);
 }
 assert.ok(covered>=260);
});
