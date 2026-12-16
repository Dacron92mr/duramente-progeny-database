import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {raceLabel,majorWinLabel} from '../src/racing-ui.mjs';
import {courseBubbleSize,clusterPoints} from '../src/racecourse-map.mjs';
import {renderProgenyRows,renderHorseCards} from '../src/progeny-renderer.mjs';
const data=async p=>JSON.parse(await readFile(new URL('../'+p,import.meta.url),'utf8'));
test('major win badges retain explicit race systems and reconcile summaries to winning records',async()=>{
 for(const [code,display] of Object.entries({GI:'G1',G2:'G2',GIII:'G3',JpnI:'Jpn1',JpnII:'Jpn2',JpnIII:'Jpn3','J.G2':'J.G2','J.GIII':'J.G3',JGⅡ:'J.G2'})){
  assert(raceLabel('Race('+code+')').includes('>'+display+'<'));
 }
 for(const text of ['',null,'Race','Race(G)'])assert(!majorWinLabel(text).includes('grade-pill'));
 for(const [id,grade,label] of [[15,'JpnIII','Jpn3'],[18,'JpnI','Jpn1']]){
  const detail=await data(`data/horses/${id}.json`);assert(detail.races.some(r=>r.finish===1&&r.race_name.includes(`(${grade})`)));
  assert(majorWinLabel(detail.horse.major_win).includes(`>${label}<`));
 }
 const kokura=await data('data/horses/10.json');
 assert(kokura.races.some(r=>r.finish===1 && r.race_name==='小倉日経賞(OP)' && r.race_url.endsWith('/202510010611/')));
 assert.match(majorWinLabel(kokura.horse.major_win,kokura.horse),/>OP</);
});
test('list and mobile card render only the major-win badge, never infer grade from achievement',()=>{
 const h={id:1,name:'Test',major_win:'Race',achievement_class:'G1'};
 const helpers={regionBadge:()=>'',lineageBadge:()=>'',ownerCell:()=>''};
 for(const render of [h=>renderProgenyRows([h],helpers),h=>renderHorseCards([h])]){
  assert(!render(h).includes('grade-pill'));assert(!render(h).includes('achievement-cell'));
  assert.equal((render({...h,major_win:'Race(G2)'}).match(/grade-pill/g)||[]).length,1);
 }
});
test('bubble area has a visible zero and scales monotonically with wins on a fixed range',()=>{
 const sizes=[0,1,10,100].map(w=>courseBubbleSize(w,100));assert.equal(sizes[0],14);assert.equal(sizes[3],46);
 assert(sizes.every((d,i)=>!i||d>sizes[i-1]));
 assert(Math.abs((sizes[2]**2-14**2)/(46**2-14**2)-.1)<1e-10);
 assert.equal(courseBubbleSize(0,0),14);assert.equal(courseBubbleSize(200,100),46);
 const points=[{x:0,size:46},{x:40,size:46},{x:100,size:14}];
 assert.deepEqual(clusterPoints(points,p=>[p.x,0],(a,b)=>(a.size+b.size)/2+6).map(g=>g.length),[2,1]);
});

test('all existing achievement filters preserve the exact 726-horse population',async()=>{
 const {filterAndSortHorses}=await import('../src/filtering.mjs');
 const horses=await data('data/horses.json');assert.equal(horses.length,726);
 for(const grade of new Set(horses.map(h=>h.achievement_class).filter(Boolean))){
  const expected=horses.filter(h=>h.achievement_class===grade).map(h=>h.id).sort((a,b)=>a-b);
  const actual=filterAndSortHorses(horses,new URLSearchParams({achievement:grade})).map(h=>h.id).sort((a,b)=>a-b);
  assert.deepEqual(actual,expected);
 }
});

test('each Cross drill matches the chart population, independent of pedigree notation order', async () => {
  const {filterAndSortHorses} = await import('../src/filtering.mjs');
  const horses = await data('data/horses.json');
  const {charts} = await data('data/analytics/pedigree.json');
  const drill = (rows, q) => filterAndSortHorses(rows, new URLSearchParams({q}));
  assert(charts.ancestor_form_comparison.length > 0);
  for (const {ancestor, pattern, foals} of charts.ancestor_form_comparison) {
    const query = ancestor + ' ' + pattern.replaceAll('x', '×');
    assert.equal(drill(horses, query).length, foals, query);
  }
  const rows = [
    {id:1, pedigree_crosses:'A: S5xM5; Mr. Prospector(USA)：M3×S4'},
    {id:2, pedigree_crosses:'Mr. Prospector(USA): S4xM3xM5'},
    {id:3, pedigree_crosses:'Mr. Prospector(USA): S4xM5; A: S4xM3'},
  ];
  assert.deepEqual(drill(rows,'Mr. Prospector(USA) S4×M3').map(h=>h.id), [1]);
});
