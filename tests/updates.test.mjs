import test from 'node:test';
import assert from 'node:assert/strict';
import { datePages, filterUpdates, recentEvents, syncTime, updateRows } from '../src/updates.mjs';

test('historical periods preserve month precision and unknown dates stay out of date filters', () => {
  const rows = [
    {historical:true, event_period:'2023-09', recorded_at:'2026-12-06', title:'入厩'},
    {historical:true, recorded_at:'2026-12-06', title:'机构记录'},
  ];
  const html = updateRows(rows);
  assert.match(html, /datetime="2023-09">2023年9月</);
  assert.match(html, /日期待考/);
  assert.match(html, /收录于 2026年12月6日/);
  assert.deepEqual(filterUpdates(rows,{date:'2026-12-06',history:true}),[]);
});

test('pages keep complete days together and cap even a single day of backfills', () => {
  const dates = ['2026-12-04','2026-12-03','2026-12-02'];
  const events = [12,20,78].flatMap((n,i) => Array.from({length:n}, (_,j) => ({id:`${i}-${j}`,event_date:dates[i]})));
  const pages = datePages(events);
  assert.deepEqual(pages.map(page => page.length), [12,20,30,30,18]);
  assert.deepEqual(pages.flat(),events);
  assert.equal(datePages(dates.map(event_date=>({event_date})),30,2).length,2);
});

test('featured, ordinary race results and X posts use distinct selectors and credit', () => {
  const race = { id:'a', horse_id:1, event_date:'2026-11-29', category:'race' };
  const post = { id:'b', horse_id:2, horse_name:'ルガル', event_date:'2026-12-04', category:'x', featured:true, source_name:'牧場', source_url:'https://x.com/farm_jp/status/123', title:'放牧中' };
  const historical = {...race,id:'c',horse_id:3,historical:true,featured:true};
  const all = [post,race,historical];
  assert.deepEqual(filterUpdates(all,{ stream:'regular' }),[race]);
  assert.deepEqual(filterUpdates(all,{ stream:'featured' }),[post]);
  assert.deepEqual(filterUpdates(all,{ category:'x', date:'2026-12-04', horse:'2' }),[post]);
  assert.deepEqual(recentEvents(all),[post]);
  assert.match(updateRows([post]), /牧場 · @farm_jp/);
  assert.match(updateRows([post]), /查看原帖/);
  assert.doesNotMatch(updateRows([{...post, source_url:'javascript:alert(1)'}]), /href="javascript:/);
});

test('sync dates use the Japan racing calendar across midnight', () => {
  assert.deepEqual(syncTime('2026-12-01T16:27:32.801732+00:00'), { day:'2026-12-02',label:'2026年12月2日 01:27 JST' });
  assert.equal(syncTime('invalid'), null);
  assert.equal(syncTime(null), null);
});
