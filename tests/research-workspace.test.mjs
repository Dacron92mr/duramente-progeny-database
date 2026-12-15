import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createProfileModel,racingBreakdown} from '../src/profile-model.mjs';
import {clusterPoints,MAP_REGIONS} from '../src/racecourse-map.mjs';
const read=async path=>JSON.parse(await readFile(new URL('../'+path,import.meta.url),'utf8'));
test('performance rates exclude absent, unfinished and string finishes without dropping raw records',()=>{
 const races=[{finish:1,race_date:'2020/1/1',surface:'芝',distance_m:1200},{finish:3,race_date:'2020/2/1',surface:'芝',distance_m:1600},{finish:null,finish_note:'中',surface:'ダ'},{finish:0},{finish:'1'}];
 const result=racingBreakdown(races);assert.equal(result.total,5);assert.equal(result.valid,2);assert.equal(result.victories.length,1);assert.equal(result.year[0].n,2);assert.equal(result.year[0].winRate,.5);assert.equal(result.surface.find(r=>r.key==='泥地').winRate,null);assert.equal(result.distance.reduce((n,r)=>n+r.records.length,0),5);assert.equal(races[2].finish,null);
});
test('structured profiles retain source records and only resolve siblings by netkeiba ID',async()=>{
 const data=await read('data/horses/1.json');const before=JSON.stringify(data);const vm=createProfileModel(data,[{name:'同名',netkeiba_id:'1234567890'}],[{id:99,name:'其他名',netkeiba_id:'1234567890'}]);
 assert.equal(vm.pedigree.siblings[0].localId,99);assert.equal(vm.racing.records,data.races);assert.equal(vm.breeding.records,data.stud);assert.equal(vm.pedigree.dam.age,data.horse.dam_age_at_foaling);assert.equal(JSON.stringify(data),before);
 const src=await readFile(new URL('../src/horse-profile.mjs',import.meta.url),'utf8');assert(!src.includes('.detail-grid'));assert(!src.includes('firstElementChild.textContent'));
});
test('screen clustering preserves every member, merges transitive overlaps and separates after zoom',()=>{
 const points=[{x:0},{x:20},{x:40},{x:100}];assert.deepEqual(clusterPoints(points,p=>[p.x,0]).map(g=>g.length),[3,1]);assert.equal(clusterPoints(points,p=>[p.x*3,0]).length,4);assert(MAP_REGIONS.east.test({lon:139.5,lat:35.6}));assert(!MAP_REGIONS.east.test({lon:141,lat:43}));
});
test('course population index reconciles starts, wins and top-three with existing aggregate',async()=>{
 const index=await read('data/analytics/racecourse_population.json'),stats=await read('data/analytics/racecourses.json'),horses=await read('data/horses.json');const ids=new Set(horses.map(h=>String(h.id)));
 for(const row of stats.table){const found=index.courses[row.label];if(!row.starts){assert(!found);continue;}assert.equal(found.starts,row.starts,row.label);assert.equal(found.wins,row.wins_starts,row.label);assert.equal(found.top3,row.top3,row.label);assert.equal(new Set(found.horse_ids).size,found.horse_ids.length);assert(found.horse_ids.every(id=>ids.has(id)));}
});

test('a regional transfer resolves the current owner’s silk by both ID and name', () => {
  const central = {id:1, owner:'甲', owner_id:'001', trainer_region:'栗東', owner_color_url:'https://example.org/001.gif'};
  const regional = {id:2, owner:'甲', owner_id:'001', trainer_region:'地方', owner_color_url:'https://example.org/previous.gif'};
  const silk = (horse, catalogue) => createProfileModel({horse}, [], catalogue).identity.ownerSilk;
  assert.equal(silk(central, []), central.owner_color_url);
  assert.equal(silk(regional, [central]), central.owner_color_url);
  assert.equal(silk({...regional, owner_color_url:null}, [central]), central.owner_color_url);
  assert.equal(silk({...regional, owner_id:'002'}, [central]), '');
  assert.equal(silk({...regional, owner:'乙'}, [central]), '');
  assert.equal(silk(regional, [central,{...central,owner_color_url:'https://example.org/other.gif'}]), '');
});
