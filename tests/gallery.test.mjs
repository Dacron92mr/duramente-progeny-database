import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siblingChampions, withChampions } from '../src/sibling-champions.mjs';
import { filterAndSortHorses } from '../src/filtering.mjs';
import { createRouter } from '../src/router.mjs';
import { state } from '../src/state.mjs';
import { horsesCsv } from '../src/csv.mjs';
import { raceResults, filterUpdates, updateRows } from '../src/updates.mjs';
import { formatMeeting, raceReference, raceName } from '../src/race-references.mjs';
import { dosageMarkers } from '../src/pedigree-exhibits.mjs';

const read = key => JSON.parse(readFileSync(new URL('../data/' + key + '.json', import.meta.url)));

test('only a sourced, graded win by another horse out of the same dam qualifies', () => {
  const horse = {id: 1, name: 'self', netkeiba_id:'111', dam_netkeiba_id:'dam'};
  const result = (grade, finish=1) => ({grade,finish,source_url:'https://example.org/race'});
  const dams = {dam: [
    {name:'self', netkeiba_id:'111', evidence:[result('G1')]},
    {name:'B', netkeiba_id:'222', evidence:[result('G1',2),result('L'),{grade:'G1',finish:1}]},
    {name:'C', netkeiba_id:'333', evidence:[result('JpnIII'),result('G2')]},
    {name:'D', netkeiba_id:'444', evidence:[result('JpnI')]},
  ]};
  assert.deepEqual(siblingChampions(horse,{dams}).map(r=>[r.name,r.grade]),[['D','JpnI'],['C','G2']]);
  const [enriched] = withChampions([horse],{dams});
  assert.equal(enriched.sibling_g1,'');
  assert.equal(enriched.sibling_graded,'D、C');
});

test('same-dam selection round-trips with other filters and exports winner names', () => {
  const rows = withChampions(read('horses'),read('black_type_siblings'));
  const location = {pathname:'/',search:'?sibling=g1&year=2021',hash:''};
  const model = {...state};
  const router = createRouter(model, location, {});
  router.readUrlState();
  const params = new URL(router.urlForState(),'https://example.org').searchParams;
  const subset = filterAndSortHorses(rows, params);
  assert(subset.length && subset.every(r=>r.sibling_g1 && Number(r.birth_year)===2021));
  assert.match(horsesCsv(subset),/同母马（G1 胜马）/);
  assert.match(horsesCsv(subset),/キタサンブラック/);
  params.set('sibling','graded');
  assert(filterAndSortHorses(rows,params).length > subset.length);
  assert(rows.every(r=>!r.champions.some(s=>s.name===r.name)));
});

test('a meeting number is separate from the race number, domestic names require a known race ID', () => {
  assert.equal(formatMeeting('1阪神7'),'阪神 1回7日');
  assert.equal(formatMeeting('4京都8'),'京都 4回8日');
  assert.equal(formatMeeting('川崎'),'川崎');
  assert.equal(raceName({race_id:'unknown',race_name:'ホワイトクリ'}),'ホワイトクリ');
  assert.match(raceReference({race_url:'https://db.netkeiba.com/race/2025C4a00605/'}).url,/deauville\/2025-08-16\/901851/);
});

test('complete results reproduce the profiles, including non-finish codes and overseas links', () => {
  const index = read('race_results');
  const events = raceResults(index);
  const total = read('horses').reduce((n,h) => {
    const races = read('horses/' + h.id).races || [];
    assert.equal(index[h.id]?.[1].length || 0, races.length);
    return n+races.length;
  },0);
  assert.equal(events.length,total);
  const match = filterUpdates(events,{stream:'races',horse:334,year:'2026',q:'ホワイトクリスマス'});
  assert.equal(match.length,1);
  assert.match(updateRows(match),/川崎 · 泥 1600m · 48thホワイトクリスマス賞（C1C2）/);
  const deauville = events.find(e=>e.race_id==='2025C4a00605');
  for (const [index,rank] of ['first','second','third'].entries()) {
    const placing = index + 1;
    assert(updateRows([{...deauville,placing}]).includes(`class="finish ${rank} result-place">${placing}着</span>`));
  }
  assert.doesNotMatch(updateRows([{...deauville,placing:'除'}]),/finish (first|second|third)/);
  assert.match(updateRows([{...deauville,placing:'除'}]),/竞走除外/);
  assert.match(updateRows([deauville]),/Racing Post/);
  assert(events.some(e=>e.source_url?.includes('breednet.com.au')));
  assert.equal(filterUpdates(events,{stream:'news'}).length,0);
});

test('six anchors stay at measured DI and CD when series are split by generation', () => {
  const records = read('analytics/dosage').records;
  const markers = [2018,2019,2020,2021,2022].flatMap(year=>dosageMarkers(records.filter(r=>r.birth_year===year)).data);
  assert.equal(markers.length,6);
  for (const {raw,coord} of markers) assert.deepEqual(coord,[raw.dosage_index,raw.center_of_distribution]);
});
