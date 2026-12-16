import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cohortShares, matingShares, pairingGroups} from '../src/pedigree-pairings.mjs';

test('every foal belongs to its birth cohort, including uncommon and unknown lines',()=>{
  const report = cohortShares([
    {birth_year:2019,bms_line:'Hampton'},{birth_year:2018,bms_line:'A'},
    {birth_year:2019,bms_line:'A'},{birth_year:2019,bms_line:null},
  ],['A','Other']);
  assert.deepEqual(report.lines,['A','Other','Hampton','未分类']);
  assert.deepEqual(report.years,[{year:2018,total:1,counts:{A:1}},{year:2019,total:3,counts:{Hampton:1,A:1,未分类:1}}]);
});

test('multiple graded winners and stable pairings use distinct criteria and real winners',()=>{
  const summaries = [
    {label:'オルフェーヴル',foals:3,winners:3,graded_winners:3},
    {label:'Motivator',foals:2,winners:2,graded_winners:1},
    {label:'Orpen',foals:4,winners:3,graded_winners:0,winner_foal_rate:.75,representatives:[]},
  ];
  const horses = [
    {id:3,name:'B',broodmare_sire:'Orpen',achievement_class:'2勝クラス',career_summary:'10戦3勝',earnings_netkeiba:60},
    {id:5,name:'A',broodmare_sire:'Orpen',achievement_class:'3勝クラス',career_summary:'10戦4勝',earnings_netkeiba:50},
    {id:6,name:'C',broodmare_sire:'Orpen',achievement_class:'未勝利',career_summary:'5戦0勝',earnings_netkeiba:70},
  ];
  const {graded,steady,core,largest} = pairingGroups(horses,summaries);
  assert.deepEqual(graded.map(r=>r.label),['オルフェーヴル']);
  assert.deepEqual(steady.map(r=>r.label),['Orpen']);
  assert.deepEqual(steady[0].representatives.map(r=>r.id),[5,3]);
  assert.equal(steady[0].established,2);
  assert.equal(core.length,2);
  assert.equal(largest[0].label,'Orpen');
});

test('the six plotted shares account for the whole cohort without changing rare lines',()=>{
  const horses = [{birth_year:2019,bms_line:'Hampton'},{birth_year:2019,bms_line:'Other'},{birth_year:2019,bms_line:'Sunday Silence'}];
  const [row] = matingShares(horses,['Northern Dancer','Sunday Silence','Native Dancer','Nasrullah','Turn-to','Other']);
  assert.deepEqual(row.grouped,[0,1,0,0,0,2]);
  assert.deepEqual(row.extra,[['Hampton',1]]);
  assert.equal(row.grouped.reduce((a,b)=>a+b),row.total);
  assert.equal(horses[0].bms_line,'Hampton');
});
