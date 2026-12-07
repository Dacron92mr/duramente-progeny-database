import test from 'node:test';
import assert from 'node:assert/strict';
import {discoveryStats} from '../src/discovery.mjs';
import {readFileSync} from 'node:fs';
import {matchesQuickFilter} from '../src/filtering.mjs';
test('overview totals use the complete catalogue and the existing graded filter',()=>{
 const horses=JSON.parse(readFileSync(new URL('../data/horses.json',import.meta.url)));
 const stats=discoveryStats(horses);
 assert.equal(stats.total,horses.length);
 assert.deepEqual(stats.years,[2018,2019,2020,2021,2022]);
 assert.equal(stats.graded,horses.filter(h=>matchesQuickFilter(h,'graded')).length);
 assert.deepEqual(discoveryStats([{birth_year:null},{birth_year:'unknown'}]).years,[]);
});

test('cohort cards use the latest complete age window and preserve metric units and missing values',async()=>{
 const {cohortReadings}=await import('../src/cohort-bento.mjs');
 const profile={crops:[{label:'2021',foals:4,winners:1,total_earnings:123456,representatives:[{name:'代表馬'}]},
                       {label:'2020',foals:2,winners:0,total_earnings:0,representatives:[]}],
  crop_development:[{crop:2020,age:5,cumulative_wins_per_100_foals:0},{crop:2021,age:5,cumulative_wins_per_100_foals:42}]};
 const awd={by_crop:[{label:'2021',wins:3,overall_awd:1800}]};
 const rows=metric=>cohortReadings(profile,awd,metric,5,2026);
 assert.deepEqual(rows('age').map(r=>r.value),[0,null]);
 assert.equal(rows('age')[1].note,'未满比较年龄');
 assert.equal(rows('age')[1].representative,'代表馬');
 assert.deepEqual(rows('winners').map(r=>r.value),[0,25]);
 assert.deepEqual(rows('earnings').map(r=>r.value),[0,12.3456]);
 assert.deepEqual(rows('awd').map(r=>r.value),[null,1800]);
});
