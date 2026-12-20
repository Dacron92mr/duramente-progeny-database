import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { careerLabels, withCareers } from '../src/career-categories.mjs';
import { secondCareerRoster, marePage, jobCard, starCard, mareRow } from '../src/second-career.mjs';
import { filterAndSortHorses } from '../src/filtering.mjs';
import { createRouter } from '../src/router.mjs';
import { state as defaults } from '../src/state.mjs';
import { commandIndex, commandResults } from '../src/command-palette.mjs';

const read = file => JSON.parse(fs.readFileSync(new URL('../data/' + file + '.json',import.meta.url)));
const horses = read('horses'), catalog = read('post_racing_careers'), summaries = read('second_careers');
const {byRole, outside, stars, registered, notices} = secondCareerRoster(horses, catalog, summaries);
const population = withCareers(horses, catalog);
const filtered = breeding => filterAndSortHorses(population, new URLSearchParams({breeding}));
const ids = rows => rows.map(r => r.horse.id).sort((a,b)=>a-b);

test('the directory, filter, and source records agree on all primary destinations', () => {
  for (const [key, group] of Object.entries(byRole)) {
    assert.ok(careerLabels[key]);
    assert.deepEqual(ids(group),filtered(key).map(h => h.id).sort((a,b)=>a-b));
    for (const row of group) {
      assert.ok(row.stats.netkeiba_id);
      for (const e of row.events) assert.match(e.source_url, /^https:\/\/[^/]+\/.+/);
    }
  }
  const all = ids(Object.values(byRole).flat());
  assert.equal(new Set(all).size,all.length);
  assert.equal(all.length,Object.keys(summaries).length);
  assert.equal(horses.some(h => h.second_career),false);
  assert.deepEqual(ids(byRole.stallion),[1,9,40,88,96,465]);
  assert.deepEqual(ids(byRole.leading),[14,57]);
  assert.deepEqual(ids(byRole.teaser),[67]);
  assert.deepEqual(ids(byRole.university_equestrian),[170,305,437,709]);
  assert.deepEqual(ids(byRole.equestrian),[17,27,41,84,108,139,183,245,251,278,288,307,584,591,619,631,677,689,699]);
  assert.deepEqual(ids(byRole.aftercare),[15]);
  assert.deepEqual(ids(byRole.ceremonial),[200]);
  assert.equal(byRole.broodmare.length,229);
  assert.equal(outside.length,28);
  assert.deepEqual(ids(stars),[2,8,18,19,20,21,26]);
  assert.equal(outside.find(x => x.horse.id === 57).events[0].status,'confirmed');
  assert.equal(outside.find(x => x.horse.id === 67).events[0].status,'announced');
  assert.equal(outside.find(x => x.horse.id === 709).events[0].competition_name,'ディアソニック');
  assert.deepEqual(outside.find(x => x.horse.id === 677).events.map(e => e.competition_name), ['ドゥラメンタ','ソルテ']);
  assert.equal(filtered('Stud Record').length,byRole.stallion.length);
  assert.equal(filtered('Progeny Record').length,byRole.broodmare.length);
});

test('wrong identity, stray references, or a missing index cannot attach another horse’s career', () => {
  const registered = horses.find(h => h.id === 96);
  const horse = {...registered, breeding_role:'なし', has_breeding:0};
  assert.equal(withCareers([horse], catalog)[0].second_career, 'stallion');
  const entry = catalog.horses[96];
  for (const changes of [{name:'同名'}, {dam:'別馬'}, {netkeiba_id:''}, {events:[]},
    {events:[{...entry.events[0],source_url:'javascript:void(0)'}]}, {category:'unknown'}]) {
    const fake = {horses:{96:{...entry,...changes}}};
    assert.equal(withCareers([horse],fake)[0].second_career,'');
    // A wrong attachment must be dropped even when an independent fee record verifies the role.
    const independent = secondCareerRoster([registered],fake,summaries).byRole.stallion;
    assert.equal(independent.length, 1);
    assert.equal(independent[0].events.length,0);
    assert.equal(secondCareerRoster([horse], fake, summaries).byRole.stallion.length,0);
  }
  const mismatched = secondCareerRoster([horse],catalog,{96:summaries[1]});
  assert.deepEqual(mismatched.byRole.stallion[0].stats,{});
});

test('a complete, nonrepeating directory pages 20 at a time and matches names and mates', () => {
  assert.deepEqual(ids(notices), [24, 49, 272]);
  assert.equal(registered.length, 226);
  assert.deepEqual(ids([...registered,...notices]),ids(byRole.broodmare));
  const rows = registered;
  const first = marePage(rows, ''), last = marePage(rows, '', 100);
  assert.equal(first.rows.length,20);
  assert.equal(last.rows.length,6);
  const pages = Array.from({length:first.pages}, (_,i) => marePage(rows,'',i+1).rows);
  assert.deepEqual(ids(pages.flat()),ids(rows));
  assert.equal(marePage(rows,'ｉＫＵＮ',6).rows[0].horse.id,8);
  assert.equal(marePage(rows,'星映天下').rows[0].horse.id,2);
  assert.ok(marePage(rows,'ドレフォン').rows.some(r => r.horse.id === 8));
  assert.equal(marePage(rows,'not-in-directory').total,0);
});

test('direct, command-palette and legacy breeding links resolve to the same destination', () => {
  const params = {pathname:'/',search:'?view=second-career&horse=96',hash:''};
  const state = {...defaults};
  const router = createRouter(state,params,{});
  router.readUrlState();
  assert.equal(state.view,'second-career');
  assert.match(router.urlForState(),/view=second-career/);
  assert.equal(commandResults('第二马生', commandIndex(horses))[0].view,state.view);
  params.search = '?breeding=Stud+Record';
  router.readUrlState();
  assert.equal(state.breeding,'stallion');
  params.search = '?breeding=university_equestrian';
  router.readUrlState();
  assert.match(router.urlForState(),/breeding=university_equestrian/);
});

test('the latest competition leads and the timeline keeps formal milestones and their sources', () => {
  const job = id => outside.find(row => row.horse.id === id);
  const horse = job(689);
  const card = jobCard(horse);
  assert.deepEqual(horse.events.map(e => e.date), ['2026-07-12', '2025-04-20']);
  assert.match(card, /盛装舞步和场地障碍[\s\S]*全部 2 条履历[\s\S]*并列第26名/);
  assert.doesNotMatch(card,/插秧|吃草料/);
  for (const e of horse.events) assert.ok(card.includes(e.source_url));
  assert.match(jobCard(job(170)),/110 厘米/);
  assert.match(jobCard(job(584)),/乘用马名册/);
  assert.match(jobCard(job(84)),/骑乘/);
  assert.doesNotMatch(jobCard(job(84)),/全部 1 条/);
  assert.match(jobCard(job(305)),/冈山理科大学今治校区马术部 分享/);
  assert.match(jobCard(job(709)),/全部 4 条履历/);
});

test('latest birth and latest covering never swap years, sire or sex', () => {
  const star = id => stars.find(row => row.horse.id === id);
  const html = starCard(star(2));
  assert.match(html,/最新生产.*2026 年 · 父 .*エピファネイア.*牡驹/);
  assert.match(html,/最新配种.*2026 年 · .*キタサンブラック/);
  assert.match(starCard(star(8)),/エピファネイア.*牝驹/);
  assert.match(starCard(star(20)),/2026 年入驻白老牧场[\s\S]*首季配种记录待更新/);
  assert.doesNotMatch(starCard(star(20)), /最新生产|undefined|已产 0/);
  assert.match(mareRow(star(2)),/最新配种.*キタサンブラック[\s\S]*产驹记录.*已产 1 匹.*エピファネイア.*牡驹/);
  for (const row of registered) assert.doesNotMatch(mareRow(row),/undefined|null|次 \/ /);
});
